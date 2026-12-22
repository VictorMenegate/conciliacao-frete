import { useState } from 'react'
import { cepBr, quilos } from '../../core/texto.ts'
import type { Transportadora } from '../../server/cadastros.ts'
import { hojeLocal, lerArquivo } from '../comum.tsx'
import { api, useDados } from '../kit/api.ts'
import { data, dinheiro, numero } from '../kit/formato.ts'
import { Botao, Campo, Cartao, Dialogo, Estado, Tabela, tentar, Topo } from '../kit/ui.tsx'

interface Linha { id: number; numero: string; nf: string; data: string; cep: number; uf: string | null; transportadora: string; valor: number; pesoG: number; cotado: number; reentregas: number; cobrado: number | null; faturaId: number | null }

export function Pedidos() {
  const [busca, setBusca] = useState('')
  const [quem, setQuem] = useState(0)
  const [pagina, setPagina] = useState(1)
  const [importando, setImportando] = useState(false)
  const transportadoras = useDados<Transportadora[]>('/api/transportadoras')
  const d = useDados<{ total: number; paginas: number; pedidos: Linha[] }>(`/api/pedidos?busca=${encodeURIComponent(busca)}&transportadora=${quem}&pagina=${pagina}`)
  const reentregas = (l: Linha, quantidade: number) => tentar(async () => { await api(`/api/pedidos/${l.id}/reentregas`, 'PUT', { quantidade }); await d.recarregar() })
  return (
    <>
      <Topo titulo="Pedidos"><Botao tipo="primario" onClick={() => setImportando(true)}>Importar pedidos</Botao></Topo>
      <div className="linha-flex">
        <input type="search" className="cresce" aria-label="Buscar" placeholder="Pedido ou nota" maxLength={40} value={busca} onChange={(e) => { setBusca(e.target.value); setPagina(1) }} />
        <select aria-label="Transportadora" value={quem} onChange={(e) => { setQuem(Number(e.target.value)); setPagina(1) }}><option value={0}>Todas</option>{transportadoras.dados?.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}</select>
      </div>
      <Cartao><Estado carregando={!d.dados && d.carregando} erro={d.erro}><Tabela linhas={d.dados?.pedidos ?? []} chave={(l) => l.id} vazio="Nenhum pedido" colunas={[
        { titulo: 'Pedido', ver: (l) => <><b>{l.numero}</b><small>NF {l.nf}</small></> }, { titulo: 'Despacho', ver: (l) => <>{data(l.data)}<small>{l.transportadora}</small></> },
        { titulo: 'Destino', ver: (l) => <>{l.uf ?? 'Sem UF'}<small>{cepBr(l.cep)}</small></> }, { titulo: 'Peso', num: true, ver: (l) => quilos(l.pesoG) },
        { titulo: 'Venda', num: true, ver: (l) => dinheiro(l.valor) }, { titulo: 'Cotado', num: true, ver: (l) => dinheiro(l.cotado) },
        { titulo: 'Cobrado', num: true, ver: (l) => (l.cobrado === null ? <span className="mudo">Sem fatura</span> : <a href={`#/faturas/${l.faturaId}`}>{dinheiro(l.cobrado)}</a>) },
        { titulo: 'Reentregas', ver: (l) => <span className="passos"><Botao pequeno aria-label="Menos" disabled={!l.reentregas} onClick={() => reentregas(l, l.reentregas - 1)}>−</Botao><b>{l.reentregas}</b><Botao pequeno aria-label="Mais" disabled={l.reentregas >= 9} onClick={() => reentregas(l, l.reentregas + 1)}>+</Botao></span> },
      ]} /></Estado></Cartao>
      {d.dados && <div className="linha-flex paginas"><span className="mudo cresce">{numero(d.dados.total)} pedidos</span><Botao pequeno disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)}>Anterior</Botao><span>{pagina} de {d.dados.paginas}</span><Botao pequeno disabled={pagina >= d.dados.paginas} onClick={() => setPagina(pagina + 1)}>Próxima</Botao></div>}
      {importando && <Importar transportadora={transportadoras.dados?.[0]?.nome ?? ''} aoFechar={() => setImportando(false)} feito={d.recarregar} />}
    </>
  )
}

function Importar(p: { transportadora: string; aoFechar: () => void; feito: () => Promise<void> }) {
  const [csv, setCsv] = useState('')
  const exemplo = () => {
    const n = Number(String(Date.now()).slice(-6))
    setCsv(['pedido;nf;data;cep;transportadora;valor;peso;medidas', `${n};${n};${data(hojeLocal())};01310-100;${p.transportadora};389,90;4,200;45x34x18`, `${n + 1};${n + 1};${data(hojeLocal())};04538-132;${p.transportadora};1.249,00;18,600;2*62x41x35`].join('\n'))
  }
  return (
    <Dialogo largo titulo="Importar pedidos" aoFechar={p.aoFechar} pe={<><Botao onClick={p.aoFechar}>Cancelar</Botao><Botao tipo="primario" disabled={!csv.trim()} onClick={async () => { if (await tentar(async () => { await api('/api/pedidos/importar', 'POST', { csv }); await p.feito() }, 'Pedidos importados')) p.aoFechar() }}>Importar</Botao></>}>
      <Campo rotulo="Arquivo CSV">{(id) => <input id={id} type="file" accept=".csv,.txt,text/csv" onChange={async (e) => { const a = e.target.files?.[0]; if (a) setCsv(await lerArquivo(a)) }} />}</Campo>
      <Campo rotulo="Conteúdo" dica="Peso em kg e medidas em cm. Sem a coluna cotado, a tabela do dia calcula.">{(id) => <textarea id={id} className="codigo" rows={8} spellCheck={false} value={csv} onChange={(e) => setCsv(e.target.value)} />}</Campo>
      <div><Botao pequeno onClick={exemplo}>Usar exemplo</Botao></div>
    </Dialogo>
  )
}
