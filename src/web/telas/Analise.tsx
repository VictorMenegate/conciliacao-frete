import { useState } from 'react'
import type { Grupo } from '../../core/analise.ts'
import { CONTESTAVEIS, type Classe } from '../../core/conciliacao.ts'
import { NOME_CLASSE } from '../comum.tsx'
import { useDados } from '../kit/api.ts'
import { dinheiro, numero, pct } from '../kit/formato.ts'
import { ir } from '../kit/rota.ts'
import { Abas, Cartao, Estado, Numeros, Tabela, Topo, Vazio } from '../kit/ui.tsx'

interface Ponto { linhaId: number; faturaId: number; pedido: string; transportadora: string; classe: Classe; cotado: number; cobrado: number }
interface Dados { total: Grupo | null; transportadoras: Grupo[]; ufs: Grupo[]; pontos: Ponto[] }

export function Analise() {
  const [dias, setDias] = useState('90')
  const [quem, setQuem] = useState('')
  const d = useDados<Dados>(`/api/analise?dias=${dias}`)
  const t = d.dados?.total
  const pontos = (d.dados?.pontos ?? []).filter((p) => !quem || p.transportadora === quem)
  return (
    <>
      <Topo titulo="Análise"><select aria-label="Período" value={dias} onChange={(e) => setDias(e.target.value)}><option value="30">30 dias</option><option value="60">60 dias</option><option value="90">90 dias</option><option value="365">12 meses</option></select></Topo>
      <Estado {...d}>{!t || !d.dados ? <Vazio>Nenhuma fatura no período</Vazio> : <>
        <Numeros itens={[
          { rotulo: 'Frete sobre venda', valor: t.custoSobreVenda === null ? 'Sem venda' : pct(t.custoSobreVenda), nota: 'já sem os créditos' },
          { rotulo: 'Cobrado', valor: dinheiro(t.cobrado), nota: `${numero(t.cobrancas)} cobranças` },
          { rotulo: 'Cobrado a mais', valor: dinheiro(t.excesso), nota: pct(t.excesso / t.cobrado) },
          { rotulo: 'Recuperado', valor: dinheiro(t.cobrado - t.liquido), nota: t.excesso ? `${pct((t.cobrado - t.liquido) / t.excesso, 0)} do excesso` : undefined },
        ]} />
        <Cartao titulo="Cotado × cobrado" className="dispersao" acao={<select aria-label="Transportadora" value={quem} onChange={(e) => setQuem(e.target.value)}><option value="">Todas</option>{d.dados.transportadoras.map((x) => <option key={x.nome}>{x.nome}</option>)}</select>}>
          {pontos.length ? <Dispersao pontos={pontos} /> : <Vazio>Sem pontos para comparar</Vazio>}
        </Cartao>
        <Grupos porTransportadora={d.dados.transportadoras} porUf={d.dados.ufs} />
      </>}</Estado>
    </>
  )
}

function Grupos({ porTransportadora, porUf }: { porTransportadora: Grupo[]; porUf: Grupo[] }) {
  const [aba, setAba] = useState<'transportadora' | 'uf'>('transportadora')
  const linhas = aba === 'uf' ? porUf : porTransportadora
  const max = Math.max(...linhas.map((g) => g.custoSobreVenda ?? 0), 0.0001)
  return (
    <Cartao>
      <Abas atual={aba} aoTrocar={setAba} itens={[{ id: 'transportadora', rotulo: 'Transportadora' }, { id: 'uf', rotulo: 'UF' }]} />
      <Tabela linhas={linhas} chave={(g) => g.nome} colunas={[
        { titulo: aba === 'uf' ? 'UF' : 'Transportadora', ver: (g) => <b>{g.nome}</b> },
        { titulo: 'Frete sobre venda', largura: '26%', ver: (g) => (g.custoSobreVenda === null ? <span className="mudo">Sem venda</span> : <span className="medida"><span><i style={{ width: `${Math.max(0, (g.custoSobreVenda / max) * 100)}%` }} /></span>{pct(g.custoSobreVenda)}</span>) },
        { titulo: 'Venda', num: true, ver: (g) => dinheiro(g.venda) }, { titulo: 'Cobrado', num: true, ver: (g) => dinheiro(g.cobrado) },
        { titulo: 'A mais', num: true, ver: (g) => <>{dinheiro(g.excesso)}<small>{pct(g.excesso / g.cobrado)}</small></> },
        { titulo: 'Cobrado × cotado', num: true, ver: (g) => (g.acimaDoCotado === null ? <span className="mudo">Sem cotação</span> : `${g.acimaDoCotado > 0 ? '+' : ''}${pct(g.acimaDoCotado)}`) },
      ]} />
    </Cartao>
  )
}

