import { Hono } from 'hono'
import { z } from 'zod'
import { agrupar, type Cobranca } from '../core/analise.ts'
import { lerCep } from '../core/cep.ts'
import type { Classe } from '../core/conciliacao.ts'
import { escreverCsv, interpretarFatura, interpretarPedidos, lerMedidas } from '../core/csv.ts'
import { dataValida, isoDia, somarDias } from '../core/texto.ts'
import {
  acharTransportadora, autorizarReentregas, casarPedido, cotar, criarTabela, excluirTabela, inserirPedidos, listarPedidos, listarTransportadoras, salvarTransportadora, tabelasDe,
} from './cadastros.ts'
import { cancelarContestacao, contestar, creditar, detalharContestacao, estornarCredito, listarContestacoes, responder } from './contestacoes.ts'
import type { Db } from './db.ts'
import { ErroDeRegra, tratarErros } from './erros.ts'
import { aceitarLinha, detalharFatura, excluirFatura, faturaDaVez, importarFatura, listarFaturas, preverFatura, reconferir } from './faturas.ts'
import { simularCobranca, sorteio } from './gerador.ts'

const id = z.coerce.number().int().positive()
const texto = (max: number) => z.string().trim().min(1, 'obrigatório').max(max)
const dia = z.string().refine(dataValida, 'data inválida')
const centavos = z.number().int().min(0).max(100_000_000)
const bp = z.number().int().min(0).max(10_000)
const csv = z.string().min(1, 'Arquivo vazio').max(2_000_000, 'Arquivo grande demais')
const cep = z.string().transform((t, c) => lerCep(t) ?? (c.addIssue({ code: 'custom', message: 'CEP inválido' }), z.NEVER))

const Transportadora = z.object({
  nome: texto(60), cnpj: z.string().trim().regex(/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/, 'use 00.000.000/0000-00'), email: z.email('e-mail inválido'),
  toleranciaCentavos: centavos, toleranciaBp: bp, prazoDias: z.number().int().min(1).max(120),
})
const Tabela = z.object({
  vigencia: dia, fatorCubagem: z.number().int().min(1).max(2000), adValoremBp: bp, grisBp: bp, grisMinimo: centavos, pedagio: centavos, minimo: centavos, reentregaBp: bp,
  faixas: z.array(z.number().int().positive().max(100_000_000)).max(20),
  regioes: z.array(z.object({ nome: texto(60), cepIni: cep, cepFim: cep, precos: z.array(centavos), excedenteKg: centavos })).max(200),
})
const Arquivo = z.object({ transportadoraId: id, csv })
const Fatura = Arquivo.extend({ numero: texto(30), emissao: dia, vencimento: dia, totalDeclarado: centavos.nullish() })

