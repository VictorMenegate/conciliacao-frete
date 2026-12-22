import { describe, expect, test } from 'vitest'
import { agrupar, type Cobranca } from '../src/core/analise.ts'
import { conciliar, CONTESTAVEIS, dentroDaTolerancia, montarFunil, normalizarNumero, type Contexto, type LinhaFatura, type Pedido } from '../src/core/conciliacao.ts'
import { redigirContestacao, saldoContestacao } from '../src/core/contestacao.ts'
import { TABELA } from './base.ts'

const pedido = (p: Partial<Pedido> = {}): Pedido => ({ id: 1, numero: '100', nf: '900', data: '2026-03-10', transportadoraId: 1, transportadora: 'Rota Sul', cotado: 3_050, reentregas: 0, cep: 80_010_000, valorNf: 100_000, pesoG: 8_000, volumes: [], ...p })
const linha = (l: Partial<LinhaFatura> = {}): LinhaFatura => ({ cte: '1', pedido: '100', nf: '900', tipo: 'entrega', pesoG: 8_000, cobrado: 3_050, ...l })
const ctx = (pedidos: Pedido[] = [pedido()], c: Partial<Contexto> = {}): Contexto => ({
  transportadoraId: 1, tabelas: [TABELA], tolerancia: { centavos: 50, bp: 100 }, anteriores: [], acharPedido: (l) => pedidos.find((p) => p.numero === l.pedido) ?? null, ...c,
})
const um = (l: Partial<LinhaFatura>, c = ctx()) => conciliar([linha(l)], c)[0]!

describe('tolerância', () => {
  test('igual, dentro, no limite e fora', () => {
    expect(um({}).classe).toBe('certo')
    expect(um({ cobrado: 3_100 }).classe).toBe('tolerancia')
    expect(um({ cobrado: 3_000 }).classe).toBe('tolerancia')
    expect(um({ cobrado: 3_101 }).classe).toBe('tabela')
    expect(um({ cobrado: 2_999 }).classe).toBe('a-menor')
  })
  test('vale o maior entre centavos e percentual', () => {
    expect(dentroDaTolerancia(100, 10_000, { centavos: 50, bp: 100 })).toBe(true)
    expect(dentroDaTolerancia(101, 10_000, { centavos: 50, bp: 100 })).toBe(false)
    expect(dentroDaTolerancia(1, 10_000, { centavos: 0, bp: 0 })).toBe(false)
  })
})

describe('peso e tabela', () => {
  test('peso inflado explica toda a diferença', () => {
    const r = um({ pesoG: 15_000, cobrado: 4_050 })
    expect(r).toMatchObject({ classe: 'peso', devido: 3_050, partePeso: 1_000, parteTabela: 0 })
    expect(r.motivo).toBe('Cobrou 15 kg, o taxável é 8 kg')
  })
  test('peso diferente na mesma faixa não é divergência', () => expect(um({ pesoG: 9_500 }).classe).toBe('certo'))
  test('com os dois erros, vence o maior e as partes somam a diferença', () => {
    const maisPeso = um({ pesoG: 15_000, cobrado: 4_350 })
    expect(maisPeso).toMatchObject({ classe: 'peso', partePeso: 1_000, parteTabela: 300 })
    const maisTabela = um({ pesoG: 15_000, cobrado: 6_000 })
    expect(maisTabela).toMatchObject({ classe: 'tabela', partePeso: 1_000, parteTabela: 1_950 })
  })
  test('peso menor e preço maior: a tabela responde por mais que a diferença', () => {
    const r = um({ pesoG: 8_000, cobrado: 4_200 }, ctx([pedido({ pesoG: 12_000 })]))
    expect(r).toMatchObject({ classe: 'tabela', devido: 4_050, partePeso: -1_000, parteTabela: 1_150 })
  })
  test('fatura sem peso cai em tabela', () => expect(um({ pesoG: null, cobrado: 4_050 }).classe).toBe('tabela'))
  test('pista: região trocada', () => expect(um({ cobrado: 3_650 }).pista).toBe('Bate com a região Estado'))
  test('pista: tabela que ainda não valia', () => {
    const nova = { ...TABELA, id: 2, vigencia: '2026-04-01', pedagio: 900 }
    expect(um({ cobrado: 3_450 }, ctx([pedido()], { tabelas: [nova, TABELA] }))).toMatchObject({ classe: 'tabela', devido: 3_050, pista: 'Bate com a tabela de 01/04/2026' })
  })
  test('sem explicação, sem pista', () => expect(um({ cobrado: 9_999 }).pista).toBeNull())
  test('CEP fora da tabela usa o cotado', () => {
    const c = ctx([pedido({ cep: 1_310_100, cotado: 5_000 })])
    expect(um({ cobrado: 5_000 }, c).classe).toBe('certo')
    expect(um({ cobrado: 7_000 }, c)).toMatchObject({ classe: 'tabela', devido: 5_000, parteTabela: 2_000, motivo: 'CEP fora da tabela; acima do cotado' })
  })
  test('despacho antes de qualquer tabela', () => expect(um({ cobrado: 7_000 }, ctx([pedido({ data: '2025-01-01' })])).motivo).toContain('Sem tabela'))
})

