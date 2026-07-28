import {
  Buildings,
  Check,
  Lightning,
  Package,
  Prohibit,
  Ruler,
  Warning,
} from '@phosphor-icons/react'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import SelectBonito from '../components/SelectBonito'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  analisarDocumento,
  ApiError,
  criarNota,
  listarCategorias,
  listarGestores,
  type AlertaRecusa,
  type Categoria,
  type DadosNovaNota,
  type Gestor,
  type NotaExistente,
  type PossivelFilial,
  type Recorrencia,
  type ResultadoAnalise,
} from '../lib/api'
import { cnpj, dataBr, dinheiro, parseDinheiroBr, STATUS_LABEL, TIPO_LABEL } from '../lib/formato'

const TAMANHO_MAX = 10 * 1024 * 1024 // 10 MB

type Modo = 'inicio' | 'analisando' | 'preview' | 'manual'

function extensao(nome: string): string {
  const partes = nome.toLowerCase().split('.')
  return partes.length > 1 ? (partes.pop() ?? '') : ''
}

function CaixaErro({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-red-100 bg-red-50 p-4 text-sm text-red-700">
      {children}
    </div>
  )
}

function CaixaAviso({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-amber-100 bg-amber-50 p-4 text-sm text-amber-800">
      {children}
    </div>
  )
}

// Etapa 1.1: nota duplicada — mostra a existente e leva até ela
function CaixaDuplicata({ existente }: { existente: NotaExistente }) {
  const quando = existente.respondida_em
    ? ` (${STATUS_LABEL[existente.status].toLowerCase()} em ${dataBr(existente.respondida_em)}${
        existente.gestor_nome ? ` por ${existente.gestor_nome}` : ''
      })`
    : ''
  return (
    <div className="rounded-2xl border border-red-100 bg-red-50 p-4 text-sm text-red-700">
      <p>
        <strong>Esta nota já está no sistema</strong> — NF{' '}
        {existente.numero ?? 'sem número'}
        {existente.serie ? `/${existente.serie}` : ''} ·{' '}
        {existente.emitente_nome ?? '(sem nome)'} · status:{' '}
        <strong>{STATUS_LABEL[existente.status]}</strong>
        {quando}
      </p>
      <Link
        to={`/notas/${existente.id}`}
        className="mt-3 inline-block rounded-full bg-red-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-red-700"
      >
        Abrir nota existente
      </Link>
    </div>
  )
}

// Etapa 1.2: raiz de CNPJ conhecida, unidade nova — provável filial do grupo
function CaixaFilial({ filial }: { filial: PossivelFilial }) {
  return (
    <div className="rounded-2xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-800">
      <p className="font-semibold">
        <Buildings className="inline align-[-0.15em]" /> Possível filial de {filial.nome ?? cnpj(filial.cnpj)}
      </p>
      <p className="mt-1">
        A raiz do CNPJ já é conhecida, mas esta unidade é nova. Ao salvar, ela
        ganha um cadastro próprio de fornecedor, agrupado com as outras
        unidades na tela Fornecedores.
      </p>
    </div>
  )
}

// C3: alerta de recusa anterior parecida deste fornecedor
function CaixaAlertaRecusa({ alerta }: { alerta: AlertaRecusa }) {
  return (
    <div className="rounded-2xl border border-orange-200 bg-orange-50 p-4 text-sm text-orange-800">
      <p className="font-semibold">
        <Warning className="inline align-[-0.15em]" /> Uma nota parecida deste fornecedor já foi recusada
        {alerta.data ? ` em ${dataBr(alerta.data)}` : ''}.
      </p>
      {alerta.motivo && <p className="mt-1">Motivo: “{alerta.motivo}”</p>}
    </div>
  )
}

function Rotulo({
  children,
  obrigatorio,
}: {
  children: React.ReactNode
  obrigatorio?: boolean
}) {
  return (
    <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">
      {children}
      {obrigatorio && <span className="text-red-500"> *</span>}
    </label>
  )
}

/** Mostra a conta da retenção enquanto o admin digita — a diferença entre o
 *  bruto e o líquido. Fica calado quando não há bruto; avisa quando o bruto
 *  ficou igual/menor que o líquido (aí não é retenção, é engano). */
function FaixaRetencao({ liquidoTexto, brutoTexto }: { liquidoTexto: string; brutoTexto: string }) {
  if (!brutoTexto.trim()) return null
  const bruto = parseDinheiroBr(brutoTexto)
  const liquido = parseDinheiroBr(liquidoTexto)
  if (bruto === null || liquido === null) return null
  if (bruto <= liquido) {
    return (
      <p className="mt-1 text-xs font-medium text-amber-700">
        O bruto precisa ser maior que o líquido. Sem retenção? Deixe em branco.
      </p>
    )
  }
  return (
    <p className="mt-1 text-xs text-[var(--texto-2)]">
      Retenção: <span className="font-medium text-[var(--texto-medio)]">{dinheiro(bruto - liquido)}</span> — o
      gestor vê só o líquido.
    </p>
  )
}

// Estilo canônico de input do design system (index.css) — era uma string
// duplicada em 3 telas, cada uma ligeiramente diferente
const inputClasses = 'campo'

