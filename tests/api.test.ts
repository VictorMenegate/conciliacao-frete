import { beforeEach, describe, expect, test } from 'vitest'
import type { Funil } from '../src/core/conciliacao.ts'
import { createApp } from '../src/server/app.ts'
import { abrirNode } from '../src/server/db-node.ts'
import type { Db } from '../src/server/db.ts'
import { criarTabelas, semear } from '../src/server/schema.ts'
import { TABELA } from './base.ts'

const AGORA = new Date(2026, 2, 25, 10)
let db: Db
let app: ReturnType<typeof createApp>
async function api<T = any>(metodo: string, url: string, corpo?: unknown): Promise<{ status: number; dados: T }> {
  const r = await app.request(url, { method: metodo, ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }) })
  return { status: r.status, dados: r.status === 204 ? null as T : await r.json() as T }
}
const cepTexto = (t: typeof TABELA) => ({ ...t, regioes: t.regioes.map((r) => ({ ...r, cepIni: String(r.cepIni), cepFim: String(r.cepFim) })) })
const TRANSP = { nome: 'Rota Sul', cnpj: '11.222.333/0001-81', email: 'faturas@example.com', toleranciaCentavos: 50, toleranciaBp: 100, prazoDias: 10 }
const PEDIDOS = `pedido;nf;data;cep;transportadora;valor;peso;medidas
100;900;10/03/2026;80010-000;Rota Sul;1000,00;8,0;10x10x10
101;901;10/03/2026;80010-000;rota sul;1000,00;8,0;10x10x10`
const CSV = `cte;pedido;tipo;peso;valor
1;100;;8,0;30,50
2;101;;15,0;40,50
3;999;;5,0;60,00
4;100;reentrega;8,0;15,25`
const FATURA = { transportadoraId: 1, numero: 'F-1', emissao: '2026-03-20', vencimento: '2026-04-05', csv: CSV }

beforeEach(async () => {
  db = abrirNode()
  criarTabelas(db)
  app = createApp(db, () => AGORA)
  expect((await api('POST', '/api/transportadoras', TRANSP)).status).toBe(201)
  expect((await api('POST', '/api/transportadoras/1/tabelas', cepTexto(TABELA))).status).toBe(201)
  expect((await api('POST', '/api/pedidos/importar', { csv: PEDIDOS })).dados).toEqual({ importados: 2 })
})
const importar = async () => { expect((await api('POST', '/api/faturas', FATURA)).status).toBe(201); return (await api('GET', '/api/faturas/1')).dados }

describe('fatura', () => {
  test('prévia e importação chegam ao mesmo funil', async () => {
    const previa = (await api<{ linhas: number; funil: Funil }>('POST', '/api/faturas/previa', { transportadoraId: 1, csv: CSV })).dados
    expect(db.all('SELECT * FROM fatura')).toEqual([])
    const f = await importar()
    expect(f.funil).toEqual(previa.funil)
    expect(f.funil).toMatchObject({ cobrado: 14_625, certo: 6_100, contestar: 8_525 })
    expect(f.linhas.map((l: any) => [l.classe, l.situacao])).toEqual([['certo', 'ok'], ['peso', 'aberta'], ['sem-pedido', 'aberta'], ['reentrega', 'aberta']])
  })
  test('recusa repetida, total que não fecha, linha ruim e transportadora inexistente', async () => {
    await importar()
    expect((await api('POST', '/api/faturas', { ...FATURA, numero: 'f-1' })).status).toBe(409)
    const total = await api('POST', '/api/faturas', { ...FATURA, numero: 'F-2', totalDeclarado: 100 })
    expect(total).toMatchObject({ status: 422, dados: { erro: 'As linhas somam R$ 146,25; o total informado é R$ 1,00' } })
    expect((await api('POST', '/api/faturas', { ...FATURA, numero: 'F-2', csv: 'cte;pedido;valor\n1;2;x' })).dados.erro).toContain('Linha 2')
    expect((await api('POST', '/api/faturas', { ...FATURA, transportadoraId: 9 })).status).toBe(404)
    expect((await api('POST', '/api/faturas', { ...FATURA, numero: 'F-2', vencimento: '2026-03-01' })).status).toBe(422)
    expect((await api('POST', '/api/faturas', { ...FATURA, emissao: '2026-02-30' })).status).toBe(400)
  })
  test('autorizar a reentrega e reconferir corrige só o que está em aberto', async () => {
    const { linhas } = await importar()
    await api('PUT', `/api/linhas/${linhas[1].id}/aceite`, { motivo: 'Peso conferido' })
    expect((await api('PUT', '/api/pedidos/1/reentregas', { quantidade: 1 })).status).toBe(204)
    expect((await api('POST', '/api/faturas/1/reconferir')).dados).toEqual({ mudaram: 1 })
    expect((await api('GET', '/api/faturas/1')).dados.linhas.map((l: any) => l.situacao)).toEqual(['ok', 'aceita', 'aberta', 'ok'])
    expect((await api('POST', '/api/faturas/1/reconferir')).dados).toEqual({ mudaram: 0 })
  })
  test('excluir a primeira devolve a cobrança à segunda', async () => {
    await importar()
    await api('POST', '/api/faturas', { ...FATURA, numero: 'F-2' })
    expect((await api('GET', '/api/faturas/2')).dados.linhas.every((l: any) => l.classe === 'duplicado')).toBe(true)
    expect((await api('DELETE', '/api/faturas/1')).status).toBe(204)
    expect((await api('GET', '/api/faturas/2')).dados.linhas[0].classe).toBe('certo')
    expect((await api('GET', '/api/faturas/1')).status).toBe(404)
  })
  test('aceite só vale em aberto e pode ser desfeito', async () => {
    const { linhas } = await importar()
    expect((await api('PUT', `/api/linhas/${linhas[0].id}/aceite`, { motivo: 'x' })).status).toBe(409)
    expect((await api('PUT', `/api/linhas/${linhas[1].id}/aceite`, { motivo: ' ' })).status).toBe(400)
    await api('PUT', `/api/linhas/${linhas[1].id}/aceite`, { motivo: 'ok' })
    expect((await api('PUT', `/api/linhas/${linhas[1].id}/aceite`, { motivo: null })).status).toBe(204)
    expect((await api('PUT', '/api/linhas/999/aceite', { motivo: 'x' })).status).toBe(404)
  })
})

