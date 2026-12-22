import { useState } from 'react'
import type { Saldo, SituacaoContestacao } from '../../core/contestacao.ts'
import type { Credito, ItemContestacao } from '../../server/contestacoes.ts'
import { escreverCsv } from '../../core/csv.ts'
import { baixar, campoDe, copiar, EtiquetaClasse, hojeLocal, Marcado, NOME_CLASSE } from '../comum.tsx'
import { api, useDados } from '../kit/api.ts'
import { centavos, data, dinheiro } from '../kit/formato.ts'
import { ir } from '../kit/rota.ts'
import { avisar, Botao, Campo, Cartao, Estado, Numeros, Selo, Tabela, tentar, Topo, type Tom } from '../kit/ui.tsx'

interface Resumo { id: number; protocolo: string; enviadaEm: string; faturaId: number; fatura: string; transportadora: string; email: string; prazoDias: number; saldo: Saldo; quantidade: number }
interface Detalhe extends Omit<Resumo, 'quantidade'> { texto: string; itens: ItemContestacao[]; creditos: Credito[] }
const SITUACAO: Record<SituacaoContestacao, [string, Tom]> = { aguardando: ['Aguardando', 'neutro'], atrasada: ['Atrasada', 'ruim'], 'a-creditar': ['A creditar', 'aviso'], encerrada: ['Encerrada', 'bom'] }
const Situacao = ({ s }: { s: SituacaoContestacao }) => <Selo tom={SITUACAO[s][1]}>{SITUACAO[s][0]}</Selo>

export function Contestacoes() {
  const d = useDados<Resumo[]>('/api/contestacoes')
  const soma = (f: (s: Saldo) => number) => (d.dados ?? []).reduce((t, c) => t + f(c.saldo), 0)
  return (
    <>
      <Topo titulo="Contestações" />
      <Estado {...d}>
        <Numeros itens={[{ rotulo: 'Contestado', valor: dinheiro(soma((s) => s.pedido)) }, { rotulo: 'Sem resposta', valor: dinheiro(soma((s) => s.pendente)) }, { rotulo: 'A receber', valor: dinheiro(soma((s) => s.aReceber)) }, { rotulo: 'Creditado', valor: dinheiro(soma((s) => s.creditado)) }]} />
        <Cartao><Tabela linhas={d.dados ?? []} chave={(c) => c.id} aoAbrir={(c) => ir(`/contestacoes/${c.id}`)} vazio="Nenhuma contestação" colunas={[
          { titulo: 'Protocolo', ver: (c) => <><a className="nome" href={`#/contestacoes/${c.id}`}>{c.protocolo}</a><small>{data(c.enviadaEm)}</small></> },
          { titulo: 'Fatura', ver: (c) => <>{c.fatura}<small>{c.transportadora}</small></> },
          { titulo: 'Cobranças', num: true, ver: (c) => c.quantidade },
          { titulo: 'Pedido', num: true, ver: (c) => dinheiro(c.saldo.pedido) }, { titulo: 'Aprovado', num: true, ver: (c) => dinheiro(c.saldo.aprovado) },
          { titulo: 'Creditado', num: true, ver: (c) => dinheiro(c.saldo.creditado) }, { titulo: '', ver: (c) => <Situacao s={c.saldo.situacao} /> },
        ]} /></Cartao>
      </Estado>
    </>
  )
}

export function Contestacao({ id, aoMudar }: { id: number; aoMudar: () => void }) {
  const url = `/api/contestacoes/${id}`
  const d = useDados<Detalhe>(url)
  const c = d.dados
  const mudou = async () => { await d.recarregar(); aoMudar() }
  const responder = (itens: { linhaId: number; aprovado: number | null }[]) => tentar(async () => { await api(`${url}/respostas`, 'PUT', { itens }); await mudou() }, 'Resposta registrada')
  const pendentes = c?.itens.filter((i) => i.aprovado === null) ?? []
  return (
    <>
      <Topo titulo={c ? `Contestação ${c.protocolo}` : 'Contestação'} sub={c && <><a href={`#/faturas/${c.faturaId}`}>Fatura {c.fatura}</a>, {c.transportadora}. Enviada em {data(c.enviadaEm)}</>}>
        {c && <Situacao s={c.saldo.situacao} />}
        {c && pendentes.length === c.itens.length && <Botao tipo="perigo" onClick={async () => { if (await tentar(() => api(url, 'DELETE'), 'Contestação cancelada')) { aoMudar(); ir(`/faturas/${c.faturaId}`) } }}>Cancelar contestação</Botao>}
      </Topo>
      <Estado {...d}>{c && <>
        <Trajeto s={c.saldo} />
        <div className="duas">
          <Cartao titulo="Resposta" acao={pendentes.length > 0 && <Botao pequeno onClick={() => responder(pendentes.map((i) => ({ linhaId: i.linhaId, aprovado: i.valor })))}>Aprovar {pendentes.length === 1 ? 'a restante' : `as ${pendentes.length}`}</Botao>}>
            <ul className="respostas">{c.itens.map((i) => <Resposta key={`${i.linhaId}:${i.aprovado}`} i={i} responder={(aprovado) => responder([{ linhaId: i.linhaId, aprovado }])} />)}</ul>
          </Cartao>
          <Cartao titulo="Créditos">
            {c.creditos.length > 0 && <ul className="creditos">{c.creditos.map((x) => <li key={x.id}><span>{x.referencia}<small>{data(x.data)}</small></span><b>{dinheiro(x.valor)}</b>
              <Botao pequeno tipo="fantasma" onClick={() => tentar(async () => { await api(`${url}/creditos/${x.id}`, 'DELETE'); await mudou() }, 'Crédito estornado')}>Estornar</Botao></li>)}</ul>}
            {c.saldo.aReceber > 0 ? <NovoCredito key={c.saldo.aReceber} aReceber={c.saldo.aReceber} url={url} mudou={mudou} /> : !c.creditos.length && <p className="mudo">{c.saldo.pendente ? 'Falta a resposta da transportadora' : 'Nada foi aprovado'}</p>}
          </Cartao>
        </div>
        <Cartao titulo="Texto" acao={<div className="linha-flex"><span className="mudo so-largo">{c.email}</span><Botao pequeno onClick={() => baixar(`contestacao-${c.protocolo}.csv`,
          `\uFEFF${escreverCsv([['CT-e', 'Pedido', 'Motivo', 'Detalhe', 'Valor'], ...c.itens.map((i) => [i.cte, i.pedido, NOME_CLASSE[i.classe], i.motivo, campoDe(i.valor)])])}`, 'text/csv')}>Baixar CSV</Botao>
          <Botao pequeno onClick={() => baixar(`contestacao-${c.protocolo}.txt`, c.texto)}>Baixar</Botao><Botao pequeno tipo="primario" onClick={() => copiar(c.texto)}>Copiar</Botao></div>}>
          <pre className="carta">{c.texto}</pre>
        </Cartao>
      </>}</Estado>
    </>
  )
}

