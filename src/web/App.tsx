import { useDados } from './kit/api.ts'
import { useRota } from './kit/rota.ts'
import { Casca, Estado, Vazio } from './kit/ui.tsx'
import { Analise } from './telas/Analise.tsx'
import { Conferencia } from './telas/Conferencia.tsx'
import { Contestacao, Contestacoes } from './telas/Contestacoes.tsx'
import { Faturas } from './telas/Faturas.tsx'
import { Pedidos } from './telas/Pedidos.tsx'
import { Tabelas } from './telas/Tabelas.tsx'

export function App() {
  const { partes: [secao, id], busca, caminho } = useRota()
  const resumo = useDados<{ faturaId: number | null; faturasAbertas: number; atrasadas: number }>(`/api/resumo?de=${encodeURIComponent(caminho)}`)
  const mudou = resumo.recarregar
  const tela = () => {
    if (secao === 'faturas') return id ? <Conferencia key={id} id={Number(id)} linha={Number(busca.get('linha')) || null} aoMudar={mudou} /> : <Faturas />
    if (secao === 'contestacoes') return id ? <Contestacao key={id} id={Number(id)} aoMudar={mudou} /> : <Contestacoes />
    if (secao === 'analise') return <Analise />
    if (secao === 'tabelas') return <Tabelas id={Number(id) || null} />
    if (secao === 'pedidos') return <Pedidos />
    if (secao) return <Vazio>Página não encontrada</Vazio>
    return <Estado {...resumo}>{resumo.dados?.faturaId ? <Conferencia key={resumo.dados.faturaId} id={resumo.dados.faturaId} linha={null} aoMudar={() => {}} /> : <Faturas />}</Estado>
  }
  return (
    <Casca nome="Conciliação de Frete" itens={[
      { para: '/', rotulo: 'Conferência' }, { para: '/faturas', rotulo: 'Faturas', conta: resumo.dados?.faturasAbertas },
      { para: '/contestacoes', rotulo: 'Contestações', conta: resumo.dados?.atrasadas }, { para: '/analise', rotulo: 'Análise' },
      { para: '/tabelas', rotulo: 'Tabelas' }, { para: '/pedidos', rotulo: 'Pedidos' },
    ]}>{tela()}</Casca>
  )
}
