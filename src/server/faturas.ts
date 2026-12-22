import { CONTESTAVEIS, conciliar, montarFunil, type Classe, type JaCobrado, type LinhaFatura, type Resultado } from '../core/conciliacao.ts'
import type { Calculo } from '../core/frete.ts'
import { reais } from '../core/texto.ts'
import { acharTransportadora, casarPedido, tabelasDe } from './cadastros.ts'
import type { Db } from './db.ts'
import { ErroDeRegra } from './erros.ts'

export interface NovaFatura { transportadoraId: number; numero: string; emissao: string; vencimento: string; totalDeclarado?: number | null }
interface FaturaDb { id: number; transportadoraId: number; transportadora: string; numero: string; emissao: string; vencimento: string }
const FATURA = 'SELECT f.id, f.transportadora_id transportadoraId, t.nome transportadora, f.numero, f.emissao, f.vencimento FROM fatura f JOIN transportadora t ON t.id = f.transportadora_id'

export function acharFatura(db: Db, id: number) {
  const f = db.get<FaturaDb>(`${FATURA} WHERE f.id = ?`, id)
  if (!f) throw new ErroDeRegra('Fatura não encontrada', 404)
  return f
}

/** "Anterior" é a importada antes, não a emitida antes: a primeira cobrança que entrou é a que vale. */
function conferir(db: Db, transportadoraId: number, linhas: LinhaFatura[], antesDaFatura = Number.MAX_SAFE_INTEGER): Resultado[] {
  const t = acharTransportadora(db, transportadoraId)
  return conciliar(linhas, {
    transportadoraId,
    tabelas: tabelasDe(db, transportadoraId),
    tolerancia: { centavos: t.toleranciaCentavos, bp: t.toleranciaBp },
    acharPedido: (l) => casarPedido(db, l.pedido, l.nf),
    anteriores: db.all<JaCobrado>(`SELECT l.cte, l.pedido_id pedidoId, l.tipo, f.numero fatura FROM linha l JOIN fatura f ON f.id = l.fatura_id
      WHERE f.transportadora_id = ? AND f.id < ? ORDER BY f.id, l.posicao`, transportadoraId, antesDaFatura),
  })
}
const situacaoInicial = (r: Resultado) => (CONTESTAVEIS.includes(r.classe) ? 'aberta' : 'ok')
const camposResultado = (r: Resultado) => [r.pedidoId, r.memoria?.tabelaId || null, r.classe, r.devido, r.partePeso, r.parteTabela, r.motivo, r.pista, r.memoria && JSON.stringify(r.memoria), situacaoInicial(r)]

export function preverFatura(db: Db, transportadoraId: number, linhas: LinhaFatura[]) {
  const r = conferir(db, transportadoraId, linhas)
  return montarFunil(linhas.map((l, i) => ({ cobrado: l.cobrado, devido: r[i]!.devido, classe: r[i]!.classe })))
}

