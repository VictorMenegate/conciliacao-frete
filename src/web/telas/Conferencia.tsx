import { useState } from 'react'
import { CONTESTAVEIS, type Classe, type Funil } from '../../core/conciliacao.ts'
import type { LinhaTela } from '../../server/faturas.ts'
import { EtiquetaClasse, Marcado, NOME_CLASSE } from '../comum.tsx'
import { api, useDados } from '../kit/api.ts'
import { data, dinheiro, pct } from '../kit/formato.ts'
import { ir } from '../kit/rota.ts'
import { Abas, avisar, Botao, Cartao, Dialogo, Estado, tentar, Vazio } from '../kit/ui.tsx'
import type { FaturaResumo } from './Faturas.tsx'
import { Memoria } from './Memoria.tsx'

interface Detalhe { fatura: { id: number; transportadora: string; numero: string; emissao: string; vencimento: string }; funil: Funil; linhas: LinhaTela[] }
type Aba = 'aberta' | 'contestada' | 'aceita' | 'todas'

export function Conferencia(p: { id: number; linha: number | null; aoMudar: () => void }) {
  const url = `/api/faturas/${p.id}`
  const d = useDados<Detalhe>(url)
  const faturas = useDados<FaturaResumo[]>('/api/faturas')
  const [excluindo, setExcluindo] = useState(false)
  const mudou = async () => { await Promise.all([d.recarregar(), faturas.recarregar()]); p.aoMudar() }
  const f = d.dados?.fatura
  return (
    <>
      <header className="topo">
        <div className="escolha">
          <h1 className="so-leitor">{f ? `Fatura ${f.numero}` : 'Conferência'}</h1>
          <select aria-label="Fatura" value={p.id} onChange={(e) => ir(`/faturas/${e.target.value}`)}>
            {(faturas.dados ?? []).map((x) => <option key={x.id} value={x.id}>{x.numero} · {x.transportadora}</option>)}
          </select>
          {f && <p>Emitida em {data(f.emissao)}, vence em {data(f.vencimento)}</p>}
        </div>
        <div className="acoes">
          <Botao onClick={() => tentar(async () => {
            const { mudaram } = await api<{ mudaram: number }>(`${url}/reconferir`, 'POST')
            await mudou()
            avisar(mudaram ? `${mudaram} ${mudaram === 1 ? 'linha mudou' : 'linhas mudaram'}` : 'Nada mudou')
          })}>Reconferir</Botao>
          <Botao tipo="perigo" onClick={() => setExcluindo(true)}>Excluir</Botao>
        </div>
      </header>
      <Estado {...d}>{d.dados && <Corpo d={d.dados} linha={p.linha} mudou={mudou} />}</Estado>
      {excluindo && f && (
        <Dialogo titulo={`Excluir a fatura ${f.numero}?`} aoFechar={() => setExcluindo(false)} pe={<><Botao onClick={() => setExcluindo(false)}>Voltar</Botao>
          <Botao tipo="perigo" onClick={async () => { if (await tentar(() => api(url, 'DELETE'), 'Fatura excluída')) ir('/faturas'); else setExcluindo(false) }}>Excluir</Botao></>}>
          <p>As cobranças saem da conferência. Para voltar, importe o arquivo de novo.</p>
        </Dialogo>
      )}
    </>
  )
}

