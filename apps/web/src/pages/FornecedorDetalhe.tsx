// Detalhe do fornecedor (Fase 1): a "casa" de cada CNPJ, com 4 abas —
//   Geral      apelido, observações, estado e dados de pagamento (com LIMPAR)
//   Padrões    categoria padrão, prazo/forma de pagamento, placa obrigatória,
//              destinatário padrão e a flag de estoque
//   Notas      histórico de todas as notas do CNPJ + mini-gráfico de gasto
//   Desempenho score 0–100 detalhado + ressalvas e recusas
// A edição usa o PUT parcial: campo vazio no formulário vira null = LIMPA.
import {
  ArrowLeft,
  ChartBar,
  CreditCard,
  DownloadSimple,
  FileText,
  NotePencil,
  Package,
  Prohibit,
  Receipt,
  Truck,
  Warning,
  X,
  XCircle,
} from '@phosphor-icons/react'
import { useEffect, useMemo, useState } from 'react'
import SelectBonito from '../components/SelectBonito'
import Colapsavel from '../components/Colapsavel'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import {
  abrirArquivoProtegido,
  baixarArquivoProtegido,
  caminhoArquivo,
  caminhoGuiaPdf,
  editarFornecedor,
  gerarGuiaAvulsa,
  aplicarCategoriaFornecedor,
  listarGuiasFornecedor,
  listarPrecosAcordados,
  criarPrecoAcordado,
  excluirPrecoAcordado,
  type CamposEditaveisFornecedor,
  type EstadoFornecedor,
  type FormaPagamento,
  type Fornecedor,
  type Gestor,
  type GuiaFornecedor,
  type NotaDoFornecedor,
  type PrecoAcordado,
  type ScoreFornecedor,
  type TipoPix,
} from '../lib/api'
import { useQueryClient } from '@tanstack/react-query'
import {
  chaves,
  useCategorias,
  useFornecedorDetalhe,
  useGestores,
  useNotasFornecedor,
} from '../hooks/queries'
import { cnpj as formatarCnpj, dataBr, dinheiro, STATUS_COR, STATUS_LABEL } from '../lib/formato'
import { useTitulo } from '../lib/titulo'

type Aba = 'geral' | 'padroes' | 'notas' | 'desempenho'

// Valor sentinela do seletor de destinatário pra "aprovador padrão = Estoque"
// (0036). Não é id de gestor — o save traduz pra rota_estoque + destinatário null.
const ROTA_ESTOQUE = '__estoque__'

const ABAS: { id: Aba; label: string }[] = [
  { id: 'geral', label: 'Geral' },
  { id: 'padroes', label: 'Padrões' },
  { id: 'notas', label: 'Notas' },
  { id: 'desempenho', label: 'Desempenho' },
]

const ESTADO_INFO: Record<EstadoFornecedor, { label: string; cor: string }> = {
  ativo: { label: 'Ativo', cor: 'bg-green-100 text-green-700' },
  inativo: { label: 'Inativo', cor: 'bg-[var(--fundo-sutil-3)] text-[var(--texto-medio)]' },
  bloqueado: { label: 'Bloqueado', cor: 'bg-red-100 text-red-700' },
}

const TIPOS_PIX: { valor: TipoPix; label: string }[] = [
  { valor: 'cnpj', label: 'CNPJ' },
  { valor: 'cpf', label: 'CPF' },
  { valor: 'email', label: 'E-mail' },
  { valor: 'telefone', label: 'Telefone' },
  { valor: 'aleatoria', label: 'Chave aleatória' },
]

function rotuloCategoria(nome: string): string {
  if (nome.toLowerCase() === 'gnre') return 'GNRE'
  return nome.charAt(0).toUpperCase() + nome.slice(1)
}

function rotuloDestinatario(g: Gestor): string {
  if (g.tipo === 'manutencao') return `${g.nome}${g.regiao ? ` (${g.regiao})` : ''}`
  return `${g.nome} (aprovador)`
}

function Rotulo({ children }: { children: React.ReactNode }) {
  return <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">{children}</label>
}

// Campo de texto com botão "limpar" (✕) — apagar e salvar ZERA o campo no banco
function CampoLimpavel({
  valor,
  aoMudar,
  placeholder,
  mono,
}: {
  valor: string
  aoMudar: (v: string) => void
  placeholder: string
  mono?: boolean
}) {
  return (
    <div className="relative">
      <input
        type="text"
        value={valor}
        onChange={(e) => aoMudar(e.target.value)}
        placeholder={placeholder}
        className={`campo pr-9 ${mono ? 'font-mono' : ''}`}
      />
      {valor !== '' && (
        <button
          type="button"
          onClick={() => aoMudar('')}
          title="Limpar este campo (zera ao salvar)"
          className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-[var(--texto-3)] transition-colors hover:bg-[var(--fundo-sutil-2)] hover:text-red-600"
        >
          <X className="inline align-[-0.15em]" /> 
        </button>
      )}
    </div>
  )
}

