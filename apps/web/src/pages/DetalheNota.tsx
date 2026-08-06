import {
  Alarm,
  ArrowLeft,
  ArrowRight,
  ArrowUUpLeft,
  Check,
  CheckCircle,
  ClipboardText,
  DownloadSimple,
  FileText,
  LinkSimple,
  Microphone,
  Package,
  Paperclip,
  PencilSimple,
  Prohibit,
  Receipt,
  Robot,
  Signature,
  Sparkle,
  SpeakerHigh,
  Trash,
  Truck,
  Warning,
  WhatsappLogo,
  X,
} from '@phosphor-icons/react'
import { useEffect, useRef, useState } from 'react'
import SelectBonito from '../components/SelectBonito'
import Colapsavel from '../components/Colapsavel'
import CardCustoNota from '../components/CardCustoNota'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import {
  abrirArquivoProtegido,
  ApiError,
  baixarArquivoProtegido,
  caminhoAnexo,
  caminhoArquivo,
  caminhoDanfe,
  caminhoAudio,
  caminhoBoleto,
  caminhoGuiaPdf,
  caminhoSnapshot,
  listarCategorias,
  rotuloFilial,
  urlBlobProtegido,
  type CamposEditaveisNota,
  type Categoria,
} from '../lib/api'
import {
  useAdicionarComentario,
  useAdicionarAoLink,
  useAutorizarAdmin,
  useDesfazerFinanceiro,
  useEditarNota,
  useEditarResumo,
  useGerarDanfe,
  useEnviarWhatsApp,
  useExcluirNota,
  useGestores,
  useMarcarFinanceiro,
  useEnviarAnexo,
  useNota,
  useReabrirNota,
  useDescartarFornecedor,
  useRecuperarNota,
  useRemoverAnexo,
  useRemoverComentario,
  useSalvarPlacas,
  useSalvarRateio,
  useSalvarTags,
} from '../hooks/queries'
import {
  cnpj,
  dataBr,
  dataHoraBr,
  decisorTexto,
  dinheiro,
  statusVisual,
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
  enviada_financeiro: 'Marcada como paga',
  desfazer_financeiro: 'Pagamento desfeito (voltou pra a pagar)',
  placa_editada: 'Placa editada',
  nota_editada: 'Dados da nota editados',
  nota_excluida: 'Nota excluída',
  nota_reaberta: 'Nota reaberta (estorno)',
  delegacao_aplicada: 'Enviada ao suplente (delegação)',
  rateio_alterado: 'Rateio alterado',
  resumo_editado: 'Resumo pro gestor editado',
  danfe_gerado: 'DANFE gerado a partir do XML',
  anexo_adicionado: 'Anexo adicionado',
  anexo_removido: 'Anexo removido',
  guia_gerada: 'Guia de pagamento gerada',
  pin_bloqueado: 'PIN bloqueado por excesso de tentativas',
}

function labelEvento(tipo: string): string {
  return EVENTO_LABEL[tipo] ?? tipo
}

// Item 4: o resumo que o gestor vê no topo do card, editável pelo admin ANTES
// (ou durante) o envio. A frase vem da IA (Etapa A2), mas o admin revisa/
// corrige/limpa. Enquanto não editando, mostra a frase (ou um convite a
// escrever); editando, vira textarea. Segue o padrão do resto desta página
// (botões de edição sempre visíveis; o backend bloqueia o visualizador por RBAC).
function ResumoEditavel({ notaId, resumo }: { notaId: string; resumo: string | null }) {
  const [editando, setEditando] = useState(false)
  const [rascunho, setRascunho] = useState(resumo ?? '')
  const editar = useEditarResumo()

  function abrir() {
    setRascunho(resumo ?? '')
    setEditando(true)
  }

  function salvar(valor: string | null) {
    editar.mutate(
      { id: notaId, resumo: valor },
      {
        onSuccess: () => {
          setEditando(false)
          toast.success(valor === null ? 'Resumo removido.' : 'Resumo salvo.')
        },
        onError: (e) => toast.error((e as Error).message),
      },
    )
  }

  if (editando) {
    return (
      <div className="mt-2 max-w-xl">
        <textarea
          value={rascunho}
          onChange={(e) => setRascunho(e.target.value)}
          maxLength={500}
          rows={2}
          autoFocus
          placeholder="Frase curta que o gestor vê no topo do card…"
          className="campo min-h-16 text-sm"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => salvar(rascunho.trim() || null)}
            disabled={editar.isPending}
            className="rounded-full bg-blue-600 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-50"
          >
            {editar.isPending ? 'Salvando…' : 'Salvar'}
          </button>
          <button
            type="button"
            onClick={() => setEditando(false)}
            disabled={editar.isPending}
            className="rounded-full px-3 py-1.5 text-sm text-[var(--texto-2)] hover:text-[var(--texto-medio)]"
          >
            Cancelar
          </button>
          {resumo && (
            <button
              type="button"
              onClick={() => salvar(null)}
              disabled={editar.isPending}
              className="rounded-full px-3 py-1.5 text-sm text-red-600 hover:text-red-700"
            >
              Limpar
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="group mt-2 max-w-xl">
      {resumo ? (
        <p className="text-sm text-[var(--texto-medio)]">
          <Sparkle className="inline align-[-0.15em]" /> {resumo}{' '}
          <button
            type="button"
            onClick={abrir}
            className="text-xs font-medium text-blue-600 opacity-70 transition-opacity hover:opacity-100"
          >
            <PencilSimple className="inline align-[-0.15em]" /> editar
          </button>
        </p>
      ) : (
        <button
          type="button"
          onClick={abrir}
          className="text-sm font-medium text-blue-600 hover:text-blue-700"
        >
          ＋ Escrever resumo pro gestor
        </button>
      )}
    </div>
  )
}

// "1.234,56" / "1234,56" / "1234.56" / "1234" -> centavos; null se inválido.
// (O campo é pré-preenchido no formato BR "1234,56", então o caso ambíguo de
// ponto-como-milhar praticamente não acontece na edição.)
function reaisParaCentavos(texto: string): number | null {
  let s = texto.trim().replace(/R\$/gi, '').replace(/\s/g, '')
  if (s === '') return null
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.') // BR: vírgula decimal
  const n = Number(s)
  if (!Number.isFinite(n) || n < 0) return null
  return Math.round(n * 100)
}

// Campos do formulário de edição (tudo string pra casar com os inputs)
interface FormEdicao {
  emitente_nome: string
  emitente_cnpj: string
  /** LÍQUIDO — o que a empresa paga (canônico do sistema) */
  valor: string
  /** BRUTO — só quando há retenção (NFS-e). Vazio = sem retenção. */
  valor_bruto: string
  numero: string
  serie: string
  data_emissao: string
  natureza_operacao: string
  uf_emitente: string
  /** id do gestor OU o sentinela ROTA_ESTOQUE (fila compartilhada do estoque) */
  gestor_id: string
  /** Vencimento do boleto (AAAA-MM-DD) — Trilha A (B1): agora corrigível */
  boleto_vencimento: string
  /** Valor do boleto (R$ digitado) — vazio = sem boleto informado */
  boleto_valor: string
  /** Categoria da nota — Trilha A (B7): agora editável por nota */
  categoria: string
}

// Valor sentinela no seletor de Destinatário = "📦 Estoque (fila compartilhada)".
// Igual ao usado na Nova nota / Fornecedores. No salvar vira rota_estoque=true.
const ROTA_ESTOQUE = '__estoque__'

// Placa no formato canônico (antigo ABC1234 ou Mercosul ABC1D23) — espelha a
// validação do servidor (lib/placa.ts) pra barrar chip inválido no editor.
const PLACA_CANONICA = /^[A-Z]{3}(?:\d{4}|\d[A-Z]\d{2})$/

// As 27 UFs — usada no select de edição
const UFS = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT',
  'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
]

function Campo({
  rotulo,
  children,
}: {
  rotulo: string
  children: React.ReactNode
}) {
  return (
    <div>
      <dt className="text-xs text-[var(--texto-2)]">{rotulo}</dt>
      <dd className="mt-0.5 text-sm text-[var(--texto)]">{children}</dd>
    </div>
  )
}

function SkeletonDetalhe() {
  return (
    <div className="space-y-6">
      <div className="card p-6">
        <div className="h-6 w-56 animate-pulse rounded-lg bg-[var(--fundo-sutil-2)]" />
        <div className="mt-3 h-9 w-36 animate-pulse rounded-lg bg-[var(--fundo-sutil-2)]" />
      </div>
      {[0, 1].map((i) => (
        <div
          key={i}
          className="card p-6"
        >
          <div className="h-4 w-32 animate-pulse rounded bg-[var(--fundo-sutil-2)]" />
          <div className="mt-4 space-y-3">
            <div className="h-4 w-full animate-pulse rounded bg-[var(--fundo-sutil-2)]" />
            <div className="h-4 w-2/3 animate-pulse rounded bg-[var(--fundo-sutil-2)]" />
          </div>
        </div>
      ))}
    </div>
  )
}

// Categoria exibida capitalizada (mesma convenção das outras telas)
function rotuloCategoria(nome: string): string {
  if (nome.toLowerCase() === 'gnre') return 'GNRE'
  return nome.charAt(0).toUpperCase() + nome.slice(1)
}

// Formulário de correção dos dados da nota (admin, antes de autorizar)
function EditorDadosNota({
  form,
  gestores,
  categorias,
  salvando,
  onAlterar,
  onSalvar,
  onCancelar,
}: {
  form: FormEdicao
  gestores: { id: string; nome: string }[]
  categorias: Categoria[]
  salvando: boolean
  onAlterar: (campo: keyof FormEdicao, valor: string) => void
  onSalvar: () => void
  onCancelar: () => void
}) {
  const rotulo = 'text-xs text-[var(--texto-2)]'
  return (
    <div className="mt-4 space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="sm:col-span-2">
          <span className={rotulo}>Nome do emitente</span>
          <input
            className="campo mt-1 w-full"
            value={form.emitente_nome}
            onChange={(e) => onAlterar('emitente_nome', e.target.value)}
          />
        </label>
        <label>
          <span className={rotulo}>CNPJ do emitente</span>
          <input
            className="campo mt-1 w-full"
            value={form.emitente_cnpj}
            onChange={(e) => onAlterar('emitente_cnpj', e.target.value)}
            placeholder="só números (ou em branco)"
            inputMode="numeric"
          />
        </label>
        <label>
          <span className={rotulo}>Valor a pagar — líquido (R$)</span>
          <input
            className="campo mt-1 w-full"
            value={form.valor}
            onChange={(e) => onAlterar('valor', e.target.value)}
            placeholder="1234,56"
            inputMode="decimal"
          />
        </label>
        <label>
          <span className={rotulo}>Valor bruto (R$) — só se houve retenção</span>
          <input
            className="campo mt-1 w-full"
            value={form.valor_bruto}
            onChange={(e) => onAlterar('valor_bruto', e.target.value)}
            placeholder="deixe em branco se não houve"
            inputMode="decimal"
          />
        </label>
        <label>
          <span className={rotulo}>Número</span>
          <input
            className="campo mt-1 w-full"
            value={form.numero}
            onChange={(e) => onAlterar('numero', e.target.value)}
          />
        </label>
        <label>
          <span className={rotulo}>Série</span>
          <input
            className="campo mt-1 w-full"
            value={form.serie}
            onChange={(e) => onAlterar('serie', e.target.value)}
          />
        </label>
        <label>
          <span className={rotulo}>Data de emissão</span>
          <input
            type="date"
            className="campo mt-1 w-full"
            value={form.data_emissao}
            onChange={(e) => onAlterar('data_emissao', e.target.value)}
          />
        </label>
        <label>
          <span className={rotulo}>UF do emitente</span>
          <SelectBonito
            rotulo="UF do emitente"
            valor={form.uf_emitente}
            aoMudar={(v) => onAlterar('uf_emitente', v)}
            classeGatilho="mt-1 w-full"
            opcoes={[
              { valor: '', label: '—' },
              ...UFS.map((uf) => ({ valor: uf, label: uf })),
            ]}
          />
        </label>
        <label>
          <span className={rotulo}>Destinatário</span>
          <SelectBonito
            rotulo="Destinatário"
            valor={form.gestor_id}
            aoMudar={(v) => onAlterar('gestor_id', v)}
            classeGatilho="mt-1 w-full"
            opcoes={
              gestores.length === 0
                ? [{ valor: form.gestor_id, label: '(carregando…)' }]
                : [
                    { valor: ROTA_ESTOQUE, label: 'Estoque (fila compartilhada)' },
                    ...gestores.map((g) => ({ valor: g.id, label: g.nome })),
                  ]
            }
          />
        </label>
        <label className="sm:col-span-2">
          <span className={rotulo}>Natureza da operação</span>
          <input
            className="campo mt-1 w-full"
            value={form.natureza_operacao}
            onChange={(e) => onAlterar('natureza_operacao', e.target.value)}
          />
        </label>
        {/* Trilha A (B1): vencimento/valor do boleto agora corrigíveis — a
            importação antiga jogava o dVenc fora e não havia como consertar */}
        <label>
          <span className={rotulo}>Vencimento do boleto</span>
          <input
            type="date"
            className="campo mt-1 w-full"
            value={form.boleto_vencimento}
            onChange={(e) => onAlterar('boleto_vencimento', e.target.value)}
          />
        </label>
        <label>
          <span className={rotulo}>Valor do boleto (R$) — vazio usa o da nota</span>
          <input
            className="campo mt-1 w-full"
            value={form.boleto_valor}
            onChange={(e) => onAlterar('boleto_valor', e.target.value)}
            placeholder="1234,56"
            inputMode="decimal"
          />
        </label>
        {/* Trilha A (B7): categoria editável por nota */}
        <label className="sm:col-span-2">
          <span className={rotulo}>Categoria</span>
          <div className="mt-1">
            <SelectBonito
              valor={form.categoria}
              aoMudar={(v) => onAlterar('categoria', v)}
              rotulo="Categoria da nota"
              opcoes={[
                { valor: '', label: 'Sem categoria' },
                ...categorias.map((c) => ({ valor: c.nome, label: rotuloCategoria(c.nome) })),
              ]}
            />
          </div>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onSalvar} disabled={salvando} className="btn-primary px-5">
          {salvando ? 'Salvando…' : 'Salvar alterações'}
        </button>
        <button
          type="button"
          onClick={onCancelar}
          disabled={salvando}
          className="rounded-full px-4 py-2 text-sm font-medium text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
        >
          Cancelar
        </button>
        <span className="text-xs text-[var(--texto-2)]">
          A chave de acesso não muda (é a identidade do documento).
        </span>
      </div>
    </div>
  )
}

