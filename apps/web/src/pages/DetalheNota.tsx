import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import {
  ApiError,
  desfazerEnviadaFinanceiro,
  enviarWhatsApp,
  marcarEnviadaFinanceiro,
  obterNota,
  urlArquivo,
  urlBoleto,
  type NotaDetalhe,
} from '../lib/api'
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
  link_gerado: 'Link de autorização gerado',
  link_enviado: 'Link enviado por WhatsApp',
  link_aberto: 'Link aberto pelo gestor',
  reenvio: 'Link reenviado',
  autorizada: 'Nota autorizada pelo gestor',
  recusada: 'Nota recusada pelo gestor',
  enviada_financeiro: 'Enviada ao financeiro',
  desfazer_financeiro: 'Envio ao financeiro desfeito',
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

  const [enviando, setEnviando] = useState(false)
  const [erroEnvio, setErroEnvio] = useState<string | null>(null)
  const [magicUrl, setMagicUrl] = useState<string | null>(null)
  const [linkCopiado, setLinkCopiado] = useState(false)

  async function aoEnviarWhatsApp() {
    if (!nota) return
    setEnviando(true)
    setErroEnvio(null)
    setMagicUrl(null)
    setLinkCopiado(false)
    try {
      const resposta = await enviarWhatsApp(nota.id)
      // Abre o WhatsApp com a mensagem pronta; o admin só aperta enviar
      window.open(resposta.wa_url, '_blank', 'noopener')
      setMagicUrl(resposta.magic_url)
      setNota(resposta.nota)
      toast.success('Link gerado — o WhatsApp abriu com a mensagem pronta.')
    } catch (e) {
      const msg = (e as Error).message
      setErroEnvio(msg)
      toast.error(msg)
    } finally {
      setEnviando(false)
    }
  }

  async function copiarLink() {
    if (!magicUrl) return
    try {
      await navigator.clipboard.writeText(magicUrl)
      setLinkCopiado(true)
      toast.success('Link copiado!')
      setTimeout(() => setLinkCopiado(false), 2000)
    } catch {
      // navegador bloqueou o clipboard: o link fica visível pra copiar na mão
    }
  }

  const [confirmandoFinanceiro, setConfirmandoFinanceiro] = useState(false)
  const [processandoFinanceiro, setProcessandoFinanceiro] = useState(false)
  const [erroFinanceiro, setErroFinanceiro] = useState<string | null>(null)

  async function acaoFinanceiro(acao: 'enviar' | 'desfazer') {
    if (!nota) return
    setProcessandoFinanceiro(true)
    setErroFinanceiro(null)
    try {
      const atualizada =
        acao === 'enviar'
          ? await marcarEnviadaFinanceiro(nota.id)
          : await desfazerEnviadaFinanceiro(nota.id)
      setNota(atualizada)
      toast.success(
        acao === 'enviar'
          ? 'Nota enviada ao financeiro.'
          : 'Envio ao financeiro desfeito.',
      )
    } catch (e) {
      const msg = (e as Error).message
      setErroFinanceiro(msg)
      toast.error(msg)
    } finally {
      setProcessandoFinanceiro(false)
      setConfirmandoFinanceiro(false)
    }
  }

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

        {nota.status === 'recusada' && nota.motivo_recusa && (
          <div className="mt-4 rounded-2xl border border-red-100 bg-red-50 p-4 text-sm text-red-700">
            <span className="font-medium">Motivo da recusa:</span>{' '}
            “{nota.motivo_recusa}”
          </div>
        )}
      </div>

      {/* Autorização via WhatsApp */}
      {(nota.status === 'recebida' ||
        nota.status === 'enviada_gestor' ||
        nota.status === 'recusada') && (
        <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
          <h2 className="text-sm font-semibold text-gray-900">Autorização</h2>

          {nota.link && (
            <p className="mt-2 text-sm">
              {nota.link.status === 'ativo' ? (
                <span className="text-gray-600">
                  🔗 Link ativo — o gestor pode responder até{' '}
                  <span className="font-medium text-gray-800">
                    {dataBr(nota.link.expira_em)}
                  </span>
                  .
                </span>
              ) : nota.link.status === 'expirado' ? (
                <span className="font-medium text-red-600">
                  ⏰ O link expirou sem resposta — reenvie ao gestor.
                </span>
              ) : (
                <span className="text-gray-500">
                  O link anterior não vale mais — gere um novo se precisar.
                </span>
              )}
            </p>
          )}
          {!nota.link && (
            <p className="mt-2 text-sm text-gray-500">
              A nota ainda não foi enviada ao gestor. Gere o link e envie pelo
              WhatsApp.
            </p>
          )}

          {erroEnvio && (
            <div className="mt-4 rounded-2xl border border-red-100 bg-red-50 p-4 text-sm text-red-700">
              {erroEnvio}
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={aoEnviarWhatsApp}
              disabled={enviando}
              className="btn-success px-5"
            >
              {enviando
                ? 'Gerando link…'
                : nota.link
                  ? '📲 Reenviar por WhatsApp'
                  : '📲 Enviar por WhatsApp'}
            </button>
            <span className="text-xs text-gray-400">
              Abre o WhatsApp de {nota.gestor_nome ?? 'gestor'} com a mensagem
              pronta.
            </span>
          </div>

          {magicUrl && (
            <div className="mt-4 rounded-2xl bg-gray-50 p-4">
              <p className="text-xs text-gray-400">
                Link gerado (uso único, válido por 7 dias):
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <code className="min-w-0 flex-1 break-all text-xs text-gray-700">
                  {magicUrl}
                </code>
                <button
                  type="button"
                  onClick={copiarLink}
                  className="shrink-0 rounded-full border border-gray-200 bg-white px-4 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-100"
                >
                  {linkCopiado ? 'Copiado ✓' : 'Copiar link'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Financeiro (Etapa 3): repasse e desfazer */}
      {(nota.status === 'autorizada' || nota.status === 'enviada_financeiro') && (
        <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
          <h2 className="text-sm font-semibold text-gray-900">Financeiro</h2>

          {nota.status === 'autorizada' ? (
            <p className="mt-2 text-sm text-gray-500">
              Nota autorizada pelo gestor — está na{' '}
              <Link to="/a-pagar" className="font-medium text-blue-600 hover:underline">
                fila a pagar
              </Link>
              {nota.boleto_vencimento
                ? ` com boleto vencendo em ${dataBr(nota.boleto_vencimento)}.`
                : ' (sem vencimento de boleto informado).'}
            </p>
          ) : (
            <p className="mt-2 text-sm text-gray-500">
              Já repassada ao financeiro. Se foi engano, dá pra desfazer — a
              nota volta pra fila a pagar.
            </p>
          )}

          {erroFinanceiro && (
            <div className="mt-4 rounded-2xl border border-red-100 bg-red-50 p-4 text-sm text-red-700">
              {erroFinanceiro}
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            {nota.status === 'autorizada' ? (
              confirmandoFinanceiro ? (
                <>
                  <button
                    type="button"
                    onClick={() => acaoFinanceiro('enviar')}
                    disabled={processandoFinanceiro}
                    className="rounded-full bg-purple-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-purple-700 disabled:cursor-not-allowed disabled:bg-gray-300"
                  >
                    {processandoFinanceiro ? 'Enviando…' : 'Confirmar envio'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmandoFinanceiro(false)}
                    disabled={processandoFinanceiro}
                    className="rounded-full px-4 py-2 text-sm font-medium text-gray-500 transition-colors hover:bg-gray-100"
                  >
                    Cancelar
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmandoFinanceiro(true)}
                  className="rounded-full bg-purple-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-purple-700"
                >
                  💸 Marcar como enviada ao financeiro
                </button>
              )
            ) : (
              <button
                type="button"
                onClick={() => acaoFinanceiro('desfazer')}
                disabled={processandoFinanceiro}
                className="rounded-full border border-gray-200 bg-white px-5 py-2.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {processandoFinanceiro ? 'Desfazendo…' : 'Desfazer envio ao financeiro'}
              </button>
            )}
          </div>
        </div>
      )}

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
