export interface Cobranca {
  transportadora: string
  uf: string | null
  pedidoId: number | null
  venda: number
  cotado: number
  cobrado: number
  excesso: number
  /** Crédito já aprovado pela transportadora. */
  recuperado: number
}
export interface Grupo { nome: string; cobrancas: number; pedidos: number; venda: number; cotado: number; cobrado: number; excesso: number; liquido: number; custoSobreVenda: number | null; acimaDoCotado: number | null }

/** A venda entra uma vez por pedido, mesmo com reentrega ou duplicidade; o frete entra todas as vezes. */
export function agrupar(cobrancas: Cobranca[], nome: (c: Cobranca) => string): Grupo[] {
  const grupos = new Map<string, Grupo & { vistos: Set<number>; cobradoComPedido: number }>()
  for (const c of cobrancas) {
    const n = nome(c)
    let g = grupos.get(n)
    if (!g) grupos.set(n, (g = { nome: n, cobrancas: 0, pedidos: 0, venda: 0, cotado: 0, cobrado: 0, excesso: 0, liquido: 0, custoSobreVenda: null, acimaDoCotado: null, vistos: new Set(), cobradoComPedido: 0 }))
    g.cobrancas++
    g.cobrado += c.cobrado
    g.excesso += c.excesso
    g.liquido += c.cobrado - c.recuperado
    if (c.pedidoId === null) continue
    g.cobradoComPedido += c.cobrado
    if (g.vistos.has(c.pedidoId)) continue
    g.vistos.add(c.pedidoId)
    g.pedidos++
    g.venda += c.venda
    g.cotado += c.cotado
  }
  return [...grupos.values()]
    .map(({ vistos: _v, cobradoComPedido, ...g }) => ({ ...g, custoSobreVenda: g.venda ? g.liquido / g.venda : null, acimaDoCotado: g.cotado ? cobradoComPedido / g.cotado - 1 : null }))
    .sort((a, b) => b.cobrado - a.cobrado)
}