// Lê com segurança os campos que interessam de um evento de auditoria (o
// backend devolve `detalhes` já parseado, mas o tipo é unknown).
function detalhesEvento(detalhes: unknown): {
  motivo?: string
  ressalva?: string
  audioKey?: string
} {
  if (!detalhes || typeof detalhes !== 'object') return {}
  const d = detalhes as Record<string, unknown>
  return {
    motivo: typeof d.motivo === 'string' ? d.motivo : undefined,
    ressalva: typeof d.ressalva === 'string' ? d.ressalva : undefined,
    audioKey: typeof d.audio_r2_key === 'string' ? d.audio_r2_key : undefined,
  }
}

// Player da gravação de voz da recusa/ressalva (Etapa C2). Carrega o áudio sob
// demanda (fetch autenticado + blob, porque <audio src> não manda a sessão) e
// libera o object URL ao desmontar.
function PlayerAudioRecusa({ notaId, chave }: { notaId: string; chave: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(false)
  const urlRef = useRef<string | null>(null)

  useEffect(() => {
    return () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    }
  }, [])

  async function carregar() {
    if (url || carregando) return
    setCarregando(true)
    try {
      const nova = await urlBlobProtegido(caminhoAudio(notaId, chave))
      urlRef.current = nova
      setUrl(nova)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setCarregando(false)
    }
  }

  if (url) {
    return (
      <audio controls autoPlay src={url} className="mt-1 h-9 w-full max-w-xs">
        Seu navegador não consegue tocar este áudio.
      </audio>
    )
  }
  return (
    <button
      type="button"
      onClick={carregar}
      disabled={carregando}
      className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-3 py-1 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)] disabled:opacity-50"
    >
      {carregando ? (
        'Carregando…'
      ) : (
        <>
          <SpeakerHigh className="inline align-[-0.15em]" /> Ouvir gravação
        </>
      )}
    </button>
  )
}

// Bloco extra de um evento do histórico: mostra o motivo/observação registrado
// e, quando a decisão foi por voz (Etapa C2), o player da gravação original.
function DetalheEvento({ notaId, detalhes }: { notaId: string; detalhes: unknown }) {
  const d = detalhesEvento(detalhes)
  const texto = d.motivo ?? d.ressalva
  if (!texto && !d.audioKey) return null
  return (
    <div className="mt-2 max-w-md rounded-xl bg-[var(--fundo-sutil)] p-3">
      {texto && (
        <p className="text-xs text-[var(--texto-medio)]">
          <span className="text-[var(--texto-2)]">{d.ressalva ? 'Observação' : 'Motivo'}:</span>{' '}
          “{texto}”
        </p>
      )}
      {d.audioKey && (
        <div className={texto ? 'mt-2' : ''}>
          <p className="text-[11px] font-medium text-[var(--texto-2)]">
            <Microphone className="inline align-[-0.15em]" /> Registrado por voz
          </p>
          <PlayerAudioRecusa notaId={notaId} chave={d.audioKey} />
        </div>
      )}
    </div>
  )
}