describe('sem pedido e duplicidade', () => {
  test('pedido inexistente ou de outra transportadora: nada devido', () => {
    expect(um({ pedido: '999' })).toMatchObject({ classe: 'sem-pedido', devido: 0, pedidoId: null })
    expect(um({}, ctx([pedido({ transportadoraId: 2, transportadora: 'TransVale' })])).motivo).toBe('Pedido despachado pela TransVale')
  })
  test('a primeira cobrança vale, a segunda não', () => {
    const r = conciliar([linha(), linha({ cte: '2' }), linha()], ctx())
    expect(r.map((x) => x.classe)).toEqual(['certo', 'duplicado', 'duplicado'])
    expect(r[1]!.motivo).toBe('Entrega já cobrada, CT-e 1, nesta fatura')
    expect(r[2]!.motivo).toBe('CT-e já cobrado, nesta fatura')
  })
  test('duplicidade entre faturas', () => {
    const c = ctx([pedido()], { anteriores: [{ cte: '77', pedidoId: 1, tipo: 'entrega', fatura: 'RS-1' }] })
    expect(um({}, c)).toMatchObject({ classe: 'duplicado', motivo: 'Entrega já cobrada, CT-e 77, fatura RS-1' })
    expect(um({ cte: '77', pedido: '999' }, c).motivo).toBe('CT-e já cobrado, fatura RS-1')
  })
})

describe('reentrega', () => {
  const re = { cte: '2', tipo: 'reentrega', cobrado: 1_525 } as const
  test('sem autorização, nada devido', () => expect(um(re)).toMatchObject({ classe: 'reentrega', devido: 0 }))
  test('autorizada custa a fração e não é duplicidade da entrega', () => {
    const r = conciliar([linha(), linha(re), linha({ ...re, cte: '3' })], ctx([pedido({ reentregas: 1 })]))
    expect(r.map((x) => x.classe)).toEqual(['certo', 'certo', 'reentrega'])
    expect(r[2]!.motivo).toBe('Só 1 reentrega autorizada')
  })
  test('autorizada e cara demais', () => expect(um({ ...re, cobrado: 3_050 }, ctx([pedido({ reentregas: 1 })]))).toMatchObject({ classe: 'reentrega', devido: 1_525, parteTabela: 1_525 }))
  test('cópia do mesmo CT-e não gasta a autorização', () => {
    const c = ctx([pedido({ reentregas: 2 })], { anteriores: [{ cte: '2', pedidoId: 1, tipo: 'reentrega', fatura: 'A' }, { cte: '2', pedidoId: 1, tipo: 'reentrega', fatura: 'B' }] })
    expect(um({ ...re, cte: '3' }, c).classe).toBe('certo')
  })
})

test('invariantes em cobranças sorteadas', () => {
  let s = 7
  const rnd = (n: number) => (s = (s * 48_271) % 2_147_483_647) % n
  const pedidos = Array.from({ length: 30 }, (_, i) => pedido({ id: i + 1, numero: String(i + 1), pesoG: 500 + rnd(60_000), valorNf: 1_000 + rnd(500_000), cep: 80_000_000 + rnd(9_000_000), reentregas: rnd(2) }))
  const linhas = Array.from({ length: 600 }, () => linha({ cte: String(rnd(500)), pedido: String(rnd(34)), tipo: rnd(4) ? 'entrega' : 'reentrega', pesoG: rnd(5) ? 1 + rnd(80_000) : null, cobrado: 1 + rnd(12_000) }))
  const r = conciliar(linhas, ctx(pedidos))
  r.forEach((x, i) => {
    const dif = linhas[i]!.cobrado - x.devido
    expect(x.devido).toBeGreaterThanOrEqual(0)
    if (CONTESTAVEIS.includes(x.classe)) expect(dif).toBeGreaterThan(0)
    if (x.classe === 'peso' || x.classe === 'tabela') expect(x.partePeso + x.parteTabela).toBe(dif)
  })
  const f = montarFunil(linhas.map((l, i) => ({ ...l, ...r[i]! })))
  expect(f.certo + f.tolerancia + f.contestar).toBe(f.cobrado)
  expect(f.porClasse.reduce((a, c) => a + c.valor, 0)).toBe(f.contestar)
})

