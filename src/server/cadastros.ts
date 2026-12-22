import { ufDoCep } from '../core/cep.ts'
import type { PedidoCsv } from '../core/csv.ts'
import type { Pedido } from '../core/conciliacao.ts'
import { calcularFrete, tabelaVigente, validarTabela, type Regiao, type Remessa, type Tabela, type Volume } from '../core/frete.ts'
import { dataBr } from '../core/texto.ts'
import type { Db } from './db.ts'
import { ErroDeRegra } from './erros.ts'

export interface Transportadora { id: number; nome: string; cnpj: string; email: string; toleranciaCentavos: number; toleranciaBp: number; prazoDias: number }
export type DadosTransportadora = Omit<Transportadora, 'id'>
const COLUNAS = 'id, nome, cnpj, email, tolerancia_centavos toleranciaCentavos, tolerancia_bp toleranciaBp, prazo_dias prazoDias'

export const listarTransportadoras = (db: Db) => db.all<Transportadora>(`SELECT ${COLUNAS} FROM transportadora ORDER BY nome`)
export function acharTransportadora(db: Db, id: number) {
  const t = db.get<Transportadora>(`SELECT ${COLUNAS} FROM transportadora WHERE id = ?`, id)
  if (!t) throw new ErroDeRegra('Transportadora não encontrada', 404)
  return t
}
export function salvarTransportadora(db: Db, d: DadosTransportadora, id?: number) {
  if (id) acharTransportadora(db, id)
  if (db.get('SELECT 1 FROM transportadora WHERE nome = ? AND id <> ?', d.nome, id ?? 0)) throw new ErroDeRegra('Já existe uma transportadora com esse nome', 409)
  const v = [d.nome, d.cnpj, d.email, d.toleranciaCentavos, d.toleranciaBp, d.prazoDias]
  if (!id) return db.run('INSERT INTO transportadora (nome, cnpj, email, tolerancia_centavos, tolerancia_bp, prazo_dias) VALUES (?, ?, ?, ?, ?, ?)', ...v).id
  db.run('UPDATE transportadora SET nome = ?, cnpj = ?, email = ?, tolerancia_centavos = ?, tolerancia_bp = ?, prazo_dias = ? WHERE id = ?', ...v, id)
  return id
}

export function tabelasDe(db: Db, transportadoraId: number): Tabela[] {
  const tabelas = db.all<Omit<Tabela, 'faixas' | 'regioes'>>(`SELECT id, vigencia, fator_cubagem fatorCubagem, ad_valorem_bp adValoremBp, gris_bp grisBp, gris_minimo grisMinimo,
    pedagio, minimo, reentrega_bp reentregaBp FROM tabela WHERE transportadora_id = ? ORDER BY vigencia DESC`, transportadoraId)
  const regioes = db.all<Omit<Regiao, 'precos'> & { id: number; tabelaId: number }>(`SELECT r.id, r.tabela_id tabelaId, r.nome, r.cep_ini cepIni, r.cep_fim cepFim, r.excedente_kg excedenteKg
    FROM regiao r JOIN tabela t ON t.id = r.tabela_id WHERE t.transportadora_id = ? ORDER BY r.id`, transportadoraId)
  const precos = db.all<{ regiaoId: number; ate: number; valor: number }>(`SELECT p.regiao_id regiaoId, p.ate_g ate, p.valor FROM preco p JOIN regiao r ON r.id = p.regiao_id
    JOIN tabela t ON t.id = r.tabela_id WHERE t.transportadora_id = ? ORDER BY p.regiao_id, p.ate_g`, transportadoraId)
  return tabelas.map((t) => {
    const minhas = regioes.filter((r) => r.tabelaId === t.id)
    return {
      ...t,
      faixas: precos.filter((p) => p.regiaoId === minhas[0]?.id).map((p) => p.ate),
      regioes: minhas.map((r) => ({ nome: r.nome, cepIni: r.cepIni, cepFim: r.cepFim, excedenteKg: r.excedenteKg, precos: precos.filter((p) => p.regiaoId === r.id).map((p) => p.valor) })),
    }
  })
}

