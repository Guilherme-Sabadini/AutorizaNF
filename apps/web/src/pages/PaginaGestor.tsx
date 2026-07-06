// Página PÚBLICA do gestor (rota /a/:token) — aberta pelo link do WhatsApp
// no celular. Mobile-first, sem login: só o token dá acesso.
// Regras (seção 7.2 da especificação): resumo da nota com valor em destaque,
// Autorizar/Recusar com confirmação em duas etapas, recusa exige motivo
// (mínimo 10 caracteres), boleto e vencimento NUNCA aparecem aqui.
import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import {
  ApiError,
  obterLinkPublico,
  responderLinkPublico,
  urlArquivoPublico,
  type RespostaPublico,
} from '../lib/api'
import { cnpj, dataBr, dinheiro, TIPO_LABEL } from '../lib/formato'

type Etapa =
  | { qual: 'resumo' }
  | { qual: 'confirmar-autorizacao' }
  | { qual: 'recusar' }
  | { qual: 'enviando'; decisao: 'autorizar' | 'recusar' }
  | { qual: 'sucesso'; resultado: 'autorizada' | 'recusada' }

function Moldura({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-gray-100 font-sans antialiased">
      <header className="bg-white px-5 pb-4 pt-6 text-center shadow-sm">
        <img src="/blue-logo.png" alt="Blue" className="mx-auto mb-2 h-10 w-auto object-contain" />
        <p className="text-xs font-medium uppercase tracking-widest text-gray-400">
          Barbieri Transportes
        </p>
        <h1 className="mt-1 text-lg font-semibold tracking-tight text-gray-900">
          Autorização de Nota Fiscal
        </h1>
      </header>
      <main className="mx-auto w-full max-w-md flex-1 px-4 py-6">{children}</main>
      <footer className="pb-6 text-center text-xs text-gray-400">
        Uso interno · Setor fiscal
      </footer>
    </div>
  )
}

function CartaoMensagem({
  emoji,
  titulo,
  children,
}: {
  emoji: string
  titulo: string
  children?: React.ReactNode
}) {
  return (
    <div className="rounded-3xl bg-white p-8 text-center shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
      <p className="text-4xl">{emoji}</p>
      <h2 className="mt-3 text-lg font-semibold text-gray-900">{titulo}</h2>
      {children && <div className="mt-2 text-sm text-gray-500">{children}</div>}
    </div>
  )
}

