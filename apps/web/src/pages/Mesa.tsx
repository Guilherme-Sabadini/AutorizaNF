// MESA DE TRABALHO (Trilha B do plano Mesa) — a nova tela inicial. Responde
// "o que precisa de mim AGORA?" em 4 blocos por urgência, com número e R$
// grandes e a ação do lado. Bloco zerado some — Mesa vazia é dia em paz.
// A lista completa continua em /notas (arquivo/busca/histórico).
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  Bell,
  CheckCircle,
  Lightning,
  Wrench,
  Coffee,
  Recycle,
  Tray,
  Wallet,
  XCircle,
} from '@phosphor-icons/react'
import { rotuloFilial, type PlanoLote } from '../lib/api'
import {
  useAplicarLote,
  useArquivarAviso,
  useEsperando,
  useLinterRoteamento,
  useMesa,
  usePlanoLote,
  useSalvarVencimento,
} from '../hooks/queries'
import { dataBr, dinheiro } from '../lib/formato'
import { useTitulo } from '../lib/titulo'
import BlocoEsperando from '../components/BlocoEsperando'
import ModalPlanoLote from '../components/ModalPlanoLote'

function CabecalhoBloco({
  icone,
  titulo,
  resumo,
  cor,
}: {
  icone: React.ReactNode
  titulo: string
  resumo: string
  cor: string
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className={`flex items-center gap-2 text-base font-semibold ${cor}`}>
        {icone}
        {titulo}
      </h2>
      <p className="text-sm font-medium text-[var(--texto-medio)]">{resumo}</p>
    </div>
  )
}

// Item 6 (28/07): campo de vencimento NA fila de pagamento — o boleto chega
// depois (email/zap) e 61% das autorizadas estavam sem data, cegando o
// semáforo. Digitou → salvou → a fila reordena sozinha (invalidate da Mesa).
function VencimentoInline({ notaId }: { notaId: string }) {
  const salvar = useSalvarVencimento()
  return (
    <label className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold text-amber-700">
      <span>sem vencimento</span>
      <input
        type="date"
        aria-label="Informar vencimento do boleto"
        disabled={salvar.isPending}
        onChange={(e) => {
          const v = e.target.value
          if (!v) return
          salvar.mutate(
            { id: notaId, vencimento: v },
            { onSuccess: () => toast.success(`Vencimento salvo: ${dataBr(v)}.`) },
          )
        }}
        className="h-8 rounded-lg border border-[var(--separador-forte)] bg-[var(--fundo-elevado)] px-2 text-xs text-[var(--texto)] disabled:opacity-50"
      />
    </label>
  )
}

