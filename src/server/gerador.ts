import type { Classe, LinhaFatura, Pedido } from '../core/conciliacao.ts'
import { calcularFrete, calcularReentrega, tabelaVigente, type Tabela } from '../core/frete.ts'

/** Sorteio com semente fixa (mulberry32): a mesma base sempre. */
export function sorteio(semente: number) {
  let s = semente >>> 0
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return { rnd, entre: (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1)), um: <T>(l: readonly T[]) => l[Math.floor(rnd() * l.length)]! }
}
export type Sorteio = ReturnType<typeof sorteio>
export type Defeito = Exclude<Classe, 'certo'> | 'reentrega-certa'

/** Simula a transportadora: cobra cada pedido pela tabela, com defeito nos primeiros da lista. */
export function simularCobranca(pedidos: Pedido[], tabelas: Tabela[], defeitos: Defeito[], primeiroCte: number, s: Sorteio): LinhaFatura[] {
  let cte = primeiroCte
  const linhas: LinhaFatura[] = []
  pedidos.forEach((p, i) => {
    const t = tabelaVigente(tabelas, p.data)
    const c = t && calcularFrete(t, p)
    if (!t || !c) return
    const nova = (cobrado: number, extra: Partial<LinhaFatura> = {}) => linhas.push({ cte: String(cte++), pedido: p.numero, nf: p.nf, tipo: 'entrega', pesoG: c.pesoTaxavelG, cobrado, ...extra })
    const defeito = defeitos[i]
    if (defeito === 'peso') {
      const pesoG = Math.ceil((c.pesoTaxavelG * (2.4 + s.rnd() * 1.6)) / 1000) * 1000 + 5000
      return void nova(calcularFrete(t, p, { pesoTaxavelG: pesoG })!.total, { pesoG })
    }
    if (defeito === 'tabela') {
      const outra = t.regioes.map((regiao) => calcularFrete(t, p, { regiao })!.total).filter((v) => v > c.total * 1.08)
      return void nova(outra.length && s.rnd() < 0.6 ? s.um(outra) : Math.round(c.total * (1.12 + s.rnd() * 0.2)))
    }
    if (defeito === 'tolerancia') return void nova(c.total + s.entre(3, 40))
    if (defeito === 'a-menor') return void nova(Math.round(c.total * 0.85))
    nova(c.total)
    if (defeito === 'duplicado') nova(c.total)
    if (defeito === 'sem-pedido') nova(s.entre(4200, 11800), { pedido: String(90000 + s.entre(100, 999)), nf: '', pesoG: s.entre(4, 28) * 1000 })
    if (defeito === 'reentrega' || defeito === 'reentrega-certa') nova(calcularReentrega(t, p)!.total, { tipo: 'reentrega' })
  })
  return linhas
}
