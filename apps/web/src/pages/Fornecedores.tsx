// Fornecedores (Etapa 5): o "histórico" que liga cada CNPJ ao destinatário
// padrão. Preenche sozinho ao salvar notas (aprende pelo CNPJ) e é editável
// aqui — trocar o destinatário, adicionar ou remover.
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import {
  ApiError,
  excluirFornecedor,
  listarFornecedores,
  listarGestores,
  salvarFornecedor,
  type FaixaScore,
  type Fornecedor,
  type Gestor,
  type ScoreFornecedor,
  type TipoPix,
} from '../lib/api'
import { cnpj as formatarCnpj } from '../lib/formato'
import { useTelas } from '../stores/telas'
import { useTitulo } from '../lib/titulo'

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
    <div className="mt-3 rounded-2xl bg-gray-50 p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
        💳 Dados de pagamento{' '}
        <span className="font-normal normal-case text-gray-400">
          (usados na Guia de Pagamento — tudo opcional)
        </span>
      </p>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <select
          value={pixTipo}
          onChange={(e) => setPixTipo(e.target.value as TipoPix | '')}
          className="campo"
          aria-label="Tipo da chave Pix"
        >
          <option value="">Pix — tipo da chave…</option>
          {TIPOS_PIX.map((t) => (
            <option key={t.valor} value={t.valor}>
              Pix · {t.label}
            </option>
          ))}
        </select>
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
        <select
          value={bancoTipoConta}
          onChange={(e) => setBancoTipoConta(e.target.value)}
          className="campo"
          aria-label="Tipo da conta"
        >
          <option value="">Tipo da conta…</option>
          <option value="corrente">Corrente</option>
          <option value="poupanca">Poupança</option>
        </select>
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
        className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-400"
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
    <div className="mt-3 rounded-2xl bg-gray-50 p-4 text-sm">
      <p className="text-xs text-gray-500">
        Score {score.score}/100 · baseado em {score.decididas} nota
        {score.decididas > 1 ? 's' : ''} decidida{score.decididas > 1 ? 's' : ''}
      </p>
      <div className="mt-3 space-y-1.5">
        {linhas.map((l) => (
          <div key={l.rotulo} className="flex items-center justify-between gap-3">
            <span className="text-gray-600">
              {l.rotulo}: <span className="font-medium text-gray-800">{l.valor}</span>
            </span>
            <span className={l.penal > 0 ? 'font-medium text-red-600' : 'text-gray-400'}>
              {l.penal > 0 ? `−${l.penal} pts` : '—'}
            </span>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-gray-400">
        Começa em 100 e desconta por recusas, ressalvas, cobranças repetidas de
        algo já recusado e valores muito fora do padrão do fornecedor.
      </p>
    </div>
  )
}

export default function Fornecedores() {
  useTitulo('Fornecedores · AutorizaNF')

  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([])
  const [gestores, setGestores] = useState<Gestor[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [salvandoId, setSalvandoId] = useState<string | null>(null)
  // fornecedor com o detalhamento do score aberto
  const [expandidoId, setExpandidoId] = useState<string | null>(null)
  // fornecedor com o formulário de pagamento aberto (Etapa 2)
  const [pagamentoAbertoId, setPagamentoAbertoId] = useState<string | null>(null)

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

  // busca por nome/CNPJ — casa o GRUPO inteiro (digitar "thermodalla" mostra
  // a matriz e as filiais juntas). Persistente entre telas (Etapa 6.1).
  const busca = useTelas((s) => s.fornecedoresBusca)
  const setBusca = useTelas((s) => s.setFornecedoresBusca)

  // Agrupamento por raiz de CNPJ (Etapa 1.2): filiais aparecem aninhadas
  const grupos = useMemo(() => {
    const mapa = new Map<string, Fornecedor[]>()
    for (const f of fornecedores) {
      const raiz = f.cnpj_raiz ?? f.cnpj.slice(0, 8)
      const lista = mapa.get(raiz) ?? []
      lista.push(f)
      mapa.set(raiz, lista)
    }
    let resultado = [...mapa.entries()].map(([raiz, unidades]) => ({
      raiz,
      unidades,
      // nome do grupo: o primeiro com nome preenchido
      nome: unidades.find((u) => u.nome)?.nome ?? null,
    }))
    const termo = busca.trim().toLowerCase()
    if (termo) {
      const termoCnpj = limparCnpjDigitado(busca).toLowerCase()
      resultado = resultado.filter((g) =>
        g.unidades.some(
          (u) =>
            (u.nome ?? '').toLowerCase().includes(termo) ||
            (termoCnpj.length >= 3 && u.cnpj.toLowerCase().includes(termoCnpj)),
        ),
      )
    }
    return resultado
  }, [fornecedores, busca])

  // Dica de filial ao digitar o CNPJ novo: raiz já conhecida = mesmo grupo
  const filialDoNovo = useMemo(() => {
    const limpo = limparCnpjDigitado(novoCnpj)
    if (limpo.length < 8) return null
    const raiz = limpo.slice(0, 8)
    const jaCompleto = fornecedores.some((f) => f.cnpj === limpo)
    if (jaCompleto) return null // é conflito, não filial — o salvar avisa
    const irmao = fornecedores.find((f) => (f.cnpj_raiz ?? f.cnpj.slice(0, 8)) === raiz)
    return irmao ?? null
  }, [novoCnpj, fornecedores])

  async function carregar() {
    setCarregando(true)
    try {
      const [f, g] = await Promise.all([listarFornecedores(), listarGestores()])
      setFornecedores(f)
      setGestores(g)
      setErro(null)
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setCarregando(false)
    }
  }

  useEffect(() => {
    void carregar()
  }, [])

  async function trocarDestinatario(f: Fornecedor, destinatarioId: string) {
    setSalvandoId(f.id)
    try {
      const salvo = await salvarFornecedor({
        cnpj: f.cnpj,
        destinatario_id: destinatarioId || null,
      })
      setFornecedores((lista) => lista.map((x) => (x.id === f.id ? salvo : x)))
      toast.success('Fornecedor atualizado.')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSalvandoId(null)
    }
  }

  async function remover(f: Fornecedor) {
    setSalvandoId(f.id)
    try {
      await excluirFornecedor(f.id)
      setFornecedores((lista) => lista.filter((x) => x.id !== f.id))
      toast.success('Fornecedor removido.')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSalvandoId(null)
    }
  }

  // Flag de estoque (Etapa 5): TODAS as notas deste fornecedor pedem código
  // de estoque na aprovação do gestor
  async function alternarEstoque(f: Fornecedor) {
    setSalvandoId(f.id)
    try {
      const salvo = await salvarFornecedor({
        cnpj: f.cnpj,
        destinatario_id: f.destinatario_id,
        estoque: f.estoque !== 1,
      })
      setFornecedores((lista) => lista.map((x) => (x.id === f.id ? salvo : x)))
      toast.success(
        f.estoque === 1
          ? `${f.nome ?? 'Fornecedor'}: notas não pedem mais códigos de estoque.`
          : `${f.nome ?? 'Fornecedor'}: TODAS as notas vão pedir códigos de estoque.`,
      )
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSalvandoId(null)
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
      await carregar()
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
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-gray-900">
          Fornecedores
        </h1>
        <p className="mt-1 text-sm text-gray-500">
          Cada CNPJ manda pra um destinatário. O sistema preenche isto sozinho
          ao salvar notas — e você pode ajustar aqui.
        </p>
      </div>

      {/* Adicionar fornecedor */}
      <form onSubmit={adicionar} className="card p-6">
        <h2 className="text-sm font-semibold text-gray-900">Adicionar fornecedor</h2>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-gray-700">CNPJ</label>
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
            <label className="mb-1.5 block text-sm font-medium text-gray-700">
              Nome <span className="font-normal text-gray-400">(opcional)</span>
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
            <label className="mb-1.5 block text-sm font-medium text-gray-700">
              Destinatário
            </label>
            <select
              value={novoDestinatario}
              onChange={(e) => setNovoDestinatario(e.target.value)}
              className="campo"
            >
              <option value="">Sem destinatário definido</option>
              {gestores.map((g) => (
                <option key={g.id} value={g.id}>
                  {rotuloDestinatario(g)}
                </option>
              ))}
            </select>
          </div>
        </div>
        {filialDoNovo && (
          <div className="mt-4 rounded-2xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-800">
            🏢 Possível filial de{' '}
            <strong>{filialDoNovo.nome ?? formatarCnpj(filialDoNovo.cnpj)}</strong> — a
            raiz do CNPJ é a mesma. Ao adicionar, as unidades aparecem agrupadas na
            lista.
          </div>
        )}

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

      {/* Busca — casa o grupo inteiro (nome de qualquer unidade ou CNPJ) */}
      {fornecedores.length > 0 && (
        <input
          type="search"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por nome ou CNPJ…"
          className="campo"
          aria-label="Buscar fornecedor"
        />
      )}

      {erro && (
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {erro}
        </div>
      )}

      {/* Lista */}
      {carregando ? (
        <div className="card p-6">
          <div className="skeleton h-5 w-40" />
          <div className="mt-4 space-y-3">
            <div className="skeleton h-12 w-full" />
            <div className="skeleton h-12 w-full" />
          </div>
        </div>
      ) : fornecedores.length === 0 ? (
        <div className="card p-10 text-center">
          <p className="text-sm text-gray-500">
            Nenhum fornecedor no histórico ainda. Eles aparecem aqui conforme
            você cadastra notas — ou adicione um acima.
          </p>
        </div>
      ) : grupos.length === 0 ? (
        <div className="card p-10 text-center">
          <p className="text-sm text-gray-500">
            Nenhum fornecedor encontrado pra “{busca}”.
          </p>
        </div>
      ) : (
        <div className="card divide-y divide-gray-100 overflow-hidden">
          {grupos.map((grupo) =>
            grupo.unidades.length === 1 ? (
              <div key={grupo.raiz}>{linhaFornecedor(grupo.unidades[0], null)}</div>
            ) : (
              // Grupo com filiais (mesma raiz de CNPJ): cabeçalho + unidades aninhadas
              <div key={grupo.raiz}>
                <div className="flex flex-wrap items-baseline gap-2 bg-blue-50/60 px-4 py-2.5">
                  <span aria-hidden>🏢</span>
                  <p className="text-sm font-semibold text-gray-900">
                    {grupo.nome ?? `Grupo ${grupo.raiz}`}
                  </p>
                  <span className="text-xs text-gray-500">
                    {grupo.unidades.length} unidades · raiz {grupo.raiz}
                  </span>
                </div>
                <div className="divide-y divide-gray-100">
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
      )}
    </div>
  )

  // Linha de um fornecedor — solta ou aninhada num grupo de filiais
  function linhaFornecedor(f: Fornecedor, unidade: string | null) {
    return (
      <div className="p-4">
        <div className="flex flex-wrap items-center gap-4 sm:flex-nowrap">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {unidade && (
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    unidade === 'Matriz'
                      ? 'bg-blue-100 text-blue-700'
                      : 'bg-gray-100 text-gray-600'
                  }`}
                >
                  {unidade}
                </span>
              )}
              <p className="truncate text-sm font-medium text-gray-900">
                {f.nome ?? '(sem nome)'}
              </p>
              <ChipScore
                score={f.score}
                expandido={expandidoId === f.id}
                onToggle={() =>
                  setExpandidoId((atual) => (atual === f.id ? null : f.id))
                }
              />
            </div>
            <p className="font-mono text-xs text-gray-500">{formatarCnpj(f.cnpj)}</p>
          </div>
          <select
            value={f.destinatario_id ?? ''}
            disabled={salvandoId === f.id}
            onChange={(e) => trocarDestinatario(f, e.target.value)}
            className="campo h-10 w-full sm:w-64"
            aria-label={`Destinatário de ${f.nome ?? f.cnpj}`}
          >
            <option value="">Sem destinatário</option>
            {gestores.map((g) => (
              <option key={g.id} value={g.id}>
                {rotuloDestinatario(g)}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => alternarEstoque(f)}
            disabled={salvandoId === f.id}
            className={`shrink-0 rounded-full px-3 py-2 text-xs font-medium transition-colors disabled:opacity-50 ${
              f.estoque === 1 ? 'text-blue-700 hover:bg-blue-50' : 'text-gray-500 hover:bg-gray-100'
            }`}
            title={
              f.estoque === 1
                ? 'Todas as notas deste fornecedor pedem códigos de estoque na aprovação — clique pra desligar'
                : 'Ligar: o gestor digita os códigos de estoque ao aprovar as notas deste fornecedor'
            }
          >
            📦 {f.estoque === 1 ? 'Estoque ✓' : 'Estoque'}
          </button>
          <button
            type="button"
            onClick={() =>
              setPagamentoAbertoId((atual) => (atual === f.id ? null : f.id))
            }
            className={`shrink-0 rounded-full px-3 py-2 text-xs font-medium transition-colors ${
              (f.pix_tipo && f.pix_chave) || f.banco_conta
                ? 'text-green-700 hover:bg-green-50'
                : 'text-gray-500 hover:bg-gray-100'
            }`}
            title={
              (f.pix_tipo && f.pix_chave) || f.banco_conta
                ? 'Dados de pagamento cadastrados — clique pra ver/editar'
                : 'Sem dados de pagamento — clique pra cadastrar'
            }
          >
            💳 {(f.pix_tipo && f.pix_chave) || f.banco_conta ? 'Pagamento ✓' : 'Pagamento'}
          </button>
          <button
            type="button"
            onClick={() => remover(f)}
            disabled={salvandoId === f.id}
            className="shrink-0 rounded-full px-3 py-2 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50"
          >
            Remover
          </button>
        </div>
        {expandidoId === f.id && f.score && <BreakdownScore score={f.score} />}
        {pagamentoAbertoId === f.id && (
          <FormPagamento
            fornecedor={f}
            aoSalvar={(novo) => {
              setFornecedores((lista) => lista.map((x) => (x.id === novo.id ? novo : x)))
              setPagamentoAbertoId(null)
            }}
          />
        )}
      </div>
    )
  }
}
