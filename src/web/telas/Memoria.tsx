import { useState } from 'react'
import { cepBr, quilos } from '../../core/texto.ts'
import type { LinhaTela } from '../../server/faturas.ts'
import { Marcado } from '../comum.tsx'
import { api } from '../kit/api.ts'
import { data, dinheiro } from '../kit/formato.ts'
import { Botao, tentar } from '../kit/ui.tsx'

export function Memoria({ l, faturaId, mudou }: { l: LinhaTela; faturaId: number; mudou: () => Promise<void> }) {
  const m = l.memoria
  const dif = l.cobrado - l.devido
  const partes = [['Peso cobrado a mais', l.partePeso], ['Preço fora da tabela', l.parteTabela]].filter((x) => x[1] !== 0) as [string, number][]
  if (!partes.length && dif) partes.push([dif > 0 ? 'Cobrança a mais' : 'Cobrança a menos', dif])
  return (
    <div className="memoria">
      <div className="recibo">
        <h3>{m ? `Conta pelo contrato${m.regiao ? `, ${m.regiao}` : ''}` : 'Nada devido'}</h3>
        <table><tbody>
          {m?.linhas.map((x) => <tr key={x.codigo}><th scope="row">{x.rotulo}<small>{x.conta}</small></th><td>{dinheiro(x.valor)}</td></tr>)}
          {!m && <tr><th scope="row">{l.motivo}</th><td>{dinheiro(0)}</td></tr>}
          <tr className="soma"><th scope="row">Devido</th><td>{dinheiro(l.devido)}</td></tr>
          {partes.map(([nome, valor]) => <tr key={nome} className="parte"><th scope="row">{nome}</th><td><Marcado>{valor > 0 ? '+' : '−'} {dinheiro(Math.abs(valor))}</Marcado></td></tr>)}
          <tr className="soma"><th scope="row">Cobrado</th><td>{dinheiro(l.cobrado)}</td></tr>
        </tbody></table>
        {l.pista && <p className="pista">{l.pista}</p>}
      </div>
      <div className="lado">
        {m && m.tabelaId > 0 && <Pesos real={m.pesoRealG} cubado={m.pesoCubadoG} cobrado={l.pesoG} taxavel={m.pesoTaxavelG} />}
        {l.pedidoId && <dl className="fatos">
          <div><dt>Despacho</dt><dd>{data(l.despacho!)}</dd></div><div><dt>CEP</dt><dd>{cepBr(l.cep!)}</dd></div>
          <div><dt>Valor da nota</dt><dd>{dinheiro(l.valorNf!)}</dd></div><div><dt>Cotado</dt><dd>{dinheiro(l.cotado!)}</dd></div>
        </dl>}
        <Decisao l={l} faturaId={faturaId} mudou={mudou} />
      </div>
    </div>
  )
}

function Pesos(p: { real: number; cubado: number; cobrado: number | null; taxavel: number }) {
  const linhas = [['Real', p.real, 'nosso'], ['Cubado', p.cubado, 'nosso'], ['Cobrado', p.cobrado, p.cobrado && p.cobrado > p.taxavel ? 'alem' : 'nosso']] as const
  const max = Math.max(1, p.real, p.cubado, p.cobrado ?? 0)
  return (
    <div className="pesos"><h3>Peso</h3>
      <ul style={{ '--taxavel': p.taxavel / max } as React.CSSProperties}>{linhas.map(([nome, g, tom]) => g !== null && <li key={nome}><span>{nome}</span><div><i className={tom} style={{ width: `${(g / max) * 100}%` }} /></div><b>{quilos(g)}</b></li>)}</ul>
    </div>
  )
}

function Decisao({ l, faturaId, mudou }: { l: LinhaTela; faturaId: number; mudou: () => Promise<void> }) {
  const [motivo, setMotivo] = useState('')
  const aceitar = (m: string | null) => tentar(async () => { await api(`/api/linhas/${l.id}/aceite`, 'PUT', { motivo: m }); await mudou() }, m === null ? 'Cobrança reaberta' : 'Cobrança aceita')
  if (l.situacao === 'contestada') {
    return <p className="decisao"><span className="mudo">{l.aprovado === null ? 'Contestada, sem resposta' : l.aprovado ? `Aprovado ${dinheiro(l.aprovado)}` : 'Contestação negada'}</span><a href={`#/contestacoes/${l.contestacaoId}`}>Ver contestação</a></p>
  }
  if (l.situacao === 'aceita') return <p className="decisao"><span className="mudo">Aceita: {l.aceite}</span><Botao pequeno onClick={() => aceitar(null)}>Reabrir</Botao></p>
  if (l.situacao !== 'aberta') return null
  return (
    <form className="decisao" onSubmit={(e) => { e.preventDefault(); void aceitar(motivo) }}>
      <input aria-label="Motivo para aceitar" placeholder="Motivo para aceitar" maxLength={200} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
      <Botao type="submit" disabled={!motivo.trim()}>Aceitar</Botao>
      {l.tipo === 'reentrega' && l.pedidoId && l.devido === 0 && <Botao onClick={() => tentar(async () => {
        await api(`/api/pedidos/${l.pedidoId}/reentregas`, 'PUT', { quantidade: Math.min(9, l.reentregas! + 1) })
        await api(`/api/faturas/${faturaId}/reconferir`, 'POST')
        await mudou()
      }, 'Reentrega autorizada')}>Autorizar reentrega</Botao>}
    </form>
  )
}