export default function PaginaGestor() {
  const { token } = useParams<{ token: string }>()

  const [dados, setDados] = useState<RespostaPublico | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [linkInvalido, setLinkInvalido] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const [etapa, setEtapa] = useState<Etapa>({ qual: 'resumo' })
  const [motivo, setMotivo] = useState('')
  const [erroResposta, setErroResposta] = useState<string | null>(null)

  useEffect(() => {
    if (!token) return
    let ativo = true
    obterLinkPublico(token)
      .then((resposta) => {
        if (ativo) setDados(resposta)
      })
      .catch((e: Error) => {
        if (!ativo) return
        if (e instanceof ApiError && e.status === 404) {
          setLinkInvalido(true)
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
  }, [token])

  async function responder(decisao: 'autorizar' | 'recusar') {
    if (!token) return
    setErroResposta(null)
    setEtapa({ qual: 'enviando', decisao })
    try {
      const resposta = await responderLinkPublico(
        token,
        decisao,
        decisao === 'recusar' ? motivo.trim() : undefined,
      )
      setEtapa({ qual: 'sucesso', resultado: resposta.resultado })
    } catch (e) {
      setErroResposta((e as Error).message)
      setEtapa(decisao === 'recusar' ? { qual: 'recusar' } : { qual: 'resumo' })
    }
  }

  // ---- Estados terminais ----

  if (carregando) {
    return (
      <Moldura>
        <div className="flex justify-center py-16">
          <div className="h-9 w-9 animate-spin rounded-full border-[3px] border-blue-200 border-t-blue-600" />
        </div>
      </Moldura>
    )
  }

  if (linkInvalido || !token) {
    return (
      <Moldura>
        <CartaoMensagem emoji="🔒" titulo="Link inválido">
          Este link não existe ou foi digitado errado. Confira a mensagem
          recebida ou peça um novo link ao setor fiscal.
        </CartaoMensagem>
      </Moldura>
    )
  }

  if (erro || !dados) {
    return (
      <Moldura>
        <CartaoMensagem emoji="⚠️" titulo="Algo deu errado">
          {erro ?? 'Não foi possível carregar a autorização.'} Tente abrir o
          link de novo em instantes.
        </CartaoMensagem>
      </Moldura>
    )
  }

  if (dados.situacao === 'expirada') {
    return (
      <Moldura>
        <CartaoMensagem emoji="⏰" titulo="Este link expirou">
          Por segurança, o link vale por 7 dias. Peça ao setor fiscal para
          reenviar a autorização.
        </CartaoMensagem>
      </Moldura>
    )
  }

  if (dados.situacao === 'invalidada') {
    return (
      <Moldura>
        <CartaoMensagem emoji="🔄" titulo="Link substituído">
          Um link mais novo foi gerado para esta nota. Use o link mais recente
          que você recebeu no WhatsApp.
        </CartaoMensagem>
      </Moldura>
    )
  }

  if (etapa.qual === 'sucesso') {
    const autorizou = etapa.resultado === 'autorizada'
    return (
      <Moldura>
        <CartaoMensagem
          emoji={autorizou ? '✅' : '❌'}
          titulo={autorizou ? 'Nota autorizada!' : 'Nota recusada'}
        >
          Sua resposta foi registrada. Pode fechar esta página — o setor fiscal
          já foi informado.
        </CartaoMensagem>
      </Moldura>
    )
  }

  if (dados.situacao === 'respondida') {
    const resultado = dados.resultado
    return (
      <Moldura>
        <CartaoMensagem
          emoji={resultado?.status === 'autorizada' ? '✅' : '❌'}
          titulo="Esta autorização já foi respondida"
        >
          <p>
            Resultado:{' '}
            <strong>
              {resultado?.status === 'autorizada' ? 'Autorizada' : 'Recusada'}
            </strong>
            {resultado?.respondida_em
              ? ` em ${dataBr(resultado.respondida_em)}`
              : ''}
            .
          </p>
          {resultado?.status === 'recusada' && resultado.motivo_recusa && (
            <p className="mt-2">Motivo: “{resultado.motivo_recusa}”</p>
          )}
        </CartaoMensagem>
      </Moldura>
    )
  }

  // ---- Link ativo: resumo + resposta ----

  const nota = dados.nota
  const enviando = etapa.qual === 'enviando'
  const motivoOk = motivo.trim().length >= 10

  return (
    <Moldura>
      <div className="space-y-4">
        {dados.gestor_nome && (
          <p className="px-1 text-sm text-gray-500">
            Olá, <span className="font-medium text-gray-800">{dados.gestor_nome}</span>!
            Revise a nota abaixo e responda.
          </p>
        )}

        {/* Resumo da nota */}
        <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
          <span className="inline-block rounded-full bg-blue-100 px-2.5 py-1 text-xs font-medium text-blue-700">
            {TIPO_LABEL[nota.tipo]}
          </span>
          <h2 className="mt-3 text-lg font-semibold leading-snug text-gray-900">
            {nota.emitente_nome ?? '(emitente não informado)'}
          </h2>
          <p className="mt-0.5 text-sm text-gray-500">{cnpj(nota.emitente_cnpj)}</p>

          <div className="mt-5 rounded-2xl bg-gray-50 p-4 text-center">
            <p className="text-xs uppercase tracking-wide text-gray-400">Valor</p>
            <p className="mt-1 text-3xl font-semibold tracking-tight text-gray-900">
              {dinheiro(nota.valor)}
            </p>
          </div>

          <dl className="mt-5 grid grid-cols-2 gap-x-3 gap-y-3 text-sm">
            <div>
              <dt className="text-xs text-gray-400">Número / Série</dt>
              <dd className="mt-0.5 text-gray-800">
                {nota.numero ?? '—'}
                {nota.serie ? ` / ${nota.serie}` : ''}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-gray-400">Emissão</dt>
              <dd className="mt-0.5 text-gray-800">{dataBr(nota.data_emissao)}</dd>
            </div>
            {nota.uf_emitente && (
              <div>
                <dt className="text-xs text-gray-400">UF do emitente</dt>
                <dd className="mt-0.5 text-gray-800">{nota.uf_emitente}</dd>
              </div>
            )}
            {nota.natureza_operacao && (
              <div className="col-span-2">
                <dt className="text-xs text-gray-400">Natureza da operação</dt>
                <dd className="mt-0.5 text-gray-800">{nota.natureza_operacao}</dd>
              </div>
            )}
          </dl>

          {dados.tem_pdf && (
            <a
              href={urlArquivoPublico(token)}
              target="_blank"
              rel="noreferrer"
              className="mt-5 block rounded-full border border-gray-200 bg-white py-2.5 text-center text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
            >
              📄 Ver a nota (PDF)
            </a>
          )}
        </div>

        {erroResposta && (
          <div className="rounded-2xl border border-red-100 bg-red-50 p-4 text-sm text-red-700">
            {erroResposta}
          </div>
        )}

        {/* Resposta — confirmação em duas etapas contra toque acidental */}
        {etapa.qual === 'resumo' && (
          <div className="grid grid-cols-1 gap-3">
            <button
              type="button"
              onClick={() => setEtapa({ qual: 'confirmar-autorizacao' })}
              className="rounded-full bg-green-600 py-4 text-base font-semibold text-white shadow-sm transition-colors hover:bg-green-700 active:bg-green-800"
            >
              ✅ Autorizar
            </button>
            <button
              type="button"
              onClick={() => setEtapa({ qual: 'recusar' })}
              className="rounded-full bg-red-600 py-4 text-base font-semibold text-white shadow-sm transition-colors hover:bg-red-700 active:bg-red-800"
            >
              ❌ Recusar
            </button>
            <p className="text-center text-xs text-gray-400">
              Link válido até {dataBr(dados.expira_em)} · uso único
            </p>
          </div>
        )}

        {etapa.qual === 'confirmar-autorizacao' && (
          <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
            <h3 className="text-center text-base font-semibold text-gray-900">
              Confirmar a autorização?
            </h3>
            <p className="mt-1 text-center text-sm text-gray-500">
              A nota de {dinheiro(nota.valor)} de{' '}
              {nota.emitente_nome ?? 'emitente não informado'} será liberada
              para pagamento.
            </p>
            <div className="mt-5 grid grid-cols-1 gap-3">
              <button
                type="button"
                onClick={() => responder('autorizar')}
                className="rounded-full bg-green-600 py-4 text-base font-semibold text-white shadow-sm transition-colors hover:bg-green-700"
              >
                Sim, autorizar
              </button>
              <button
                type="button"
                onClick={() => setEtapa({ qual: 'resumo' })}
                className="rounded-full py-3 text-sm font-medium text-gray-500 transition-colors hover:bg-gray-100"
              >
                Voltar
              </button>
            </div>
          </div>
        )}

        {etapa.qual === 'recusar' && (
          <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
            <h3 className="text-base font-semibold text-gray-900">
              Por que a nota está sendo recusada?
            </h3>
            <p className="mt-1 text-sm text-gray-500">
              O motivo é obrigatório e será registrado (mínimo de 10
              caracteres).
            </p>
            <textarea
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              rows={4}
              placeholder="Ex.: serviço não foi concluído, valor diferente do combinado…"
              className="mt-4 w-full rounded-2xl border border-gray-200 bg-white p-4 text-sm text-gray-800 shadow-sm outline-none placeholder:text-gray-400 focus:border-red-300 focus:ring-2 focus:ring-red-100"
            />
            <div className="mt-4 grid grid-cols-1 gap-3">
              <button
                type="button"
                onClick={() => responder('recusar')}
                disabled={!motivoOk}
                className="rounded-full bg-red-600 py-4 text-base font-semibold text-white shadow-sm transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-gray-300"
              >
                Confirmar recusa
              </button>
              <button
                type="button"
                onClick={() => {
                  setEtapa({ qual: 'resumo' })
                  setErroResposta(null)
                }}
                className="rounded-full py-3 text-sm font-medium text-gray-500 transition-colors hover:bg-gray-100"
              >
                Voltar
              </button>
            </div>
          </div>
        )}

        {enviando && (
          <div className="flex justify-center py-4">
            <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-blue-200 border-t-blue-600" />
          </div>
        )}
      </div>
    </Moldura>
  )
}
