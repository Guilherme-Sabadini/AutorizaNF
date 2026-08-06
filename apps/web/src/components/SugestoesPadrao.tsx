// C2 do plano Mesa — o sistema APONTA o aprovador padrão pelo HISTÓRICO:
// fornecedores sem padrão cujas notas foram todas roteadas pro mesmo gestor.
// O admin revisa a lista (tudo marcado por padrão, desmarca o que discorda) e
// confirma em massa. Cada padrão confirmado = triagem que deixa de repetir.
// O card some sozinho quando não há sugestão.
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Lightbulb } from '@phosphor-icons/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  aplicarPadroesFornecedores,
  listarSugestoesPadrao,
} from '../lib/api'
import { cnpj as formatarCnpj } from '../lib/formato'
import { chaves } from '../hooks/queries'

export default function SugestoesPadrao({ somenteLeitura }: { somenteLeitura: boolean }) {
  const qc = useQueryClient()
  const { data } = useQuery({
    queryKey: ['fornecedores-sugestoes-padrao'] as const,
    queryFn: listarSugestoesPadrao,
    staleTime: 5 * 60 * 1000,
  })
  const [aberto, setAberto] = useState(false)
  const [marcados, setMarcados] = useState<Set<string>>(new Set())
  const [aplicando, setAplicando] = useState(false)

  // Ao carregar/mudar as sugestões, tudo começa marcado (o admin DESmarca).
  // A dep é `data` (referência estável do React Query) — um default `= []`
  // aqui criaria um array NOVO a cada render enquanto a query carrega, e o
  // setMarcados em cima disso virava loop ("Maximum update depth exceeded").
  useEffect(() => {
    setMarcados(new Set((data ?? []).map((s) => s.fornecedor_id)))
  }, [data])
  const sugestoes = data ?? []

  if (somenteLeitura || sugestoes.length === 0) return null

  function alternar(id: string) {
    setMarcados((m) => {
      const novo = new Set(m)
      if (novo.has(id)) novo.delete(id)
      else novo.add(id)
      return novo
    })
  }

  async function confirmar() {
    const itens = sugestoes
      .filter((s) => marcados.has(s.fornecedor_id))
      .map((s) => ({ fornecedor_id: s.fornecedor_id, gestor_id: s.gestor_id }))
    if (itens.length === 0 || aplicando) return
    setAplicando(true)
    try {
      const n = await aplicarPadroesFornecedores(itens)
      toast.success(`${n} fornecedor(es) ganharam aprovador padrão — a triagem deles não repete mais.`)
      qc.invalidateQueries({ queryKey: ['fornecedores-sugestoes-padrao'] })
      qc.invalidateQueries({ queryKey: chaves.fornecedoresTodos })
      setAberto(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível aplicar.')
    } finally {
      setAplicando(false)
    }
  }

  return (
    <div className="card border-l-4 border-l-blue-400 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Lightbulb size={20} weight="fill" className="text-blue-600" aria-hidden />
          <p className="text-sm font-semibold text-[var(--texto)]">
            O histórico sugere aprovador padrão pra {sugestoes.length} fornecedor
            {sugestoes.length > 1 ? 'es' : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setAberto((a) => !a)}
          className="rounded-full border border-blue-200 bg-blue-50 px-4 py-1.5 text-sm font-semibold text-blue-700 transition-colors hover:bg-blue-100"
        >
          {aberto ? 'Fechar' : 'Revisar e confirmar'}
        </button>
      </div>
      <p className="mt-1 text-xs text-[var(--texto-2)]">
        Todas as notas desses fornecedores foram pro MESMO aprovador — confirmar o padrão faz
        as próximas já chegarem endereçadas, sem você decidir de novo. Nada muda sem sua
        confirmação.
      </p>

      {aberto && (
        <>
          <div className="mt-3 max-h-80 divide-y divide-[var(--separador)] overflow-y-auto rounded-2xl border border-[var(--separador)]">
            {sugestoes.map((s) => (
              <label
                key={s.fornecedor_id}
                className="flex cursor-pointer items-center gap-3 px-4 py-2.5 transition-colors hover:bg-[var(--fundo-sutil)]"
              >
                <input
                  type="checkbox"
                  checked={marcados.has(s.fornecedor_id)}
                  onChange={() => alternar(s.fornecedor_id)}
                  className="h-4 w-4 accent-blue-600"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-[var(--texto)]">
                    {s.apelido || s.nome}
                  </span>
                  <span className="block text-xs text-[var(--texto-2)]">
                    {formatarCnpj(s.cnpj)} · {s.notas} nota{s.notas > 1 ? 's' : ''} — todas com{' '}
                    <strong className="text-[var(--texto-medio)]">{s.gestor_nome ?? '?'}</strong>
                  </span>
                </span>
              </label>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={confirmar}
              disabled={aplicando || marcados.size === 0}
              className="btn-primary px-5 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {aplicando
                ? 'Aplicando…'
                : `Confirmar ${marcados.size} padrão${marcados.size > 1 ? 'es' : ''}`}
            </button>
            <span className="text-xs text-[var(--texto-2)]">
              Só grava em quem AINDA está sem padrão — nunca sobrescreve escolha sua.
            </span>
          </div>
        </>
      )}
    </div>
  )
}
