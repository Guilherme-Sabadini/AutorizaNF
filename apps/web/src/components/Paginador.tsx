// Paginador (Fase 1) — rodapé discreto e reutilizável das listas (Notas,
// Fornecedores, Avisos). Mostra o total de itens sempre; os controles
// anterior/próxima + "Página X de Y" só aparecem quando há mais de uma página.
// Botões-pílula no padrão do app, alvo de toque confortável no celular.

interface PaginadorProps {
  pagina: number
  totalPaginas: number
  /** Total de itens que casam o filtro (não só os da página) */
  total: number
  onMudar: (pagina: number) => void
  /** Rótulo do item no singular/plural (ex.: "nota"/"notas") */
  rotulo?: { singular: string; plural: string }
  className?: string
}

export default function Paginador({
  pagina,
  totalPaginas,
  total,
  onMudar,
  rotulo = { singular: 'item', plural: 'itens' },
  className = '',
}: PaginadorProps) {
  if (total <= 0) return null

  const irPara = (destino: number) => {
    const alvo = Math.min(totalPaginas, Math.max(1, destino))
    if (alvo !== pagina) onMudar(alvo)
  }

  const btn =
    'rounded-full border border-gray-200 bg-white px-4 text-sm font-medium text-gray-700 ' +
    'transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 ' +
    'min-h-[40px] inline-flex items-center'

  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 ${className}`}>
      <p className="text-xs text-gray-500">
        {total.toLocaleString('pt-BR')} {total === 1 ? rotulo.singular : rotulo.plural}
      </p>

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
          <span className="px-1 text-xs font-medium text-gray-600" aria-live="polite">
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
