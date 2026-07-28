import {
  ArrowUp,
  ClipboardText,
  Eye,
} from '@phosphor-icons/react'
import { useState } from 'react'
import { toast } from 'sonner'
import { useCustoNota } from '../hooks/queries'
import type { AchadoCusto } from '../lib/api'

/** R$ a partir de centavos. */
function reais(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function copiar(texto: string) {
  const ok = () => toast.success('Contestação copiada — é só colar no WhatsApp do fornecedor.')
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(texto).then(ok, () => fallback(texto, ok))
  } else {
    fallback(texto, ok)
  }
}

function fallback(texto: string, ok: () => void) {
  const ta = document.createElement('textarea')
  ta.value = texto
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  try {
    document.execCommand('copy')
    ok()
  } catch {
    toast.error('Não consegui copiar automaticamente.')
  }
  document.body.removeChild(ta)
}

function LinhaAchado({ a }: { a: AchadoCusto }) {
  const [aberto, setAberto] = useState(false)
  const degrau = a.classificacao === 'degrau'
  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-medium text-[var(--texto)]">{a.descricao}</p>
          <p className="mt-0.5 text-sm text-[var(--texto-medio)]">
            Veio a <strong>{reais(a.preco_atual)}</strong> — o normal é {reais(a.preco_justo)} (
            <strong className="text-amber-700">+{a.excesso_pct}%</strong>)
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${
            degrau ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'
          }`}
        >
          {degrau ? (
            <>
              <ArrowUp size={11} weight="bold" className="inline align-[-0.1em]" /> degrau
            </>
          ) : (
            'pico'
          )}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-xl bg-[var(--fundo-elevado)]/70 p-2.5">
          <p className="text-[var(--texto-2)]">A mais nesta nota</p>
          <p className="font-semibold text-[var(--texto)]">{reais(a.excesso_nesta_nota)}</p>
        </div>
        <div className="rounded-xl bg-[var(--fundo-elevado)]/70 p-2.5">
          <p className="text-[var(--texto-2)]">Custo em 12 meses</p>
          <p className="font-semibold text-red-700">{reais(a.custo_futuro_12m)}</p>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setAberto((v) => !v)}
        className="mt-3 text-sm font-medium text-blue-700 hover:underline"
      >
        {aberto ? 'Ocultar contestação' : 'Ver contestação pro fornecedor'}
      </button>
      {aberto && (
        <div className="mt-2">
          <p className="whitespace-pre-wrap rounded-xl bg-[var(--fundo-elevado)] p-3 text-sm text-[var(--texto-medio)]">
            {a.contestacao}
          </p>
          <button
            type="button"
            onClick={() => copiar(a.contestacao)}
            className="btn-primary mt-2 w-full"
          >
            <ClipboardText className="inline align-[-0.15em]" /> Copiar contestação
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * Card "O Olho — custo" no detalhe da nota. Mostra os itens que vieram acima do
 * preço justo aprendido, com o custo projetado e a contestação pronta. Some
 * quando não há histórico suficiente pra afirmar nada (nunca acusa no escuro).
 */
export default function CardCustoNota({ notaId }: { notaId: string }) {
  const { data, isLoading } = useCustoNota(notaId)

  if (isLoading) return null
  if (!data || data.achados.length === 0) return null

  return (
    <div className="card p-6">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-[var(--texto)]">
          <Eye size={20} /> O Olho — custo
        </h2>
        <span className="rounded-full bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-700">
          {data.achados.length} {data.achados.length === 1 ? 'item acima' : 'itens acima'} do normal
        </span>
      </div>
      <p className="mb-4 text-sm text-[var(--texto-medio)]">
        Comparado ao que você costuma pagar deste fornecedor por cada item.
      </p>

      {data.total_futuro_12m > 0 && (
        <div className="mb-4 rounded-2xl bg-red-50 p-4 text-center">
          <p className="text-sm text-red-700">Se nada mudar, esses aumentos custam em 12 meses</p>
          <p className="text-2xl font-bold text-red-700">{reais(data.total_futuro_12m)}</p>
        </div>
      )}

      <div className="space-y-3">
        {data.achados.map((a, i) => (
          <LinhaAchado key={i} a={a} />
        ))}
      </div>
    </div>
  )
}
