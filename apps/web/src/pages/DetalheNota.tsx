import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiError, obterNota, urlArquivo, urlBoleto, type NotaDetalhe } from '../lib/api'
import {
  cnpj,
  dataBr,
  dataHoraBr,
  dinheiro,
  STATUS_COR,
  STATUS_LABEL,
  TIPO_LABEL,
} from '../lib/formato'

const EVENTO_LABEL: Record<string, string> = {
  upload: 'Nota cadastrada',
}

function labelEvento(tipo: string): string {
  return EVENTO_LABEL[tipo] ?? tipo
}

function Campo({
  rotulo,
  children,
}: {
  rotulo: string
  children: React.ReactNode
}) {
  return (
    <div>
      <dt className="text-xs text-gray-400">{rotulo}</dt>
      <dd className="mt-0.5 text-sm text-gray-800">{children}</dd>
    </div>
  )
}

function SkeletonDetalhe() {
  return (
    <div className="space-y-6">
      <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
        <div className="h-6 w-56 animate-pulse rounded-lg bg-gray-100" />
        <div className="mt-3 h-9 w-36 animate-pulse rounded-lg bg-gray-100" />
      </div>
      {[0, 1].map((i) => (
        <div
          key={i}
          className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]"
        >
          <div className="h-4 w-32 animate-pulse rounded bg-gray-100" />
          <div className="mt-4 space-y-3">
            <div className="h-4 w-full animate-pulse rounded bg-gray-100" />
            <div className="h-4 w-2/3 animate-pulse rounded bg-gray-100" />
          </div>
        </div>
      ))}
    </div>
  )
}

export default function DetalheNota() {
  const { id } = useParams<{ id: string }>()
  const [nota, setNota] = useState<NotaDetalhe | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [naoEncontrada, setNaoEncontrada] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    if (!id) return
    let ativo = true
    setCarregando(true)
    setNaoEncontrada(false)
    setErro(null)
    obterNota(id)
      .then((dados) => {
        if (ativo) setNota(dados)
      })
      .catch((e: Error) => {
        if (!ativo) return
        if (e instanceof ApiError && e.status === 404) {
          setNaoEncontrada(true)
        } else {
          setErro(e.message)
        }
      })
      .finally(() => {
        if (ativo) setCarregando(false)
      })
    return () => {
      ativo = false
    }
  }, [id])

  if (carregando) return <SkeletonDetalhe />

  if (naoEncontrada) {
    return (
      <div className="mx-auto max-w-md rounded-3xl bg-white p-10 text-center shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
        <h1 className="text-lg font-semibold text-gray-900">
          Nota não encontrada
        </h1>
        <p className="mt-2 text-sm text-gray-500">
          Ela pode ter sido removida ou o link está incorreto.
        </p>
        <Link
          to="/"
          className="mt-6 inline-block rounded-full bg-gray-900 px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-gray-700"
        >
          Voltar para as notas
        </Link>
      </div>
    )
  }

  if (erro || !nota) {
    return (
      <div className="rounded-3xl border border-red-100 bg-red-50 p-6 text-sm text-red-700">
        {erro ?? 'Não foi possível carregar a nota.'}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <Link
        to="/"
        className="inline-flex items-center gap-1 text-sm text-gray-500 transition-colors hover:text-gray-800"
      >
        ← Voltar para as notas
      </Link>

      {/* Cabeçalho */}
      <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full px-2.5 py-1 text-xs font-medium ${STATUS_COR[nota.status]}`}
              >
                {STATUS_LABEL[nota.status]}
              </span>
              <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-600">
                {TIPO_LABEL[nota.tipo]}
              </span>
            </div>
            <h1 className="mt-3 text-xl font-semibold tracking-tight text-gray-900">
              {nota.emitente_nome}
            </h1>
          </div>
          <div className="text-right">
            <p className="text-xs uppercase tracking-wide text-gray-400">
              Valor
            </p>
            <p className="text-3xl font-semibold tracking-tight text-gray-900">
              {dinheiro(nota.valor)}
            </p>
          </div>
        </div>
      </div>

      {/* Dados da nota */}
      <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
        <h2 className="text-sm font-semibold text-gray-900">Dados da nota</h2>
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3">
          <Campo rotulo="Número / Série">
            {nota.numero ?? '—'}
            {nota.serie ? ` / ${nota.serie}` : ''}
          </Campo>
          <Campo rotulo="CNPJ do emitente">{cnpj(nota.emitente_cnpj)}</Campo>
          <Campo rotulo="Data de emissão">{dataBr(nota.data_emissao)}</Campo>
          <Campo rotulo="UF do emitente">{nota.uf_emitente ?? '—'}</Campo>
          <Campo rotulo="Natureza da operação">
            {nota.natureza_operacao ?? '—'}
          </Campo>
          <Campo rotulo="Gestor responsável">{nota.gestor_nome ?? '—'}</Campo>
          <div className="col-span-2 sm:col-span-3">
            <dt className="text-xs text-gray-400">Chave de acesso</dt>
            <dd className="mt-0.5 break-all font-mono text-sm text-gray-800">
              {nota.chave_acesso ?? '—'}
            </dd>
          </div>
          <Campo rotulo="Criada em">{dataHoraBr(nota.criada_em)}</Campo>
          <Campo rotulo="Atualizada em">{dataHoraBr(nota.atualizada_em)}</Campo>
        </dl>
      </div>

      {/* Arquivos */}
      <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
        <h2 className="text-sm font-semibold text-gray-900">Arquivos</h2>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <a
            href={urlArquivo(nota.id)}
            target="_blank"
            rel="noreferrer"
            className="rounded-full bg-gray-900 px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-gray-700"
          >
            Ver documento
          </a>
          {nota.boleto_r2_key && (
            <a
              href={urlBoleto(nota.id)}
              target="_blank"
              rel="noreferrer"
              className="rounded-full border border-gray-200 bg-white px-5 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
            >
              Ver boleto
            </a>
          )}
        </div>
        {nota.boleto_r2_key && (
          <div className="mt-4 rounded-2xl bg-gray-50 p-4 text-sm text-gray-700">
            <p>
              <span className="text-gray-400">Vencimento do boleto:</span>{' '}
              {dataBr(nota.boleto_vencimento)}
              <span className="mx-2 text-gray-300">·</span>
              <span className="text-gray-400">Valor do boleto:</span>{' '}
              {dinheiro(nota.boleto_valor)}
            </p>
            <p className="mt-1 text-xs text-gray-400">
              O boleto é um dado interno — o gestor não tem acesso a ele.
            </p>
          </div>
        )}
      </div>

      {/* Histórico */}
      <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
        <h2 className="text-sm font-semibold text-gray-900">Histórico</h2>
        {nota.eventos.length === 0 ? (
          <p className="mt-4 text-sm text-gray-500">Nenhum evento registrado.</p>
        ) : (
          <ol className="mt-4 space-y-0">
            {nota.eventos.map((evento, i) => (
              <li key={evento.id} className="relative flex gap-3 pb-5 last:pb-0">
                {i < nota.eventos.length - 1 && (
                  <span className="absolute left-[5px] top-4 h-full w-px bg-gray-100" />
                )}
                <span className="relative mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-blue-500" />
                <div>
                  <p className="text-sm font-medium text-gray-800">
                    {labelEvento(evento.tipo_evento)}
                  </p>
                  <p className="text-xs text-gray-400">
                    {dataHoraBr(evento.criado_em)}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  )
}
