import { calcularFrete, calcularReentrega, tabelaVigente, type Calculo, type Remessa, type Tabela } from './frete.ts'
import { dataBr, quilos, reais } from './texto.ts'

export const CLASSES = ['certo', 'tolerancia', 'a-menor', 'peso', 'tabela', 'duplicado', 'sem-pedido', 'reentrega'] as const
export type Classe = (typeof CLASSES)[number]
export const CONTESTAVEIS: readonly Classe[] = ['peso', 'tabela', 'duplicado', 'sem-pedido', 'reentrega']

export interface LinhaFatura { cte: string; pedido: string; nf: string; tipo: 'entrega' | 'reentrega'; pesoG: number | null; cobrado: number }
export interface Pedido extends Remessa {
  id: number; numero: string; nf: string; data: string; transportadoraId: number; transportadora: string; cotado: number
  /** Reentregas que a loja autorizou. */
  reentregas: number
}
export interface Tolerancia { centavos: number; bp: number }
/** Cobrança de fatura anterior da mesma transportadora. */
export interface JaCobrado { cte: string; pedidoId: number | null; tipo: 'entrega' | 'reentrega'; fatura: string }
export interface Contexto {
  transportadoraId: number
  tabelas: Tabela[]
  tolerancia: Tolerancia
  acharPedido: (l: LinhaFatura) => Pedido | null
  anteriores: JaCobrado[]
}
export interface Resultado {
  pedidoId: number | null
  classe: Classe
  devido: number
  /** Quanto do excesso vem do peso e quanto do preço. Somam cobrado menos devido em peso e tabela. */
  partePeso: number
  parteTabela: number
  motivo: string
  pista: string | null
  memoria: Calculo | null
}