export default function DetalheNota() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { data: nota, isLoading, isError, error } = useNota(id)

  // Mutações (o cache da nota é atualizado nas hooks; erro vira toast global)
  const enviarWa = useEnviarWhatsApp()
  const marcar = useMarcarFinanceiro()
  const desfazer = useDesfazerFinanceiro()
  const salvarPlacas = useSalvarPlacas()
  const editar = useEditarNota()
  const excluir = useExcluirNota()
  const autorizarAdmin = useAutorizarAdmin()
  const adicionarLink = useAdicionarAoLink()
  const reabrir = useReabrirNota()
  const descartar = useDescartarFornecedor()
  const recuperar = useRecuperarNota()
  const [confirmandoDescartar, setConfirmandoDescartar] = useState(false)
  const addComentario = useAdicionarComentario()
  const delComentario = useRemoverComentario()
  const salvarTags = useSalvarTags()
  const salvarRateio = useSalvarRateio()
  const enviarAnexo = useEnviarAnexo()
  const removerAnexo = useRemoverAnexo()
  const gerarDanfe = useGerarDanfe()
  const { data: gestores } = useGestores()

  const [magicUrl, setMagicUrl] = useState<string | null>(null)
  const [linkCopiado, setLinkCopiado] = useState(false)
  // D-2: estado do 'marcar como enviada ao financeiro' removido junto com o botão

  // "Adicionar ao link" (página fixa do aprovador, sem WhatsApp)
  const [linkFeedback, setLinkFeedback] = useState<
    { tipo: 'ok' | 'erro'; texto: string; link?: string | null } | null
  >(null)
  const [escolhendoAprovador, setEscolhendoAprovador] = useState(false)
  const [aprovadorAlvo, setAprovadorAlvo] = useState('')

  function aoAdicionarAoLink(gestorId?: string) {
    if (!nota) return
    setLinkFeedback(null)
    adicionarLink.mutate(
      { id: nota.id, gestorId },
      {
        onSuccess: (r) => {
          setEscolhendoAprovador(false)
          setAprovadorAlvo('')
          setLinkFeedback({
            tipo: 'ok',
            texto: r.ja_estava
              ? `Já estava no link de ${r.gestor_nome}.`
              : `Adicionada ao link de ${r.gestor_nome}.`,
            link: r.link_pagina,
          })
        },
        onError: (e) =>
          setLinkFeedback({
            tipo: 'erro',
            texto: e instanceof Error ? e.message : 'Não foi possível adicionar ao link.',
          }),
      },
    )
  }

  // Fase 3: autorização direta do admin ("já ciente") + reabrir/estornar
  const [autorizandoAdmin, setAutorizandoAdmin] = useState(false)
  const [obsAdmin, setObsAdmin] = useState('')
  const [confirmandoReabrir, setConfirmandoReabrir] = useState(false)

  // Fase 3B: observações internas + tags
  const [novoComentario, setNovoComentario] = useState('')
  const [novaTag, setNovaTag] = useState('')

  function enviarComentario() {
    if (!nota) return
    const texto = novoComentario.trim()
    if (!texto) return
    addComentario.mutate({ id: nota.id, texto }, { onSuccess: () => setNovoComentario('') })
  }

  function adicionarTag() {
    if (!nota) return
    const t = novaTag.trim().replace(/\s+/g, ' ')
    if (!t) return
    if (nota.tags.some((x) => x.toLowerCase() === t.toLowerCase())) {
      setNovaTag('')
      return
    }
    salvarTags.mutate({ id: nota.id, tags: [...nota.tags, t] }, { onSuccess: () => setNovaTag('') })
  }

  function removerTag(tag: string) {
    if (!nota) return
    salvarTags.mutate({ id: nota.id, tags: nota.tags.filter((x) => x !== tag) })
  }

  // Fase 3D: rateio por veículo/centro de custo (valores editados em R$)
  const [editandoRateio, setEditandoRateio] = useState(false)
  const [rateioEdit, setRateioEdit] = useState<{ rotulo: string; valorTexto: string }[]>([])

  function abrirEdicaoRateio() {
    if (!nota) return
    const linhas = nota.rateio.map((r) => ({
      rotulo: r.rotulo,
      valorTexto: (r.valor_centavos / 100).toFixed(2).replace('.', ','),
    }))
    setRateioEdit(linhas.length > 0 ? linhas : [{ rotulo: '', valorTexto: '' }])
    setEditandoRateio(true)
  }

  function salvarRateioEdit() {
    if (!nota) return
    const itens: { rotulo: string; valor_centavos: number }[] = []
    for (const linha of rateioEdit) {
      const rotulo = linha.rotulo.trim()
      const temValor = linha.valorTexto.trim() !== ''
      if (rotulo === '' && !temValor) continue // linha em branco: ignora
      if (rotulo === '') return toast.error('Cada linha do rateio precisa de um rótulo.')
      const centavos = reaisParaCentavos(linha.valorTexto)
      if (centavos === null) return toast.error(`Valor inválido no rateio de "${rotulo}".`)
      itens.push({ rotulo, valor_centavos: centavos })
    }
    salvarRateio.mutate(
      { id: nota.id, rateio: itens },
      {
        onSuccess: () => {
          setEditandoRateio(false)
          toast.success(itens.length > 0 ? 'Rateio salvo.' : 'Rateio removido.')
        },
      },
    )
  }

  // Fase 3E: anexos (Ordens de Serviço e outros arquivos)
  const [tipoAnexo, setTipoAnexo] = useState<'os' | 'outro'>('os')
  const anexoInputRef = useRef<HTMLInputElement>(null)
  // Estágio 5: qual modo o botão clicado pediu — 'sim' roda a IA na OS,
  // 'nao' apenas guarda o arquivo. Guardado num ref porque a decisão é tomada
  // ANTES de abrir o seletor de arquivo e lida DEPOIS que o arquivo volta.
  const lerIaRef = useRef(false)

  function abrirSeletorAnexo(lerIa: boolean) {
    lerIaRef.current = lerIa
    anexoInputRef.current?.click()
  }

  function aoEscolherAnexo(e: React.ChangeEvent<HTMLInputElement>) {
    const arquivos = Array.from(e.target.files ?? [])
    e.target.value = '' // permite escolher os mesmos arquivos de novo depois
    if (arquivos.length === 0 || !nota) return
    const grande = arquivos.find((a) => a.size > 10 * 1024 * 1024)
    if (grande) {
      toast.error(`"${grande.name}" passa de 10 MB.`)
      return
    }
    // IA só quando é OS E o admin escolheu "ler com IA"
    const lerIa = tipoAnexo === 'os' && lerIaRef.current
    const varios = arquivos.length > 1
    enviarAnexo.mutate(
      { id: nota.id, arquivos, tipo: tipoAnexo, lerIa },
      {
        onSuccess: () =>
          toast.success(
            lerIa
              ? varios
                ? `${arquivos.length} Ordens de Serviço anexadas — os resumos da IA aparecem em instantes.`
                : 'Ordem de Serviço anexada — o resumo da IA aparece em instantes.'
              : varios
                ? `${arquivos.length} anexos adicionados.`
                : 'Anexo adicionado.',
          ),
      },
    )
  }

  function confirmarAutorizarAdmin() {
    if (!nota) return
    autorizarAdmin.mutate(
      { id: nota.id, observacao: obsAdmin.trim() || undefined },
      {
        onSuccess: () => {
          setAutorizandoAdmin(false)
          setObsAdmin('')
          toast.success('Nota autorizada por você.')
        },
      },
    )
  }

  function confirmarReabrir() {
    if (!nota) return
    reabrir.mutate(nota.id, {
      onSuccess: () => {
        setConfirmandoReabrir(false)
        toast.success('Nota reaberta — voltou para "recebida".')
      },
    })
  }

  function confirmarDescartar() {
    if (!nota) return
    descartar.mutate(nota.id, {
      onSuccess: (arquivadas) => {
        setConfirmandoDescartar(false)
        toast.success(
          arquivadas > 1
            ? `Fornecedor descartado — ${arquivadas} notas arquivadas.`
            : 'Fornecedor descartado — nota arquivada.',
        )
      },
    })
  }

  function confirmarRecuperar() {
    if (!nota) return
    recuperar.mutate(nota.id, {
      onSuccess: () => toast.success('Nota recuperada — voltou para a fila.'),
    })
  }

  // Placa (Etapa A3): edição inline pelo admin
  const [editandoPlaca, setEditandoPlaca] = useState(false)
  // Fase 3C: edição da LISTA de placas — placasEdit é a lista em edição,
  // placaNova é o campo de adicionar uma
  const [placasEdit, setPlacasEdit] = useState<string[]>([])
  const [placaNova, setPlacaNova] = useState('')

  // Edição dos dados da nota + exclusão (só antes de autorizar)
  const [form, setForm] = useState<FormEdicao | null>(null)
  const [confirmandoExcluir, setConfirmandoExcluir] = useState(false)
  // Lista de categorias pro select da edição (Trilha A, B7)
  const [categorias, setCategorias] = useState<Categoria[]>([])
  useEffect(() => {
    listarCategorias()
      .then(setCategorias)
      .catch(() => {})
  }, [])

  const processandoFinanceiro = marcar.isPending || desfazer.isPending

  function abrirEdicao() {
    if (!nota) return
    setForm({
      emitente_nome: nota.emitente_nome ?? '',
      emitente_cnpj: nota.emitente_cnpj ?? '',
      valor: nota.valor != null ? (nota.valor / 100).toFixed(2).replace('.', ',') : '',
      valor_bruto:
        nota.valor_bruto != null ? (nota.valor_bruto / 100).toFixed(2).replace('.', ',') : '',
      numero: nota.numero ?? '',
      serie: nota.serie ?? '',
      data_emissao: nota.data_emissao ? nota.data_emissao.slice(0, 10) : '',
      natureza_operacao: nota.natureza_operacao ?? '',
      uf_emitente: nota.uf_emitente ?? '',
      gestor_id: nota.rota_estoque ? ROTA_ESTOQUE : (nota.gestor_id ?? ''),
      boleto_vencimento: nota.boleto_vencimento ? nota.boleto_vencimento.slice(0, 10) : '',
      boleto_valor:
        nota.boleto_valor != null ? (nota.boleto_valor / 100).toFixed(2).replace('.', ',') : '',
      categoria: nota.categoria ?? '',
    })
  }

  function alterarForm(campo: keyof FormEdicao, valor: string) {
    setForm((f) => (f ? { ...f, [campo]: valor } : f))
  }

  function salvarEdicao() {
    if (!form || !nota) return
    const emit = form.emitente_nome.trim()
    if (!emit) return toast.error('Informe o nome do emitente.')
    const centavos = reaisParaCentavos(form.valor)
    if (centavos === null) return toast.error('Valor inválido — ex.: 1234,56')
    const digitosCnpj = form.emitente_cnpj.replace(/\D/g, '')
    if (digitosCnpj !== '' && digitosCnpj.length !== 14) {
      return toast.error('CNPJ inválido — precisa de 14 dígitos (ou deixe em branco).')
    }
    // Bruto vazio = sem retenção (manda null e o servidor limpa). Preenchido só
    // vale MAIOR que o líquido — é a diferença que É a retenção.
    let bruto: number | null = null
    if (form.valor_bruto.trim()) {
      bruto = reaisParaCentavos(form.valor_bruto)
      if (bruto === null) return toast.error('Valor bruto inválido — ex.: 1234,56')
      if (bruto <= centavos) {
        return toast.error(
          'O valor bruto precisa ser maior que o líquido. Sem retenção? Deixe em branco.',
        )
      }
    }

    const campos: CamposEditaveisNota = {
      emitente_nome: emit,
      emitente_cnpj: digitosCnpj || null,
      valor: centavos,
      valor_bruto: bruto,
      numero: form.numero.trim() || null,
      serie: form.serie.trim() || null,
      natureza_operacao: form.natureza_operacao.trim() || null,
      uf_emitente: form.uf_emitente || null,
      boleto_vencimento: form.boleto_vencimento || null,
      categoria: form.categoria || null,
    }
    // Valor do boleto: vazio = limpa; preenchido precisa ser dinheiro válido
    if (form.boleto_valor.trim()) {
      const boletoCent = reaisParaCentavos(form.boleto_valor)
      if (boletoCent === null) return toast.error('Valor do boleto inválido — ex.: 1234,56')
      campos.boleto_valor = boletoCent
    } else {
      campos.boleto_valor = null
    }
    // Destinatário: estoque (fila compartilhada) OU um gestor — exclusivos.
    if (form.gestor_id === ROTA_ESTOQUE) campos.rota_estoque = true
    else if (form.gestor_id) campos.gestor_id = form.gestor_id
    // data_emissao só vai se o admin mexeu no campo (evita truncar a hora do dhEmi)
    const dataInicial = nota.data_emissao ? nota.data_emissao.slice(0, 10) : ''
    if (form.data_emissao !== dataInicial) campos.data_emissao = form.data_emissao || null

    editar.mutate(
      { id: nota.id, campos },
      {
        onSuccess: () => {
          setForm(null)
          toast.success('Dados atualizados.')
        },
      },
    )
  }

  function confirmarExcluir() {
    if (!nota) return
    excluir.mutate(nota.id, {
      onSuccess: () => {
        toast.success('Nota excluída.')
        navigate('/notas')
      },
    })
  }

  function aoEnviarWhatsApp() {
    if (!nota) return
    setMagicUrl(null)
    setLinkCopiado(false)
    enviarWa.mutate(nota.id, {
      onSuccess: (resposta) => {
        // Abre o WhatsApp com a mensagem pronta; o admin só aperta enviar
        window.open(resposta.wa_url, '_blank', 'noopener')
        setMagicUrl(resposta.magic_url)
        toast.success('Link gerado — o WhatsApp abriu com a mensagem pronta.')
      },
    })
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

  function abrirEdicaoPlacas() {
    if (!nota) return
    setPlacasEdit(nota.placas)
    setPlacaNova('')
    setEditandoPlaca(true)
  }

  function adicionarPlacaEdit() {
    const p = placaNova.trim().toUpperCase().replace(/[\s-]/g, '')
    if (!p) return
    if (!PLACA_CANONICA.test(p)) {
      toast.error('Placa inválida — use o formato ABC1234 ou ABC1D23.')
      return
    }
    if (placasEdit.some((x) => x === p)) {
      setPlacaNova('')
      return
    }
    setPlacasEdit((lista) => [...lista, p])
    setPlacaNova('')
  }

  function salvarPlaca() {
    if (!nota) return
    // Inclui o que estiver digitado no campo mas ainda não adicionado — mas se
    // o texto pendente for inválido, avisa em vez de descartar em silêncio.
    const pendente = placaNova.trim().toUpperCase().replace(/[\s-]/g, '')
    if (pendente && !PLACA_CANONICA.test(pendente)) {
      toast.error('Placa inválida — use o formato ABC1234 ou ABC1D23.')
      return
    }
    const lista =
      pendente && !placasEdit.includes(pendente) ? [...placasEdit, pendente] : placasEdit
    salvarPlacas.mutate(
      { id: nota.id, placas: lista },
      {
        onSuccess: () => {
          setEditandoPlaca(false)
          setPlacaNova('')
          toast.success(lista.length > 0 ? 'Placas salvas.' : 'Placas removidas.')
        },
      },
    )
  }

  // Abre documento/boleto buscando com a sessão (link puro não manda o header
  // e voltava 401). A janela é criada NO clique pra não cair no bloqueador.
  function abrirArquivo(caminho: string) {
    const janela = window.open('', '_blank')
    abrirArquivoProtegido(caminho, janela).catch((e) =>
      toast.error((e as Error).message),
    )
  }

  async function copiarHash() {
    if (!nota?.snapshot_hash) return
    try {
      await navigator.clipboard.writeText(nota.snapshot_hash)
      toast.success('Hash copiado!')
    } catch {
      // navegador bloqueou o clipboard: o hash fica visível pra copiar na mão
    }
  }

  function baixarSnapshot() {
    if (!nota) return
    const extensao = nota.snapshot_r2_key?.endsWith('.xml') ? 'xml' : 'pdf'
    const nome = `nota-${nota.numero ?? nota.id}-original.${extensao}`
    baixarArquivoProtegido(caminhoSnapshot(nota.id), nome).catch((e) =>
      toast.error((e as Error).message),
    )
  }

  // Item 6 (28/07): o status virou "PAGA" — marcar cobre o pagamento avulso
  // (sem guia); a guia de pagamento marca sozinha. Desfazer volta pra a pagar.
  function acaoFinanceiro(acao: 'enviar' | 'desfazer') {
    if (!nota) return
    if (acao === 'enviar') {
      marcar.mutate(nota.id, {
        onSuccess: () => toast.success('Nota marcada como paga.'),
      })
      return
    }
    desfazer.mutate(nota.id, {
      onSuccess: () => toast.success('Pagamento desfeito — a nota voltou pra fila a pagar.'),
    })
  }

  if (isLoading) return <SkeletonDetalhe />

  const naoEncontrada = error instanceof ApiError && error.status === 404
  if (naoEncontrada) {
    return (
      <div className="mx-auto max-w-md animate-fade-in card p-10 text-center">
        <h1 className="text-lg font-semibold text-[var(--texto)]">
          Nota não encontrada
        </h1>
        <p className="mt-2 text-sm text-[var(--texto-2)]">
          Ela pode ter sido removida ou o link está incorreto.
        </p>
        <Link
          to="/notas"
          className="mt-6 inline-block rounded-full bg-[var(--acao-forte)] px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-[var(--acao-forte-hover)]"
        >
          Voltar para as notas
        </Link>
      </div>
    )
  }

  if (isError || !nota) {
    return (
      <div className="rounded-3xl border border-red-100 bg-red-50 p-6 text-sm text-red-700">
        {error ? (error as Error).message : 'Não foi possível carregar a nota.'}
      </div>
    )
  }

  // Editar dados / trocar destinatário / excluir: só enquanto a nota não foi
  // autorizada nem repassada ao financeiro (o backend impõe a mesma regra).
  const podeEditar = nota.status !== 'autorizada' && nota.status !== 'enviada_financeiro'
  const editando = form !== null
  // Nota de rota de estoque é decidida na fila do Estoque — o backend BLOQUEIA
  // mandá-la pro gestor (nota.rota_estoque OU fornecedor.rota_estoque), então o
  // card de envio por WhatsApp aqui seria um botão que só dá erro.
  const vaiProEstoque = Boolean(nota.rota_estoque || nota.fornecedor_rota_estoque)

  return (
    <div className="animate-fade-in space-y-6">
      <Link
        to="/notas"
        className="inline-flex items-center gap-1 text-sm text-[var(--texto-2)] transition-colors hover:text-[var(--texto)]"
      >
        <ArrowLeft size={14} /> Voltar para as notas
      </Link>

      {/* Cabeçalho */}
      <div className="card p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {(() => {
                const v = statusVisual(nota.status, nota.decisao_origem, !!nota.ressalva)
                return (
                  <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${v.cor}`}>
                    {v.label}
                  </span>
                )
              })()}
              <span className="rounded-full bg-[var(--fundo-sutil-2)] px-2.5 py-1 text-xs font-medium text-[var(--texto-medio)]">
                {TIPO_LABEL[nota.tipo]}
              </span>
              {nota.ressalva && nota.status !== 'autorizada' && (
                <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800">
                  com ressalva
                </span>
              )}
              {/* Etapa 6.3: dados relevantes sempre visíveis no topo */}
              {nota.placa && (
                <span className="rounded-full bg-[var(--fundo-sutil-2)] px-2.5 py-1 font-mono text-xs font-medium text-[var(--texto-medio)]">
                  <Truck className="inline align-[-0.15em]" /> {nota.placa}
                </span>
              )}
              {nota.estoque && (
                <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700">
                  <Package className="inline align-[-0.15em]" /> pede códigos
                </span>
              )}
              {nota.garantia && (
                <span
                  className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-medium text-emerald-800"
                  title={`Natureza de garantia ("${nota.natureza_operacao ?? ''}") — garantia nunca se paga: fica fora da fila a pagar, da guia e do casamento de boleto`}
                >
                  garantia — não se paga
                </span>
              )}
              {/* Destino da nota: a ROTA vence o nome do gestor (nota da fila
                  do estoque é do estoque, mesmo que reste um gestor_id antigo
                  na linha) — senão o chip dizia que o gestor era o aprovador. */}
              {nota.rota_estoque || nota.fornecedor_rota_estoque ? (
                <span
                  className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700"
                  title="Esta nota vai pra fila compartilhada do Estoque, não pro gestor"
                >
                  <ArrowRight size={12} className="inline align-[-0.15em]" /> Estoque
                </span>
              ) : (
                nota.gestor_nome && (
                  <span
                    className="rounded-full bg-[var(--fundo-sutil-2)] px-2.5 py-1 text-xs font-medium text-[var(--texto-medio)]"
                    title={
                      nota.porque_este_aprovador
                        ? `Foi pro ${nota.gestor_nome} porque ${nota.porque_este_aprovador}`
                        : undefined
                    }
                  >
                    <ArrowRight size={12} className="inline align-[-0.15em]" /> {nota.gestor_nome}
                  </span>
                )
              )}
            </div>
            <h1 className="mt-3 text-xl font-semibold tracking-tight text-[var(--texto)]">
              {nota.fornecedor_id ? (
                <Link
                  to={`/fornecedores/${nota.fornecedor_id}`}
                  title="Ver o cadastro do fornecedor"
                  className="group inline-flex items-baseline gap-1 transition-colors hover:text-blue-700"
                >
                  {nota.emitente_nome}
                  <span
                    aria-hidden
                    className="text-base font-normal text-[var(--texto-3)] transition-colors group-hover:text-blue-600"
                  >
                    ›
                  </span>
                </Link>
              ) : (
                nota.emitente_nome
              )}
            </h1>
            <ResumoEditavel notaId={nota.id} resumo={nota.resumo_ia} />
            {/* Item 3 — CARIMBO DE PROVENIÊNCIA: por que a nota foi pra esta
                pessoa. Antes isso existia só no preview e evaporava — agora
                fica na linha, e o admin não precisa adivinhar meses depois. */}
            {nota.porque_este_aprovador &&
              (nota.rota_estoque || nota.fornecedor_rota_estoque || nota.gestor_nome) && (
              <p className="mt-2 text-sm text-[var(--texto-2)]">
                <ArrowRight size={13} className="inline align-[-0.15em]" /> Foi pro{' '}
                <strong className="text-[var(--texto-medio)]">
                  {nota.rota_estoque || nota.fornecedor_rota_estoque ? 'Estoque' : nota.gestor_nome}
                </strong>{' '}
                porque {nota.porque_este_aprovador}
              </p>
            )}
            {/* 9.1 — quem de fato decidiu, com nome (não só o canal técnico) */}
            {(() => {
              const quem = decisorTexto(nota.status, nota.decisao_origem, nota.decidido_por)
              if (!quem) return null
              return (
                <p className="mt-2 text-sm text-[var(--texto-medio)]">
                  <Signature size={13} className="inline align-[-0.15em]" /> {quem}
                  {nota.respondida_em && ` · ${dataHoraBr(nota.respondida_em)}`}
                </p>
              )
            })()}
          </div>
          <div className="text-right">
            {/* Com retenção (NFS-e), o número grande continua sendo o LÍQUIDO —
                é o que a empresa paga e o que corre na fila/guia. O bruto e a
                retenção aparecem embaixo, só pro admin (o gestor nunca vê). */}
            <p className="text-xs uppercase tracking-wide text-[var(--texto-2)]">
              {nota.valor_bruto != null ? 'Valor a pagar (líquido)' : 'Valor'}
            </p>
            <p className="text-3xl font-semibold tracking-tight text-[var(--texto)]">
              {dinheiro(nota.valor)}
            </p>
            {nota.valor_bruto != null && nota.valor != null && (
              <p className="mt-1 text-xs text-[var(--texto-2)]">
                Bruto {dinheiro(nota.valor_bruto)} · retenção{' '}
                <span className="font-medium text-[var(--texto-medio)]">
                  {dinheiro(nota.valor_bruto - nota.valor)}
                </span>
              </p>
            )}
          </div>
        </div>

        {nota.status === 'recusada' && nota.motivo_recusa && (
          <div className="mt-4 rounded-2xl border border-red-100 bg-red-50 p-4 text-sm text-red-700">
            <span className="font-medium">Motivo da recusa:</span>{' '}
            “{nota.motivo_recusa}”
          </div>
        )}

        {nota.ressalva && (
          <div className="mt-4 rounded-2xl border border-amber-100 bg-amber-50 p-4 text-sm text-amber-800">
            <span className="font-medium">Observação do gestor (ressalva):</span>{' '}
            “{nota.ressalva}”
          </div>
        )}
      </div>

      {/* O Olho — custo: itens acima do preço justo aprendido (só NF-e tem itens) */}
      {nota.tipo === 'nfe' && <CardCustoNota notaId={nota.id} />}

      {/* Nota da fila do Estoque: quem decide é o time do estoque. Mostrar aqui
          "Enviar por WhatsApp" era mentira (o backend recusa o envio). */}
      {vaiProEstoque &&
        (nota.status === 'recebida' ||
          nota.status === 'enviada_gestor' ||
          nota.status === 'recusada') && (
          <div className="card p-6">
            <h2 className="text-sm font-semibold text-[var(--texto)]">Autorização</h2>
            <p className="mt-2 text-sm text-[var(--texto-medio)]">
              <Package size={14} className="mr-1 inline align-[-0.15em]" />
              Esta nota está na <strong>fila do Estoque</strong> — quem confere e decide é o time
              do estoque, na tela deles. Não vai pro gestor por WhatsApp.
            </p>
            <p className="mt-2 text-xs text-[var(--texto-2)]">
              Pra mandar pro gestor, troque o aprovador desta nota na lista de Notas (ou tire a
              rota de estoque do cadastro do fornecedor).
            </p>
          </div>
        )}

      {/* Autorização via WhatsApp */}
      {!vaiProEstoque &&
        (nota.status === 'recebida' ||
        nota.status === 'enviada_gestor' ||
        nota.status === 'recusada') && (
        <div className="card p-6">
          <h2 className="text-sm font-semibold text-[var(--texto)]">Autorização</h2>

          {nota.link && (
            <p className="mt-2 text-sm">
              {nota.link.status === 'ativo' ? (
                <span className="text-[var(--texto-medio)]">
                  <LinkSimple className="inline align-[-0.15em]" /> Link ativo — o gestor pode responder até{' '}
                  <span className="font-medium text-[var(--texto)]">
                    {dataBr(nota.link.expira_em)}
                  </span>
                  .
                </span>
              ) : nota.link.status === 'expirado' ? (
                <span className="font-medium text-red-600">
                  <Alarm className="inline align-[-0.15em]" /> O link expirou sem resposta — reenvie ao gestor.
                </span>
              ) : (
                <span className="text-[var(--texto-2)]">
                  O link anterior não vale mais — gere um novo se precisar.
                </span>
              )}
            </p>
          )}
          {!nota.link && (
            <p className="mt-2 text-sm text-[var(--texto-2)]">
              A nota ainda não foi enviada ao gestor. Gere o link e envie pelo
              WhatsApp.
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={aoEnviarWhatsApp}
              disabled={enviarWa.isPending}
              className="btn-success px-5"
            >
              {enviarWa.isPending ? (
                'Gerando link…'
              ) : (
                <>
                  <WhatsappLogo className="inline align-[-0.15em]" />{' '}
                  {nota.link ? 'Reenviar por WhatsApp' : 'Enviar por WhatsApp'}
                </>
              )}
            </button>
            <span className="text-xs text-[var(--texto-2)]">
              Abre o WhatsApp de {nota.gestor_nome ?? 'gestor'} com a mensagem
              pronta.
            </span>
          </div>

          {/* Adicionar ao link permanente do aprovador — sem gerar WhatsApp */}
          {(nota.status === 'recebida' || nota.status === 'enviada_gestor') && (
            <div className="mt-4 border-t border-[var(--separador)] pt-4">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => aoAdicionarAoLink()}
                  disabled={adicionarLink.isPending}
                  className="rounded-full border border-blue-200 bg-blue-50 px-5 py-2.5 text-sm font-semibold text-blue-700 transition-colors hover:bg-blue-100 disabled:opacity-60"
                >
                  {adicionarLink.isPending ? (
                    'Adicionando…'
                  ) : (
                    <>
                      <LinkSimple className="inline align-[-0.15em]" /> Adicionar ao link
                    </>
                  )}
                </button>
                <span className="text-xs text-[var(--texto-2)]">
                  Coloca a nota na página fixa do aprovador, sem enviar mensagem.
                </span>
              </div>

              <button
                type="button"
                onClick={() => setEscolhendoAprovador((v) => !v)}
                className="mt-2 text-xs font-medium text-blue-600 hover:underline"
              >
                Adicionar ao link de outro aprovador
              </button>

              {escolhendoAprovador && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <SelectBonito
                    rotulo="Escolher aprovador"
                    valor={aprovadorAlvo}
                    aoMudar={setAprovadorAlvo}
                    classeGatilho="max-w-xs"
                    opcoes={[
                      { valor: '', label: 'Escolha o aprovador…' },
                      ...(gestores ?? [])
                        .filter((g) => g.tipo === 'avulso' && g.ativo)
                        .map((g) => ({ valor: g.id, label: g.nome })),
                    ]}
                  />
                  <button
                    type="button"
                    disabled={!aprovadorAlvo || adicionarLink.isPending}
                    onClick={() => aoAdicionarAoLink(aprovadorAlvo)}
                    className="rounded-full bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
                  >
                    Adicionar
                  </button>
                </div>
              )}

              {linkFeedback && (
                <div
                  className={`mt-3 rounded-2xl p-3 text-sm ${
                    linkFeedback.tipo === 'ok'
                      ? 'bg-green-50 text-green-700'
                      : 'bg-red-50 text-red-700'
                  }`}
                >
                  {linkFeedback.tipo === 'ok' ? (
                    <CheckCircle size={13} weight="fill" className="mr-1 inline align-[-0.15em]" />
                  ) : (
                    <Warning size={13} weight="fill" className="mr-1 inline align-[-0.15em]" />
                  )}
                  {linkFeedback.texto}
                  {linkFeedback.link && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <code className="min-w-0 flex-1 break-all text-xs text-[var(--texto-medio)]">
                        {linkFeedback.link}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          if (linkFeedback.link) void navigator.clipboard?.writeText(linkFeedback.link)
                        }}
                        className="shrink-0 rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-3 py-1 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
                      >
                        Copiar link
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {magicUrl && (
            <div className="mt-4 rounded-2xl bg-[var(--fundo-sutil)] p-4">
              <p className="text-xs text-[var(--texto-2)]">
                Link gerado (uso único, válido por 7 dias):
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <code className="min-w-0 flex-1 break-all text-xs text-[var(--texto-medio)]">
                  {magicUrl}
                </code>
                <button
                  type="button"
                  onClick={copiarLink}
                  className="shrink-0 rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-1.5 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
                >
                  {linkCopiado ? (
                    <>
                      Copiado <Check size={12} weight="bold" className="inline align-[-0.1em]" />
                    </>
                  ) : (
                    'Copiar link'
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Fase 3: o admin autoriza ele mesmo, quando já tem ciência do serviço */}
          <div className="mt-4 border-t border-[var(--separador)] pt-4">
            {autorizandoAdmin ? (
              <div className="space-y-3">
                <p className="text-sm text-[var(--texto-medio)]">
                  Você vai autorizar esta nota diretamente, sem passar pelo gestor.
                  Fica registrado como autorização feita por você.
                </p>
                <textarea
                  value={obsAdmin}
                  onChange={(e) => setObsAdmin(e.target.value)}
                  placeholder="Observação (opcional) — ex.: serviço já conferido por telefone"
                  maxLength={500}
                  className="campo min-h-20 py-2"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={confirmarAutorizarAdmin}
                    disabled={autorizarAdmin.isPending}
                    className="btn-success px-5"
                  >
                    {autorizarAdmin.isPending ? 'Autorizando…' : 'Confirmar autorização'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAutorizandoAdmin(false)
                      setObsAdmin('')
                    }}
                    disabled={autorizarAdmin.isPending}
                    className="rounded-full px-4 py-2 text-sm font-medium text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAutorizandoAdmin(true)}
                className="text-sm font-medium text-blue-600 transition-colors hover:underline"
              >
                <CheckCircle className="inline align-[-0.15em]" /> Autorizar direto (já estou ciente)
              </button>
            )}
          </div>
        </div>
      )}

      {/* Pagamento (diagnóstico 28/07, item 6): o pagamento acontece FORA do
          sistema (guia + banco) — gerar a guia marca as notas como PAGAS.
          Este card cobre o avulso: marcar paga na mão e desfazer engano. */}
      {(nota.status === 'autorizada' || nota.status === 'enviada_financeiro') && (
        <div className="card p-6">
          <h2 className="text-sm font-semibold text-[var(--texto)]">Pagamento</h2>

          {nota.garantia ? (
            <p className="mt-2 text-sm text-[var(--texto-2)]">
              Esta nota tem natureza de <strong>garantia</strong> — garantia nunca se
              paga, então ela fica fora da fila a pagar, não entra em guia de
              pagamento e boleto de email não casa com ela. Se isso estiver errado,
              corrija a natureza da operação no “Editar” acima.
            </p>
          ) : nota.status === 'autorizada' ? (
            <p className="mt-2 text-sm text-[var(--texto-2)]">
              Nota autorizada — está na fila{' '}
              <Link to="/autorizados" className="font-medium text-blue-600 hover:underline">
                pra pagar
              </Link>
              {nota.boleto_vencimento
                ? ` com boleto vencendo em ${dataBr(nota.boleto_vencimento)}.`
                : ' (sem vencimento de boleto informado).'}{' '}
              Gerar a guia de pagamento já marca como paga; se pagar sem guia,
              marque aqui.
            </p>
          ) : (
            <p className="mt-2 text-sm text-[var(--texto-2)]">
              Paga (pela guia ou marcada na mão). Se foi engano, dá pra
              desfazer — a nota volta pra fila a pagar.
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            {nota.status === 'autorizada' ? (
              nota.garantia ? null : (
              <button
                type="button"
                onClick={() => acaoFinanceiro('enviar')}
                disabled={processandoFinanceiro}
                className="rounded-full bg-green-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {processandoFinanceiro ? 'Marcando…' : 'Marcar como paga'}
              </button>
              )
            ) : (
              <button
                type="button"
                onClick={() => acaoFinanceiro('desfazer')}
                disabled={processandoFinanceiro}
                className="rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-5 py-2.5 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {processandoFinanceiro ? 'Desfazendo…' : 'Desfazer (voltar pra a pagar)'}
              </button>
            )}
          </div>

          {/* Fase 3: reabrir/estornar uma nota autorizada por engano */}
          {nota.status === 'autorizada' && (
            <div className="mt-4 border-t border-[var(--separador)] pt-4">
              {confirmandoReabrir ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-[var(--texto-medio)]">
                    Reabrir desfaz a autorização e volta a nota para “recebida”, pra você
                    corrigir ou reenviar. Confirma?
                  </span>
                  <button
                    type="button"
                    onClick={confirmarReabrir}
                    disabled={reabrir.isPending}
                    className="rounded-full bg-amber-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-amber-700 disabled:cursor-not-allowed disabled:bg-[var(--desabilitado)]"
                  >
                    {reabrir.isPending ? 'Reabrindo…' : 'Sim, reabrir'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmandoReabrir(false)}
                    disabled={reabrir.isPending}
                    className="rounded-full px-4 py-2 text-sm font-medium text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
                  >
                    Cancelar
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmandoReabrir(true)}
                  className="text-sm font-medium text-amber-700 transition-colors hover:underline"
                >
                  <ArrowUUpLeft className="inline align-[-0.15em]" /> Reabrir / estornar (autorizada por engano)
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Guias de pagamento (Etapa 2) — geradas na tela Notas */}
      {nota.guias.length > 0 && (
        <div className="card p-6">
          <h2 className="text-sm font-semibold text-[var(--texto)]">Guia de pagamento</h2>
          <div className="mt-3 space-y-2">
            {nota.guias.map((g) => (
              <div
                key={g.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[var(--fundo-sutil)] px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--texto)]">
                    {g.numero}
                    {g.status === 'substituida' && (
                      <span className="ml-2 rounded-full bg-[var(--fundo-sutil-3)] px-2 py-0.5 text-[11px] font-medium text-[var(--texto-medio)]">
                        substituída
                      </span>
                    )}
                    {g.status === 'ativa' && (
                      <span className="ml-2 rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-medium text-green-700">
                        ativa
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-[var(--texto-2)]">
                    vence em {dataBr(g.vencimento)} · total {dinheiro(g.valor_total)} · gerada em{' '}
                    {dataHoraBr(g.criado_em)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void baixarArquivoProtegido(caminhoGuiaPdf(g.id), `${g.numero}.pdf`).catch(
                      (e: Error) => toast.error(e.message),
                    )
                  }
                  className="shrink-0 rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-2 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
                >
                  <DownloadSimple className="inline align-[-0.15em]" /> Baixar PDF
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Códigos de estoque preenchidos pelo gestor na aprovação (Etapa 5) */}
      {nota.codigos_itens && (
        <div className="card p-6">
          <h2 className="text-sm font-semibold text-[var(--texto)]">
            <Package className="inline align-[-0.15em]" /> Códigos de estoque
          </h2>
          <p className="mt-1 text-xs text-[var(--texto-2)]">
            Preenchidos por <strong>{nota.codigos_itens.por}</strong> em{' '}
            {dataHoraBr(nota.codigos_itens.em)}, na aprovação. O PDF da nota sai com uma
            página extra com esta tabela.
          </p>
          <div className="mt-3 divide-y divide-[var(--separador)] rounded-2xl border border-[var(--separador)]">
            {nota.codigos_itens.lista && nota.codigos_itens.lista.length > 0 ? (
              nota.codigos_itens.lista.map((codigo, i) => (
                <div key={i} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <span className="text-[var(--texto-medio)]">Código {i + 1}</span>
                  <span className="shrink-0 font-mono font-semibold text-[var(--texto)]">{codigo}</span>
                </div>
              ))
            ) : nota.codigos_itens.itens && nota.itens.length > 0 ? (
              nota.itens.map((item, i) => (
                <div key={i} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <span className="min-w-0 truncate text-[var(--texto-medio)]">{item.descricao}</span>
                  <span
                    className={`shrink-0 font-mono font-semibold ${
                      nota.codigos_itens?.itens?.[i] ? 'text-[var(--texto)]' : 'text-[var(--texto-3)]'
                    }`}
                  >
                    {nota.codigos_itens?.itens?.[i] ?? '—'}
                  </span>
                </div>
              ))
            ) : (
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <span className="text-[var(--texto-medio)]">Código da nota</span>
                <span className="shrink-0 font-mono font-semibold text-[var(--texto)]">
                  {nota.codigos_itens.geral ?? '—'}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Dados da nota */}
      <div className="card p-6">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-[var(--texto)]">Dados da nota</h2>
          <div className="flex items-center gap-2">
            {/* Flag de estoque por nota (Etapa 5): pede os códigos na aprovação */}
            {podeEditar && !editando && (
              <button
                type="button"
                onClick={() =>
                  editar.mutate(
                    { id: nota.id, campos: { estoque: !nota.estoque } },
                    {
                      onSuccess: () =>
                        toast.success(
                          nota.estoque
                            ? 'Esta nota não pede mais códigos de estoque.'
                            : 'Esta nota vai pedir códigos de estoque na aprovação.',
                        ),
                    },
                  )
                }
                disabled={editar.isPending}
                title="O gestor digita os códigos dos itens ao aprovar; o PDF sai com a página extra"
                className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${
                  nota.estoque
                    ? 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
                    : 'border-[var(--separador)] bg-[var(--fundo-elevado)] text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil-2)]'
                }`}
              >
                <Package size={13} className="inline align-[-0.15em]" />{' '}
                {nota.estoque ? 'Pede códigos' : 'Pedir códigos'}
              </button>
            )}
            {!podeEditar && nota.estoque && (
              <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-700">
                <Package className="inline align-[-0.15em]" /> pede códigos de estoque
              </span>
            )}
            {podeEditar && !editando && (
              <button
                type="button"
                onClick={abrirEdicao}
                className="rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-3 py-1 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
              >
                <PencilSimple className="inline align-[-0.15em]" /> Editar
              </button>
            )}
          </div>
        </div>
        {editando && form ? (
          <EditorDadosNota
            form={form}
            gestores={gestores ?? []}
            categorias={categorias}
            salvando={editar.isPending}
            onAlterar={alterarForm}
            onSalvar={salvarEdicao}
            onCancelar={() => setForm(null)}
          />
        ) : (
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3">
          <Campo rotulo="Número / Série">
            {nota.numero ?? '—'}
            {nota.serie ? ` / ${nota.serie}` : ''}
          </Campo>
          <Campo rotulo="Filial (tomadora)">
            {nota.empresa_cnpj ? rotuloFilial(nota.empresa_cnpj) : '—'}
          </Campo>
          <Campo rotulo="Categoria">
            {nota.categoria ? rotuloCategoria(nota.categoria) : '—'}
          </Campo>
          <Campo rotulo="CNPJ do emitente">{cnpj(nota.emitente_cnpj)}</Campo>
          <Campo rotulo="Data de emissão">{dataBr(nota.data_emissao)}</Campo>
          <Campo rotulo="UF do emitente">{nota.uf_emitente ?? '—'}</Campo>
          <Campo rotulo="Natureza da operação">
            {nota.natureza_operacao ?? '—'}
          </Campo>
          <Campo rotulo="Gestor responsável">{nota.gestor_nome ?? '—'}</Campo>
          <div className="col-span-2 sm:col-span-3">
            <dt className="text-xs text-[var(--texto-2)]">
              {nota.placas.length > 1 ? 'Placas do veículo' : 'Placa do veículo'}
            </dt>
            <dd className="mt-0.5 text-sm text-[var(--texto)]">
              {editandoPlaca ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {placasEdit.map((p) => (
                      <span
                        key={p}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fundo-sutil-2)] py-1 pl-3 pr-1.5 font-mono text-sm text-[var(--texto)]"
                      >
                        {p}
                        <button
                          type="button"
                          onClick={() => setPlacasEdit((lista) => lista.filter((x) => x !== p))}
                          title={`Remover ${p}`}
                          className="flex h-5 w-5 items-center justify-center rounded-full text-[var(--texto-2)] transition-colors hover:bg-red-100 hover:text-red-600"
                        >
                          <X className="inline align-[-0.15em]" /> 
                        </button>
                      </span>
                    ))}
                    {placasEdit.length === 0 && (
                      <span className="text-xs text-[var(--texto-2)]">Nenhuma placa.</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={placaNova}
                      onChange={(e) => setPlacaNova(e.target.value.toUpperCase())}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          adicionarPlacaEdit()
                        }
                      }}
                      placeholder="ABC1D23"
                      maxLength={8}
                      className="campo h-8 w-32 font-mono uppercase"
                      aria-label="Adicionar placa"
                    />
                    <button
                      type="button"
                      onClick={adicionarPlacaEdit}
                      className="rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-3 py-1 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
                    >
                      Adicionar
                    </button>
                    <button
                      type="button"
                      onClick={salvarPlaca}
                      disabled={salvarPlacas.isPending}
                      className="rounded-full bg-[var(--acao-forte)] px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-[var(--acao-forte-hover)] disabled:opacity-50"
                    >
                      {salvarPlacas.isPending ? 'Salvando…' : 'Salvar'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditandoPlaca(false)}
                      disabled={salvarPlacas.isPending}
                      className="text-xs text-[var(--texto-2)] hover:underline"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              ) : (
                <span className="flex flex-wrap items-center gap-2">
                  {nota.placas.length > 0 ? (
                    nota.placas.map((p) => (
                      <span key={p} className="font-mono font-medium">
                        {p}
                      </span>
                    ))
                  ) : nota.placa_ausente ? (
                    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                      <Warning className="inline align-[-0.15em]" /> sem placa
                    </span>
                  ) : nota.fornecedor_placa_dispensada ? (
                    <span className="rounded-full bg-[var(--fundo-sutil-2)] px-2.5 py-0.5 text-xs font-medium text-[var(--texto-2)]">
                      placa não obrigatória
                    </span>
                  ) : (
                    '—'
                  )}
                  {nota.placas.length > 0 &&
                    (nota.placa_origem === 'regex' || nota.placa_origem === 'ia') && (
                      <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700">
                        extraída automaticamente
                      </span>
                    )}
                  {nota.placa_fora_frota && (
                    <span
                      className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800"
                      title="Essa placa não está no cadastro de veículos. Pode ser digitação errada na nota, ou um caminhão novo ainda fora da frota — confira."
                    >
                      <Warning className="inline align-[-0.15em]" /> fora da frota
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={abrirEdicaoPlacas}
                    className="text-xs font-medium text-blue-600 hover:underline"
                  >
                    {nota.placas.length > 0 ? 'Editar' : 'Preencher'}
                  </button>
                </span>
              )}
            </dd>
          </div>
          <div className="col-span-2 sm:col-span-3">
            <dt className="text-xs text-[var(--texto-2)]">Chave de acesso</dt>
            <dd className="mt-0.5 break-all font-mono text-sm text-[var(--texto)]">
              {nota.chave_acesso ?? '—'}
            </dd>
          </div>
          <Campo rotulo="Criada em">{dataHoraBr(nota.criada_em)}</Campo>
          <Campo rotulo="Atualizada em">{dataHoraBr(nota.atualizada_em)}</Campo>
        </dl>
        )}
      </div>

      {/* Arquivos */}
      <Colapsavel titulo="Arquivos" id="nota-arquivos">
        <div className="flex flex-wrap items-center gap-3">
          {/* DANFE gerado do XML: quando existe, é o jeito de VER a nota que
              entrou só em XML (o XML cru não ajuda). */}
          {nota.danfe_r2_key && (
            <button
              type="button"
              onClick={() => abrirArquivo(caminhoDanfe(nota.id))}
              className="rounded-full bg-[var(--acao-forte)] px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-[var(--acao-forte-hover)]"
            >
              <FileText className="inline align-[-0.15em]" />{' '}
              {nota.tipo === 'nfse' ? 'Ver DANFSe' : 'Ver DANFE'}
            </button>
          )}
          <button
            type="button"
            onClick={() => abrirArquivo(caminhoArquivo(nota.id))}
            className={`rounded-full px-5 py-2 text-sm font-medium transition-colors ${
              nota.danfe_r2_key
                ? 'border border-[var(--separador)] bg-[var(--fundo-elevado)] text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil)]'
                : 'bg-[var(--acao-forte)] text-white hover:bg-[var(--acao-forte-hover)]'
            }`}
          >
            {nota.arquivo_r2_key?.endsWith('.xml') ? 'Ver XML' : 'Ver documento'}
          </button>
          {/* Nota que entrou como XML e ainda não tem PDF: desenha o documento
              auxiliar (DANFE pra NF-e, DANFSe pra NFS-e). Na NFS-e o PDF
              oficial nem sempre vem do baixador — o endpoint dele limita as
              consultas —, e sem isso a nota não abre nem imprime. */}
          {(nota.tipo === 'nfe' || nota.tipo === 'nfse') &&
            nota.arquivo_r2_key?.endsWith('.xml') &&
            !nota.danfe_r2_key && (
              <button
                type="button"
                disabled={gerarDanfe.isPending}
                onClick={() =>
                  gerarDanfe.mutate(nota.id, {
                    onSuccess: () =>
                      toast.success(nota.tipo === 'nfse' ? 'DANFSe gerado.' : 'DANFE gerado.'),
                    onError: (e) => toast.error((e as Error).message),
                  })
                }
                className="rounded-full border border-blue-200 bg-blue-50 px-5 py-2 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-100 disabled:opacity-50"
              >
                {gerarDanfe.isPending ? (
                  'Gerando…'
                ) : (
                  <>
                    <Receipt className="inline align-[-0.15em]" />{' '}
                    {nota.tipo === 'nfse' ? 'Gerar DANFSe' : 'Gerar DANFE'}
                  </>
                )}
              </button>
            )}
          {nota.boleto_r2_key && (
            <button
              type="button"
              onClick={() => abrirArquivo(caminhoBoleto(nota.id))}
              className="rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-5 py-2 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)]"
            >
              Ver boleto
            </button>
          )}
        </div>
        {nota.boleto_r2_key && (
          <div className="mt-4 rounded-2xl bg-[var(--fundo-sutil)] p-4 text-sm text-[var(--texto-medio)]">
            <p>
              <span className="text-[var(--texto-2)]">Vencimento do boleto:</span>{' '}
              {dataBr(nota.boleto_vencimento)}
              <span className="mx-2 text-[var(--texto-3)]">·</span>
              <span className="text-[var(--texto-2)]">Valor do boleto:</span>{' '}
              {dinheiro(nota.boleto_valor)}
            </p>
            <p className="mt-1 text-xs text-[var(--texto-2)]">
              O boleto é um dado interno — o gestor não tem acesso a ele.
            </p>
          </div>
        )}
        {nota.snapshot_hash && (
          <div className="mt-4 rounded-2xl bg-[var(--fundo-sutil)] p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-[var(--texto-2)]">
              Snapshot original (prova de auditoria)
            </p>
            <p className="mt-2 break-all font-mono text-xs text-[var(--texto-medio)]">
              SHA-256: {nota.snapshot_hash}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={copiarHash}
                className="rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-1.5 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
              >
                Copiar hash
              </button>
              <button
                type="button"
                onClick={baixarSnapshot}
                className="rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-1.5 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
              >
                <DownloadSimple className="inline align-[-0.15em]" /> Baixar original
              </button>
              {nota.snapshot_criado_em && (
                <span className="text-xs text-[var(--texto-2)]">
                  gravado em {dataHoraBr(nota.snapshot_criado_em)}
                </span>
              )}
            </div>
            <p className="mt-2 text-xs text-[var(--texto-2)]">
              Cópia imutável do arquivo exatamente como chegou — ninguém apaga
              nem sobrescreve.
            </p>
          </div>
        )}
      </Colapsavel>

      {/* Anexos e Ordens de Serviço (Fase 3E) */}
      <Colapsavel titulo="Anexos e Ordens de Serviço" id="nota-anexos">
        <p className="text-xs text-[var(--texto-2)]">
          O gestor vê estes arquivos na tela de aprovação (com resumo da IA nas
          Ordens de Serviço).
        </p>

        {nota.anexos.length > 0 ? (
          <ul className="mt-4 space-y-2">
            {nota.anexos.map((a) => (
              <li
                key={a.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[var(--fundo-sutil)] px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-[var(--texto)]">
                    {a.tipo === 'os' ? (
                      <ClipboardText className="inline align-[-0.15em]" />
                    ) : (
                      <Paperclip className="inline align-[-0.15em]" />
                    )}{' '}
                    {a.nome}
                    {a.tipo === 'os' && (
                      <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700">
                        Ordem de Serviço
                      </span>
                    )}
                    <span className="text-xs font-normal text-[var(--texto-2)]">
                      {(a.tamanho / 1024).toFixed(0)} KB
                    </span>
                  </p>
                  {a.resumo_ia && (
                    <p className="mt-1 text-sm text-[var(--texto-medio)]">
                      <Robot className="inline align-[-0.15em]" /> {a.resumo_ia}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => abrirArquivo(caminhoAnexo(nota.id, a.id))}
                    className="rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-1.5 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
                  >
                    Ver
                  </button>
                  <button
                    type="button"
                    onClick={() => removerAnexo.mutate({ id: nota.id, anexoId: a.id })}
                    disabled={removerAnexo.isPending}
                    className="rounded-full px-3 py-1.5 text-xs font-medium text-[var(--texto-2)] transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                  >
                    remover
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-sm text-[var(--texto-2)]">Nenhum anexo ainda.</p>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <SelectBonito
            rotulo="Tipo do anexo"
            valor={tipoAnexo}
            aoMudar={(v) => setTipoAnexo(v as 'os' | 'outro')}
            classeGatilho="w-auto"
            opcoes={[
              { valor: 'os', label: 'Ordem de Serviço' },
              { valor: 'outro', label: 'Outro arquivo' },
            ]}
          />
          <input
            ref={anexoInputRef}
            type="file"
            multiple
            accept=".pdf,image/jpeg,image/png,image/webp"
            onChange={aoEscolherAnexo}
            className="hidden"
          />
          {tipoAnexo === 'os' ? (
            // OS: duas opções explícitas — ler por IA é OPT-IN
            <>
              <button
                type="button"
                onClick={() => abrirSeletorAnexo(true)}
                disabled={enviarAnexo.isPending}
                className="btn-primary px-5"
              >
                {enviarAnexo.isPending ? (
                  'Enviando…'
                ) : (
                  <>
                    <Sparkle className="inline align-[-0.15em]" /> Anexar e ler com IA
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => abrirSeletorAnexo(false)}
                disabled={enviarAnexo.isPending}
                className="btn-secondary px-5"
              >
                {enviarAnexo.isPending ? 'Enviando…' : '＋ Apenas anexar'}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => abrirSeletorAnexo(false)}
              disabled={enviarAnexo.isPending}
              className="btn-secondary px-5"
            >
              {enviarAnexo.isPending ? 'Enviando…' : '＋ Anexar arquivo'}
            </button>
          )}
          <span className="text-xs text-[var(--texto-2)]">PDF ou foto, até 10 MB cada — pode escolher vários.</span>
        </div>
        {tipoAnexo === 'os' && (
          <p className="mt-2 text-xs text-[var(--texto-2)]">
            "Ler com IA" gera um resumo automático da Ordem de Serviço. "Apenas anexar"
            só guarda o arquivo, sem chamar a IA.
          </p>
        )}
      </Colapsavel>

      {/* Rateio por veículo/centro de custo (Fase 3D) — ESCONDIDO quando vazio
          (29/07/2026, decisão do Guilherme: 0 usos em produção; o card só volta
          se a nota TIVER rateio gravado — nota antiga com dado continua visível). */}
      {nota.rateio.length > 0 && (
      <Colapsavel titulo="Rateio por veículo / centro de custo" id="nota-rateio">
        <p className="text-xs text-[var(--texto-2)]">
          Divide o custo desta nota entre caminhões ou setores. É informativo — não
          precisa somar exatamente o valor da nota.
        </p>

        {editandoRateio ? (
          <div className="mt-4 space-y-2">
            {rateioEdit.map((linha, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <input
                  value={linha.rotulo}
                  onChange={(e) =>
                    setRateioEdit((l) =>
                      l.map((x, idx) => (idx === i ? { ...x, rotulo: e.target.value } : x)),
                    )
                  }
                  placeholder="Veículo / setor (ex.: ABC1D23, Manutenção)"
                  maxLength={60}
                  className="campo h-9 min-w-40 flex-1"
                />
                <input
                  value={linha.valorTexto}
                  onChange={(e) =>
                    setRateioEdit((l) =>
                      l.map((x, idx) => (idx === i ? { ...x, valorTexto: e.target.value } : x)),
                    )
                  }
                  placeholder="R$ 0,00"
                  inputMode="decimal"
                  className="campo h-9 w-32"
                />
                <button
                  type="button"
                  onClick={() => setRateioEdit((l) => l.filter((_, idx) => idx !== i))}
                  title="Remover linha"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--texto-2)] transition-colors hover:bg-red-100 hover:text-red-600"
                >
                  <X className="inline align-[-0.15em]" /> 
                </button>
              </div>
            ))}

            {nota.placas.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs text-[var(--texto-2)]">Adicionar do veículo:</span>
                {nota.placas.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() =>
                      setRateioEdit((l) => [...l, { rotulo: p, valorTexto: '' }])
                    }
                    className="rounded-full bg-[var(--fundo-sutil-2)] px-3 py-1 font-mono text-xs text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-3)]"
                  >
                    + {p}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => setRateioEdit((l) => [...l, { rotulo: '', valorTexto: '' }])}
              className="text-sm font-medium text-blue-600 hover:underline"
            >
              + Adicionar linha
            </button>

            {(() => {
              const soma = rateioEdit.reduce((s, l) => s + (reaisParaCentavos(l.valorTexto) ?? 0), 0)
              return (
                <p className="text-xs text-[var(--texto-2)]">
                  Soma: <span className="font-medium text-[var(--texto-medio)]">{dinheiro(soma)}</span>
                  {nota.valor != null && (
                    <>
                      {' / valor da nota '}
                      <span className="font-medium text-[var(--texto-medio)]">{dinheiro(nota.valor)}</span>
                      {soma !== nota.valor && <span className="text-amber-700"> — não bate</span>}
                    </>
                  )}
                </p>
              )
            })()}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={salvarRateioEdit}
                disabled={salvarRateio.isPending}
                className="btn-primary px-5"
              >
                {salvarRateio.isPending ? 'Salvando…' : 'Salvar rateio'}
              </button>
              <button
                type="button"
                onClick={() => setEditandoRateio(false)}
                disabled={salvarRateio.isPending}
                className="rounded-full px-4 py-2 text-sm font-medium text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
              >
                Cancelar
              </button>
            </div>
          </div>
        ) : nota.rateio.length > 0 ? (
          (() => {
            const total = nota.rateio.reduce((s, r) => s + r.valor_centavos, 0)
            return (
              <div className="mt-4">
                <ul className="divide-y divide-[var(--separador)]">
                  {nota.rateio.map((r) => (
                    <li key={r.id} className="flex items-center justify-between py-2 text-sm">
                      <span className="text-[var(--texto)]">{r.rotulo}</span>
                      <span className="font-medium text-[var(--texto)]">{dinheiro(r.valor_centavos)}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-1 flex items-center justify-between border-t border-[var(--separador)] pt-2 text-sm">
                  <span className="text-[var(--texto-2)]">Soma do rateio</span>
                  <span className="font-semibold text-[var(--texto)]">{dinheiro(total)}</span>
                </div>
                {nota.valor != null && total !== nota.valor && (
                  <p className="mt-1 text-xs text-amber-700">
                    <Warning className="inline align-[-0.15em]" /> A soma ({dinheiro(total)}) é diferente do valor da nota ({dinheiro(nota.valor)}).
                  </p>
                )}
                <button
                  type="button"
                  onClick={abrirEdicaoRateio}
                  className="mt-3 text-sm font-medium text-blue-600 hover:underline"
                >
                  Editar rateio
                </button>
              </div>
            )
          })()
        ) : (
          <div className="mt-4">
            <p className="text-sm text-[var(--texto-2)]">Sem rateio.</p>
            <button
              type="button"
              onClick={abrirEdicaoRateio}
              className="mt-2 text-sm font-medium text-blue-600 hover:underline"
            >
              Adicionar rateio
            </button>
          </div>
        )}
      </Colapsavel>
      )}

      {/* Anotações internas (Fase 3B) — mesma regra do rateio (0 usos): só
          aparece se a nota tiver tag ou comentário gravado. */}
      {(nota.tags.length > 0 || nota.comentarios.length > 0) && (
      <Colapsavel titulo="Anotações internas" id="nota-anotacoes">
        <p className="text-xs text-[var(--texto-2)]">
          Só o time fiscal vê — o gestor não recebe isto.
        </p>

        {/* Etiquetas */}
        <div className="mt-4">
          <span className="text-xs font-medium uppercase tracking-wide text-[var(--texto-2)]">
            Etiquetas
          </span>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {nota.tags.map((t) => (
              <span
                key={t}
                className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 py-1 pl-3 pr-1.5 text-sm text-blue-700"
              >
                {t}
                <button
                  type="button"
                  onClick={() => removerTag(t)}
                  disabled={salvarTags.isPending}
                  title={`Remover "${t}"`}
                  className="flex h-5 w-5 items-center justify-center rounded-full text-blue-400 transition-colors hover:bg-blue-100 hover:text-blue-700 disabled:opacity-50"
                >
                  <X className="inline align-[-0.15em]" /> 
                </button>
              </span>
            ))}
            {nota.tags.length === 0 && (
              <span className="text-sm text-[var(--texto-2)]">Nenhuma etiqueta.</span>
            )}
          </div>
          <div className="mt-2 flex gap-2">
            <input
              value={novaTag}
              onChange={(e) => setNovaTag(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  adicionarTag()
                }
              }}
              placeholder="Nova etiqueta (Enter pra adicionar)"
              maxLength={30}
              className="campo flex-1"
            />
            <button
              type="button"
              onClick={adicionarTag}
              disabled={salvarTags.isPending || !novaTag.trim()}
              className="btn-secondary shrink-0 px-4"
            >
              Adicionar
            </button>
          </div>
        </div>

        {/* Observações (thread) */}
        <div className="mt-6">
          <span className="text-xs font-medium uppercase tracking-wide text-[var(--texto-2)]">
            Observações
          </span>
          {nota.comentarios.length > 0 ? (
            <ul className="mt-2 space-y-2">
              {nota.comentarios.map((cm) => (
                <li
                  key={cm.id}
                  className="flex items-start justify-between gap-3 rounded-2xl bg-[var(--fundo-sutil)] px-4 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="whitespace-pre-wrap break-words text-sm text-[var(--texto)]">
                      {cm.texto}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--texto-2)]">{dataHoraBr(cm.criado_em)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => delComentario.mutate({ id: nota.id, comentarioId: cm.id })}
                    disabled={delComentario.isPending}
                    className="shrink-0 rounded-full px-2 py-1 text-xs font-medium text-[var(--texto-2)] transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                  >
                    remover
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-[var(--texto-2)]">Nenhuma observação ainda.</p>
          )}
          <div className="mt-3">
            <textarea
              value={novoComentario}
              onChange={(e) => setNovoComentario(e.target.value)}
              placeholder="Ex.: confirmei o valor por telefone com o fornecedor"
              maxLength={1000}
              className="campo min-h-20 py-2"
            />
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                onClick={enviarComentario}
                disabled={addComentario.isPending || !novoComentario.trim()}
                className="btn-primary px-5"
              >
                {addComentario.isPending ? 'Salvando…' : 'Adicionar observação'}
              </button>
            </div>
          </div>
        </div>
      </Colapsavel>
      )}

      {/* Histórico */}
      <Colapsavel titulo="Histórico" id="nota-historico">
        {nota.eventos.length === 0 ? (
          <p className="text-sm text-[var(--texto-2)]">Nenhum evento registrado.</p>
        ) : (
          <ol className="space-y-0">
            {nota.eventos.map((evento, i) => (
              <li key={evento.id} className="relative flex gap-3 pb-5 last:pb-0">
                {i < nota.eventos.length - 1 && (
                  <span className="absolute left-[5px] top-4 h-full w-px bg-[var(--fundo-sutil-2)]" />
                )}
                <span className="relative mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-blue-500" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-[var(--texto)]">
                    {labelEvento(evento.tipo_evento)}
                  </p>
                  <p className="text-xs text-[var(--texto-2)]">
                    {dataHoraBr(evento.criado_em)}
                  </p>
                  <DetalheEvento notaId={nota.id} detalhes={evento.detalhes} />
                </div>
              </li>
            ))}
          </ol>
        )}
      </Colapsavel>

      {/* Descarte por fornecedor (0037) */}
      {nota.descartada ? (
        <div className="card border-amber-200 bg-amber-50/40 p-6">
          <h2 className="text-sm font-semibold text-[var(--texto)]">
            <Prohibit className="inline align-[-0.15em]" /> Nota descartada
          </h2>
          <p className="mt-2 text-sm text-[var(--texto-2)]">
            Esta nota veio de um fornecedor marcado como “descartar” e está
            arquivada (fora da fila principal). Recupere se ela for importante.
          </p>
          <button
            type="button"
            onClick={confirmarRecuperar}
            disabled={recuperar.isPending}
            className="btn-primary mt-4 px-5"
          >
            {recuperar.isPending ? (
                'Recuperando…'
              ) : (
                <>
                  <ArrowUUpLeft size={14} className="mr-1 inline align-[-0.15em]" /> Recuperar para a
                  fila
                </>
              )}
          </button>
        </div>
      ) : nota.status === 'recebida' ? (
        <div className="card p-6">
          <h2 className="text-sm font-semibold text-[var(--texto)]">Descartar fornecedor</h2>
          <p className="mt-2 text-sm text-[var(--texto-2)]">
            Some com esta nota e com as próximas deste fornecedor (estacionamento,
            descarga, pedágio…). Elas ficam arquivadas em “Descartadas” — nada é
            apagado, dá pra recuperar depois.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {confirmandoDescartar ? (
              <>
                <button
                  type="button"
                  onClick={confirmarDescartar}
                  disabled={descartar.isPending}
                  className="btn-primary px-5"
                >
                  {descartar.isPending ? 'Descartando…' : 'Confirmar descarte'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmandoDescartar(false)}
                  disabled={descartar.isPending}
                  className="rounded-full px-4 py-2 text-sm font-medium text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
                >
                  Cancelar
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmandoDescartar(true)}
                className="rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-5 py-2 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
              >
                <Prohibit className="inline align-[-0.15em]" /> Descartar este fornecedor
              </button>
            )}
          </div>
        </div>
      ) : null}

      {/* Excluir nota (só antes de autorizar) */}
      {podeEditar && (
        <div className="card border-red-100 p-6">
          <h2 className="text-sm font-semibold text-[var(--texto)]">Excluir nota</h2>
          <p className="mt-2 text-sm text-[var(--texto-2)]">
            Apaga esta nota e os arquivos dela (documento, boleto e snapshot). Use
            se ela foi cadastrada por engano. Não dá pra desfazer.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {confirmandoExcluir ? (
              <>
                <button
                  type="button"
                  onClick={confirmarExcluir}
                  disabled={excluir.isPending}
                  className="btn-danger px-5"
                >
                  {excluir.isPending ? 'Excluindo…' : 'Confirmar exclusão'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmandoExcluir(false)}
                  disabled={excluir.isPending}
                  className="rounded-full px-4 py-2 text-sm font-medium text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
                >
                  Cancelar
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmandoExcluir(true)}
                className="rounded-full border border-red-200 bg-[var(--fundo-elevado)] px-5 py-2 text-sm font-medium text-red-600 transition-colors hover:bg-red-50"
              >
                <Trash className="inline align-[-0.15em]" /> Excluir nota
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
