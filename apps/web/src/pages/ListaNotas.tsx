import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  type NotaResumo,
  type ResultadoEnvioLote,
  type StatusNota,
  type TipoNota,
} from '../lib/api'
import { useEnviarLote, useGestores, useNotas } from '../hooks/queries'
import { useTelas } from '../stores/telas'
import ModalGuia from '../components/ModalGuia'
import ModalConfirmarEnvio from '../components/ModalConfirmarEnvio'
import SelectBonito from '../components/SelectBonito'
import {
  dataBr,
  dataHoraBr,
  dinheiro,
  STATUS_COR,
  STATUS_LABEL,
  TIPO_LABEL,
} from '../lib/formato'

const OPCOES_STATUS: { valor: StatusNota; label: string }[] = (
  Object.keys(STATUS_LABEL) as StatusNota[]
).map((s) => ({ valor: s, label: STATUS_LABEL[s] }))

const OPCOES_TIPO: { valor: TipoNota; label: string }[] = [
  { valor: 'nfe', label: 'NF-e' },
  { valor: 'cte', label: 'CT-e' },
  { valor: 'nfse', label: 'NFS-e' },
]

// Notas que ainda dá pra enviar ao gestor (as já autorizadas/finalizadas não)
const ENVIAVEIS = new Set<StatusNota>(['recebida', 'enviada_gestor', 'recusada'])
// Notas que entram numa guia de pagamento (Etapa 2): tudo MENOS recusada —
// dá pra gerar a guia antes de o gestor autorizar (fica pronta pra quando
// ele autorizar; o controle do pagamento é manual do admin)
const PAGAVEIS = new Set<StatusNota>([
  'recebida',
  'enviada_gestor',
  'autorizada',
  'enviada_financeiro',
])

const NUM_COLUNAS = 10

function CardContador({
  titulo,
  valor,
  carregando,
  cor,
}: {
  titulo: string
  valor: number | null
  carregando: boolean
  cor: string
}) {
  return (
    <div className="rounded-3xl bg-white p-5 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
      <p className="text-sm text-gray-500">{titulo}</p>
      {carregando ? (
        <div className="mt-2 h-8 w-14 animate-pulse rounded-lg bg-gray-100" />
      ) : (
        <p className={`mt-1 text-3xl font-semibold tracking-tight ${cor}`}>
          {valor ?? '—'}
        </p>
      )}
    </div>
  )
}

