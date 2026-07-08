import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import {
  abrirArquivoProtegido,
  ApiError,
  baixarArquivoProtegido,
  caminhoArquivo,
  caminhoAudio,
  caminhoBoleto,
  caminhoGuiaPdf,
  caminhoSnapshot,
  urlBlobProtegido,
  type CamposEditaveisNota,
} from '../lib/api'
import {
  useAtualizarPlaca,
  useDesfazerFinanceiro,
  useEditarNota,
  useEnviarWhatsApp,
  useExcluirNota,
  useGestores,
  useMarcarFinanceiro,
  useNota,
} from '../hooks/queries'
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
  placa_editada: 'Placa editada',
  nota_editada: 'Dados da nota editados',
  nota_excluida: 'Nota excluída',
  guia_gerada: 'Guia de pagamento gerada',
  pin_bloqueado: 'PIN bloqueado por excesso de tentativas',
}

function labelEvento(tipo: string): string {
  return EVENTO_LABEL[tipo] ?? tipo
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
  valor: string
  numero: string
  serie: string
  data_emissao: string
  natureza_operacao: string
  uf_emitente: string
  gestor_id: string
}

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

// Formulário de correção dos dados da nota (admin, antes de autorizar)
function EditorDadosNota({
  form,
  gestores,
  salvando,
  onAlterar,
  onSalvar,
  onCancelar,
}: {
  form: FormEdicao
  gestores: { id: string; nome: string }[]
  salvando: boolean
  onAlterar: (campo: keyof FormEdicao, valor: string) => void
  onSalvar: () => void
  onCancelar: () => void
}) {
  const rotulo = 'text-xs text-gray-400'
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
          <span className={rotulo}>Valor (R$)</span>
          <input
            className="campo mt-1 w-full"
            value={form.valor}
            onChange={(e) => onAlterar('valor', e.target.value)}
            placeholder="1234,56"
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
          <select
            className="campo mt-1 w-full"
            value={form.uf_emitente}
            onChange={(e) => onAlterar('uf_emitente', e.target.value)}
          >
            <option value="">—</option>
            {UFS.map((uf) => (
              <option key={uf} value={uf}>
                {uf}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={rotulo}>Destinatário</span>
          <select
            className="campo mt-1 w-full"
            value={form.gestor_id}
            onChange={(e) => onAlterar('gestor_id', e.target.value)}
          >
            {gestores.length === 0 && <option value={form.gestor_id}>(carregando…)</option>}
            {gestores.map((g) => (
              <option key={g.id} value={g.id}>
                {g.nome}
              </option>
            ))}
          </select>
        </label>
        <label className="sm:col-span-2">
          <span className={rotulo}>Natureza da operação</span>
          <input
            className="campo mt-1 w-full"
            value={form.natureza_operacao}
            onChange={(e) => onAlterar('natureza_operacao', e.target.value)}
          />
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
          className="rounded-full px-4 py-2 text-sm font-medium text-gray-500 transition-colors hover:bg-gray-100"
        >
          Cancelar
        </button>
        <span className="text-xs text-gray-400">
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
      className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-100 disabled:opacity-50"
    >
      {carregando ? 'Carregando…' : '🔊 Ouvir gravação'}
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
    <div className="mt-2 max-w-md rounded-xl bg-gray-50 p-3">
      {texto && (
        <p className="text-xs text-gray-600">
          <span className="text-gray-400">{d.ressalva ? 'Observação' : 'Motivo'}:</span>{' '}
          “{texto}”
        </p>
      )}
      {d.audioKey && (
        <div className={texto ? 'mt-2' : ''}>
          <p className="text-[11px] font-medium text-gray-400">🎤 Registrado por voz</p>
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
  const atualizarPlaca = useAtualizarPlaca()
  const editar = useEditarNota()
  const excluir = useExcluirNota()
  const { data: gestores } = useGestores()

  const [magicUrl, setMagicUrl] = useState<string | null>(null)
  const [linkCopiado, setLinkCopiado] = useState(false)
  const [confirmandoFinanceiro, setConfirmandoFinanceiro] = useState(false)

  // Placa (Etapa A3): edição inline pelo admin
  const [editandoPlaca, setEditandoPlaca] = useState(false)
  const [placaEdicao, setPlacaEdicao] = useState('')

  // Edição dos dados da nota + exclusão (só antes de autorizar)
  const [form, setForm] = useState<FormEdicao | null>(null)
  const [confirmandoExcluir, setConfirmandoExcluir] = useState(false)

  const processandoFinanceiro = marcar.isPending || desfazer.isPending

  function abrirEdicao() {
    if (!nota) return
    setForm({
      emitente_nome: nota.emitente_nome ?? '',
      emitente_cnpj: nota.emitente_cnpj ?? '',
      valor: nota.valor != null ? (nota.valor / 100).toFixed(2).replace('.', ',') : '',
      numero: nota.numero ?? '',
      serie: nota.serie ?? '',
      data_emissao: nota.data_emissao ? nota.data_emissao.slice(0, 10) : '',
      natureza_operacao: nota.natureza_operacao ?? '',
      uf_emitente: nota.uf_emitente ?? '',
      gestor_id: nota.gestor_id ?? '',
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

    const campos: CamposEditaveisNota = {
      emitente_nome: emit,
      emitente_cnpj: digitosCnpj || null,
      valor: centavos,
      numero: form.numero.trim() || null,
      serie: form.serie.trim() || null,
      natureza_operacao: form.natureza_operacao.trim() || null,
      uf_emitente: form.uf_emitente || null,
    }
    if (form.gestor_id) campos.gestor_id = form.gestor_id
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
        navigate('/')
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

  function salvarPlaca() {
    if (!nota) return
    atualizarPlaca.mutate(
      { id: nota.id, placa: placaEdicao.trim() || null },
      {
        onSuccess: () => {
          setEditandoPlaca(false)
          toast.success(placaEdicao.trim() ? 'Placa salva.' : 'Placa removida.')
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

  function acaoFinanceiro(acao: 'enviar' | 'desfazer') {
    if (!nota) return
    if (acao === 'enviar') {
      marcar.mutate(nota.id, {
        onSuccess: () => {
          setConfirmandoFinanceiro(false)
          toast.success('Nota enviada ao financeiro.')
        },
      })
    } else {
      desfazer.mutate(nota.id, {
        onSuccess: () => toast.success('Envio ao financeiro desfeito.'),
      })
    }
  }

  if (isLoading) return <SkeletonDetalhe />

  const naoEncontrada = error instanceof ApiError && error.status === 404
  if (naoEncontrada) {
    return (
      <div className="mx-auto max-w-md animate-fade-in rounded-3xl bg-white p-10 text-center shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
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

  return (
    <div className="animate-fade-in space-y-6">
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
              {nota.ressalva && (
                <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800">
                  com ressalva
                </span>
              )}
              {/* Etapa 6.3: dados relevantes sempre visíveis no topo */}
              {nota.placa && (
                <span className="rounded-full bg-gray-100 px-2.5 py-1 font-mono text-xs font-medium text-gray-700">
                  🚚 {nota.placa}
                </span>
              )}
              {nota.estoque && (
                <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700">
                  📦 pede códigos
                </span>
              )}
              {nota.gestor_nome && (
                <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-600">
                  → {nota.gestor_nome}
                </span>
              )}
            </div>
            <h1 className="mt-3 text-xl font-semibold tracking-tight text-gray-900">
              {nota.emitente_nome}
            </h1>
            {nota.resumo_ia && (
              <p className="mt-2 max-w-xl text-sm text-gray-600">
                ✨ {nota.resumo_ia}
              </p>
            )}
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

        {nota.ressalva && (
          <div className="mt-4 rounded-2xl border border-amber-100 bg-amber-50 p-4 text-sm text-amber-800">
            <span className="font-medium">Observação do gestor (ressalva):</span>{' '}
            “{nota.ressalva}”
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

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={aoEnviarWhatsApp}
              disabled={enviarWa.isPending}
              className="btn-success px-5"
            >
              {enviarWa.isPending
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

      {/* Guias de pagamento (Etapa 2) — geradas na tela Notas */}
      {nota.guias.length > 0 && (
        <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
          <h2 className="text-sm font-semibold text-gray-900">Guia de pagamento</h2>
          <div className="mt-3 space-y-2">
            {nota.guias.map((g) => (
              <div
                key={g.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-gray-50 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-900">
                    {g.numero}
                    {g.status === 'substituida' && (
                      <span className="ml-2 rounded-full bg-gray-200 px-2 py-0.5 text-[11px] font-medium text-gray-600">
                        substituída
                      </span>
                    )}
                    {g.status === 'ativa' && (
                      <span className="ml-2 rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-medium text-green-700">
                        ativa
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-gray-500">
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
                  className="shrink-0 rounded-full border border-gray-200 bg-white px-4 py-2 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-100"
                >
                  ⬇️ Baixar PDF
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Códigos de estoque preenchidos pelo gestor na aprovação (Etapa 5) */}
      {nota.codigos_itens && (
        <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
          <h2 className="text-sm font-semibold text-gray-900">📦 Códigos de estoque</h2>
          <p className="mt-1 text-xs text-gray-500">
            Preenchidos por <strong>{nota.codigos_itens.por}</strong> em{' '}
            {dataHoraBr(nota.codigos_itens.em)}, na aprovação. O PDF da nota sai com uma
            página extra com esta tabela.
          </p>
          <div className="mt-3 divide-y divide-gray-100 rounded-2xl border border-gray-100">
            {nota.codigos_itens.itens && nota.itens.length > 0 ? (
              nota.itens.map((item, i) => (
                <div key={i} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <span className="min-w-0 truncate text-gray-700">{item.descricao}</span>
                  <span
                    className={`shrink-0 font-mono font-semibold ${
                      nota.codigos_itens?.itens?.[i] ? 'text-gray-900' : 'text-gray-300'
                    }`}
                  >
                    {nota.codigos_itens?.itens?.[i] ?? '—'}
                  </span>
                </div>
              ))
            ) : (
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <span className="text-gray-700">Código da nota</span>
                <span className="shrink-0 font-mono font-semibold text-gray-900">
                  {nota.codigos_itens.geral ?? '—'}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Dados da nota */}
      <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-gray-900">Dados da nota</h2>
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
                    : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-100'
                }`}
              >
                📦 {nota.estoque ? 'Pede códigos ✓' : 'Pedir códigos'}
              </button>
            )}
            {!podeEditar && nota.estoque && (
              <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-700">
                📦 pede códigos de estoque
              </span>
            )}
            {podeEditar && !editando && (
              <button
                type="button"
                onClick={abrirEdicao}
                className="rounded-full border border-gray-200 bg-white px-3 py-1 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-100"
              >
                ✏️ Editar
              </button>
            )}
          </div>
        </div>
        {editando && form ? (
          <EditorDadosNota
            form={form}
            gestores={gestores ?? []}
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
          <Campo rotulo="CNPJ do emitente">{cnpj(nota.emitente_cnpj)}</Campo>
          <Campo rotulo="Data de emissão">{dataBr(nota.data_emissao)}</Campo>
          <Campo rotulo="UF do emitente">{nota.uf_emitente ?? '—'}</Campo>
          <Campo rotulo="Natureza da operação">
            {nota.natureza_operacao ?? '—'}
          </Campo>
          <Campo rotulo="Gestor responsável">{nota.gestor_nome ?? '—'}</Campo>
          <div>
            <dt className="text-xs text-gray-400">Placa do veículo</dt>
            <dd className="mt-0.5 text-sm text-gray-800">
              {editandoPlaca ? (
                <span className="flex flex-wrap items-center gap-2">
                  <input
                    value={placaEdicao}
                    onChange={(e) => setPlacaEdicao(e.target.value.toUpperCase())}
                    placeholder="ABC1D23"
                    maxLength={8}
                    className="campo h-8 w-28 font-mono uppercase"
                    aria-label="Placa do veículo"
                  />
                  <button
                    type="button"
                    onClick={salvarPlaca}
                    disabled={atualizarPlaca.isPending}
                    className="rounded-full bg-gray-900 px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-gray-700 disabled:opacity-50"
                  >
                    {atualizarPlaca.isPending ? 'Salvando…' : 'Salvar'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditandoPlaca(false)}
                    disabled={atualizarPlaca.isPending}
                    className="text-xs text-gray-500 hover:underline"
                  >
                    Cancelar
                  </button>
                </span>
              ) : (
                <span className="flex flex-wrap items-center gap-2">
                  {nota.placa ? (
                    <span className="font-mono font-medium">{nota.placa}</span>
                  ) : nota.placa_ausente ? (
                    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                      ⚠ sem placa
                    </span>
                  ) : (
                    '—'
                  )}
                  {nota.placa &&
                    (nota.placa_origem === 'regex' || nota.placa_origem === 'ia') && (
                      <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700">
                        extraída automaticamente
                      </span>
                    )}
                  <button
                    type="button"
                    onClick={() => {
                      setPlacaEdicao(nota.placa ?? '')
                      setEditandoPlaca(true)
                    }}
                    className="text-xs font-medium text-blue-600 hover:underline"
                  >
                    {nota.placa ? 'Editar' : 'Preencher'}
                  </button>
                </span>
              )}
            </dd>
          </div>
          <div className="col-span-2 sm:col-span-3">
            <dt className="text-xs text-gray-400">Chave de acesso</dt>
            <dd className="mt-0.5 break-all font-mono text-sm text-gray-800">
              {nota.chave_acesso ?? '—'}
            </dd>
          </div>
          <Campo rotulo="Criada em">{dataHoraBr(nota.criada_em)}</Campo>
          <Campo rotulo="Atualizada em">{dataHoraBr(nota.atualizada_em)}</Campo>
        </dl>
        )}
      </div>

      {/* Arquivos */}
      <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
        <h2 className="text-sm font-semibold text-gray-900">Arquivos</h2>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => abrirArquivo(caminhoArquivo(nota.id))}
            className="rounded-full bg-gray-900 px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-gray-700"
          >
            Ver documento
          </button>
          {nota.boleto_r2_key && (
            <button
              type="button"
              onClick={() => abrirArquivo(caminhoBoleto(nota.id))}
              className="rounded-full border border-gray-200 bg-white px-5 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
            >
              Ver boleto
            </button>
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
        {nota.snapshot_hash && (
          <div className="mt-4 rounded-2xl bg-gray-50 p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-gray-400">
              Snapshot original (prova de auditoria)
            </p>
            <p className="mt-2 break-all font-mono text-xs text-gray-700">
              SHA-256: {nota.snapshot_hash}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={copiarHash}
                className="rounded-full border border-gray-200 bg-white px-4 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-100"
              >
                Copiar hash
              </button>
              <button
                type="button"
                onClick={baixarSnapshot}
                className="rounded-full border border-gray-200 bg-white px-4 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-100"
              >
                ⬇ Baixar original
              </button>
              {nota.snapshot_criado_em && (
                <span className="text-xs text-gray-400">
                  gravado em {dataHoraBr(nota.snapshot_criado_em)}
                </span>
              )}
            </div>
            <p className="mt-2 text-xs text-gray-400">
              Cópia imutável do arquivo exatamente como chegou — ninguém apaga
              nem sobrescreve.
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
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-800">
                    {labelEvento(evento.tipo_evento)}
                  </p>
                  <p className="text-xs text-gray-400">
                    {dataHoraBr(evento.criado_em)}
                  </p>
                  <DetalheEvento notaId={nota.id} detalhes={evento.detalhes} />
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>

      {/* Excluir nota (só antes de autorizar) */}
      {podeEditar && (
        <div className="rounded-3xl border border-red-100 bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
          <h2 className="text-sm font-semibold text-gray-900">Excluir nota</h2>
          <p className="mt-2 text-sm text-gray-500">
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
                  className="rounded-full px-4 py-2 text-sm font-medium text-gray-500 transition-colors hover:bg-gray-100"
                >
                  Cancelar
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmandoExcluir(true)}
                className="rounded-full border border-red-200 bg-white px-5 py-2 text-sm font-medium text-red-600 transition-colors hover:bg-red-50"
              >
                🗑️ Excluir nota
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