function Corpo({ d, linha, mudou }: { d: Detalhe; linha: number | null; mudou: () => Promise<void> }) {
  const conta = (s: LinhaTela['situacao']) => d.linhas.filter((l) => l.situacao === s).length
  const [aba, setAba] = useState<Aba>(linha ? 'todas' : conta('aberta') ? 'aberta' : conta('contestada') ? 'contestada' : 'todas')
  const [classe, setClasse] = useState<Classe | null>(null)
  const [fora, setFora] = useState<ReadonlySet<number>>(new Set())
  const [enviando, setEnviando] = useState(false)
  const excesso = (l: LinhaTela) => l.cobrado - l.devido
  const visiveis = d.linhas.filter((l) => (aba === 'todas' || l.situacao === aba) && (!classe || l.classe === classe)).sort((a, b) => excesso(b) - excesso(a))
  const [aberta, setAberta] = useState<number | null>(linha ?? (visiveis.find((l) => l.memoria) ?? visiveis[0])?.id ?? null)
  const abertas = visiveis.filter((l) => l.situacao === 'aberta')
  const marcadas = abertas.filter((l) => !fora.has(l.id))
  const alternar = (ids: number[], marcar: boolean) => setFora((s) => { const n = new Set(s); for (const i of ids) { if (marcar) n.delete(i); else n.add(i) } return n })
  const contestar = async () => {
    setEnviando(true)
    await tentar(async () => {
      const { id } = await api<{ id: number }>(`/api/faturas/${d.fatura.id}/contestar`, 'POST', { linhas: marcadas.map((l) => l.id) })
      ir(`/contestacoes/${id}`)
    }, 'Contestação criada')
    setEnviando(false)
  }
  const filtrar = (c: Classe) => {
    const nova = classe === c ? null : c
    setClasse(nova)
    if (nova && aba !== 'todas' && !d.linhas.some((l) => l.classe === nova && l.situacao === aba)) setAba('todas')
  }
  return (
    <>
      <Lupa funil={d.funil} rotulo={conta('aberta') ? 'A contestar' : 'Cobrado a mais'} classe={classe} aoFiltrar={filtrar} />
      <Cartao className="lista">
        <div className="lista-topo">
          <Abas atual={aba} aoTrocar={setAba} itens={[
            { id: 'aberta', rotulo: 'A decidir', conta: conta('aberta') }, { id: 'contestada', rotulo: 'Contestadas', conta: conta('contestada') },
            { id: 'aceita', rotulo: 'Aceitas', conta: conta('aceita') }, { id: 'todas', rotulo: 'Todas', conta: d.linhas.length },
          ]} />
          {abertas.length > 0 && (
            <div className="lote">
              <label><input type="checkbox" checked={marcadas.length === abertas.length} ref={(e) => { if (e) e.indeterminate = marcadas.length > 0 && marcadas.length < abertas.length }}
                onChange={(e) => alternar(abertas.map((l) => l.id), e.target.checked)} />Todas</label>
              <Botao tipo="primario" disabled={!marcadas.length || enviando} onClick={contestar}>Contestar {marcadas.length} · {dinheiro(marcadas.reduce((s, l) => s + excesso(l), 0))}</Botao>
            </div>
          )}
        </div>
        {classe && <p className="filtro">Só <EtiquetaClasse classe={classe} /><Botao pequeno tipo="fantasma" onClick={() => setClasse(null)}>Limpar</Botao></p>}
        {!visiveis.length && <Vazio>{aba === 'aberta' ? 'Nada a decidir nesta fatura' : 'Nenhuma cobrança'}</Vazio>}
        <ul className="cobrancas">{visiveis.map((l) => (
          <li key={l.id} className={aberta === l.id ? 'aberta' : ''}>
            <div className="cobranca">
              {l.situacao === 'aberta' ? <input type="checkbox" aria-label={`Contestar CT-e ${l.cte}`} checked={!fora.has(l.id)} onChange={(e) => alternar([l.id], e.target.checked)} /> : <span />}
              <button type="button" aria-expanded={aberta === l.id} onClick={() => setAberta(aberta === l.id ? null : l.id)}>
                <span className="quem"><b>CT-e {l.cte}</b><small>{l.pedido ? `Pedido ${l.pedido}` : l.nf ? `NF ${l.nf}` : 'Sem número'}</small></span>
                <span className="porque"><EtiquetaClasse classe={l.classe} /><small>{l.motivo}</small></span>
                <span className="valores"><span><small>Cobrado</small>{dinheiro(l.cobrado)}</span><span><small>Devido</small>{dinheiro(l.devido)}</span>
                  <span><small>Diferença</small>{CONTESTAVEIS.includes(l.classe) ? <Marcado>{dinheiro(excesso(l))}</Marcado> : <em>{dinheiro(excesso(l))}</em>}</span></span>
                <i className="seta" aria-hidden="true" />
              </button>
            </div>
            {aberta === l.id && <Memoria l={l} faturaId={d.fatura.id} mudou={mudou} />}
          </li>
        ))}</ul>
      </Cartao>
    </>
  )
}

/** A fatura na escala real em cima; embaixo, só a fatia a contestar, ampliada até a largura toda. */
function Lupa({ funil: f, rotulo, classe, aoFiltrar }: { funil: Funil; rotulo: string; classe: Classe | null; aoFiltrar: (c: Classe) => void }) {
  const parte = (v: number) => (f.cobrado ? (v / f.cobrado) * 100 : 0)
  const inicio = 100 - parte(f.contestar)
  const causas = f.porClasse.filter((c) => c.valor > 0).sort((a, b) => b.valor - a.valor)
  return (
    <section className="cartao lupa" aria-label="Resumo da fatura">
      <dl>
        <div><dt>Cobrado</dt><dd>{dinheiro(f.cobrado)}</dd></div>
        <div><dt>Certo</dt><dd>{dinheiro(f.certo)}</dd>{f.tolerancia > 0 && <small>+ {dinheiro(f.tolerancia)} na tolerância</small>}{f.aMenor > 0 && <small>{dinheiro(f.aMenor)} cobrado a menos</small>}</div>
        <div><dt>{rotulo}</dt><dd><Marcado>{dinheiro(f.contestar)}</Marcado></dd><small>{pct(f.cobrado ? f.contestar / f.cobrado : 0)} da fatura</small></div>
      </dl>
      <div className="barra" aria-hidden="true"><i className="certo" style={{ width: `${parte(f.certo)}%` }} /><i className="folga" style={{ width: `${parte(f.tolerancia)}%` }} /><i className="excesso" style={{ width: `${parte(f.contestar)}%` }} /></div>
      {f.contestar > 0 && <>
        <svg className="feixe" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><polygon points={`${inicio},0 100,0 100,10 0,10`} /></svg>
        <div className="barra causas" aria-hidden="true">{causas.map((c) => <i key={c.classe} className={`c-${c.classe} ${classe && classe !== c.classe ? 'apagada' : ''}`} style={{ flexGrow: c.valor }} onClick={() => aoFiltrar(c.classe)} />)}</div>
        <div className="causas-nomes">{causas.map((c) => (
          <button type="button" key={c.classe} aria-pressed={classe === c.classe} onClick={() => aoFiltrar(c.classe)}>
            <span className={`classe c-${c.classe}`}><i aria-hidden="true" />{NOME_CLASSE[c.classe]}</span><b>{dinheiro(c.valor)}</b><small>{c.linhas} {c.linhas === 1 ? 'cobrança' : 'cobranças'}</small>
          </button>))}</div>
      </>}
    </section>
  )
}