function IdadeChip({ dias }: { dias: number }) {
  const cor =
    dias >= 2
      ? 'bg-red-100 text-red-700'
      : dias === 1
        ? 'bg-amber-100 text-amber-800'
        : 'bg-[var(--fundo-sutil-2)] text-[var(--texto-2)]'
  const texto = dias >= 1 ? `${dias} dia${dias > 1 ? 's' : ''}` : 'hoje'
  return (
    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${cor}`}>
      {texto}
    </span>
  )
}

export default function Mesa() {
  useTitulo('Mesa')
  const navigate = useNavigate()
  const { data: mesa, isLoading } = useMesa()
  // Item 2 — "estou esperando": o aging de aprovação (bloco 2 da Mesa)
  const { data: esperando } = useEsperando()
  // Item 13 — linter do roteamento (badge no bloco "pra revisar")
  const linter = useLinterRoteamento()
  // "Assumir" = autorizar você mesmo as notas de um aprovador. Reusa o PLANO
  // consumível do 9.4 (mostra bloqueios/avisos antes; aplica o que mostrou).
  const planoMut = usePlanoLote()
  const aplicarMut = useAplicarLote()
  // Item 9: resolver/ignorar aviso direto da Mesa
  const arquivarAviso = useArquivarAviso()
  const [plano, setPlano] = useState<PlanoLote | null>(null)
  const [assumindoDe, setAssumindoDe] = useState('')

  function assumir(notaIds: string[], nome: string) {
    if (notaIds.length === 0) return
    setAssumindoDe(nome)
    planoMut.mutate(
      { nota_ids: notaIds, acao: 'autorizar_admin' },
      {
        onSuccess: (p) => setPlano(p),
        onError: (e) => toast.error(e instanceof Error ? e.message : 'Não consegui montar o plano.'),
      },
    )
  }

  function aplicarAssumir() {
    if (!plano) return
    aplicarMut.mutate(
      {
        acao: 'autorizar_admin',
        itens: plano.itens.filter((i) => i.ok).map((i) => ({ id: i.id, status: i.status })),
      },
      {
        onSuccess: (r) => {
          setPlano(null)
          toast.success(`${r.aplicadas} nota(s) autorizada(s) por você.`, {
            description:
              r.divergentes.length > 0
                ? `${r.divergentes.length} mudaram de situação antes do clique e foram puladas.`
                : undefined,
          })
        },
        onError: (e) => toast.error(e instanceof Error ? e.message : 'Não consegui aplicar o plano.'),
      },
    )
  }

  if (isLoading && !mesa) {
    return (
      <div className="animate-fade-in space-y-4">
        {[0, 1, 2].map((i) => (
          <div key={i} className="card p-6">
            <div className="h-5 w-64 animate-pulse rounded bg-[var(--fundo-sutil-2)]" />
            <div className="mt-4 h-4 w-full animate-pulse rounded bg-[var(--fundo-sutil-2)]" />
          </div>
        ))}
      </div>
    )
  }
  if (!mesa) return null

  const tudoEmDia =
    mesa.triagem.total === 0 &&
    mesa.aprovadores.length === 0 &&
    mesa.pagar.vencidas === 0 &&
    mesa.revisar.lixeira === 0 &&
    mesa.recusadas.total === 0

  return (
    <div className="animate-fade-in space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">Mesa</h1>
        <p className="mt-1 text-sm text-[var(--texto-2)]">
          O que precisa de ação agora, do mais urgente pro menos. Bloco vazio some.
        </p>
      </div>

      {tudoEmDia && (
        <div className="card p-10 text-center">
          <Coffee size={40} className="mx-auto text-[var(--texto-2)]" aria-hidden />
          <p className="mt-3 text-base font-semibold text-[var(--texto)]">Tudo em dia.</p>
          <p className="mt-1 text-sm text-[var(--texto-2)]">
            Nada esperando você, nada parado nos aprovadores, nada vencido.
          </p>
        </div>
      )}

      {/* Bloco 1 — esperando VOCÊ */}
      {mesa.triagem.total > 0 && (
        <div className="card overflow-hidden border-l-4 border-l-red-500 p-0">
          <div className="p-5 pb-3">
            <CabecalhoBloco
              icone={<Tray size={20} weight="fill" aria-hidden />}
              titulo={`Esperando VOCÊ — ${mesa.triagem.total} nota${mesa.triagem.total > 1 ? 's' : ''}`}
              resumo={dinheiro(mesa.triagem.soma)}
              cor="text-red-700"
            />
            <p className="mt-1 text-xs text-[var(--texto-2)]">
              Chegaram e aguardam sua triagem — as mais antigas primeiro.
            </p>
          </div>
          <div className="divide-y divide-[var(--separador)] border-t border-[var(--separador)]">
            {mesa.triagem.notas.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => navigate(`/notas/${n.id}`)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--fundo-sutil)]"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[var(--texto)]">
                    {n.emitente_nome ?? '(sem emitente)'}
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--texto-2)]">
                    {dinheiro(n.valor)}
                    {n.empresa_cnpj ? ` · ${rotuloFilial(n.empresa_cnpj)}` : ''}
                  </p>
                </div>
                <IdadeChip dias={n.dias_esperando} />
              </button>
            ))}
          </div>
          <div className="border-t border-[var(--separador)] px-4 py-3">
            <div className="flex flex-wrap items-center gap-4">
              {/* Item 8 — modo triagem: uma por vez, com teclado. É o caminho
                  recomendado quando a fila é grande (rajada erra mais). */}
              <Link
                to="/triagem"
                className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700"
              >
                <Lightning size={15} weight="fill" />
                Triar uma por uma
              </Link>
              <Link
                to="/notas?status=recebida"
                className="text-sm font-semibold text-red-700 hover:underline"
              >
                Ver todas na lista ›
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Bloco 2 — esperando OS OUTROS */}
      {/* Bloco 2 — ESTOU ESPERANDO (item 2): aging de aprovação */}
      {esperando && <BlocoEsperando dados={esperando} onAssumir={assumir} />}

      {plano && (
        <ModalPlanoLote
          plano={plano}
          titulo={`Assumir as notas de ${assumindoDe}`}
          descricao="Você autoriza estas notas no seu nome (fica registrado). Confira os avisos antes."
          aplicando={aplicarMut.isPending}
          onAplicar={aplicarAssumir}
          onFechar={() => setPlano(null)}
        />
      )}

      {/* Bloco 3 — pra PAGAR */}
      {mesa.pagar.total > 0 && (
        <div className="card overflow-hidden border-l-4 border-l-emerald-500 p-0">
          <div className="p-5 pb-3">
            <CabecalhoBloco
              icone={<Wallet size={20} weight="fill" aria-hidden />}
              titulo={`Pra pagar — ${mesa.pagar.total} autorizada${mesa.pagar.total > 1 ? 's' : ''}`}
              resumo={dinheiro(mesa.pagar.soma)}
              cor="text-emerald-700"
            />
            <p className="mt-1 text-xs text-[var(--texto-2)]">
              {mesa.pagar.vencidas > 0 && (
                <span className="font-semibold text-red-700">
                  {mesa.pagar.vencidas} vencida{mesa.pagar.vencidas > 1 ? 's' : ''} ·{' '}
                </span>
              )}
              ordenadas pelo vencimento
              {mesa.pagar.sem_vencimento > 0 &&
                ` · ${mesa.pagar.sem_vencimento} sem vencimento informado`}
              .
            </p>
          </div>
          <div className="divide-y divide-[var(--separador)] border-t border-[var(--separador)]">
            {mesa.pagar.notas.map((n) => {
              const hoje = new Date().toISOString().slice(0, 10)
              const vencida = n.boleto_vencimento !== null && n.boleto_vencimento < hoje
              return (
                <div
                  key={n.id}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[var(--fundo-sutil)]"
                >
                  <button
                    type="button"
                    onClick={() => navigate(`/notas/${n.id}`)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="truncate text-sm font-medium text-[var(--texto)]">
                      {n.emitente_nome ?? '(sem emitente)'}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--texto-2)]">
                      {dinheiro(n.boleto_valor ?? n.valor)}
                    </p>
                  </button>
                  {n.boleto_vencimento ? (
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        vencida ? 'bg-red-100 text-red-700' : 'bg-[var(--fundo-sutil-2)] text-[var(--texto-2)]'
                      }`}
                    >
                      vence {dataBr(n.boleto_vencimento)}
                    </span>
                  ) : (
                    /* Item 6 (28/07): o boleto chega depois, por email/zap — a
                       data é preenchida AQUI, na fila, na hora em que chega. */
                    <VencimentoInline notaId={n.id} />
                  )}
                </div>
              )
            })}
          </div>
          <div className="border-t border-[var(--separador)] px-4 py-3">
            <Link
              to="/notas?status=autorizada"
              className="text-sm font-semibold text-emerald-700 hover:underline"
            >
              Ver todas as autorizadas ›
            </Link>
          </div>
        </div>
      )}

      {/* Bloco NOVO (item 10, 28/07) — RECUSADAS: recusa é trabalho (corrigir
          e reenviar, ou arquivar). Ficavam invisíveis — produção tinha 15
          paradas, uma há 15 dias. */}
      {mesa.recusadas.total > 0 && (
        <div className="card overflow-hidden border-l-4 border-l-red-500 p-0">
          <div className="p-5 pb-3">
            <CabecalhoBloco
              icone={<XCircle size={20} weight="fill" aria-hidden />}
              titulo={`Recusadas — ${mesa.recusadas.total} nota${mesa.recusadas.total > 1 ? 's' : ''}`}
              resumo={dinheiro(mesa.recusadas.soma)}
              cor="text-red-700"
            />
            <p className="mt-1 text-xs text-[var(--texto-2)]">
              Corrigir e reenviar, ou mandar pra lixeira — abra a nota pra decidir.
            </p>
          </div>
          <div className="divide-y divide-[var(--separador)] border-t border-[var(--separador)]">
            {mesa.recusadas.notas.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => navigate(`/notas/${n.id}`)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--fundo-sutil)]"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[var(--texto)]">
                    {n.emitente_nome ?? '(sem emitente)'}
                    <span className="ml-2 font-normal text-[var(--texto-2)]">
                      {dinheiro(n.valor)}
                    </span>
                  </p>
                  {n.motivo_recusa && (
                    <p className="mt-0.5 truncate text-xs text-red-700">“{n.motivo_recusa}”</p>
                  )}
                </div>
                <IdadeChip dias={n.dias_paradas} />
              </button>
            ))}
          </div>
          {mesa.recusadas.total > mesa.recusadas.notas.length && (
            <div className="border-t border-[var(--separador)] px-4 py-3">
              <Link
                to="/notas?status=recusada"
                className="text-sm font-semibold text-red-700 hover:underline"
              >
                Ver todas as recusadas ›
              </Link>
            </div>
          )}
        </div>
      )}

      {/* Bloco 4 — pra REVISAR */}
      {(mesa.revisar.lixeira > 0 || mesa.revisar.avisos > 0) && (
        <div className="card p-5">
          <CabecalhoBloco
            icone={<CheckCircle size={20} aria-hidden />}
            titulo="Pra revisar quando der"
            resumo=""
            cor="text-[var(--texto-medio)]"
          />
          <div className="mt-3 flex flex-wrap gap-3">
            {/* Item 13 — linter do roteamento: um linter que ninguém visita é
                o mesmo silêncio. Aqui ele aparece onde você olha todo dia. */}
            {linter.data && linter.data.total > 0 && (
              <Link
                to="/configuracoes"
                title="Configuração de roteamento com incoerência (regra apontando pra aprovador inativo, UF órfã…)"
                className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition-colors ${
                  linter.data.altas > 0
                    ? 'border-red-200 bg-red-50 text-red-800 hover:bg-red-100'
                    : 'border-[var(--separador)] bg-[var(--fundo-elevado)] text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil)]'
                }`}
              >
                <Wrench size={16} />
                Saúde do roteamento
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                    linter.data.altas > 0
                      ? 'bg-red-600 text-white'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {linter.data.total}
                </span>
              </Link>
            )}
            {mesa.revisar.lixeira > 0 && (
              <Link
                to="/lixeira"
                className="inline-flex items-center gap-2 rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-2 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)]"
              >
                <Recycle size={16} />
                Lixeira da importação
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
                  {mesa.revisar.lixeira}
                </span>
              </Link>
            )}
            {mesa.revisar.avisos > 0 && (
              <Link
                to="/avisos"
                className="inline-flex items-center gap-2 rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-2 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)]"
              >
                <Bell size={16} />
                Avisos abertos
                <span className="rounded-full bg-[var(--fundo-sutil-2)] px-2 py-0.5 text-xs font-bold text-[var(--texto-medio)]">
                  {mesa.revisar.avisos}
                </span>
              </Link>
            )}
          </div>

          {/* Item 9 (28/07): aviso acionável é TAREFA — os primeiros aparecem
              aqui com a ação do lado, em vez de só um número que se aprende a
              ignorar. Crítico vem antes; o resto, mais antigo primeiro. */}
          {mesa.revisar.avisos_lista.length > 0 && (
            <div className="mt-4 divide-y divide-[var(--separador)] border-t border-[var(--separador)]">
              {mesa.revisar.avisos_lista.map((a) => (
                <div key={a.id} className="flex items-center justify-between gap-3 py-2.5">
                  <p className="min-w-0 flex-1 truncate text-sm text-[var(--texto-medio)]" title={a.titulo}>
                    {a.severidade === 'critico' && (
                      <span className="mr-1.5 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700">
                        crítico
                      </span>
                    )}
                    {a.titulo}
                  </p>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={arquivarAviso.isPending}
                      onClick={() => arquivarAviso.mutate({ id: a.id, acao: 'resolver' })}
                      className="rounded-full bg-green-100 px-3 py-1 text-xs font-semibold text-green-800 transition-colors hover:bg-green-200 disabled:opacity-50"
                    >
                      Resolvido
                    </button>
                    <button
                      type="button"
                      disabled={arquivarAviso.isPending}
                      onClick={() => arquivarAviso.mutate({ id: a.id, acao: 'ignorar' })}
                      className="rounded-full px-3 py-1 text-xs font-medium text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-2)] disabled:opacity-50"
                    >
                      Ignorar
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
