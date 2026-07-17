// Nome que pode ser lido por completo (Fase 2). Nas listas o nome vem cortado
// (truncate); aqui ele ganha duas formas de ser visto inteiro, sem esforço:
//   • Desktop: title nativo (tooltip ao passar o mouse).
//   • Toque/clique: expande in-place (mostra tudo, quebrando linha) e recolhe
//     ao tocar de novo. stopPropagation pra não disparar a ação da linha
//     (abrir a nota / abrir o detalhe).
import { useState, type KeyboardEvent } from 'react'

interface NomeCompletoProps {
  texto: string | null
  /** Classes de estilo do texto (cor/peso). O truncate/expand é interno. */
  className?: string
  /** O que mostrar quando não há texto */
  vazio?: string
}

export default function NomeCompleto({ texto, className = '', vazio = '—' }: NomeCompletoProps) {
  const [expandido, setExpandido] = useState(false)
  if (!texto) return <span className={className}>{vazio}</span>

  const alternar = (e: { stopPropagation: () => void }) => {
    e.stopPropagation()
    setExpandido((v) => !v)
  }

  return (
    <span
      role="button"
      tabIndex={0}
      title={texto}
      aria-expanded={expandido}
      onClick={alternar}
      onKeyDown={(e: KeyboardEvent<HTMLSpanElement>) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          alternar(e)
        }
      }}
      className={`block min-w-0 cursor-pointer ${expandido ? 'whitespace-normal break-words' : 'truncate'} ${className}`}
    >
      {texto}
    </span>
  )
}
