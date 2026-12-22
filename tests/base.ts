import type { Tabela } from '../src/core/frete.ts'

export const TABELA: Tabela = {
  id: 1, vigencia: '2026-01-01', fatorCubagem: 300, adValoremBp: 30, grisBp: 20, grisMinimo: 250, pedagio: 500, minimo: 2_500, reentregaBp: 5_000,
  faixas: [10_000, 20_000, 30_000],
  regioes: [
    { nome: 'Capital', cepIni: 80_000_000, cepFim: 82_999_999, precos: [2_000, 3_000, 4_000], excedenteKg: 80 },
    { nome: 'Estado', cepIni: 80_000_000, cepFim: 87_999_999, precos: [2_600, 3_900, 5_200], excedenteKg: 110 },
  ],
}
