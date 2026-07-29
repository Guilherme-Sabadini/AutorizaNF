// Central de Avisos (Etapa 3) — o sininho leva aqui. Lista os avisos abertos
// (com opção de ver os arquivados), cada um com "Comparar" (lado a lado
// destacando o que difere) e ações "Resolver" / "Ignorar" (arquivam, não
// apagam). Abrir a tela zera o badge (marca os abertos como lidos).
import {
  Alarm,
  Bell,
  Buildings,
  CheckCircle,
  ClipboardText,
  Eye,
  FileText,
  Package,
  Prohibit,
  Question,
  Scales,
  Timer,
} from '@phosphor-icons/react'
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

const TIPO_INFO: Record<TipoAviso, { label: string; Icone: typeof FileText }> = {
  duplicata: { label: 'Possível duplicata', Icone: FileText },
  filial: { label: 'Possível filial', Icone: Buildings },
  nome_parecido: { label: 'Nomes parecidos', Icone: Eye },
  divergencia: { label: 'Divergência de dados', Icone: Question },
  fornecedor_bloqueado: { label: 'Fornecedor bloqueado', Icone: Prohibit },
  sla_parada: { label: 'Nota parada', Icone: Alarm },
  conta_recorrente: { label: 'Conta recorrente vencendo', Icone: Bell },
  lote_concluido: { label: 'Lote conferido', Icone: ClipboardText },
  estoque_acao: { label: 'Ação do estoque', Icone: Package },
  troca_precipitada: { label: 'Troca antes da hora', Icone: Timer },
  preco_acima_padrao: { label: 'Preço acima do padrão', Icone: Eye },
  preco_acordado_furado: { label: 'Acima do combinado', Icone: Eye },
  fornecedor_novo: { label: 'Fornecedor novo', Icone: Buildings },
  robo_mudo: { label: 'Robô parado', Icone: Alarm },
  ingestao_atrasada: { label: 'Filial sem baixar', Icone: Alarm },
  resumo_descartes: { label: 'Resumo do filtro de posto', Icone: FileText },
  recorrente_sem_nota: { label: 'Recorrente sem nota no mês', Icone: Buildings },
  itens_nao_gravados: { label: 'Itens fora do custo', Icone: FileText },
  aplicacao_divergente: { label: 'Peça fora da aplicação', Icone: Timer },
  nota_devolvida: { label: 'Aprovador devolveu a nota', Icone: Timer },
  envio_agendado: { label: 'Enviadas automaticamente', Icone: Timer },
  boleto_casado: { label: 'Boleto casado por email', Icone: Timer },
  boleto_pendente: { label: 'Boleto por email pendente', Icone: Timer },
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
    <div className="mt-4 overflow-hidden rounded-2xl border border-[var(--separador)]">
      <div className="grid grid-cols-[minmax(0,120px)_1fr_1fr] bg-[var(--fundo-sutil)] text-xs font-semibold uppercase tracking-wide text-[var(--texto-2)]">
        <div className="px-3 py-2">Campo</div>
        <div className="px-3 py-2">{rotuloA}</div>
        <div className="px-3 py-2">{rotuloB}</div>
      </div>
      {campos.map((c, i) => {
        const difere = (c.a ?? '') !== (c.b ?? '') && c.a !== null && c.b !== null
        return (
          <div
            key={i}
            className={`grid grid-cols-[minmax(0,120px)_1fr_1fr] border-t border-[var(--separador)] text-sm ${
              difere ? 'bg-amber-50' : ''
            }`}
          >
            <div className="px-3 py-2 text-[var(--texto-2)]">{c.campo}</div>
            <div className={`px-3 py-2 ${difere ? 'font-semibold text-amber-800' : 'text-[var(--texto)]'}`}>
              {c.a ?? '—'}
            </div>
            <div className={`px-3 py-2 ${difere ? 'font-semibold text-amber-800' : 'text-[var(--texto)]'}`}>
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
      className={`card p-5 ${
        aviso.nivel === 'critico' && !arquivado
          ? 'border-l-4 border-l-red-500'
          : aviso.severidade === 'atencao' && !arquivado
            ? 'border-l-4 border-l-amber-400'
            : ''
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-lg" aria-hidden>
              <info.Icone />
            </span>
            <span className="rounded-full bg-[var(--fundo-sutil-2)] px-2.5 py-0.5 text-xs font-medium text-[var(--texto-medio)]">
              {info.label}
            </span>
            {!aviso.lido && !arquivado && (
              <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-medium text-blue-700">
                novo
              </span>
            )}
            {arquivado && (
              <span className="rounded-full bg-[var(--fundo-sutil-2)] px-2 py-0.5 text-[11px] font-medium text-[var(--texto-2)]">
                {aviso.status === 'resolvido' ? 'resolvido' : 'ignorado'}
              </span>
            )}
          </div>
          <h3 className="mt-2 text-sm font-semibold text-[var(--texto)]">{aviso.titulo}</h3>
          {aviso.descricao && <p className="mt-1 text-sm text-[var(--texto-medio)]">{aviso.descricao}</p>}
          <p className="mt-1 text-xs text-[var(--texto-2)]">{dataHoraBr(aviso.criado_em)}</p>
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
            className="rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-2 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)]"
          >
            {comparando ? (
              'Ocultar comparação'
            ) : (
              <>
                <Scales className="inline align-[-0.15em]" /> Comparar
              </>
            )}
          </button>
        )}
        {payload?.lote_id && (
          <Link
            to={`/lotes/${payload.lote_id}`}
            className="rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-2 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-50"
          >
            <ClipboardText className="inline align-[-0.15em]" /> Ver detalhamento do lote
          </Link>
        )}
        {notaLink && (
          <Link
            to={`/notas/${notaLink}`}
            className="rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-2 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-50"
          >
            Abrir nota
          </Link>
        )}
        {payload?.fornecedor_existente_id && (
          <Link
            to="/fornecedores"
            className="rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-2 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-50"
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
              className="rounded-full px-4 py-2 text-sm font-medium text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-2)] disabled:opacity-50"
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
  // Item 6 (podar o sino): duas abas — "Precisa de você" (crítico + atenção) e
  // "Atividade" (log: o estoque autorizou, lote conferido, resumos). O log não
  // é pendência: não entra no badge do sino nem no bloco da Mesa.
  const [aba, setAba] = useState<'caixa' | 'log'>('caixa')
  const { data, isLoading, isError, error } = useAvisos(arquivados, pagina, POR_PAGINA, aba)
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
      queryKey: [...chaves.avisos(arquivados, pagina + 1, POR_PAGINA), aba],
      queryFn: () => listarAvisos(arquivados, { pagina: pagina + 1, por_pagina: POR_PAGINA }, aba),
    })
  }, [qc, arquivados, pagina, POR_PAGINA, paginacao, aba])

  const avisos = data?.avisos ?? []

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">Avisos</h1>
          <p className="mt-1 text-sm text-[var(--texto-2)]">
            {aba === 'caixa'
              ? 'O que pede uma decisão sua — o resto virou histórico na aba Atividade.'
              : 'Histórico do que aconteceu sozinho. Não precisa de ação; está aqui pra consulta.'}
          </p>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--texto-medio)]">
          <input
            type="checkbox"
            checked={arquivados}
            onChange={(e) => setArquivados(e.target.checked)}
            className="h-4 w-4 accent-blue-600"
          />
          Mostrar arquivados
        </label>
      </div>

      {/* Item 6 — as duas abas. "Atividade" é só-leitura por natureza: nada ali
          tem ação a tomar (é o que fazia o sino gritar 71% à toa). */}
      <div className="flex gap-2">
        {([
          { chave: 'caixa' as const, rotulo: 'Precisa de você', extra: data?.nao_lidos ?? 0 },
          { chave: 'log' as const, rotulo: 'Atividade', extra: data?.total_log ?? 0 },
        ]).map((t) => (
          <button
            key={t.chave}
            type="button"
            onClick={() => {
              setAba(t.chave)
              setPagina(1)
            }}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition-colors ${
              aba === t.chave
                ? 'bg-blue-600 text-white'
                : 'border border-[var(--separador)] bg-[var(--fundo-elevado)] text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil)]'
            }`}
          >
            {t.rotulo}
            {t.extra > 0 && (
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                  aba === t.chave ? 'bg-white/25 text-white' : 'bg-[var(--fundo-sutil-2)] text-[var(--texto-2)]'
                }`}
              >
                {t.extra}
              </span>
            )}
          </button>
        ))}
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
          <p className="text-4xl text-green-600">
            <CheckCircle className="mx-auto" weight="light" />
          </p>
          <p className="mt-3 text-sm text-[var(--texto-2)]">
            {arquivados
              ? 'Nenhum aviso arquivado.'
              : aba === 'log'
                ? 'Nada registrado por aqui ainda.'
                : 'Nenhum aviso esperando decisão — tudo em ordem.'}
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
