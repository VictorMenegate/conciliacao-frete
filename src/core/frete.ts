import { cepBr, porcento, quilos, reais } from './texto.ts'

export interface Regiao { nome: string; cepIni: number; cepFim: number; precos: number[]; excedenteKg: number }
export interface Tabela {
  id: number
  vigencia: string
  /** Quilos por metro cúbico. */
  fatorCubagem: number
  adValoremBp: number
  grisBp: number
  grisMinimo: number
  pedagio: number
  minimo: number
  reentregaBp: number
  /** Limite superior de cada faixa, em gramas, crescente. `precos` de cada região segue esta ordem. */
  faixas: number[]
  regioes: Regiao[]
}
export interface Volume { quantidade: number; c: number; l: number; a: number }
export interface Remessa { cep: number; valorNf: number; pesoG: number; volumes: Volume[] }
export interface LinhaMemoria { codigo: 'peso' | 'excedente' | 'advalorem' | 'gris' | 'pedagio' | 'minimo' | 'reentrega' | 'cotado'; rotulo: string; conta: string; valor: number }
export interface Calculo {
  tabelaId: number
  regiao: string
  pesoRealG: number
  pesoCubadoG: number
  pesoTaxavelG: number
  linhas: LinhaMemoria[]
  total: number
}

const parteBp = (valor: number, bp: number) => Math.round((valor * bp) / 10_000)

/** cm³ × kg/m³ ÷ 1000 = gramas. Arredonda para cima, como a balança da transportadora. */
export const pesoCubado = (volumes: Volume[], fator: number) =>
  Math.ceil(volumes.reduce((s, v) => s + v.quantidade * v.c * v.l * v.a, 0) * fator / 1000)

/** A tabela que vale é a do dia do despacho, não a do dia da fatura. */
export const tabelaVigente = (tabelas: Tabela[], dia: string) =>
  tabelas.filter((t) => t.vigencia <= dia).sort((a, b) => b.vigencia.localeCompare(a.vigencia))[0] ?? null

/** Faixas podem se sobrepor (capital dentro do estado): vence a mais estreita. */
export const regiaoDoCep = (t: Tabela, cep: number) =>
  t.regioes.filter((r) => cep >= r.cepIni && cep <= r.cepFim)
    .sort((a, b) => (a.cepFim - a.cepIni) - (b.cepFim - b.cepIni))[0] ?? null

/**
 * Frete pelo contrato, com cada parcela à mostra. `pesoTaxavelG` e `regiao` trocam só aquele fator:
 * é assim que a conciliação descobre qual deles explica a cobrança.
 */
export function calcularFrete(t: Tabela, r: Remessa, troca: { pesoTaxavelG?: number; regiao?: Regiao } = {}): Calculo | null {
  const regiao = troca.regiao ?? regiaoDoCep(t, r.cep)
  const ultima = t.faixas.at(-1)
  if (!regiao || ultima === undefined) return null
  const cubado = pesoCubado(r.volumes, t.fatorCubagem)
  const peso = troca.pesoTaxavelG ?? Math.max(r.pesoG, cubado)
  const linhas: LinhaMemoria[] = []

  const achada = t.faixas.findIndex((ate) => peso <= ate)
  const i = achada === -1 ? t.faixas.length - 1 : achada
  linhas.push({ codigo: 'peso', rotulo: 'Frete peso', conta: `${regiao.nome}, até ${quilos(t.faixas[i]!)}`, valor: regiao.precos[i]! })
  if (peso > ultima) {
    const kg = Math.ceil((peso - ultima) / 1000)
    linhas.push({ codigo: 'excedente', rotulo: 'Excedente', conta: `${kg} kg × ${reais(regiao.excedenteKg)}`, valor: kg * regiao.excedenteKg })
  }
  if (t.adValoremBp) linhas.push({ codigo: 'advalorem', rotulo: 'Ad valorem', conta: `${porcento(t.adValoremBp)} de ${reais(r.valorNf)}`, valor: parteBp(r.valorNf, t.adValoremBp) })
  if (t.grisBp || t.grisMinimo) {
    const cheio = parteBp(r.valorNf, t.grisBp)
    const noMinimo = cheio < t.grisMinimo
    linhas.push({ codigo: 'gris', rotulo: 'GRIS', conta: noMinimo ? `mínimo (${porcento(t.grisBp)} daria ${reais(cheio)})` : `${porcento(t.grisBp)} de ${reais(r.valorNf)}`, valor: Math.max(cheio, t.grisMinimo) })
  }
  if (t.pedagio) {
    const fracoes = Math.ceil(peso / 100_000)
    linhas.push({ codigo: 'pedagio', rotulo: 'Pedágio', conta: `${fracoes} × 100 kg × ${reais(t.pedagio)}`, valor: fracoes * t.pedagio })
  }
  const soma = linhas.reduce((s, l) => s + l.valor, 0)
  if (soma < t.minimo) linhas.push({ codigo: 'minimo', rotulo: 'Ajuste ao mínimo', conta: `mínimo de ${reais(t.minimo)}`, valor: t.minimo - soma })
  return { tabelaId: t.id, regiao: regiao.nome, pesoRealG: r.pesoG, pesoCubadoG: cubado, pesoTaxavelG: peso, linhas, total: Math.max(soma, t.minimo) }
}

/** Reentrega é uma fração do frete da entrega. */
export function calcularReentrega(t: Tabela, r: Remessa): Calculo | null {
  const base = calcularFrete(t, r)
  if (!base) return null
  const valor = parteBp(base.total, t.reentregaBp)
  return { ...base, linhas: [{ codigo: 'reentrega', rotulo: 'Reentrega', conta: `${porcento(t.reentregaBp)} de ${reais(base.total)}`, valor }], total: valor }
}

/** Problemas que fariam a tabela calcular errado em silêncio. */
export function validarTabela(t: Omit<Tabela, 'id'>): string[] {
  const erros: string[] = []
  if (!t.faixas.length) erros.push('Informe ao menos uma faixa de peso')
  if (t.faixas.some((f, i) => i > 0 && f <= t.faixas[i - 1]!)) erros.push('As faixas de peso precisam crescer')
  if (!t.regioes.length) erros.push('Informe ao menos uma região')
  t.regioes.forEach((r, i) => {
    if (r.cepFim < r.cepIni) erros.push(`${r.nome}: CEP final menor que o inicial`)
    if (r.precos.length !== t.faixas.length) erros.push(`${r.nome}: falta preço em alguma faixa`)
    if (r.precos.some((p, j) => j > 0 && p < r.precos[j - 1]!)) erros.push(`${r.nome}: faixa mais pesada com preço menor`)
    const antes = t.regioes.slice(0, i)
    if (antes.some((x) => x.cepIni === r.cepIni && x.cepFim === r.cepFim)) erros.push(`${r.nome}: faixa ${cepBr(r.cepIni)} a ${cepBr(r.cepFim)} repetida`)
    // Sobreposição parcial não tem uma região "de dentro": a escolha seria arbitrária.
    const cruza = antes.find((x) => x.cepIni <= r.cepFim && r.cepIni <= x.cepFim
      && !(x.cepIni <= r.cepIni && x.cepFim >= r.cepFim) && !(r.cepIni <= x.cepIni && r.cepFim >= x.cepFim))
    if (cruza) erros.push(`${r.nome} cruza com ${cruza.nome} sem estar contida nela`)
  })
  return erros
}
