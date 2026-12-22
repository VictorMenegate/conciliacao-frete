import { useEffect, useState } from 'react'
import type { Funil } from '../../core/conciliacao.ts'
import type { ErroCsv } from '../../core/csv.ts'
import type { Transportadora } from '../../server/cadastros.ts'
import { EtiquetaClasse, hojeLocal, lerArquivo, Marcado } from '../comum.tsx'
import { api, useDados } from '../kit/api.ts'
import { centavos, data, dinheiro } from '../kit/formato.ts'
import { ir } from '../kit/rota.ts'
import { Botao, Campo, Cartao, Dialogo, Estado, Selo, Tabela, tentar, Topo } from '../kit/ui.tsx'

export interface FaturaResumo { id: number; numero: string; emissao: string; vencimento: string; transportadora: string; linhas: number; cobrado: number; aContestar: number; contestado: number; abertas: number; creditado: number }

export function Faturas() {
  const d = useDados<FaturaResumo[]>('/api/faturas')
  const [importando, setImportando] = useState(false)
  return (
    <>
      <Topo titulo="Faturas"><Botao tipo="primario" onClick={() => setImportando(true)}>Importar fatura</Botao></Topo>
      <Cartao><Estado {...d}><Tabela linhas={d.dados ?? []} chave={(f) => f.id} aoAbrir={(f) => ir(`/faturas/${f.id}`)} vazio="Nenhuma fatura importada" colunas={[
        { titulo: 'Fatura', ver: (f) => <><a className="nome" href={`#/faturas/${f.id}`}>{f.numero}</a><small>{f.transportadora}</small></> },
        { titulo: 'Emissão', ver: (f) => <>{data(f.emissao)}<small>vence {data(f.vencimento)}</small></> },
        { titulo: 'Linhas', num: true, ver: (f) => f.linhas },
        { titulo: 'Cobrado', num: true, ver: (f) => dinheiro(f.cobrado) },
        { titulo: 'A contestar', num: true, ver: (f) => (f.aContestar ? <Marcado>{dinheiro(f.aContestar)}</Marcado> : <span className="mudo">{dinheiro(0)}</span>) },
        { titulo: 'Contestado', num: true, ver: (f) => dinheiro(f.contestado) },
        { titulo: 'Creditado', num: true, ver: (f) => dinheiro(f.creditado) },
        { titulo: '', ver: (f) => (f.abertas ? <Selo tom="aviso">{f.abertas} a decidir</Selo> : <Selo tom="bom">Conferida</Selo>) },
      ]} /></Estado></Cartao>
      {importando && <Importar aoFechar={() => setImportando(false)} />}
    </>
  )
}

function Importar({ aoFechar }: { aoFechar: () => void }) {
  const transportadoras = useDados<Transportadora[]>('/api/transportadoras')
  const [f, setF] = useState({ transportadoraId: 0, numero: '', emissao: hojeLocal(), vencimento: hojeLocal(), total: '' })
  const [csv, setCsv] = useState('')
  const [previa, setPrevia] = useState<{ linhas: number; erros: ErroCsv[]; funil: Funil | null; erro?: string } | null>(null)
  const [enviando, setEnviando] = useState(false)
  const transportadoraId = f.transportadoraId || transportadoras.dados?.[0]?.id || 0
  const muda = (x: Partial<typeof f>) => setF((a) => ({ ...a, ...x }))
  useEffect(() => {
    setPrevia(null)
    if (!csv.trim() || !transportadoraId) return
    let vale = true
    const t = setTimeout(async () => {
      try {
        const r = await api<{ linhas: number; erros: ErroCsv[]; funil: Funil | null }>('/api/faturas/previa', 'POST', { transportadoraId, csv })
        if (vale) setPrevia(r)
      } catch (e) { if (vale) setPrevia({ linhas: 0, erros: [], funil: null, erro: (e as Error).message }) }
    }, 250)
    return () => { vale = false; clearTimeout(t) }
  }, [csv, transportadoraId])
  const total = f.total.trim() ? centavos(f.total) : undefined
  const pronta = Boolean(previa?.funil && f.numero.trim() && total !== null && !enviando)
  const enviar = async () => {
    setEnviando(true)
    await tentar(async () => {
      const { id } = await api<{ id: number }>('/api/faturas', 'POST', { transportadoraId, numero: f.numero, emissao: f.emissao, vencimento: f.vencimento, totalDeclarado: total, csv })
      ir(`/faturas/${id}`)
    }, 'Fatura importada')
    setEnviando(false)
  }
  return (
    <Dialogo largo titulo="Importar fatura" aoFechar={aoFechar} pe={<><Botao onClick={aoFechar}>Cancelar</Botao><Botao tipo="primario" disabled={!pronta} onClick={enviar}>Importar</Botao></>}>
      <div className="grade g3">
        <Campo rotulo="Transportadora">{(id) => <select id={id} value={transportadoraId} onChange={(e) => muda({ transportadoraId: Number(e.target.value) })}>{transportadoras.dados?.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}</select>}</Campo>
        <Campo rotulo="Número">{(id) => <input id={id} value={f.numero} maxLength={30} onChange={(e) => muda({ numero: e.target.value })} />}</Campo>
        <Campo rotulo="Total (opcional)" dica={total === null ? 'Use 1.234,56' : undefined}>{(id) => <input id={id} inputMode="decimal" placeholder="0,00" value={f.total} onChange={(e) => muda({ total: e.target.value })} />}</Campo>
        <Campo rotulo="Emissão">{(id) => <input id={id} type="date" value={f.emissao} onChange={(e) => muda({ emissao: e.target.value })} />}</Campo>
        <Campo rotulo="Vencimento">{(id) => <input id={id} type="date" value={f.vencimento} onChange={(e) => muda({ vencimento: e.target.value })} />}</Campo>
        <Campo rotulo="Arquivo CSV">{(id) => <input id={id} type="file" accept=".csv,.txt,text/csv" onChange={async (e) => { const a = e.target.files?.[0]; if (a) setCsv(await lerArquivo(a)) }} />}</Campo>
      </div>
      <Campo rotulo="Conteúdo" dica="Colunas: cte, pedido ou nf, valor. Opcionais: tipo, peso.">{(id) => <textarea id={id} className="codigo" rows={7} spellCheck={false} value={csv} onChange={(e) => setCsv(e.target.value)} />}</Campo>
      <div className="linha-flex"><Botao pequeno disabled={!transportadoraId} onClick={() => tentar(async () => {
        const r = await api<{ csv: string }>(`/api/faturas/exemplo?transportadora=${transportadoraId}`)
        setCsv(r.csv)
        muda({ numero: f.numero || `EX-${String(Date.now()).slice(-5)}` })
      })}>Usar exemplo</Botao></div>
      {previa?.erro && <div className="erro" role="alert">{previa.erro}</div>}
      {previa && previa.erros.length > 0 && <ul className="erro erros-csv" role="alert">{previa.erros.map((e, i) => <li key={i}>Linha {e.linha}: {e.erro}</li>)}</ul>}
      {previa?.funil && <div className="previa"><span>{previa.linhas} cobranças, {dinheiro(previa.funil.cobrado)}</span><Marcado>{dinheiro(previa.funil.contestar)} a contestar</Marcado>
        {previa.funil.porClasse.filter((c) => c.linhas).map((c) => <span key={c.classe}><EtiquetaClasse classe={c.classe} /> {c.linhas}</span>)}</div>}
    </Dialogo>
  )
}
