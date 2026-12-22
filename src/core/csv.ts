import { lerCep } from './cep.ts'
import { normalizarNumero, type LinhaFatura } from './conciliacao.ts'
import type { Volume } from './frete.ts'
import { dataValida } from './texto.ts'

export interface ErroCsv { linha: number; erro: string }
export interface LinhaCsv { linha: number; campos: string[] }

/** CSV com aspas, quebra de linha dentro do campo e separador detectado pelo cabeçalho. */
export function lerCsv(texto: string): LinhaCsv[] {
  const t = texto.replace(/^\uFEFF/, '')
  const cabecalho = (t.split(/\r?\n/).find((l) => l.trim()) ?? '').replace(/"[^"]*"/g, '')
  const contar = (s: string) => cabecalho.split(s).length
  const sep = [';', '\t', ','].reduce((a, b) => (contar(b) > contar(a) ? b : a))
  const saida: LinhaCsv[] = []
  let campos: string[] = []
  let campo = ''
  let aspas = false
  let linha = 1
  let inicio = 1
  const fechar = () => {
    campos.push(campo.trim())
    if (campos.some(Boolean)) saida.push({ linha: inicio, campos })
    campos = []; campo = ''
  }
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!
    if (c === '\n') linha++
    if (aspas) {
      if (c !== '"') campo += c
      else if (t[i + 1] === '"') { campo += '"'; i++ } else aspas = false
    } else if (c === '"' && !campo.trim()) { aspas = true; campo = '' }
    else if (c === sep) { campos.push(campo.trim()); campo = '' }
    else if (c === '\n') { fechar(); inicio = linha }
    else if (c !== '\r') campo += c
  }
  fechar()
  return saida
}

type Estilo = 'virgula' | 'ponto' | 'ambiguo'
/**
 * "12.500" é doze e meio ou doze mil e quinhentos? Uma célula sozinha não diz, o arquivo costuma dizer:
 * qualquer vírgula decimal, ou ponto seguido de uma ou duas casas, decide por todos.
 */
export function detectarEstilo(valores: string[]): Estilo {
  if (valores.some((v) => /,\d+$/.test(v) && !/,\d{3}[.,]/.test(v))) return 'virgula'
  if (valores.some((v) => /\.\d{1,2}$|\.\d{4,}$/.test(v))) return 'ponto'
  return 'ambiguo'
}
/** Devolve o número vezes `escala`, inteiro; null se não for número. */
export function lerNumero(texto: string, estilo: Estilo, escala: number): number | null {
  const t = texto.replace(/^R\$\s*/, '').replace(/\s*kg$/i, '').trim()
  if (/^\d+$/.test(t)) return Number(t) * escala
  if (estilo === 'ambiguo') return null
  const [milhar, casas] = estilo === 'virgula' ? ['.', ','] : [',', '.']
  const partes = t.split(casas)
  const inteira = partes[0]!
  const ok = partes.length <= 2 && /^\d*$/.test(partes[1] ?? '') && (/^\d+$/.test(inteira) || new RegExp(`^\\d{1,3}(\\${milhar}\\d{3})+$`).test(inteira))
  if (!ok) return null
  return Math.round(Number(`${inteira.replaceAll(milhar, '')}.${partes[1] || '0'}`) * escala)
}

const chave = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
function mapear<K extends string>(cabecalho: string[], nomes: Record<K, string[]>): Record<K, number> {
  const c = cabecalho.map(chave)
  return Object.fromEntries((Object.entries(nomes) as [K, string[]][]).map(([k, v]) => [k, c.findIndex((x) => v.includes(x))])) as Record<K, number>
}
const faltando = (m: Record<string, number>, obrigatorias: string[]) => {
  const f = obrigatorias.filter((k) => m[k] === -1)
  return f.length ? [{ linha: 1, erro: `Falta a coluna ${f.join(', ')}` }] : []
}

export function interpretarFatura(texto: string): { linhas: LinhaFatura[]; erros: ErroCsv[] } {
  const [topo, ...resto] = lerCsv(texto)
  if (!topo) return { linhas: [], erros: [{ linha: 1, erro: 'Arquivo vazio' }] }
  const m = mapear(topo.campos, {
    cte: ['cte', 'numerocte', 'ncte', 'conhecimento'], pedido: ['pedido', 'numeropedido', 'npedido'], nf: ['nf', 'nota', 'notafiscal', 'nfe'],
    tipo: ['tipo', 'servico'], peso: ['peso', 'pesokg', 'pesotaxado', 'pesocobrado'], valor: ['valor', 'frete', 'valorfrete', 'total', 'valorcobrado'],
  })
  const erros: ErroCsv[] = faltando(m, ['cte', 'valor'])
  if (m.pedido === -1 && m.nf === -1) erros.push({ linha: 1, erro: 'Falta a coluna pedido ou nf' })
  if (erros.length) return { linhas: [], erros }
  if (!resto.length) return { linhas: [], erros: [{ linha: 2, erro: 'Nenhuma cobrança no arquivo' }] }
  const estilo = detectarEstilo(resto.flatMap((l) => [l.campos[m.peso] ?? '', l.campos[m.valor] ?? '']))
  const linhas: LinhaFatura[] = []
  for (const { linha, campos } of resto) {
    const ver = (i: number) => campos[i] ?? ''
    const falha = (erro: string) => erros.push({ linha, erro })
    const antes = erros.length
    const cte = normalizarNumero(ver(m.cte))
    if (!cte) falha('CT-e vazio')
    const cobrado = lerNumero(ver(m.valor), estilo, 100)
    if (cobrado === null || cobrado <= 0) falha(`Valor inválido: “${ver(m.valor)}”`)
    const peso = ver(m.peso)
    const pesoG = peso ? lerNumero(peso, estilo, 1000) : null
    if (peso && !pesoG) falha(`Peso inválido: “${peso}”`)
    const tipo = chave(ver(m.tipo)) || 'entrega'
    if (!['entrega', 'normal', 'reentrega'].includes(tipo)) falha(`Tipo desconhecido: “${ver(m.tipo)}”`)
    if (erros.length === antes) {
      linhas.push({ cte, pedido: normalizarNumero(ver(m.pedido)), nf: normalizarNumero(ver(m.nf)), tipo: tipo === 'reentrega' ? 'reentrega' : 'entrega', pesoG, cobrado: cobrado! })
    }
  }
  return { linhas, erros }
}

