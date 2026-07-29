// Página PÚBLICA do gestor (rota /a/:token) — aberta pelo link do WhatsApp no
// celular. Mobile-first, sem login. Fluxo: valida o link → (se o gestor tem
// PIN) pede o PIN → mostra a FILA de notas pendentes do gestor → ele
// autoriza/recusa uma a uma. Boleto e vencimento NUNCA aparecem aqui.
import {
  Alarm,
  ArrowsClockwise,
  Backspace,
  CellSignalHigh,
  CheckCircle,
  ClipboardText,
  FileText,
  Key,
  Keyboard,
  Lock,
  Microphone,
  NotePencil,
  Package,
  Paperclip,
  StopCircle,
  Warning,
  XCircle,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { toast } from 'sonner'
import NaoEMinha from '../components/NaoEMinha'
import {
  anexarGestor,
  ApiError,
  editarPlacaPublica,
  entrarFila,
  naoEMinha,
  obterStatusLink,
  responderNotaPublica,
  transcreverAudioPublico,
  urlAnexoPublico,
  urlArquivoPublico,
  type NotaFila,
} from '../lib/api'
import { cnpj, dataBr, dinheiro, TIPO_LABEL } from '../lib/formato'
import SecaoAnexoPublico from '../components/SecaoAnexoPublico'

type Fase =
  | 'carregando'
  | 'invalido'
  | 'erro_conexao'
  | 'expirado'
  | 'substituido'
  | 'pin'
  | 'fila'

function Moldura({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--fundo-sutil-2)] font-sans antialiased">
      <header className="bg-[var(--fundo-elevado)] px-5 pb-4 pt-6 text-center shadow-sm">
        <img src="/blue-logo.png" alt="Blue" className="mx-auto mb-2 h-10 w-auto object-contain" />
        <p className="text-xs font-medium uppercase tracking-widest text-[var(--texto-2)]">
          Barbieri Transportes
        </p>
        <h1 className="mt-1 text-lg font-semibold tracking-tight text-[var(--texto)]">
          Autorização de Nota Fiscal
        </h1>
      </header>
      <main className="mx-auto w-full max-w-md flex-1 px-4 py-6">{children}</main>
      <footer className="pb-6 text-center text-xs text-[var(--texto-2)]">Uso interno · Setor fiscal</footer>
    </div>
  )
}

function CartaoMensagem({
  Icone,
  titulo,
  children,
  cor,
}: {
  Icone: typeof CheckCircle
  titulo: string
  children?: React.ReactNode
  /** classe de cor do ícone (o padrão é o cinza do texto secundário) */
  cor?: string
}) {
  return (
    <div className="animate-fade-in card p-8 text-center">
      <p className={`text-4xl ${cor ?? 'text-[var(--texto-2)]'}`}>
        <Icone className="mx-auto" weight="light" />
      </p>
      <h2 className="mt-3 text-lg font-semibold text-[var(--texto)]">{titulo}</h2>
      {children && <div className="mt-2 text-sm text-[var(--texto-2)]">{children}</div>}
    </div>
  )
}

// Tela cheia de feedback (autorizada/recusada), mostrada por alguns segundos
// antes de avançar sozinho pra próxima nota da fila.
function CartaoResultado({ resultado }: { resultado: 'autorizada' | 'recusada' }) {
  const autorizada = resultado === 'autorizada'
  return (
    <div className="animate-fade-in card p-10 text-center">
      <p className={`text-6xl ${autorizada ? 'text-green-600' : 'text-red-600'}`}>
        {autorizada ? (
          <CheckCircle className="mx-auto" weight="fill" />
        ) : (
          <XCircle className="mx-auto" weight="fill" />
        )}
      </p>
      <h2 className="mt-4 text-xl font-semibold text-[var(--texto)]">
        {autorizada ? 'Nota autorizada!' : 'Nota recusada.'}
      </h2>
    </div>
  )
}

// ---- Voz DESLIGADA por padrão (29/07/2026, decisão do Guilherme) ----
// 3 semanas em produção, ZERO gravações — os aprovadores preferem escrever.
// Com 'texto' aqui, o passo "Gravar ou Escrever?" some e o campo de texto abre
// direto (um toque a MENOS). Pra RELIGAR a voz: troque pra 'escolha' — todo o
// pipeline (gravador, Whisper, R2, player do admin) continua vivo abaixo.
const MODO_RESPOSTA_INICIAL: 'escolha' | 'texto' = 'texto'

// ---- Gravador de voz (Etapa C2) ----
// Grava → sobe pro Worker (R2 + Whisper) → o gestor CONFERE a transcrição em
// fonte grande e só então confirma. Qualquer falha (navegador sem
// MediaRecorder, microfone negado, upload/transcrição falhou) cai
// AUTOMATICAMENTE pro campo de texto — nunca um beco sem saída.
const LIMITE_GRAVACAO_S = 90

function tipoAudioSuportado(): string | null {
  if (typeof MediaRecorder === 'undefined') return null
  // iOS Safari não grava webm — testa o que o aparelho REALMENTE suporta
  const candidatos = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
  for (const tipo of candidatos) {
    try {
      if (MediaRecorder.isTypeSupported(tipo)) return tipo
    } catch {
      // navegador estranho: tenta o próximo
    }
  }
  return null
}