/** "#0042 " e "42" são o mesmo pedido; planilhas comem zeros à esquerda. */
export const normalizarNumero = (t: string) => t.trim().toUpperCase().replace(/^#/, '').replace(/^0+(?=.)/, '')

export const dentroDaTolerancia = (dif: number, devido: number, t: Tolerancia) =>
  Math.abs(dif) <= Math.max(t.centavos, Math.floor((devido * t.bp) / 10_000))

/** Procura uma tabela ou região que chegue ao valor cobrado: é o argumento mais forte da contestação. */
function acharPista(cobrado: number, usada: Tabela, pedido: Pedido, peso: number, tabelas: Tabela[]): string | null {
  const bate = (c: Calculo | null) => c !== null && Math.abs(c.total - cobrado) <= 1
  for (const t of tabelas) {
    if (t.id !== usada.id && bate(calcularFrete(t, pedido, { pesoTaxavelG: peso }))) return `Bate com a tabela de ${dataBr(t.vigencia)}`
  }
  for (const regiao of usada.regioes) {
    if (bate(calcularFrete(usada, pedido, { pesoTaxavelG: peso, regiao }))) return `Bate com a região ${regiao.nome}`
  }
  return null
}

/** Confere a fatura inteira de uma vez: duplicidade depende das linhas de cima e das faturas anteriores. */
export function conciliar(linhas: LinhaFatura[], ctx: Contexto): Resultado[] {
  const ctes = new Map<string, string>()
  const entregas = new Map<number, string>()
  const reentregas = new Map<number, number>()
  const registrar = (l: { cte: string; tipo: string }, pedidoId: number | null, onde: string) => {
    // CT-e repetido não conta de novo, senão a cópia de uma reentrega gastaria a autorização.
    if (ctes.has(l.cte)) return
    ctes.set(l.cte, onde)
    if (pedidoId === null) return
    if (l.tipo === 'reentrega') reentregas.set(pedidoId, (reentregas.get(pedidoId) ?? 0) + 1)
    else if (!entregas.has(pedidoId)) entregas.set(pedidoId, `CT-e ${l.cte}, ${onde}`)
  }
  for (const a of ctx.anteriores) registrar(a, a.pedidoId, `fatura ${a.fatura}`)

  return linhas.map((l) => {
    const pedido = ctx.acharPedido(l)
    const nada = { pedidoId: pedido?.id ?? null, devido: 0, partePeso: 0, parteTabela: 0, pista: null, memoria: null }

    const cteAntes = ctes.get(l.cte)
    if (cteAntes) return { ...nada, classe: 'duplicado', motivo: `CT-e já cobrado, ${cteAntes}` }
    if (!pedido) {
      registrar(l, null, 'nesta fatura')
      return { ...nada, classe: 'sem-pedido', motivo: 'Nenhum pedido com esse número ou nota' }
    }
    if (pedido.transportadoraId !== ctx.transportadoraId) {
      registrar(l, null, 'nesta fatura')
      return { ...nada, classe: 'sem-pedido', motivo: `Pedido despachado pela ${pedido.transportadora}` }
    }
    const entregaAntes = entregas.get(pedido.id)
    const reentregasAntes = reentregas.get(pedido.id) ?? 0
    registrar(l, pedido.id, 'nesta fatura')
    if (l.tipo === 'entrega' && entregaAntes) return { ...nada, classe: 'duplicado', motivo: `Entrega já cobrada, ${entregaAntes}` }
    if (l.tipo === 'reentrega' && reentregasAntes >= pedido.reentregas) {
      return { ...nada, classe: 'reentrega', motivo: pedido.reentregas ? `Só ${pedido.reentregas} reentrega autorizada` : 'Reentrega sem autorização' }
    }

    const tabela = tabelaVigente(ctx.tabelas, pedido.data)
    const memoria = tabela && (l.tipo === 'reentrega' ? calcularReentrega(tabela, pedido) : calcularFrete(tabela, pedido))
    if (!tabela || !memoria) return semTabela(l, pedido, ctx.tolerancia, tabela ? 'CEP fora da tabela' : 'Sem tabela na data do despacho')

    const devido = memoria.total
    const dif = l.cobrado - devido
    const base = { pedidoId: pedido.id, devido, partePeso: 0, parteTabela: 0, pista: null, memoria }
    const leve = semDivergencia(dif, devido, ctx.tolerancia)
    if (leve) return { ...base, ...leve }
    if (l.tipo === 'reentrega') return { ...base, classe: 'reentrega', parteTabela: dif, motivo: `Reentrega acima do contratado em ${reais(dif)}` }

    const peso = l.pesoG ?? memoria.pesoTaxavelG
    const partePeso = calcularFrete(tabela, pedido, { pesoTaxavelG: peso })!.total - devido
    const parteTabela = dif - partePeso
    if (partePeso > 0 && partePeso >= parteTabela) {
      return { ...base, classe: 'peso', partePeso, parteTabela, motivo: `Cobrou ${quilos(peso)}, o taxável é ${quilos(memoria.pesoTaxavelG)}` }
    }
    return {
      ...base, classe: 'tabela', partePeso, parteTabela,
      motivo: `Preço acima da tabela de ${dataBr(tabela.vigencia)}`,
      pista: acharPista(l.cobrado, tabela, pedido, peso, ctx.tabelas),
    }
  })
}

function semDivergencia(dif: number, devido: number, t: Tolerancia): { classe: Classe; motivo: string } | null {
  if (dif === 0) return { classe: 'certo', motivo: 'Igual ao contrato' }
  if (dentroDaTolerancia(dif, devido, t)) return { classe: 'tolerancia', motivo: `Diferença de ${reais(Math.abs(dif))}` }
  if (dif < 0) return { classe: 'a-menor', motivo: `Cobrou ${reais(-dif)} a menos` }
  return null
}

/** Sem preço de contrato, a cotação do pedido é a única referência. */
function semTabela(l: LinhaFatura, p: Pedido, t: Tolerancia, porque: string): Resultado {
  if (l.tipo === 'reentrega') {
    return { pedidoId: p.id, devido: 0, partePeso: 0, parteTabela: 0, pista: null, memoria: null, classe: 'reentrega', motivo: `${porque}; reentrega sem preço` }
  }
  const devido = p.cotado
  const dif = l.cobrado - devido
  const memoria: Calculo = {
    tabelaId: 0, regiao: '', pesoRealG: p.pesoG, pesoCubadoG: 0, pesoTaxavelG: p.pesoG, total: devido,
    linhas: [{ codigo: 'cotado', rotulo: 'Valor cotado', conta: porque, valor: devido }],
  }
  const leve = semDivergencia(dif, devido, t)
  const base = { pedidoId: p.id, devido, partePeso: 0, pista: null, memoria }
  return leve ? { ...base, parteTabela: 0, ...leve } : { ...base, parteTabela: dif, classe: 'tabela', motivo: `${porque}; acima do cotado` }
}

export interface Funil { cobrado: number; certo: number; tolerancia: number; contestar: number; aMenor: number; porClasse: { classe: Classe; valor: number; linhas: number }[] }
/** cobrado = certo + tolerancia + contestar, sempre. O que veio a menos aparece à parte. */
export function montarFunil(linhas: { cobrado: number; devido: number; classe: Classe }[]): Funil {
  const f: Funil = { cobrado: 0, certo: 0, tolerancia: 0, contestar: 0, aMenor: 0, porClasse: CONTESTAVEIS.map((classe) => ({ classe, valor: 0, linhas: 0 })) }
  for (const l of linhas) {
    const excesso = Math.max(0, l.cobrado - l.devido)
    f.cobrado += l.cobrado
    f.certo += l.cobrado - excesso
    f.aMenor += Math.max(0, l.devido - l.cobrado)
    const c = f.porClasse.find((x) => x.classe === l.classe)
    if (c) { f.contestar += excesso; c.valor += excesso; c.linhas++ } else f.tolerancia += excesso
  }
  return f
}