/** Quanto do que foi pedido já virou dinheiro, foi negado ou ainda está no ar. */
function Trajeto({ s }: { s: Saldo }) {
  const partes = [['Creditado', s.creditado, 'creditado'], ['A receber', s.aReceber, 'receber'], ['Sem resposta', s.pendente, 'pendente'], ['Negado', s.negado, 'negado']] as const
  return (
    <section className="cartao trajeto" aria-label="Andamento">
      <p>Contestado <Marcado>{dinheiro(s.pedido)}</Marcado></p>
      <div className="barra" aria-hidden="true">{partes.map(([n, v, c]) => v > 0 && <i key={n} className={c} style={{ flexGrow: v }} />)}</div>
      <ul>{partes.map(([n, v, c]) => <li key={n}><i className={c} aria-hidden="true" />{n}<b>{dinheiro(v)}</b></li>)}</ul>
    </section>
  )
}

function Resposta({ i, responder }: { i: ItemContestacao; responder: (aprovado: number | null) => Promise<boolean> }) {
  const [valor, setValor] = useState<string | null>(null)
  const enviar = () => { const v = centavos(valor ?? ''); if (v === null || v < 0) avisar('Use 1.234,56', 'ruim'); else void responder(v) }
  return (
    <li>
      <div className="quem"><b>CT-e {i.cte}</b> <EtiquetaClasse classe={i.classe} /><small>{i.motivo}</small></div>
      <b className="num">{dinheiro(i.valor)}</b>
      <div className="linha-flex">
        {i.aprovado !== null ? <><Selo tom={i.aprovado === i.valor ? 'bom' : i.aprovado ? 'aviso' : 'ruim'}>{i.aprovado === i.valor ? 'Aprovado' : i.aprovado ? `Aprovado ${dinheiro(i.aprovado)}` : 'Negado'}</Selo><Botao pequeno tipo="fantasma" onClick={() => responder(null)}>Desfazer</Botao></>
          : valor === null ? <><Botao pequeno onClick={() => responder(i.valor)}>Aprovar</Botao><Botao pequeno onClick={() => setValor('')}>Em parte</Botao><Botao pequeno tipo="perigo" onClick={() => responder(0)}>Negar</Botao></>
            : <form className="linha-flex" onSubmit={(e) => { e.preventDefault(); enviar() }}><input autoFocus className="curto" inputMode="decimal" aria-label="Valor aprovado" placeholder="0,00" value={valor} onChange={(e) => setValor(e.target.value)} /><Botao pequeno type="submit">Salvar</Botao><Botao pequeno tipo="fantasma" onClick={() => setValor(null)}>Voltar</Botao></form>}
      </div>
    </li>
  )
}

function NovoCredito({ aReceber, url, mudou }: { aReceber: number; url: string; mudou: () => Promise<void> }) {
  const [f, setF] = useState({ valor: campoDe(aReceber), data: hojeLocal(), referencia: '' })
  const valor = centavos(f.valor)
  return (
    <form className="credito" onSubmit={(e) => { e.preventDefault(); void tentar(async () => { await api(`${url}/creditos`, 'POST', { ...f, valor }); await mudou() }, 'Crédito registrado') }}>
      <Campo rotulo="Valor">{(id) => <input id={id} inputMode="decimal" value={f.valor} onChange={(e) => setF({ ...f, valor: e.target.value })} />}</Campo>
      <Campo rotulo="Data">{(id) => <input id={id} type="date" value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} />}</Campo>
      <Campo rotulo="Referência">{(id) => <input id={id} placeholder="Abatido na fatura…" maxLength={100} value={f.referencia} onChange={(e) => setF({ ...f, referencia: e.target.value })} />}</Campo>
      <Botao type="submit" tipo="primario" disabled={!valor || !f.referencia.trim()}>Registrar crédito</Botao>
    </form>
  )
}
