import { describe, expect, test } from 'vitest'
import { detectarEstilo, escreverCsv, interpretarFatura, interpretarPedidos, lerCsv, lerMedidas, lerNumero } from '../src/core/csv.ts'

describe('leitura', () => {
  test('aspas, separador e quebra dentro do campo', () => {
    expect(lerCsv('\uFEFFa,b\r\n"1,5","x ""y"""\r\n\r\n"l1\nl2",z')).toEqual([
      { linha: 1, campos: ['a', 'b'] }, { linha: 2, campos: ['1,5', 'x "y"'] }, { linha: 4, campos: ['l1\nl2', 'z'] },
    ])
    expect(lerCsv('a\tb\n1\t2')[1]!.campos).toEqual(['1', '2'])
    expect(lerCsv('  \n')).toEqual([])
  })
  test('estilo decimal vem do arquivo', () => {
    expect(detectarEstilo(['12.500', '35,90'])).toBe('virgula')
    expect(detectarEstilo(['12.500', '35.90'])).toBe('ponto')
    expect(detectarEstilo(['12.500', '35'])).toBe('ambiguo')
    expect(detectarEstilo(['1,234.56'])).toBe('ponto')
  })
  test('número', () => {
    expect(lerNumero('R$ 1.234,56', 'virgula', 100)).toBe(123_456)
    expect(lerNumero('12.500', 'ponto', 1000)).toBe(12_500)
    expect(lerNumero('12.500', 'virgula', 1000)).toBe(12_500_000)
    expect(lerNumero('12.500', 'ambiguo', 1000)).toBeNull()
    expect(lerNumero('8 kg', 'ambiguo', 1000)).toBe(8_000)
    for (const ruim of ['', 'abc', '1,2,3', '-5,00', '12.34,5']) expect(lerNumero(ruim, 'virgula', 100)).toBeNull()
  })
  test('medidas', () => {
    expect(lerMedidas('2*40x30x20 + 60X10x10')).toEqual([{ quantidade: 2, c: 40, l: 30, a: 20 }, { quantidade: 1, c: 60, l: 10, a: 10 }])
    for (const ruim of ['', '40x30', '0x1x1', '40x30x20 +']) expect(lerMedidas(ruim)).toBeNull()
  })
})

describe('fatura', () => {
  test('aceita nomes de coluna usuais e tipo vazio', () => {
    expect(interpretarFatura('Nº CT-e;Pedido;Nota Fiscal;Peso (kg);Valor Frete\n001;#0100;900;12,5;1.040,50')).toEqual({ erros: [], linhas: [{ cte: '1', pedido: '100', nf: '900', tipo: 'entrega', pesoG: 12_500, cobrado: 104_050 }] })
  })
  test('junta os erros com o número da linha', () => {
    const { erros, linhas } = interpretarFatura('cte;pedido;tipo;peso;valor\n1;10;coleta;1,0;5,00\n;10;;x;0\n3;10;Reentrega;;7,00')
    expect(erros.map((e) => e.linha)).toEqual([2, 3, 3, 3])
    expect(linhas).toEqual([{ cte: '3', pedido: '10', nf: '', tipo: 'reentrega', pesoG: null, cobrado: 700 }])
  })
  test('cabeçalho incompleto e arquivo sem linhas', () => {
    expect(interpretarFatura('cte;peso\n1;2').erros.map((e) => e.erro)).toEqual(['Falta a coluna valor', 'Falta a coluna pedido ou nf'])
    expect(interpretarFatura('cte;nf;valor').erros[0]!.erro).toBe('Nenhuma cobrança no arquivo')
    expect(interpretarFatura('').erros[0]!.erro).toBe('Arquivo vazio')
  })
})

describe('pedidos', () => {
  const topo = 'pedido;nf;data;cep;transportadora;valor;peso;medidas'
  test('lê data brasileira e CEP sem o zero', () => {
    expect(interpretarPedidos(`${topo}\n7;8;05/03/2026;1310100;Rota Sul;199,90;2,5;40x30x20`).pedidos[0]).toMatchObject({ numero: '7', data: '2026-03-05', cep: 1_310_100, valorNf: 19_990, pesoG: 2_500, cotado: null })
  })
  test('recusa repetido e data impossível', () => {
    const { erros } = interpretarPedidos(`${topo}\n7;8;31/02/2026;01310-100;A;1,00;1,0;1x1x1\n7;9;01/02/2026;01310-100;A;1,00;1,0;1x1x1`)
    expect(erros.map((e) => e.linha)).toEqual([2, 3])
  })
})

test('escrita protege separador, aspas e fórmula', () => {
  expect(escreverCsv([['a;b', 'c"d', '=1+1', 5]])).toBe(`"a;b";"c""d";'=1+1;5\r\n`)
})