function GravadorAudio({
  transcrever,
  aoConfirmar,
  aoEscrever,
  rotuloConfirmar,
  corConfirmar,
  enviando,
  minimoCaracteres = 0,
}: {
  /** Sobe o blob e devolve a transcrição + a chave do áudio no R2 */
  transcrever: (audio: Blob) => Promise<{ transcricao: string; audio_key: string }>
  /** Gestor confirmou a transcrição — o pai grava a decisão */
  aoConfirmar: (texto: string, audioKey: string) => void
  /** Cair/optar pelo texto (prefill = transcrição, quando houver) */
  aoEscrever: (prefill?: string) => void
  rotuloConfirmar: string
  corConfirmar: 'red' | 'green'
  /** true enquanto o pai está gravando a decisão no servidor */
  enviando: boolean
  minimoCaracteres?: number
}) {
  const [fase, setFase] = useState<'gravando' | 'transcrevendo' | 'conferir'>('gravando')
  const [segundos, setSegundos] = useState(0)
  const [transcricao, setTranscricao] = useState('')
  const [audioKey, setAudioKey] = useState('')
  const gravadorRef = useRef<MediaRecorder | null>(null)
  const timerRef = useRef<number | null>(null)

  function pararTimer() {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
  }

  const iniciar = useCallback(async () => {
    const tipo = tipoAudioSuportado()
    if (!tipo || !navigator.mediaDevices?.getUserMedia) {
      toast.error('Este aparelho não permite gravar áudio aqui — escreva, por favor.')
      aoEscrever()
      return
    }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      toast.error('Sem acesso ao microfone — escreva, por favor.')
      aoEscrever()
      return
    }

    const pedacos: Blob[] = []
    const gravador = new MediaRecorder(stream, { mimeType: tipo })
    gravadorRef.current = gravador
    gravador.ondataavailable = (e) => {
      if (e.data.size > 0) pedacos.push(e.data)
    }
    gravador.onstop = () => {
      stream.getTracks().forEach((t) => t.stop())
      const blob = new Blob(pedacos, { type: tipo })
      setFase('transcrevendo')
      transcrever(blob)
        .then((r) => {
          setTranscricao(r.transcricao)
          setAudioKey(r.audio_key)
          setFase('conferir')
        })
        .catch((e) => {
          toast.error(
            e instanceof ApiError ? e.message : 'Não deu pra enviar o áudio — escreva, por favor.',
          )
          aoEscrever()
        })
    }

    gravador.start()
    setSegundos(0)
    setFase('gravando')
    timerRef.current = window.setInterval(() => {
      setSegundos((s) => {
        if (s + 1 >= LIMITE_GRAVACAO_S) {
          // limite de 90s: para sozinho e segue pra transcrição
          pararTimer()
          const g = gravadorRef.current
          if (g && g.state !== 'inactive') g.stop()
        }
        return s + 1
      })
    }, 1000)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Começa a gravar assim que o componente aparece (o toque no "🎤 Gravar" que
  // abriu esta tela é o gesto do usuário; getUserMedia pede a permissão).
  useEffect(() => {
    void iniciar()
    // Saiu da tela no meio? Encerra timer e microfone.
    return () => {
      pararTimer()
      const g = gravadorRef.current
      if (g && g.state !== 'inactive') {
        try {
          g.stream.getTracks().forEach((t) => t.stop())
          g.stop()
        } catch {
          // gravador já parado
        }
      }
    }
  }, [iniciar])

  function pararGravacao() {
    pararTimer()
    const g = gravadorRef.current
    if (g && g.state !== 'inactive') g.stop()
  }

  const minutos = Math.floor(segundos / 60)
  const cronometro = `${minutos}:${String(segundos % 60).padStart(2, '0')}`
  const confirmarOk = transcricao.trim().length >= minimoCaracteres
  const corBotao =
    corConfirmar === 'red' ? 'bg-red-600 hover:bg-red-700' : 'bg-green-600 hover:bg-green-700'

  if (fase === 'gravando') {
    return (
      <div className="mt-3 rounded-2xl bg-[var(--fundo-sutil)] p-5 text-center">
        <div className="flex items-center justify-center gap-3">
          <span className="h-4 w-4 animate-pulse rounded-full bg-red-600" />
          <span className="text-3xl font-semibold tabular-nums text-[var(--texto)]">{cronometro}</span>
          <span className="text-sm text-[var(--texto-2)]">/ 1:30</span>
        </div>
        <p className="mt-2 text-sm text-[var(--texto-medio)]">Gravando… fale o motivo com calma.</p>
        <button
          type="button"
          onClick={pararGravacao}
          className="mt-4 flex min-h-16 w-full items-center justify-center rounded-full bg-[var(--acao-forte)] text-base font-semibold text-white transition-colors hover:bg-[var(--acao-forte-hover)]"
        >
          <StopCircle className="inline align-[-0.15em]" /> Parar e revisar
        </button>
        <button
          type="button"
          onClick={() => aoEscrever()}
          className="mt-2 flex min-h-11 w-full items-center justify-center text-sm font-medium text-[var(--texto-2)] hover:underline"
        >
          Prefiro escrever
        </button>
      </div>
    )
  }

  if (fase === 'transcrevendo') {
    return (
      <div className="mt-3 rounded-2xl bg-[var(--fundo-sutil)] p-6 text-center">
        <div className="mx-auto h-8 w-8 animate-spin rounded-full border-[3px] border-blue-200 border-t-blue-600" />
        <p className="mt-3 text-sm font-medium text-[var(--texto-medio)]">Entendendo o áudio…</p>
      </div>
    )
  }

  // fase === 'conferir'
  return (
    <div className="mt-3">
      <p className="text-sm font-medium text-[var(--texto)]">Foi isso que você disse?</p>
      <p className="mt-2 rounded-2xl bg-[var(--fundo-sutil)] p-4 text-lg leading-relaxed text-[var(--texto)]">
        “{transcricao}”
      </p>
      {!confirmarOk && (
        <p className="mt-2 text-sm text-amber-700">
          O motivo ficou muito curto — grave de novo ou escreva.
        </p>
      )}
      <div className="mt-3 grid grid-cols-1 gap-2">
        <button
          type="button"
          onClick={() => aoConfirmar(transcricao, audioKey)}
          disabled={!confirmarOk || enviando}
          className={`flex min-h-16 items-center justify-center rounded-full text-base font-semibold text-white transition-colors disabled:cursor-not-allowed disabled:bg-[var(--desabilitado)] ${corBotao}`}
        >
          {enviando ? 'Enviando…' : rotuloConfirmar}
        </button>
        <button
          type="button"
          onClick={() => void iniciar()}
          disabled={enviando}
          className="flex min-h-16 items-center justify-center rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] text-base font-semibold text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)]"
        >
          <Microphone className="inline align-[-0.15em]" /> Gravar de novo
        </button>
        <button
          type="button"
          onClick={() => aoEscrever(transcricao)}
          disabled={enviando}
          className="flex min-h-11 w-full items-center justify-center text-sm font-medium text-[var(--texto-2)] hover:underline"
        >
          <Keyboard className="inline align-[-0.15em]" /> Prefiro escrever (dá pra corrigir o texto)
        </button>
      </div>
    </div>
  )
}

// Card de uma nota na fila, com os botões de responder (confirmação em 2 passos)
function CartaoNota({
  nota,
  token,
  pin,
  acessoArquivos,
  destacada,
  aprovadores,
  onRespondida,
  onPlacaAtualizada,
  onNovoAcesso,
  onDevolvida,
}: {
  nota: NotaFila
  token: string
  pin: string
  acessoArquivos: string | null
  destacada: boolean
  /** Item 5: pra quem ele pode redirecionar ("não é minha") */
  aprovadores: { id: string; nome: string }[]
  onRespondida: (notaId: string, resultado: 'autorizada' | 'recusada') => void
  onPlacaAtualizada: (notaId: string, novaPlaca: string) => void
  /** D3: o responder devolve um passe de arquivos RENOVADO */
  onNovoAcesso: (acesso: string) => void
  /** Item 5: a nota saiu da fila dele (foi redirecionada ou devolvida) */
  onDevolvida: (notaId: string, mensagem: string) => void
}) {
  const [etapa, setEtapa] = useState<'resumo' | 'confirmar' | 'recusar' | 'ressalva'>('resumo')
  // Como o motivo/observação chega: 'escolha' (🎤 ou ⌨️), 'voz' ou 'texto'
  const [modoMotivo, setModoMotivo] = useState<'escolha' | 'voz' | 'texto'>(MODO_RESPOSTA_INICIAL)
  const [modoRessalva, setModoRessalva] = useState<'escolha' | 'voz' | 'texto'>(MODO_RESPOSTA_INICIAL)
  const [motivo, setMotivo] = useState('')
  const [ressalvaTexto, setRessalvaTexto] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [placaEdicao, setPlacaEdicao] = useState('')
  const [salvandoPlaca, setSalvandoPlaca] = useState(false)
  const [mostrarTodosItens, setMostrarTodosItens] = useState(false)
  // Códigos de estoque (Etapa 5) — digitados por item (chave = índice
  // original do item) ou um código único quando a nota não tem itens.
  // Tudo opcional: dá pra aprovar preenchendo só alguns (ou nenhum).
  const [codigos, setCodigos] = useState<Record<number, string>>({})
  const [codigoGeral, setCodigoGeral] = useState('')

  async function responder(
    decisao: 'autorizar' | 'recusar',
    extras?: { motivo?: string; ressalva?: string; audio_key?: string },
  ) {
    setEnviando(true)
    try {
      // Códigos de estoque só viajam na AUTORIZAÇÃO de nota com a flag ligada
      const codigosPreenchidos =
        decisao === 'autorizar' && nota.pede_estoque
          ? nota.itens
              .filter((item) => (codigos[item.indice] ?? '').trim() !== '')
              .map((item) => ({ indice: item.indice, codigo: codigos[item.indice].trim() }))
          : []
      const geral =
        decisao === 'autorizar' && nota.pede_estoque && nota.itens.length === 0
          ? codigoGeral.trim()
          : ''

      const r = await responderNotaPublica(token, {
        nota_id: nota.nota_id,
        decisao,
        pin: pin || undefined,
        motivo: extras?.motivo?.trim() || undefined,
        ressalva: extras?.ressalva?.trim() || undefined,
        audio_key: extras?.audio_key || undefined,
        codigos: codigosPreenchidos.length > 0 ? codigosPreenchidos : undefined,
        codigo_geral: geral !== '' ? geral : undefined,
      })
      if (r.acesso_arquivos) onNovoAcesso(r.acesso_arquivos)
      onRespondida(nota.nota_id, r.resultado)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Não foi possível responder. Tente de novo.')
      setEnviando(false)
    }
  }

  function transcrever(audio: Blob) {
    return transcreverAudioPublico(token, {
      nota_id: nota.nota_id,
      audio,
      pin: pin || undefined,
    })
  }

  async function salvarPlaca() {
    setSalvandoPlaca(true)
    try {
      const r = await editarPlacaPublica(token, {
        nota_id: nota.nota_id,
        placa: placaEdicao.trim(),
        pin: pin || undefined,
      })
      onPlacaAtualizada(nota.nota_id, r.placa)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Não foi possível salvar a placa. Tente de novo.')
    } finally {
      setSalvandoPlaca(false)
    }
  }

  const motivoOk = motivo.trim().length >= 10

  return (
    <div
      className={`card p-6 ${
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
      {nota.alerta_recusa && (
        <div className="mt-3 rounded-2xl border border-orange-200 bg-orange-50 p-4">
          <p className="text-sm font-semibold text-orange-900">
            <Warning className="inline align-[-0.15em]" /> Uma nota parecida deste fornecedor já foi recusada
            {nota.alerta_recusa.data ? ` em ${dataBr(nota.alerta_recusa.data)}` : ''}.
          </p>
          {nota.alerta_recusa.motivo && (
            <p className="mt-1 text-sm text-orange-800">
              Motivo: “{nota.alerta_recusa.motivo}”
            </p>
          )}
        </div>
      )}
      {/* Resumo da IA em destaque no topo — é a frase que o gestor lê pra
          decidir (Etapa A2/B2). Quando ainda não existe, o emitente e o valor
          abaixo (ambos grandes) já dão o essencial, então não mostramos nada. */}
      {nota.resumo_ia && (
        <p className="mt-3 rounded-2xl bg-blue-50 p-4 text-base leading-relaxed text-[var(--texto)]">
          {nota.resumo_ia}
        </p>
      )}
      <h2 className="mt-3 text-lg font-semibold leading-snug text-[var(--texto)]">
        {nota.emitente_nome ?? '(emitente não informado)'}
      </h2>
      <p className="mt-0.5 text-sm text-[var(--texto-2)]">{cnpj(nota.emitente_cnpj)}</p>

      <div className="mt-4 rounded-2xl bg-[var(--fundo-sutil)] p-4 text-center">
        <p className="text-xs uppercase tracking-wide text-[var(--texto-2)]">Valor</p>
        <p className="mt-1 text-3xl font-semibold tracking-tight text-[var(--texto)]">
          {dinheiro(nota.valor)}
        </p>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3 text-sm">
        <div>
          <dt className="text-xs text-[var(--texto-2)]">Número / Série</dt>
          <dd className="mt-0.5 text-[var(--texto)]">
            {nota.numero ?? '—'}
            {nota.serie ? ` / ${nota.serie}` : ''}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--texto-2)]">Emissão</dt>
          <dd className="mt-0.5 text-[var(--texto)]">{dataBr(nota.data_emissao)}</dd>
        </div>
        {nota.uf_emitente && (
          <div>
            <dt className="text-xs text-[var(--texto-2)]">UF do emitente</dt>
            <dd className="mt-0.5 text-[var(--texto)]">{nota.uf_emitente}</dd>
          </div>
        )}
        {nota.placas.length > 0 && (
          <div>
            <dt className="text-xs text-[var(--texto-2)]">
              {nota.placas.length > 1 ? 'Placas' : 'Placa'}
            </dt>
            <dd className="mt-0.5 font-mono text-[var(--texto)]">{nota.placas.join(' · ')}</dd>
          </div>
        )}
        {nota.natureza_operacao && (
          <div className="col-span-2">
            <dt className="text-xs text-[var(--texto-2)]">Natureza da operação</dt>
            <dd className="mt-0.5 text-[var(--texto)]">{nota.natureza_operacao}</dd>
          </div>
        )}
      </dl>

      {nota.placa_ausente && (
        <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-sm font-medium text-amber-800">
            <Warning className="inline align-[-0.15em]" /> Falta a placa do veículo
          </p>
          <div className="mt-2 flex gap-2">
            <input
              value={placaEdicao}
              onChange={(e) => setPlacaEdicao(e.target.value.toUpperCase())}
              placeholder="ABC1D23"
              maxLength={8}
              className="campo h-11 flex-1 font-mono uppercase"
            />
            <button
              type="button"
              disabled={salvandoPlaca || placaEdicao.trim() === ''}
              onClick={salvarPlaca}
              className="btn-primary px-4"
            >
              {salvandoPlaca ? 'Salvando…' : 'Salvar'}
            </button>
          </div>
        </div>
      )}

      {/* Itens: com a flag de estoque (Etapa 5) cada item ganha o campo de
          CÓDIGO (grande, mobile, opcional); sem a flag, a lista compacta */}
      {nota.itens.length > 0 && nota.pede_estoque ? (
        <div className="mt-4 rounded-2xl border border-blue-100 bg-blue-50/50 p-4">
          <p className="text-sm font-semibold text-[var(--texto)]">
            <Package className="inline align-[-0.15em]" /> Códigos de estoque
          </p>
          <p className="mt-0.5 text-xs text-[var(--texto-2)]">
            Digite o código de cada item (opcional — pode aprovar preenchendo só alguns).
          </p>
          <ul className="mt-3 space-y-3">
            {nota.itens.map((item) => (
              <li key={item.indice}>
                <div className="flex items-baseline justify-between gap-3 text-sm text-[var(--texto-medio)]">
                  <span className="min-w-0">{item.descricao}</span>
                  {item.valor !== null && (
                    <span className="shrink-0 font-medium">{dinheiro(item.valor)}</span>
                  )}
                </div>
                <input
                  value={codigos[item.indice] ?? ''}
                  onChange={(e) =>
                    setCodigos((atual) => ({ ...atual, [item.indice]: e.target.value }))
                  }
                  placeholder="Código (ex.: 4512 ou FILTRO-AR-889)"
                  maxLength={40}
                  className="campo mt-1.5 h-12 w-full font-mono"
                />
              </li>
            ))}
          </ul>
        </div>
      ) : nota.itens.length > 0 ? (
        <div className="mt-4">
          <p className="text-xs uppercase tracking-wide text-[var(--texto-2)]">Itens / serviços</p>
          <ul className="mt-2 space-y-1.5">
            {(mostrarTodosItens ? nota.itens : nota.itens.slice(0, 3)).map((item, i) => (
              <li
                key={i}
                className="flex items-baseline justify-between gap-3 text-xs text-[var(--texto-medio)]"
              >
                <span className="truncate">{item.descricao}</span>
                {item.valor !== null && (
                  <span className="shrink-0 font-medium text-[var(--texto-medio)]">
                    {dinheiro(item.valor)}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {nota.itens.length > 3 && (
            <button
              type="button"
              onClick={() => setMostrarTodosItens((v) => !v)}
              className="mt-2 text-xs font-medium text-blue-600 hover:underline"
            >
              {mostrarTodosItens ? 'Ver menos' : `Ver mais (+${nota.itens.length - 3})`}
            </button>
          )}
        </div>
      ) : nota.pede_estoque ? (
        <div className="mt-4 rounded-2xl border border-blue-100 bg-blue-50/50 p-4">
          <p className="text-sm font-semibold text-[var(--texto)]">
            <Package className="inline align-[-0.15em]" /> Código de estoque
          </p>
          <p className="mt-0.5 text-xs text-[var(--texto-2)]">
            Esta nota não tem itens separados — digite o código (opcional).
          </p>
          <input
            value={codigoGeral}
            onChange={(e) => setCodigoGeral(e.target.value)}
            placeholder="Código (ex.: 4512 ou FILTRO-AR-889)"
            maxLength={40}
            className="campo mt-2 h-12 w-full font-mono"
          />
        </div>
      ) : null}

      {nota.tem_pdf && (
        <a
          href={urlArquivoPublico(token, nota.nota_id, acessoArquivos)}
          target="_blank"
          rel="noreferrer"
          className="mt-4 block rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] py-2.5 text-center text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)]"
        >
          <FileText className="inline align-[-0.15em]" /> Ver a nota (PDF)
        </a>
      )}

      {/* Anexos / Ordens de Serviço (Fase 3E): resumo da IA + abrir cada um */}
      {nota.anexos.length > 0 && (
        <div className="mt-4 rounded-2xl bg-[var(--fundo-sutil)] p-4">
          <p className="text-sm font-semibold text-[var(--texto)]">
            <ClipboardText className="inline align-[-0.15em]" />{' '}
            {nota.anexos.some((a) => a.tipo === 'os') ? 'Ordens de Serviço' : 'Anexos'}
          </p>
          <ul className="mt-2 space-y-2">
            {nota.anexos.map((a) => (
              <li key={a.id} className="rounded-xl bg-[var(--fundo-elevado)] p-3">
                {a.resumo_ia && (
                  <p className="text-sm leading-snug text-[var(--texto)]">{a.resumo_ia}</p>
                )}
                <a
                  href={urlAnexoPublico(token, nota.nota_id, a.id, acessoArquivos)}
                  target="_blank"
                  rel="noreferrer"
                  className={`${a.resumo_ia ? 'mt-2' : ''} flex min-h-11 items-center justify-center rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)]`}
                >
                  {a.tipo === 'os' ? (
                    <>
                      <ClipboardText className="inline align-[-0.15em]" /> Abrir Ordem de Serviço
                    </>
                  ) : (
                    <>
                      <Paperclip className="inline align-[-0.15em]" /> Abrir {a.nome}
                    </>
                  )}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Anexar foto(s)/PDF(s) — o gestor pode juntar comprovante à nota */}
      <SecaoAnexoPublico
        enviar={(arquivos) =>
          anexarGestor(token, { nota_id: nota.nota_id, arquivos, pin: pin || undefined })
        }
      />

      {/* Ações */}
      {etapa === 'resumo' && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setEtapa('recusar')}
              className="flex min-h-16 items-center justify-center rounded-full bg-red-600 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-red-700"
            >
              <XCircle className="inline align-[-0.15em]" /> Recusar
            </button>
            <button
              type="button"
              onClick={() => setEtapa('confirmar')}
              className="flex min-h-16 items-center justify-center rounded-full bg-green-600 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-green-700"
            >
              <CheckCircle className="inline align-[-0.15em]" /> Autorizar
            </button>
          </div>
          {/* C1: autorizar deixando uma ressalva/observação — botão ALARANJADO
              (distinto de autorizar=verde e recusar=vermelho), mesmo tamanho. */}
          <button
            type="button"
            onClick={() => setEtapa('ressalva')}
            className="mt-3 flex min-h-16 w-full items-center justify-center rounded-full bg-amber-500 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-amber-600"
          >
            <NotePencil className="inline align-[-0.15em]" /> Autorizar com ressalva
          </button>
          {/* Item 5 — "não é minha": devolver a nota mal roteada DENTRO do
              sistema, em vez de recusar por engano (3 das 9 recusas em
              produção eram erro de roteamento). */}
          <NaoEMinha
            aprovadores={aprovadores}
            enviando={enviando}
            onDevolver={async (destino, observacao) => {
              setEnviando(true)
              try {
                const r = await naoEMinha('publico', token, {
                  nota_id: nota.nota_id,
                  destino,
                  observacao: observacao || undefined,
                  pin: pin || undefined,
                })
                onDevolvida(
                  nota.nota_id,
                  r.sem_conhecimento
                    ? 'Devolvida pro escritório — obrigado!'
                    : `Encaminhada pro ${r.destino_nome} — obrigado!`,
                )
              } catch (e) {
                toast.error(e instanceof ApiError ? e.message : 'Não consegui devolver a nota.')
                setEnviando(false)
              }
            }}
          />
        </>
      )}

      {etapa === 'confirmar' && (
        <div className="mt-4">
          <p className="text-center text-sm text-[var(--texto-medio)]">
            Confirma a autorização de {dinheiro(nota.valor)}?
          </p>
          <div className="mt-3 grid grid-cols-1 gap-2">
            <button
              type="button"
              onClick={() => responder('autorizar')}
              disabled={enviando}
              className="flex min-h-16 items-center justify-center rounded-full bg-green-600 text-sm font-semibold text-white transition-colors hover:bg-green-700 disabled:bg-[var(--desabilitado)]"
            >
              {enviando ? 'Enviando…' : 'Sim, autorizar'}
            </button>
            <button
              type="button"
              onClick={() => setEtapa('resumo')}
              disabled={enviando}
              className="flex min-h-11 items-center justify-center rounded-full text-sm font-medium text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
            >
              Voltar
            </button>
          </div>
        </div>
      )}

      {etapa === 'recusar' && (
        <div className="mt-4">
          <p className="text-sm font-medium text-[var(--texto)]">Por que está recusando?</p>

          {modoMotivo === 'escolha' && (
            <div className="mt-3 grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => setModoMotivo('voz')}
                className="flex min-h-16 items-center justify-center rounded-full bg-[var(--acao-forte)] text-base font-semibold text-white transition-colors hover:bg-[var(--acao-forte-hover)]"
              >
                <Microphone className="inline align-[-0.15em]" /> Gravar o motivo
              </button>
              <button
                type="button"
                onClick={() => setModoMotivo('texto')}
                className="flex min-h-16 items-center justify-center rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] text-base font-semibold text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)]"
              >
                <Keyboard className="inline align-[-0.15em]" /> Escrever
              </button>
              <button
                type="button"
                onClick={() => {
                  setEtapa('resumo')
                  setModoMotivo(MODO_RESPOSTA_INICIAL)
                  setMotivo('')
                }}
                className="flex min-h-11 items-center justify-center rounded-full text-sm font-medium text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
              >
                Voltar
              </button>
            </div>
          )}

          {modoMotivo === 'voz' && (
            <GravadorAudio
              transcrever={transcrever}
              rotuloConfirmar="Confirmar recusa"
              corConfirmar="red"
              enviando={enviando}
              minimoCaracteres={10}
              aoConfirmar={(texto, audioKey) =>
                responder('recusar', { motivo: texto, audio_key: audioKey })
              }
              aoEscrever={(prefill) => {
                if (prefill) setMotivo(prefill)
                setModoMotivo('texto')
              }}
            />
          )}

          {modoMotivo === 'texto' && (
            <>
              <textarea
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                rows={3}
                placeholder="Mínimo de 10 caracteres…"
                className="mt-2 w-full rounded-2xl border border-[var(--separador)] bg-[var(--fundo-elevado)] p-3 text-base text-[var(--texto)] outline-none placeholder:text-[var(--texto-3)] focus:border-red-300 focus:ring-2 focus:ring-red-100"
              />
              <div className="mt-2 grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={() => responder('recusar', { motivo })}
                  disabled={!motivoOk || enviando}
                  className="flex min-h-16 items-center justify-center rounded-full bg-red-600 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-[var(--desabilitado)]"
                >
                  {enviando ? 'Enviando…' : 'Confirmar recusa'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEtapa('resumo')
                    setModoMotivo(MODO_RESPOSTA_INICIAL)
                    setMotivo('')
                  }}
                  disabled={enviando}
                  className="flex min-h-11 items-center justify-center rounded-full text-sm font-medium text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
                >
                  Voltar
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {etapa === 'ressalva' && (
        <div className="mt-4">
          <p className="text-sm font-medium text-[var(--texto)]">Autorizar com uma observação</p>
          <p className="mt-0.5 text-xs text-[var(--texto-2)]">
            A nota é autorizada normalmente — a observação fica registrada pro escritório.
          </p>

          {modoRessalva === 'escolha' && (
            <div className="mt-3 grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => setModoRessalva('voz')}
                className="flex min-h-16 items-center justify-center rounded-full bg-[var(--acao-forte)] text-base font-semibold text-white transition-colors hover:bg-[var(--acao-forte-hover)]"
              >
                <Microphone className="inline align-[-0.15em]" /> Gravar a observação
              </button>
              <button
                type="button"
                onClick={() => setModoRessalva('texto')}
                className="flex min-h-16 items-center justify-center rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] text-base font-semibold text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)]"
              >
                <Keyboard className="inline align-[-0.15em]" /> Escrever
              </button>
              <button
                type="button"
                onClick={() => {
                  setEtapa('resumo')
                  setModoRessalva(MODO_RESPOSTA_INICIAL)
                  setRessalvaTexto('')
                }}
                className="flex min-h-11 items-center justify-center rounded-full text-sm font-medium text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
              >
                Voltar
              </button>
            </div>
          )}

          {modoRessalva === 'voz' && (
            <GravadorAudio
              transcrever={transcrever}
              rotuloConfirmar="Autorizar com esta observação"
              corConfirmar="green"
              enviando={enviando}
              minimoCaracteres={1}
              aoConfirmar={(texto, audioKey) =>
                responder('autorizar', { ressalva: texto, audio_key: audioKey })
              }
              aoEscrever={(prefill) => {
                if (prefill) setRessalvaTexto(prefill)
                setModoRessalva('texto')
              }}
            />
          )}

          {modoRessalva === 'texto' && (
            <>
              <textarea
                value={ressalvaTexto}
                onChange={(e) => setRessalvaTexto(e.target.value)}
                rows={3}
                placeholder="Ex.: valor um pouco acima do combinado, mas liberei."
                className="mt-2 w-full rounded-2xl border border-[var(--separador)] bg-[var(--fundo-elevado)] p-3 text-base text-[var(--texto)] outline-none placeholder:text-[var(--texto-3)] focus:border-green-300 focus:ring-2 focus:ring-green-100"
              />
              <div className="mt-2 grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={() => responder('autorizar', { ressalva: ressalvaTexto })}
                  disabled={ressalvaTexto.trim() === '' || enviando}
                  className="flex min-h-16 items-center justify-center rounded-full bg-green-600 text-sm font-semibold text-white transition-colors hover:bg-green-700 disabled:cursor-not-allowed disabled:bg-[var(--desabilitado)]"
                >
                  {enviando ? (
                    'Enviando…'
                  ) : (
                    <>
                      <CheckCircle className="inline align-[-0.15em]" /> Autorizar com observação
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEtapa('resumo')
                    setModoRessalva(MODO_RESPOSTA_INICIAL)
                    setRessalvaTexto('')
                  }}
                  disabled={enviando}
                  className="flex min-h-11 items-center justify-center rounded-full text-sm font-medium text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
                >
                  Voltar
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

// Teclado numérico próprio pro PIN (grid 3×4, botões ≥64px) — evita abrir o
// teclado nativo do celular. O onKeyDown no container também aceita teclado
// físico (útil pra testar no desktop e dá suporte básico de acessibilidade).
function TecladoNumerico({
  valor,
  aoAlterar,
  tamanhoMax = 6,
}: {
  valor: string
  aoAlterar: (v: string) => void
  tamanhoMax?: number
}) {
  function digitar(d: string) {
    if (valor.length < tamanhoMax) aoAlterar(valor + d)
  }
  function apagar() {
    aoAlterar(valor.slice(0, -1))
  }
  function aoTeclado(e: React.KeyboardEvent) {
    if (/^[0-9]$/.test(e.key)) digitar(e.key)
    else if (e.key === 'Backspace') apagar()
  }

  // 'apagar' é a tecla de backspace (ícone Phosphor no lugar de caractere)
  const teclas = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'apagar']

  return (
    <div tabIndex={0} onKeyDown={aoTeclado} className="mt-5 outline-none">
      {/* Mostrador: 4 bolinhas (o mínimo do PIN); a 5ª/6ª só aparecem quando
          o gestor digita esses dígitos. Antes eram SEMPRE 6 — quem tem PIN de
          4 via 2 bolinhas vazias sobrando e achava que faltava digitar. */}
      <div className="mb-5 flex justify-center gap-3">
        {Array.from({ length: Math.max(4, Math.min(valor.length, tamanhoMax)) }).map((_, i) => (
          <span
            key={i}
            className={`h-3.5 w-3.5 rounded-full border-2 transition-colors ${
              i < valor.length ? 'border-blue-600 bg-blue-600' : 'border-[var(--separador-forte)]'
            }`}
          />
        ))}
      </div>
      <div className="grid grid-cols-3 gap-3">
        {teclas.map((t, i) =>
          t === '' ? (
            <div key={i} />
          ) : (
            <button
              key={i}
              type="button"
              aria-label={t === 'apagar' ? 'Apagar' : `Dígito ${t}`}
              onClick={() => (t === 'apagar' ? apagar() : digitar(t))}
              className="flex min-h-16 items-center justify-center rounded-2xl bg-[var(--fundo-sutil)] text-xl font-semibold text-[var(--texto)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
            >
              {t === 'apagar' ? <Backspace size={24} /> : t}
            </button>
          ),
        )}
      </div>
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
  // Qual nota da fila de PENDENTES está em foco. As setas mudam só isto — NÃO
  // decidem nada; a nota fica pendente até o gestor voltar e autorizar/recusar.
  const [foco, setFoco] = useState(0)
  // Passe pra abrir o documento (emitido pela /fila depois do PIN).
  const [acessoArquivos, setAcessoArquivos] = useState<string | null>(null)
  // Item 5: aprovadores que ele pode indicar no "não é minha"
  const [aprovadores, setAprovadores] = useState<{ id: string; nome: string }[]>([])
  const [resultado, setResultado] = useState<{
    notaId: string
    tipo: 'autorizada' | 'recusada'
  } | null>(null)

  const abrirFila = useCallback(
    async (pinDigitado?: string) => {
      if (!token) return
      setEntrando(true)
      setErroPin(null)
      try {
        const fila = await entrarFila(token, pinDigitado)
        setGestorNome(fila.gestor_nome)
        setNotaLinkId(fila.nota_link_id)
        setAcessoArquivos(fila.acesso_arquivos)
        setAprovadores(fila.aprovadores ?? [])
        // A nota que veio do link (a mensagem que o gestor recebeu) abre
        // primeiro; as demais mantêm a ordem que já vem do backend.
        const ordenada = [...fila.pendentes]
        const idxLink = ordenada.findIndex((n) => n.nota_id === fila.nota_link_id)
        if (idxLink > 0) {
          const [notaDoLink] = ordenada.splice(idxLink, 1)
          ordenada.unshift(notaDoLink)
        }
        setPendentes(ordenada)
        setFoco(0)
        setFase('fila')
      } catch (e) {
        if (pinDigitado === undefined) {
          // Gestor SEM PIN: a fila carrega direto da validação do link, sem
          // tela de PIN — o erroPin não é renderizado em lugar nenhum e a
          // fase ficava presa em 'carregando' (spinner eterno). Mostra a tela
          // de sem conexão, que tem o botão "Tentar de novo".
          setFase('erro_conexao')
        } else if (e instanceof ApiError && e.status === 401) {
          setErroPin('PIN incorreto. Confira e tente de novo.')
          // Limpa o mostrador: sem isso o gestor precisava apagar os 4-6
          // dígitos um a um com ⌫ antes de tentar de novo
          setPin('')
        } else {
          setErroPin((e as Error).message)
        }
      } finally {
        setEntrando(false)
      }
    },
    [token],
  )

  // Passo 1: valida o link. Também é o "Tentar de novo" da tela de erro de
  // conexão — refaz a chamada sem recarregar a página.
  const validarLink = useCallback(() => {
    if (!token) {
      setFase('invalido')
      return () => {}
    }
    let ativo = true
    setFase('carregando')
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
      .catch((e: unknown) => {
        if (!ativo) return
        // 404/410 = o link realmente não existe. Qualquer outra coisa (sem
        // internet, timeout, 5xx, 429) NÃO é culpa do link — mostra a tela de
        // erro de conexão com o botão de tentar de novo.
        const status = e instanceof ApiError ? e.status : 0
        setFase(status === 404 || status === 410 ? 'invalido' : 'erro_conexao')
      })
    return () => {
      ativo = false
    }
  }, [token, abrirFila])

  useEffect(() => validarLink(), [validarLink])

  // O CartaoNota chama isso assim que a resposta é aceita pelo servidor — só
  // troca o card pela tela cheia de resultado. A remoção de fato da fila
  // (e o avanço pra próxima nota) acontece no useEffect abaixo, depois do
  // tempo de exibição do feedback.
  function aoResultadoImediato(notaId: string, tipo: 'autorizada' | 'recusada') {
    setResultado({ notaId, tipo })
  }

  useEffect(() => {
    if (!resultado) return
    const timer = setTimeout(() => {
      setPendentes((atual) => atual.filter((n) => n.nota_id !== resultado.notaId))
      setRespondidas((n) => n + 1)
      setResultado(null)
      // 2s (era 1,4s): tempo de LER o "✅ Nota autorizada!" antes de a
      // próxima nota entrar — feedback do público mais velho
    }, 2000)
    return () => clearTimeout(timer)
  }, [resultado])

  // Item 5: a nota saiu da fila dele — some da lista, com um toast de recibo.
  function aoDevolvida(notaId: string, mensagem: string) {
    setPendentes((atual) => atual.filter((n) => n.nota_id !== notaId))
    setRespondidas((n) => n + 1)
    toast.success(mensagem)
  }

  function aoAtualizarPlaca(notaId: string, novaPlaca: string) {
    setPendentes((atual) =>
      atual.map((n) =>
        n.nota_id === notaId ? { ...n, placa: novaPlaca, placas: [novaPlaca], placa_ausente: false } : n,
      ),
    )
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
        <CartaoMensagem Icone={Lock} titulo="Link inválido">
          Este link não existe ou foi digitado errado. Confira a mensagem recebida ou
          peça um novo link ao setor fiscal.
        </CartaoMensagem>
      </Moldura>
    )
  }

  if (fase === 'erro_conexao') {
    return (
      <Moldura>
        <CartaoMensagem Icone={CellSignalHigh} titulo="Sem conexão">
          <p>Não foi possível conectar. Verifique sua internet e tente novamente.</p>
          <button
            type="button"
            onClick={() => validarLink()}
            className="btn-primary mt-5 min-h-16 w-full text-lg"
          >
            Tentar de novo
          </button>
        </CartaoMensagem>
      </Moldura>
    )
  }

  if (fase === 'expirado') {
    return (
      <Moldura>
        <CartaoMensagem Icone={Alarm} titulo="Este link expirou">
          Por segurança, o link vale por 7 dias. Peça ao setor fiscal para reenviar.
        </CartaoMensagem>
      </Moldura>
    )
  }

  if (fase === 'substituido') {
    return (
      <Moldura>
        <CartaoMensagem Icone={ArrowsClockwise} titulo="Link substituído">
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
          className="animate-fade-in card p-8"
        >
          <p className="text-center text-4xl text-[var(--texto-2)]">
            <Key className="mx-auto" weight="light" />
          </p>
          <h2 className="mt-3 text-center text-lg font-semibold text-[var(--texto)]">
            {gestorNome ? `Olá, ${gestorNome}!` : 'Área do gestor'}
          </h2>
          <p className="mt-1 text-center text-sm text-[var(--texto-2)]">
            Digite seu PIN para ver as notas que precisam da sua autorização.
          </p>
          <TecladoNumerico valor={pin} aoAlterar={setPin} />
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
        <CartaoMensagem
          Icone={CheckCircle}
          cor="text-green-600"
          titulo={respondidas > 0 ? 'Tudo respondido!' : 'Nada pendente'}
        >
          {respondidas > 0
            ? 'Você respondeu todas as notas. Pode fechar esta página — o setor fiscal já foi informado.'
            : 'Não há notas aguardando sua autorização no momento.'}
        </CartaoMensagem>
      </Moldura>
    )
  }

  // foco pode ficar "fora" depois que uma nota decidida sai da fila — clampa.
  const focoSeguro = Math.min(foco, pendentes.length - 1)
  const notaAtual = pendentes[focoSeguro]
  const temAnterior = focoSeguro > 0
  const temProxima = focoSeguro < pendentes.length - 1
  // As setas só trocam o foco (navegar sem decidir); ficam travadas enquanto o
  // cartão de resultado da última decisão está na tela.
  const navegando = !!resultado

  return (
    <Moldura>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 px-1">
          <button
            type="button"
            onClick={() => setFoco(focoSeguro - 1)}
            disabled={!temAnterior || navegando}
            aria-label="Nota anterior"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] text-lg text-[var(--texto-medio)] shadow-sm transition-colors hover:bg-[var(--fundo-sutil)] disabled:opacity-30"
          >
            ‹
          </button>
          <p className="text-center text-xs font-medium uppercase tracking-wide text-[var(--texto-2)]">
            Nota {focoSeguro + 1} de {pendentes.length} pendente{pendentes.length > 1 ? 's' : ''}
            {respondidas > 0 && ` · ${respondidas} respondida${respondidas > 1 ? 's' : ''}`}
          </p>
          <button
            type="button"
            onClick={() => setFoco(focoSeguro + 1)}
            disabled={!temProxima || navegando}
            aria-label="Próxima nota"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] text-lg text-[var(--texto-medio)] shadow-sm transition-colors hover:bg-[var(--fundo-sutil)] disabled:opacity-30"
          >
            ›
          </button>
        </div>
        {resultado ? (
          <CartaoResultado resultado={resultado.tipo} />
        ) : (
          <CartaoNota
            key={notaAtual.nota_id}
            nota={notaAtual}
            token={token!}
            pin={pin}
            acessoArquivos={acessoArquivos}
            destacada={notaAtual.nota_id === notaLinkId}
            onRespondida={aoResultadoImediato}
            onPlacaAtualizada={aoAtualizarPlaca}
            onNovoAcesso={setAcessoArquivos}
            aprovadores={aprovadores}
            onDevolvida={aoDevolvida}
          />
        )}
      </div>
    </Moldura>
  )
}
