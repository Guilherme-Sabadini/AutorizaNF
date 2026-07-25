// Fornecedores (Etapa 5): o "histórico" que liga cada CNPJ ao destinatário
// padrão. Preenche sozinho ao salvar notas (aprende pelo CNPJ) e é editável
// aqui — trocar o destinatário, adicionar ou remover.
import {
  Buildings,
  CreditCard,
  LinkSimple,
  Package,
  Prohibit,
  Scales,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import SelectBonito from '../components/SelectBonito'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  ApiError,
  excluirFornecedor,
  fundirFornecedores,
  listarFornecedoresPagina,
  salvarFornecedor,
  type FaixaScore,
  type Fornecedor,
  type Gestor,
  type Paginacao,
  type ScoreFornecedor,
  type TipoPix,
} from '../lib/api'
import { cnpj as formatarCnpj } from '../lib/formato'
import { chaves, useFornecedoresPagina, useGestores } from '../hooks/queries'
import { useTelas } from '../stores/telas'
import { useSessao } from '../stores/sessao'
import { ehSomenteLeitura } from '../lib/permissoes'
import { useTitulo } from '../lib/titulo'
import NomeCompleto from '../components/NomeCompleto'
import SugestoesPadrao from '../components/SugestoesPadrao'
import Paginador from '../components/Paginador'

import { usePreferencias } from '../stores/preferencias'

// Valor sentinela do seletor de destinatário pra "aprovador padrão = Estoque"
// (0036): a nota vai pra fila do estoque em vez do gestor regional.
const ROTA_ESTOQUE = '__estoque__'

// "12.345.678/0001-95" -> "12345678000195" (aceita o CNPJ alfanumérico novo)
function limparCnpjDigitado(texto: string): string {
  return texto.toUpperCase().replace(/[./\-\s]/g, '')
}

// Matriz é a filial 0001; as demais mostram o número da unidade
function rotuloUnidade(f: Fornecedor): string {
  const unidade = f.cnpj.slice(8, 12)
  return unidade === '0001' ? 'Matriz' : `Filial ${unidade}`
}

const TIPOS_PIX: { valor: TipoPix; label: string }[] = [
  { valor: 'cnpj', label: 'CNPJ' },
  { valor: 'cpf', label: 'CPF' },
  { valor: 'email', label: 'E-mail' },
  { valor: 'telefone', label: 'Telefone' },
  { valor: 'aleatoria', label: 'Chave aleatória' },
]

