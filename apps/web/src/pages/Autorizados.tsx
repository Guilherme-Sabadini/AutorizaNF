// Tela "Autorizados" — substitui a antiga "A pagar". Mostra o HISTÓRICO de
// decisões (autorizada / autorizada com ressalva / recusada), agrupado por QUEM
// decidiu, com data/hora e o que a pessoa deixou (observação, ressalva, motivo,
// placa, código de estoque). Filtros: autorizador, período e tipo de decisão.
import {
  CheckCircle,
  NotePencil,
  Prohibit,
  User,
  X,
} from '@phosphor-icons/react'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  listarAutorizacoes,
  type Autorizacao,
  type FiltrosAutorizacoes,
  type TipoDecisao,
} from '../lib/api'
import { chaves } from '../hooks/queries'
import { dataHoraBr, dinheiro, TIPO_LABEL } from '../lib/formato'
import SelectBonito from '../components/SelectBonito'
import AbasNotas from '../components/AbasNotas'
import Paginador from '../components/Paginador'

import { usePreferencias } from '../stores/preferencias'

const DECISAO_META: Record<
  TipoDecisao,
  { label: string; cor: string; Icone: typeof CheckCircle }
> = {
  autorizada: { label: 'Autorizada', cor: 'bg-green-100 text-green-700', Icone: CheckCircle },
  com_ressalva: {
    label: 'Com ressalva',
    cor: 'bg-amber-100 text-amber-800',
    Icone: NotePencil,
  },
  recusada: { label: 'Recusada', cor: 'bg-red-100 text-red-700', Icone: Prohibit },
}

const ORIGEM_LABEL: Record<string, string> = {
  admin: 'painel admin',
  estoque: 'estoque',
  pagina_aprovador: 'página do aprovador',
}

// Extrai um texto legível dos códigos de estoque (o formato varia: lista nova,
// itens por índice, ou código geral).
function textoCodigos(codigos: unknown): string | null {
  if (!codigos || typeof codigos !== 'object') return null
  const c = codigos as {
    lista?: unknown
    itens?: unknown
    geral?: unknown
  }
  const partes: string[] = []
  if (Array.isArray(c.lista)) partes.push(...c.lista.filter((x): x is string => typeof x === 'string'))
  if (Array.isArray(c.itens))
    partes.push(...c.itens.filter((x): x is string => typeof x === 'string' && x !== ''))
  if (typeof c.geral === 'string' && c.geral !== '') partes.push(c.geral)
  return partes.length > 0 ? partes.join(' · ') : null
}