describe('contestação', () => {
  test('ciclo até o crédito', async () => {
    const { linhas } = await importar()
    const ids = [linhas[1].id, linhas[2].id]
    expect((await api('POST', '/api/faturas/1/contestar', { linhas: ids })).status).toBe(201)
    expect((await api('POST', '/api/faturas/1/contestar', { linhas: ids })).status).toBe(409)
    let c = (await api('GET', '/api/contestacoes/1')).dados
    expect(c).toMatchObject({ protocolo: '2026-0001', saldo: { pedido: 7_000, situacao: 'aguardando' } })
    expect(c.texto).toContain('CT-e 3')

    expect((await api('POST', '/api/contestacoes/1/creditos', { valor: 1, data: '2026-03-25', referencia: 'x' })).status).toBe(409)
    expect((await api('PUT', '/api/contestacoes/1/respostas', { itens: [{ linhaId: ids[1], aprovado: 6_001 }] })).status).toBe(422)
    await api('PUT', '/api/contestacoes/1/respostas', { itens: [{ linhaId: ids[1], aprovado: 6_000 }, { linhaId: ids[0], aprovado: 0 }] })
    expect((await api('DELETE', '/api/contestacoes/1')).status).toBe(409)
    expect((await api('POST', '/api/contestacoes/1/creditos', { valor: 6_000, data: '2026-03-26', referencia: 'x' })).status).toBe(422)
    expect((await api('POST', '/api/contestacoes/1/creditos', { valor: 6_000, data: '2026-03-25', referencia: 'Fatura F-2' })).status).toBe(201)
    c = (await api('GET', '/api/contestacoes/1')).dados
    expect(c.saldo).toMatchObject({ aprovado: 6_000, negado: 1_000, aReceber: 0, situacao: 'encerrada' })
    // Baixar o aprovado abaixo do já creditado deixaria saldo negativo; a gravação inteira volta.
    expect((await api('PUT', '/api/contestacoes/1/respostas', { itens: [{ linhaId: ids[1], aprovado: 10 }] })).status).toBe(409)
    expect((await api('GET', '/api/contestacoes/1')).dados.saldo.aprovado).toBe(6_000)
    expect((await api('DELETE', '/api/contestacoes/1/creditos/1')).status).toBe(204)
    expect((await api('DELETE', '/api/contestacoes/1/creditos/1')).status).toBe(404)
  })
  test('cancelar reabre as linhas; linha certa não se contesta; tudo ou nada', async () => {
    const { linhas } = await importar()
    expect((await api('POST', '/api/faturas/1/contestar', { linhas: [linhas[1].id, linhas[0].id] })).status).toBe(409)
    expect(db.all('SELECT * FROM contestacao')).toEqual([])
    await api('POST', '/api/faturas/1/contestar', { linhas: [linhas[1].id] })
    expect((await api('DELETE', '/api/faturas/1')).status).toBe(409)
    expect((await api('DELETE', '/api/contestacoes/1')).status).toBe(204)
    expect((await api('GET', '/api/faturas/1')).dados.linhas[1].situacao).toBe('aberta')
  })
})

