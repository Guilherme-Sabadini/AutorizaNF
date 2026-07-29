// Contas a pagar recorrentes (Etapa 5): notas marcadas como recorrentes, com o
// PRÓXIMO vencimento projetado e semáforo de urgência. É o "lembrete" visual —
// o envio por email virá numa etapa futura (Bloco 4).
import {
  Bell,
} from '@phosphor-icons/react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { listarRecorrentes, salvarAlertaRecorrente, type ContaRecorrente } from '../lib/api'
import { dataBr, dinheiro } from '../lib/formato'
import { useTitulo } from '../lib/titulo'
import {
  descricaoVencimento,
  urgencia,
  URGENCIA_COR,
  URGENCIA_LABEL,
} from '../lib/semaforo'

// Categoria agora é texto livre da lista editável (Fase 1): exibe capitalizada
function rotuloCategoria(nome: string): string {
  if (nome.toLowerCase() === 'gnre') return 'GNRE'
  return nome.charAt(0).toUpperCase() + nome.slice(1)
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
        <tr key={i} className="border-t border-[var(--separador)]">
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

// Resumo curto do alerta pra célula da tabela
function resumoAlerta(conta: ContaRecorrente): string {
  if (!conta.alerta) return 'Sem lembrete'
  if (conta.alerta.programado) return 'Programado '
  return `${conta.alerta.dias_antes}d antes · ${conta.alerta.repeticoes}×`
}

// Modal de configuração do lembrete de uma conta recorrente
function ModalAlerta({
  conta,
  aoFechar,
  aoSalvar,
}: {
  conta: ContaRecorrente
  aoFechar: () => void
  aoSalvar: (id: string, alerta: NonNullable<ContaRecorrente['alerta']>) => void
}) {
  const [diasAntes, setDiasAntes] = useState(String(conta.alerta?.dias_antes ?? 3))
  const [repeticoes, setRepeticoes] = useState(String(conta.alerta?.repeticoes ?? 1))
  const [vencManual, setVencManual] = useState(conta.alerta?.proximo_vencimento_manual ?? '')
  const [programado, setProgramado] = useState(conta.alerta?.programado ?? false)
  const [salvando, setSalvando] = useState(false)

  async function salvar() {
    const dias = Number(diasAntes)
    const rep = Number(repeticoes)
    if (!Number.isInteger(dias) || dias < 0 || dias > 60)
      return toast.error('Dias antes: informe um número de 0 a 60.')
    if (!Number.isInteger(rep) || rep < 1 || rep > 30)
      return toast.error('Repetições: informe um número de 1 a 30.')
    setSalvando(true)
    try {
      await salvarAlertaRecorrente(conta.id, {
        dias_antes: dias,
        repeticoes: rep,
        proximo_vencimento: vencManual || null,
        programado,
      })
      aoSalvar(conta.id, {
        dias_antes: dias,
        repeticoes: rep,
        proximo_vencimento_manual: vencManual || null,
        programado,
      })
      toast.success('Lembrete salvo.')
      aoFechar()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 p-4 sm:items-center"
      onClick={aoFechar}
    >
      <div
        className="card w-full max-w-md space-y-4 p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div>
          <h2 className="text-lg font-semibold text-[var(--texto)]">Lembrete de vencimento</h2>
          <p className="mt-1 text-sm text-[var(--texto-2)]">
            {conta.emitente_nome ?? 'Conta recorrente'} — o sino avisa 1 vez por dia, a partir de
            "dias antes", pelo número de repetições.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--texto-medio)]">Dias antes</label>
            <input
              type="number"
              min={0}
              max={60}
              value={diasAntes}
              onChange={(e) => setDiasAntes(e.target.value)}
              className="campo"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--texto-medio)]">Repetições</label>
            <input
              type="number"
              min={1}
              max={30}
              value={repeticoes}
              onChange={(e) => setRepeticoes(e.target.value)}
              className="campo"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium text-[var(--texto-medio)]">
            Vencimento do próximo mês (opcional)
          </label>
          <input
            type="date"
            value={vencManual}
            onChange={(e) => setVencManual(e.target.value)}
            className="campo"
          />
          <p className="mt-1 text-xs text-[var(--texto-2)]">
            Vazio = o sistema projeta pela periodicidade.
          </p>
        </div>

        <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-[var(--fundo-sutil)] p-4">
          <input
            type="checkbox"
            checked={programado}
            onChange={(e) => setProgramado(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-blue-600"
          />
          <span className="text-sm text-[var(--texto-medio)]">
            <strong>Programado</strong> — já deixei essa conta agendada no banco; o sino{' '}
            <strong>para</strong> de avisar sobre ela.
          </span>
        </label>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={aoFechar}
            disabled={salvando}
            className="rounded-full px-4 py-2 text-sm font-medium text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil-2)]"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={salvar}
            disabled={salvando}
            className="btn-primary px-6 disabled:opacity-50"
          >
            {salvando ? 'Salvando…' : 'Salvar lembrete'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default function ContasRecorrentes() {
  useTitulo('Contas a pagar · AutorizaNF')
  const navigate = useNavigate()

  // Item 8 (28/07): via React Query — revisita instantânea, sem refetch frio.
  const qc = useQueryClient()
  const contasQ = useQuery({
    queryKey: ['recorrentes'] as const,
    queryFn: listarRecorrentes,
    staleTime: 30_000,
  })
  const contas = contasQ.data ?? []
  const carregando = contasQ.isPending
  const erro = contasQ.isError ? (contasQ.error as Error).message : null
  const [editando, setEditando] = useState<ContaRecorrente | null>(null)

  // Contadores por urgência (vencido + crítico = "precisa de atenção")
  const urgentes = contas.filter((c) => {
    const u = urgencia(c.proximo_vencimento)
    return u === 'vencido' || u === 'critico'
  }).length

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">
            Contas a pagar
          </h1>
          <p className="mt-1 text-sm text-[var(--texto-2)]">
            Contas recorrentes (energia, aluguel, seguro, GNRE…) com o próximo
            vencimento. Marque uma nota como recorrente ao cadastrá-la.
          </p>
        </div>
        {!carregando && contas.length > 0 && (
          <div className="card px-6 py-4 text-right">
            <p className="text-xs uppercase tracking-wide text-[var(--texto-2)]">
              Vencendo já
            </p>
            <p
              className={`text-2xl font-semibold tracking-tight ${
                urgentes > 0 ? 'text-red-600' : 'text-[var(--texto)]'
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
              <tr className="text-xs font-medium uppercase tracking-wide text-[var(--texto-2)]">
                <th className="px-4 py-3.5">Vencimento</th>
                <th className="px-4 py-3.5">Situação</th>
                <th className="px-4 py-3.5">Fornecedor</th>
                <th className="px-4 py-3.5">Categoria</th>
                <th className="px-4 py-3.5">Periodicidade</th>
                <th className="px-4 py-3.5">Valor</th>
                <th className="px-4 py-3.5">Lembrete</th>
              </tr>
            </thead>
            <tbody>
              {carregando ? (
                <LinhasSkeleton />
              ) : contas.length === 0 ? (
                <tr className="border-t border-[var(--separador)]">
                  <td colSpan={7} className="px-4 py-14 text-center">
                    <p className="text-sm text-[var(--texto-2)]">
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
                      className="cursor-pointer border-t border-[var(--separador)] transition-colors hover:bg-[var(--fundo-sutil)]"
                    >
                      <td className="px-4 py-3.5 font-medium text-[var(--texto)]">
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
                      <td className="max-w-64 truncate px-4 py-3.5 text-[var(--texto)]">
                        {conta.emitente_nome ?? '—'}
                      </td>
                      <td className="px-4 py-3.5 text-[var(--texto-medio)]">
                        {conta.categoria ? rotuloCategoria(conta.categoria) : '—'}
                      </td>
                      <td className="px-4 py-3.5 text-[var(--texto-medio)]">
                        {conta.recorrencia
                          ? RECORRENCIA_LABEL[conta.recorrencia] ?? conta.recorrencia
                          : '—'}
                      </td>
                      <td className="px-4 py-3.5 font-medium text-[var(--texto)]">
                        {dinheiro(conta.boleto_valor ?? conta.valor)}
                      </td>
                      <td className="px-4 py-3.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setEditando(conta)
                          }}
                          className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                            conta.alerta && !conta.alerta.programado
                              ? 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
                              : 'border-[var(--separador)] bg-[var(--fundo-elevado)] text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil-2)]'
                          }`}
                        >
                          <Bell className="inline align-[-0.15em]" /> {resumoAlerta(conta)}
                        </button>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editando && (
        <ModalAlerta
          conta={editando}
          aoFechar={() => setEditando(null)}
          aoSalvar={(id, alerta) =>
            qc.setQueryData(['recorrentes'], (atual: ContaRecorrente[] | undefined) =>
              atual?.map((c) => (c.id === id ? { ...c, alerta } : c)),
            )
          }
        />
      )}
    </div>
  )
}