// Mini-gráfico de gasto por mês (SVG puro, últimos 12 meses com movimento)
function GraficoGasto({ notas }: { notas: NotaDoFornecedor[] }) {
  const meses = useMemo(() => {
    const soma = new Map<string, number>()
    for (const n of notas) {
      if (n.status === 'recusada' || n.valor === null) continue
      const data = (n.data_emissao ?? n.criada_em).slice(0, 7) // AAAA-MM
      soma.set(data, (soma.get(data) ?? 0) + n.valor)
    }
    return [...soma.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-12)
  }, [notas])

  if (meses.length === 0) return null
  const maximo = Math.max(...meses.map(([, v]) => v))
  const larguraBarra = 100 / meses.length

  return (
    <div className="rounded-2xl bg-[var(--fundo-sutil)] p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-[var(--texto-2)]">
        Gasto por mês <span className="font-normal normal-case">(sem as recusadas)</span>
      </p>
      <svg viewBox="0 0 100 34" className="mt-3 h-24 w-full" preserveAspectRatio="none">
        {meses.map(([mes, valor], i) => {
          const altura = maximo > 0 ? Math.max((valor / maximo) * 28, 1) : 1
          return (
            <rect
              key={mes}
              x={i * larguraBarra + larguraBarra * 0.15}
              y={30 - altura}
              width={larguraBarra * 0.7}
              height={altura}
              rx={1}
              className="fill-blue-500/80"
            >
              <title>{`${mes.slice(5)}/${mes.slice(2, 4)} — ${dinheiro(valor)}`}</title>
            </rect>
          )
        })}
      </svg>
      <div className="mt-1 flex justify-between text-[10px] text-[var(--texto-2)]">
        {meses.map(([mes]) => (
          <span key={mes} className="flex-1 text-center">
            {mes.slice(5)}/{mes.slice(2, 4)}
          </span>
        ))}
      </div>
    </div>
  )
}

// Detalhamento do score (mesmas contas do chip da lista de Fornecedores)
function PainelScore({ score }: { score: ScoreFornecedor | null }) {
  if (!score) {
    return (
      <div className="card p-6 text-center">
        <p className="text-3xl"><ChartBar size={28} className="mx-auto" /></p>
        <p className="mt-2 text-sm text-[var(--texto-2)]">
          Ainda sem histórico suficiente — o score aparece a partir de 3 notas decididas.
        </p>
      </div>
    )
  }
  const FAIXA: Record<string, { label: string; cor: string }> = {
    confiavel: { label: 'Confiável', cor: 'text-green-600' },
    atencao: { label: 'Atenção', cor: 'text-amber-600' },
    risco: { label: 'Risco', cor: 'text-red-600' },
  }
  const linhas = [
    { rotulo: 'Recusadas', valor: score.recusadas, penal: score.penalidades.recusa },
    { rotulo: 'Com ressalva', valor: score.com_ressalva, penal: score.penalidades.ressalva },
    { rotulo: 'Cobranças repetidas', valor: score.reincidencias, penal: score.penalidades.reincidencia },
    { rotulo: 'Valores fora do padrão', valor: score.outliers, penal: score.penalidades.outlier },
  ]
  return (
    <div className="card p-6">
      <div className="flex items-baseline gap-3">
        <p className="text-4xl font-semibold tracking-tight text-[var(--texto)]">{score.score}</p>
        <p className={`text-sm font-semibold ${FAIXA[score.faixa].cor}`}>
          {FAIXA[score.faixa].label}
        </p>
        <p className="ml-auto text-xs text-[var(--texto-2)]">
          baseado em {score.decididas} nota{score.decididas > 1 ? 's' : ''} decidida
          {score.decididas > 1 ? 's' : ''}
        </p>
      </div>
      <div className="mt-4 space-y-2">
        {linhas.map((l) => (
          <div key={l.rotulo} className="flex items-center justify-between gap-3 text-sm">
            <span className="text-[var(--texto-medio)]">
              {l.rotulo}: <span className="font-medium text-[var(--texto)]">{l.valor}</span>
            </span>
            <span className={l.penal > 0 ? 'font-medium text-red-600' : 'text-[var(--texto-2)]'}>
              {l.penal > 0 ? `−${l.penal} pts` : '—'}
            </span>
          </div>
        ))}
      </div>
      <p className="mt-4 text-xs text-[var(--texto-2)]">
        Começa em 100 e desconta por recusas, ressalvas, cobranças repetidas de algo já
        recusado e valores muito fora do padrão deste fornecedor.
      </p>
    </div>
  )
}

// "1.234,56" (ou "1234.56") → centavos inteiros; null se inválido/≤0.
function reaisParaCentavos(texto: string): number | null {
  const limpo = texto.trim().replace(/\s|R\$/g, '')
  if (limpo === '') return null
  // remove separador de milhar (.) e usa vírgula como decimal
  const normalizado = limpo.replace(/\./g, '').replace(',', '.')
  const n = Number(normalizado)
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.round(n * 100)
}

// Vencimento sugerido: hoje + prazo do fornecedor (ou +7 dias).
function vencimentoPadrao(prazoDias: number | null): string {
  const d = new Date()
  d.setDate(d.getDate() + (prazoDias && prazoDias > 0 ? prazoDias : 7))
  return d.toISOString().slice(0, 10)
}