describe('cadastros', () => {
  test('tabela: vigência única, validada e presa à fatura conferida', async () => {
    expect((await api('POST', '/api/transportadoras/1/tabelas', cepTexto(TABELA))).status).toBe(409)
    expect((await api('POST', '/api/transportadoras/1/tabelas', { ...cepTexto(TABELA), vigencia: '2026-05-01', faixas: [3, 2, 1] })).status).toBe(422)
    await importar()
    expect((await api('DELETE', '/api/tabelas/1')).status).toBe(409)
    expect((await api('POST', '/api/transportadoras/1/tabelas', { ...cepTexto(TABELA), vigencia: '2026-05-01' })).status).toBe(201)
    expect((await api('DELETE', '/api/tabelas/2')).status).toBe(204)
    expect(db.get<{ n: number }>('SELECT count(*) n FROM regiao')!.n).toBe(2)
  })
  test('transportadora: nome único e edição', async () => {
    expect((await api('POST', '/api/transportadoras', { ...TRANSP, nome: 'ROTA SUL' })).status).toBe(409)
    expect((await api('PUT', '/api/transportadoras/1', { ...TRANSP, prazoDias: 5 })).status).toBe(200)
    expect((await api('GET', '/api/transportadoras/1')).dados.prazoDias).toBe(5)
    expect((await api('POST', '/api/transportadoras', { ...TRANSP, nome: 'X', cnpj: '1' })).status).toBe(400)
  })
  test('pedidos: importação é tudo ou nada', async () => {
    const r = await api('POST', '/api/pedidos/importar', { csv: PEDIDOS.replace('100;900', '102;902') })
    expect(r).toMatchObject({ status: 409, dados: { erro: 'Linha 3: pedido 101 já existe' } })
    expect((await api('GET', '/api/pedidos?busca=10')).dados.total).toBe(2)
    expect((await api('PUT', '/api/pedidos/99/reentregas', { quantidade: 1 })).status).toBe(404)
  })
  test('cotação', async () => {
    const r = await api('POST', '/api/cotar', { cep: '80010-000', valorNf: 100_000, pesoG: 8_000, medidas: '10x10x10' })
    expect(r.dados[0].calculo.total).toBe(3_050)
    expect((await api('POST', '/api/cotar', { cep: '01310-100', valorNf: 1, pesoG: 1, medidas: '1x1x1' })).dados[0].calculo).toBeNull()
    expect((await api('POST', '/api/cotar', { cep: '80010-000', valorNf: 1, pesoG: 1, medidas: 'x' })).status).toBe(400)
  })
})

describe('semente', () => {
  beforeEach(() => { db = abrirNode(); criarTabelas(db); semear(db, AGORA); app = createApp(db, () => AGORA) })
  test('é determinística, não repete e cobre todas as classes', async () => {
    const outra = abrirNode()
    criarTabelas(outra)
    semear(outra, AGORA)
    const soma = 'SELECT count(*) n, sum(cobrado) c, sum(devido) d FROM linha'
    expect(outra.get(soma)).toEqual(db.get(soma))
    const antes = db.get('SELECT count(*) n FROM pedido')
    semear(db, AGORA)
    expect(db.get('SELECT count(*) n FROM pedido')).toEqual(antes)
    const { faturaId } = (await api('GET', '/api/resumo')).dados
    const f = (await api('GET', `/api/faturas/${faturaId}`)).dados
    expect(new Set(f.linhas.map((l: any) => l.classe)).size).toBe(8)
    const situacoes = (await api('GET', '/api/contestacoes')).dados.map((c: any) => c.saldo.situacao)
    expect(new Set(situacoes)).toEqual(new Set(['aguardando', 'atrasada', 'a-creditar', 'encerrada']))
  })
  test('a fatura de exemplo importa sem erro e traz divergências', async () => {
    const { csv } = (await api('GET', '/api/faturas/exemplo?transportadora=1')).dados
    const p = (await api('POST', '/api/faturas/previa', { transportadoraId: 1, csv })).dados
    expect(p.erros).toEqual([])
    expect(p.funil.contestar).toBeGreaterThan(0)
  })
  test('análise fecha com as faturas', async () => {
    const a = (await api('GET', '/api/analise?dias=365')).dados
    const f = (await api('GET', '/api/faturas')).dados
    const soma = (l: any[], k: string) => l.reduce((s, x) => s + x[k], 0)
    expect(a.total.cobrado).toBe(soma(f, 'cobrado'))
    expect(soma(a.ufs, 'cobrado')).toBe(a.total.cobrado)
    expect(soma(a.transportadoras, 'liquido')).toBe(a.total.liquido)
    expect((await api('GET', '/api/analise?dias=0')).status).toBe(400)
  })
})
