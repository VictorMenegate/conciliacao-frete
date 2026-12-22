import type { Volume } from '../core/frete.ts'
import { calcularFrete, pesoCubado, tabelaVigente, type Regiao } from '../core/frete.ts'
import { isoDia, somarDias } from '../core/texto.ts'
import { autorizarReentregas, casarPedido, criarTabela, inserirPedidos, salvarTransportadora, tabelasDe } from './cadastros.ts'
import { contestar, creditar, detalharContestacao, responder } from './contestacoes.ts'
import type { Db } from './db.ts'
import { aceitarLinha, detalharFatura, importarFatura } from './faturas.ts'
import { simularCobranca, sorteio, type Defeito } from './gerador.ts'

const FAIXAS = [5, 10, 20, 30, 50, 100].map((k) => k * 1000)
type Praca = [nome: string, cepIni: number, cepFim: number, base: number]
interface Modelo { nome: string; cnpj: string; email: string; centavos: number; bp: number; prazo: number; fator: number; adv: number; gris: number; grisMin: number; pedagio: number; minimo: number; pracas: Praca[] }

const MODELOS: Modelo[] = [
  { nome: 'Rota Sul', cnpj: '11.222.333/0001-81', email: 'faturas@rotasul.example.com', centavos: 50, bp: 100, prazo: 15, fator: 300, adv: 30, gris: 20, grisMin: 250, pedagio: 480, minimo: 3200, pracas: [
    ['Curitiba', 80000000, 82999999, 2290], ['Paraná', 80000000, 87999999, 2980], ['Florianópolis', 88000000, 88099999, 2690], ['Santa Catarina', 88000000, 89999999, 3120],
    ['Porto Alegre', 90000000, 91999999, 2840], ['Rio Grande do Sul', 90000000, 99999999, 3560], ['São Paulo capital', 1000000, 5999999, 2150], ['São Paulo interior', 1000000, 19999999, 2760]] },
  { nome: 'Expresso Ipê', cnpj: '12.345.678/0001-95', email: 'financeiro@expressoipe.example.com', centavos: 100, bp: 50, prazo: 10, fator: 250, adv: 40, gris: 15, grisMin: 190, pedagio: 390, minimo: 2800, pracas: [
    ['São Paulo capital', 1000000, 5999999, 1890], ['São Paulo interior', 1000000, 19999999, 2540], ['Rio capital', 20000000, 23799999, 2480], ['Rio interior', 20000000, 28999999, 3270],
    ['Belo Horizonte', 30000000, 31999999, 2620], ['Minas Gerais', 30000000, 39999999, 3390], ['Espírito Santo', 29000000, 29999999, 3180]] },
  { nome: 'TransVale', cnpj: '99.999.901/0001-04', email: 'contestacao@transvale.example.com', centavos: 50, bp: 150, prazo: 20, fator: 200, adv: 50, gris: 30, grisMin: 320, pedagio: 610, minimo: 4500, pracas: [
    ['Brasília', 70000000, 72799999, 3650], ['Goiás', 72800000, 76799999, 4180], ['Salvador', 40000000, 42599999, 4490], ['Bahia', 40000000, 48999999, 5380],
    ['Recife', 50000000, 52999999, 4870], ['Pernambuco', 50000000, 56999999, 5790], ['Ceará', 60000000, 63999999, 6120]] },
]
const regioesDe = (m: Modelo, reajuste: number): Regiao[] => m.pracas.map(([nome, cepIni, cepFim, base]) => ({
  nome, cepIni, cepFim, excedenteKg: Math.round(base * 0.034 * reajuste),
  precos: [1, 1.28, 1.74, 2.2, 2.95, 4.6].map((f) => Math.round((base * f * reajuste) / 10) * 10),
}))

/** Mercadorias de uma loja de ferramentas: peso em gramas, medidas em cm e preço em centavos. */
const ITENS = [
  [2100, 38, 30, 14, 28900], [3400, 45, 34, 18, 45900], [5800, 52, 40, 24, 68900], [1300, 30, 20, 12, 15900], [9200, 60, 42, 30, 112900],
  [14800, 70, 48, 38, 159900], [6200, 180, 32, 14, 74900], [24500, 80, 60, 52, 248900], [18600, 62, 41, 35, 134900], [4100, 48, 48, 32, 52900],
] as const

const JANELAS = 6
const DEFEITOS_ATUAL: Defeito[] = ['peso', 'peso', 'peso', 'tabela', 'tabela', 'tabela', 'duplicado', 'sem-pedido', 'reentrega', 'reentrega-certa', 'tolerancia', 'tolerancia', 'a-menor']

