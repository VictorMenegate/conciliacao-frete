import type { ReactNode } from 'react'
import type { Classe } from '../core/conciliacao.ts'
import { avisar } from './kit/ui.tsx'

export const NOME_CLASSE: Record<Classe, string> = {
  certo: 'Certo', tolerancia: 'Tolerância', 'a-menor': 'A menos', peso: 'Peso', tabela: 'Tabela', duplicado: 'Duplicado', 'sem-pedido': 'Sem pedido', reentrega: 'Reentrega',
}
export const EtiquetaClasse = ({ classe }: { classe: Classe }) => <span className={`classe c-${classe}`}><i aria-hidden="true" />{NOME_CLASSE[classe]}</span>
export const Marcado = ({ children }: { children: ReactNode }) => <mark className="marcado">{children}</mark>

/** Arquivo de planilha antiga vem em Windows-1252; tenta UTF-8 estrito antes. */
export async function lerArquivo(f: File): Promise<string> {
  const bytes = await f.arrayBuffer()
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { return new TextDecoder('windows-1252').decode(bytes) }
}
export function baixar(nome: string, conteudo: string, tipo = 'text/plain') {
  const url = URL.createObjectURL(new Blob([conteudo], { type: `${tipo};charset=utf-8` }))
  const a = document.createElement('a')
  a.href = url
  a.download = nome
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export async function copiar(texto: string) {
  try { await navigator.clipboard.writeText(texto); avisar('Texto copiado') } catch { avisar('O navegador bloqueou a cópia; use Baixar', 'ruim') }
}
/** Centavos para o campo de digitação, sem símbolo. */
export const campoDe = (centavos: number) => (centavos / 100).toFixed(2).replace('.', ',')
export function hojeLocal() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