// Valor sentinela do seletor de destinatário: "Estoque" (fila compartilhada,
// 0036). Não é id de gestor — o submit manda rota_estoque:true em vez de gestor_id.
const ROTA_ESTOQUE = '__estoque__'

// Rótulo de cada destinatário no select (manutenção mostra a região; avulso é "aprovador")
function rotuloDestinatario(g: Gestor): string {
  if (g.tipo === 'manutencao') {
    return `${g.nome}${g.regiao ? ` — manutenção (${g.regiao})` : ' — manutenção'}`
  }
  return `${g.nome} — aprovador`
}

// Categoria agora vem da lista EDITÁVEL do sistema (Fase 1) — exibe capitalizada
function rotuloCategoria(nome: string): string {
  if (nome.toLowerCase() === 'gnre') return 'GNRE'
  return nome.charAt(0).toUpperCase() + nome.slice(1)
}

// Fase 4: uma regra do motor casou com esta nota — mostra o que vai acontecer
// (em destaque forte quando ela AUTO-aprova, pra nunca aprovar em silêncio)
function CaixaRegra({ regra }: { regra: { nome: string; auto_aprovavel: boolean } }) {
  if (regra.auto_aprovavel) {
    return (
      <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        <p className="font-semibold"><Lightning className="inline align-[-0.15em]" /> Esta nota será AUTO-APROVADA ao salvar</p>
        <p className="mt-1">
          A regra “{regra.nome}” está com auto-aprovação ligada e esta nota se
          encaixa nela (dentro do teto). Ao salvar, ela entra DIRETO na fila a
          pagar, sem passar pelo gestor — fica registrado na auditoria.
        </p>
      </div>
    )
  }
  return (
    <div className="rounded-2xl bg-blue-50 p-4 text-sm text-blue-800">
      <Ruler className="inline align-[-0.15em]" /> A regra “{regra.nome}” se aplica a esta nota (veja a tela Regras).
    </div>
  )
}

// Fase 1: fornecedor com estado "bloqueado" — aviso alto, não impede salvar
function CaixaBloqueado({ nome }: { nome: string | null }) {
  return (
    <div className="rounded-2xl border-2 border-red-200 bg-red-50 p-4 text-sm text-red-800">
      <p className="font-semibold">
        <Prohibit className="inline align-[-0.15em]" /> Fornecedor BLOQUEADO{nome ? ` — ${nome}` : ''}
      </p>
      <p className="mt-1">
        Este CNPJ está marcado como bloqueado no cadastro de fornecedores.
        Você ainda pode salvar a nota, mas confira o motivo antes de seguir —
        um aviso também vai pra Central (sininho).
      </p>
    </div>
  )
}

const RECORRENCIAS: { valor: Recorrencia; label: string }[] = [
  { valor: 'mensal', label: 'Mensal' },
  { valor: 'bimestral', label: 'Bimestral' },
  { valor: 'trimestral', label: 'Trimestral' },
  { valor: 'semestral', label: 'Semestral' },
  { valor: 'anual', label: 'Anual' },
]

// As 27 UFs — usada no select do formulário manual de NFS-e
const UFS = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT',
  'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
]