function CartaoDecisao({
  d,
  onAbrir,
}: {
  d: Autorizacao
  onAbrir: (id: string) => void
}) {
  const meta = DECISAO_META[d.decisao]
  const codigos = textoCodigos(d.codigos)
  return (
    <button
      type="button"
      onClick={() => onAbrir(d.nota_id)}
      className="card flex w-full flex-col gap-2 p-4 text-left transition-transform active:scale-[0.99] hover:bg-[var(--fundo-sutil)]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                d.decisao === 'autorizada' && d.origem === 'admin'
                  ? 'bg-cyan-100 text-cyan-700'
                  : meta.cor
              }`}
            >
              {d.decisao === 'autorizada' && d.origem === 'admin' ? (
                <>
                  <CheckCircle className="inline align-[-0.15em]" /> Autorizada direto
                </>
              ) : (
                <>
                  <meta.Icone className="inline align-[-0.15em]" /> {meta.label}
                </>
              )}
            </span>
            <span className="truncate text-sm font-semibold text-[var(--texto)]">
              {d.emitente_nome ?? '(emitente não identificado)'}
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--texto-2)]">
            {TIPO_LABEL[d.tipo]}
            {d.numero ? ` · Nº ${d.numero}` : ''}
            {' · '}
            {dataHoraBr(d.quando)}
            {d.origem && ORIGEM_LABEL[d.origem] ? ` · via ${ORIGEM_LABEL[d.origem]}` : ''}
          </p>
        </div>
        <span className="shrink-0 text-sm font-semibold text-[var(--texto)]">{dinheiro(d.valor)}</span>
      </div>

      {/* Detalhes que a pessoa deixou */}
      {(d.observacao || d.ressalva || d.motivo || d.placas.length > 0 || codigos) && (
        <div className="space-y-1 border-t border-[var(--separador)] pt-2 text-xs text-[var(--texto-medio)]">
          {d.ressalva && (
            <p>
              <span className="font-medium text-amber-800">Ressalva:</span> {d.ressalva}
            </p>
          )}
          {d.motivo && (
            <p>
              <span className="font-medium text-red-700">Motivo da recusa:</span> {d.motivo}
            </p>
          )}
          {d.observacao && (
            <p>
              <span className="font-medium text-[var(--texto-medio)]">Observação:</span> {d.observacao}
            </p>
          )}
          {d.placas.length > 0 && (
            <p>
              <span className="font-medium text-[var(--texto-medio)]">Placa(s):</span> {d.placas.join(' · ')}
            </p>
          )}
          {codigos && (
            <p>
              <span className="font-medium text-purple-700">Código(s) de estoque:</span> {codigos}
            </p>
          )}
        </div>
      )}
    </button>
  )
}

export default function Autorizados() {
  const navigate = useNavigate()

  const [autorizador, setAutorizador] = useState('')
  const [decisao, setDecisao] = useState('')
  const [de, setDe] = useState('')
  const [ate, setAte] = useState('')
  const [pagina, setPagina] = useState(1)
  const POR_PAGINA = usePreferencias((s) => s.porPagina)
  const setPorPagina = usePreferencias((s) => s.setPorPagina)

  const filtros: FiltrosAutorizacoes = useMemo(
    () => ({
      autorizador: autorizador || undefined,
      decisao: (decisao || undefined) as TipoDecisao | undefined,
      de: de || undefined,
      ate: ate || undefined,
      pagina,
      por_pagina: POR_PAGINA,
    }),
    [autorizador, decisao, de, ate, pagina, POR_PAGINA],
  )

  const { data, isLoading, isError, error } = useQuery({
    queryKey: chaves.autorizacoes(filtros),
    queryFn: () => listarAutorizacoes(filtros),
    placeholderData: (anterior) => anterior,
  })

  const decisoes = data?.decisoes ?? []
  const autorizadores = data?.autorizadores ?? []
  const paginacao = data?.paginacao ?? null

  const temFiltro = Boolean(autorizador || decisao || de || ate)
  function limpar() {
    setAutorizador('')
    setDecisao('')
    setDe('')
    setAte('')
    setPagina(1)
  }
  function mudarFiltro(fn: () => void) {
    fn()
    setPagina(1)
  }

  const abrir = (id: string) => navigate(`/notas/${id}`)

  // Agrupa por autorizador preservando a ordem (decisões já vêm por data desc).
  const grupos = useMemo(() => {
    const mapa = new Map<string, Autorizacao[]>()
    for (const d of decisoes) {
      const chave = d.autorizador || '—'
      const lista = mapa.get(chave) ?? []
      lista.push(d)
      mapa.set(chave, lista)
    }
    return [...mapa.entries()]
  }, [decisoes])

  return (
    <div className="animate-fade-in space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">Autorizados</h1>
          <p className="mt-1 text-sm text-[var(--texto-2)]">
            Histórico de decisões separado por quem autorizou ou recusou — com data, hora e o que
            foi deixado (observação, ressalva, placa e código).
          </p>
        </div>
        <AbasNotas />
      </div>

      {/* Filtros */}
      <div className="flex flex-wrap items-center gap-3">
        <SelectBonito
          valor={autorizador}
          aoMudar={(v) => mudarFiltro(() => setAutorizador(v))}
          rotulo="Filtrar por autorizador"
          opcoes={[
            { valor: '', label: 'Todos os autorizadores' },
            ...autorizadores.map((a) => ({ valor: a, label: a })),
          ]}
        />
        <SelectBonito
          valor={decisao}
          aoMudar={(v) => mudarFiltro(() => setDecisao(v))}
          rotulo="Filtrar por decisão"
          opcoes={[
            { valor: '', label: 'Todas as decisões' },
            { valor: 'autorizada', label: 'Autorizadas' },
            { valor: 'com_ressalva', label: 'Com ressalva' },
            { valor: 'recusada', label: 'Recusadas' },
          ]}
        />
        <label className="flex items-center gap-1 text-xs text-[var(--texto-2)]">
          De
          <input
            type="date"
            value={de}
            onChange={(e) => mudarFiltro(() => setDe(e.target.value))}
            className="campo h-10"
            aria-label="Data inicial"
          />
        </label>
        <label className="flex items-center gap-1 text-xs text-[var(--texto-2)]">
          até
          <input
            type="date"
            value={ate}
            onChange={(e) => mudarFiltro(() => setAte(e.target.value))}
            className="campo h-10"
            aria-label="Data final"
          />
        </label>
        {temFiltro && (
          <button
            type="button"
            onClick={limpar}
            className="rounded-full px-3 py-2 text-xs font-medium text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-3)] hover:text-[var(--texto-medio)]"
          >
            <X className="inline align-[-0.15em]" /> Limpar filtros
          </button>
        )}
      </div>

      {isError && (
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {(error as Error).message}
        </div>
      )}

      {isLoading ? (
        <div className="card p-8 text-center text-sm text-[var(--texto-2)]">Carregando…</div>
      ) : decisoes.length === 0 ? (
        <div className="card p-12 text-center">
          <p className="text-sm text-[var(--texto-2)]">
            {temFiltro
              ? 'Nenhuma decisão com esses filtros.'
              : 'Ainda não há notas autorizadas ou recusadas por aqui.'}
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {grupos.map(([nome, itens]) => {
            const nAut = itens.filter((i) => i.decisao === 'autorizada').length
            const nRes = itens.filter((i) => i.decisao === 'com_ressalva').length
            const nRec = itens.filter((i) => i.decisao === 'recusada').length
            return (
              <div key={nome} className="space-y-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h2 className="flex items-center gap-1.5 text-lg font-semibold tracking-tight text-[var(--texto)]">
                    <User /> {nome}
                  </h2>
                  <span className="text-xs text-[var(--texto-2)]">
                    {nAut > 0 && `${nAut} autorizada${nAut > 1 ? 's' : ''}`}
                    {nAut > 0 && (nRes > 0 || nRec > 0) ? ' · ' : ''}
                    {nRes > 0 && `${nRes} com ressalva`}
                    {nRes > 0 && nRec > 0 ? ' · ' : ''}
                    {nRec > 0 && `${nRec} recusada${nRec > 1 ? 's' : ''}`}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                  {itens.map((d, i) => (
                    <CartaoDecisao key={`${d.nota_id}-${i}`} d={d} onAbrir={abrir} />
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {!isLoading && decisoes.length > 0 && paginacao && (
        <Paginador
          pagina={paginacao.pagina}
          totalPaginas={paginacao.total_paginas}
          total={paginacao.total}
          onMudar={setPagina}
          rotulo={{ singular: 'decisão', plural: 'decisões' }}
          porPagina={POR_PAGINA}
          onPorPagina={(v) => {
            setPorPagina(v)
            setPagina(1)
          }}
          className="pt-2"
        />
      )}
    </div>
  )
}
