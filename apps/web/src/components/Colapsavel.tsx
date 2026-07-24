// Colapsavel — COMPONENTE-PADRÃO de "recolher/expandir" de todo o sistema.
// Cabeçalho clicável (título + seta que gira) + corpo que aparece/some. Mesmo
// padrão visual do resto do app (SelectBonito etc.): cantos arredondados,
// tipografia consistente. Cada instância é INDEPENDENTE — recolher uma não
// mexe nas outras.
//
// Persistência (opcional): passe `id` pra lembrar, NESTE navegador
// (localStorage), o que ficou recolhido — igual às Configurações. Sem `id`, o
// estado vive só em memória (volta ao padrão ao recarregar).
//
// `variante`:
//  - 'card'  (padrão): o próprio Colapsavel é um card (usa `.card`). Bom pra
//     blocos soltos (ex.: blocos dentro de uma nota).
//  - 'nu': sem card em volta — só o cabeçalho + corpo. Bom pra seções DENTRO
//     de um card/aba (ex.: Configurações, abas de Fornecedor).
//
// REGRA DO PROJETO: todo "recolher de área" novo usa ESTE componente — não
// crie sanfona ad-hoc. Os tokens de espaçamento/estilo do cabeçalho vivem só
// aqui (uma vez).
import { useState } from 'react'

export default function Colapsavel({
  titulo,
  children,
  id,
  abertoInicial = true,
  variante = 'card',
}: {
  /** Texto ou nó do cabeçalho clicável */
  titulo: React.ReactNode
  children: React.ReactNode
  /** Chave de persistência no localStorage (opcional) */
  id?: string
  /** Começa aberto? (só vale quando não há estado salvo) */
  abertoInicial?: boolean
  variante?: 'card' | 'nu'
}) {
  const chave = id ? `colapsavel:${id}` : null
  const [aberta, setAberta] = useState(() => {
    if (!chave) return abertoInicial
    try {
      const salvo = localStorage.getItem(chave)
      if (salvo === '1') return false
      if (salvo === '0') return true
      return abertoInicial
    } catch {
      return abertoInicial
    }
  })

  function alternar() {
    setAberta((v) => {
      const nova = !v
      if (chave) {
        try {
          // '1' = recolhida, '0' = aberta (guarda os dois pra respeitar o
          // abertoInicial mesmo depois de o usuário mexer)
          localStorage.setItem(chave, nova ? '0' : '1')
        } catch {
          // localStorage indisponível (aba anônima) — segue só em memória
        }
      }
      return nova
    })
  }

  const cabecalho = (
    <button
      type="button"
      onClick={alternar}
      aria-expanded={aberta}
      className="flex w-full items-center gap-2 text-left"
    >
      <svg
        viewBox="0 0 20 20"
        className={`h-4 w-4 shrink-0 text-[var(--texto-3)] transition-transform ${aberta ? 'rotate-90' : ''}`}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M7 5l6 5-6 5" />
      </svg>
      {typeof titulo === 'string' ? (
        <span className="text-sm font-semibold text-[var(--texto)]">{titulo}</span>
      ) : (
        titulo
      )}
    </button>
  )

  if (variante === 'nu') {
    return (
      <section className="space-y-4">
        {cabecalho}
        {aberta && <div className="space-y-4">{children}</div>}
      </section>
    )
  }

  return (
    <div className="card p-6">
      {cabecalho}
      {aberta && <div className="mt-4">{children}</div>}
    </div>
  )
}
