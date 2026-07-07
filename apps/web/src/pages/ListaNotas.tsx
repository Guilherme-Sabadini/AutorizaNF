import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  enviarLote,
  listarGestores,
  listarNotas,
  type Contadores,
  type Gestor,
  type NotaResumo,
  type ResultadoEnvioLote,
  type StatusNota,
  type TipoNota,
} from '../lib/api'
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

  const [notas, setNotas] = useState<NotaResumo[]>([])
  const [contadores, setContadores] = useState<Contadores | null>(null)
  const [gestores, setGestores] = useState<Gestor[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const [status, setStatus] = useState('')
  const [tipo, setTipo] = useState('')
  const [gestorId, setGestorId] = useState('')
  const [busca, setBusca] = useState('')
  const [buscaDebounced, setBuscaDebounced] = useState('')
  const [recarregar, setRecarregar] = useState(0)

  // seleção pra envio em lote
  const [selecionadas, setSelecionadas] = useState<Set<string>>(new Set())
  const [enviandoLote, setEnviandoLote] = useState(false)
  const [resultado, setResultado] = useState<ResultadoEnvioLote | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => setBuscaDebounced(busca.trim()), 400)
    return () => clearTimeout(timer)
  }, [busca])

  useEffect(() => {
    listarGestores()
      .then(setGestores)
      .catch(() => {
        // filtro de gestor fica só com "Todos"; a lista continua funcionando
      })
  }, [])

  useEffect(() => {
    let ativo = true
    setCarregando(true)
    setErro(null)
    listarNotas({
      status: status || undefined,
      tipo: tipo || undefined,
      gestor_id: gestorId || undefined,
      busca: buscaDebounced || undefined,
    })
      .then((dados) => {
        if (!ativo) return
        setNotas(dados.notas)
        setContadores(dados.contadores)
        setSelecionadas(new Set()) // limpa seleção a cada recarga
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
  }, [status, tipo, gestorId, buscaDebounced, recarregar])

  const temFiltro = useMemo(
    () => Boolean(status || tipo || gestorId || buscaDebounced),
    [status, tipo, gestorId, buscaDebounced],
  )

  const idsEnviaveis = useMemo(
    () => notas.filter((n) => ENVIAVEIS.has(n.status)).map((n) => n.id),
    [notas],
  )
  const todasSelecionadas = idsEnviaveis.length > 0 && idsEnviaveis.every((id) => selecionadas.has(id))

  function alternar(id: string) {
    setSelecionadas((atual) => {
      const nova = new Set(atual)
      if (nova.has(id)) nova.delete(id)
      else nova.add(id)
      return nova
    })
  }

  function alternarTodas() {
    setSelecionadas((atual) =>
      todasSelecionadas ? new Set() : new Set([...atual, ...idsEnviaveis]),
    )
  }

  async function enviarSelecionadas() {
    if (selecionadas.size === 0) return
    setEnviandoLote(true)
    try {
      const r = await enviarLote([...selecionadas])
      setResultado(r)
      const total = r.enviados.reduce((s, e) => s + e.quantidade, 0)
      if (total > 0) toast.success(`${total} nota(s) enviada(s) ao gestor.`)
      setRecarregar((n) => n + 1) // recarrega (statuses mudaram) e limpa seleção
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setEnviandoLote(false)
    }
  }

  const selectClasses =
    'h-10 rounded-full border border-gray-200 bg-white px-4 text-sm text-gray-700 shadow-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100'

  return (
    <div className="space-y-6">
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
          carregando={carregando && contadores === null}
          cor="text-blue-700"
        />
        <CardContador
          titulo="Autorizadas"
          valor={contadores?.autorizadas ?? null}
          carregando={carregando && contadores === null}
          cor="text-green-700"
        />
        <CardContador
          titulo="Fila a pagar"
          valor={contadores?.a_pagar ?? null}
          carregando={carregando && contadores === null}
          cor="text-gray-900"
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className={selectClasses}
          aria-label="Filtrar por status"
        >
          <option value="">Todos os status</option>
          {OPCOES_STATUS.map((o) => (
            <option key={o.valor} value={o.valor}>
              {o.label}
            </option>
          ))}
        </select>

        <select
          value={tipo}
          onChange={(e) => setTipo(e.target.value)}
          className={selectClasses}
          aria-label="Filtrar por tipo"
        >
          <option value="">Todos os tipos</option>
          {OPCOES_TIPO.map((o) => (
            <option key={o.valor} value={o.valor}>
              {o.label}
            </option>
          ))}
        </select>

        <select
          value={gestorId}
          onChange={(e) => setGestorId(e.target.value)}
          className={selectClasses}
          aria-label="Filtrar por gestor"
        >
          <option value="">Todos os gestores</option>
          {gestores.map((g) => (
            <option key={g.id} value={g.id}>
              {g.nome}
            </option>
          ))}
        </select>

        <input
          type="search"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por emitente, número ou chave…"
          className="h-10 min-w-56 flex-1 rounded-full border border-gray-200 bg-white px-4 text-sm text-gray-700 shadow-sm outline-none placeholder:text-gray-400 focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
          aria-label="Buscar notas"
        />
      </div>

      {/* Barra de ação em lote */}
      {selecionadas.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-100 bg-blue-50 px-5 py-3">
          <p className="text-sm font-medium text-blue-900">
            {selecionadas.size} nota{selecionadas.size > 1 ? 's' : ''} selecionada
            {selecionadas.size > 1 ? 's' : ''}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelecionadas(new Set())}
              className="rounded-full px-4 py-2 text-sm font-medium text-gray-600 transition-colors hover:bg-white"
            >
              Limpar
            </button>
            <button
              type="button"
              onClick={enviarSelecionadas}
              disabled={enviandoLote}
              className="btn-primary px-5"
            >
              {enviandoLote ? 'Enviando…' : '📤 Enviar ao gestor'}
            </button>
          </div>
        </div>
      )}

      {erro && (
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {erro}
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
              {carregando ? (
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
                  const podeEnviar = ENVIAVEIS.has(nota.status)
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
                          disabled={!podeEnviar}
                          onChange={() => alternar(nota.id)}
                          className="h-4 w-4 accent-blue-600 disabled:opacity-40"
                          aria-label={`Selecionar nota de ${nota.emitente_nome ?? 'emitente'}`}
                          title={podeEnviar ? '' : 'Já autorizada — não pode reenviar'}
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

      {resultado && (
        <ModalResultado resultado={resultado} onFechar={() => setResultado(null)} />
      )}
    </div>
  )
}