const L = 720
const A = 300
const M = { e: 44, d: 12, t: 10, b: 30 }
/** Escala logarítmica nos dois eixos: a mesma distância da diagonal é o mesmo percentual de diferença, em frete barato ou caro. */
function Dispersao({ pontos }: { pontos: Ponto[] }) {
  const [perto, setPerto] = useState<Ponto | null>(null)
  const valores = pontos.flatMap((p) => [p.cotado, p.cobrado]).filter((v) => v > 0)
  const min = Math.log(Math.min(...valores) * 0.9)
  const max = Math.log(Math.max(...valores) * 1.1)
  const fracao = (v: number) => (Math.log(Math.max(v, 1)) - min) / (max - min)
  const x = (v: number) => M.e + fracao(v) * (L - M.e - M.d)
  const y = (v: number) => A - M.b - fracao(v) * (A - M.b - M.t)
  const marcas = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000].map((r) => r * 100).filter((v) => Math.log(v) > min && Math.log(v) < max)
  const fora = (p: Ponto) => CONTESTAVEIS.includes(p.classe)
  const achar = (e: React.PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - r.left) / r.width) * L
    const py = ((e.clientY - r.top) / r.height) * A
    let melhor: Ponto | null = null
    let menor = 22 ** 2
    for (const p of pontos) { const q = (x(p.cotado) - px) ** 2 + (y(p.cobrado) - py) ** 2; if (q < menor) { menor = q; melhor = p } }
    return melhor
  }
  return (
    <figure className="grafico">
      <figcaption>{perto ? <><b>Pedido {perto.pedido}</b><span>cotado {dinheiro(perto.cotado)}</span><span>cobrado {dinheiro(perto.cobrado)}</span><em>{NOME_CLASSE[perto.classe]}</em></>
        : <><span><i className="p-certo" />Pelo contrato</span><span><i className="p-fora" />A contestar</span></>}</figcaption>
      <svg viewBox={`0 0 ${L} ${A}`} role="img" aria-label={`${pontos.length} fretes, cotado contra cobrado; ${pontos.filter(fora).length} a contestar`} style={{ cursor: perto ? 'pointer' : undefined }}
        onPointerMove={(e) => setPerto(achar(e))} onPointerLeave={() => setPerto(null)} onClick={(e) => { const p = achar(e); if (p) ir(`/faturas/${p.faturaId}?linha=${p.linhaId}`) }}>
        {marcas.map((v) => <g key={v}><line className="grade" x1={M.e} x2={L - M.d} y1={y(v)} y2={y(v)} /><text x={M.e - 6} y={y(v) + 4} textAnchor="end">{numero(v / 100)}</text><text x={x(v)} y={A - 12} textAnchor="middle">{numero(v / 100)}</text></g>)}
        <line className="diagonal" x1={M.e} y1={A - M.b} x2={L - M.d} y2={M.t} />
        <text x={L - M.d - 4} y={A - M.b - 6} textAnchor="end">cotado (R$)</text><text x={M.e + 6} y={M.t + 10}>cobrado (R$)</text>
        {[...pontos].sort((a, b) => Number(fora(a)) - Number(fora(b))).map((p) => <circle key={p.linhaId} cx={x(p.cotado)} cy={y(p.cobrado)} r={fora(p) ? 4 : 3} className={fora(p) ? 'p-fora' : 'p-certo'} />)}
        {perto && <circle cx={x(perto.cotado)} cy={y(perto.cobrado)} r="8" className="p-mira" />}
      </svg>
    </figure>
  )
}
