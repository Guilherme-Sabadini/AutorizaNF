// Página PÚBLICA do gestor (rota /a/:token) — aberta pelo link do WhatsApp no
// celular. Mobile-first, sem login. Fluxo: valida o link → (se o gestor tem
// PIN) pede o PIN → mostra a FILA de notas pendentes do gestor → ele
// autoriza/recusa uma a uma. Boleto e vencimento NUNCA aparecem aqui.
import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import {
  ApiError,
  entrarFila,
  obterStatusLink,
  responderNotaPublica,
  urlArquivoPublico,
  type NotaFila,
} from '../lib/api'
import { cnpj, dataBr, dinheiro, TIPO_LABEL } from '../lib/formato'

type Fase = 'carregando' | 'invalido' | 'expirado' | 'substituido' | 'pin' | 'fila'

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
      <footer className="pb-6 text-center text-xs text-gray-400">Uso interno · Setor fiscal</footer>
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
    <div className="animate-fade-in rounded-3xl bg-white p-8 text-center shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
      <p className="text-4xl">{emoji}</p>
      <h2 className="mt-3 text-lg font-semibold text-gray-900">{titulo}</h2>
      {children && <div className="mt-2 text-sm text-gray-500">{children}</div>}
    </div>
  )
}

// Card de uma nota na fila, com os botões de responder (confirmação em 2 passos)
function CartaoNota({
  nota,
  token,
  pin,
  destacada,
  onRespondida,
}: {
  nota: NotaFila
  token: string
  pin: string
  destacada: boolean
  onRespondida: (notaId: string, resultado: 'autorizada' | 'recusada') => void
}) {
  const [etapa, setEtapa] = useState<'resumo' | 'confirmar' | 'recusar'>('resumo')
  const [motivo, setMotivo] = useState('')
  const [enviando, setEnviando] = useState(false)

  async function responder(decisao: 'autorizar' | 'recusar') {
    setEnviando(true)
    try {
      const r = await responderNotaPublica(token, {
        nota_id: nota.nota_id,
        decisao,
        pin: pin || undefined,
        motivo: decisao === 'recusar' ? motivo.trim() : undefined,
      })
      onRespondida(nota.nota_id, r.resultado)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Não foi possível responder. Tente de novo.')
      setEnviando(false)
    }
  }

  const motivoOk = motivo.trim().length >= 10

  return (
    <div
      className={`rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)] ${
        destacada ? 'ring-2 ring-blue-500' : ''
      }`}
    >
      <div className="flex items-center gap-2">
        <span className="inline-block rounded-full bg-blue-100 px-2.5 py-1 text-xs font-medium text-blue-700">
          {TIPO_LABEL[nota.tipo]}
        </span>
        {destacada && (
          <span className="text-xs font-medium text-blue-600">aberta pelo link</span>
        )}
      </div>
      <h2 className="mt-3 text-lg font-semibold leading-snug text-gray-900">
        {nota.emitente_nome ?? '(emitente não informado)'}
      </h2>
      <p className="mt-0.5 text-sm text-gray-500">{cnpj(nota.emitente_cnpj)}</p>

      <div className="mt-4 rounded-2xl bg-gray-50 p-4 text-center">
        <p className="text-xs uppercase tracking-wide text-gray-400">Valor</p>
        <p className="mt-1 text-3xl font-semibold tracking-tight text-gray-900">
          {dinheiro(nota.valor)}
        </p>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3 text-sm">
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

      {nota.tem_pdf && (
        <a
          href={urlArquivoPublico(token, nota.nota_id)}
          target="_blank"
          rel="noreferrer"
          className="mt-4 block rounded-full border border-gray-200 bg-white py-2.5 text-center text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
        >
          📄 Ver a nota (PDF)
        </a>
      )}

      {/* Ações */}
      {etapa === 'resumo' && (
        <div className="mt-4 grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setEtapa('confirmar')}
            className="rounded-full bg-green-600 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-green-700"
          >
            ✅ Autorizar
          </button>
          <button
            type="button"
            onClick={() => setEtapa('recusar')}
            className="rounded-full bg-red-600 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-red-700"
          >
            ❌ Recusar
          </button>
        </div>
      )}

      {etapa === 'confirmar' && (
        <div className="mt-4">
          <p className="text-center text-sm text-gray-600">
            Confirma a autorização de {dinheiro(nota.valor)}?
          </p>
          <div className="mt-3 grid grid-cols-1 gap-2">
            <button
              type="button"
              onClick={() => responder('autorizar')}
              disabled={enviando}
              className="rounded-full bg-green-600 py-3 text-sm font-semibold text-white transition-colors hover:bg-green-700 disabled:bg-gray-300"
            >
              {enviando ? 'Enviando…' : 'Sim, autorizar'}
            </button>
            <button
              type="button"
              onClick={() => setEtapa('resumo')}
              disabled={enviando}
              className="rounded-full py-2 text-sm font-medium text-gray-500 transition-colors hover:bg-gray-100"
            >
              Voltar
            </button>
          </div>
        </div>
      )}

      {etapa === 'recusar' && (
        <div className="mt-4">
          <p className="text-sm font-medium text-gray-800">Por que está recusando?</p>
          <textarea
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            rows={3}
            placeholder="Mínimo de 10 caracteres…"
            className="mt-2 w-full rounded-2xl border border-gray-200 bg-white p-3 text-sm text-gray-800 outline-none placeholder:text-gray-400 focus:border-red-300 focus:ring-2 focus:ring-red-100"
          />
          <div className="mt-2 grid grid-cols-1 gap-2">
            <button
              type="button"
              onClick={() => responder('recusar')}
              disabled={!motivoOk || enviando}
              className="rounded-full bg-red-600 py-3 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-gray-300"
            >
              {enviando ? 'Enviando…' : 'Confirmar recusa'}
            </button>
            <button
              type="button"
              onClick={() => {
                setEtapa('resumo')
                setMotivo('')
              }}
              disabled={enviando}
              className="rounded-full py-2 text-sm font-medium text-gray-500 transition-colors hover:bg-gray-100"
            >
              Voltar
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default function PaginaGestor() {
  const { token } = useParams<{ token: string }>()

  const [fase, setFase] = useState<Fase>('carregando')
  const [gestorNome, setGestorNome] = useState<string | null>(null)

  const [pin, setPin] = useState('')
  const [entrando, setEntrando] = useState(false)
  const [erroPin, setErroPin] = useState<string | null>(null)

  const [pendentes, setPendentes] = useState<NotaFila[]>([])
  const [notaLinkId, setNotaLinkId] = useState<string | null>(null)
  const [respondidas, setRespondidas] = useState(0)

  // Passo 1: valida o link
  useEffect(() => {
    if (!token) {
      setFase('invalido')
      return
    }
    let ativo = true
    obterStatusLink(token)
      .then((status) => {
        if (!ativo) return
        setGestorNome(status.gestor_nome)
        if (status.situacao === 'expirada') return setFase('expirado')
        if (status.situacao === 'invalidada') return setFase('substituido')
        if (status.precisa_pin) {
          setFase('pin')
        } else {
          void abrirFila() // gestor sem PIN: entra direto
        }
      })
      .catch((e: Error) => {
        if (!ativo) return
        setFase(e instanceof ApiError && e.status === 404 ? 'invalido' : 'invalido')
      })
    return () => {
      ativo = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  const abrirFila = useCallback(
    async (pinDigitado?: string) => {
      if (!token) return
      setEntrando(true)
      setErroPin(null)
      try {
        const fila = await entrarFila(token, pinDigitado)
        setGestorNome(fila.gestor_nome)
        setNotaLinkId(fila.nota_link_id)
        setPendentes(fila.pendentes)
        setFase('fila')
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          setErroPin('PIN incorreto. Confira e tente de novo.')
        } else {
          setErroPin((e as Error).message)
        }
      } finally {
        setEntrando(false)
      }
    },
    [token],
  )

  function aoResponder(notaId: string, resultado: 'autorizada' | 'recusada') {
    setPendentes((atual) => atual.filter((n) => n.nota_id !== notaId))
    setRespondidas((n) => n + 1)
    toast.success(resultado === 'autorizada' ? 'Nota autorizada!' : 'Nota recusada.')
  }

  // ---- Render por fase ----

  if (fase === 'carregando') {
    return (
      <Moldura>
        <div className="flex justify-center py-16">
          <div className="h-9 w-9 animate-spin rounded-full border-[3px] border-blue-200 border-t-blue-600" />
        </div>
      </Moldura>
    )
  }

  if (fase === 'invalido') {
    return (
      <Moldura>
        <CartaoMensagem emoji="🔒" titulo="Link inválido">
          Este link não existe ou foi digitado errado. Confira a mensagem recebida ou
          peça um novo link ao setor fiscal.
        </CartaoMensagem>
      </Moldura>
    )
  }

  if (fase === 'expirado') {
    return (
      <Moldura>
        <CartaoMensagem emoji="⏰" titulo="Este link expirou">
          Por segurança, o link vale por 7 dias. Peça ao setor fiscal para reenviar.
        </CartaoMensagem>
      </Moldura>
    )
  }

  if (fase === 'substituido') {
    return (
      <Moldura>
        <CartaoMensagem emoji="🔄" titulo="Link substituído">
          Um link mais novo foi gerado. Use o link mais recente que você recebeu no
          WhatsApp.
        </CartaoMensagem>
      </Moldura>
    )
  }

  if (fase === 'pin') {
    return (
      <Moldura>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void abrirFila(pin)
          }}
          className="animate-fade-in rounded-3xl bg-white p-8 shadow-[0_8px_30px_rgba(0,0,0,0.06)]"
        >
          <p className="text-center text-4xl">🔑</p>
          <h2 className="mt-3 text-center text-lg font-semibold text-gray-900">
            {gestorNome ? `Olá, ${gestorNome}!` : 'Área do gestor'}
          </h2>
          <p className="mt-1 text-center text-sm text-gray-500">
            Digite seu PIN para ver as notas que precisam da sua autorização.
          </p>
          <input
            type="password"
            inputMode="numeric"
            autoFocus
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="••••"
            className="mt-5 w-full rounded-2xl border border-gray-200 bg-gray-50 px-4 py-3 text-center text-2xl tracking-[0.4em] text-gray-900 outline-none focus:border-blue-400 focus:bg-white focus:ring-2 focus:ring-blue-100"
          />
          {erroPin && <p className="mt-3 text-center text-sm text-red-600">{erroPin}</p>}
          <button
            type="submit"
            disabled={entrando || pin.length < 4}
            className="btn-primary mt-5 w-full"
          >
            {entrando ? 'Entrando…' : 'Entrar'}
          </button>
        </form>
      </Moldura>
    )
  }

  // fase === 'fila'
  if (pendentes.length === 0) {
    return (
      <Moldura>
        <CartaoMensagem emoji="✅" titulo={respondidas > 0 ? 'Tudo respondido!' : 'Nada pendente'}>
          {respondidas > 0
            ? 'Você respondeu todas as notas. Pode fechar esta página — o setor fiscal já foi informado.'
            : 'Não há notas aguardando sua autorização no momento.'}
        </CartaoMensagem>
      </Moldura>
    )
  }

  return (
    <Moldura>
      <div className="space-y-4">
        <p className="px-1 text-sm text-gray-500">
          {gestorNome && (
            <>
              Olá, <span className="font-medium text-gray-800">{gestorNome}</span>!{' '}
            </>
          )}
          Você tem{' '}
          <span className="font-medium text-gray-800">
            {pendentes.length} nota{pendentes.length > 1 ? 's' : ''}
          </span>{' '}
          pra revisar.
        </p>
        {pendentes.map((nota) => (
          <CartaoNota
            key={nota.nota_id}
            nota={nota}
            token={token!}
            pin={pin}
            destacada={nota.nota_id === notaLinkId}
            onRespondida={aoResponder}
          />
        ))}
      </div>
    </Moldura>
  )
}
