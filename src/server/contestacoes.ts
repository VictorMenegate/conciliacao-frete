import type { Classe } from '../core/conciliacao.ts'
import { redigirContestacao, saldoContestacao, type ItemTexto } from '../core/contestacao.ts'
import { reais } from '../core/texto.ts'
import { acharTransportadora } from './cadastros.ts'
import type { Db } from './db.ts'
import { ErroDeRegra } from './erros.ts'
import { acharFatura } from './faturas.ts'

export const LOJA = 'Ferragens Aurora'

export function contestar(db: Db, faturaId: number, ids: number[], hoje: string) {
  const f = acharFatura(db, faturaId)
  if (hoje < f.emissao) throw new ErroDeRegra('Fatura com emissão no futuro')
  const t = acharTransportadora(db, f.transportadoraId)
  return db.tx(() => {
    const itens = [...new Set(ids)].map((id) => {
      const l = db.get<ItemTexto & { id: number; situacao: string }>(`SELECT l.id, l.cte, l.pedido_texto pedido, coalesce(p.nf, l.nf) nf, l.classe, l.cobrado, l.devido, l.motivo, l.pista, l.situacao
        FROM linha l LEFT JOIN pedido p ON p.id = l.pedido_id WHERE l.id = ? AND l.fatura_id = ?`, id, faturaId)
      if (!l) throw new ErroDeRegra('Cobrança não encontrada nesta fatura', 404)
      if (l.situacao !== 'aberta') throw new ErroDeRegra(`CT-e ${l.cte} não está em aberto`, 409)
      return l
    })
    const ano = hoje.slice(0, 4)
    const ultimo = db.get<{ n: number }>(`SELECT coalesce(max(CAST(substr(protocolo, 6) AS INTEGER)), 0) n FROM contestacao WHERE protocolo LIKE ?`, `${ano}-%`)!.n
    const protocolo = `${ano}-${String(ultimo + 1).padStart(4, '0')}`
    const texto = redigirContestacao({ protocolo, transportadora: t.nome, fatura: f.numero, emissao: f.emissao, loja: LOJA, prazoDias: t.prazoDias, itens })
    const { id } = db.run('INSERT INTO contestacao (fatura_id, protocolo, enviada_em, texto) VALUES (?, ?, ?, ?)', faturaId, protocolo, hoje, texto)
    for (const i of itens) {
      db.run('INSERT INTO contestacao_item (linha_id, contestacao_id, valor) VALUES (?, ?, ?)', i.id, id, i.cobrado - i.devido)
      db.run(`UPDATE linha SET situacao = 'contestada' WHERE id = ?`, i.id)
    }
    return id
  })
}

interface Cabeca { id: number; protocolo: string; enviadaEm: string; faturaId: number; fatura: string; transportadora: string; email: string; prazoDias: number; texto: string }
export interface ItemContestacao { linhaId: number; cte: string; pedido: string; classe: Classe; motivo: string; valor: number; aprovado: number | null; respondidoEm: string | null }
export interface Credito { id: number; valor: number; data: string; referencia: string }
const CABECA = `SELECT c.id, c.protocolo, c.enviada_em enviadaEm, f.id faturaId, f.numero fatura, t.nome transportadora, t.email, t.prazo_dias prazoDias, c.texto
  FROM contestacao c JOIN fatura f ON f.id = c.fatura_id JOIN transportadora t ON t.id = f.transportadora_id`
const itensDe = (db: Db, id: number) => db.all<ItemContestacao>(`SELECT l.id linhaId, l.cte, l.pedido_texto pedido, l.classe, l.motivo, i.valor, i.aprovado, i.respondido_em respondidoEm
  FROM contestacao_item i JOIN linha l ON l.id = i.linha_id WHERE i.contestacao_id = ? ORDER BY i.valor DESC, l.id`, id)
const creditosDe = (db: Db, id: number) => db.all<Credito>('SELECT id, valor, data, referencia FROM credito WHERE contestacao_id = ? ORDER BY data, id', id)

function montar(db: Db, c: Cabeca, hoje: string) {
  const itens = itensDe(db, c.id)
  const creditos = creditosDe(db, c.id)
  return { ...c, itens, creditos, saldo: saldoContestacao(itens, creditos.map((x) => x.valor), c.enviadaEm, c.prazoDias, hoje) }
}
export const listarContestacoes = (db: Db, hoje: string) =>
  db.all<Cabeca>(`${CABECA} ORDER BY c.enviada_em DESC, c.id DESC`).map((c) => {
    const { itens, creditos: _c, texto: _t, ...resto } = montar(db, c, hoje)
    return { ...resto, quantidade: itens.length }
  })
export function detalharContestacao(db: Db, id: number, hoje: string) {
  const c = db.get<Cabeca>(`${CABECA} WHERE c.id = ?`, id)
  if (!c) throw new ErroDeRegra('Contestação não encontrada', 404)
  return montar(db, c, hoje)
}

export function responder(db: Db, id: number, respostas: { linhaId: number; aprovado: number | null }[], hoje: string) {
  const c = detalharContestacao(db, id, hoje)
  db.tx(() => {
    for (const r of respostas) {
      const item = c.itens.find((i) => i.linhaId === r.linhaId)
      if (!item) throw new ErroDeRegra('Cobrança fora desta contestação', 404)
      if (r.aprovado !== null && r.aprovado > item.valor) throw new ErroDeRegra(`CT-e ${item.cte}: aprovado maior que ${reais(item.valor)}`)
      db.run('UPDATE contestacao_item SET aprovado = ?, respondido_em = ? WHERE linha_id = ?', r.aprovado, r.aprovado === null ? null : hoje, r.linhaId)
    }
    const { saldo } = detalharContestacao(db, id, hoje)
    if (saldo.aReceber < 0) throw new ErroDeRegra(`Já foram creditados ${reais(saldo.creditado)}; o aprovado não pode ficar abaixo`, 409)
  })
}
export function creditar(db: Db, id: number, d: { valor: number; data: string; referencia: string }, hoje: string) {
  const c = detalharContestacao(db, id, hoje)
  if (d.data < c.enviadaEm) throw new ErroDeRegra('Crédito anterior à contestação')
  if (d.data > hoje) throw new ErroDeRegra('Crédito com data futura')
  if (d.valor > c.saldo.aReceber) throw new ErroDeRegra(`Só há ${reais(c.saldo.aReceber)} a receber`, 409)
  return db.run('INSERT INTO credito (contestacao_id, valor, data, referencia) VALUES (?, ?, ?, ?)', id, d.valor, d.data, d.referencia).id
}
export function estornarCredito(db: Db, id: number, creditoId: number) {
  if (!db.run('DELETE FROM credito WHERE id = ? AND contestacao_id = ?', creditoId, id).mudou) throw new ErroDeRegra('Crédito não encontrado', 404)
}
export function cancelarContestacao(db: Db, id: number, hoje: string) {
  const c = detalharContestacao(db, id, hoje)
  if (c.itens.some((i) => i.aprovado !== null)) throw new ErroDeRegra('A transportadora já respondeu; não dá para cancelar', 409)
  db.tx(() => {
    for (const i of c.itens) db.run(`UPDATE linha SET situacao = 'aberta' WHERE id = ?`, i.linhaId)
    db.run('DELETE FROM contestacao WHERE id = ?', id)
  })
}
