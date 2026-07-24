// Paginador (Fase 1 + Etapa 3 do batch) — rodapé discreto e reutilizável das
// listas. Mostra o total sempre; controles anterior/próxima quando há mais de
// uma página; e (opcional) o seletor "por página" — o JEITO ÚNICO de escolher
// o tamanho da página em todas as telas (a preferência persiste por navegador
// via stores/preferencias).

import SelectBonito from './SelectBonito'

/** Opções padrão do seletor (30–100). */
export const OPCOES_POR_PAGINA = [30, 40, 50, 60, 70, 80, 90, 100]
/** Opções da lente de veículos do Custo (a partir de 10). */
export const OPCOES_POR_PAGINA_CUSTO = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]

interface PaginadorProps {
  pagina: number
  totalPaginas: number
  /** Total de itens que casam o filtro (não só os da página) */
  total: number
  onMudar: (pagina: number) => void
  /** Rótulo do item no singular/plural (ex.: "nota"/"notas") */
  rotulo?: { singular: string; plural: string }
  /** Seletor "por página" (opcional): valor atual + callback + opções */
  porPagina?: number
  onPorPagina?: (valor: number) => void
  opcoesPorPagina?: number[]
  className?: string
}

export default function Paginador({
  pagina,
  totalPaginas,
  total,
  onMudar,
  rotulo = { singular: 'item', plural: 'itens' },
  porPagina,
  onPorPagina,
  opcoesPorPagina = OPCOES_POR_PAGINA,
  className = '',
}: PaginadorProps) {
  if (total <= 0) return null

  const irPara = (destino: number) => {
    const alvo = Math.min(totalPaginas, Math.max(1, destino))
    if (alvo !== pagina) onMudar(alvo)
  }

  const btn =
    'rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 text-sm font-medium text-[var(--texto-medio)] ' +
    'transition-colors hover:bg-[var(--fundo-sutil)] disabled:cursor-not-allowed disabled:opacity-40 ' +
    'min-h-[40px] inline-flex items-center'

  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 ${className}`}>
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-xs text-[var(--texto-2)]">
          {total.toLocaleString('pt-BR')} {total === 1 ? rotulo.singular : rotulo.plural}
        </p>
        {porPagina !== undefined && onPorPagina && (
          <div className="flex items-center gap-1.5 text-xs text-[var(--texto-2)]">
            por página:
            {/* mesmo seletor arredondado do resto do sistema — nada de caixa
                quadrada do sistema operacional */}
            <SelectBonito
              rotulo="Itens por página"
              valor={String(porPagina)}
              aoMudar={(v) => onPorPagina(Number(v))}
              opcoes={opcoesPorPagina.map((n) => ({ valor: String(n), label: String(n) }))}
              classeGatilho="h-9 px-3 text-xs"
            />
          </div>
        )}
      </div>

      {totalPaginas > 1 && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => irPara(pagina - 1)}
            disabled={pagina <= 1}
            className={btn}
            aria-label="Página anterior"
          >
            ‹ Anterior
          </button>
          <span className="px-1 text-xs font-medium text-[var(--texto-medio)]" aria-live="polite">
            Página {pagina} de {totalPaginas}
          </span>
          <button
            type="button"
            onClick={() => irPara(pagina + 1)}
            disabled={pagina >= totalPaginas}
            className={btn}
            aria-label="Próxima página"
          >
            Próxima ›
          </button>
        </div>
      )}
    </div>
  )
}
