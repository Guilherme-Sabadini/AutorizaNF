// CATEGORIZAR O GASTO (26/07/2026): 449 das 460 notas estavam sem categoria, o
// que cegava a consolidação regional, o gasto por categoria e o "melhor por
// categoria". Aqui o admin classifica os fornecedores que MAIS PESAM primeiro
// (a lista vem ordenada pelo gasto ainda sem categoria) e, ao salvar, a
// categoria retroage nas notas antigas daquele CNPJ que estão sem categoria.
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { usePainelCategorizar, useCategorizarLote } from '../hooks/queries'
import SelectBonito from './SelectBonito'

function reais(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export default function CategorizarGasto() {
  const { data, isLoading } = usePainelCategorizar(true)
  const salvar = useCategorizarLote()
  const [escolhas, setEscolhas] = useState<Record<string, string>>({})
  const [soPendentes, setSoPendentes] = useState(true)

  const opcoes = useMemo(
    () => [
      { valor: '', label: '— escolher —' },
      ...(data?.categorias ?? []).map((c) => ({
        valor: c,
        label: c.charAt(0).toUpperCase() + c.slice(1),
      })),
    ],
    [data?.categorias],
  )

  const lista = useMemo(() => {
    const todos = data?.fornecedores ?? []
    return soPendentes ? todos.filter((f) => f.notas_sem_categoria > 0) : todos
  }, [data?.fornecedores, soPendentes])

  const pendentes = Object.entries(escolhas).filter(([, c]) => c)

  async function aplicar() {
    if (pendentes.length === 0) return
    try {
      const r = await salvar.mutateAsync(
        pendentes.map(([fornecedor_id, categoria]) => ({ fornecedor_id, categoria })),
      )
      toast.success(
        `${r.fornecedores} fornecedor(es) classificado(s) · ${r.notas_atualizadas} nota(s) antiga(s) atualizada(s).`,
      )
      setEscolhas({})
    } catch (e) {
      toast.error((e as Error).message || 'Não consegui salvar.')
    }
  }

  if (isLoading || !data) {
    return (
      <div className="space-y-3">
        <div className="skeleton h-24 rounded-3xl" />
        <div className="skeleton h-64 rounded-3xl" />
      </div>
    )
  }

  const r = data.resumo
  return (
    <section className="space-y-4">
      <div className="rounded-3xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-800">
        A categoria da nota alimenta três lentes: <strong>gasto por categoria</strong>,{' '}
        <strong>melhor fornecedor por categoria</strong> e <strong>juntar compras por região</strong>.
        Classifique aqui o <strong>fornecedor</strong> — a escolha vale pras notas novas dele
        automaticamente e, ao salvar, também <strong>retroage nas notas antigas sem categoria</strong>
        {' '}(nunca sobrescreve o que já tem categoria).
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <div className="card p-4">
          <p className="text-xs uppercase tracking-wide text-[var(--texto-2)]">Gasto classificado</p>
          <p className={`mt-1 text-2xl font-bold tabular-nums ${r.pct_categorizado >= 80 ? 'text-emerald-700' : 'text-amber-700'}`}>
            {r.pct_categorizado}%
          </p>
        </div>
        <div className="card p-4">
          <p className="text-xs uppercase tracking-wide text-[var(--texto-2)]">Notas sem categoria</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{r.sem_categoria}<span className="text-sm font-normal text-[var(--texto-2)]">/{r.notas}</span></p>
        </div>
        <div className="card p-4">
          <p className="text-xs uppercase tracking-wide text-[var(--texto-2)]">R$ sem categoria</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{reais(r.total_sem_categoria)}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm text-[var(--texto-medio)]">
          <input type="checkbox" checked={soPendentes} onChange={(e) => setSoPendentes(e.target.checked)} />
          Só quem tem nota sem categoria
        </label>
        <button
          type="button"
          onClick={aplicar}
          disabled={pendentes.length === 0 || salvar.isPending}
          className="min-h-[44px] rounded-full bg-blue-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
        >
          {salvar.isPending
            ? 'Salvando…'
            : `Salvar ${pendentes.length || ''} e aplicar nas notas antigas`}
        </button>
      </div>

      {lista.length === 0 ? (
        <div className="card p-6 text-center text-sm text-[var(--texto-2)]">
          {soPendentes ? 'Todo o gasto já está classificado. 👏' : 'Nenhum fornecedor com nota.'}
        </div>
      ) : (
        <div className="card divide-y divide-[var(--separador)] overflow-hidden p-0">
          {lista.map((f) => (
            <div key={f.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-[var(--texto)]">{f.apelido || f.nome || f.cnpj}</p>
                <p className="truncate text-xs text-[var(--texto-2)]">
                  {reais(f.total)} · {f.notas} nota(s)
                  {f.notas_sem_categoria > 0 && (
                    <span className="ml-1 text-amber-700">
                      · {f.notas_sem_categoria} sem categoria ({reais(f.total_sem_categoria)})
                    </span>
                  )}
                  {f.categoria_padrao && (
                    <span className="ml-1 text-emerald-700">· padrão: {f.categoria_padrao}</span>
                  )}
                </p>
              </div>
              <div className="w-44 shrink-0">
                <SelectBonito
                  rotulo={`Categoria de ${f.nome ?? f.cnpj}`}
                  valor={escolhas[f.id] ?? f.categoria_padrao ?? ''}
                  aoMudar={(v) => setEscolhas((s) => ({ ...s, [f.id]: v }))}
                  opcoes={opcoes}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
