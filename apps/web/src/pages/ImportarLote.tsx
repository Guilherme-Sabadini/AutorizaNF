// Importação em lote (Etapa 5+): sobe vários XML/PDF de uma vez. A orquestração
// é toda no cliente, reusando as rotas que já existem — /analisar (lê cada
// arquivo, IA nas NFS-e) e POST /notas (cadastra). Concorrência limitada pra
// não sobrecarregar a IA. Revisão em lista antes de confirmar em bloco.
import {
  Buildings,
  Package,
  Prohibit,
  Truck,
  Warning,
} from '@phosphor-icons/react'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import SelectBonito from '../components/SelectBonito'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  analisarDocumento,
  criarNota,
  listarGestores,
  ApiError,
  type AlertaRecusa,
  type DadosAnalise,
  type DadosNovaNota,
  type Gestor,
  type NotaExistente,
  type PossivelFilial,
} from '../lib/api'
import { cnpj, dataBr, dinheiro, STATUS_LABEL, TIPO_LABEL } from '../lib/formato'
import { useTitulo } from '../lib/titulo'

const TAMANHO_MAX = 10 * 1024 * 1024 // 10 MB
const CONCORRENCIA = 3 // arquivos analisados/cadastrados em paralelo

type StatusItem =
  | 'analisando'
  | 'pronta'
  | 'duplicada'
  | 'erro'
  | 'cadastrando'
  | 'cadastrada'

interface ItemImport {
  id: string
  nomeArquivo: string
  file: File
  status: StatusItem
  dados: DadosAnalise | null
  gestorId: string
  mensagem: string | null
  /** Placa achada por regex na análise (Etapa A) — null = não achou */
  placa: string | null
  /** true = a placa achada NÃO está na frota cadastrada (confira) */
  placaForaFrota?: boolean
  /** Recusa anterior parecida do mesmo fornecedor (Etapa C3) — null se não há */
  alertaRecusa: AlertaRecusa | null
  /** Nota já cadastrada quando duplicada (Etapa 1) — habilita o link "Abrir" */
  notaExistente?: NotaExistente | null
  /** Raiz de CNPJ conhecida, unidade nova — possível filial (Etapa 1.2) */
  possivelFilial?: PossivelFilial | null
  /** Política do fornecedor (Fase 1) — repassados no cadastro em bloco */
  categoriaSugerida?: string | null
  vencimentoSugerido?: string | null
  /** Não-nulo quando o CNPJ é de fornecedor BLOQUEADO (Fase 1) */
  bloqueado?: { nome: string | null } | null
  /** true = fornecedor "placa não obrigatória" (item 3) — não avisa falta de placa */
  fornecedorPlacaDispensada?: boolean
  /** true = aprovador padrão é o Estoque (0036) — vai pra fila do estoque */
  rotaEstoque?: boolean
}

function extensao(nome: string): string {
  const p = nome.toLowerCase().split('.')
  return p.length > 1 ? (p.pop() ?? '') : ''
}

// Roda `fn` sobre os itens com no máximo `limite` em paralelo
async function processarPool<T>(
  itens: T[],
  limite: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let indice = 0
  const trabalhadores = Array.from(
    { length: Math.min(limite, itens.length) },
    async () => {
      while (indice < itens.length) {
        const meu = indice++
        await fn(itens[meu])
      }
    },
  )
  await Promise.all(trabalhadores)
}

// Valor sentinela do seletor de destinatário: "Estoque" (fila compartilhada, 0036)
const ROTA_ESTOQUE = '__estoque__'

function rotuloDestinatario(g: Gestor): string {
  if (g.tipo === 'manutencao') {
    return `${g.nome}${g.regiao ? ` (${g.regiao})` : ''}`
  }
  return `${g.nome} (aprovador)`
}

