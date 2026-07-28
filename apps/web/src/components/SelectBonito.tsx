// SelectBonito — COMPONENTE-PADRÃO de todo dropdown/filtro/seleção do sistema.
// O <select> nativo abre um popup do SISTEMA (quadrado e branco, sem estilo);
// este é o único substituto oficial: gatilho-pílula + popover arredondado com
// sombra e animação, no padrão iOS-like do app. Fecha no clique fora e no Esc;
// setas/Enter básicos.
//
// REGRA DO PROJETO: toda seleção nova (filtro, dropdown, escolha de opção) usa
// ESTE componente — não crie <select> cru nem popover ad-hoc. Os tokens de
// raio/sombra/espaçamento vivem SÓ aqui (uma vez), então mudar o visual de
// todos os dropdowns é mexer neste arquivo.
import {
  Check,
} from '@phosphor-icons/react'
import { useEffect, useRef, useState } from 'react'

export interface OpcaoSelect {
  valor: string
  label: string
}

export default function SelectBonito({
  valor,
  opcoes,
  aoMudar,
  rotulo,
  classeGatilho,
  desabilitado,
  compacto,
}: {
  valor: string
  opcoes: OpcaoSelect[]
  aoMudar: (valor: string) => void
  /** aria-label do gatilho (acessibilidade) */
  rotulo: string
  /** classes extras do botão-gatilho (largura etc.) */
  classeGatilho?: string
  /** trava o gatilho (ex.: enquanto salva) — mesmo papel do `disabled` do <select> */
  desabilitado?: boolean
  /** gatilho baixinho (32px) pra caber DENTRO de linha de tabela sem engordá-la
   *  — o padrão de 44px é alvo de toque, certo em formulário, grosso em lista. */
  compacto?: boolean
}) {
  const [aberto, setAberto] = useState(false)
  const [focada, setFocada] = useState(-1)
  const raiz = useRef<HTMLDivElement>(null)

  const selecionada = opcoes.find((o) => o.valor === valor) ?? opcoes[0]

  // Fecha no clique fora
  useEffect(() => {
    if (!aberto) return
    function aoClicarFora(e: MouseEvent) {
      if (raiz.current && !raiz.current.contains(e.target as Node)) setAberto(false)
    }
    document.addEventListener('mousedown', aoClicarFora)
    return () => document.removeEventListener('mousedown', aoClicarFora)
  }, [aberto])

  function aoTeclar(e: React.KeyboardEvent) {
    if (desabilitado) return
    if (e.key === 'Escape') return setAberto(false)
    if (!aberto && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown')) {
      e.preventDefault()
      setAberto(true)
      setFocada(opcoes.findIndex((o) => o.valor === valor))
      return
    }
    if (!aberto) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setFocada((i) => Math.min(i + 1, opcoes.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setFocada((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter' && focada >= 0) {
      e.preventDefault()
      aoMudar(opcoes[focada].valor)
      setAberto(false)
    }
  }

  return (
    <div ref={raiz} className="relative" onKeyDown={aoTeclar}>
      <button
        type="button"
        onClick={() => setAberto((v) => !v)}
        disabled={desabilitado}
        aria-label={rotulo}
        aria-haspopup="listbox"
        aria-expanded={aberto}
        className={`flex items-center justify-between gap-2 rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] text-[var(--texto-medio)] shadow-sm outline-none transition-colors hover:border-blue-300 focus:border-blue-400 focus:ring-2 focus:ring-blue-100 disabled:cursor-not-allowed disabled:opacity-50 ${
          compacto ? 'h-8 px-3 text-xs' : 'h-11 px-4 text-sm'
        } ${classeGatilho ?? ''}`}
      >
        <span className="truncate">{selecionada?.label ?? rotulo}</span>
        <svg
          aria-hidden="true"
          className={`h-4 w-4 shrink-0 text-[var(--texto-2)] transition-transform duration-200 ${aberto ? 'rotate-180' : ''}`}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {aberto && (
        <div
          role="listbox"
          aria-label={rotulo}
          style={{ borderRadius: 'var(--raio-cartao)', boxShadow: 'var(--sombra-2)' }}
          className={`animate-sheet-in absolute left-0 z-30 max-h-72 w-max min-w-full overflow-y-auto border border-[var(--separador)] bg-[var(--fundo-elevado)]/95 p-1.5 backdrop-blur ${
            compacto ? 'top-9' : 'top-12'
          }`}
        >
          {opcoes.map((opcao, i) => {
            const ativa = opcao.valor === valor
            return (
              <button
                key={opcao.valor}
                type="button"
                role="option"
                aria-selected={ativa}
                onClick={() => {
                  aoMudar(opcao.valor)
                  setAberto(false)
                }}
                onMouseEnter={() => setFocada(i)}
                className={`flex w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2 text-left text-sm transition-colors ${
                  ativa
                    ? 'bg-blue-600 font-medium text-white'
                    : focada === i
                      ? 'bg-[var(--fundo-sutil-2)] text-[var(--texto)]'
                      : 'text-[var(--texto-medio)]'
                }`}
              >
                <span className="whitespace-nowrap">{opcao.label}</span>
                {ativa && <span aria-hidden><Check size={12} weight="bold" className="inline align-[-0.1em]" /></span>}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
