import { useEffect } from 'react'

/**
 * Define o título da aba do navegador enquanto a página está montada.
 * Cada página chama com o próprio título, ex.: useTitulo('Notas · AutorizaNF').
 */
export function useTitulo(titulo: string): void {
  useEffect(() => {
    document.title = titulo
  }, [titulo])
}