test('funil separa o que veio a menos', () => {
  const f = montarFunil([{ cobrado: 100, devido: 100, classe: 'certo' }, { cobrado: 80, devido: 100, classe: 'a-menor' }, { cobrado: 103, devido: 100, classe: 'tolerancia' }, { cobrado: 90, devido: 0, classe: 'duplicado' }])
  expect(f).toMatchObject({ cobrado: 373, certo: 280, tolerancia: 3, contestar: 90, aMenor: 20 })
  expect(montarFunil([])).toMatchObject({ cobrado: 0, certo: 0, contestar: 0 })
})
test('normaliza número', () => expect(['#0042 ', '0', ' ab1', '000'].map(normalizarNumero)).toEqual(['42', '0', 'AB1', '0']))

describe('contestação', () => {
  test('texto agrupa por motivo, do maior para o menor', () => {
    const t = redigirContestacao({ protocolo: '2026-0001', transportadora: 'Rota Sul', fatura: 'F1', emissao: '2026-03-20', loja: 'Loja', prazoDias: 10, itens: [
      { cte: '1', pedido: '100', nf: '', classe: 'peso', cobrado: 4_050, devido: 3_050, motivo: 'Cobrou 15 kg', pista: null },
      { cte: '2', pedido: '', nf: '', classe: 'sem-pedido', cobrado: 5_000, devido: 0, motivo: 'Sem pedido', pista: null },
    ] })
    expect(t).toContain('contestamos 2 cobranças, no total de R$ 60,00')
    expect(t.indexOf('Sem pedido correspondente')).toBeLessThan(t.indexOf('Peso acima'))
    expect(t).toContain('- CT-e 1 (pedido 100): cobrado R$ 40,50, devido R$ 30,50, diferença R$ 10,00. Cobrou 15 kg.')
    expect(t).not.toMatch(/\u00a0|\u2014/)
  })
  test('situação sai dos valores', () => {
    const s = (itens: [number, number | null][], creditos: number[] = [], hoje = '2026-03-05') => saldoContestacao(itens.map(([valor, aprovado]) => ({ valor, aprovado })), creditos, '2026-03-01', 10, hoje)
    expect(s([[100, null]]).situacao).toBe('aguardando')
    expect(s([[100, null]], [], '2026-03-11').situacao).toBe('aguardando')
    expect(s([[100, null]], [], '2026-03-12').situacao).toBe('atrasada')
    expect(s([[100, 60], [50, 0]])).toMatchObject({ aprovado: 60, negado: 90, aReceber: 60, situacao: 'a-creditar' })
    expect(s([[100, 60]], [60]).situacao).toBe('encerrada')
    expect(s([[100, 0]]).situacao).toBe('encerrada')
  })
})

test('análise conta a venda uma vez por pedido', () => {
  const c = (x: Partial<Cobranca>): Cobranca => ({ transportadora: 'A', uf: 'SP', pedidoId: 1, venda: 10_000, cotado: 900, cobrado: 1_000, excesso: 0, recuperado: 0, ...x })
  const [a, b] = agrupar([c({}), c({ cobrado: 500, recuperado: 500 }), c({ pedidoId: null, venda: 0, cotado: 0, cobrado: 300 }), c({ transportadora: 'B', pedidoId: null, venda: 0, cotado: 0, cobrado: 10 })], (x) => x.transportadora)
  expect(a).toMatchObject({ nome: 'A', cobrancas: 3, pedidos: 1, venda: 10_000, cobrado: 1_800, liquido: 1_300, custoSobreVenda: 0.13 })
  expect(a!.acimaDoCotado).toBeCloseTo(1_500 / 900 - 1)
  expect(b).toMatchObject({ nome: 'B', custoSobreVenda: null, acimaDoCotado: null })
})
