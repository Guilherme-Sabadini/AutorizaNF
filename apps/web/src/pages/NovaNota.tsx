import { useEffect, useRef, useState, type DragEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  analisarDocumento,
  ApiError,
  criarNota,
  listarGestores,
  type AlertaRecusa,
  type CategoriaConta,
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
        🏢 Possível filial de {filial.nome ?? cnpj(filial.cnpj)}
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
        ⚠ Uma nota parecida deste fornecedor já foi recusada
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
    <label className="mb-1.5 block text-sm font-medium text-gray-700">
      {children}
      {obrigatorio && <span className="text-red-500"> *</span>}
    </label>
  )
}

const inputClasses =
  'h-11 w-full rounded-2xl border border-gray-200 bg-white px-4 text-sm text-gray-800 shadow-sm outline-none placeholder:text-gray-400 focus:border-blue-400 focus:ring-2 focus:ring-blue-100'

// Rótulo de cada destinatário no select (manutenção mostra a região; avulso é "aprovador")
function rotuloDestinatario(g: Gestor): string {
  if (g.tipo === 'manutencao') {
    return `${g.nome}${g.regiao ? ` — manutenção (${g.regiao})` : ' — manutenção'}`
  }
  return `${g.nome} — aprovador`
}

const CATEGORIAS: { valor: CategoriaConta; label: string }[] = [
  { valor: 'energia', label: 'Energia' },
  { valor: 'aluguel', label: 'Aluguel' },
  { valor: 'seguro', label: 'Seguro' },
  { valor: 'gnre', label: 'GNRE' },
  { valor: 'outros', label: 'Outros' },
]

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

  // conta / recorrência (opcional)
  const [categoria, setCategoria] = useState<CategoriaConta | ''>('')
  const [recorrente, setRecorrente] = useState(false)
  const [recorrencia, setRecorrencia] = useState<Recorrencia>('mensal')

  const [salvando, setSalvando] = useState(false)
  const [erroSalvar, setErroSalvar] = useState<string | null>(null)

  useEffect(() => {
    listarGestores()
      .then(setGestores)
      .catch((e: Error) => setErroGestores(e.message))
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

    setModo('analisando')
    analisarDocumento(file)
      .then((resultado) => {
        setAlertaRecusa(resultado.alerta_recusa)
        setNotaExistente(resultado.nota_existente)
        setPossivelFilial(resultado.possivel_filial)
        setDuplicataSalvar(null)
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
          setDataEmissao(resultado.dados.data_emissao ?? '')
          setUfEmitente(resultado.dados.uf_emitente ?? '')
          setPlaca(resultado.placa ?? '')
          setAvisosManual(resultado.avisos)
          setModo('manual')
          return
        }
        setAnalise(resultado)
        setEmitenteNomePdf(resultado.dados.emitente_nome ?? '')
        setGestorId(resultado.gestor_sugerido_id ?? '')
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
      setErroSalvar('Selecione o gestor responsável antes de salvar.')
      return
    }

    const dados: DadosNovaNota = {
      tipo: modo === 'preview' && analise ? analise.dados.tipo : 'nfse',
      gestor_id: gestorId,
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
      const nota = await criarNota({ arquivo, boleto, dados })
      toast.success('Nota cadastrada com sucesso!')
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
          <h1 className="text-2xl font-semibold tracking-tight text-gray-900">
            Nova nota
          </h1>
          <p className="mt-1 text-sm text-gray-500">
            Envie o XML ou o PDF da nota — a gente tenta ler os dados
            automaticamente.
          </p>
        </div>
        <Link
          to="/importar"
          className="rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
        >
          Importar vários de uma vez
        </Link>
      </div>

      {/* Passo 1 — arquivo */}
      <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
        <h2 className="text-sm font-semibold text-gray-900">1. Documento</h2>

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
                : 'border-gray-200 bg-gray-50 hover:border-blue-300 hover:bg-blue-50/50'
            }`}
          >
            {modo === 'analisando' ? (
              <>
                <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-blue-200 border-t-blue-600" />
                <p className="mt-3 text-sm font-medium text-gray-700">
                  Lendo o arquivo…
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-medium text-gray-700">
                  Arraste o arquivo aqui ou clique para escolher
                </p>
                <p className="mt-1 text-xs text-gray-400">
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
          <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl bg-gray-50 px-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-gray-800">
                {arquivo.name}
              </p>
              <p className="text-xs text-gray-400">
                {(arquivo.size / 1024).toFixed(0)} KB
              </p>
            </div>
            <button
              type="button"
              onClick={reiniciar}
              className="shrink-0 rounded-full px-3 py-1.5 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-200"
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
                className="rounded-full bg-gray-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-gray-700"
              >
                Preencher manualmente como NFS-e
              </button>
            )}
          </div>
        )}
      </div>

      {/* Preview do XML analisado */}
      {modo === 'preview' && analise && (
        <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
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
                  className="mt-2 h-9 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 text-lg font-semibold text-gray-900 outline-none focus:border-blue-400 focus:bg-white focus:ring-2 focus:ring-blue-100"
                />
              ) : (
                <h2 className="mt-2 truncate text-lg font-semibold text-gray-900">
                  {analise.dados.emitente_nome}
                </h2>
              )}
              <p className="text-sm text-gray-500">
                {cnpj(analise.dados.emitente_cnpj)}
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-xs uppercase tracking-wide text-gray-400">
                Valor
              </p>
              <p className="text-2xl font-semibold tracking-tight text-gray-900">
                {dinheiro(analise.dados.valor)}
              </p>
            </div>
          </div>

          <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-gray-100 pt-5 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs text-gray-400">Número / Série</dt>
              <dd className="mt-0.5 text-gray-800">
                {analise.dados.numero ?? '—'}
                {analise.dados.serie ? ` / ${analise.dados.serie}` : ''}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-gray-400">Emissão</dt>
              <dd className="mt-0.5 text-gray-800">
                {dataBr(analise.dados.data_emissao)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-gray-400">UF do emitente</dt>
              <dd className="mt-0.5 text-gray-800">
                {analise.dados.uf_emitente ?? '—'}
              </dd>
            </div>
            {analise.placa && (
              <div>
                <dt className="text-xs text-gray-400">Placa do veículo</dt>
                <dd className="mt-0.5 font-mono text-gray-800">
                  {analise.placa}{' '}
                  <span className="text-xs font-sans text-blue-600">(extraída)</span>
                </dd>
              </div>
            )}
            {analise.dados.natureza_operacao && (
              <div className="col-span-2 sm:col-span-3">
                <dt className="text-xs text-gray-400">Natureza da operação</dt>
                <dd className="mt-0.5 text-gray-800">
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
        <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-gray-900">
              2. Dados da nota
            </h2>
            <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-700">
              NFS-e
            </span>
          </div>
          <p className="mt-1 text-xs text-gray-400">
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
              <Rotulo obrigatorio>Valor (R$)</Rotulo>
              <input
                type="text"
                inputMode="decimal"
                value={valorTexto}
                onChange={(e) => setValorTexto(e.target.value)}
                placeholder="1.234,56"
                className={inputClasses}
              />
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
              <select
                value={ufEmitente}
                onChange={(e) => setUfEmitente(e.target.value)}
                className={inputClasses}
              >
                <option value="">Não sei</option>
                {UFS.map((uf) => (
                  <option key={uf} value={uf}>
                    {uf}
                  </option>
                ))}
              </select>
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
              <p className="mt-1 text-xs text-gray-400">
                Preenchida sozinha quando está na descrição do serviço.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Gestor + boleto + salvar */}
      {mostrarFormulario && (
        <>
          <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
            <h2 className="text-sm font-semibold text-gray-900">
              {modo === 'manual' ? '3' : '2'}. Destinatário (quem aprova)
            </h2>

            {/* De onde veio a sugestão automática */}
            {analise && analise.gestor_sugerido_id && analise.origem_sugestao === 'fornecedor' && (
              <p className="mt-2 text-xs text-blue-700">
                ✓ Sugerido pelo histórico deste fornecedor.
              </p>
            )}
            {analise && analise.gestor_sugerido_id && analise.origem_sugestao === 'filial' && (
              <p className="mt-2 text-xs text-blue-700">
                ✓ Sugerido pelo histórico de outra unidade deste grupo (mesma
                raiz de CNPJ).
              </p>
            )}
            {analise && analise.gestor_sugerido_id && analise.origem_sugestao === 'uf' && (
              <p className="mt-2 text-xs text-gray-500">
                Sugerido pela UF do emitente. Ao salvar, o sistema memoriza sua
                escolha pra este fornecedor.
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
              <select
                value={gestorId}
                onChange={(e) => setGestorId(e.target.value)}
                className={`${inputClasses} ${
                  analise && analise.gestor_sugerido_id === null && !gestorId
                    ? 'border-amber-300 ring-2 ring-amber-100'
                    : ''
                }`}
              >
                <option value="">Selecione o destinatário…</option>
                {gestores.map((g) => (
                  <option key={g.id} value={g.id}>
                    {rotuloDestinatario(g)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
            <h2 className="text-sm font-semibold text-gray-900">
              {modo === 'manual' ? '4' : '3'}. Boleto{' '}
              <span className="font-normal text-gray-400">
                (opcional · interno — o gestor não vê)
              </span>
            </h2>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Rotulo>Arquivo do boleto (PDF)</Rotulo>
                {boleto ? (
                  <div className="flex items-center justify-between gap-3 rounded-2xl bg-gray-50 px-4 py-3">
                    <p className="min-w-0 truncate text-sm text-gray-800">
                      {boleto.name}
                    </p>
                    <button
                      type="button"
                      onClick={() => receberBoleto(null)}
                      className="shrink-0 rounded-full px-3 py-1.5 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-200"
                    >
                      Remover
                    </button>
                  </div>
                ) : (
                  <input
                    type="file"
                    accept=".pdf"
                    onChange={(e) => receberBoleto(e.target.files?.[0] ?? null)}
                    className="block w-full text-sm text-gray-600 file:mr-3 file:rounded-full file:border-0 file:bg-gray-100 file:px-4 file:py-2 file:text-sm file:font-medium file:text-gray-700 hover:file:bg-gray-200"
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
                  onChange={(e) => setBoletoVencimento(e.target.value)}
                  className={inputClasses}
                />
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
          <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
            <h2 className="text-sm font-semibold text-gray-900">
              {modo === 'manual' ? '5' : '4'}. Conta{' '}
              <span className="font-normal text-gray-400">(opcional)</span>
            </h2>

            <div className="mt-4">
              <Rotulo>Categoria</Rotulo>
              <select
                value={categoria}
                onChange={(e) => setCategoria(e.target.value as CategoriaConta | '')}
                className={inputClasses}
              >
                <option value="">Sem categoria</option>
                {CATEGORIAS.map((cat) => (
                  <option key={cat.valor} value={cat.valor}>
                    {cat.label}
                  </option>
                ))}
              </select>
            </div>

            <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-2xl bg-gray-50 p-4">
              <input
                type="checkbox"
                checked={recorrente}
                onChange={(e) => setRecorrente(e.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 rounded accent-blue-600"
              />
              <span className="text-sm">
                <span className="font-medium text-gray-800">
                  Conta recorrente — enviar lembretes
                </span>
                <span className="mt-0.5 block text-xs text-gray-500">
                  Aparece na tela “Contas a pagar” com semáforo de vencimento
                  (energia, aluguel, seguro, GNRE…). Precisa do vencimento do
                  boleto informado acima.
                </span>
              </span>
            </label>

            {recorrente && (
              <div className="mt-4">
                <Rotulo obrigatorio>Periodicidade</Rotulo>
                <select
                  value={recorrencia}
                  onChange={(e) => setRecorrencia(e.target.value as Recorrencia)}
                  className={inputClasses}
                >
                  {RECORRENCIAS.map((r) => (
                    <option key={r.valor} value={r.valor}>
                      {r.label}
                    </option>
                  ))}
                </select>
                {!boletoVencimento && (
                  <p className="mt-2 text-xs text-amber-700">
                    ⚠️ Informe o vencimento do boleto acima pra gerar os lembretes.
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
