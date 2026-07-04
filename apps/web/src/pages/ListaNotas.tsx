import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  listarGestores,
  listarNotas,
  type Contadores,
  type Gestor,
  type NotaResumo,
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
          {Array.from({ length: 9 }).map((_, j) => (
            <td key={j} className="px-4 py-3.5">
              <div className="h-4 w-full max-w-24 animate-pulse rounded bg-gray-100" />
            </td>
          ))}
        </tr>
      ))}
    </>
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
  }, [status, tipo, gestorId, buscaDebounced])

  const temFiltro = useMemo(
    () => Boolean(status || tipo || gestorId || buscaDebounced),
    [status, tipo, gestorId, buscaDebounced],
  )

  const selectClasses =
    'h-10 rounded-full border border-gray-200 bg-white px-4 text-sm text-gray-700 shadow-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100'

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-gray-900">
          Notas
        </h1>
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
                  <td colSpan={9} className="px-4 py-14 text-center">
                    <p className="text-sm text-gray-500">
                      {temFiltro
                        ? 'Nenhuma nota encontrada com esses filtros.'
                        : 'Nenhuma nota por aqui ainda — clique em '}
                      {!temFiltro && (
                        <Link
                          to="/nova"
                          className="font-medium text-blue-600 hover:underline"
                        >
                          Nova nota
                        </Link>
                      )}
                      {!temFiltro && ' para começar.'}
                    </p>
                  </td>
                </tr>
              ) : (
                notas.map((nota) => (
                  <tr
                    key={nota.id}
                    onClick={() => navigate(`/notas/${nota.id}`)}
                    className="cursor-pointer border-t border-gray-100 transition-colors hover:bg-gray-50"
                  >
                    <td className="max-w-64 truncate px-4 py-3.5 font-medium text-gray-900">
                      {nota.emitente_nome}
                    </td>
                    <td className="px-4 py-3.5 text-gray-600">
                      {nota.numero ?? '—'}
                    </td>
                    <td className="px-4 py-3.5 text-gray-600">
                      {TIPO_LABEL[nota.tipo]}
                    </td>
                    <td className="px-4 py-3.5 text-gray-600">
                      {nota.uf_emitente ?? '—'}
                    </td>
                    <td className="px-4 py-3.5 font-medium text-gray-900">
                      {dinheiro(nota.valor)}
                    </td>
                    <td className="px-4 py-3.5 text-gray-600">
                      {nota.gestor_nome ?? '—'}
                    </td>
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
                    <td className="px-4 py-3.5 text-gray-500">
                      {dataHoraBr(nota.criada_em)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
