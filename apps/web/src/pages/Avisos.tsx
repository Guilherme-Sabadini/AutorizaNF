// Central de Avisos (Etapa 3) — o sininho leva aqui. Lista os avisos abertos
// (com opção de ver os arquivados), cada um com "Comparar" (lado a lado
// destacando o que difere) e ações "Resolver" / "Ignorar" (arquivam, não
// apagam). Abrir a tela zera o badge (marca os abertos como lidos).
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { listarAvisos, type Aviso, type ComparacaoCampo, type TipoAviso } from '../lib/api'
import { chaves, useArquivarAviso, useAvisos, useMarcarAvisosLidos } from '../hooks/queries'
import { dataHoraBr } from '../lib/formato'
import { useTelas } from '../stores/telas'
import { useTitulo } from '../lib/titulo'
import Paginador from '../components/Paginador'

import { usePreferencias } from '../stores/preferencias'

const TIPO_INFO: Record<TipoAviso, { label: string; emoji: string }> = {
  duplicata: { label: 'Possível duplicata', emoji: '📄' },
  filial: { label: 'Possível filial', emoji: '🏢' },
  nome_parecido: { label: 'Nomes parecidos', emoji: '👀' },
  divergencia: { label: 'Divergência de dados', emoji: '❓' },
  fornecedor_bloqueado: { label: 'Fornecedor bloqueado', emoji: '🚫' },
  sla_parada: { label: 'Nota parada', emoji: '⏰' },
  conta_recorrente: { label: 'Conta recorrente vencendo', emoji: '🔔' },
  lote_concluido: { label: 'Lote conferido', emoji: '📋' },
  estoque_acao: { label: 'Ação do estoque', emoji: '📦' },
  troca_precipitada: { label: 'Troca antes da hora', emoji: '⏱️' },
}

