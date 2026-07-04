// Fila "A pagar" (seção 8 da especificação): notas AUTORIZADAS ainda não
// repassadas ao financeiro, ordenadas por vencimento do boleto (sem
// vencimento no fim), com semáforo de urgência. Marcar como enviada pede
// confirmação (dois cliques) e dá pra desfazer logo em seguida.
import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  desfazerEnviadaFinanceiro,
  listarFilaPagar,
  marcarEnviadaFinanceiro,
  type ItemFilaPagar,
} from '../lib/api'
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

  const [notas, setNotas] = useState<ItemFilaPagar[]>([])
  const [totalCentavos, setTotalCentavos] = useState<number | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  // id da nota aguardando o 2º clique de confirmação
  const [confirmandoId, setConfirmandoId] = useState<string | null>(null)
  const [processandoId, setProcessandoId] = useState<string | null>(null)
  // última nota marcada — banner com botão de desfazer
  const [ultimaEnviada, setUltimaEnviada] = useState<ItemFilaPagar | null>(null)
  const [erroAcao, setErroAcao] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    try {
      const dados = await listarFilaPagar()
      setNotas(dados.notas)
      setTotalCentavos(dados.total_centavos)
      setErro(null)
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  async function marcarEnviada(nota: ItemFilaPagar) {
    setProcessandoId(nota.id)
    setErroAcao(null)
    try {
      await marcarEnviadaFinanceiro(nota.id)
      setUltimaEnviada(nota)
      await carregar()
    } catch (e) {
      setErroAcao((e as Error).message)
    } finally {
      setProcessandoId(null)
      setConfirmandoId(null)
    }
  }

  async function desfazer() {
    if (!ultimaEnviada) return
    setProcessandoId(ultimaEnviada.id)
    setErroAcao(null)
    try {
      await desfazerEnviadaFinanceiro(ultimaEnviada.id)
      setUltimaEnviada(null)
      await carregar()
    } catch (e) {
      setErroAcao((e as Error).message)
    } finally {
      setProcessandoId(null)
    }
  }

  return (
    <div className="space-y-6">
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
        <div className="rounded-3xl bg-white px-6 py-4 text-right shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
          <p className="text-xs uppercase tracking-wide text-gray-400">
            Total na fila
          </p>
          {carregando ? (
            <div className="mt-1 h-7 w-28 animate-pulse rounded-lg bg-gray-100" />
          ) : (
            <p className="text-2xl font-semibold tracking-tight text-gray-900">
              {dinheiro(totalCentavos)}
            </p>
          )}
        </div>
      </div>

      {ultimaEnviada && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-green-100 bg-green-50 px-5 py-4 text-sm text-green-800">
          <p>
            <strong>{ultimaEnviada.emitente_nome ?? 'Nota'}</strong> marcada
            como enviada ao financeiro.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={desfazer}
              disabled={processandoId !== null}
              className="rounded-full border border-green-200 bg-white px-4 py-1.5 text-xs font-medium text-green-700 transition-colors hover:bg-green-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Desfazer
            </button>
            <button
              type="button"
              onClick={() => setUltimaEnviada(null)}
              className="rounded-full px-3 py-1.5 text-xs font-medium text-green-700 transition-colors hover:bg-green-100"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {(erro || erroAcao) && (
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {erro ?? erroAcao}
        </div>
      )}

      <div className="overflow-hidden rounded-3xl bg-white shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-max text-left text-sm">
            <thead>
              <tr className="text-xs font-medium uppercase tracking-wide text-gray-400">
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
              {carregando ? (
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
                              className="ml-1 text-xs font-normal text-gray-400"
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
                            onClick={() => {
                              setConfirmandoId(nota.id)
                              setUltimaEnviada(null)
                            }}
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
