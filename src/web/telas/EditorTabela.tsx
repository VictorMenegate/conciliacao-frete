import { useState } from 'react'
import type { Tabela } from '../../core/frete.ts'
import { cepBr } from '../../core/texto.ts'
import { campoDe } from '../comum.tsx'
import { api } from '../kit/api.ts'
import { centavos } from '../kit/formato.ts'
import { Botao, Campo, Dialogo, tentar } from '../kit/ui.tsx'

interface Regiao { chave: number; nome: string; de: string; ate: string; precos: string[]; excedente: string }
let chave = 0
const numeroDe = (rotulo: string, texto: string) => {
  const n = centavos(texto)
  if (n === null || n < 0) throw new Error(`${rotulo}: use 1.234,56`)
  return n
}
const inteiroDe = (rotulo: string, texto: string) => {
  if (!/^\d+$/.test(texto.trim())) throw new Error(`${rotulo}: use um número inteiro`)
  return Number(texto)
}

/** Parte da tabela escolhida. A anterior nunca é alterada: fretes já conferidos dependem dela. */
export function EditorTabela({ transportadoraId, base, hoje, aoFechar, feito }: { transportadoraId: number; base: Tabela | null; hoje: string; aoFechar: () => void; feito: (id: number) => Promise<void> }) {
  const [p, setP] = useState({
    vigencia: hoje, cubagem: String(base?.fatorCubagem ?? 300), adValorem: campoDe(base?.adValoremBp ?? 30), gris: campoDe(base?.grisBp ?? 20), grisMinimo: campoDe(base?.grisMinimo ?? 0),
    pedagio: campoDe(base?.pedagio ?? 0), minimo: campoDe(base?.minimo ?? 0), reentrega: campoDe(base?.reentregaBp ?? 5000),
  })
  const [faixas, setFaixas] = useState(() => (base?.faixas ?? [10_000, 30_000]).map((g) => String(g / 1000).replace('.', ',')))
  const [regioes, setRegioes] = useState<Regiao[]>(() => base?.regioes.map((r) => ({ chave: ++chave, nome: r.nome, de: cepBr(r.cepIni), ate: cepBr(r.cepFim), precos: r.precos.map(campoDe), excedente: campoDe(r.excedenteKg) }))
    ?? [{ chave: ++chave, nome: '', de: '', ate: '', precos: ['', ''], excedente: '' }])
  const [reajuste, setReajuste] = useState('')
  const campo = (k: keyof typeof p, rotulo: string, tipo = 'text') => <Campo rotulo={rotulo}>{(id) => <input id={id} type={tipo} inputMode={tipo === 'text' ? 'decimal' : undefined} value={p[k]} onChange={(e) => setP({ ...p, [k]: e.target.value })} />}</Campo>
  const mudaRegiao = (i: number, x: Partial<Regiao>) => setRegioes((l) => l.map((r, j) => (j === i ? { ...r, ...x } : r)))

  const aplicar = () => tentar(async () => {
    const m = /^(-?)(.+)$/.exec(reajuste.trim())
    const bp = m ? numeroDe('Reajuste', m[2]!) * (m[1] ? -1 : 1) : 0
    const novo = (t: string) => { const c = centavos(t); return c === null ? t : campoDe(Math.max(0, Math.round((c * (10_000 + bp)) / 10_000))) }
    setRegioes((l) => l.map((r) => ({ ...r, precos: r.precos.map(novo), excedente: novo(r.excedente) })))
    setReajuste('')
  }, 'Reajuste aplicado')

  const salvar = () => tentar(async () => {
    const corpo = {
      vigencia: p.vigencia, fatorCubagem: inteiroDe('Cubagem', p.cubagem), adValoremBp: numeroDe('Ad valorem', p.adValorem), grisBp: numeroDe('GRIS', p.gris), grisMinimo: numeroDe('GRIS mínimo', p.grisMinimo),
      pedagio: numeroDe('Pedágio', p.pedagio), minimo: numeroDe('Frete mínimo', p.minimo), reentregaBp: numeroDe('Reentrega', p.reentrega),
      faixas: faixas.map((f) => numeroDe('Faixa', f) * 10),
      regioes: regioes.map((r, i) => {
        const nome = r.nome.trim() || `Região ${i + 1}`
        return { nome, cepIni: r.de, cepFim: r.ate, precos: r.precos.map((x) => numeroDe(nome, x)), excedenteKg: numeroDe(nome, r.excedente) }
      }),
    }
    const { id } = await api<{ id: number }>(`/api/transportadoras/${transportadoraId}/tabelas`, 'POST', corpo)
    await feito(id)
  }, 'Vigência criada')

  return (
    <Dialogo largo titulo="Nova vigência" aoFechar={aoFechar} pe={<><Botao onClick={aoFechar}>Cancelar</Botao><Botao tipo="primario" onClick={salvar}>Salvar</Botao></>}>
      <div className="grade parametros">
        {campo('vigencia', 'Vale desde', 'date')}{campo('cubagem', 'Cubagem (kg/m³)')}{campo('adValorem', 'Ad valorem (%)')}{campo('gris', 'GRIS (%)')}
        {campo('grisMinimo', 'GRIS mínimo (R$)')}{campo('pedagio', 'Pedágio a cada 100 kg')}{campo('minimo', 'Frete mínimo (R$)')}{campo('reentrega', 'Reentrega (%)')}
      </div>
      <form className="linha-flex" onSubmit={(e) => { e.preventDefault(); void aplicar() }}><input className="curto" aria-label="Reajuste em %" placeholder="Reajuste %" inputMode="decimal" value={reajuste} onChange={(e) => setReajuste(e.target.value)} /><Botao pequeno type="submit" disabled={!reajuste.trim()}>Aplicar aos preços</Botao></form>
      <div className="rolagem editor"><table>
        <thead><tr><th>Região</th><th>CEP de</th><th>CEP até</th>{faixas.map((f, i) => <th key={i}><span className="faixa">até <input aria-label={`Faixa ${i + 1} em kg`} value={f} onChange={(e) => setFaixas((l) => l.map((x, j) => (j === i ? e.target.value : x)))} /> kg
          {faixas.length > 1 && <button type="button" aria-label={`Tirar faixa ${i + 1}`} onClick={() => { setFaixas((l) => l.filter((_, j) => j !== i)); setRegioes((l) => l.map((r) => ({ ...r, precos: r.precos.filter((_, j) => j !== i) }))) }}>×</button>}</span></th>)}<th>kg a mais</th><th /></tr></thead>
        <tbody>{regioes.map((r, i) => <tr key={r.chave}>
          <td><input aria-label="Região" className="medio" value={r.nome} onChange={(e) => mudaRegiao(i, { nome: e.target.value })} /></td>
          <td><input aria-label="CEP de" className="cep" value={r.de} onChange={(e) => mudaRegiao(i, { de: e.target.value })} /></td>
          <td><input aria-label="CEP até" className="cep" value={r.ate} onChange={(e) => mudaRegiao(i, { ate: e.target.value })} /></td>
          {r.precos.map((x, j) => <td key={j}><input aria-label={`Preço ${j + 1}`} className="preco" inputMode="decimal" value={x} onChange={(e) => mudaRegiao(i, { precos: r.precos.map((y, k) => (k === j ? e.target.value : y)) })} /></td>)}
          <td><input aria-label="Excedente por kg" className="preco" inputMode="decimal" value={r.excedente} onChange={(e) => mudaRegiao(i, { excedente: e.target.value })} /></td>
          <td>{regioes.length > 1 && <Botao pequeno tipo="fantasma" aria-label={`Tirar ${r.nome}`} onClick={() => setRegioes((l) => l.filter((_, j) => j !== i))}>×</Botao>}</td>
        </tr>)}</tbody>
      </table></div>
      <div className="linha-flex"><Botao pequeno onClick={() => setRegioes((l) => [...l, { chave: ++chave, nome: '', de: '', ate: '', precos: faixas.map(() => ''), excedente: '' }])}>Adicionar região</Botao>
        <Botao pequeno onClick={() => { setFaixas((l) => [...l, '']); setRegioes((l) => l.map((r) => ({ ...r, precos: [...r.precos, ''] }))) }}>Adicionar faixa</Botao></div>
    </Dialogo>
  )
}