export default function NovaNota() {
  const navigate = useNavigate()
  const inputArquivoRef = useRef<HTMLInputElement>(null)

  const [modo, setModo] = useState<Modo>('inicio')
  const [arquivo, setArquivo] = useState<File | null>(null)
  const [arrastando, setArrastando] = useState(false)
  const [erroArquivo, setErroArquivo] = useState<string | null>(null)

  const [analise, setAnalise] = useState<ResultadoAnalise | null>(null)
  const [erroAnalise, setErroAnalise] = useState<string | null>(null)
  // C3: recusa anterior parecida (estado próprio pra valer também no modo
  // manual da NFS-e, que não guarda o resultado da análise inteiro)
  const [alertaRecusa, setAlertaRecusa] = useState<AlertaRecusa | null>(null)
  // Etapa 1: duplicata detectada na análise (vale no preview e no manual) e
  // possível filial (raiz de CNPJ conhecida, unidade nova)
  const [notaExistente, setNotaExistente] = useState<NotaExistente | null>(null)
  const [possivelFilial, setPossivelFilial] = useState<PossivelFilial | null>(null)
  // Duplicata devolvida pelo SALVAR (409) — ex.: o número foi editado pra um já usado
  const [duplicataSalvar, setDuplicataSalvar] = useState<NotaExistente | null>(null)
  // true quando o arquivo analisado é PDF (DANFE/NFS-e) — dados são "melhor
  // esforço", diferente do XML, que é sempre confiável
  const [origemPdf, setOrigemPdf] = useState(false)
  // avisos da leitura automática do PDF de NFS-e, mostrados no formulário manual
  const [avisosManual, setAvisosManual] = useState<string[]>([])

  // formulário manual (NFS-e) — também usado pra prefill quando o PDF é lido
  const [emitenteNome, setEmitenteNome] = useState('')
  const [emitenteCnpj, setEmitenteCnpj] = useState('')
  const [numero, setNumero] = useState('')
  const [valorTexto, setValorTexto] = useState('')
  // Valor BRUTO dos serviços (NFS-e com retenção de ISS/IR/INSS/PIS/COFINS…).
  // Fica vazio quando não há retenção — aí o bruto é igual ao líquido e o
  // sistema não guarda nada (o canônico é sempre o líquido, que é o que se paga).
  const [valorBrutoTexto, setValorBrutoTexto] = useState('')
  const [dataEmissao, setDataEmissao] = useState('')
  const [ufEmitente, setUfEmitente] = useState('')
  const [placa, setPlaca] = useState('')
  // nome do emitente editável no preview de NF-e/CT-e lido de PDF (o XML nunca precisa disso)
  const [emitenteNomePdf, setEmitenteNomePdf] = useState('')

  // gestor
  const [gestores, setGestores] = useState<Gestor[]>([])
  const [erroGestores, setErroGestores] = useState<string | null>(null)
  const [gestorId, setGestorId] = useState('')

  // boleto (opcional)
  const [boleto, setBoleto] = useState<File | null>(null)
  const [erroBoleto, setErroBoleto] = useState<string | null>(null)
  const [boletoVencimento, setBoletoVencimento] = useState('')
  const [boletoValorTexto, setBoletoValorTexto] = useState('')

  // conta / recorrência (opcional) — categoria vem da lista editável (Fase 1)
  const [categorias, setCategorias] = useState<Categoria[]>([])
  const [categoria, setCategoria] = useState('')
  const [categoriaSugerida, setCategoriaSugerida] = useState<string | null>(null)
  const [recorrente, setRecorrente] = useState(false)
  const [recorrencia, setRecorrencia] = useState<Recorrencia>('mensal')

  // Política do fornecedor (Fase 1): origem do vencimento sugerido + bloqueio
  const [vencimentoOrigem, setVencimentoOrigem] = useState<'documento' | 'fornecedor' | 'regra' | null>(null)
  const [bloqueado, setBloqueado] = useState<{ nome: string | null } | null>(null)

  const [salvando, setSalvando] = useState(false)
  const [erroSalvar, setErroSalvar] = useState<string | null>(null)

  useEffect(() => {
    listarGestores()
      .then(setGestores)
      .catch((e: Error) => setErroGestores(e.message))
    listarCategorias()
      .then(setCategorias)
      .catch(() => setCategorias([])) // sem a lista, o campo fica vazio (não trava)
  }, [])

  function reiniciar() {
    setModo('inicio')
    setArquivo(null)
    setErroArquivo(null)
    setAnalise(null)
    setErroAnalise(null)
    setAlertaRecusa(null)
    setNotaExistente(null)
    setPossivelFilial(null)
    setDuplicataSalvar(null)
    setOrigemPdf(false)
    setAvisosManual([])
    setEmitenteNome('')
    setEmitenteCnpj('')
    setNumero('')
    setValorTexto('')
    // D4 do plano Mesa: o bruto não era limpo — trocar de arquivo carregava a
    // retenção do anterior
    setValorBrutoTexto('')
    setDataEmissao('')
    setUfEmitente('')
    setPlaca('')
    setEmitenteNomePdf('')
    setGestorId('')
    setBoleto(null)
    setErroBoleto(null)
    setBoletoVencimento('')
    setBoletoValorTexto('')
    setCategoria('')
    setCategoriaSugerida(null)
    setVencimentoOrigem(null)
    setBloqueado(null)
    setRecorrente(false)
    setRecorrencia('mensal')
    setErroSalvar(null)
    if (inputArquivoRef.current) inputArquivoRef.current.value = ''
  }

  function receberArquivo(file: File) {
    setErroArquivo(null)
    setErroAnalise(null)
    setErroSalvar(null)

    const ext = extensao(file.name)
    if (ext !== 'xml' && ext !== 'pdf') {
      setErroArquivo('Só aceitamos arquivos .xml (NF-e/CT-e) ou .pdf (DANFE/NFS-e).')
      return
    }
    if (file.size > TAMANHO_MAX) {
      setErroArquivo('O arquivo é grande demais — o limite é 10 MB.')
      return
    }

    setArquivo(file)
    setAnalise(null)
    setGestorId('')
    setOrigemPdf(ext === 'pdf')
    setAvisosManual([])
    setEmitenteNomePdf('')
    // Sugestões da política do fornecedor (Fase 1) são POR ARQUIVO — zera as
    // do anterior; a análise nova repõe o que existir
    setCategoriaSugerida(null)
    setVencimentoOrigem(null)
    setBloqueado(null)

    setModo('analisando')
    analisarDocumento(file)
      .then((resultado) => {
        setAlertaRecusa(resultado.alerta_recusa)
        setNotaExistente(resultado.nota_existente)
        setPossivelFilial(resultado.possivel_filial)
        setDuplicataSalvar(null)
        // Política do fornecedor (Fase 1): categoria padrão + vencimento
        // sugerido já entram preenchidos (sempre editáveis) + aviso de bloqueio
        setBloqueado(resultado.fornecedor_bloqueado)
        setCategoriaSugerida(resultado.categoria_sugerida)
        if (resultado.categoria_sugerida) setCategoria(resultado.categoria_sugerida)
        if (resultado.vencimento_sugerido) {
          setBoletoVencimento(resultado.vencimento_sugerido)
          setVencimentoOrigem(resultado.vencimento_origem)
        }
        if (resultado.dados.tipo === 'nfse') {
          // NFS-e: prefill do formulário manual — sempre editável antes de salvar
          setEmitenteNome(resultado.dados.emitente_nome ?? '')
          setEmitenteCnpj(resultado.dados.emitente_cnpj ?? '')
          setNumero(resultado.dados.numero ?? '')
          setValorTexto(
            resultado.dados.valor !== null
              ? (resultado.dados.valor / 100).toFixed(2).replace('.', ',')
              : '',
          )
          // Só vem preenchido quando a IA achou retenção (bruto > líquido)
          setValorBrutoTexto(
            resultado.dados.valor_bruto !== null
              ? (resultado.dados.valor_bruto / 100).toFixed(2).replace('.', ',')
              : '',
          )
          setDataEmissao(resultado.dados.data_emissao ?? '')
          setUfEmitente(resultado.dados.uf_emitente ?? '')
          setPlaca(resultado.placa ?? '')
          setAvisosManual(resultado.avisos)
          setModo('manual')
          return
        }
        setAnalise(resultado)
        setEmitenteNomePdf(resultado.dados.emitente_nome ?? '')
        // Fornecedor cujo aprovador padrão é o Estoque: já pré-seleciona "Estoque"
        setGestorId(
          resultado.fornecedor_rota_estoque ? ROTA_ESTOQUE : resultado.gestor_sugerido_id ?? '',
        )
        setModo('preview')
      })
      .catch((e: Error) => {
        setErroAnalise(e.message)
        setModo('inicio')
      })
  }

  function aoSoltar(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setArrastando(false)
    const file = e.dataTransfer.files?.[0]
    if (file) receberArquivo(file)
  }

  function receberBoleto(file: File | null) {
    setErroBoleto(null)
    if (!file) {
      setBoleto(null)
      return
    }
    if (extensao(file.name) !== 'pdf') {
      setErroBoleto('O boleto precisa ser um arquivo PDF.')
      return
    }
    if (file.size > TAMANHO_MAX) {
      setErroBoleto('O boleto é grande demais — o limite é 10 MB.')
      return
    }
    setBoleto(file)
  }

  async function salvar() {
    if (!arquivo) return
    setErroSalvar(null)

    if (!gestorId) {
      setErroSalvar('Selecione quem aprova (um gestor ou o Estoque) antes de salvar.')
      return
    }

    const paraEstoque = gestorId === ROTA_ESTOQUE
    const dados: DadosNovaNota = {
      tipo: modo === 'preview' && analise ? analise.dados.tipo : 'nfse',
      ...(paraEstoque ? { rota_estoque: true } : { gestor_id: gestorId }),
    }

    // NF-e/CT-e lido de PDF: o nome pode ter sido corrigido/preenchido na tela
    if (modo === 'preview' && origemPdf && emitenteNomePdf.trim()) {
      dados.emitente_nome = emitenteNomePdf.trim()
    }

    if (modo === 'manual') {
      if (!emitenteNome.trim()) {
        setErroSalvar('Informe o nome do emitente.')
        return
      }
      const valorCentavos = parseDinheiroBr(valorTexto)
      if (valorCentavos === null || valorCentavos <= 0) {
        setErroSalvar('Informe o valor da nota (ex.: 1.234,56).')
        return
      }
      dados.emitente_nome = emitenteNome.trim()
      if (emitenteCnpj.trim()) dados.emitente_cnpj = emitenteCnpj.trim()
      if (numero.trim()) dados.numero = numero.trim()
      dados.valor = valorCentavos
      // Bruto é opcional e só faz sentido MAIOR que o líquido (aí a diferença é
      // a retenção). Preenchido igual/menor é engano — avisa em vez de deixar o
      // servidor descartar em silêncio.
      if (valorBrutoTexto.trim()) {
        const brutoCentavos = parseDinheiroBr(valorBrutoTexto)
        if (brutoCentavos === null || brutoCentavos <= 0) {
          setErroSalvar('O valor bruto não parece válido (ex.: 1.234,56).')
          return
        }
        if (brutoCentavos <= valorCentavos) {
          setErroSalvar(
            'O valor bruto precisa ser MAIOR que o líquido. Se não houve retenção, deixe o bruto em branco.',
          )
          return
        }
        dados.valor_bruto = brutoCentavos
      }
      if (dataEmissao) dados.data_emissao = dataEmissao
      if (ufEmitente) dados.uf_emitente = ufEmitente
      if (placa.trim()) dados.placa = placa.trim()
    }

    if (boletoVencimento) dados.boleto_vencimento = boletoVencimento
    if (boletoValorTexto.trim()) {
      const boletoCentavos = parseDinheiroBr(boletoValorTexto)
      if (boletoCentavos === null) {
        setErroSalvar('O valor do boleto não parece válido (ex.: 1.234,56).')
        return
      }
      dados.boleto_valor = boletoCentavos
    }

    // categoria (opcional) e recorrência (liga os lembretes de vencimento)
    if (categoria) dados.categoria = categoria
    if (recorrente) {
      if (!boletoVencimento) {
        setErroSalvar(
          'Conta recorrente precisa do vencimento do boleto pra gerar os lembretes.',
        )
        return
      }
      dados.recorrente = true
      dados.recorrencia = recorrencia
    }

    setSalvando(true)
    setDuplicataSalvar(null)
    try {
      const { nota, auto_aprovada } = await criarNota({ arquivo, boleto, dados })
      if (auto_aprovada) {
        // Fase 4: dinheiro nunca é aprovado em silêncio — avisa em destaque
        toast.success(' Nota cadastrada e AUTO-APROVADA por regra — já está na fila a pagar.', {
          duration: 8000,
        })
      } else {
        toast.success('Nota cadastrada com sucesso!')
      }
      navigate(`/notas/${nota.id}`)
    } catch (e) {
      const msg = (e as Error).message
      // Duplicata barrada no salvar (Etapa 1): mostra a nota existente
      if (e instanceof ApiError && e.nota_existente) {
        setDuplicataSalvar(e.nota_existente)
        setErroSalvar(null)
      } else {
        setErroSalvar(msg)
      }
      toast.error(msg)
      setSalvando(false)
    }
  }

  const mostrarFormulario = modo === 'preview' || modo === 'manual'
  const salvarBloqueado =
    salvando || (modo === 'preview' && analise?.duplicada === true)

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">
            Nova nota
          </h1>
          <p className="mt-1 text-sm text-[var(--texto-2)]">
            Envie o XML ou o PDF da nota — a gente tenta ler os dados
            automaticamente.
          </p>
        </div>
        <Link
          to="/importar"
          className="rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-2 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)]"
        >
          Importar vários de uma vez
        </Link>
      </div>

      {/* Passo 1 — arquivo */}
      <div className="card p-6">
        <h2 className="text-sm font-semibold text-[var(--texto)]">1. Documento</h2>

        {!arquivo || modo === 'inicio' || modo === 'analisando' ? (
          <div
            onDragOver={(e) => {
              e.preventDefault()
              setArrastando(true)
            }}
            onDragLeave={() => setArrastando(false)}
            onDrop={aoSoltar}
            onClick={() => inputArquivoRef.current?.click()}
            className={`mt-4 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
              arrastando
                ? 'border-blue-400 bg-blue-50'
                : 'border-[var(--separador)] bg-[var(--fundo-sutil)] hover:border-blue-300 hover:bg-blue-50/50'
            }`}
          >
            {modo === 'analisando' ? (
              <>
                <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-blue-200 border-t-blue-600" />
                <p className="mt-3 text-sm font-medium text-[var(--texto-medio)]">
                  Lendo o arquivo…
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-medium text-[var(--texto-medio)]">
                  Arraste o arquivo aqui ou clique para escolher
                </p>
                <p className="mt-1 text-xs text-[var(--texto-2)]">
                  XML (NF-e/CT-e) ou PDF (DANFE ou NFS-e) · até 10 MB
                </p>
              </>
            )}
            <input
              ref={inputArquivoRef}
              type="file"
              accept=".xml,.pdf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) receberArquivo(file)
              }}
            />
          </div>
        ) : (
          <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl bg-[var(--fundo-sutil)] px-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-[var(--texto)]">
                {arquivo.name}
              </p>
              <p className="text-xs text-[var(--texto-2)]">
                {(arquivo.size / 1024).toFixed(0)} KB
              </p>
            </div>
            <button
              type="button"
              onClick={reiniciar}
              className="shrink-0 rounded-full px-3 py-1.5 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-3)]"
            >
              Trocar arquivo
            </button>
          </div>
        )}

        {erroArquivo && (
          <div className="mt-4">
            <CaixaErro>{erroArquivo}</CaixaErro>
          </div>
        )}

        {erroAnalise && (
          <div className="mt-4 space-y-3">
            <CaixaErro>{erroAnalise}</CaixaErro>
            {arquivo && (
              <button
                type="button"
                onClick={() => {
                  setErroAnalise(null)
                  setModo('manual')
                }}
                className="rounded-full bg-[var(--acao-forte)] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[var(--acao-forte-hover)]"
              >
                Preencher manualmente como NFS-e
              </button>
            )}
          </div>
        )}
      </div>

      {/* Preview do XML analisado */}
      {modo === 'preview' && analise && (
        <div className="card p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <span className="inline-block rounded-full bg-blue-100 px-2.5 py-1 text-xs font-medium text-blue-700">
                {TIPO_LABEL[analise.dados.tipo]}
              </span>
              {origemPdf ? (
                <input
                  type="text"
                  value={emitenteNomePdf}
                  onChange={(e) => setEmitenteNomePdf(e.target.value)}
                  placeholder="Nome do emitente (confira/corrija)"
                  className="mt-2 h-9 w-full rounded-xl border border-[var(--separador)] bg-[var(--fundo-sutil)] px-3 text-lg font-semibold text-[var(--texto)] outline-none focus:border-blue-400 focus:bg-[var(--fundo-elevado)] focus:ring-2 focus:ring-blue-100"
                />
              ) : (
                <h2 className="mt-2 truncate text-lg font-semibold text-[var(--texto)]">
                  {analise.dados.emitente_nome}
                </h2>
              )}
              <p className="text-sm text-[var(--texto-2)]">
                {cnpj(analise.dados.emitente_cnpj)}
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-xs uppercase tracking-wide text-[var(--texto-2)]">
                Valor
              </p>
              <p className="text-2xl font-semibold tracking-tight text-[var(--texto)]">
                {dinheiro(analise.dados.valor)}
              </p>
            </div>
          </div>

          <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-[var(--separador)] pt-5 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs text-[var(--texto-2)]">Número / Série</dt>
              <dd className="mt-0.5 text-[var(--texto)]">
                {analise.dados.numero ?? '—'}
                {analise.dados.serie ? ` / ${analise.dados.serie}` : ''}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--texto-2)]">Emissão</dt>
              <dd className="mt-0.5 text-[var(--texto)]">
                {dataBr(analise.dados.data_emissao)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--texto-2)]">UF do emitente</dt>
              <dd className="mt-0.5 text-[var(--texto)]">
                {analise.dados.uf_emitente ?? '—'}
              </dd>
            </div>
            {analise.placa && (
              <div>
                <dt className="text-xs text-[var(--texto-2)]">Placa do veículo</dt>
                <dd className="mt-0.5 font-mono text-[var(--texto)]">
                  {analise.placa}{' '}
                  <span className="text-xs font-sans text-blue-600">(extraída)</span>
                  {analise.placa_fora_frota && (
                    <span
                      className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 align-middle text-[11px] font-sans font-medium text-amber-800"
                      title="Essa placa não está no cadastro de veículos — confira. Pode ser digitação errada na nota, ou um caminhão novo ainda fora da frota."
                    >
                      <Warning className="inline align-[-0.15em]" /> fora da frota
                    </span>
                  )}
                </dd>
              </div>
            )}
            {analise.dados.natureza_operacao && (
              <div className="col-span-2 sm:col-span-3">
                <dt className="text-xs text-[var(--texto-2)]">Natureza da operação</dt>
                <dd className="mt-0.5 text-[var(--texto)]">
                  {analise.dados.natureza_operacao}
                </dd>
              </div>
            )}
          </dl>

          {analise.duplicada && (
            <div className="mt-5">
              {notaExistente ? (
                <CaixaDuplicata existente={notaExistente} />
              ) : (
                <CaixaErro>
                  <strong>Esta nota já foi cadastrada.</strong> Não é possível
                  salvá-la de novo.
                </CaixaErro>
              )}
            </div>
          )}

          {bloqueado && (
            <div className="mt-5">
              <CaixaBloqueado nome={bloqueado.nome} />
            </div>
          )}

          {analise.fornecedor_rota_estoque && (
            <div className="mt-5 rounded-2xl border border-purple-200 bg-purple-50 px-4 py-3 text-sm text-purple-800">
              <Package className="inline align-[-0.15em]" /> <strong>Vai pra fila do Estoque.</strong> O aprovador padrão deste
              fornecedor é o Estoque (fila compartilhada) — a nota não vai pro gestor
              regional; o pessoal do estoque autoriza.
            </div>
          )}

          {analise?.regra_aplicada && (
            <div className="mt-5">
              <CaixaRegra regra={analise.regra_aplicada} />
            </div>
          )}

          {possivelFilial && (
            <div className="mt-5">
              <CaixaFilial filial={possivelFilial} />
            </div>
          )}

          {!analise.duplicada && analise.avisos.length > 0 && (
            <div className="mt-5">
              <CaixaAviso>
                <ul className="list-inside list-disc space-y-1">
                  {analise.avisos.map((aviso, i) => (
                    <li key={i}>{aviso}</li>
                  ))}
                </ul>
              </CaixaAviso>
            </div>
          )}

          {alertaRecusa && (
            <div className="mt-5">
              <CaixaAlertaRecusa alerta={alertaRecusa} />
            </div>
          )}
        </div>
      )}

      {/* Formulário manual (NFS-e) */}
      {modo === 'manual' && (
        <div className="card p-6">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-[var(--texto)]">
              2. Dados da nota
            </h2>
            <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-700">
              NFS-e
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--texto-2)]">
            {avisosManual.length > 0
              ? 'Dados lidos automaticamente do PDF — confira e corrija o que precisar.'
              : 'Preencha os dados manualmente.'}
          </p>

          {avisosManual.length > 0 && (
            <div className="mt-4">
              <CaixaAviso>
                <ul className="list-inside list-disc space-y-1">
                  {avisosManual.map((aviso, i) => (
                    <li key={i}>{aviso}</li>
                  ))}
                </ul>
              </CaixaAviso>
            </div>
          )}

          {alertaRecusa && (
            <div className="mt-4">
              <CaixaAlertaRecusa alerta={alertaRecusa} />
            </div>
          )}

          {notaExistente && (
            <div className="mt-4">
              <CaixaDuplicata existente={notaExistente} />
            </div>
          )}

          {bloqueado && (
            <div className="mt-4">
              <CaixaBloqueado nome={bloqueado.nome} />
            </div>
          )}

          {possivelFilial && (
            <div className="mt-4">
              <CaixaFilial filial={possivelFilial} />
            </div>
          )}

          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Rotulo obrigatorio>Emitente</Rotulo>
              <input
                type="text"
                value={emitenteNome}
                onChange={(e) => setEmitenteNome(e.target.value)}
                placeholder="Razão social do prestador"
                className={inputClasses}
              />
            </div>
            <div>
              <Rotulo>CNPJ</Rotulo>
              <input
                type="text"
                value={emitenteCnpj}
                onChange={(e) => setEmitenteCnpj(e.target.value)}
                placeholder="00.000.000/0000-00"
                className={inputClasses}
              />
            </div>
            <div>
              <Rotulo>Número</Rotulo>
              <input
                type="text"
                value={numero}
                onChange={(e) => setNumero(e.target.value)}
                placeholder="Número da nota"
                className={inputClasses}
              />
            </div>
            <div>
              <Rotulo obrigatorio>Valor a pagar — líquido (R$)</Rotulo>
              <input
                type="text"
                inputMode="decimal"
                value={valorTexto}
                onChange={(e) => setValorTexto(e.target.value)}
                placeholder="1.234,56"
                className={inputClasses}
              />
              <p className="mt-1 text-xs text-[var(--texto-2)]">
                O que a empresa realmente paga — já descontadas as retenções.
              </p>
            </div>
            <div>
              <Rotulo>Valor bruto (R$)</Rotulo>
              <input
                type="text"
                inputMode="decimal"
                value={valorBrutoTexto}
                onChange={(e) => setValorBrutoTexto(e.target.value)}
                placeholder="Só se houve retenção"
                className={inputClasses}
              />
              <FaixaRetencao liquidoTexto={valorTexto} brutoTexto={valorBrutoTexto} />
            </div>
            <div>
              <Rotulo>Data de emissão</Rotulo>
              <input
                type="date"
                value={dataEmissao}
                onChange={(e) => setDataEmissao(e.target.value)}
                className={inputClasses}
              />
            </div>
            <div>
              <Rotulo>UF do prestador</Rotulo>
              <SelectBonito
                rotulo="UF do prestador"
                valor={ufEmitente}
                aoMudar={setUfEmitente}
                classeGatilho="w-full"
                opcoes={[
                  { valor: '', label: 'Não sei' },
                  ...UFS.map((uf) => ({ valor: uf, label: uf })),
                ]}
              />
            </div>
            <div>
              <Rotulo>Placa do veículo</Rotulo>
              <input
                type="text"
                value={placa}
                onChange={(e) => setPlaca(e.target.value.toUpperCase())}
                placeholder="ABC1D23"
                maxLength={8}
                className={`${inputClasses} font-mono uppercase`}
              />
              <p className="mt-1 text-xs text-[var(--texto-2)]">
                Preenchida sozinha quando está na descrição do serviço.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Gestor + boleto + salvar */}
      {mostrarFormulario && (
        <>
          <div className="card p-6">
            <h2 className="text-sm font-semibold text-[var(--texto)]">
              {modo === 'manual' ? '3' : '2'}. Destinatário (quem aprova)
            </h2>

            {/* De onde veio a sugestão automática */}
            {analise && analise.gestor_sugerido_id && analise.origem_sugestao === 'fornecedor' && (
              <p className="mt-2 text-xs text-blue-700">
                <Check size={12} weight="bold" className="inline align-[-0.1em]" /> Sugerido pelo histórico deste fornecedor.
              </p>
            )}
            {analise && analise.gestor_sugerido_id && analise.origem_sugestao === 'filial' && (
              <p className="mt-2 text-xs text-blue-700">
                <Check size={12} weight="bold" className="inline align-[-0.1em]" /> Sugerido pelo histórico de outra unidade deste grupo (mesma
                raiz de CNPJ).
              </p>
            )}
            {analise && analise.gestor_sugerido_id && analise.origem_sugestao === 'uf' && (
              <p className="mt-2 text-xs text-[var(--texto-2)]">
                Sugerido pela UF do emitente. Ao salvar, o sistema memoriza sua
                escolha pra este fornecedor.
              </p>
            )}
            {analise && analise.gestor_sugerido_id && analise.origem_sugestao === 'regra' && (
              <p className="mt-2 text-xs text-blue-700">
                <Check size={12} weight="bold" className="inline align-[-0.1em]" /> Definido pela regra “{analise.regra_aplicada?.nome}” (tela Regras).
              </p>
            )}
            {analise && analise.gestor_sugerido_id === null && (
              <div className="mt-3">
                <CaixaAviso>
                  Sem sugestão automática — selecione o destinatário manualmente.
                  Sua escolha fica salva pra este fornecedor.
                </CaixaAviso>
              </div>
            )}
            {erroGestores && (
              <div className="mt-3">
                <CaixaErro>{erroGestores}</CaixaErro>
              </div>
            )}

            <div className="mt-4">
              <Rotulo obrigatorio>Destinatário</Rotulo>
              <SelectBonito
                rotulo="Destinatário"
                valor={gestorId}
                aoMudar={setGestorId}
                classeGatilho={`w-full ${
                  analise && analise.gestor_sugerido_id === null && !gestorId
                    ? 'border-amber-300 ring-2 ring-amber-100'
                    : ''
                }`}
                opcoes={[
                  { valor: '', label: 'Selecione o destinatário…' },
                  { valor: ROTA_ESTOQUE, label: 'Estoque (fila compartilhada)' },
                  ...gestores.map((g) => ({ valor: g.id, label: rotuloDestinatario(g) })),
                ]}
              />
            </div>
          </div>

          <div className="card p-6">
            <h2 className="text-sm font-semibold text-[var(--texto)]">
              {modo === 'manual' ? '4' : '3'}. Boleto{' '}
              <span className="font-normal text-[var(--texto-2)]">
                (opcional · interno — o gestor não vê)
              </span>
            </h2>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Rotulo>Arquivo do boleto (PDF)</Rotulo>
                {boleto ? (
                  <div className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--fundo-sutil)] px-4 py-3">
                    <p className="min-w-0 truncate text-sm text-[var(--texto)]">
                      {boleto.name}
                    </p>
                    <button
                      type="button"
                      onClick={() => receberBoleto(null)}
                      className="shrink-0 rounded-full px-3 py-1.5 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-3)]"
                    >
                      Remover
                    </button>
                  </div>
                ) : (
                  <input
                    type="file"
                    accept=".pdf"
                    onChange={(e) => receberBoleto(e.target.files?.[0] ?? null)}
                    className="block w-full text-sm text-[var(--texto-medio)] file:mr-3 file:rounded-full file:border-0 file:bg-[var(--fundo-sutil-2)] file:px-4 file:py-2 file:text-sm file:font-medium file:text-[var(--texto-medio)] hover:file:bg-[var(--fundo-sutil-3)]"
                  />
                )}
                {erroBoleto && (
                  <p className="mt-2 text-sm text-red-600">{erroBoleto}</p>
                )}
              </div>
              <div>
                <Rotulo>Vencimento</Rotulo>
                <input
                  type="date"
                  value={boletoVencimento}
                  onChange={(e) => {
                    setBoletoVencimento(e.target.value)
                    setVencimentoOrigem(null) // mexeu à mão: some a etiqueta da sugestão
                  }}
                  className={inputClasses}
                />
                {vencimentoOrigem && boletoVencimento && (
                  <p className="mt-1 text-xs text-blue-700">
                    {vencimentoOrigem === 'documento'
                      ? ' Lido do próprio documento (duplicata/observação) — ajuste se precisar.'
                      : vencimentoOrigem === 'regra'
                        ? 'Sugerido por uma regra do motor (tela Regras) — ajuste se precisar.'
                        : ' Sugerido pela condição de pagamento do fornecedor — ajuste se precisar.'}
                  </p>
                )}
              </div>
              <div>
                <Rotulo>Valor do boleto (R$)</Rotulo>
                <input
                  type="text"
                  inputMode="decimal"
                  value={boletoValorTexto}
                  onChange={(e) => setBoletoValorTexto(e.target.value)}
                  placeholder="1.234,56"
                  className={inputClasses}
                />
              </div>
            </div>
          </div>

          {/* Categoria + conta recorrente */}
          <div className="card p-6">
            <h2 className="text-sm font-semibold text-[var(--texto)]">
              {modo === 'manual' ? '5' : '4'}. Conta{' '}
              <span className="font-normal text-[var(--texto-2)]">(opcional)</span>
            </h2>

            <div className="mt-4">
              <Rotulo>Categoria</Rotulo>
              <SelectBonito
                rotulo="Categoria"
                valor={categoria}
                aoMudar={setCategoria}
                classeGatilho="w-full"
                opcoes={[
                  { valor: '', label: 'Sem categoria' },
                  ...categorias.map((cat) => ({ valor: cat.nome, label: rotuloCategoria(cat.nome) })),
                ]}
              />
              {categoriaSugerida && categoria === categoriaSugerida && (
                <p className="mt-1 text-xs text-blue-700">
                  <Check size={12} weight="bold" className="inline align-[-0.1em]" /> Categoria padrão deste fornecedor — troque se precisar.
                </p>
              )}
              <p className="mt-1 text-xs text-[var(--texto-2)]">
                A lista de categorias é editável em Configurações.
              </p>
            </div>

            <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-2xl bg-[var(--fundo-sutil)] p-4">
              <input
                type="checkbox"
                checked={recorrente}
                onChange={(e) => setRecorrente(e.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 rounded accent-blue-600"
              />
              <span className="text-sm">
                <span className="font-medium text-[var(--texto)]">
                  Conta recorrente — enviar lembretes
                </span>
                <span className="mt-0.5 block text-xs text-[var(--texto-2)]">
                  Aparece na tela “Contas a pagar” com semáforo de vencimento
                  (energia, aluguel, seguro, GNRE…). Precisa do vencimento do
                  boleto informado acima.
                </span>
              </span>
            </label>

            {recorrente && (
              <div className="mt-4">
                <Rotulo obrigatorio>Periodicidade</Rotulo>
                <SelectBonito
                  rotulo="Periodicidade"
                  valor={recorrencia}
                  aoMudar={(v) => setRecorrencia(v as Recorrencia)}
                  classeGatilho="w-full"
                  opcoes={RECORRENCIAS.map((r) => ({ valor: r.valor, label: r.label }))}
                />
                {!boletoVencimento && (
                  <p className="mt-2 text-xs text-amber-700">
                    <Warning className="inline align-[-0.15em]" /> Informe o vencimento do boleto acima pra gerar os lembretes.
                  </p>
                )}
              </div>
            )}
          </div>

          {erroSalvar && <CaixaErro>{erroSalvar}</CaixaErro>}
          {duplicataSalvar && <CaixaDuplicata existente={duplicataSalvar} />}

          <button
            type="button"
            onClick={salvar}
            disabled={salvarBloqueado}
            className="btn-primary w-full"
          >
            {salvando
              ? 'Salvando…'
              : modo === 'preview' && analise?.duplicada
                ? 'Nota já cadastrada'
                : 'Salvar nota'}
          </button>
        </>
      )}
    </div>
  )
}