/** "40x30x20" ou "2*40x30x20 + 60x10x10", em centímetros inteiros. */
export function lerMedidas(texto: string): Volume[] | null {
  const volumes: Volume[] = []
  for (const p of texto.split('+')) {
    const m = /^\s*(?:(\d+)\s*\*\s*)?(\d+)\s*x\s*(\d+)\s*x\s*(\d+)\s*$/i.exec(p)
    if (!m) return null
    const v = { quantidade: Number(m[1] ?? 1), c: Number(m[2]), l: Number(m[3]), a: Number(m[4]) }
    if (!v.quantidade || !v.c || !v.l || !v.a) return null
    volumes.push(v)
  }
  return volumes
}

export interface PedidoCsv { linha: number; numero: string; nf: string; data: string; cep: number; transportadora: string; valorNf: number; pesoG: number; volumes: Volume[]; cotado: number | null }
export function interpretarPedidos(texto: string): { pedidos: PedidoCsv[]; erros: ErroCsv[] } {
  const [topo, ...resto] = lerCsv(texto)
  if (!topo) return { pedidos: [], erros: [{ linha: 1, erro: 'Arquivo vazio' }] }
  const m = mapear(topo.campos, {
    pedido: ['pedido', 'numero', 'numeropedido'], nf: ['nf', 'nota', 'notafiscal'], data: ['data', 'despacho', 'datadespacho'], cep: ['cep'],
    transportadora: ['transportadora'], valor: ['valor', 'valornf', 'total'], peso: ['peso', 'pesokg'], medidas: ['medidas', 'volumes'], cotado: ['cotado', 'fretecotado'],
  })
  const erros: ErroCsv[] = faltando(m, ['pedido', 'nf', 'data', 'cep', 'transportadora', 'valor', 'peso', 'medidas'])
  if (erros.length) return { pedidos: [], erros }
  if (!resto.length) return { pedidos: [], erros: [{ linha: 2, erro: 'Nenhum pedido no arquivo' }] }
  const estilo = detectarEstilo(resto.flatMap((l) => [m.valor, m.peso, m.cotado].map((i) => l.campos[i] ?? '')))
  const pedidos: PedidoCsv[] = []
  const vistos = new Set<string>()
  for (const { linha, campos } of resto) {
    const ver = (i: number) => campos[i] ?? ''
    const antes = erros.length
    const falha = (erro: string) => erros.push({ linha, erro })
    const numero = normalizarNumero(ver(m.pedido))
    if (!numero) falha('Pedido vazio')
    else if (vistos.has(numero)) falha(`Pedido ${numero} repetido no arquivo`)
    vistos.add(numero)
    const nf = normalizarNumero(ver(m.nf))
    if (!nf) falha('Nota vazia')
    const data = ver(m.data).replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, '$3-$2-$1')
    if (!dataValida(data)) falha(`Data inválida: “${ver(m.data)}”`)
    const cep = lerCep(ver(m.cep))
    if (cep === null) falha(`CEP inválido: “${ver(m.cep)}”`)
    const valorNf = lerNumero(ver(m.valor), estilo, 100)
    if (!valorNf) falha(`Valor inválido: “${ver(m.valor)}”`)
    const pesoG = lerNumero(ver(m.peso), estilo, 1000)
    if (!pesoG) falha(`Peso inválido: “${ver(m.peso)}”`)
    const volumes = lerMedidas(ver(m.medidas))
    if (!volumes) falha(`Medidas inválidas: “${ver(m.medidas)}”`)
    const cotado = ver(m.cotado) ? lerNumero(ver(m.cotado), estilo, 100) : null
    if (ver(m.cotado) && cotado === null) falha(`Cotado inválido: “${ver(m.cotado)}”`)
    if (!ver(m.transportadora)) falha('Transportadora vazia')
    if (erros.length === antes) pedidos.push({ linha, numero, nf, data, cep: cep!, transportadora: ver(m.transportadora), valorNf: valorNf!, pesoG: pesoG!, volumes: volumes!, cotado })
  }
  return { pedidos, erros }
}

/** Aspas quando preciso, e apóstrofo no que a planilha executaria como fórmula. */
export function escreverCsv(linhas: (string | number)[][]): string {
  const campo = (v: string | number) => {
    const s = typeof v === 'string' && /^[=+\-@\t]/.test(v) ? `'${v}` : String(v)
    return /[";\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
  }
  return linhas.map((l) => l.map(campo).join(';')).join('\r\n') + '\r\n'
}