// Comparação lado a lado, destacando em âmbar as linhas em que A ≠ B
function Comparacao({
  campos,
  rotuloA,
  rotuloB,
}: {
  campos: ComparacaoCampo[]
  rotuloA: string
  rotuloB: string
}) {
  return (
    <div className="mt-4 overflow-hidden rounded-2xl border border-gray-200">
      <div className="grid grid-cols-[minmax(0,120px)_1fr_1fr] bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500">
        <div className="px-3 py-2">Campo</div>
        <div className="px-3 py-2">{rotuloA}</div>
        <div className="px-3 py-2">{rotuloB}</div>
      </div>
      {campos.map((c, i) => {
        const difere = (c.a ?? '') !== (c.b ?? '') && c.a !== null && c.b !== null
        return (
          <div
            key={i}
            className={`grid grid-cols-[minmax(0,120px)_1fr_1fr] border-t border-gray-100 text-sm ${
              difere ? 'bg-amber-50' : ''
            }`}
          >
            <div className="px-3 py-2 text-gray-500">{c.campo}</div>
            <div className={`px-3 py-2 ${difere ? 'font-semibold text-amber-800' : 'text-gray-800'}`}>
              {c.a ?? '—'}
            </div>
            <div className={`px-3 py-2 ${difere ? 'font-semibold text-amber-800' : 'text-gray-800'}`}>
              {c.b ?? '—'}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function CartaoAviso({ aviso }: { aviso: Aviso }) {
  const info = TIPO_INFO[aviso.tipo]
  const [comparando, setComparando] = useState(false)
  const arquivar = useArquivarAviso()

  const payload = aviso.payload
  const comparacao = payload?.comparacao ?? []
  // Link contextual: abre a nota (ou a nota já cadastrada) quando o aviso aponta uma
  const notaLink = payload?.nota_id ?? payload?.nota_existente_id ?? null
  const arquivado = aviso.status !== 'aberto'

  function acao(acaoTipo: 'resolver' | 'ignorar') {
    arquivar.mutate(
      { id: aviso.id, acao: acaoTipo },
      {
        onSuccess: () =>
          toast.success(acaoTipo === 'resolver' ? 'Aviso resolvido.' : 'Aviso ignorado.'),
      },
    )
  }

  return (
    <div
      className={`card p-5 ${aviso.severidade === 'atencao' && !arquivado ? 'border-l-4 border-l-amber-400' : ''}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-lg" aria-hidden>
              {info.emoji}
            </span>
            <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-600">
              {info.label}
            </span>
            {!aviso.lido && !arquivado && (
              <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-medium text-blue-700">
                novo
              </span>
            )}
            {arquivado && (
              <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-500">
                {aviso.status === 'resolvido' ? 'resolvido' : 'ignorado'}
              </span>
            )}
          </div>
          <h3 className="mt-2 text-sm font-semibold text-gray-900">{aviso.titulo}</h3>
          {aviso.descricao && <p className="mt-1 text-sm text-gray-600">{aviso.descricao}</p>}
          <p className="mt-1 text-xs text-gray-500">{dataHoraBr(aviso.criado_em)}</p>
        </div>
      </div>

      {comparando && comparacao.length > 0 && (
        <Comparacao
          campos={comparacao}
          rotuloA={payload?.rotulo_a ?? 'Novo'}
          rotuloB={payload?.rotulo_b ?? 'Existente'}
        />
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {comparacao.length > 0 && (
          <button
            type="button"
            onClick={() => setComparando((v) => !v)}
            className="rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
          >
            {comparando ? 'Ocultar comparação' : '⚖️ Comparar'}
          </button>
        )}
        {payload?.lote_id && (
          <Link
            to={`/lotes/${payload.lote_id}`}
            className="rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-50"
          >
            📋 Ver detalhamento do lote
          </Link>
        )}
        {notaLink && (
          <Link
            to={`/notas/${notaLink}`}
            className="rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-50"
          >
            Abrir nota
          </Link>
        )}
        {payload?.fornecedor_existente_id && (
          <Link
            to="/fornecedores"
            className="rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-50"
          >
            Ver fornecedores
          </Link>
        )}
        {!arquivado && (
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              onClick={() => acao('ignorar')}
              disabled={arquivar.isPending}
              className="rounded-full px-4 py-2 text-sm font-medium text-gray-500 transition-colors hover:bg-gray-100 disabled:opacity-50"
            >
              Ignorar
            </button>
            <button
              type="button"
              onClick={() => acao('resolver')}
              disabled={arquivar.isPending}
              className="rounded-full bg-green-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-green-700 disabled:opacity-50"
            >
              Resolver
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

export default function Avisos() {
  useTitulo('Avisos · AutorizaNF')
  // Toggle + página persistentes entre telas (Etapa 6.1 / Fase 1)
  const arquivados = useTelas((s) => s.avisosArquivados)
  const setArquivados = useTelas((s) => s.setAvisosArquivados)
  const pagina = useTelas((s) => s.avisosPagina)
  const setPagina = useTelas((s) => s.setAvisosPagina)
  const POR_PAGINA = usePreferencias((s) => s.porPagina)
  const setPorPagina = usePreferencias((s) => s.setPorPagina)
  const qc = useQueryClient()
  const { data, isLoading, isError, error } = useAvisos(arquivados, pagina, POR_PAGINA)
  const marcarLidos = useMarcarAvisosLidos()
  const paginacao = data?.paginacao ?? null

  // Ao abrir a central, zera o badge (marca os abertos como lidos). Só uma vez.
  useEffect(() => {
    marcarLidos.mutate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Página guardada ficou fora do range (arquivou muita coisa) → última válida
  useEffect(() => {
    if (paginacao && pagina > paginacao.total_paginas) setPagina(paginacao.total_paginas)
  }, [paginacao, pagina, setPagina])

  // Prefetch da próxima página em background
  useEffect(() => {
    if (!paginacao || pagina >= paginacao.total_paginas) return
    void qc.prefetchQuery({
      queryKey: chaves.avisos(arquivados, pagina + 1, POR_PAGINA),
      queryFn: () => listarAvisos(arquivados, { pagina: pagina + 1, por_pagina: POR_PAGINA }),
    })
  }, [qc, arquivados, pagina, POR_PAGINA, paginacao])

  const avisos = data?.avisos ?? []

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-gray-900">Avisos</h1>
          <p className="mt-1 text-sm text-gray-500">
            Coisas que valem uma conferida — duplicatas, filiais, nomes parecidos e
            divergências de cadastro.
          </p>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-gray-600">
          <input
            type="checkbox"
            checked={arquivados}
            onChange={(e) => setArquivados(e.target.checked)}
            className="h-4 w-4 accent-blue-600"
          />
          Mostrar arquivados
        </label>
      </div>

      {isError && (
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {(error as Error).message}
        </div>
      )}

      {isLoading ? (
        <div className="space-y-3">
          <div className="skeleton h-28 w-full rounded-3xl" />
          <div className="skeleton h-28 w-full rounded-3xl" />
        </div>
      ) : avisos.length === 0 ? (
        <div className="card p-10 text-center">
          <p className="text-4xl">✅</p>
          <p className="mt-3 text-sm text-gray-500">
            {arquivados
              ? 'Nenhum aviso arquivado.'
              : 'Nenhum aviso aberto — tudo em ordem por aqui.'}
          </p>
        </div>
      ) : (
        <>
          <div className="space-y-3">
            {avisos.map((a) => (
              <CartaoAviso key={a.id} aviso={a} />
            ))}
          </div>
          {paginacao && (
            <Paginador
              pagina={paginacao.pagina}
              totalPaginas={paginacao.total_paginas}
              total={paginacao.total}
              onMudar={setPagina}
              rotulo={{ singular: 'aviso', plural: 'avisos' }}
              porPagina={POR_PAGINA}
              onPorPagina={(v) => {
                setPorPagina(v)
                setPagina(1)
              }}
              className="pt-2"
            />
          )}
        </>
      )}
    </div>
  )
}
