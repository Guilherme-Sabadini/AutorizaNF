// Fila "A pagar" (seção 8 da especificação): notas AUTORIZADAS ainda não
// repassadas ao financeiro, ordenadas por vencimento do boleto (sem
// vencimento no fim), com semáforo de urgência. Marcar como enviada pede
// confirmação (dois cliques) e dá pra desfazer logo em seguida.
// Dados via React Query: voltar pra esta tela é instantâneo (cache).
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { obterNota, type ItemFilaPagar } from '../lib/api'
import { chaves, useDesfazerFinanceiro, useFilaPagar, useMarcarFinanceiro } from '../hooks/queries'
import { dataBr, dinheiro, TIPO_LABEL } from '../lib/formato'
import {
  descricaoVencimento,
  urgencia,
  URGENCIA_COR,
  URGENCIA_LABEL,
} from '../lib/semaforo'

function LinhasSkeleton() {
  return (
    <>
      {[0, 1, 2].map((i) => (
        <tr key={i} className="border-t border-gray-100">
          {Array.from({ length: 7 }).map((_, j) => (
            <td key={j} className="px-4 py-3.5">
              <div className="h-4 w-full max-w-24 animate-pulse rounded bg-gray-100" />
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}

export default function FilaPagar() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  // Fluidez: pré-carrega o detalhe da nota no hover da linha
  function prefetchNota(id: string) {
    void qc.prefetchQuery({
      queryKey: chaves.nota(id),
      queryFn: () => obterNota(id),
      staleTime: 30_000,
    })
  }

  const { data, isLoading, isError, error } = useFilaPagar()
  const notas = data?.notas ?? []
  const totalCentavos = data?.total_centavos ?? null

  const marcar = useMarcarFinanceiro()
  const desfazer = useDesfazerFinanceiro()

  // id da nota aguardando o 2º clique de confirmação
  const [confirmandoId, setConfirmandoId] = useState<string | null>(null)
  const processandoId =
    (marcar.isPending ? marcar.variables : undefined) ??
    (desfazer.isPending ? desfazer.variables : undefined)

  function desfazerEnvio(nota: ItemFilaPagar) {
    desfazer.mutate(nota.id, {
      onSuccess: () => toast.success('Pronto, a nota voltou pra fila.'),
    })
  }

  function marcarEnviada(nota: ItemFilaPagar) {
    marcar.mutate(nota.id, {
      onSuccess: () => {
        setConfirmandoId(null)
        // Toast com desfazer embutido — feedback + escape rápido de clique errado
        toast.success(`${nota.emitente_nome ?? 'Nota'} enviada ao financeiro.`, {
          action: { label: 'Desfazer', onClick: () => desfazerEnvio(nota) },
        })
      },
    })
  }

  return (
    <div className="animate-fade-in space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-gray-900">
            Fila a pagar
          </h1>
          <p className="mt-1 text-sm text-gray-500">
            Notas autorizadas aguardando repasse ao financeiro, por ordem de
            vencimento.
          </p>
        </div>
        <div className="card px-6 py-4 text-right">
          <p className="text-xs uppercase tracking-wide text-gray-500">
            Total na fila
          </p>
          {isLoading ? (
            <div className="mt-1 h-7 w-28 animate-pulse rounded-lg bg-gray-100" />
          ) : (
            <p className="text-2xl font-semibold tracking-tight text-gray-900">
              {dinheiro(totalCentavos)}
            </p>
          )}
        </div>
      </div>

      {isError && (
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {(error as Error).message}
        </div>
      )}

      <div className="overflow-hidden card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-max text-left text-sm">
            <thead>
              <tr className="text-xs font-medium uppercase tracking-wide text-gray-500">
                <th className="px-4 py-3.5">Urgência</th>
                <th className="px-4 py-3.5">Vencimento</th>
                <th className="px-4 py-3.5">Emitente</th>
                <th className="px-4 py-3.5">Número</th>
                <th className="px-4 py-3.5">Gestor</th>
                <th className="px-4 py-3.5">Valor a pagar</th>
                <th className="px-4 py-3.5" />
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <LinhasSkeleton />
              ) : notas.length === 0 ? (
                <tr className="border-t border-gray-100">
                  <td colSpan={7} className="px-4 py-14 text-center">
                    <p className="text-sm text-gray-500">
                      Nenhuma nota aguardando pagamento. As notas chegam aqui
                      quando o gestor autoriza — veja{' '}
                      <Link
                        to="/"
                        className="font-medium text-blue-600 hover:underline"
                      >
                        todas as notas
                      </Link>
                      .
                    </p>
                  </td>
                </tr>
              ) : (
                notas.map((nota) => {
                  const nivel = urgencia(nota.boleto_vencimento)
                  const confirmando = confirmandoId === nota.id
                  const processando = processandoId === nota.id
                  return (
                    <tr
                      key={nota.id}
                      onClick={() => navigate(`/notas/${nota.id}`)}
                      onMouseEnter={() => prefetchNota(nota.id)}
                      className="cursor-pointer border-t border-gray-100 transition-colors hover:bg-gray-50"
                    >
                      <td className="px-4 py-3.5">
                        <span
                          title={descricaoVencimento(nota.boleto_vencimento)}
                          className={`inline-block rounded-full px-2.5 py-1 text-xs font-medium ${URGENCIA_COR[nivel]}`}
                        >
                          {URGENCIA_LABEL[nivel]}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-gray-800">
                        {dataBr(nota.boleto_vencimento)}
                      </td>
                      <td className="max-w-64 truncate px-4 py-3.5 font-medium text-gray-900">
                        {nota.emitente_nome ?? '—'}
                        <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-normal text-gray-500">
                          {TIPO_LABEL[nota.tipo]}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-gray-600">
                        {nota.numero ?? '—'}
                      </td>
                      <td className="px-4 py-3.5 text-gray-600">
                        {nota.gestor_nome ?? '—'}
                      </td>
                      <td className="px-4 py-3.5 font-medium text-gray-900">
                        {dinheiro(nota.boleto_valor ?? nota.valor)}
                        {nota.boleto_valor !== null &&
                          nota.boleto_valor !== nota.valor && (
                            <span
                              className="ml-1 text-xs font-normal text-gray-500"
                              title={`Valor da nota: ${dinheiro(nota.valor)}`}
                            >
                              (boleto)
                            </span>
                          )}
                      </td>
                      <td
                        className="px-4 py-3.5 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {confirmando ? (
                          <span className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => marcarEnviada(nota)}
                              disabled={processando}
                              className="rounded-full bg-purple-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-purple-700 disabled:cursor-not-allowed disabled:bg-gray-300"
                            >
                              {processando ? 'Enviando…' : 'Confirmar envio'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmandoId(null)}
                              disabled={processando}
                              className="rounded-full px-3 py-1.5 text-xs font-medium text-gray-500 transition-colors hover:bg-gray-100"
                            >
                              Cancelar
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmandoId(nota.id)}
                            className="rounded-full border border-gray-200 bg-white px-4 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-100"
                          >
                            Enviar ao financeiro
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
