import { useState } from 'react'
import type { Calculo, Tabela as TabelaFrete } from '../../core/frete.ts'
import { cepBr, porcento, quilos } from '../../core/texto.ts'
import type { Transportadora } from '../../server/cadastros.ts'
import { campoDe } from '../comum.tsx'
import { api, useDados } from '../kit/api.ts'
import { centavos, data, dinheiro } from '../kit/formato.ts'
import { ir } from '../kit/rota.ts'
import { avisar, Botao, Campo, Cartao, Dialogo, Estado, Selo, tentar, Topo, Vazio } from '../kit/ui.tsx'
import { EditorTabela } from './EditorTabela.tsx'

type Detalhe = Transportadora & { hoje: string; tabelas: TabelaFrete[] }

export function Tabelas({ id }: { id: number | null }) {
  const lista = useDados<Transportadora[]>('/api/transportadoras')
  const [cadastro, setCadastro] = useState<Transportadora | 'nova' | null>(null)
  const atual = id ?? lista.dados?.[0]?.id ?? null
  return (
    <>
      <Topo titulo="Tabelas"><Botao onClick={() => setCadastro('nova')}>Nova transportadora</Botao></Topo>
      <Estado {...lista}>
        <nav className="pilulas" aria-label="Transportadoras">{lista.dados?.map((t) => <a key={t.id} href={`#/tabelas/${t.id}`} aria-current={t.id === atual ? 'true' : undefined}>{t.nome}</a>)}</nav>
        {atual ? <Contrato key={atual} id={atual} versao={lista.dados} editar={setCadastro} /> : <Vazio>Cadastre a primeira transportadora</Vazio>}
        <Cotador />
      </Estado>
      {cadastro && <Cadastro t={cadastro === 'nova' ? null : cadastro} aoFechar={() => setCadastro(null)} feito={async (novo) => { await lista.recarregar(); setCadastro(null); ir(`/tabelas/${novo}`) }} />}
    </>
  )
}