const STATUS_INFO: Record<StatusItem, { label: string; cor: string }> = {
  analisando: { label: 'Lendo…', cor: 'bg-[var(--fundo-sutil-2)] text-[var(--texto-2)]' },
  pronta: { label: 'Pronta', cor: 'bg-green-100 text-green-700' },
  duplicada: { label: 'Já cadastrada', cor: 'bg-yellow-100 text-yellow-800' },
  erro: { label: 'Não lida', cor: 'bg-red-100 text-red-700' },
  cadastrando: { label: 'Salvando…', cor: 'bg-blue-100 text-blue-700' },
  cadastrada: { label: 'Cadastrada ', cor: 'bg-green-600 text-white' },
}

export default function ImportarLote() {
  useTitulo('Importar em lote · AutorizaNF')
  const navigate = useNavigate()
  const inputRef = useRef<HTMLInputElement>(null)

  const [gestores, setGestores] = useState<Gestor[]>([])
  const [itens, setItens] = useState<ItemImport[]>([])
  const [arrastando, setArrastando] = useState(false)
  const [cadastrando, setCadastrando] = useState(false)

  useEffect(() => {
    listarGestores()
      .then(setGestores)
      .catch(() => toast.error('Não foi possível carregar os destinatários.'))
  }, [])

  function atualizarItem(id: string, mudanca: Partial<ItemImport>) {
    setItens((atual) => atual.map((it) => (it.id === id ? { ...it, ...mudanca } : it)))
  }

  async function analisarItem(item: ItemImport) {
    try {
      const resultado = await analisarDocumento(item.file)
      const existente = resultado.nota_existente
      atualizarItem(item.id, {
        dados: resultado.dados,
        // Fornecedor com aprovador padrão = Estoque já entra roteado pra fila
        gestorId: resultado.fornecedor_rota_estoque
          ? ROTA_ESTOQUE
          : resultado.gestor_sugerido_id ?? '',
        status: resultado.duplicada ? 'duplicada' : 'pronta',
        placa: resultado.placa,
        placaForaFrota: resultado.placa_fora_frota,
        alertaRecusa: resultado.alerta_recusa,
        notaExistente: existente,
        possivelFilial: resultado.possivel_filial,
        categoriaSugerida: resultado.categoria_sugerida,
        vencimentoSugerido: resultado.vencimento_sugerido,
        bloqueado: resultado.fornecedor_bloqueado,
        fornecedorPlacaDispensada: resultado.fornecedor_placa_dispensada,
        rotaEstoque: resultado.fornecedor_rota_estoque,
        mensagem: resultado.duplicada
          ? existente
            ? `Já está no sistema — status: ${STATUS_LABEL[existente.status]}${
                existente.gestor_nome ? ` (${existente.gestor_nome})` : ''
              }`
            : 'Esta nota já foi cadastrada antes.'
          : resultado.avisos[0] ?? null,
      })
    } catch (e) {
      atualizarItem(item.id, {
        status: 'erro',
        mensagem:
          e instanceof ApiError
            ? e.message
            : 'Não foi possível ler este arquivo automaticamente.',
      })
    }
  }

  function receberArquivos(lista: FileList | File[]) {
    const arquivos = Array.from(lista)
    const novos: ItemImport[] = []
    for (const file of arquivos) {
      const ext = extensao(file.name)
      const id = crypto.randomUUID()
      if (ext !== 'xml' && ext !== 'pdf') {
        novos.push({
          id, nomeArquivo: file.name, file, status: 'erro', dados: null,
          gestorId: '', mensagem: 'Formato não aceito (só XML ou PDF).', placa: null, alertaRecusa: null,
        })
      } else if (file.size > TAMANHO_MAX) {
        novos.push({
          id, nomeArquivo: file.name, file, status: 'erro', dados: null,
          gestorId: '', mensagem: 'Arquivo maior que 10 MB.', placa: null, alertaRecusa: null,
        })
      } else {
        novos.push({
          id, nomeArquivo: file.name, file, status: 'analisando', dados: null,
          gestorId: '', mensagem: null, placa: null, alertaRecusa: null,
        })
      }
    }
    setItens((atual) => [...atual, ...novos])
    // Analisa os válidos com concorrência limitada
    const analisaveis = novos.filter((n) => n.status === 'analisando')
    void processarPool(analisaveis, CONCORRENCIA, analisarItem)
  }

  function aoSoltar(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setArrastando(false)
    if (e.dataTransfer.files?.length) receberArquivos(e.dataTransfer.files)
  }

  async function cadastrarItem(item: ItemImport) {
    if (!item.dados || !item.gestorId) return
    atualizarItem(item.id, { status: 'cadastrando', mensagem: null })
    const paraEstoque = item.gestorId === ROTA_ESTOQUE
    const dados: DadosNovaNota = {
      tipo: item.dados.tipo,
      ...(paraEstoque ? { rota_estoque: true } : { gestor_id: item.gestorId }),
    }
    if (item.dados.tipo === 'nfse') {
      dados.emitente_nome = item.dados.emitente_nome ?? ''
      if (item.dados.emitente_cnpj) dados.emitente_cnpj = item.dados.emitente_cnpj
      if (item.dados.numero) dados.numero = item.dados.numero
      dados.valor = item.dados.valor ?? undefined
      // Bruto só existe quando a IA achou retenção (bruto > líquido). O `valor`
      // acima é o LÍQUIDO — o que se paga. Sem isto, o lote perdia a retenção
      // que a análise tinha lido.
      if (item.dados.valor_bruto != null) dados.valor_bruto = item.dados.valor_bruto
      if (item.dados.data_emissao) dados.data_emissao = item.dados.data_emissao
      if (item.dados.uf_emitente) dados.uf_emitente = item.dados.uf_emitente
      if (item.placa) dados.placa = item.placa
    } else if (item.dados.emitente_nome) {
      // NF-e/CT-e de PDF: manda o nome caso o backend precise (XML ele ignora)
      dados.emitente_nome = item.dados.emitente_nome
    }
    // Política do fornecedor (Fase 1): categoria padrão e vencimento sugerido
    // seguem pro cadastro (o servidor valida/reaplica os próprios padrões)
    if (item.categoriaSugerida) dados.categoria = item.categoriaSugerida
    if (item.vencimentoSugerido) dados.boleto_vencimento = item.vencimentoSugerido
    try {
      const { auto_aprovada } = await criarNota({ arquivo: item.file, dados })
      atualizarItem(item.id, {
        status: 'cadastrada',
        // Fase 4: auto-aprovação nunca é silenciosa — o item mostra o selo
        mensagem: auto_aprovada ? 'AUTO-APROVADA por regra — já está na fila a pagar' : null,
      })
    } catch (e) {
      // Duplicata barrada no salvar (Etapa 1) vira "Já cadastrada" com o link
      if (e instanceof ApiError && e.status === 409 && e.nota_existente) {
        atualizarItem(item.id, {
          status: 'duplicada',
          notaExistente: e.nota_existente,
          mensagem: `Já está no sistema — status: ${STATUS_LABEL[e.nota_existente.status]}`,
        })
        return
      }
      atualizarItem(item.id, {
        status: 'erro',
        mensagem: e instanceof ApiError ? e.message : 'Falha ao cadastrar.',
      })
    }
  }

  async function cadastrarProntas() {
    // Só as prontas COM destinatário definido
    const aCadastrar = itens.filter((it) => it.status === 'pronta' && it.gestorId)
    if (aCadastrar.length === 0) {
      toast.error('Nenhuma nota pronta com destinatário definido.')
      return
    }
    setCadastrando(true)
    await processarPool(aCadastrar, CONCORRENCIA, cadastrarItem)
    setCadastrando(false)
    const ok = aCadastrar.length
    toast.success(`${ok} nota${ok > 1 ? 's' : ''} cadastrada${ok > 1 ? 's' : ''}.`)
  }

  // Contadores
  const analisando = itens.filter((i) => i.status === 'analisando').length
  const prontas = itens.filter((i) => i.status === 'pronta').length
  const prontasComDestino = itens.filter((i) => i.status === 'pronta' && i.gestorId).length
  const semDestino = prontas - prontasComDestino
  const cadastradas = itens.filter((i) => i.status === 'cadastrada').length
  const duplicadas = itens.filter((i) => i.status === 'duplicada').length
  const erros = itens.filter((i) => i.status === 'erro').length

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">
            Importar em lote
          </h1>
          <p className="mt-1 text-sm text-[var(--texto-2)]">
            Solte vários XML ou PDF de uma vez. O sistema lê cada um e você
            confirma em bloco.{' '}
            <Link to="/nova" className="font-medium text-blue-600 hover:underline">
              Prefere uma por uma?
            </Link>
          </p>
        </div>
      </div>

      {/* Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setArrastando(true)
        }}
        onDragLeave={() => setArrastando(false)}
        onDrop={aoSoltar}
        onClick={() => inputRef.current?.click()}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-3xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
          arrastando
            ? 'border-blue-400 bg-blue-50'
            : 'border-[var(--separador)] bg-[var(--fundo-sutil)] hover:border-blue-300 hover:bg-blue-50/50'
        }`}
      >
        <p className="text-sm font-medium text-[var(--texto-medio)]">
          Arraste os arquivos aqui ou clique para escolher
        </p>
        <p className="mt-1 text-xs text-[var(--texto-2)]">
          XML (NF-e/CT-e) ou PDF (DANFE ou NFS-e) · até 10 MB cada
        </p>
        <input
          ref={inputRef}
          type="file"
          accept=".xml,.pdf"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) receberArquivos(e.target.files)
            e.target.value = ''
          }}
        />
      </div>

      {itens.length > 0 && (
        <>
          {/* Resumo + ação */}
          <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-[var(--texto-medio)]">
              <span>{itens.length} arquivo{itens.length > 1 ? 's' : ''}</span>
              {analisando > 0 && <span className="text-[var(--texto-2)]">· {analisando} lendo…</span>}
              {prontas > 0 && <span className="text-green-700">· {prontas} pronta{prontas > 1 ? 's' : ''}</span>}
              {duplicadas > 0 && <span className="text-yellow-700">· {duplicadas} duplicada{duplicadas > 1 ? 's' : ''}</span>}
              {erros > 0 && <span className="text-red-600">· {erros} com erro</span>}
              {cadastradas > 0 && <span className="font-medium text-green-700">· {cadastradas} cadastrada{cadastradas > 1 ? 's' : ''}</span>}
            </div>
            <button
              type="button"
              onClick={cadastrarProntas}
              disabled={cadastrando || analisando > 0 || prontasComDestino === 0}
              className="btn-primary px-6"
            >
              {cadastrando
                ? 'Cadastrando…'
                : `Cadastrar ${prontasComDestino || ''} pronta${prontasComDestino !== 1 ? 's' : ''}`}
            </button>
          </div>

          {semDestino > 0 && (
            <div className="rounded-2xl border border-amber-100 bg-amber-50 p-4 text-sm text-amber-800">
              {semDestino} nota{semDestino > 1 ? 's' : ''} sem destinatário — escolha
              abaixo antes de cadastrar (fica salvo no histórico do fornecedor).
            </div>
          )}

          {/* Lista de itens */}
          <div className="card divide-y divide-[var(--separador)] overflow-hidden">
            {itens.map((item) => {
              const info = STATUS_INFO[item.status]
              const editavel = item.status === 'pronta' || item.status === 'duplicada'
              const destinatario = gestores.find((g) => g.id === item.gestorId)
              const semPlaca =
                editavel &&
                !item.placa &&
                destinatario?.tipo === 'manutencao' &&
                !item.fornecedorPlacaDispensada
              return (
                <div key={item.id} className="flex flex-wrap items-center gap-3 p-4 sm:flex-nowrap">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {item.dados && (
                        <span className="shrink-0 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-700">
                          {TIPO_LABEL[item.dados.tipo]}
                        </span>
                      )}
                      <p className="truncate text-sm font-medium text-[var(--texto)]">
                        {item.dados?.emitente_nome ?? item.nomeArquivo}
                      </p>
                      {item.placa && (
                        <span className="shrink-0 rounded-full bg-[var(--fundo-sutil-2)] px-2 py-0.5 font-mono text-xs font-medium text-[var(--texto-medio)]">
                          <Truck className="inline align-[-0.15em]" /> {item.placa}
                        </span>
                      )}
                      {item.placaForaFrota && (
                        <span
                          className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800"
                          title="Essa placa não está no cadastro de veículos — confira."
                        >
                          <Warning className="inline align-[-0.15em]" /> fora da frota
                        </span>
                      )}
                      {semPlaca && (
                        <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                          <Warning className="inline align-[-0.15em]" /> sem placa
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-[var(--texto-2)]">
                      {item.dados ? (
                        <>
                          {dinheiro(item.dados.valor)}
                          {item.dados.emitente_cnpj ? ` · ${cnpj(item.dados.emitente_cnpj)}` : ''}
                          {item.dados.uf_emitente ? ` · ${item.dados.uf_emitente}` : ''}
                        </>
                      ) : (
                        item.nomeArquivo
                      )}
                    </p>
                    {item.mensagem && (
                      <p className={`mt-0.5 text-xs ${item.status === 'erro' ? 'text-red-600' : 'text-amber-700'}`}>
                        {item.mensagem}
                        {item.status === 'duplicada' && item.notaExistente && (
                          <>
                            {' '}
                            <Link
                              to={`/notas/${item.notaExistente.id}`}
                              target="_blank"
                              className="font-medium text-blue-600 underline"
                            >
                              Abrir nota existente
                            </Link>
                          </>
                        )}
                      </p>
                    )}
                    {item.bloqueado && (
                      <p className="mt-0.5 text-xs font-semibold text-red-700">
                        <Prohibit className="inline align-[-0.15em]" /> Fornecedor BLOQUEADO
                        {item.bloqueado.nome ? ` — ${item.bloqueado.nome}` : ''} — confira
                        antes de cadastrar.
                      </p>
                    )}
                    {item.rotaEstoque && item.status !== 'duplicada' && (
                      <p className="mt-0.5 text-xs font-medium text-purple-700">
                        <Package className="inline align-[-0.15em]" /> Vai pra fila do Estoque (aprovador padrão do fornecedor) — não
                        vai pro gestor regional.
                      </p>
                    )}
                    {item.possivelFilial && item.status !== 'duplicada' && (
                      <p className="mt-0.5 text-xs text-blue-700">
                        <Buildings size={13} className="inline align-[-0.15em]" /> Possível filial de{' '}
                        {item.possivelFilial.nome ?? cnpj(item.possivelFilial.cnpj)} — ao
                        cadastrar, esta unidade ganha cadastro próprio agrupado.
                      </p>
                    )}
                    {item.alertaRecusa && (
                      <p className="mt-0.5 text-xs font-medium text-orange-700">
                        <Warning className="inline align-[-0.15em]" /> Fornecedor já teve uma nota parecida recusada
                        {item.alertaRecusa.data ? ` em ${dataBr(item.alertaRecusa.data)}` : ''}
                        {item.alertaRecusa.motivo ? ` — “${item.alertaRecusa.motivo}”` : ''}
                      </p>
                    )}
                  </div>

                  {/* Destinatário (editável só quando dá pra cadastrar) */}
                  {editavel && (
                    <SelectBonito
                      rotulo="Destinatário"
                      valor={item.gestorId}
                      aoMudar={(v) => atualizarItem(item.id, { gestorId: v })}
                      classeGatilho={`w-full sm:w-56 ${!item.gestorId ? 'border-amber-300' : ''}`}
                      opcoes={[
                        { valor: '', label: 'Escolher destinatário…' },
                        { valor: ROTA_ESTOQUE, label: 'Estoque (fila compartilhada)' },
                        ...gestores.map((g) => ({ valor: g.id, label: rotuloDestinatario(g) })),
                      ]}
                    />
                  )}

                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${info.cor}`}>
                    {info.label}
                  </span>
                </div>
              )
            })}
          </div>

          {cadastradas > 0 && !cadastrando && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => navigate('/notas')}
                className="btn-secondary px-6"
              >
                Ver notas cadastradas
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
