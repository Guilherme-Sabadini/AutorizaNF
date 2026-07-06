// Contas a pagar recorrentes (Etapa 5): notas marcadas como recorrentes, com o
// PRÓXIMO vencimento projetado e semáforo de urgência. É o "lembrete" visual —
// o envio por email virá numa etapa futura (Bloco 4).
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { listarRecorrentes, type CategoriaConta, type ContaRecorrente } from '../lib/api'
import { dataBr, dinheiro } from '../lib/formato'
import { useTitulo } from '../lib/titulo'
import {
  descricaoVencimento,
  urgencia,
  URGENCIA_COR,
  URGENCIA_LABEL,
} from '../lib/semaforo'

const CATEGORIA_LABEL: Record<CategoriaConta, string> = {
  energia: 'Energia',
  aluguel: 'Aluguel',
  seguro: 'Seguro',
  gnre: 'GNRE',
  outros: 'Outros',
}

const RECORRENCIA_LABEL: Record<string, string> = {
  mensal: 'Mensal',
  bimestral: 'Bimestral',
  trimestral: 'Trimestral',
  semestral: 'Semestral',
  anual: 'Anual',
}

function LinhasSkeleton() {
  return (
    <>
      {[0, 1, 2].map((i) => (
        <tr key={i} className="border-t border-gray-100">
          {Array.from({ length: 6 }).map((_, j) => (
            <td key={j} className="px-4 py-3.5">
              <div className="skeleton h-4 w-full max-w-24" />
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}

export default function ContasRecorrentes() {
  useTitulo('Contas a pagar · AutorizaNF')
  const navigate = useNavigate()

  const [contas, setContas] = useState<ContaRecorrente[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    let ativo = true
    listarRecorrentes()
      .then((lista) => {
        if (ativo) setContas(lista)
      })
      .catch((e: Error) => {
        if (ativo) setErro(e.message)
      })
      .finally(() => {
        if (ativo) setCarregando(false)
      })
    return () => {
      ativo = false
    }
  }, [])

  // Contadores por urgência (vencido + crítico = "precisa de atenção")
  const urgentes = contas.filter((c) => {
    const u = urgencia(c.proximo_vencimento)
    return u === 'vencido' || u === 'critico'
  }).length

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-gray-900">
            Contas a pagar
          </h1>
          <p className="mt-1 text-sm text-gray-500">
            Contas recorrentes (energia, aluguel, seguro, GNRE…) com o próximo
            vencimento. Marque uma nota como recorrente ao cadastrá-la.
          </p>
        </div>
        {!carregando && contas.length > 0 && (
          <div className="card px-6 py-4 text-right">
            <p className="text-xs uppercase tracking-wide text-gray-400">
              Vencendo já
            </p>
            <p
              className={`text-2xl font-semibold tracking-tight ${
                urgentes > 0 ? 'text-red-600' : 'text-gray-900'
              }`}
            >
              {urgentes}
            </p>
          </div>
        )}
      </div>

      {erro && (
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {erro}
        </div>
      )}

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-max text-left text-sm">
            <thead>
              <tr className="text-xs font-medium uppercase tracking-wide text-gray-400">
                <th className="px-4 py-3.5">Vencimento</th>
                <th className="px-4 py-3.5">Situação</th>
                <th className="px-4 py-3.5">Fornecedor</th>
                <th className="px-4 py-3.5">Categoria</th>
                <th className="px-4 py-3.5">Periodicidade</th>
                <th className="px-4 py-3.5">Valor</th>
              </tr>
            </thead>
            <tbody>
              {carregando ? (
                <LinhasSkeleton />
              ) : contas.length === 0 ? (
                <tr className="border-t border-gray-100">
                  <td colSpan={6} className="px-4 py-14 text-center">
                    <p className="text-sm text-gray-500">
                      Nenhuma conta recorrente ainda. Ao cadastrar uma{' '}
                      <Link to="/nova" className="font-medium text-blue-600 hover:underline">
                        nova nota
                      </Link>{' '}
                      com boleto, marque a opção “conta recorrente” pra ela
                      aparecer aqui.
                    </p>
                  </td>
                </tr>
              ) : (
                contas.map((conta) => {
                  const nivel = urgencia(conta.proximo_vencimento)
                  return (
                    <tr
                      key={conta.id}
                      onClick={() => navigate(`/notas/${conta.id}`)}
                      className="cursor-pointer border-t border-gray-100 transition-colors hover:bg-gray-50"
                    >
                      <td className="px-4 py-3.5 font-medium text-gray-900">
                        {dataBr(conta.proximo_vencimento)}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          title={descricaoVencimento(conta.proximo_vencimento)}
                          className={`inline-block rounded-full px-2.5 py-1 text-xs font-medium ${URGENCIA_COR[nivel]}`}
                        >
                          {URGENCIA_LABEL[nivel]}
                        </span>
                      </td>
                      <td className="max-w-64 truncate px-4 py-3.5 text-gray-800">
                        {conta.emitente_nome ?? '—'}
                      </td>
                      <td className="px-4 py-3.5 text-gray-600">
                        {conta.categoria ? CATEGORIA_LABEL[conta.categoria] : '—'}
                      </td>
                      <td className="px-4 py-3.5 text-gray-600">
                        {conta.recorrencia
                          ? RECORRENCIA_LABEL[conta.recorrencia] ?? conta.recorrencia
                          : '—'}
                      </td>
                      <td className="px-4 py-3.5 font-medium text-gray-900">
                        {dinheiro(conta.boleto_valor ?? conta.valor)}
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