function Contrato({ id, versao, editar }: { id: number; versao: unknown; editar: (t: Transportadora) => void }) {
  const d = useDados<Detalhe>(`/api/transportadoras/${id}`)
  const [vista, setVista] = useState(versao)
  const [escolhida, setEscolhida] = useState<number | null>(null)
  const [editando, setEditando] = useState(false)
  const [excluindo, setExcluindo] = useState(false)
  if (vista !== versao) { setVista(versao); void d.recarregar() }
  const c = d.dados
  const emVigor = c?.tabelas.find((t) => t.vigencia <= c.hoje)
  const t = c?.tabelas.find((x) => x.id === escolhida) ?? emVigor ?? c?.tabelas[0]
  return (
    <Estado {...d}>{c && <Cartao titulo={c.nome} acao={<div className="linha-flex"><Botao pequeno onClick={() => editar(c)}>Editar cadastro</Botao><Botao pequeno tipo="primario" onClick={() => setEditando(true)}>Nova vigência</Botao></div>}>
      <p className="mudo contato">{c.cnpj} · {c.email} · tolera {dinheiro(c.toleranciaCentavos)} ou {porcento(c.toleranciaBp)} · responde em {c.prazoDias} dias</p>
      {!t ? <Vazio>Nenhuma tabela cadastrada</Vazio> : <>
        <div className="linha-flex vigencias"><select aria-label="Vigência" value={t.id} onChange={(e) => setEscolhida(Number(e.target.value))}>{c.tabelas.map((x) => <option key={x.id} value={x.id}>Desde {data(x.vigencia)}</option>)}</select>
          {t.id === emVigor?.id ? <Selo tom="bom">Em vigor</Selo> : t.vigencia > c.hoje ? <Selo tom="destaque">Futura</Selo> : <Selo>Encerrada</Selo>}
          <Botao pequeno tipo="fantasma" className="btn-perigo" onClick={() => setExcluindo(true)}>Excluir vigência</Botao></div>
        <dl className="fatos largos">{([['Cubagem', `${t.fatorCubagem} kg/m³`], ['Ad valorem', porcento(t.adValoremBp)], ['GRIS', `${porcento(t.grisBp)}, mín. ${dinheiro(t.grisMinimo)}`], ['Pedágio a cada 100 kg', dinheiro(t.pedagio)], ['Frete mínimo', dinheiro(t.minimo)], ['Reentrega', porcento(t.reentregaBp)]] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <Matriz t={t} />
      </>}
      {excluindo && t && <Dialogo titulo={`Excluir a vigência de ${data(t.vigencia)}?`} aoFechar={() => setExcluindo(false)} pe={<><Botao onClick={() => setExcluindo(false)}>Voltar</Botao>
        <Botao tipo="perigo" onClick={async () => { await tentar(async () => { await api(`/api/tabelas/${t.id}`, 'DELETE'); setEscolhida(null); await d.recarregar() }, 'Vigência excluída'); setExcluindo(false) }}>Excluir</Botao></>}>
        <p>Os preços desta vigência serão apagados.</p></Dialogo>}
      {editando && <EditorTabela transportadoraId={id} base={t ?? null} hoje={c.hoje} aoFechar={() => setEditando(false)} feito={async (nova) => { setEditando(false); await d.recarregar(); setEscolhida(nova) }} />}
    </Cartao>}</Estado>
  )
}

function Matriz({ t }: { t: TabelaFrete }) {
  const valores = t.regioes.flatMap((r) => r.precos)
  const min = Math.min(...valores)
  const vao = Math.max(1, Math.max(...valores) - min)
  return (
    <div className="rolagem matriz"><table>
      <thead><tr><th>Região</th>{t.faixas.map((f) => <th key={f} className="num">até {quilos(f)}</th>)}<th className="num">kg a mais</th></tr></thead>
      <tbody>{t.regioes.map((r) => <tr key={`${r.cepIni}-${r.cepFim}`}><th scope="row">{r.nome}<small>{cepBr(r.cepIni)} a {cepBr(r.cepFim)}</small></th>
        {r.precos.map((p, i) => <td key={i} className="num" style={{ '--calor': `${Math.round(((p - min) / vao) * 26)}%` } as React.CSSProperties}>{dinheiro(p)}</td>)}<td className="num">{dinheiro(r.excedenteKg)}</td></tr>)}</tbody>
    </table></div>
  )
}

function Cotador() {
  const [f, setF] = useState({ cep: '01310-100', valor: '459,00', peso: '3,4', medidas: '45x34x18' })
  const [r, setR] = useState<{ id: number; nome: string; calculo: Calculo | null }[] | null>(null)
  const muda = (x: Partial<typeof f>) => { setF({ ...f, ...x }); setR(null) }
  const cotar = () => {
    const valorNf = centavos(f.valor)
    const kg = /^\d+([.,]\d{1,3})?$/.test(f.peso.trim()) ? Number(f.peso.trim().replace(',', '.')) : 0
    if (!valorNf || !kg) return avisar(valorNf ? 'Peso em kg, como 3,4' : 'Valor como 1.234,56', 'ruim')
    void tentar(async () => setR(await api('/api/cotar', 'POST', { cep: f.cep, valorNf, pesoG: Math.round(kg * 1000), medidas: f.medidas })))
  }
  return (
    <Cartao titulo="Calcular frete">
      <form className="cotador" onSubmit={(e) => { e.preventDefault(); cotar() }}>
        <Campo rotulo="CEP">{(id) => <input id={id} inputMode="numeric" value={f.cep} onChange={(e) => muda({ cep: e.target.value })} />}</Campo>
        <Campo rotulo="Valor da nota">{(id) => <input id={id} inputMode="decimal" value={f.valor} onChange={(e) => muda({ valor: e.target.value })} />}</Campo>
        <Campo rotulo="Peso (kg)">{(id) => <input id={id} inputMode="decimal" value={f.peso} onChange={(e) => muda({ peso: e.target.value })} />}</Campo>
        <Campo rotulo="Medidas (cm)">{(id) => <input id={id} value={f.medidas} onChange={(e) => muda({ medidas: e.target.value })} />}</Campo>
        <Botao type="submit" tipo="primario">Calcular</Botao>
      </form>
      {r && <div className="grade g3 cotacoes">{r.map((x) => <div key={x.id} className="recibo"><h3>{x.nome}</h3>{x.calculo ? <table><tbody>
        {x.calculo.linhas.map((l) => <tr key={l.codigo}><th scope="row">{l.rotulo}<small>{l.conta}</small></th><td>{dinheiro(l.valor)}</td></tr>)}
        <tr className="soma"><th scope="row">Total<small>{quilos(x.calculo.pesoTaxavelG)} taxáveis</small></th><td>{dinheiro(x.calculo.total)}</td></tr></tbody></table> : <p className="mudo">Não atende este CEP</p>}</div>)}</div>}
    </Cartao>
  )
}

function Cadastro({ t, aoFechar, feito }: { t: Transportadora | null; aoFechar: () => void; feito: (id: number) => Promise<void> }) {
  const [f, setF] = useState({ nome: t?.nome ?? '', cnpj: t?.cnpj ?? '', email: t?.email ?? '', tolerancia: campoDe(t?.toleranciaCentavos ?? 50), pct: campoDe(t?.toleranciaBp ?? 100), prazo: String(t?.prazoDias ?? 15) })
  const campo = (k: keyof typeof f, rotulo: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => <Campo rotulo={rotulo}>{(id) => <input id={id} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...extra} />}</Campo>
  const salvar = () => {
    const toleranciaCentavos = centavos(f.tolerancia)
    const toleranciaBp = centavos(f.pct)
    if (toleranciaCentavos === null || toleranciaBp === null) return avisar('Tolerância como 0,50', 'ruim')
    void tentar(async () => {
      const r = await api<{ id: number }>(t ? `/api/transportadoras/${t.id}` : '/api/transportadoras', t ? 'PUT' : 'POST', { nome: f.nome, cnpj: f.cnpj, email: f.email, toleranciaCentavos, toleranciaBp, prazoDias: Number(f.prazo) })
      await feito(r.id)
    }, 'Transportadora salva')
  }
  return (
    <Dialogo titulo={t ? t.nome : 'Nova transportadora'} aoFechar={aoFechar} pe={<><Botao onClick={aoFechar}>Cancelar</Botao><Botao tipo="primario" onClick={salvar}>Salvar</Botao></>}>
      {campo('nome', 'Nome', { maxLength: 60 })}
      <div className="grade g3">{campo('cnpj', 'CNPJ', { placeholder: '00.000.000/0000-00' })}{campo('email', 'E-mail', { type: 'email' })}</div>
      <div className="grade g3">{campo('tolerancia', 'Tolerância (R$)', { inputMode: 'decimal' })}{campo('pct', 'Tolerância (%)', { inputMode: 'decimal' })}{campo('prazo', 'Prazo de resposta (dias)', { type: 'number', min: 1, max: 120 })}</div>
    </Dialogo>
  )
}
