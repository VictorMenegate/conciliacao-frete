import { describe, expect, test } from 'vitest'
import { lerCep, ufDoCep } from '../src/core/cep.ts'
import { calcularFrete, calcularReentrega, pesoCubado, regiaoDoCep, tabelaVigente, validarTabela, type Remessa } from '../src/core/frete.ts'
import { TABELA } from './base.ts'

const remessa = (r: Partial<Remessa> = {}): Remessa => ({ cep: 80_010_000, valorNf: 100_000, pesoG: 8_000, volumes: [{ quantidade: 1, c: 40, l: 30, a: 20 }], ...r })
const valor = (r: Remessa, codigo: string) => calcularFrete(TABELA, r)!.linhas.find((l) => l.codigo === codigo)?.valor

describe('peso', () => {
  test('cubagem soma os volumes e arredonda o grama para cima', () => {
    expect(pesoCubado([{ quantidade: 1, c: 40, l: 30, a: 20 }], 300)).toBe(7_200)
    expect(pesoCubado([{ quantidade: 2, c: 40, l: 30, a: 20 }, { quantidade: 1, c: 10, l: 10, a: 10 }], 300)).toBe(14_700)
    expect(pesoCubado([{ quantidade: 1, c: 1, l: 1, a: 1 }], 167)).toBe(1)
  })
  test('taxável é o maior entre real e cubado', () => {
    expect(calcularFrete(TABELA, remessa())!.pesoTaxavelG).toBe(8_000)
    expect(calcularFrete(TABELA, remessa({ pesoG: 500 }))!.pesoTaxavelG).toBe(7_200)
  })
  test('o limite pertence à faixa de baixo', () => {
    expect(valor(remessa({ pesoG: 10_000 }), 'peso')).toBe(2_000)
    expect(valor(remessa({ pesoG: 10_001 }), 'peso')).toBe(3_000)
  })
  test('excedente conta quilo iniciado', () => {
    expect(valor(remessa({ pesoG: 30_000 }), 'excedente')).toBeUndefined()
    expect(valor(remessa({ pesoG: 30_001 }), 'excedente')).toBe(80)
    expect(valor(remessa({ pesoG: 32_500 }), 'excedente')).toBe(240)
  })
  test('pedágio por fração de 100 kg', () => {
    expect(valor(remessa({ pesoG: 100_000 }), 'pedagio')).toBe(500)
    expect(valor(remessa({ pesoG: 100_001 }), 'pedagio')).toBe(1_000)
  })
})

describe('taxas e total', () => {
  test('conta inteira', () => {
    const c = calcularFrete(TABELA, remessa())!
    expect(c.linhas.map((l) => [l.codigo, l.valor])).toEqual([['peso', 2_000], ['advalorem', 300], ['gris', 250], ['pedagio', 500]])
    expect(c.total).toBe(3_050)
  })
  test('GRIS respeita o mínimo próprio', () => {
    expect(valor(remessa({ valorNf: 200_000 }), 'gris')).toBe(400)
    expect(valor(remessa({ valorNf: 1_000 }), 'gris')).toBe(250)
  })
  test('mínimo vira uma linha e a soma continua fechando', () => {
    const c = calcularFrete({ ...TABELA, minimo: 3_500 }, remessa({ valorNf: 1_000, pesoG: 1_000, volumes: [] }))!
    expect(c.linhas.at(-1)).toMatchObject({ codigo: 'minimo', valor: 747 })
    expect(c.total).toBe(3_500)
  })
  test('linhas somam o total em qualquer peso e valor', () => {
    for (let i = 1; i < 400; i++) {
      const c = calcularFrete(TABELA, remessa({ pesoG: i * 397, valorNf: i * 1_013 }))!
      expect(c.linhas.reduce((s, l) => s + l.valor, 0)).toBe(c.total)
      expect(c.linhas.every((l) => Number.isInteger(l.valor))).toBe(true)
    }
  })
  test('frete nunca cai quando o peso sobe', () => {
    let antes = 0
    for (let g = 500; g < 260_000; g += 500) {
      const { total } = calcularFrete(TABELA, remessa({ pesoG: g }))!
      expect(total).toBeGreaterThanOrEqual(antes)
      antes = total
    }
  })
  test('reentrega é fração do frete cheio', () => {
    expect(calcularReentrega(TABELA, remessa())!.total).toBe(1_525)
  })
})

describe('região e vigência', () => {
  test('vence a faixa mais estreita', () => {
    expect(regiaoDoCep(TABELA, 80_010_000)?.nome).toBe('Capital')
    expect(regiaoDoCep(TABELA, 83_000_000)?.nome).toBe('Estado')
  })
  test('CEP não atendido não tem frete', () => expect(calcularFrete(TABELA, remessa({ cep: 1_000_000 }))).toBeNull())
  test('vale a tabela do dia, inclusive no primeiro', () => {
    const nova = { ...TABELA, id: 2, vigencia: '2026-06-01' }
    expect(tabelaVigente([nova, TABELA], '2026-05-31')?.id).toBe(1)
    expect(tabelaVigente([TABELA, nova], '2026-06-01')?.id).toBe(2)
    expect(tabelaVigente([TABELA, nova], '2025-12-31')).toBeNull()
  })
  test('CEP e estado', () => {
    expect([lerCep('01310-100'), lerCep('1310100'), lerCep('123'), lerCep('00000-000')]).toEqual([1_310_100, 1_310_100, null, null])
    expect([1_310_100, 72_900_000, 73_100_000, 69_350_000, 80_010_000, 78_900_000].map(ufDoCep)).toEqual(['SP', 'GO', 'DF', 'RR', 'PR', null])
  })
})

describe('validação da tabela', () => {
  const [capital, estado] = TABELA.regioes as [typeof TABELA.regioes[0], typeof TABELA.regioes[0]]
  test('a de exemplo passa', () => expect(validarTabela(TABELA)).toEqual([]))
  test.each([
    ['faixa fora de ordem', { faixas: [10_000, 5_000, 30_000] }, 'crescer'],
    ['preço faltando', { regioes: [{ ...capital, precos: [1] }] }, 'falta preço'],
    ['CEP invertido', { regioes: [{ ...capital, cepIni: 9_000_000, cepFim: 8_000_000 }] }, 'menor que o inicial'],
    ['região repetida', { regioes: [capital, { ...capital, nome: 'Outra' }] }, 'repetida'],
    ['preço que cai', { regioes: [{ ...capital, precos: [2_000, 1_900, 3_000] }] }, 'mais pesada'],
    ['cruzamento parcial', { regioes: [estado, { ...capital, cepIni: 87_000_000, cepFim: 88_500_000 }] }, 'cruza com Estado'],
    ['vazia', { faixas: [], regioes: [] }, 'ao menos uma faixa'],
  ])('%s', (_n, muda, trecho) => expect(validarTabela({ ...TABELA, ...muda }).join()).toContain(trecho))
})