/** Dados fictícios, relativos a hoje. Só entra com o banco vazio. */
export function semear(db: Db, agora = new Date()) {
  if (db.get('SELECT 1 FROM transportadora LIMIT 1')) return
  const hoje = isoDia(agora)
  const s = sorteio(20481)
  let numero = 41200
  let nota = 8300

  db.tx(() => {
    const transportadoras = MODELOS.map((m) => {
      const id = salvarTransportadora(db, { nome: m.nome, cnpj: m.cnpj, email: m.email, toleranciaCentavos: m.centavos, toleranciaBp: m.bp, prazoDias: m.prazo })
      const comum = { fatorCubagem: m.fator, adValoremBp: m.adv, grisBp: m.gris, grisMinimo: m.grisMin, pedagio: m.pedagio, minimo: m.minimo, reentregaBp: 5000, faixas: FAIXAS }
      criarTabela(db, id, { ...comum, vigencia: somarDias(hoje, -260), regioes: regioesDe(m, 1) })
      criarTabela(db, id, { ...comum, vigencia: somarDias(hoje, -38), regioes: regioesDe(m, 1.065) })
      return { id, m, tabelas: tabelasDe(db, id) }
    })

    const criarPedido = (t: (typeof transportadoras)[number], data: string) => {
      const [, ini, fim] = s.um(t.m.pracas)
      const item = s.um(ITENS)
      const volumes: Volume[] = [{ quantidade: s.rnd() < 0.72 ? 1 : s.entre(2, 3), c: item[1], l: item[2], a: item[3] }]
      const q = volumes[0]!.quantidade
      const p = { cep: s.entre(ini, fim), valorNf: Math.round(item[4] * q * (0.9 + s.rnd() * 0.25)), pesoG: item[0] * q, volumes }
      const tabela = tabelaVigente(t.tabelas, data)!
      // Parte da loja cota só pelo peso da balança e esquece a cubagem: o cotado fica abaixo do contrato.
      const semCubagem = s.rnd() < 0.14 && pesoCubado(volumes, tabela.fatorCubagem) > p.pesoG
      const cotado = calcularFrete(tabela, p, semCubagem ? { pesoTaxavelG: p.pesoG } : {})!.total
      const n = String(++numero)
      inserirPedidos(db, [{ linha: 0, numero: n, nf: String(++nota), data, transportadora: t.m.nome, cotado, ...p }])
      return n
    }

    for (let k = JANELAS - 1; k >= 0; k--) {
      transportadoras.forEach((t, iT) => {
        const emissao = somarDias(hoje, -(2 + iT * 2) - k * 15)
        const numeros = Array.from({ length: 19 + s.entre(0, 6) }, () => criarPedido(t, somarDias(emissao, -s.entre(3, 16))))
        const defeitos = k === 0 && iT === 0 ? DEFEITOS_ATUAL : DEFEITOS_ATUAL.filter(() => s.rnd() < 0.5)
        defeitos.forEach((d, i) => { if (d === 'reentrega-certa') autorizarReentregas(db, casarPedido(db, numeros[i]!, '')!.id, 1) })
        const linhas = simularCobranca(numeros.map((n) => casarPedido(db, n, '')!), t.tabelas, defeitos, 70000 + iT * 10000 + (JANELAS - k) * 100, s)
        for (let i = linhas.length - 1; i > 0; i--) { const j = s.entre(0, i); [linhas[i], linhas[j]] = [linhas[j]!, linhas[i]!] }
        const fatura = importarFatura(db, { transportadoraId: t.id, numero: `${['RS', 'EI', 'TV'][iT]}-${2040 + JANELAS - k}`, emissao, vencimento: somarDias(emissao, 14) }, linhas)
        if (k > 0) resolver(fatura, emissao, k, iT)
      })
    }
    for (const t of transportadoras) for (let i = 0; i < 16; i++) criarPedido(t, somarDias(hoje, -s.entre(0, 2)))
  })

  /** Faturas passadas já foram contestadas; quanto mais antiga, mais adiantado o crédito. */
  function resolver(fatura: number, emissao: string, k: number, iT: number) {
    const abertas = detalharFatura(db, fatura).linhas.filter((l) => l.situacao === 'aberta')
    if (abertas.length > 3 && k % 2) aceitarLinha(db, abertas.pop()!.id, 'Embalagem reforçada fora do cadastro')
    if (!abertas.length) return
    const enviada = somarDias(emissao, 2)
    const id = contestar(db, fatura, abertas.map((l) => l.id), enviada)
    if (k === 1 || (k === 2 && iT === 1)) return
    const resposta = somarDias(enviada, 7)
    const { itens } = detalharContestacao(db, id, enviada)
    responder(db, id, itens.map((i, n) => ({ linhaId: i.linhaId, aprovado: n % 5 === 4 ? 0 : n % 5 === 2 ? Math.round(i.valor * 0.6) : i.valor })), resposta)
    const { saldo } = detalharContestacao(db, id, resposta)
    if (saldo.aReceber && k > 2) creditar(db, id, { valor: saldo.aReceber, data: somarDias(resposta, 6), referencia: 'Abatido na fatura seguinte' }, hoje)
    else if (saldo.aReceber > 5000) creditar(db, id, { valor: 5000, data: somarDias(resposta, 5), referencia: 'Depósito parcial' }, hoje)
  }
}
