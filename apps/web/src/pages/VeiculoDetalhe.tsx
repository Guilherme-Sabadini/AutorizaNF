// Ficha de UM veículo (/veiculos/:id): identidade + quanto gastou no período
// (com ▲/▼ vs o período anterior) + as notas atribuídas a ele + os itens que
// mais pesaram. O gasto é o mesmo da lente "Por veículo" da tela Custo (valor
// líquido rateado pela placa quando a nota tem mais de uma).
import {
  PencilSimple,
} from '@phosphor-icons/react'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import type { PeriodoVeiculo } from '../lib/api'
import { useFichaVeiculo } from '../hooks/queries'
import { useTitulo } from '../lib/titulo'
import { dataBr, dinheiro } from '../lib/formato'
import ModalVeiculo from '../components/ModalVeiculo'

const PERIODOS: { valor: PeriodoVeiculo; label: string }[] = [
  { valor: 90, label: '90 dias' },
  { valor: 365, label: '1 ano' },
  { valor: 'tudo', label: 'Tudo' },
]

function labelPeriodo(dias: PeriodoVeiculo): string {
  if (dias === 'tudo') return 'em todo o histórico'
  if (dias === 365) return 'nos últimos 12 meses'
  return `nos últimos ${dias} dias`
}

export default function VeiculoDetalhe() {
  const { id = '' } = useParams<{ id: string }>()
  const [dias, setDias] = useState<PeriodoVeiculo>(365)
  const [editando, setEditando] = useState(false)
  const { data, isLoading, isError } = useFichaVeiculo(id, dias)
  useTitulo(`${data?.veiculo?.placa ?? 'Veículo'} · AutorizaNF`)

  const v = data?.veiculo
  const identidade = v
    ? [v.marca_modelo, v.tipo, v.ano_modelo, v.cidade].filter(Boolean).join(' · ')
    : ''
  const maiorItem = data?.top_itens?.[0]?.total ?? 0

  return (
    <div className="animate-fade-in space-y-6">
      <Link to="/veiculos" className="text-sm font-medium text-blue-700 hover:underline">
        ‹ Veículos
      </Link>

      {isError ? (
        <div className="card p-6 text-center text-sm text-[var(--texto-2)]">
          Não encontrei esse veículo. Ele pode ter sido excluído.
        </div>
      ) : isLoading && !data ? (
        <div className="space-y-4">
          <div className="skeleton h-24 rounded-3xl" />
          <div className="skeleton h-28 rounded-3xl" />
          <div className="skeleton h-40 rounded-3xl" />
        </div>
      ) : data && v ? (
        <>
          {/* Cabeçalho: identidade */}
          <div className="card p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h1 className="font-mono text-2xl font-bold tracking-wide text-[var(--texto)]">
                  {v.placa}
                  {v.ativo !== 1 && (
                    <span className="ml-2 rounded-full bg-[var(--fundo-sutil-2)] px-2 py-0.5 align-middle font-sans text-xs font-medium text-[var(--texto-2)]">
                      inativo
                    </span>
                  )}
                </h1>
                {identidade && <p className="mt-1 text-sm text-[var(--texto-2)]">{identidade}</p>}
              </div>
              <button type="button" onClick={() => setEditando(true)} className="btn-secondary">
                <PencilSimple className="inline align-[-0.15em]" /> Editar
              </button>
            </div>

            {/* Dados do cadastro */}
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-[var(--separador)] pt-4 text-sm sm:grid-cols-3">
              {([
                ['Renavam', v.renavam],
                ['Chassi', v.chassi],
                ['Ano fabricação', v.ano_fabricacao ? String(v.ano_fabricacao) : null],
                ['Tipo carreta', v.tipo_carreta],
                ['Cidade', v.cidade],
              ] as [string, string | null][])
                .filter(([, valor]) => valor)
                .map(([rot, valor]) => (
                  <div key={rot} className="min-w-0">
                    <dt className="text-xs uppercase tracking-wide text-[var(--texto-3)]">{rot}</dt>
                    <dd className="truncate font-medium text-[var(--texto)]">{valor}</dd>
                  </div>
                ))}
            </dl>
          </div>

          {/* Seletor de período */}
          <div className="inline-flex rounded-full bg-[var(--fundo-sutil-2)] p-1">
            {PERIODOS.map((p) => (
              <button
                key={String(p.valor)}
                type="button"
                onClick={() => setDias(p.valor)}
                className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                  dias === p.valor
                    ? 'bg-[var(--fundo-elevado)] text-[var(--texto)] shadow-sm'
                    : 'text-[var(--texto-2)] hover:text-[var(--texto-medio)]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Gasto no período */}
          <div className="card p-6">
            <p className="text-xs uppercase tracking-wide text-[var(--texto-2)]">
              Gasto {labelPeriodo(dias)}
            </p>
            <p className="mt-1 text-3xl font-bold tracking-tight text-[var(--texto)]">
              {dinheiro(data.total)}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 text-sm">
              {data.variacao_pct != null ? (
                <span
                  className={`font-semibold ${
                    data.variacao_pct > 0 ? 'text-red-600' : 'text-green-600'
                  }`}
                >
                  {data.variacao_pct > 0 ? '▲' : '▼'} {Math.abs(data.variacao_pct)}% vs período
                  anterior
                </span>
              ) : (
                <span className="text-[var(--texto-3)]">sem período anterior pra comparar</span>
              )}
              <span className="text-[var(--texto-3)]">
                · {data.notas_no_periodo} nota{data.notas_no_periodo === 1 ? '' : 's'}
                {data.total_anterior > 0 && ` · antes: ${dinheiro(data.total_anterior)}`}
              </span>
            </div>
          </div>

          {/* O que pesou */}
          {data.top_itens.length > 0 && (
            <div className="card p-6">
              <h2 className="text-sm font-semibold text-[var(--texto)]">O que mais pesou</h2>
              <div className="mt-3 space-y-2.5">
                {data.top_itens.map((it, i) => (
                  <div key={i}>
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <span className="min-w-0 truncate text-[var(--texto-medio)]">{it.descricao}</span>
                      <span className="shrink-0 font-medium text-[var(--texto)]">{dinheiro(it.total)}</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--fundo-sutil-2)]">
                      <div
                        className="h-full rounded-full bg-blue-500/70"
                        style={{ width: `${maiorItem > 0 ? Math.max(4, (it.total / maiorItem) * 100) : 0}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Notas do veículo */}
          <div className="card overflow-hidden p-0">
            <h2 className="px-5 pt-5 text-sm font-semibold text-[var(--texto)]">
              Notas {labelPeriodo(dias)}
            </h2>
            {data.notas.length > 0 ? (
              <div className="mt-3 divide-y divide-[var(--separador)]">
                {data.notas.map((n) => (
                  <Link
                    key={n.id}
                    to={`/notas/${n.id}`}
                    className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-blue-50/50"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-[var(--texto)]">
                        {n.emitente_nome || 'Emitente não informado'}
                      </p>
                      <p className="mt-0.5 text-xs text-[var(--texto-2)]">
                        {n.numero ? `NF ${n.numero} · ` : ''}
                        {dataBr(n.data_emissao ?? n.data)}
                        {n.compartilhada && (
                          <span className="ml-1 text-amber-600">
                            · dividida entre {n.n_placas} placas
                          </span>
                        )}
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold text-[var(--texto)]">
                      {dinheiro(n.valor_atribuido)}
                    </span>
                    <span className="shrink-0 text-lg leading-none text-[var(--texto-3)]">›</span>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="px-5 py-6 text-center text-sm text-[var(--texto-2)]">
                Nenhuma nota com essa placa no período. As notas precisam ter a placa preenchida
                pra aparecerem aqui.
              </p>
            )}
          </div>
        </>
      ) : null}

      {editando && v && <ModalVeiculo editando={v} aoFechar={() => setEditando(false)} />}
    </div>
  )
}
