// "Abre a conta" de um produto do módulo Custo (drill-down).
// Mostra, num modal só: o que aconteceu com o preço em português claro, o
// gráfico da série de preço e TODAS as compras que formaram essa conta.
// As compras marcadas como "suspeito" aparecem esmaecidas — são preços tão
// fora do padrão que quase sempre vêm de erro de quantidade na nota, então o
// sistema não usa elas na comparação (mas mostra, pra você conferir).
import {
  ArrowRight,
  X,
} from '@phosphor-icons/react'
import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import type { CompraDoProduto, ProdutoDetalhe } from '../lib/api'
import { useProdutoCusto } from '../hooks/queries'
import { GraficoSerieProduto } from './GraficosCusto'

/** R$ a partir de centavos. */
function reais(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

/** R$ por unidade (arredonda o centavo — preço unitário pode ser fracionário). */
function reaisUn(centavos: number, unidade: string | null): string {
  const v = reais(Math.round(centavos))
  return unidade ? `${v}/${unidade}` : v
}

/** Data ISO (AAAA-MM-DD ou com hora) em dd/mm/aaaa, sem depender de fuso. */
function dataBr(iso: string | null): string {
  if (!iso) return '—'
  const so = iso.slice(0, 10)
  const partes = so.split('-')
  if (partes.length !== 3) return iso
  const [ano, mes, dia] = partes
  return `${dia}/${mes}/${ano}`
}

/** Quantidade com até 3 casas (a nota pode trazer fração). */
function quantidadeBr(q: number): string {
  return q.toLocaleString('pt-BR', { maximumFractionDigits: 3 })
}

type Analise = NonNullable<ProdutoDetalhe['analise']>

/** A faixa que explica, em português simples, o que aconteceu com o preço. */
function FaixaAnalise({ analise, unidade }: { analise: Analise; unidade: string | null }) {
  const pct = Math.abs(Math.round(analise.variacao_pct))
  const subiu = analise.tendencia === 'subindo'
  const caiu = analise.tendencia === 'caindo'

  const cores = subiu
    ? 'border-amber-200 bg-amber-50 text-amber-800'
    : caiu
      ? 'border-green-200 bg-green-50 text-green-800'
      : 'border-[var(--separador)] bg-[var(--fundo-sutil)] text-[var(--texto-medio)]'

  let frase: string
  if (analise.tendencia === 'estavel' || analise.classificacao === 'estavel') {
    frase = 'Preço estável — sem mudança relevante no período.'
  } else if (analise.classificacao === 'degrau') {
    frase = subiu
      ? `Subiu ${pct}% e ficou (degrau) — o preço novo veio pra ficar.`
      : `Caiu ${pct}% e ficou (degrau) — o preço novo veio pra ficar.`
  } else {
    frase = subiu
      ? `Susto pontual (pico) de ${pct}% — uma compra fugiu do padrão, confira se veio pra ficar.`
      : `Queda pontual (pico) de ${pct}% — uma compra saiu abaixo do padrão.`
  }

  return (
    <div className={`mt-3 rounded-2xl border p-4 text-sm ${cores}`}>
      <p className="font-medium">{frase}</p>
      <p className="mt-1 text-xs opacity-80">
        Preço de referência {reaisUn(analise.baseline, unidade)} <ArrowRight size={13} className="inline align-[-0.15em]" /> agora{' '}
        <strong>{reaisUn(analise.atual, unidade)}</strong>
      </p>
    </div>
  )
}

/** Uma linha da lista de compras. */
function LinhaCompra({ c, unidade }: { c: CompraDoProduto; unidade: string | null }) {
  const explicacao =
    'Preço muito fora do padrão (provável erro de quantidade na nota) — não entra na comparação'
  return (
    <div
      title={c.suspeito ? explicacao : undefined}
      className={`grid grid-cols-2 gap-x-3 gap-y-1 rounded-2xl px-3 py-2.5 text-sm sm:grid-cols-[6.5rem_1fr_auto_auto_auto] sm:items-center ${
        c.suspeito ? 'bg-[var(--fundo-sutil)] text-[var(--texto-3)]' : 'bg-[var(--fundo-sutil)]/60 text-[var(--texto-medio)]'
      }`}
    >
      <span className="whitespace-nowrap">{dataBr(c.data_emissao ?? c.data)}</span>

      <span className="col-span-2 min-w-0 truncate sm:col-span-1">
        {c.fornecedor || 'Fornecedor não identificado'}
        {c.uf && (
          <span
            className="ml-2 whitespace-nowrap rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700"
            title="UF de origem (de onde vem o produto)"
          >
            {c.uf}
          </span>
        )}
        {c.suspeito && (
          <span className="ml-2 whitespace-nowrap rounded-full bg-[var(--fundo-sutil-3)] px-2 py-0.5 text-[11px] font-medium text-[var(--texto-2)]">
            fora da conta
          </span>
        )}
        {c.nota_id && (
          <Link
            to={`/notas/${c.nota_id}`}
            className="ml-2 whitespace-nowrap text-xs font-medium text-blue-700 hover:underline"
          >
            {c.numero ? `NF ${c.numero}` : 'abrir nota'}
          </Link>
        )}
      </span>

      <span className="whitespace-nowrap sm:text-right">
        {quantidadeBr(c.quantidade)}
        {c.unidade ? ` ${c.unidade}` : ''}
      </span>

      <span className="whitespace-nowrap sm:text-right">{reaisUn(c.preco, c.unidade ?? unidade)}</span>

      <span
        className={`whitespace-nowrap font-medium sm:text-right ${
          c.suspeito ? 'text-[var(--texto-3)]' : 'text-[var(--texto)]'
        }`}
      >
        {reais(c.total)}
      </span>
    </div>
  )
}

export default function ModalProdutoCusto({
  chave,
  onFechar,
}: {
  chave: string
  onFechar: () => void
}) {
  const { data, isLoading, isError, error } = useProdutoCusto(chave)

  // Esc fecha o modal (mesma tecla que todo mundo espera).
  useEffect(() => {
    function aoTeclar(e: KeyboardEvent) {
      if (e.key === 'Escape') onFechar()
    }
    window.addEventListener('keydown', aoTeclar)
    return () => window.removeEventListener('keydown', aoTeclar)
  }, [onFechar])

  const compras = data?.compras ?? []
  const suspeitas = compras.filter((c) => c.suspeito).length

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
      onClick={onFechar}
    >
      <div
        className="card flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho fixo */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--separador)] p-6 pb-4">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold tracking-tight text-[var(--texto)]">
              {data?.descricao || (isLoading ? 'Carregando…' : 'Produto')}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--texto-2)]">
              {data?.unidade ? `Preço por ${data.unidade}` : 'Todas as compras deste produto'}
            </p>
          </div>
          <button
            type="button"
            onClick={onFechar}
            aria-label="Fechar"
            className="shrink-0 rounded-full px-3 py-1 text-lg leading-none text-[var(--texto-2)] hover:bg-[var(--fundo-sutil-2)] hover:text-[var(--texto)]"
          >
            <X className="inline align-[-0.15em]" /> 
          </button>
        </div>

        {/* Miolo com rolagem própria */}
        <div className="flex-1 overflow-y-auto p-6 pt-4">
          {isError && (
            <div className="rounded-2xl border border-red-100 bg-red-50 p-4 text-sm text-red-700">
              {(error as Error)?.message || 'Não consegui abrir a conta deste produto.'}
            </div>
          )}

          {isLoading && (
            <div className="space-y-3">
              <div className="skeleton h-16 rounded-2xl" />
              <div className="skeleton h-48 rounded-2xl" />
              <div className="skeleton h-12 rounded-2xl" />
              <div className="skeleton h-12 rounded-2xl" />
              <div className="skeleton h-12 rounded-2xl" />
            </div>
          )}

          {data && (
            <>
              {data.analise && <FaixaAnalise analise={data.analise} unidade={data.unidade} />}

              {data.serie.length > 0 && (
                <div className="mt-4">
                  <GraficoSerieProduto serie={data.serie} unidade={data.unidade} />
                </div>
              )}

              <div className="mt-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[var(--texto)]">
                    Compras ({compras.length})
                  </h3>
                  {suspeitas > 0 && (
                    <p className="text-xs text-[var(--texto-2)]">
                      {suspeitas} compra(s) marcada(s) como <strong>fora da conta</strong> — preço
                      muito fora do padrão, provável erro de quantidade na nota.
                    </p>
                  )}
                </div>

                {compras.length > 0 ? (
                  <div className="mt-2 space-y-1.5">
                    {compras.map((c, i) => (
                      <LinhaCompra key={`${c.nota_id ?? 'sem-nota'}-${i}`} c={c} unidade={data.unidade} />
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 rounded-2xl bg-[var(--fundo-sutil)] p-4 text-center text-sm text-[var(--texto-2)]">
                    Nenhuma compra registrada pra este produto ainda.
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
