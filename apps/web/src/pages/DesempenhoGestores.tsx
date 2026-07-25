// Desempenho dos gestores (Etapa D1): quanto tempo cada gestor leva pra
// responder as notas (média/mediana no período) e quantas estão paradas
// esperando agora — com destaque pra quem passa de 48h. Dados via React Query.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { PeriodoSla, SlaGestor } from '../lib/api'
import { useSla } from '../hooks/queries'
import { useTitulo } from '../lib/titulo'

// Horas -> texto humano: "45 min", "3,5 h", "1d 4h"
function duracao(horas: number | null): string {
  if (horas === null) return '—'
  const min = Math.round(horas * 60)
  if (min < 60) return `${min} min`
  if (horas < 24) {
    const h = Math.round(horas * 10) / 10
    return `${String(h).replace('.', ',')} h`
  }
  const dias = Math.floor(horas / 24)
  const rh = Math.round(horas - dias * 24)
  return rh > 0 ? `${dias}d ${rh}h` : `${dias}d`
}

// Cor do tempo de resposta (mesma linguagem do semáforo a pagar):
// >48h vermelho, >24h âmbar, senão verde.
function corTempo(horas: number | null): string {
  if (horas === null) return 'text-[var(--texto-2)]'
  if (horas > 48) return 'text-red-600'
  if (horas > 24) return 'text-amber-600'
  return 'text-green-600'
}

function rotuloTipo(tipo: string | null): string {
  if (tipo === 'manutencao') return 'manutenção'
  if (tipo === 'avulso') return 'aprovador'
  return '—'
}

const PERIODOS: { valor: PeriodoSla; label: string }[] = [
  { valor: 30, label: '30 dias' },
  { valor: 90, label: '90 dias' },
  { valor: 'tudo', label: 'Tudo' },
]

function Tile({ rotulo, valor, cor }: { rotulo: string; valor: string; cor?: string }) {
  return (
    <div className="card p-5">
      <p className="text-xs uppercase tracking-wide text-[var(--texto-2)]">{rotulo}</p>
      <p className={`mt-1 text-2xl font-semibold tracking-tight ${cor ?? 'text-[var(--texto)]'}`}>
        {valor}
      </p>
    </div>
  )
}

