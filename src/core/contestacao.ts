import type { Classe } from './conciliacao.ts'
import { dataBr, diasEntre, reais } from './texto.ts'

export interface ItemTexto { cte: string; pedido: string; nf: string; classe: Classe; cobrado: number; devido: number; motivo: string; pista: string | null }
const TITULOS: Partial<Record<Classe, string>> = {
  peso: 'Peso acima do real e do cubado', tabela: 'Preço fora da tabela', duplicado: 'Cobrança em duplicidade',
  'sem-pedido': 'Sem pedido correspondente', reentrega: 'Reentrega indevida',
}

/** Carta agrupada por motivo, do maior valor para o menor: quem analisa resolve um tipo de erro por vez. */
export function redigirContestacao(d: { protocolo: string; transportadora: string; fatura: string; emissao: string; loja: string; prazoDias: number; itens: ItemTexto[] }): string {
  const excesso = (i: ItemTexto) => i.cobrado - i.devido
  const soma = (l: ItemTexto[]) => l.reduce((s, i) => s + excesso(i), 0)
  const grupos = [...new Set(d.itens.map((i) => i.classe))]
    .map((classe) => ({ classe, itens: d.itens.filter((i) => i.classe === classe).sort((a, b) => excesso(b) - excesso(a)) }))
    .sort((a, b) => soma(b.itens) - soma(a.itens))
  const n = d.itens.length
  return [
    `Assunto: Contestação ${d.protocolo}, fatura ${d.fatura}`,
    '',
    `À equipe de faturamento da ${d.transportadora},`,
    '',
    `Conferimos a fatura ${d.fatura}, emitida em ${dataBr(d.emissao)}, e contestamos ${n} ${n === 1 ? 'cobrança' : 'cobranças'}, no total de ${reais(soma(d.itens))}.`,
    ...grupos.flatMap((g) => [
      '',
      `${TITULOS[g.classe] ?? g.classe} (${reais(soma(g.itens))})`,
      ...g.itens.map((i) => {
        const ref = [i.pedido && `pedido ${i.pedido}`, i.nf && `NF ${i.nf}`].filter(Boolean).join(', ')
        return `- CT-e ${i.cte}${ref ? ` (${ref})` : ''}: cobrado ${reais(i.cobrado)}, devido ${reais(i.devido)}, diferença ${reais(excesso(i))}. ${i.motivo}.${i.pista ? ` ${i.pista}.` : ''}`
      }),
    ]),
    '',
    `Pedimos o crédito de ${reais(soma(d.itens))} ou o abatimento na próxima fatura, com retorno em até ${d.prazoDias} dias.`,
    '',
    'Atenciosamente,',
    d.loja,
  ].join('\n')
}

export type SituacaoContestacao = 'aguardando' | 'atrasada' | 'a-creditar' | 'encerrada'
export interface Saldo { pedido: number; aprovado: number; negado: number; pendente: number; creditado: number; aReceber: number; situacao: SituacaoContestacao }
/** A situação sai dos valores; não há um campo de status para ficar desatualizado. */
export function saldoContestacao(itens: { valor: number; aprovado: number | null }[], creditos: number[], enviadaEm: string, prazoDias: number, hoje: string): Saldo {
  const s = { pedido: 0, aprovado: 0, negado: 0, pendente: 0 }
  for (const i of itens) {
    s.pedido += i.valor
    if (i.aprovado === null) s.pendente += i.valor
    else { s.aprovado += i.aprovado; s.negado += i.valor - i.aprovado }
  }
  const creditado = creditos.reduce((a, b) => a + b, 0)
  const aReceber = s.aprovado - creditado
  const situacao = itens.some((i) => i.aprovado === null) ? (diasEntre(enviadaEm, hoje) > prazoDias ? 'atrasada' : 'aguardando') : aReceber > 0 ? 'a-creditar' : 'encerrada'
  return { ...s, creditado, aReceber, situacao }
}
