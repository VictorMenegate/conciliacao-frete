const real = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const decimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 })

/** Espaço comum no lugar do inseparável: o texto da contestação é copiado para e-mail e planilha. */
export const reais = (centavos: number) => real.format(centavos / 100).replace(/\u00a0/g, ' ')
export const quilos = (gramas: number) => `${decimal.format(gramas / 1000)} kg`
export const porcento = (bp: number) => `${decimal.format(bp / 100)}%`
export const dataBr = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/')
export const cepBr = (cep: number) => String(cep).padStart(8, '0').replace(/(\d{5})(\d{3})/, '$1-$2')

export const isoDia = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export function somarDias(iso: string, dias: number) {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}
export const diasEntre = (de: string, ate: string) => Math.round((Date.parse(ate) - Date.parse(de)) / 86_400_000)
export function dataValida(iso: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false
  const d = new Date(`${iso}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso
}