export function criarTabela(db: Db, transportadoraId: number, t: Omit<Tabela, 'id'>) {
  acharTransportadora(db, transportadoraId)
  const erros = validarTabela(t)
  if (erros.length) throw new ErroDeRegra(erros.join('; '))
  if (db.get('SELECT 1 FROM tabela WHERE transportadora_id = ? AND vigencia = ?', transportadoraId, t.vigencia)) {
    throw new ErroDeRegra(`Já existe tabela a partir de ${dataBr(t.vigencia)}`, 409)
  }
  return db.tx(() => {
    const { id } = db.run('INSERT INTO tabela (transportadora_id, vigencia, fator_cubagem, ad_valorem_bp, gris_bp, gris_minimo, pedagio, minimo, reentrega_bp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      transportadoraId, t.vigencia, t.fatorCubagem, t.adValoremBp, t.grisBp, t.grisMinimo, t.pedagio, t.minimo, t.reentregaBp)
    for (const r of t.regioes) {
      const regiao = db.run('INSERT INTO regiao (tabela_id, nome, cep_ini, cep_fim, excedente_kg) VALUES (?, ?, ?, ?, ?)', id, r.nome, r.cepIni, r.cepFim, r.excedenteKg).id
      r.precos.forEach((p, i) => db.run('INSERT INTO preco (regiao_id, ate_g, valor) VALUES (?, ?, ?)', regiao, t.faixas[i]!, p))
    }
    return id
  })
}
export function excluirTabela(db: Db, id: number) {
  if (!db.get('SELECT 1 FROM tabela WHERE id = ?', id)) throw new ErroDeRegra('Tabela não encontrada', 404)
  if (db.get('SELECT 1 FROM linha WHERE tabela_id = ?', id)) throw new ErroDeRegra('Tabela já usada em fatura conferida', 409)
  db.run('DELETE FROM tabela WHERE id = ?', id)
}

/** Mesma remessa em todas as transportadoras, da mais barata para a mais cara; sem atendimento vai ao fim. */
export function cotar(db: Db, remessa: Remessa, dia: string) {
  return listarTransportadoras(db).map((t) => {
    const tabela = tabelaVigente(tabelasDe(db, t.id), dia)
    return { id: t.id, nome: t.nome, calculo: tabela && calcularFrete(tabela, remessa) }
  }).sort((a, b) => (a.calculo?.total ?? Infinity) - (b.calculo?.total ?? Infinity) || a.id - b.id)
}

const PEDIDO = `SELECT p.id, p.numero, p.nf, p.data, p.cep, p.transportadora_id transportadoraId, t.nome transportadora, p.valor valorNf, p.peso_g pesoG, p.cotado, p.reentregas
  FROM pedido p JOIN transportadora t ON t.id = p.transportadora_id`
const comVolumes = (db: Db, p: Omit<Pedido, 'volumes'>): Pedido => ({ ...p, volumes: db.all<Volume>('SELECT quantidade, c, l, a FROM volume WHERE pedido_id = ? ORDER BY id', p.id) })

/** O número do pedido manda; a nota fiscal só serve quando ele não existe. */
export function casarPedido(db: Db, numero: string, nf: string): Pedido | null {
  const p = (numero && db.get<Omit<Pedido, 'volumes'>>(`${PEDIDO} WHERE p.numero = ?`, numero)) || (nf && db.get<Omit<Pedido, 'volumes'>>(`${PEDIDO} WHERE p.nf = ?`, nf))
  return p ? comVolumes(db, p) : null
}
const POR_PAGINA = 40
export function listarPedidos(db: Db, busca: string, transportadoraId: number, pagina: number) {
  const filtro = `(? = '' OR p.numero LIKE ? OR p.nf LIKE ?) AND (? = 0 OR p.transportadora_id = ?)`
  const like = `${busca.replace(/[%_]/g, '')}%`
  const args = [busca, like, like, transportadoraId, transportadoraId]
  const total = db.get<{ n: number }>(`SELECT count(*) n FROM pedido p WHERE ${filtro}`, ...args)!.n
  const pedidos = db.all(`SELECT p.id, p.numero, p.nf, p.data, p.cep, p.uf, t.nome transportadora, p.valor, p.peso_g pesoG, p.cotado, p.reentregas,
    (SELECT sum(l.cobrado) FROM linha l WHERE l.pedido_id = p.id) cobrado,
    (SELECT max(l.fatura_id) FROM linha l WHERE l.pedido_id = p.id) faturaId
    FROM pedido p JOIN transportadora t ON t.id = p.transportadora_id WHERE ${filtro} ORDER BY p.data DESC, p.id DESC LIMIT ${POR_PAGINA} OFFSET ?`, ...args, (pagina - 1) * POR_PAGINA)
  return { total, paginas: Math.max(1, Math.ceil(total / POR_PAGINA)), pedidos }
}

export function inserirPedidos(db: Db, pedidos: PedidoCsv[]) {
  const porNome = new Map(listarTransportadoras(db).map((t) => [t.nome.toLowerCase(), { ...t, tabelas: tabelasDe(db, t.id) }]))
  const erros: string[] = []
  db.tx(() => {
    for (const p of pedidos) {
      const falha = (e: string) => erros.push(`Linha ${p.linha}: ${e}`)
      const t = porNome.get(p.transportadora.toLowerCase())
      if (!t) { falha(`transportadora “${p.transportadora}” não cadastrada`); continue }
      if (db.get('SELECT 1 FROM pedido WHERE numero = ?', p.numero)) { falha(`pedido ${p.numero} já existe`); continue }
      if (db.get('SELECT 1 FROM pedido WHERE nf = ?', p.nf)) { falha(`nota ${p.nf} já existe`); continue }
      const tabela = tabelaVigente(t.tabelas, p.data)
      const cotado = p.cotado ?? (tabela && calcularFrete(tabela, p)?.total)
      if (cotado === null || cotado === undefined) { falha('CEP sem tabela; informe a coluna cotado'); continue }
      const { id } = db.run('INSERT INTO pedido (numero, nf, data, cep, uf, transportadora_id, valor, peso_g, cotado) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        p.numero, p.nf, p.data, p.cep, ufDoCep(p.cep), t.id, p.valorNf, p.pesoG, cotado)
      for (const v of p.volumes) db.run('INSERT INTO volume (pedido_id, quantidade, c, l, a) VALUES (?, ?, ?, ?, ?)', id, v.quantidade, v.c, v.l, v.a)
    }
    if (erros.length) throw new ErroDeRegra(erros.slice(0, 8).join('; '), 409)
  })
  return pedidos.length
}

export function autorizarReentregas(db: Db, pedidoId: number, quantidade: number) {
  if (!db.run('UPDATE pedido SET reentregas = ? WHERE id = ?', quantidade, pedidoId).mudou) throw new ErroDeRegra('Pedido não encontrado', 404)
}