function LinhasSkeleton() {
  return (
    <>
      {[0, 1, 2, 3, 4].map((i) => (
        <tr key={i} className="border-t border-gray-100">
          {Array.from({ length: NUM_COLUNAS }).map((_, j) => (
            <td key={j} className="px-4 py-3.5">
              <div className="h-4 w-full max-w-24 animate-pulse rounded bg-gray-100" />
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}

// Modal com o resultado do envio em lote — um botão de WhatsApp por gestor
function ModalResultado({
  resultado,
  onFechar,
}: {
  resultado: ResultadoEnvioLote
  onFechar: () => void
}) {
  const total = resultado.enviados.reduce((s, e) => s + e.quantidade, 0)
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
      <div className="w-full max-w-md animate-sheet-in rounded-3xl bg-white p-6 shadow-2xl">
        <h2 className="text-lg font-semibold tracking-tight text-gray-900">
          {total} nota{total !== 1 ? 's' : ''} na fila
        </h2>
        <p className="mt-1 text-sm text-gray-500">
          Agora abra o WhatsApp de cada gestor pra mandar o link. Ele digita o PIN e vê
          todas na fila pra autorizar.
        </p>

        <div className="mt-5 space-y-3">
          {resultado.enviados.map((e) => (
            <div
              key={e.gestor_id}
              className="flex items-center justify-between gap-3 rounded-2xl bg-gray-50 p-4"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-gray-900">{e.gestor_nome}</p>
                <p className="text-xs text-gray-500">
                  {e.quantidade} nota{e.quantidade !== 1 ? 's' : ''}
                </p>
              </div>
              <a
                href={e.wa_url}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 rounded-full bg-green-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-green-700"
              >
                📲 WhatsApp
              </a>
            </div>
          ))}
        </div>

        {resultado.ignorados.length > 0 && (
          <p className="mt-4 rounded-2xl bg-amber-50 p-3 text-xs text-amber-800">
            {resultado.ignorados.length} nota(s) foram ignoradas (sem gestor definido ou já
            autorizadas).
          </p>
        )}

        <button type="button" onClick={onFechar} className="btn-primary mt-5 w-full">
          Fechar
        </button>
      </div>
    </div>
  )
}

export default function ListaNotas() {
  const navigate = useNavigate()

  // Estado PERSISTENTE da tela (Etapa 6.1): filtros, busca e seleção vivem no
  // store (sessionStorage) — sair pra outra tela e voltar restaura tudo.
  const status = useTelas((s) => s.notasStatus)
  const tipo = useTelas((s) => s.notasTipo)
  const gestorId = useTelas((s) => s.notasGestorId)
  const busca = useTelas((s) => s.notasBusca)
  const setFiltro = useTelas((s) => s.setNotasFiltro)
  const limparFiltros = useTelas((s) => s.limparFiltrosNotas)
  const selecionadasArray = useTelas((s) => s.notasSelecionadas)
  const setSelecionadasArray = useTelas((s) => s.setNotasSelecionadas)
  const selecionadas = useMemo(() => new Set(selecionadasArray), [selecionadasArray])
  const setSelecionadas = (nova: Set<string>) => setSelecionadasArray([...nova])

  const [buscaDebounced, setBuscaDebounced] = useState(busca.trim())
  const [resultado, setResultado] = useState<ResultadoEnvioLote | null>(null)
  const [notasGuia, setNotasGuia] = useState<NotaResumo[] | null>(null)
  // Confirmação do envio em lote (Etapa 6.3)
  const [confirmandoEnvio, setConfirmandoEnvio] = useState(false)
  // Override de aprovador no envio em lote (Etapa 4.3) — '' = destinatário de cada nota
  const [overrideGestor, setOverrideGestor] = useState('')
  // Etapa 5: marcar o lote pra pedir códigos de estoque na aprovação
  const [pedirEstoque, setPedirEstoque] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setBuscaDebounced(busca.trim()), 400)
    return () => clearTimeout(timer)
  }, [busca])

  const filtros = useMemo(
    () => ({
      status: status || undefined,
      tipo: tipo || undefined,
      gestor_id: gestorId || undefined,
      busca: buscaDebounced || undefined,
    }),
    [status, tipo, gestorId, buscaDebounced],
  )

  // A cada mudança REAL de filtro, zera a seleção (as linhas mudam). Compara
  // os VALORES (não a identidade do objeto): montar a tela de novo com os
  // filtros restaurados do store não pode matar a seleção restaurada junto.
  const filtrosAnteriores = useRef(filtros)
  useEffect(() => {
    const a = filtrosAnteriores.current
    const mudou =
      a.status !== filtros.status ||
      a.tipo !== filtros.tipo ||
      a.gestor_id !== filtros.gestor_id ||
      a.busca !== filtros.busca
    filtrosAnteriores.current = filtros
    if (mudou) setSelecionadasArray([])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtros])

  const { data, isLoading, isError, error } = useNotas(filtros)
  const notas = data?.notas ?? []
  const contadores = data?.contadores ?? null
  const { data: gestores = [] } = useGestores()
  const enviarLoteMut = useEnviarLote()

  const temFiltro = useMemo(
    () => Boolean(status || tipo || gestorId || buscaDebounced),
    [status, tipo, gestorId, buscaDebounced],
  )

  const idsEnviaveis = useMemo(
    () => notas.filter((n) => ENVIAVEIS.has(n.status)).map((n) => n.id),
    [notas],
  )
  const todasSelecionadas =
    idsEnviaveis.length > 0 && idsEnviaveis.every((id) => selecionadas.has(id))

  // O que a seleção atual permite fazer (enviar ao gestor × gerar guia)
  const notasSelecionadas = useMemo(
    () => notas.filter((n) => selecionadas.has(n.id)),
    [notas, selecionadas],
  )
  const selecaoEnviavel =
    notasSelecionadas.length > 0 && notasSelecionadas.every((n) => ENVIAVEIS.has(n.status))
  const selecaoPagavel =
    notasSelecionadas.length > 0 && notasSelecionadas.every((n) => PAGAVEIS.has(n.status))
  const cnpjsSelecao = new Set(notasSelecionadas.map((n) => n.emitente_cnpj ?? ''))
  const mesmoFornecedor =
    cnpjsSelecao.size === 1 && !cnpjsSelecao.has('') && notasSelecionadas.length > 0
  const podeGerarGuia = selecaoPagavel && mesmoFornecedor

  // Por que o botão da guia está desabilitado (mostrado na barra)
  const motivoGuia = !selecaoPagavel
    ? 'Nota RECUSADA não entra em guia de pagamento — tire ela da seleção.'
    : !mesmoFornecedor
      ? 'A guia precisa de notas do MESMO fornecedor (mesmo CNPJ) — separe a seleção.'
      : null

  function alternar(id: string) {
    const nova = new Set(selecionadas)
    if (nova.has(id)) nova.delete(id)
    else nova.add(id)
    setSelecionadas(nova)
  }

  function alternarTodas() {
    setSelecionadas(
      todasSelecionadas ? new Set() : new Set([...selecionadas, ...idsEnviaveis]),
    )
  }

  // O envio passa pelo modal de confirmação (Etapa 6.3) — mostra fornecedor,
  // NF, valor, placa, estoque e destino de cada nota antes de mandar.
  function confirmarEnvio() {
    if (selecionadas.size === 0) return
    enviarLoteMut.mutate(
      {
        notaIds: [...selecionadas],
        overrideGestorId: overrideGestor || undefined,
        pedirEstoque: pedirEstoque || undefined,
      },
      {
        onSuccess: (r) => {
          setConfirmandoEnvio(false)
          setResultado(r)
          const total = r.enviados.reduce((s, e) => s + e.quantidade, 0)
          if (total > 0) toast.success(`${total} nota(s) enviada(s) ao gestor.`)
          setSelecionadas(new Set())
          setOverrideGestor('')
          setPedirEstoque(false)
        },
        onError: () => setConfirmandoEnvio(false),
      },
    )
  }

  return (
    <div className="animate-fade-in space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-gray-900">Notas</h1>
        <p className="mt-1 text-sm text-gray-500">
          Acompanhe as notas fiscais enviadas para autorização.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <CardContador
          titulo="Aguardando gestor"
          valor={contadores?.aguardando_gestor ?? null}
          carregando={isLoading && contadores === null}
          cor="text-blue-700"
        />
        <CardContador
          titulo="Autorizadas"
          valor={contadores?.autorizadas ?? null}
          carregando={isLoading && contadores === null}
          cor="text-green-700"
        />
        <CardContador
          titulo="Fila a pagar"
          valor={contadores?.a_pagar ?? null}
          carregando={isLoading && contadores === null}
          cor="text-gray-900"
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {/* Filtros com o SelectBonito (Etapa 6.4): popover arredondado no
            padrão do app, no lugar do popup quadrado do sistema */}
        <SelectBonito
          valor={status}
          aoMudar={(v) => setFiltro('notasStatus', v)}
          rotulo="Filtrar por status"
          opcoes={[
            { valor: '', label: 'Todos os status' },
            ...OPCOES_STATUS.map((o) => ({ valor: o.valor as string, label: o.label })),
          ]}
        />
        <SelectBonito
          valor={tipo}
          aoMudar={(v) => setFiltro('notasTipo', v)}
          rotulo="Filtrar por tipo"
          opcoes={[
            { valor: '', label: 'Todos os tipos' },
            ...OPCOES_TIPO.map((o) => ({ valor: o.valor as string, label: o.label })),
          ]}
        />
        <SelectBonito
          valor={gestorId}
          aoMudar={(v) => setFiltro('notasGestorId', v)}
          rotulo="Filtrar por gestor"
          opcoes={[
            { valor: '', label: 'Todos os gestores' },
            ...gestores.map((g) => ({ valor: g.id, label: g.nome })),
          ]}
        />

        <input
          type="search"
          value={busca}
          onChange={(e) => setFiltro('notasBusca', e.target.value)}
          placeholder="Buscar por emitente, número ou chave…"
          className="h-10 min-w-56 flex-1 rounded-full border border-gray-200 bg-white px-4 text-sm text-gray-700 shadow-sm outline-none placeholder:text-gray-400 focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
          aria-label="Buscar notas"
        />

        {temFiltro && (
          <button
            type="button"
            onClick={limparFiltros}
            className="rounded-full px-3 py-2 text-xs font-medium text-gray-500 transition-colors hover:bg-gray-200 hover:text-gray-700"
          >
            ✕ Limpar filtros
          </button>
        )}
      </div>

      {/* Barra de ação em lote: enviar ao gestor (pendentes) ou gerar guia (autorizadas) */}
      {selecionadas.size > 0 && (
        <div className="rounded-2xl border border-blue-100 bg-blue-50 px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-medium text-blue-900">
              {selecionadas.size} nota{selecionadas.size > 1 ? 's' : ''} selecionada
              {selecionadas.size > 1 ? 's' : ''}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSelecionadas(new Set())}
                className="rounded-full px-4 py-2 text-sm font-medium text-gray-600 transition-colors hover:bg-white"
              >
                Limpar
              </button>
              <button
                type="button"
                onClick={() => setNotasGuia(notasSelecionadas)}
                disabled={!podeGerarGuia}
                title={motivoGuia ?? ''}
                className="rounded-full border border-blue-200 bg-white px-5 py-2 text-sm font-semibold text-blue-700 transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                🧾 Gerar guia de pagamento
              </button>
              {selecaoEnviavel && (
                <SelectBonito
                  valor={overrideGestor}
                  aoMudar={setOverrideGestor}
                  rotulo="Enviar para qual aprovador"
                  opcoes={[
                    { valor: '', label: 'Destinatário de cada nota' },
                    ...gestores
                      .filter((g) => g.ativo)
                      .map((g) => ({ valor: g.id, label: `Enviar tudo para: ${g.nome}` })),
                  ]}
                />
              )}
              <button
                type="button"
                onClick={() => setConfirmandoEnvio(true)}
                disabled={enviarLoteMut.isPending || !selecaoEnviavel}
                title={selecaoEnviavel ? '' : 'Só notas ainda não autorizadas vão pro gestor'}
                className="btn-primary px-5 disabled:cursor-not-allowed"
              >
                📤 Enviar ao gestor
              </button>
            </div>
          </div>
          {motivoGuia && (
            <p className="mt-2 text-xs text-blue-800/80">ℹ️ {motivoGuia}</p>
          )}
          {overrideGestor && selecaoEnviavel && (
            <p className="mt-2 text-xs text-blue-800/80">
              ↪️ Todas irão para{' '}
              <strong>{gestores.find((g) => g.id === overrideGestor)?.nome}</strong> só neste
              envio — o destinatário padrão dos fornecedores não muda.
            </p>
          )}
          {selecaoEnviavel && (
            <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-blue-900">
              <input
                type="checkbox"
                checked={pedirEstoque}
                onChange={(e) => setPedirEstoque(e.target.checked)}
                className="h-4 w-4 accent-blue-600"
              />
              📦 Pedir códigos de estoque na aprovação (o gestor digita o código de cada
              item; o PDF sai com a página dos códigos)
            </label>
          )}
        </div>
      )}

      {isError && (
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {(error as Error).message}
        </div>
      )}

      <div className="overflow-hidden rounded-3xl bg-white shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-max text-left text-sm">
            <thead>
              <tr className="text-xs font-medium uppercase tracking-wide text-gray-400">
                <th className="px-4 py-3.5">
                  <input
                    type="checkbox"
                    checked={todasSelecionadas}
                    onChange={alternarTodas}
                    disabled={idsEnviaveis.length === 0}
                    className="h-4 w-4 accent-blue-600"
                    aria-label="Selecionar todas as que podem ser enviadas"
                  />
                </th>
                <th className="px-4 py-3.5">Emitente</th>
                <th className="px-4 py-3.5">Número</th>
                <th className="px-4 py-3.5">Tipo</th>
                <th className="px-4 py-3.5">UF</th>
                <th className="px-4 py-3.5">Valor</th>
                <th className="px-4 py-3.5">Gestor</th>
                <th className="px-4 py-3.5">Status</th>
                <th className="px-4 py-3.5">Venc. boleto</th>
                <th className="px-4 py-3.5">Criada em</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <LinhasSkeleton />
              ) : notas.length === 0 ? (
                <tr className="border-t border-gray-100">
                  <td colSpan={NUM_COLUNAS} className="px-4 py-14 text-center">
                    <p className="text-sm text-gray-500">
                      {temFiltro
                        ? 'Nenhuma nota encontrada com esses filtros.'
                        : 'Nenhuma nota por aqui ainda — clique em '}
                      {!temFiltro && (
                        <Link to="/nova" className="font-medium text-blue-600 hover:underline">
                          Nova nota
                        </Link>
                      )}
                      {!temFiltro && ' para começar.'}
                    </p>
                  </td>
                </tr>
              ) : (
                notas.map((nota) => {
                  // Selecionável pra enviar ao gestor OU pra gerar guia
                  const podeSelecionar =
                    ENVIAVEIS.has(nota.status) || PAGAVEIS.has(nota.status)
                  const marcada = selecionadas.has(nota.id)
                  return (
                    <tr
                      key={nota.id}
                      onClick={() => navigate(`/notas/${nota.id}`)}
                      className={`cursor-pointer border-t border-gray-100 transition-colors hover:bg-gray-50 ${
                        marcada ? 'bg-blue-50/60' : ''
                      }`}
                    >
                      <td className="px-4 py-3.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={marcada}
                          disabled={!podeSelecionar}
                          onChange={() => alternar(nota.id)}
                          className="h-4 w-4 accent-blue-600 disabled:opacity-40"
                          aria-label={`Selecionar nota de ${nota.emitente_nome ?? 'emitente'}`}
                          title=""
                        />
                      </td>
                      <td className="max-w-72 px-4 py-3.5">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-medium text-gray-900">
                            {nota.emitente_nome}
                          </span>
                          {nota.placa_ausente && (
                            <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                              ⚠ sem placa
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-gray-600">{nota.numero ?? '—'}</td>
                      <td className="px-4 py-3.5 text-gray-600">{TIPO_LABEL[nota.tipo]}</td>
                      <td className="px-4 py-3.5 text-gray-600">{nota.uf_emitente ?? '—'}</td>
                      <td className="px-4 py-3.5 font-medium text-gray-900">
                        {dinheiro(nota.valor)}
                      </td>
                      <td className="px-4 py-3.5 text-gray-600">{nota.gestor_nome ?? '—'}</td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-block rounded-full px-2.5 py-1 text-xs font-medium ${STATUS_COR[nota.status]}`}
                        >
                          {STATUS_LABEL[nota.status]}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-gray-600">
                        {dataBr(nota.boleto_vencimento)}
                      </td>
                      <td className="px-4 py-3.5 text-gray-500">{dataHoraBr(nota.criada_em)}</td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {confirmandoEnvio && (
        <ModalConfirmarEnvio
          notas={notasSelecionadas}
          destinoOverride={gestores.find((g) => g.id === overrideGestor) ?? null}
          pedirEstoque={pedirEstoque}
          enviando={enviarLoteMut.isPending}
          onConfirmar={confirmarEnvio}
          onFechar={() => setConfirmandoEnvio(false)}
        />
      )}

      {resultado && (
        <ModalResultado resultado={resultado} onFechar={() => setResultado(null)} />
      )}

      {notasGuia && (
        <ModalGuia
          notas={notasGuia}
          onFechar={() => {
            setNotasGuia(null)
            setSelecionadas(new Set())
          }}
        />
      )}
    </div>
  )
}