// Custo 2.0 (Fatia 3) — Preços COMBINADOS deste fornecedor. "Combinei R$ X/un
// pra a peça Y"; quando uma nota deste CNPJ chega com o item acima do combinado,
// cai um aviso no sino (preco_acordado_furado). Casa por raiz do CNPJ + nome do
// item. Cadastro simples: adicionar + remover (editar = remover e recadastrar).
function PrecosAcordados({ cnpj }: { cnpj: string }) {
  const [lista, setLista] = useState<PrecoAcordado[]>([])
  const [carregando, setCarregando] = useState(true)
  const [descricao, setDescricao] = useState('')
  const [preco, setPreco] = useState('')
  const [unidade, setUnidade] = useState('')
  const [vigenteDe, setVigenteDe] = useState('')
  const [salvando, setSalvando] = useState(false)

  async function recarregar() {
    try {
      setLista(await listarPrecosAcordados(cnpj))
    } catch {
      // silencioso: a seção some se não carregar
    } finally {
      setCarregando(false)
    }
  }
  useEffect(() => {
    void recarregar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cnpj])

  async function adicionar() {
    const centavos = reaisParaCentavos(preco)
    if (descricao.trim().length < 2) {
      toast.error('Escreva o nome do item (ex.: "filtro de combustível").')
      return
    }
    if (centavos == null) {
      toast.error('Informe o preço combinado por unidade (ex.: 10,00).')
      return
    }
    setSalvando(true)
    try {
      await criarPrecoAcordado({
        cnpj,
        descricao: descricao.trim(),
        preco_centavos: centavos,
        unidade: unidade.trim() || null,
        ncm: null,
        vigente_de: vigenteDe || null,
        observacao: null,
      })
      setDescricao('')
      setPreco('')
      setUnidade('')
      setVigenteDe('')
      await recarregar()
      toast.success('Preço combinado salvo.')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu pra salvar.')
    } finally {
      setSalvando(false)
    }
  }

  async function remover(id: string) {
    try {
      await excluirPrecoAcordado(id)
      setLista((l) => l.filter((a) => a.id !== id))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu pra remover.')
    }
  }

  return (
    <div className="card space-y-5 p-6">
      <div>
        <h3 className="font-semibold text-[var(--texto)]">Preços combinados</h3>
        <p className="mt-0.5 text-sm text-[var(--texto-2)]">
          "Combinei R$ X por unidade pra tal item." Quando uma nota deste fornecedor
          chegar com o item acima do combinado, cai um aviso no sino — com a
          contestação pronta. Só aponta, não trava nada.
        </p>
      </div>

      {!carregando && lista.length > 0 && (
        <div className="divide-y divide-[var(--separador)] overflow-hidden rounded-2xl border border-[var(--separador)]">
          {lista.map((a) => (
            <div key={a.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-[var(--texto)]">{a.descricao}</p>
                <p className="text-xs text-[var(--texto-2)]">
                  {dinheiro(a.preco_centavos)}
                  {a.unidade ? `/${a.unidade}` : ''}
                  {a.vigente_de ? ` · a partir de ${dataBr(a.vigente_de)}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => remover(a.id)}
                className="shrink-0 rounded-full p-1.5 text-[var(--texto-2)] hover:bg-[var(--fundo-sutil)] hover:text-red-600"
                title="Remover"
              >
                <X />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_130px_90px]">
        <div>
          <Rotulo>Item combinado</Rotulo>
          <input
            value={descricao}
            onChange={(e) => setDescricao(e.target.value)}
            placeholder="Ex.: filtro de combustível"
            className="campo"
          />
        </div>
        <div>
          <Rotulo>Preço/un (R$)</Rotulo>
          <input
            value={preco}
            onChange={(e) => setPreco(e.target.value)}
            inputMode="decimal"
            placeholder="10,00"
            className="campo"
          />
        </div>
        <div>
          <Rotulo>Unidade</Rotulo>
          <input
            value={unidade}
            onChange={(e) => setUnidade(e.target.value)}
            placeholder="UN"
            className="campo"
          />
        </div>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Rotulo>Vale a partir de (opcional)</Rotulo>
          <input
            type="date"
            value={vigenteDe}
            onChange={(e) => setVigenteDe(e.target.value)}
            className="campo w-auto"
          />
        </div>
        <button type="button" onClick={adicionar} disabled={salvando} className="btn-primary px-6">
          {salvando ? 'Salvando…' : 'Adicionar'}
        </button>
      </div>
    </div>
  )
}

// Estágio 6 — Guia de pagamento AVULSA (sem NF), a partir das opções do
// fornecedor. Reusa o mesmo gerador Blue; a referência (texto) aparece na guia,
// e o anexo opcional (PDF/JPG/PNG) vira página extra dela.
function GuiaAvulsa({ fornecedor }: { fornecedor: Fornecedor }) {
  const [guias, setGuias] = useState<GuiaFornecedor[]>([])
  const [valor, setValor] = useState('')
  const [vencimento, setVencimento] = useState(() =>
    vencimentoPadrao(fornecedor.prazo_pagamento_dias),
  )
  const [referencia, setReferencia] = useState('')
  const [anexo, setAnexo] = useState<File | null>(null)
  const [gerando, setGerando] = useState(false)

  const temPagamento = !!(fornecedor.pix_chave || fornecedor.banco_conta)

  async function carregar() {
    try {
      setGuias(await listarGuiasFornecedor(fornecedor.cnpj))
    } catch {
      // lista é secundária — silencioso
    }
  }
  useEffect(() => {
    void carregar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fornecedor.cnpj])

  async function gerar() {
    const centavos = reaisParaCentavos(valor)
    if (centavos === null) return toast.error('Informe um valor válido, maior que zero.')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(vencimento)) return toast.error('Informe o vencimento.')
    if (anexo && anexo.size > 10 * 1024 * 1024) return toast.error('A referência tem mais de 10 MB.')
    setGerando(true)
    try {
      const guia = await gerarGuiaAvulsa({
        fornecedor_cnpj: fornecedor.cnpj,
        vencimento,
        valor_centavos: centavos,
        referencia: referencia.trim() || undefined,
        anexo,
      })
      toast.success(`Guia ${guia.numero} gerada.`)
      await baixarArquivoProtegido(caminhoGuiaPdf(guia.id), `${guia.numero}.pdf`)
      setValor('')
      setReferencia('')
      setAnexo(null)
      void carregar()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setGerando(false)
    }
  }

  return (
    <Colapsavel
      titulo={
        <span className="flex items-center gap-1.5">
          <Receipt /> Guia de pagamento avulsa (sem NF)
        </span>
      }
      id="fornecedor-guia-avulsa"
    >
      {!temPagamento && (
        <p className="rounded-xl bg-amber-50 px-4 py-2 text-xs text-amber-800">
          Este fornecedor ainda não tem Pix nem conta no cadastro — preencha os dados de
          pagamento na aba Geral antes de gerar a guia.
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <Rotulo>Valor (R$)</Rotulo>
          <input
            className="campo"
            inputMode="decimal"
            placeholder="Ex.: 1.500,00"
            value={valor}
            onChange={(e) => setValor(e.target.value)}
          />
        </div>
        <div>
          <Rotulo>Vencimento</Rotulo>
          <input
            type="date"
            className="campo"
            value={vencimento}
            onChange={(e) => setVencimento(e.target.value)}
          />
        </div>
      </div>
      <div>
        <Rotulo>Referência (aparece na guia)</Rotulo>
        <input
          className="campo"
          maxLength={200}
          placeholder="Ex.: Aluguel do galpão — julho/2026"
          value={referencia}
          onChange={(e) => setReferencia(e.target.value)}
        />
      </div>
      <div>
        <Rotulo>Anexo da referência (opcional — PDF/JPG/PNG)</Rotulo>
        <input
          type="file"
          accept=".pdf,image/jpeg,image/png"
          onChange={(e) => setAnexo(e.target.files?.[0] ?? null)}
          className="block w-full text-sm text-[var(--texto-medio)] file:mr-3 file:rounded-full file:border-0 file:bg-[var(--fundo-sutil-2)] file:px-4 file:py-2 file:text-sm file:font-medium file:text-[var(--texto-medio)] hover:file:bg-[var(--fundo-sutil-3)]"
        />
        {anexo && (
          <p className="mt-1 text-xs text-[var(--texto-2)]">
            {anexo.name} — vira página extra da guia.
          </p>
        )}
      </div>
      <div className="flex justify-end">
        <button
          type="button"
          onClick={gerar}
          disabled={gerando || !temPagamento}
          className="btn-primary px-6 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {gerando ? 'Gerando…' : 'Gerar guia'}
        </button>
      </div>

      {guias.length > 0 && (
        <div className="mt-2">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--texto-2)]">
            Guias deste fornecedor
          </p>
          <ul className="space-y-1.5">
            {guias.map((g) => (
              <li
                key={g.id}
                className="flex items-center justify-between gap-3 rounded-xl bg-[var(--fundo-sutil)] px-4 py-2 text-sm"
              >
                <span className="min-w-0 truncate text-[var(--texto-medio)]">
                  <strong>{g.numero}</strong>
                  {g.avulsa ? ' · avulsa' : ` · ${g.num_notas} nota(s)`} · venc. {dataBr(g.vencimento)} ·{' '}
                  {dinheiro(g.valor_total)}
                  {g.status === 'substituida' && (
                    <span className="ml-1 text-xs text-[var(--texto-3)]">(substituída)</span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => baixarArquivoProtegido(caminhoGuiaPdf(g.id), `${g.numero}.pdf`)}
                  className="shrink-0 rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-3 py-1 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
                >
                  <DownloadSimple className="inline align-[-0.15em]" /> Baixar
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Colapsavel>
  )
}

export default function FornecedorDetalhe() {
  const { id } = useParams<{ id: string }>()
  // Item 8 (28/07): tudo via React Query — revisitar a ficha abre do cache na
  // hora (antes, TODA visita disparava as mesmas 5 requisições frias, medido).
  const qc = useQueryClient()
  const fornecedorQ = useFornecedorDetalhe(id)
  const notasQ = useNotasFornecedor(id)
  const { data: gestores = [] } = useGestores()
  const { data: categorias = [] } = useCategorias()
  const fornecedor = fornecedorQ.data ?? null
  const notas = notasQ.data ?? []
  const carregando = fornecedorQ.isPending
  const erro = fornecedorQ.isError ? (fornecedorQ.error as Error).message : null
  const [aba, setAba] = useState<Aba>('geral')
  const [salvando, setSalvando] = useState(false)

  useTitulo(
    `${fornecedor?.apelido ?? fornecedor?.nome ?? 'Fornecedor'} · AutorizaNF`,
  )

  // ---- formulários (preenchidos quando o fornecedor carrega) ----
  // Geral
  const [apelido, setApelido] = useState('')
  const [observacoes, setObservacoes] = useState('')
  const [estado, setEstado] = useState<EstadoFornecedor>('ativo')
  const [pixTipo, setPixTipo] = useState<TipoPix | ''>('')
  const [pixChave, setPixChave] = useState('')
  const [bancoNome, setBancoNome] = useState('')
  const [bancoAgencia, setBancoAgencia] = useState('')
  const [bancoConta, setBancoConta] = useState('')
  const [favorecidoNome, setFavorecidoNome] = useState('')
  // Padrões
  const [categoriaPadrao, setCategoriaPadrao] = useState('')
  // Fase 3: '' = nota fiscal normal; 'fatura' | 'guia' = sem aprovador
  const [classePadrao, setClassePadrao] = useState('')
  const [aplicandoCategoria, setAplicandoCategoria] = useState(false)
  const [prazoDias, setPrazoDias] = useState('')
  const [formaPagamento, setFormaPagamento] = useState<FormaPagamento | ''>('')
  const [placaDispensada, setPlacaDispensada] = useState(false)
  const [resumoPadrao, setResumoPadrao] = useState('')
  const [estoque, setEstoque] = useState(false)
  const [destinatarioId, setDestinatarioId] = useState('')
  // Aprovador padrão = Estoque (0036): rota pra fila do estoque em vez de gestor
  const [rotaEstoque, setRotaEstoque] = useState(false)
  // Descartar na importação (0037): notas novas dele entram arquivadas
  const [descartarImport, setDescartarImport] = useState(false)

  function preencherFormularios(f: Fornecedor) {
    setApelido(f.apelido ?? '')
    setObservacoes(f.observacoes ?? '')
    setEstado(f.estado)
    setPixTipo(f.pix_tipo ?? '')
    setPixChave(f.pix_chave ?? '')
    setBancoNome(f.banco_nome ?? '')
    setBancoAgencia(f.banco_agencia ?? '')
    setBancoConta(f.banco_conta ?? '')
    setFavorecidoNome(f.banco_favorecido_nome ?? '')
    setCategoriaPadrao(f.categoria_padrao ?? '')
    setClassePadrao(f.classe_padrao ?? '')
    setPrazoDias(f.prazo_pagamento_dias !== null ? String(f.prazo_pagamento_dias) : '')
    setFormaPagamento(f.forma_pagamento ?? '')
    setPlacaDispensada(f.placa_dispensada === 1)
    setResumoPadrao(f.resumo_padrao ?? '')
    setEstoque(f.estoque === 1)
    setDestinatarioId(f.destinatario_id ?? '')
    setRotaEstoque(f.rota_estoque === 1)
    setDescartarImport(f.descartar_importacao === 1)
  }

  // Preenche os formulários quando a ficha chega (do cache OU da rede). O
  // guard por id evita reescrever o que o usuário está digitando quando um
  // refetch em segundo plano devolve o mesmo fornecedor.
  const [formPreenchidoDe, setFormPreenchidoDe] = useState<string | null>(null)
  useEffect(() => {
    if (fornecedorQ.data && fornecedorQ.data.id !== formPreenchidoDe) {
      preencherFormularios(fornecedorQ.data)
      setFormPreenchidoDe(fornecedorQ.data.id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fornecedorQ.data])

  async function salvar(campos: CamposEditaveisFornecedor, mensagem: string) {
    if (!fornecedor) return
    setSalvando(true)
    try {
      const salvo = await editarFornecedor(fornecedor.id, campos)
      qc.setQueryData(['fornecedor', fornecedor.id], salvo)
      qc.invalidateQueries({ queryKey: chaves.fornecedoresTodos })
      preencherFormularios(salvo)
      // Pedido 1: se trocar o aprovador padrão reatribuiu notas 'recebida', avisa.
      const reatribuidas = salvo.notas_atualizadas ?? 0
      if (reatribuidas > 0) {
        toast.success(
          `${mensagem} ${reatribuidas} nota${reatribuidas > 1 ? 's' : ''} recebida${
            reatribuidas > 1 ? 's' : ''
          } atualizada${reatribuidas > 1 ? 's' : ''} pro novo aprovador.`,
        )
      } else {
        toast.success(mensagem)
      }
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSalvando(false)
    }
  }

  function salvarGeral() {
    // Campo vazio = null = LIMPA no banco (a correção pedida na Fase 1)
    void salvar(
      {
        apelido: apelido.trim() || null,
        observacoes: observacoes.trim() || null,
        estado,
        pix_tipo: (pixTipo || null) as TipoPix | null,
        pix_chave: pixChave.trim() || null,
        banco_nome: bancoNome.trim() || null,
        banco_agencia: bancoAgencia.trim() || null,
        banco_conta: bancoConta.trim() || null,
        banco_favorecido_nome: favorecidoNome.trim() || null,
        resumo_padrao: resumoPadrao.trim() || null,
      },
      'Dados gerais salvos.',
    )
  }

  function salvarPadroes() {
    const prazo = prazoDias.trim() === '' ? null : Number(prazoDias)
    if (prazo !== null && (!Number.isInteger(prazo) || prazo < 1 || prazo > 365)) {
      toast.error('Prazo de pagamento inválido — informe de 1 a 365 dias.')
      return
    }
    void salvar(
      {
        categoria_padrao: categoriaPadrao || null,
        classe_padrao: classePadrao || null,
        prazo_pagamento_dias: prazo,
        forma_pagamento: (formaPagamento || null) as FormaPagamento | null,
        placa_dispensada: placaDispensada,
        estoque,
        // Rota de estoque e gestor são exclusivos: ligar a rota zera o gestor.
        rota_estoque: rotaEstoque,
        destinatario_id: rotaEstoque ? null : destinatarioId || null,
        descartar_importacao: descartarImport,
      },
      'Padrões do fornecedor salvos.',
    )
  }

  async function verDocumento(nota: NotaDoFornecedor) {
    const janela = window.open('', '_blank')
    try {
      await abrirArquivoProtegido(caminhoArquivo(nota.id), janela)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  if (carregando) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="skeleton h-8 w-64" />
        <div className="skeleton h-40 w-full rounded-3xl" />
      </div>
    )
  }
  if (erro || !fornecedor) {
    return (
      <div className="mx-auto max-w-3xl">
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {erro ?? 'Fornecedor não encontrado.'}
        </div>
        <Link to="/fornecedores" className="mt-4 inline-block text-sm font-medium text-blue-600 hover:underline">
          <ArrowLeft size={13} className="inline align-[-0.15em]" /> Voltar pra lista de fornecedores
        </Link>
      </div>
    )
  }

  const estadoInfo = ESTADO_INFO[fornecedor.estado]
  const recusadas = notas.filter((n) => n.status === 'recusada')
  const comRessalva = notas.filter((n) => n.ressalva && n.status !== 'recusada')

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* Cabeçalho */}
      <div>
        <Link to="/fornecedores" className="text-sm font-medium text-blue-600 hover:underline">
          <ArrowLeft size={13} className="inline align-[-0.15em]" /> Fornecedores
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">
            {fornecedor.apelido ?? fornecedor.nome ?? '(sem nome)'}
          </h1>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${estadoInfo.cor}`}>
            {estadoInfo.label}
          </span>
        </div>
        {fornecedor.apelido && fornecedor.nome && (
          <p className="mt-0.5 text-sm text-[var(--texto-2)]">{fornecedor.nome}</p>
        )}
        <p className="mt-0.5 font-mono text-sm text-[var(--texto-2)]">{formatarCnpj(fornecedor.cnpj)}</p>
      </div>

      {/* Abas */}
      <div className="flex gap-1 overflow-x-auto rounded-full bg-[var(--fundo-sutil-2)] p-1">
        {ABAS.map((a) => (
          <button
            key={a.id}
            type="button"
            onClick={() => setAba(a.id)}
            className={`flex-1 whitespace-nowrap rounded-full px-4 py-2 text-sm font-medium transition-colors ${
              aba === a.id ? 'bg-[var(--fundo-elevado)] text-[var(--texto)] shadow-sm' : 'text-[var(--texto-2)] hover:text-[var(--texto-medio)]'
            }`}
          >
            {a.label}
          </button>
        ))}
      </div>

      {/* ---- Aba Geral ---- */}
      {aba === 'geral' && (
        <div className="card space-y-5 p-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <Rotulo>Apelido / nome fantasia</Rotulo>
              <CampoLimpavel valor={apelido} aoMudar={setApelido} placeholder="Ex.: Posto do João" />
            </div>
            <div>
              <Rotulo>Estado do cadastro</Rotulo>
              <SelectBonito
                rotulo="Estado do cadastro"
                valor={estado}
                aoMudar={(v) => setEstado(v as EstadoFornecedor)}
                classeGatilho="w-full"
                opcoes={[
                  { valor: 'ativo', label: 'Ativo' },
                  { valor: 'inativo', label: 'Inativo' },
                  { valor: 'bloqueado', label: 'Bloqueado' },
                ]}
              />
              {estado === 'bloqueado' && (
                <p className="mt-1 text-xs text-red-600">
                  Nota nova deste CNPJ vai gerar aviso claro na análise e na Central.
                </p>
              )}
            </div>
          </div>

          <div>
            <Rotulo>Observações</Rotulo>
            <textarea
              value={observacoes}
              onChange={(e) => setObservacoes(e.target.value)}
              rows={3}
              placeholder="Anotações livres sobre este fornecedor (uso interno)…"
              className="campo min-h-20"
            />
          </div>

          <div>
            <Rotulo><NotePencil className="inline align-[-0.15em]" /> Resumo padrão (aparece pro gestor em toda nota)</Rotulo>
            <textarea
              value={resumoPadrao}
              onChange={(e) => setResumoPadrao(e.target.value)}
              rows={2}
              maxLength={500}
              placeholder="Ex.: Checklist mensal da frota"
              className="campo min-h-16"
            />
            <p className="mt-1 text-xs text-[var(--texto-2)]">
              Para fornecedor de serviço fixo/periódico: toda nota nova dele já entra com este
              resumo no topo do card do gestor (você ainda pode ajustar por nota). Vazio = a IA
              gera o resumo normalmente.
            </p>
          </div>

          <div className="rounded-2xl bg-[var(--fundo-sutil)] p-4">
            <Colapsavel
              variante="nu"
              id="fornecedor-pagamento"
              titulo={
                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--texto-2)]">
                  <CreditCard className="inline align-[-0.15em]" /> Dados de pagamento{' '}
                  <span className="font-normal normal-case">
                    (o <X className="inline align-[-0.15em]" /> limpa o campo — salvar com ele vazio APAGA do cadastro)
                  </span>
                </span>
              }
            >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <SelectBonito
                rotulo="Tipo da chave Pix"
                valor={pixTipo}
                aoMudar={(v) => setPixTipo(v as TipoPix | '')}
                classeGatilho="w-full"
                opcoes={[
                  { valor: '', label: 'Pix — sem chave' },
                  ...TIPOS_PIX.map((t) => ({ valor: t.valor, label: `Pix · ${t.label}` })),
                ]}
              />
              <CampoLimpavel valor={pixChave} aoMudar={setPixChave} placeholder="Chave Pix" mono />
              <CampoLimpavel valor={bancoNome} aoMudar={setBancoNome} placeholder="Banco" />
              <div className="grid grid-cols-2 gap-3">
                <CampoLimpavel valor={bancoAgencia} aoMudar={setBancoAgencia} placeholder="Agência" />
                <CampoLimpavel valor={bancoConta} aoMudar={setBancoConta} placeholder="Conta" />
              </div>
              <CampoLimpavel
                valor={favorecidoNome}
                aoMudar={setFavorecidoNome}
                placeholder="Favorecido (nome)"
              />
            </div>
            </Colapsavel>
          </div>

          <div className="flex justify-end">
            <button type="button" onClick={salvarGeral} disabled={salvando} className="btn-primary px-6">
              {salvando ? 'Salvando…' : 'Salvar dados gerais'}
            </button>
          </div>
        </div>
      )}

      {aba === 'geral' && fornecedor && <GuiaAvulsa fornecedor={fornecedor} />}

      {/* ---- Aba Padrões ---- */}
      {aba === 'padroes' && (
        <div className="card space-y-5 p-6">
          <p className="text-sm text-[var(--texto-2)]">
            As "regras internas" deste fornecedor — aplicadas automaticamente quando uma
            nota deste CNPJ chega (sempre editáveis na hora do cadastro).
          </p>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Fase 3 (06/08): o que este fornecedor emite. Marcar UMA vez faz
                toda nota dele nascer como fatura/tributo — sem aprovador. */}
            <div>
              <Rotulo>Este fornecedor emite</Rotulo>
              <SelectBonito
                rotulo="Este fornecedor emite"
                valor={classePadrao}
                aoMudar={setClassePadrao}
                classeGatilho="w-full"
                opcoes={[
                  { valor: '', label: 'Nota fiscal (fluxo normal, com aprovador)' },
                  { valor: 'fatura', label: 'Fatura — conta de consumo (sem aprovador)' },
                  { valor: 'guia', label: 'Guia de tributo (sem aprovador)' },
                ]}
              />
              <p className="mt-1 text-xs text-[var(--texto-2)]">
                Fatura (energia, telefone, água, pedágio) e tributo não vão pro aprovador — você
                confere e paga. Vale pras notas novas deste CNPJ.
              </p>
            </div>
            <div>
              <Rotulo>Categoria padrão</Rotulo>
              <SelectBonito
                rotulo="Categoria padrão"
                valor={categoriaPadrao}
                aoMudar={setCategoriaPadrao}
                classeGatilho="w-full"
                opcoes={[
                  { valor: '', label: 'Sem categoria padrão' },
                  ...categorias.map((c) => ({ valor: c.nome, label: rotuloCategoria(c.nome) })),
                ]}
              />
              <p className="mt-1 text-xs text-[var(--texto-2)]">Nota nova já entra classificada assim.</p>
              {/* Trilha A (B7): retroage às notas antigas SEM categoria — nunca
                  sobrescreve categoria já definida em nota */}
              {fornecedor?.categoria_padrao && (
                <button
                  type="button"
                  disabled={aplicandoCategoria}
                  onClick={async () => {
                    setAplicandoCategoria(true)
                    try {
                      const n = await aplicarCategoriaFornecedor(fornecedor.id)
                      toast.success(
                        n > 0
                          ? `${n} nota(s) antiga(s) classificada(s) como "${fornecedor.categoria_padrao}".`
                          : 'Nenhuma nota antiga estava sem categoria.',
                      )
                    } catch (e) {
                      toast.error(e instanceof Error ? e.message : 'Não foi possível aplicar.')
                    } finally {
                      setAplicandoCategoria(false)
                    }
                  }}
                  className="mt-2 rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-3 py-1.5 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)] disabled:opacity-50"
                >
                  {aplicandoCategoria
                    ? 'Aplicando…'
                    : 'Aplicar às notas antigas sem categoria'}
                </button>
              )}
            </div>
            <div>
              <Rotulo>Destinatário padrão (quem aprova)</Rotulo>
              <SelectBonito
                rotulo="Destinatário padrão (quem aprova)"
                valor={rotaEstoque ? ROTA_ESTOQUE : destinatarioId}
                aoMudar={(v) => {
                  if (v === ROTA_ESTOQUE) {
                    setRotaEstoque(true)
                    setDestinatarioId('')
                  } else {
                    setRotaEstoque(false)
                    setDestinatarioId(v)
                  }
                }}
                classeGatilho="w-full"
                opcoes={[
                  { valor: '', label: 'Sem destinatário definido' },
                  { valor: ROTA_ESTOQUE, label: 'Estoque (fila compartilhada)' },
                  ...gestores.map((g) => ({ valor: g.id, label: rotuloDestinatario(g) })),
                ]}
              />
              <p className="mt-1 text-xs text-[var(--texto-2)]">
                {rotaEstoque
                  ? 'As notas deste fornecedor caem na fila do Estoque (não vão pro gestor regional).'
                  : 'Quem aprova as notas deste fornecedor por padrão.'}
              </p>
            </div>
            <div>
              <Rotulo>Condição de pagamento (dias)</Rotulo>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={365}
                value={prazoDias}
                onChange={(e) => setPrazoDias(e.target.value)}
                placeholder="Ex.: 28"
                className="campo"
              />
              <p className="mt-1 text-xs text-[var(--texto-2)]">
                Sugere o vencimento (emissão + prazo) quando o documento não traz um explícito.
              </p>
            </div>
            <div>
              <Rotulo>Forma de pagamento</Rotulo>
              <SelectBonito
                rotulo="Forma de pagamento"
                valor={formaPagamento}
                aoMudar={(v) => setFormaPagamento(v as FormaPagamento | '')}
                classeGatilho="w-full"
                opcoes={[
                  { valor: '', label: 'Não definida' },
                  { valor: 'boleto', label: 'Boleto' },
                  { valor: 'pix', label: 'Pix' },
                  { valor: 'transferencia', label: 'Transferência' },
                ]}
              />
            </div>
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-[var(--fundo-sutil)] p-4">
            <input
              type="checkbox"
              checked={placaDispensada}
              onChange={(e) => setPlacaDispensada(e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 rounded accent-blue-600"
            />
            <span className="text-sm">
              <span className="font-medium text-[var(--texto)]">
                <Prohibit className="inline align-[-0.15em]" />
                <Truck className="inline align-[-0.15em]" /> Placa NÃO obrigatória
              </span>
              <span className="mt-0.5 block text-xs text-[var(--texto-2)]">
                Marque quando este fornecedor não envolve veículo. O gestor não vê " sem
                placa" nem o campo de preencher, e aqui no admin aparece só "placa não
                obrigatória". A placa nunca trava nada — mesmo sem marcar, o gestor pode
                autorizar sem preencher.
              </span>
            </span>
          </label>

          <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-[var(--fundo-sutil)] p-4">
            <input
              type="checkbox"
              checked={estoque}
              onChange={(e) => setEstoque(e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 rounded accent-blue-600"
            />
            <span className="text-sm">
              <span className="font-medium text-[var(--texto)]">
                <Package className="inline align-[-0.15em]" /> Pedir códigos de estoque
              </span>
              <span className="mt-0.5 block text-xs text-[var(--texto-2)]">
                Quem aprovar (gestor OU estoque) digita os códigos dos itens. Isso é só o
                pedido de código — pra rotear as notas pro Estoque, escolha "Estoque"
                no destinatário padrão acima.
              </span>
            </span>
          </label>

          <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-[var(--fundo-sutil)] p-4">
            <input
              type="checkbox"
              checked={descartarImport}
              onChange={(e) => setDescartarImport(e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 rounded accent-amber-600"
            />
            <span className="text-sm">
              <span className="font-medium text-[var(--texto)]">
                <Prohibit className="inline align-[-0.15em]" /> Descartar automaticamente
              </span>
              <span className="mt-0.5 block text-xs text-[var(--texto-2)]">
                As NFS-e novas deste fornecedor entram JÁ ARQUIVADAS (fora da fila
                principal), pra cortar ruído de quem não interessa (estacionamento,
                descarga, pedágio…). Nada é apagado — dá pra ver e recuperar em
                "Ver descartadas" na tela Notas.
              </span>
            </span>
          </label>

          <div className="flex justify-end">
            <button type="button" onClick={salvarPadroes} disabled={salvando} className="btn-primary px-6">
              {salvando ? 'Salvando…' : 'Salvar padrões'}
            </button>
          </div>
        </div>
      )}

      {aba === 'padroes' && fornecedor && <PrecosAcordados cnpj={fornecedor.cnpj} />}

      {/* ---- Aba Notas ---- */}
      {aba === 'notas' && (
        <div className="space-y-4">
          <GraficoGasto notas={notas} />
          {notas.length === 0 ? (
            <div className="card p-10 text-center">
              <p className="text-sm text-[var(--texto-2)]">Nenhuma nota deste CNPJ ainda.</p>
            </div>
          ) : (
            <div className="card divide-y divide-[var(--separador)] overflow-hidden">
              {notas.map((n) => (
                <div key={n.id} className="flex flex-wrap items-center gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={`/notas/${n.id}`}
                        className="text-sm font-medium text-[var(--texto)] hover:text-blue-700 hover:underline"
                      >
                        NF {n.numero ?? 'sem número'}
                        {n.serie ? `/${n.serie}` : ''}
                      </Link>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_COR[n.status]}`}
                      >
                        {STATUS_LABEL[n.status]}
                      </span>
                      {n.ressalva && (
                        <span
                          className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800"
                          title={n.ressalva}
                        >
                          com ressalva
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--texto-2)]">
                      {dataBr(n.data_emissao ?? n.criada_em)}
                      {n.categoria ? ` · ${rotuloCategoria(n.categoria)}` : ''}
                      {n.placa ? ` · ${n.placa}` : ''}
                      {n.respondida_em && n.gestor_nome
                        ? ` · ${n.status === 'recusada' ? 'recusada' : 'autorizada'} por ${n.gestor_nome} em ${dataBr(n.respondida_em)}`
                        : n.gestor_nome
                          ? ` · destinatário: ${n.gestor_nome}`
                          : ''}
                    </p>
                    {n.motivo_recusa && (
                      <p className="mt-0.5 text-xs text-red-600">Motivo: “{n.motivo_recusa}”</p>
                    )}
                  </div>
                  <p className="shrink-0 text-sm font-semibold text-[var(--texto)]">{dinheiro(n.valor)}</p>
                  {n.tem_arquivo === 1 && (
                    <button
                      type="button"
                      onClick={() => verDocumento(n)}
                      className="shrink-0 rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-3 py-1.5 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)]"
                    >
                      <FileText className="inline align-[-0.15em]" /> Ver documento
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ---- Aba Desempenho ---- */}
      {aba === 'desempenho' && (
        <div className="space-y-4">
          <PainelScore score={fornecedor.score} />

          {(recusadas.length > 0 || comRessalva.length > 0) && (
            <div className="card p-6">
              <h2 className="text-sm font-semibold text-[var(--texto)]">
                Histórico de ressalvas e recusas
              </h2>
              <div className="mt-3 space-y-3">
                {recusadas.map((n) => (
                  <div key={n.id} className="rounded-2xl border border-red-100 bg-red-50 p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Link to={`/notas/${n.id}`} className="font-medium text-red-800 hover:underline">
                        <XCircle className="inline align-[-0.15em]" /> NF {n.numero ?? 'sem número'} · {dinheiro(n.valor)}
                      </Link>
                      <span className="text-xs text-red-700">
                        {n.respondida_em ? dataBr(n.respondida_em) : dataBr(n.criada_em)}
                        {n.gestor_nome ? ` · ${n.gestor_nome}` : ''}
                      </span>
                    </div>
                    {n.motivo_recusa && <p className="mt-1 text-red-700">“{n.motivo_recusa}”</p>}
                  </div>
                ))}
                {comRessalva.map((n) => (
                  <div key={n.id} className="rounded-2xl border border-amber-100 bg-amber-50 p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Link to={`/notas/${n.id}`} className="font-medium text-amber-800 hover:underline">
                        <Warning className="inline align-[-0.15em]" /> NF {n.numero ?? 'sem número'} · {dinheiro(n.valor)}
                      </Link>
                      <span className="text-xs text-amber-700">
                        {n.respondida_em ? dataBr(n.respondida_em) : dataBr(n.criada_em)}
                        {n.gestor_nome ? ` · ${n.gestor_nome}` : ''}
                      </span>
                    </div>
                    {n.ressalva && <p className="mt-1 text-amber-800">“{n.ressalva}”</p>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