function CardGestor({ g }: { g: SlaGestor }) {
  const lento = g.media_horas !== null && g.media_horas > 48
  const temAtraso = g.pendentes_atrasadas > 0
  const borda = temAtraso
    ? 'border-red-200'
    : lento
      ? 'border-amber-200'
      : 'border-[var(--separador)]/70'

  return (
    <div className={`card border ${borda} p-5`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-[var(--texto)]">
            {g.gestor_nome ?? 'Gestor'}
          </h3>
          <p className="text-xs text-[var(--texto-2)]">{rotuloTipo(g.gestor_tipo)}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {temAtraso && (
            <span className="rounded-full bg-red-100 px-2.5 py-1 text-xs font-medium text-red-700">
              {g.pendentes_atrasadas} parada{g.pendentes_atrasadas > 1 ? 's' : ''} há +48h
            </span>
          )}
          {lento && !temAtraso && (
            <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-700">
              resposta lenta
            </span>
          )}
        </div>
      </div>

      {/* Métricas do período */}
      {g.total_decididas > 0 ? (
        <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div>
            <p className="text-xs text-[var(--texto-2)]">Média</p>
            <p className={`text-xl font-semibold tracking-tight ${corTempo(g.media_horas)}`}>
              {duracao(g.media_horas)}
            </p>
          </div>
          <div>
            <p className="text-xs text-[var(--texto-2)]">Mediana</p>
            <p className="text-xl font-semibold tracking-tight text-[var(--texto)]">
              {duracao(g.mediana_horas)}
            </p>
          </div>
          <div>
            <p className="text-xs text-[var(--texto-2)]">Mais rápida / lenta</p>
            <p className="text-sm font-medium text-[var(--texto-medio)]">
              {duracao(g.min_horas)} · {duracao(g.max_horas)}
            </p>
          </div>
          <div>
            <p className="text-xs text-[var(--texto-2)]">Respondidas</p>
            <p className="text-sm font-medium text-[var(--texto-medio)]">
              {g.total_decididas}
              {g.acima_48h > 0 && (
                <span className="ml-1 text-xs font-normal text-red-500">
                  ({g.acima_48h} &gt; 48h)
                </span>
              )}
            </p>
          </div>
        </div>
      ) : (
        <p className="mt-4 text-sm text-[var(--texto-2)]">
          Sem respostas no período pra calcular a média.
        </p>
      )}

      {/* Aguardando agora */}
      <div className="mt-4 border-t border-[var(--separador)] pt-3 text-sm">
        {g.pendentes > 0 ? (
          <p className="text-[var(--texto-medio)]">
            <span className="font-medium text-[var(--texto)]">{g.pendentes}</span> aguardando
            resposta agora
            {g.espera_max_horas !== null && (
              <span className="text-[var(--texto-2)]">
                {' '}
                · a mais antiga há {duracao(g.espera_max_horas)}
              </span>
            )}
          </p>
        ) : (
          <p className="text-[var(--texto-2)]">Nada na fila deste gestor.</p>
        )}
      </div>
    </div>
  )
}

export default function DesempenhoGestores() {
  useTitulo('Desempenho · AutorizaNF')
  const [periodo, setPeriodo] = useState<PeriodoSla>(30)
  const { data, isLoading, isError, error } = useSla(periodo)

  const gestores = data?.gestores ?? []
  const geral = data?.geral

  return (
    <div className="animate-fade-in space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">
            Desempenho dos gestores
          </h1>
          <p className="mt-1 text-sm text-[var(--texto-2)]">
            Quanto tempo cada gestor leva pra responder, do envio do link até a
            decisão. Quem passa de 48h fica em destaque.
          </p>
        </div>
        {/* Filtro de período */}
        <div className="inline-flex rounded-full bg-[var(--fundo-sutil-2)] p-1">
          {PERIODOS.map((p) => (
            <button
              key={String(p.valor)}
              type="button"
              onClick={() => setPeriodo(p.valor)}
              className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                periodo === p.valor
                  ? 'bg-[var(--fundo-elevado)] text-[var(--texto)] shadow-sm'
                  : 'text-[var(--texto-2)] hover:text-[var(--texto)]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {isError && (
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {(error as Error).message}
        </div>
      )}

      {/* Resumo geral */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {isLoading || !geral ? (
          [0, 1, 2, 3].map((i) => (
            <div key={i} className="card p-5">
              <div className="skeleton h-3 w-20" />
              <div className="skeleton mt-2 h-7 w-16" />
            </div>
          ))
        ) : (
          <>
            <Tile rotulo="Média geral" valor={duracao(geral.media_horas)} cor={corTempo(geral.media_horas)} />
            <Tile rotulo="Mediana geral" valor={duracao(geral.mediana_horas)} />
            <Tile rotulo="Aguardando agora" valor={String(geral.pendentes)} />
            <Tile
              rotulo="Paradas há +48h"
              valor={String(geral.pendentes_atrasadas)}
              cor={geral.pendentes_atrasadas > 0 ? 'text-red-600' : 'text-[var(--texto)]'}
            />
          </>
        )}
      </div>

      {/* Cards por gestor */}
      {isLoading ? (
        <div className="space-y-4">
          {[0, 1].map((i) => (
            <div key={i} className="card p-5">
              <div className="skeleton h-5 w-40" />
              <div className="skeleton mt-4 h-8 w-full" />
            </div>
          ))}
        </div>
      ) : gestores.length === 0 ? (
        <div className="card p-10 text-center">
          <p className="text-sm text-[var(--texto-2)]">
            Ainda não há histórico de respostas neste período. Os números
            aparecem conforme os gestores autorizam ou recusam notas — veja{' '}
            <Link to="/notas" className="font-medium text-blue-600 hover:underline">
              todas as notas
            </Link>
            .
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {gestores.map((g) => (
            <CardGestor key={g.gestor_id} g={g} />
          ))}
        </div>
      )}
    </div>
  )
}
