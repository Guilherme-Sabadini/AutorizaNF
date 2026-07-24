// Tema claro/escuro (DESIGN.md §7 — Fatia 7).
//
// Como funciona: TODA a cor do sistema vem de token (`--fundo`, `--texto`,
// `--separador`… e as cores de significado da paleta). O escuro é só um 2º
// mapa desses tokens, que vale quando a raiz do documento está marcada com
// `data-theme="dark"`. Aqui é só o INTERRUPTOR: liga/desliga essa marca.
//
// Roda fora do React (no main.tsx, antes de renderizar) de propósito: assim
// vale também no login e nas páginas públicas do aprovador/gestor, que ficam
// fora do Layout, e não pisca claro antes de escurecer.
import { usePreferencias, type Tema } from '../stores/preferencias'

const CONSULTA_ESCURO = '(prefers-color-scheme: dark)'

/** O tema escolhido resulta em escuro AGORA? ('automatico' pergunta ao sistema) */
export function escuroAtivo(tema: Tema): boolean {
  if (tema === 'escuro') return true
  if (tema === 'claro') return false
  return window.matchMedia(CONSULTA_ESCURO).matches
}

/** Marca (ou desmarca) a raiz do documento e acerta a cor da barra do celular. */
export function aplicarTema(tema: Tema): void {
  const raiz = document.documentElement
  const escuro = escuroAtivo(tema)
  if (escuro) raiz.setAttribute('data-theme', 'dark')
  else raiz.removeAttribute('data-theme')

  // barra de status do navegador no celular acompanha o fundo do app
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', escuro ? '#0c0f14' : '#eff1f4')
}

/** Liga o tema no arranque e passa a seguir a preferência e o sistema. */
export function iniciarTema(): void {
  aplicarTema(usePreferencias.getState().tema)

  // trocou nas Configurações
  usePreferencias.subscribe((estado) => aplicarTema(estado.tema))

  // o SISTEMA virou (só muda algo quando a escolha é 'automatico')
  window
    .matchMedia(CONSULTA_ESCURO)
    .addEventListener('change', () => aplicarTema(usePreferencias.getState().tema))
}