// Dados de pagamento (Etapa 2): Pix e/ou conta, tudo opcional. Campo deixado
// em branco PRESERVA o que já está salvo (o upsert do backend usa COALESCE).
function FormPagamento({
  fornecedor,
  aoSalvar,
}: {
  fornecedor: Fornecedor
  aoSalvar: (novo: Fornecedor) => void
}) {
  const [pixTipo, setPixTipo] = useState<TipoPix | ''>(fornecedor.pix_tipo ?? '')
  const [pixChave, setPixChave] = useState(fornecedor.pix_chave ?? '')
  const [bancoNome, setBancoNome] = useState(fornecedor.banco_nome ?? '')
  const [bancoAgencia, setBancoAgencia] = useState(fornecedor.banco_agencia ?? '')
  const [bancoConta, setBancoConta] = useState(fornecedor.banco_conta ?? '')
  const [bancoTipoConta, setBancoTipoConta] = useState(fornecedor.banco_tipo_conta ?? '')
  const [favorecidoNome, setFavorecidoNome] = useState(fornecedor.banco_favorecido_nome ?? '')
  const [favorecidoDoc, setFavorecidoDoc] = useState(fornecedor.banco_favorecido_doc ?? '')
  const [salvando, setSalvando] = useState(false)

  async function salvar() {
    setSalvando(true)
    try {
      const salvo = await salvarFornecedor({
        cnpj: fornecedor.cnpj,
        // preserva o destinatário atual (o upsert sobrescreve este campo)
        destinatario_id: fornecedor.destinatario_id,
        pix_tipo: pixTipo || null,
        pix_chave: pixChave.trim() || null,
        banco_nome: bancoNome.trim() || null,
        banco_agencia: bancoAgencia.trim() || null,
        banco_conta: bancoConta.trim() || null,
        banco_tipo_conta: bancoTipoConta.trim() || null,
        banco_favorecido_nome: favorecidoNome.trim() || null,
        banco_favorecido_doc: favorecidoDoc.trim() || null,
      })
      aoSalvar(salvo)
      toast.success('Dados de pagamento salvos.')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div className="mt-3 rounded-2xl bg-[var(--fundo-sutil)] p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-[var(--texto-2)]">
        <CreditCard className="inline align-[-0.15em]" /> Dados de pagamento{' '}
        <span className="font-normal normal-case text-[var(--texto-2)]">
          (usados na Guia de Pagamento — tudo opcional)
        </span>
      </p>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <SelectBonito
          rotulo="Tipo da chave Pix"
          valor={pixTipo}
          aoMudar={(v) => setPixTipo(v as TipoPix | '')}
          classeGatilho="w-full"
          opcoes={[
            { valor: '', label: 'Pix — tipo da chave…' },
            ...TIPOS_PIX.map((t) => ({ valor: t.valor, label: `Pix · ${t.label}` })),
          ]}
        />
        <input
          type="text"
          value={pixChave}
          onChange={(e) => setPixChave(e.target.value)}
          placeholder="Chave Pix"
          className="campo"
        />
        <input
          type="text"
          value={bancoNome}
          onChange={(e) => setBancoNome(e.target.value)}
          placeholder="Banco"
          className="campo"
        />
        <div className="grid grid-cols-2 gap-3">
          <input
            type="text"
            value={bancoAgencia}
            onChange={(e) => setBancoAgencia(e.target.value)}
            placeholder="Agência"
            className="campo"
          />
          <input
            type="text"
            value={bancoConta}
            onChange={(e) => setBancoConta(e.target.value)}
            placeholder="Conta"
            className="campo"
          />
        </div>
        <SelectBonito
          rotulo="Tipo da conta"
          valor={bancoTipoConta}
          aoMudar={setBancoTipoConta}
          classeGatilho="w-full"
          opcoes={[
            { valor: '', label: 'Tipo da conta…' },
            { valor: 'corrente', label: 'Corrente' },
            { valor: 'poupanca', label: 'Poupança' },
          ]}
        />
        <input
          type="text"
          value={favorecidoNome}
          onChange={(e) => setFavorecidoNome(e.target.value)}
          placeholder="Favorecido (nome)"
          className="campo"
        />
        <input
          type="text"
          value={favorecidoDoc}
          onChange={(e) => setFavorecidoDoc(e.target.value)}
          placeholder="Documento do favorecido"
          className="campo"
        />
      </div>
      <div className="mt-3 flex justify-end">
        <button type="button" onClick={salvar} disabled={salvando} className="btn-primary px-6">
          {salvando ? 'Salvando…' : 'Salvar pagamento'}
        </button>
      </div>
    </div>
  )
}

function rotuloDestinatario(g: Gestor): string {
  if (g.tipo === 'manutencao') {
    return `${g.nome}${g.regiao ? ` (${g.regiao})` : ''}`
  }
  return `${g.nome} (aprovador)`
}

// Fusão de duplicados (Fase 1): comparação lado a lado + escolha do vencedor.
// Regras no servidor: só mesmo CNPJ (grafia diferente) ou mesma raiz
// (matriz/filial); notas SÓ mudam de CNPJ quando é o MESMO CNPJ (Opção A).
function ModalFundir({
  a,
  b,
  onFechar,
  onFundido,
}: {
  a: Fornecedor
  b: Fornecedor
  onFechar: () => void
  onFundido: (vencedor: Fornecedor, perdedorId: string) => void
}) {
  const [vencedorId, setVencedorId] = useState(a.id)
  const [confirmando, setConfirmando] = useState(false)
  const [fundindo, setFundindo] = useState(false)

  const linhas: { campo: string; va: string | null; vb: string | null }[] = [
    { campo: 'Nome', va: a.nome, vb: b.nome },
    { campo: 'Apelido', va: a.apelido, vb: b.apelido },
    { campo: 'CNPJ', va: formatarCnpj(a.cnpj), vb: formatarCnpj(b.cnpj) },
    { campo: 'Destinatário', va: a.destinatario_nome, vb: b.destinatario_nome },
    {
      campo: 'Pagamento',
      va: (a.pix_tipo && a.pix_chave) || a.banco_conta ? 'cadastrado' : null,
      vb: (b.pix_tipo && b.pix_chave) || b.banco_conta ? 'cadastrado' : null,
    },
    { campo: 'Categoria padrão', va: a.categoria_padrao, vb: b.categoria_padrao },
    {
      campo: 'Prazo de pagamento',
      va: a.prazo_pagamento_dias !== null ? `${a.prazo_pagamento_dias} dias` : null,
      vb: b.prazo_pagamento_dias !== null ? `${b.prazo_pagamento_dias} dias` : null,
    },
    { campo: 'Estado', va: a.estado, vb: b.estado },
  ]

  const mesmaRaiz = a.cnpj_raiz === b.cnpj_raiz
  const perdedor = vencedorId === a.id ? b : a

  async function fundir() {
    setFundindo(true)
    try {
      const salvo = await fundirFornecedores(vencedorId, perdedor.id)
      onFundido(salvo, perdedor.id)
      toast.success('Cadastros fundidos — tudo registrado na auditoria.')
    } catch (e) {
      toast.error((e as Error).message)
      setFundindo(false)
      setConfirmando(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
      <div className="max-h-[90vh] w-full max-w-xl animate-sheet-in overflow-y-auto card p-6 shadow-2xl">
        <h2 className="text-lg font-semibold tracking-tight text-[var(--texto)]">
          <LinkSimple className="inline align-[-0.15em]" /> Fundir cadastros duplicados
        </h2>
        <p className="mt-1 text-sm text-[var(--texto-2)]">
          Escolha qual cadastro FICA (vencedor). Ele herda os dados que não tem; o outro é
          apagado. Tudo vai pra trilha de auditoria.
        </p>

        {!mesmaRaiz && (
          <div className="mt-3 rounded-2xl border border-red-100 bg-red-50 p-3 text-sm text-red-700">
            Estes dois CNPJs não são do mesmo grupo (raiz diferente) — a fusão será
            recusada pelo servidor.
          </div>
        )}

        {/* Escolha do vencedor */}
        <div className="mt-4 grid grid-cols-2 gap-2">
          {[a, b].map((f) => (
            <label
              key={f.id}
              className={`flex cursor-pointer flex-col gap-1 rounded-2xl border-2 p-3 text-sm transition-colors ${
                vencedorId === f.id ? 'border-blue-400 bg-blue-50' : 'border-[var(--separador)] bg-[var(--fundo-elevado)]'
              }`}
            >
              <span className="flex items-center gap-2">
                <input
                  type="radio"
                  name="vencedor"
                  checked={vencedorId === f.id}
                  onChange={() => setVencedorId(f.id)}
                  className="h-4 w-4 accent-blue-600"
                />
                <span className="font-medium text-[var(--texto)]">
                  {vencedorId === f.id ? 'FICA' : 'sai'}
                </span>
              </span>
              <span className="truncate text-[var(--texto)]">{f.apelido ?? f.nome ?? '(sem nome)'}</span>
              <span className="font-mono text-xs text-[var(--texto-2)]">{formatarCnpj(f.cnpj)}</span>
            </label>
          ))}
        </div>

        {/* Comparação lado a lado */}
        <div className="mt-4 overflow-hidden rounded-2xl border border-[var(--separador)]">
          <div className="grid grid-cols-[minmax(0,130px)_1fr_1fr] bg-[var(--fundo-sutil)] text-xs font-semibold uppercase tracking-wide text-[var(--texto-2)]">
            <div className="px-3 py-2">Campo</div>
            <div className="px-3 py-2">{vencedorId === a.id ? '✓ Fica' : 'Sai'}</div>
            <div className="px-3 py-2">{vencedorId === b.id ? '✓ Fica' : 'Sai'}</div>
          </div>
          {linhas.map((l, i) => {
            const difere = (l.va ?? '') !== (l.vb ?? '') && l.va !== null && l.vb !== null
            return (
              <div
                key={i}
                className={`grid grid-cols-[minmax(0,130px)_1fr_1fr] border-t border-[var(--separador)] text-sm ${
                  difere ? 'bg-amber-50' : ''
                }`}
              >
                <div className="px-3 py-2 text-[var(--texto-2)]">{l.campo}</div>
                <div className="truncate px-3 py-2 text-[var(--texto)]">{l.va ?? '—'}</div>
                <div className="truncate px-3 py-2 text-[var(--texto)]">{l.vb ?? '—'}</div>
              </div>
            )
          })}
        </div>

        <p className="mt-3 text-xs text-[var(--texto-2)]">
          {a.cnpj === b.cnpj || a.cnpj.replace(/\D/g, '') === b.cnpj.replace(/\D/g, '')
            ? 'Mesmo CNPJ com grafia diferente: as notas do lado que sai passam pra grafia do vencedor.'
            : 'Matriz/filial: as notas NÃO mudam de CNPJ (dado fiscal do documento) — só o cadastro é unificado.'}
        </p>

        <div className="mt-5 flex gap-2">
          <button
            type="button"
            onClick={onFechar}
            disabled={fundindo}
            className="flex-1 rounded-full px-4 py-2.5 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
          >
            Cancelar
          </button>
          {confirmando ? (
            <button
              type="button"
              onClick={fundir}
              disabled={fundindo}
              className="flex-1 rounded-full bg-red-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
            >
              {fundindo ? 'Fundindo…' : `Confirmar: apagar "${perdedor.apelido ?? perdedor.nome ?? formatarCnpj(perdedor.cnpj)}"`}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmando(true)}
              className="btn-primary flex-1"
            >
              <LinkSimple className="inline align-[-0.15em]" /> Fundir cadastros
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

const FAIXA_COR: Record<FaixaScore, string> = {
  confiavel: 'bg-green-100 text-green-700',
  atencao: 'bg-amber-100 text-amber-700',
  risco: 'bg-red-100 text-red-700',
}
const FAIXA_LABEL: Record<FaixaScore, string> = {
  confiavel: 'confiável',
  atencao: 'atenção',
  risco: 'risco',
}

// Chip de score (D2): número + faixa, clicável pra abrir o detalhamento.
// Sem histórico suficiente (<3 decididas) vira um selo cinza informativo.
function ChipScore({
  score,
  expandido,
  onToggle,
}: {
  score: ScoreFornecedor | null
  expandido: boolean
  onToggle: () => void
}) {
  if (!score) {
    return (
      <span
        className="shrink-0 rounded-full bg-[var(--fundo-sutil-2)] px-2 py-0.5 text-[11px] font-medium text-[var(--texto-2)]"
        title="Menos de 3 notas decididas — ainda sem histórico pra calcular o score"
      >
        sem histórico
      </span>
    )
  }
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${FAIXA_COR[score.faixa]}`}
      title="Ver o que compõe este score"
    >
      {score.score} · {FAIXA_LABEL[score.faixa]}
      <span className="ml-1 font-normal opacity-70">{expandido ? '▲' : '▼'}</span>
    </button>
  )
}

// Detalhamento do score: o que cada critério tirou dos 100 pontos.
function BreakdownScore({ score }: { score: ScoreFornecedor }) {
  const linhas = [
    { rotulo: 'Recusadas', valor: score.recusadas, penal: score.penalidades.recusa },
    { rotulo: 'Com ressalva', valor: score.com_ressalva, penal: score.penalidades.ressalva },
    { rotulo: 'Cobranças repetidas', valor: score.reincidencias, penal: score.penalidades.reincidencia },
    { rotulo: 'Valores fora do padrão', valor: score.outliers, penal: score.penalidades.outlier },
  ]
  return (
    <div className="mt-3 rounded-2xl bg-[var(--fundo-sutil)] p-4 text-sm">
      <p className="text-xs text-[var(--texto-2)]">
        Score {score.score}/100 · baseado em {score.decididas} nota
        {score.decididas > 1 ? 's' : ''} decidida{score.decididas > 1 ? 's' : ''}
      </p>
      <div className="mt-3 space-y-1.5">
        {linhas.map((l) => (
          <div key={l.rotulo} className="flex items-center justify-between gap-3">
            <span className="text-[var(--texto-medio)]">
              {l.rotulo}: <span className="font-medium text-[var(--texto)]">{l.valor}</span>
            </span>
            <span className={l.penal > 0 ? 'font-medium text-red-600' : 'text-[var(--texto-2)]'}>
              {l.penal > 0 ? `−${l.penal} pts` : '—'}
            </span>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-[var(--texto-2)]">
        Começa em 100 e desconta por recusas, ressalvas, cobranças repetidas de
        algo já recusado e valores muito fora do padrão do fornecedor.
      </p>
    </div>
  )
}

export default function Fornecedores() {
  useTitulo('Fornecedores · AutorizaNF')
  const qc = useQueryClient()
  const somenteLeitura = ehSomenteLeitura(useSessao((s) => s.usuario?.papel ?? null))

  const [salvandoId, setSalvandoId] = useState<string | null>(null)
  // fornecedor com o detalhamento do score aberto
  const [expandidoId, setExpandidoId] = useState<string | null>(null)
  // fornecedor com o formulário de pagamento aberto (Etapa 2)
  const [pagamentoAbertoId, setPagamentoAbertoId] = useState<string | null>(null)
  // modo "fundir duplicados" (Fase 1): seleciona 2 e compara lado a lado
  const [modoFusao, setModoFusao] = useState(false)
  const [selecaoFusao, setSelecaoFusao] = useState<string[]>([])
  const [modalFusao, setModalFusao] = useState(false)

  // formulário de novo fornecedor
  const [novoCnpj, setNovoCnpj] = useState('')
  const [novoNome, setNovoNome] = useState('')
  const [novoDestinatario, setNovoDestinatario] = useState('')
  const [adicionando, setAdicionando] = useState(false)
  // CNPJ repetido barrado no Adicionar (Etapa 1.2) — mostra o cadastro existente
  const [conflitoNovo, setConflitoNovo] = useState<{
    id: string
    cnpj: string
    nome: string | null
  } | null>(null)

  // busca por nome/CNPJ (server-side, casa o GRUPO inteiro) + página, ambos
  // persistentes entre telas (Etapa 6.1 / Fase 1). Debounce pra não bater no
  // servidor a cada tecla.
  const busca = useTelas((s) => s.fornecedoresBusca)
  const setBusca = useTelas((s) => s.setFornecedoresBusca)
  const pagina = useTelas((s) => s.fornecedoresPagina)
  const setPagina = useTelas((s) => s.setFornecedoresPagina)
  const POR_PAGINA = usePreferencias((s) => s.porPagina)
  const setPorPagina = usePreferencias((s) => s.setPorPagina)
  const [buscaDebounced, setBuscaDebounced] = useState(busca.trim())
  useEffect(() => {
    const t = setTimeout(() => setBuscaDebounced(busca.trim()), 400)
    return () => clearTimeout(t)
  }, [busca])

  const params = useMemo(
    () => ({ pagina, por_pagina: POR_PAGINA, busca: buscaDebounced || undefined }),
    [pagina, POR_PAGINA, buscaDebounced],
  )
  const { data, isLoading, isError, error } = useFornecedoresPagina(params)
  const fornecedores = useMemo(() => data?.fornecedores ?? [], [data])
  const paginacao = data?.paginacao ?? null
  const { data: gestores = [] } = useGestores()
  const erro = isError ? (error as Error).message : null

  // Página fora do range (busca reduziu o total de grupos) → última válida
  useEffect(() => {
    if (paginacao && pagina > paginacao.total_paginas) setPagina(paginacao.total_paginas)
  }, [paginacao, pagina, setPagina])

  // Prefetch da próxima página em background — avançar parece instantâneo
  useEffect(() => {
    if (!paginacao || pagina >= paginacao.total_paginas) return
    const prox = { ...params, pagina: pagina + 1 }
    void qc.prefetchQuery({
      queryKey: chaves.fornecedores(prox),
      queryFn: () => listarFornecedoresPagina(prox),
    })
  }, [qc, params, pagina, paginacao])

  // Atualiza uma linha em TODAS as páginas em cache (troca de destinatário,
  // estoque, pagamento) — instantâneo, sem ir ao servidor de novo.
  const atualizarNoCache = useCallback(
    (novo: Fornecedor) => {
      qc.setQueriesData<{ fornecedores: Fornecedor[]; paginacao: Paginacao }>(
        { queryKey: chaves.fornecedoresTodos },
        (dados) =>
          dados
            ? {
                ...dados,
                fornecedores: dados.fornecedores.map((x) => (x.id === novo.id ? novo : x)),
              }
            : dados,
      )
    },
    [qc],
  )

  // Add/remove/fusão mudam a estrutura da lista → revalida (com placeholderData
  // a troca não pisca).
  const invalidar = useCallback(() => {
    void qc.invalidateQueries({ queryKey: chaves.fornecedoresTodos })
  }, [qc])

  // Agrupamento por raiz de CNPJ (Etapa 1.2): o backend já traz as unidades de
  // cada grupo juntas e em ordem; aqui só aninhamos matriz/filiais da página.
  const grupos = useMemo(() => {
    const mapa = new Map<string, Fornecedor[]>()
    for (const f of fornecedores) {
      const raiz = f.cnpj_raiz ?? f.cnpj.slice(0, 8)
      const lista = mapa.get(raiz) ?? []
      lista.push(f)
      mapa.set(raiz, lista)
    }
    return [...mapa.entries()].map(([raiz, unidades]) => ({
      raiz,
      unidades,
      nome: unidades.find((u) => u.nome)?.nome ?? null,
    }))
  }, [fornecedores])

  // Fluidez: atualização OTIMISTA — o select mostra o valor novo na hora; se o
  // servidor recusar, volta como estava (rollback) e o toast avisa. O valor
  // ROTA_ESTOQUE liga a rota da fila do estoque (aprovador padrão = Estoque).
  async function trocarDestinatario(f: Fornecedor, valor: string) {
    const paraEstoque = valor === ROTA_ESTOQUE
    const destinatarioId = paraEstoque ? '' : valor
    const g = gestores.find((x) => x.id === destinatarioId) ?? null
    atualizarNoCache({
      ...f,
      rota_estoque: paraEstoque ? 1 : 0,
      destinatario_id: destinatarioId || null,
      destinatario_nome: g?.nome ?? null,
      destinatario_tipo: g?.tipo ?? null,
    })
    try {
      const salvo = await salvarFornecedor({
        cnpj: f.cnpj,
        rota_estoque: paraEstoque,
        destinatario_id: paraEstoque ? null : destinatarioId || null,
      })
      atualizarNoCache(salvo)
    } catch (e) {
      atualizarNoCache(f) // rollback
      toast.error((e as Error).message)
    }
  }

  async function remover(f: Fornecedor) {
    setSalvandoId(f.id)
    try {
      await excluirFornecedor(f.id)
      invalidar()
      toast.success('Fornecedor removido.')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSalvandoId(null)
    }
  }

  // Flag de estoque (Etapa 5): TODAS as notas deste fornecedor pedem código
  // de estoque na aprovação do gestor. Otimista: o botão vira na hora.
  async function alternarEstoque(f: Fornecedor) {
    atualizarNoCache({ ...f, estoque: f.estoque === 1 ? 0 : 1 })
    try {
      const salvo = await salvarFornecedor({
        cnpj: f.cnpj,
        destinatario_id: f.destinatario_id,
        estoque: f.estoque !== 1,
      })
      atualizarNoCache(salvo)
      toast.success(
        f.estoque === 1
          ? `${f.nome ?? 'Fornecedor'}: notas não pedem mais códigos de estoque.`
          : `${f.nome ?? 'Fornecedor'}: TODAS as notas vão pedir códigos de estoque.`,
      )
    } catch (e) {
      atualizarNoCache(f) // rollback
      toast.error((e as Error).message)
    }
  }

  async function adicionar(evento: React.FormEvent) {
    evento.preventDefault()
    setConflitoNovo(null)
    const limpo = limparCnpjDigitado(novoCnpj)
    if (limpo.length !== 14) {
      toast.error('CNPJ inválido — informe os 14 caracteres.')
      return
    }
    setAdicionando(true)
    try {
      // somente_criar: CNPJ repetido é bloqueado (não mescla em silêncio)
      await salvarFornecedor({
        cnpj: limpo,
        nome: novoNome.trim() || null,
        destinatario_id: novoDestinatario || null,
        somente_criar: true,
      })
      setNovoCnpj('')
      setNovoNome('')
      setNovoDestinatario('')
      toast.success('Fornecedor cadastrado.')
      invalidar()
    } catch (e) {
      if (e instanceof ApiError && e.fornecedor_existente) {
        setConflitoNovo(e.fornecedor_existente)
      }
      toast.error((e as Error).message)
    } finally {
      setAdicionando(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">
          Fornecedores
        </h1>
        <p className="mt-1 text-sm text-[var(--texto-2)]">
          Cada CNPJ manda pra um destinatário. O sistema preenche isto sozinho
          ao salvar notas — e você pode ajustar aqui.
        </p>
      </div>

      {/* C2 do plano Mesa: sugestões de aprovador padrão pelo histórico */}
      <SugestoesPadrao somenteLeitura={somenteLeitura} />

      {/* Adicionar fornecedor (escrita — escondido pro visualizador) */}
      {!somenteLeitura && (
      <form onSubmit={adicionar} className="card p-6">
        <h2 className="text-sm font-semibold text-[var(--texto)]">Adicionar fornecedor</h2>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">CNPJ</label>
            <input
              type="text"
              inputMode="numeric"
              value={novoCnpj}
              onChange={(e) => setNovoCnpj(e.target.value)}
              placeholder="00.000.000/0000-00"
              className="campo"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">
              Nome <span className="font-normal text-[var(--texto-2)]">(opcional)</span>
            </label>
            <input
              type="text"
              value={novoNome}
              onChange={(e) => setNovoNome(e.target.value)}
              placeholder="Nome do fornecedor"
              className="campo"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">
              Destinatário
            </label>
            <SelectBonito
              rotulo="Destinatário"
              valor={novoDestinatario}
              aoMudar={setNovoDestinatario}
              classeGatilho="w-full"
              opcoes={[
                { valor: '', label: 'Sem destinatário definido' },
                ...gestores.map((g) => ({ valor: g.id, label: rotuloDestinatario(g) })),
              ]}
            />
          </div>
        </div>

        {conflitoNovo && (
          <div className="mt-4 rounded-2xl border border-red-100 bg-red-50 p-4 text-sm text-red-700">
            <strong>Este CNPJ já está cadastrado</strong> —{' '}
            {conflitoNovo.nome ?? '(sem nome)'} · {formatarCnpj(conflitoNovo.cnpj)}.
            <button
              type="button"
              onClick={() => {
                setBusca(conflitoNovo.cnpj)
                setConflitoNovo(null)
              }}
              className="ml-2 font-medium text-blue-600 underline"
            >
              Ver na lista
            </button>
          </div>
        )}

        <div className="mt-4 flex justify-end">
          <button type="submit" disabled={adicionando} className="btn-primary px-6">
            {adicionando ? 'Salvando…' : 'Adicionar'}
          </button>
        </div>
      </form>
      )}

      {/* Busca — casa o grupo inteiro (nome de qualquer unidade ou CNPJ) */}
      {fornecedores.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar por nome ou CNPJ…"
            className="campo flex-1"
            aria-label="Buscar fornecedor"
          />
          {!somenteLeitura && (
            <button
              type="button"
              onClick={() => {
                setModoFusao((v) => !v)
                setSelecaoFusao([])
              }}
              className={`shrink-0 rounded-full px-4 py-2.5 text-sm font-medium transition-colors ${
                modoFusao
                  ? 'bg-blue-600 text-white'
                  : 'border border-[var(--separador)] bg-[var(--fundo-elevado)] text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil)]'
              }`}
              title="Escolha 2 cadastros duplicados (mesmo CNPJ ou mesmo grupo) pra fundir num só"
            >
              <LinkSimple className="inline align-[-0.15em]" /> {modoFusao ? 'Cancelar fusão' : 'Fundir duplicados'}
            </button>
          )}
        </div>
      )}

      {modoFusao && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-800">
          <p>
            Marque <strong>2 cadastros do mesmo grupo</strong> pra comparar e fundir
            ({selecaoFusao.length}/2 selecionado{selecaoFusao.length === 1 ? '' : 's'}).
          </p>
          <button
            type="button"
            onClick={() => setModalFusao(true)}
            disabled={selecaoFusao.length !== 2}
            className="btn-primary px-5 disabled:opacity-50"
          >
            <Scales className="inline align-[-0.15em]" /> Comparar e fundir
          </button>
        </div>
      )}

      {erro && (
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {erro}
        </div>
      )}

      {/* Lista */}
      {isLoading ? (
        <div className="card p-6">
          <div className="skeleton h-5 w-40" />
          <div className="mt-4 space-y-3">
            <div className="skeleton h-12 w-full" />
            <div className="skeleton h-12 w-full" />
          </div>
        </div>
      ) : fornecedores.length === 0 ? (
        <div className="card p-10 text-center">
          <p className="text-sm text-[var(--texto-2)]">
            {buscaDebounced
              ? `Nenhum fornecedor encontrado pra “${busca}”.`
              : 'Nenhum fornecedor no histórico ainda. Eles aparecem aqui conforme você cadastra notas — ou adicione um acima.'}
          </p>
        </div>
      ) : (
        <>
        <div className="card divide-y divide-[var(--separador)] overflow-hidden">
          {modalFusao && selecaoFusao.length === 2 && (() => {
            const fa = fornecedores.find((f) => f.id === selecaoFusao[0])
            const fb = fornecedores.find((f) => f.id === selecaoFusao[1])
            if (!fa || !fb) return null
            return (
              <ModalFundir
                a={fa}
                b={fb}
                onFechar={() => setModalFusao(false)}
                onFundido={() => {
                  invalidar()
                  setModalFusao(false)
                  setModoFusao(false)
                  setSelecaoFusao([])
                }}
              />
            )
          })()}
          {grupos.map((grupo) =>
            grupo.unidades.length === 1 ? (
              <div key={grupo.raiz}>{linhaFornecedor(grupo.unidades[0], null)}</div>
            ) : (
              // Grupo com filiais (mesma raiz de CNPJ): cabeçalho + unidades aninhadas
              <div key={grupo.raiz}>
                <div className="flex flex-wrap items-baseline gap-2 bg-blue-50/60 px-4 py-2.5">
                  <span aria-hidden><Buildings className="inline align-[-0.15em]" /> </span>
                  <p className="text-sm font-semibold text-[var(--texto)]">
                    {grupo.nome ?? `Grupo ${grupo.raiz}`}
                  </p>
                  <span className="text-xs text-[var(--texto-2)]">
                    {grupo.unidades.length} unidades · raiz {grupo.raiz}
                  </span>
                </div>
                <div className="divide-y divide-[var(--separador)]">
                  {grupo.unidades.map((u) => (
                    <div key={u.id} className="pl-4">
                      {linhaFornecedor(u, rotuloUnidade(u))}
                    </div>
                  ))}
                </div>
              </div>
            ),
          )}
        </div>
        {paginacao && (
          <Paginador
            pagina={paginacao.pagina}
            totalPaginas={paginacao.total_paginas}
            total={paginacao.total}
            onMudar={setPagina}
            rotulo={{ singular: 'fornecedor', plural: 'fornecedores' }}
            porPagina={POR_PAGINA}
            onPorPagina={(v) => {
              setPorPagina(v)
              setPagina(1)
            }}
            className="pt-1"
          />
        )}
        </>
      )}
    </div>
  )

  // Linha de um fornecedor — solta ou aninhada num grupo de filiais
  function linhaFornecedor(f: Fornecedor, unidade: string | null) {
    return (
      <div className="p-4">
        <div className="flex flex-wrap items-center gap-4 sm:flex-nowrap">
          {modoFusao && (
            <input
              type="checkbox"
              checked={selecaoFusao.includes(f.id)}
              onChange={(e) => {
                setSelecaoFusao((atual) => {
                  if (!e.target.checked) return atual.filter((x) => x !== f.id)
                  if (atual.length >= 2) {
                    toast.error('Só dá pra fundir 2 de cada vez — desmarque um primeiro.')
                    return atual
                  }
                  return [...atual, f.id]
                })
              }}
              className="h-5 w-5 shrink-0 rounded accent-blue-600"
              aria-label={`Selecionar ${f.nome ?? f.cnpj} pra fusão`}
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {unidade && (
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    unidade === 'Matriz'
                      ? 'bg-blue-100 text-blue-700'
                      : 'bg-[var(--fundo-sutil-2)] text-[var(--texto-medio)]'
                  }`}
                >
                  {unidade}
                </span>
              )}
              <NomeCompleto
                texto={f.apelido ?? f.nome}
                vazio="(sem nome)"
                className="text-sm font-medium text-[var(--texto)]"
              />
              {f.apelido && f.nome && (
                <span className="hidden truncate text-xs text-[var(--texto-2)] sm:inline">{f.nome}</span>
              )}
              {f.estado === 'bloqueado' && (
                <span className="shrink-0 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-medium text-red-700">
                  <Prohibit className="inline align-[-0.15em]" /> bloqueado
                </span>
              )}
              {f.estado === 'inativo' && (
                <span className="shrink-0 rounded-full bg-[var(--fundo-sutil-3)] px-2 py-0.5 text-[11px] font-medium text-[var(--texto-medio)]">
                  inativo
                </span>
              )}
              <ChipScore
                score={f.score}
                expandido={expandidoId === f.id}
                onToggle={() =>
                  setExpandidoId((atual) => (atual === f.id ? null : f.id))
                }
              />
            </div>
            <p className="font-mono text-xs text-[var(--texto-2)]">{formatarCnpj(f.cnpj)}</p>
          </div>
          {somenteLeitura ? (
            <span className="shrink-0 text-xs text-[var(--texto-2)]">
              {f.rota_estoque === 1 ? (
                <>
                  <Package className="inline align-[-0.15em]" /> Estoque
                </>
              ) : (
                (f.destinatario_nome ?? 'Sem destinatário')
              )}
            </span>
          ) : (
          <>
          <SelectBonito
            rotulo={`Destinatário de ${f.nome ?? f.cnpj}`}
            valor={f.rota_estoque === 1 ? ROTA_ESTOQUE : f.destinatario_id ?? ''}
            desabilitado={salvandoId === f.id}
            aoMudar={(v) => trocarDestinatario(f, v)}
            classeGatilho="w-full sm:w-64"
            opcoes={[
              { valor: '', label: 'Sem destinatário' },
              { valor: ROTA_ESTOQUE, label: '📦 Estoque (fila compartilhada)' },
              ...gestores.map((g) => ({ valor: g.id, label: rotuloDestinatario(g) })),
            ]}
          />
          <button
            type="button"
            onClick={() => alternarEstoque(f)}
            disabled={salvandoId === f.id}
            className={`shrink-0 rounded-full px-3 py-2 text-xs font-medium transition-colors disabled:opacity-50 ${
              f.estoque === 1 ? 'text-blue-700 hover:bg-blue-50' : 'text-[var(--texto-2)] hover:bg-[var(--fundo-sutil-2)]'
            }`}
            title={
              f.estoque === 1
                ? 'Todas as notas deste fornecedor pedem códigos de estoque na aprovação — clique pra desligar'
                : 'Ligar: o gestor digita os códigos de estoque ao aprovar as notas deste fornecedor'
            }
          >
            <Package className="inline align-[-0.15em]" /> {f.estoque === 1 ? 'Estoque ✓' : 'Estoque'}
          </button>
          <button
            type="button"
            onClick={() =>
              setPagamentoAbertoId((atual) => (atual === f.id ? null : f.id))
            }
            className={`shrink-0 rounded-full px-3 py-2 text-xs font-medium transition-colors ${
              (f.pix_tipo && f.pix_chave) || f.banco_conta
                ? 'text-green-700 hover:bg-green-50'
                : 'text-[var(--texto-2)] hover:bg-[var(--fundo-sutil-2)]'
            }`}
            title={
              (f.pix_tipo && f.pix_chave) || f.banco_conta
                ? 'Dados de pagamento cadastrados — clique pra ver/editar'
                : 'Sem dados de pagamento — clique pra cadastrar'
            }
          >
            <CreditCard className="inline align-[-0.15em]" />{' '}
            {(f.pix_tipo && f.pix_chave) || f.banco_conta ? 'Pagamento ✓' : 'Pagamento'}
          </button>
          <button
            type="button"
            onClick={() => remover(f)}
            disabled={salvandoId === f.id}
            className="shrink-0 rounded-full px-3 py-2 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50"
          >
            Remover
          </button>
          </>
          )}
          <Link
            to={`/fornecedores/${f.id}`}
            title="Ver detalhes do fornecedor"
            aria-label={`Ver detalhes de ${f.apelido ?? f.nome ?? f.cnpj}`}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xl leading-none text-[var(--texto-3)] transition-colors hover:bg-blue-50 hover:text-blue-600"
          >
            ›
          </Link>
        </div>
        {expandidoId === f.id && f.score && <BreakdownScore score={f.score} />}
        {pagamentoAbertoId === f.id && (
          <FormPagamento
            fornecedor={f}
            aoSalvar={(novo) => {
              atualizarNoCache(novo)
              setPagamentoAbertoId(null)
            }}
          />
        )}
      </div>
    )
  }
}