export function createApp(db: Db, agora: () => Date = () => new Date()) {
  const app = new Hono()
  tratarErros(app)
  const hoje = () => isoDia(agora())

  app.get('/api/resumo', (c) => {
    const situacoes = listarContestacoes(db, hoje()).map((x) => x.saldo.situacao)
    return c.json({
      faturaId: faturaDaVez(db),
      faturasAbertas: db.get<{ n: number }>(`SELECT count(DISTINCT fatura_id) n FROM linha WHERE situacao = 'aberta'`)!.n,
      atrasadas: situacoes.filter((s) => s === 'atrasada').length,
    })
  })

  app.get('/api/faturas', (c) => c.json(listarFaturas(db)))
  app.get('/api/faturas/exemplo', (c) => {
    const t = acharTransportadora(db, id.parse(c.req.query('transportadora')))
    const pendentes = db.all<{ numero: string }>(`SELECT p.numero FROM pedido p WHERE p.transportadora_id = ? AND NOT EXISTS (SELECT 1 FROM linha l WHERE l.pedido_id = p.id) ORDER BY p.id LIMIT 25`, t.id)
    if (!pendentes.length) throw new ErroDeRegra('Todos os pedidos desta transportadora já foram cobrados', 409)
    const cte = db.get<{ n: number }>('SELECT coalesce(max(CAST(cte AS INTEGER)), 0) + 100 n FROM linha')!.n
    const linhas = simularCobranca(pendentes.map((p) => casarPedido(db, p.numero, '')!), tabelasDe(db, t.id), ['peso', 'duplicado', 'tabela', 'tolerancia', 'reentrega', 'sem-pedido', 'peso'], cte, sorteio(cte))
    const br = (n: number, casas: number) => n.toFixed(casas).replace('.', ',')
    return c.json({ csv: escreverCsv([['CT-e', 'Pedido', 'NF', 'Tipo', 'Peso', 'Valor'], ...linhas.map((l) => [l.cte, l.pedido, l.nf, l.tipo, br((l.pesoG ?? 0) / 1000, 3), br(l.cobrado / 100, 2)])]) })
  })
  app.post('/api/faturas/previa', async (c) => {
    const d = Arquivo.parse(await c.req.json())
    acharTransportadora(db, d.transportadoraId)
    const { linhas, erros } = interpretarFatura(d.csv)
    return c.json({ linhas: linhas.length, erros: erros.slice(0, 50), funil: erros.length ? null : preverFatura(db, d.transportadoraId, linhas) })
  })
  app.post('/api/faturas', async (c) => {
    const d = Fatura.parse(await c.req.json())
    const { linhas, erros } = interpretarFatura(d.csv)
    if (erros[0]) throw new ErroDeRegra(`Linha ${erros[0].linha}: ${erros[0].erro}`)
    return c.json({ id: importarFatura(db, d, linhas) }, 201)
  })
  app.get('/api/faturas/:id', (c) => c.json(detalharFatura(db, id.parse(c.req.param('id')))))
  app.delete('/api/faturas/:id', (c) => { excluirFatura(db, id.parse(c.req.param('id'))); return c.body(null, 204) })
  app.post('/api/faturas/:id/reconferir', (c) => c.json({ mudaram: reconferir(db, id.parse(c.req.param('id'))) }))
  app.post('/api/faturas/:id/contestar', async (c) => {
    const { linhas } = z.object({ linhas: z.array(id).min(1, 'escolha ao menos uma cobrança') }).parse(await c.req.json())
    return c.json({ id: contestar(db, id.parse(c.req.param('id')), linhas, hoje()) }, 201)
  })
  app.put('/api/linhas/:id/aceite', async (c) => {
    const { motivo } = z.object({ motivo: texto(200).nullable() }).parse(await c.req.json())
    aceitarLinha(db, id.parse(c.req.param('id')), motivo)
    return c.body(null, 204)
  })

  app.get('/api/contestacoes', (c) => c.json(listarContestacoes(db, hoje())))
  app.get('/api/contestacoes/:id', (c) => c.json(detalharContestacao(db, id.parse(c.req.param('id')), hoje())))
  app.delete('/api/contestacoes/:id', (c) => { cancelarContestacao(db, id.parse(c.req.param('id')), hoje()); return c.body(null, 204) })
  app.put('/api/contestacoes/:id/respostas', async (c) => {
    const { itens } = z.object({ itens: z.array(z.object({ linhaId: id, aprovado: centavos.nullable() })).min(1) }).parse(await c.req.json())
    responder(db, id.parse(c.req.param('id')), itens, hoje())
    return c.body(null, 204)
  })
  app.post('/api/contestacoes/:id/creditos', async (c) => {
    const d = z.object({ valor: centavos.min(1), data: dia, referencia: texto(100) }).parse(await c.req.json())
    return c.json({ id: creditar(db, id.parse(c.req.param('id')), d, hoje()) }, 201)
  })
  app.delete('/api/contestacoes/:id/creditos/:credito', (c) => {
    estornarCredito(db, id.parse(c.req.param('id')), id.parse(c.req.param('credito')))
    return c.body(null, 204)
  })

  app.get('/api/analise', (c) => {
    const dias = z.coerce.number().int().min(1).max(3650).default(90).parse(c.req.query('dias'))
    const linhas = db.all<Cobranca & { faturaId: number; linhaId: number; pedido: string; classe: Classe; tipo: string }>(`SELECT l.id linhaId, l.fatura_id faturaId, l.pedido_texto pedido, l.classe, l.tipo, t.nome transportadora, p.uf,
      l.pedido_id pedidoId, coalesce(p.valor, 0) venda, coalesce(p.cotado, 0) cotado, l.cobrado, max(0, l.cobrado - l.devido) excesso, coalesce(i.aprovado, 0) recuperado
      FROM linha l JOIN fatura f ON f.id = l.fatura_id JOIN transportadora t ON t.id = f.transportadora_id LEFT JOIN pedido p ON p.id = l.pedido_id LEFT JOIN contestacao_item i ON i.linha_id = l.id
      WHERE f.emissao >= ? ORDER BY l.id`, somarDias(hoje(), -dias))
    return c.json({
      total: agrupar(linhas, () => 'Total')[0] ?? null,
      transportadoras: agrupar(linhas, (l) => l.transportadora),
      ufs: agrupar(linhas, (l) => l.uf ?? 'Sem UF'),
      pontos: linhas.filter((l) => l.pedidoId !== null && l.tipo === 'entrega' && l.classe !== 'duplicado')
        .map((l) => ({ linhaId: l.linhaId, faturaId: l.faturaId, pedido: l.pedido, transportadora: l.transportadora, classe: l.classe, cotado: l.cotado, cobrado: l.cobrado })),
    })
  })

  app.get('/api/transportadoras', (c) => c.json(listarTransportadoras(db)))
  app.get('/api/transportadoras/:id', (c) => {
    const t = acharTransportadora(db, id.parse(c.req.param('id')))
    return c.json({ ...t, hoje: hoje(), tabelas: tabelasDe(db, t.id) })
  })
  app.post('/api/transportadoras', async (c) => c.json({ id: salvarTransportadora(db, Transportadora.parse(await c.req.json())) }, 201))
  app.put('/api/transportadoras/:id', async (c) => c.json({ id: salvarTransportadora(db, Transportadora.parse(await c.req.json()), id.parse(c.req.param('id'))) }))
  app.post('/api/transportadoras/:id/tabelas', async (c) => c.json({ id: criarTabela(db, id.parse(c.req.param('id')), Tabela.parse(await c.req.json())) }, 201))
  app.delete('/api/tabelas/:id', (c) => { excluirTabela(db, id.parse(c.req.param('id'))); return c.body(null, 204) })
  app.post('/api/cotar', async (c) => {
    const d = z.object({
      cep, valorNf: centavos.min(1), pesoG: z.number().int().positive().max(100_000_000),
      medidas: z.string().transform((t, x) => lerMedidas(t) ?? (x.addIssue({ code: 'custom', message: 'use 40x30x20' }), z.NEVER)),
    }).parse(await c.req.json())
    return c.json(cotar(db, { ...d, volumes: d.medidas }, hoje()))
  })

  app.get('/api/pedidos', (c) => {
    const q = z.object({ busca: z.string().trim().max(40).default(''), transportadora: z.coerce.number().int().min(0).default(0), pagina: z.coerce.number().int().min(1).default(1) }).parse(c.req.query())
    return c.json(listarPedidos(db, q.busca, q.transportadora, q.pagina))
  })
  app.post('/api/pedidos/importar', async (c) => {
    const { pedidos, erros } = interpretarPedidos(z.object({ csv }).parse(await c.req.json()).csv)
    if (erros.length) throw new ErroDeRegra(erros.slice(0, 8).map((e) => `Linha ${e.linha}: ${e.erro}`).join('; '))
    return c.json({ importados: inserirPedidos(db, pedidos) }, 201)
  })
  app.put('/api/pedidos/:id/reentregas', async (c) => {
    const { quantidade } = z.object({ quantidade: z.number().int().min(0).max(9) }).parse(await c.req.json())
    autorizarReentregas(db, id.parse(c.req.param('id')), quantidade)
    return c.body(null, 204)
  })
  return app
}