export function importarFatura(db: Db, d: NovaFatura, linhas: LinhaFatura[]) {
  if (db.get('SELECT 1 FROM fatura WHERE transportadora_id = ? AND numero = ?', d.transportadoraId, d.numero)) throw new ErroDeRegra(`A fatura ${d.numero} já foi importada`, 409)
  if (d.vencimento < d.emissao) throw new ErroDeRegra('Vencimento antes da emissão')
  const soma = linhas.reduce((s, l) => s + l.cobrado, 0)
  if (d.totalDeclarado != null && d.totalDeclarado !== soma) throw new ErroDeRegra(`As linhas somam ${reais(soma)}; o total informado é ${reais(d.totalDeclarado)}`)
  return db.tx(() => {
    const resultados = conferir(db, d.transportadoraId, linhas)
    const { id } = db.run('INSERT INTO fatura (transportadora_id, numero, emissao, vencimento) VALUES (?, ?, ?, ?)', d.transportadoraId, d.numero, d.emissao, d.vencimento)
    linhas.forEach((l, i) => db.run(`INSERT INTO linha (fatura_id, posicao, cte, pedido_texto, nf, tipo, peso_g, cobrado, pedido_id, tabela_id, classe, devido, parte_peso, parte_tabela, motivo, pista, memoria, situacao)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, i + 1, l.cte, l.pedido, l.nf, l.tipo, l.pesoG, l.cobrado, ...camposResultado(resultados[i]!)))
    return id
  })
}

/** Refaz a conta com pedidos e tabelas de agora. Linha contestada ou aceita é decisão tomada e não muda. */
export function reconferir(db: Db, faturaId: number) {
  const f = acharFatura(db, faturaId)
  return db.tx(() => {
    const linhas = db.all<LinhaFatura & { id: number; situacao: string; classe: Classe; devido: number }>(
      'SELECT id, cte, pedido_texto pedido, nf, tipo, peso_g pesoG, cobrado, situacao, classe, devido FROM linha WHERE fatura_id = ? ORDER BY posicao', faturaId)
    let mudaram = 0
    conferir(db, f.transportadoraId, linhas, faturaId).forEach((r, i) => {
      const l = linhas[i]!
      if (l.situacao !== 'ok' && l.situacao !== 'aberta') return
      if (r.classe !== l.classe || r.devido !== l.devido) mudaram++
      db.run('UPDATE linha SET pedido_id = ?, tabela_id = ?, classe = ?, devido = ?, parte_peso = ?, parte_tabela = ?, motivo = ?, pista = ?, memoria = ?, situacao = ? WHERE id = ?', ...camposResultado(r), l.id)
    })
    return mudaram
  })
}

export function excluirFatura(db: Db, id: number) {
  const f = acharFatura(db, id)
  if (db.get('SELECT 1 FROM contestacao WHERE fatura_id = ?', id)) throw new ErroDeRegra('Fatura com contestação não pode ser excluída', 409)
  db.tx(() => {
    db.run('DELETE FROM fatura WHERE id = ?', id)
    // As seguintes podem ter linhas marcadas como duplicadas por causa desta.
    for (const p of db.all<{ id: number }>('SELECT id FROM fatura WHERE transportadora_id = ? AND id > ? ORDER BY id', f.transportadoraId, id)) reconferir(db, p.id)
  })
}

const SOMAS = `count(l.id) linhas, coalesce(sum(l.cobrado), 0) cobrado,
  coalesce(sum(CASE WHEN l.situacao = 'aberta' THEN l.cobrado - l.devido END), 0) aContestar,
  coalesce(sum(CASE WHEN l.situacao = 'contestada' THEN l.cobrado - l.devido END), 0) contestado,
  coalesce(sum(CASE WHEN l.situacao = 'aberta' THEN 1 END), 0) abertas`
export const listarFaturas = (db: Db) => db.all(`SELECT f.id, f.numero, f.emissao, f.vencimento, t.nome transportadora, ${SOMAS},
  (SELECT coalesce(sum(c.valor), 0) FROM credito c JOIN contestacao x ON x.id = c.contestacao_id WHERE x.fatura_id = f.id) creditado
  FROM fatura f JOIN transportadora t ON t.id = f.transportadora_id LEFT JOIN linha l ON l.fatura_id = f.id GROUP BY f.id ORDER BY f.emissao DESC, f.id DESC`)

export interface LinhaTela {
  id: number; posicao: number; cte: string; pedido: string; nf: string; tipo: 'entrega' | 'reentrega'; pesoG: number | null; cobrado: number; devido: number; classe: Classe
  partePeso: number; parteTabela: number; motivo: string; pista: string | null; memoria: Calculo | null; situacao: 'ok' | 'aberta' | 'aceita' | 'contestada'; aceite: string | null
  pedidoId: number | null; reentregas: number | null; cep: number | null; cotado: number | null; valorNf: number | null; despacho: string | null; contestacaoId: number | null; aprovado: number | null
}
export function detalharFatura(db: Db, id: number) {
  const fatura = acharFatura(db, id)
  const linhas = db.all<Omit<LinhaTela, 'memoria'> & { memoria: string | null }>(`SELECT l.id, l.posicao, l.cte, l.pedido_texto pedido, coalesce(p.nf, l.nf) nf, l.tipo, l.peso_g pesoG, l.cobrado, l.devido, l.classe,
    l.parte_peso partePeso, l.parte_tabela parteTabela, l.motivo, l.pista, l.memoria, l.situacao, l.aceite, l.pedido_id pedidoId, p.reentregas, p.cep, p.cotado, p.valor valorNf, p.data despacho, i.contestacao_id contestacaoId, i.aprovado
    FROM linha l LEFT JOIN pedido p ON p.id = l.pedido_id LEFT JOIN contestacao_item i ON i.linha_id = l.id WHERE l.fatura_id = ? ORDER BY l.posicao`, id)
    .map((l): LinhaTela => ({ ...l, memoria: l.memoria ? JSON.parse(l.memoria) as Calculo : null }))
  return { fatura, funil: montarFunil(linhas), linhas }
}

/** Fatura que abre a tela inicial: a mais recente com algo a decidir. */
export const faturaDaVez = (db: Db) =>
  db.get<{ id: number }>(`SELECT f.id FROM fatura f ORDER BY EXISTS (SELECT 1 FROM linha l WHERE l.fatura_id = f.id AND l.situacao = 'aberta') DESC, f.emissao DESC, f.id DESC LIMIT 1`)?.id ?? null

export function aceitarLinha(db: Db, id: number, motivo: string | null) {
  const l = db.get<{ situacao: string }>('SELECT situacao FROM linha WHERE id = ?', id)
  if (!l) throw new ErroDeRegra('Cobrança não encontrada', 404)
  const de = motivo === null ? 'aceita' : 'aberta'
  if (l.situacao !== de) throw new ErroDeRegra(motivo === null ? 'Esta cobrança não está aceita' : 'Só dá para aceitar cobrança em aberto', 409)
  db.run('UPDATE linha SET situacao = ?, aceite = ? WHERE id = ?', motivo === null ? 'aberta' : 'aceita', motivo, id)
}
