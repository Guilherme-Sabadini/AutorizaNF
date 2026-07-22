// Tela de Configurações (Etapa 4/5): destinatários que aprovam as notas.
// - Gestores de MANUTENÇÃO (Norte/Sul): editam nome, WhatsApp e UFs (chips).
// - Outros APROVADORES (avulsos): nome + WhatsApp, criados/removidos aqui.
// Os avisos de UF duplicada / sem gestor olham só os de manutenção, ao vivo.
import { Fragment, useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  alternarAtivoGestor,
  atualizarGestor,
  criarCategoria,
  criarDelegacao,
  criarDestinatario,
  definirPinGestor,
  excluirCategoria,
  excluirDelegacao,
  excluirDestinatario,
  listarCategorias,
  listarDelegacoes,
  listarGestores,
  obterLinkPaginaAprovador,
  removerPinGestor,
  reprocessarItens,
  type Categoria,
  type Delegacao,
  type Gestor,
  type TipoAviso,
} from '../lib/api'
import { useConfiguracoes, useSalvarConfiguracoes } from '../hooks/queries'
import { useTitulo } from '../lib/titulo'
import { usePreferencias, type LarguraLayout } from '../stores/preferencias'
import { useSessao } from '../stores/sessao'
import { podeGerenciarUsuarios } from '../lib/permissoes'
import SecaoUsuarios from '../components/SecaoUsuarios'
import SelectBonito from '../components/SelectBonito'
import Colapsavel from '../components/Colapsavel'

/** As 27 UFs do Brasil, em ordem alfabética de sigla */
const TODAS_UFS = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR',
  'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
]

/** Mesma validação do servidor: só dígitos, 10 a 15, começando com 55. */
function whatsappValido(valor: string): boolean {
  return /^55\d{8,13}$/.test(valor)
}

// Rótulos e ajuda dos tipos de aviso (Etapa 4 — liga/desliga na seção Avisos)
const AVISOS_INFO: { tipo: TipoAviso; label: string; ajuda: string }[] = [
  { tipo: 'duplicata', label: 'Possível duplicata', ajuda: 'Nota igual a uma já cadastrada' },
  { tipo: 'filial', label: 'Possível filial', ajuda: 'CNPJ novo com raiz já conhecida' },
  { tipo: 'nome_parecido', label: 'Nomes parecidos', ajuda: 'Fornecedores com nome quase igual' },
  { tipo: 'divergencia', label: 'Divergência de dados', ajuda: 'NFS-e manual com CNPJ desconhecido' },
  { tipo: 'fornecedor_bloqueado', label: 'Fornecedor bloqueado', ajuda: 'Nota cadastrada de um CNPJ marcado como bloqueado' },
  { tipo: 'sla_parada', label: 'Nota parada (SLA)', ajuda: 'Nota há mais de 48h aguardando o gestor' },
  { tipo: 'conta_recorrente', label: 'Conta recorrente vencendo', ajuda: 'Lembrete de vencimento das contas recorrentes com alerta configurado' },
  { tipo: 'lote_concluido', label: 'Lote conferido pelo gestor', ajuda: 'Um gestor concluiu a autorização de um lote enviado por link' },
  { tipo: 'estoque_acao', label: 'Ação do estoque', ajuda: 'O pessoal do estoque autorizou, recusou ou conferiu uma nota com código' },
  { tipo: 'troca_precipitada', label: 'Troca antes da hora', ajuda: 'A mesma peça essencial foi comprada de novo pro mesmo caminhão antes do intervalo esperado' },
]

interface Rascunho {
  nome: string
  whatsapp: string
  ufs: string[]
}

// Estilo canônico de input do design system (index.css)
const inputClasses = 'campo'

function CaixaErro({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-red-100 bg-red-50 p-4 text-sm text-red-700">
      {children}
    </div>
  )
}

function SkeletonCard() {
  return (
    <div className="card p-6">
      <div className="skeleton h-5 w-40" />
      <div className="mt-5 space-y-4">
        <div className="skeleton h-11 w-full" />
        <div className="skeleton h-11 w-full" />
        <div className="skeleton h-24 w-full" />
      </div>
    </div>
  )
}

// Seção que recolhe/expande ao clicar no título — pra poupar rolagem nas
// Configurações. Fininho wrapper do componente-padrão `Colapsavel` (variante
// 'nu', sem card em volta), só com o rótulo em CAIXA ALTA cinza das seções de
// Configurações. Lembra o estado NESTE navegador (localStorage).
function SecaoRecolhivel({
  id,
  titulo,
  children,
}: {
  id: string
  titulo: string
  children: React.ReactNode
}) {
  return (
    <Colapsavel
      id={`cfg-${id}`}
      variante="nu"
      titulo={
        <span className="text-sm font-semibold uppercase tracking-wide text-gray-500">
          {titulo}
        </span>
      }
    >
      {children}
    </Colapsavel>
  )
}

// Ajustes gerais (Etapa 4): numeração/vencimento da guia + liga-desliga dos
// avisos. Usa React Query (config é cacheada e reusada pelo modal da guia).
function AjustesGerais() {
  const { data: config, isLoading } = useConfiguracoes()
  const salvar = useSalvarConfiguracoes()

  const [prefixo, setPrefixo] = useState('GP')
  const [vencDias, setVencDias] = useState('7')
  const [avisos, setAvisos] = useState<Record<TipoAviso, boolean>>({
    duplicata: true,
    filial: true,
    nome_parecido: true,
    divergencia: true,
    fornecedor_bloqueado: true,
    sla_parada: true,
    conta_recorrente: true,
    lote_concluido: true,
    estoque_acao: true,
    troca_precipitada: true,
  })

  useEffect(() => {
    if (config) {
      setPrefixo(config.guia_prefixo)
      setVencDias(String(config.guia_vencimento_dias))
      setAvisos(config.avisos_ativos)
    }
  }, [config])

  function salvarGuias() {
    const p = prefixo.trim().toUpperCase()
    if (!/^[A-Z0-9]{1,8}$/.test(p)) {
      toast.error('Prefixo inválido — use de 1 a 8 letras/números (ex.: GP).')
      return
    }
    const dias = Number(vencDias)
    if (!Number.isInteger(dias) || dias < 0 || dias > 180) {
      toast.error('Vencimento padrão inválido — informe um número de 0 a 180 dias.')
      return
    }
    salvar.mutate(
      { guia_prefixo: p, guia_vencimento_dias: dias },
      { onSuccess: () => toast.success('Ajustes das guias salvos.') },
    )
  }

  function salvarAvisos() {
    salvar.mutate(
      { avisos_ativos: avisos },
      { onSuccess: () => toast.success('Ajustes dos avisos salvos.') },
    )
  }

  if (isLoading) return <SkeletonCard />

  return (
    <>
      {/* Guias de pagamento */}
      <SecaoRecolhivel id="guias" titulo="Guias de pagamento">
      <div className="card p-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-gray-700">
              Prefixo do número
            </label>
            <input
              type="text"
              value={prefixo}
              onChange={(e) => setPrefixo(e.target.value.toUpperCase().slice(0, 8))}
              placeholder="GP"
              className={`${inputClasses} border-gray-200 focus:border-blue-400`}
            />
            <p className="mt-1.5 text-xs text-gray-500">
              Ex.: <strong>{(prefixo || 'GP')}-{new Date().getFullYear()}-0001</strong>
            </p>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-gray-700">
              Vencimento sugerido (dias)
            </label>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={180}
              value={vencDias}
              onChange={(e) => setVencDias(e.target.value)}
              placeholder="7"
              className={`${inputClasses} border-gray-200 focus:border-blue-400`}
            />
            <p className="mt-1.5 text-xs text-gray-500">
              No modal da guia, o vencimento vem preenchido com hoje + esses dias.
            </p>
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <button type="button" onClick={salvarGuias} disabled={salvar.isPending} className="btn-primary px-6">
            {salvar.isPending ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </div>
      </SecaoRecolhivel>

      {/* Avisos (sino) */}
      <SecaoRecolhivel id="avisos" titulo="Avisos (sino)">
      <div className="card p-6">
        <p className="text-sm text-gray-500">
          Escolha quais avisos o sistema mostra no sininho. Desligar um tipo não apaga os
          que já existem.
        </p>
        <div className="mt-4 space-y-2">
          {AVISOS_INFO.map((a) => (
            <label
              key={a.tipo}
              className="flex cursor-pointer items-start gap-3 rounded-2xl bg-gray-50 p-4"
            >
              <input
                type="checkbox"
                checked={avisos[a.tipo]}
                onChange={(e) => setAvisos((v) => ({ ...v, [a.tipo]: e.target.checked }))}
                className="mt-0.5 h-5 w-5 shrink-0 rounded accent-blue-600"
              />
              <span className="text-sm">
                <span className="font-medium text-gray-800">{a.label}</span>
                <span className="mt-0.5 block text-xs text-gray-500">{a.ajuda}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="mt-4 flex justify-end">
          <button type="button" onClick={salvarAvisos} disabled={salvar.isPending} className="btn-primary px-6">
            {salvar.isPending ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </div>
      </SecaoRecolhivel>

      <SecaoCategorias />
    </>
  )
}

// Categorias de nota/conta (Fase 1): lista EDITÁVEL que alimenta os selects da
// Nova nota e a "categoria padrão" do fornecedor. Excluir categoria em uso é
// bloqueado pelo servidor (a mensagem explica onde ela está sendo usada).
function SecaoCategorias() {
  const [categorias, setCategorias] = useState<Categoria[]>([])
  const [carregando, setCarregando] = useState(true)
  const [novoNome, setNovoNome] = useState('')
  const [emAcao, setEmAcao] = useState(false)

  useEffect(() => {
    listarCategorias()
      .then(setCategorias)
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setCarregando(false))
  }, [])

  async function adicionar(evento: React.FormEvent) {
    evento.preventDefault()
    const nome = novoNome.trim()
    if (nome.length < 2) {
      toast.error('Informe o nome da categoria (mínimo 2 caracteres).')
      return
    }
    setEmAcao(true)
    try {
      const criada = await criarCategoria(nome)
      setCategorias((lista) => [...lista, criada].sort((a, b) => a.nome.localeCompare(b.nome)))
      setNovoNome('')
      toast.success(`Categoria "${criada.nome}" criada.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setEmAcao(false)
    }
  }

  async function remover(cat: Categoria) {
    setEmAcao(true)
    try {
      await excluirCategoria(cat.id)
      setCategorias((lista) => lista.filter((c) => c.id !== cat.id))
      toast.success(`Categoria "${cat.nome}" excluída.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setEmAcao(false)
    }
  }

  return (
    <SecaoRecolhivel id="categorias" titulo="Categorias de nota">
      <div className="card p-6">
        <p className="text-sm text-gray-500">
          Usadas pra classificar as notas (na Nova nota e como categoria padrão do
          fornecedor). Excluir só é possível quando nenhuma nota ou fornecedor usa a
          categoria.
        </p>

        {carregando ? (
          <div className="mt-4 space-y-2">
            <div className="skeleton h-9 w-full" />
            <div className="skeleton h-9 w-2/3" />
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap gap-2">
            {categorias.map((cat) => (
              <span
                key={cat.id}
                className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 py-1 pl-3 pr-1.5 text-sm text-gray-700"
              >
                {cat.nome}
                <button
                  type="button"
                  onClick={() => remover(cat)}
                  disabled={emAcao}
                  title={`Excluir a categoria "${cat.nome}"`}
                  className="flex h-6 w-6 items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-red-100 hover:text-red-600 disabled:opacity-50"
                >
                  ✕
                </button>
              </span>
            ))}
            {categorias.length === 0 && (
              <p className="text-sm text-gray-500">Nenhuma categoria cadastrada.</p>
            )}
          </div>
        )}

        <form onSubmit={adicionar} className="mt-4 flex gap-2">
          <input
            type="text"
            value={novoNome}
            onChange={(e) => setNovoNome(e.target.value)}
            placeholder="Nova categoria (ex.: pedágio)"
            maxLength={40}
            className={`${inputClasses} flex-1`}
          />
          <button type="submit" disabled={emAcao} className="btn-primary shrink-0 px-5">
            Adicionar
          </button>
        </form>
      </div>
    </SecaoRecolhivel>
  )
}

// Delegação temporária (Fase 2): "o gestor X está ausente de A a B; o suplente
// Y cobre". No envio ao gestor, uma delegação vigente reatribui a nota ao
// suplente (o link vai pra ele). Só destinatários ATIVOS entram nos selects.
function fmtData(iso: string): string {
  return iso.split('-').reverse().join('/')
}

function SecaoDelegacoes({ gestores }: { gestores: Gestor[] }) {
  const [delegacoes, setDelegacoes] = useState<Delegacao[]>([])
  const [carregando, setCarregando] = useState(true)
  const [gestorId, setGestorId] = useState('')
  const [suplenteId, setSuplenteId] = useState('')
  const [inicio, setInicio] = useState('')
  const [fim, setFim] = useState('')
  const [emAcao, setEmAcao] = useState(false)

  const ativos = gestores.filter((g) => g.ativo)

  function recarregar() {
    return listarDelegacoes()
      .then(setDelegacoes)
      .catch((e: Error) => toast.error(e.message))
  }

  useEffect(() => {
    recarregar().finally(() => setCarregando(false))
  }, [])

  async function adicionar(evento: React.FormEvent) {
    evento.preventDefault()
    if (!gestorId || !suplenteId) return toast.error('Escolha o gestor ausente e o suplente.')
    if (gestorId === suplenteId) return toast.error('O suplente precisa ser diferente do gestor.')
    if (!inicio || !fim) return toast.error('Informe o período (início e fim).')
    if (fim < inicio) return toast.error('O fim não pode ser antes do início.')
    setEmAcao(true)
    try {
      await criarDelegacao({ gestor_id: gestorId, suplente_id: suplenteId, inicio, fim })
      await recarregar()
      setGestorId('')
      setSuplenteId('')
      setInicio('')
      setFim('')
      toast.success('Delegação criada.')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setEmAcao(false)
    }
  }

  async function remover(d: Delegacao) {
    setEmAcao(true)
    try {
      await excluirDelegacao(d.id)
      setDelegacoes((lista) => lista.filter((x) => x.id !== d.id))
      toast.success('Delegação cancelada.')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setEmAcao(false)
    }
  }

  return (
    <SecaoRecolhivel id="delegacoes" titulo="Delegação temporária">
      <div className="card p-6">
        <p className="text-sm text-gray-500">
          Quando um gestor estiver de férias/licença, as notas que iriam pra ele
          são enviadas ao suplente durante o período — o link, o PIN e a fila
          passam a ser do suplente. Fica tudo registrado.
        </p>

        {carregando ? (
          <div className="mt-4 space-y-2">
            <div className="skeleton h-12 w-full" />
            <div className="skeleton h-12 w-2/3" />
          </div>
        ) : delegacoes.length === 0 ? (
          <p className="mt-4 text-sm text-gray-500">Nenhuma delegação cadastrada.</p>
        ) : (
          <ul className="mt-4 space-y-2">
            {delegacoes.map((d) => (
              <li
                key={d.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-gray-50 px-4 py-3"
              >
                <div className="text-sm text-gray-700">
                  <span className="font-medium text-gray-900">{d.gestor_nome ?? '—'}</span>
                  {' → '}
                  <span className="font-medium text-gray-900">{d.suplente_nome ?? '—'}</span>
                  <span className="ml-2 text-gray-500">
                    {fmtData(d.inicio)} a {fmtData(d.fim)}
                  </span>
                  {d.vigente && (
                    <span className="ml-2 inline-flex items-center rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-700">
                      vigente
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => remover(d)}
                  disabled={emAcao}
                  className="flex h-8 items-center rounded-full px-3 text-sm font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50"
                >
                  Cancelar
                </button>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={adicionar} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-gray-700">Gestor ausente</label>
            <SelectBonito
              rotulo="Gestor ausente"
              valor={gestorId}
              aoMudar={setGestorId}
              classeGatilho="w-full"
              opcoes={[
                { valor: '', label: 'Escolha…' },
                ...ativos.map((g) => ({ valor: g.id, label: g.nome })),
              ]}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-gray-700">Suplente (cobre)</label>
            <SelectBonito
              rotulo="Suplente (cobre)"
              valor={suplenteId}
              aoMudar={setSuplenteId}
              classeGatilho="w-full"
              opcoes={[
                { valor: '', label: 'Escolha…' },
                ...ativos
                  .filter((g) => g.id !== gestorId)
                  .map((g) => ({ valor: g.id, label: g.nome })),
              ]}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-gray-700">Início</label>
            <input
              type="date"
              value={inicio}
              onChange={(e) => setInicio(e.target.value)}
              className={`${inputClasses} border-gray-200 focus:border-blue-400`}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-gray-700">Fim</label>
            <input
              type="date"
              value={fim}
              onChange={(e) => setFim(e.target.value)}
              className={`${inputClasses} border-gray-200 focus:border-blue-400`}
            />
          </div>
          <div className="sm:col-span-2 flex justify-end">
            <button type="submit" disabled={emAcao} className="btn-primary px-6">
              {emAcao ? 'Salvando…' : 'Criar delegação'}
            </button>
          </div>
        </form>
      </div>
    </SecaoRecolhivel>
  )
}

// Preferências de aparência e navegação (Fase 2 + largura) — client-side, por navegador.
const OPCOES_LARGURA: { valor: LarguraLayout; label: string; hint: string }[] = [
  { valor: 'padrao', label: 'Padrão', hint: 'A largura de sempre' },
  { valor: 'larga', label: 'Larga', hint: 'Aproveita mais o espaço' },
  { valor: 'cheia', label: 'Tela cheia', hint: 'Usa toda a largura da tela' },
]

function PreferenciasNavegacao() {
  const lembrarHistorico = usePreferencias((s) => s.lembrarHistorico)
  const setLembrarHistorico = usePreferencias((s) => s.setLembrarHistorico)
  const larguraLayout = usePreferencias((s) => s.larguraLayout)
  const setLarguraLayout = usePreferencias((s) => s.setLarguraLayout)

  return (
    <SecaoRecolhivel id="aparencia" titulo="Aparência e navegação (neste navegador)">
    <div className="card p-6">
      {/* Largura do conteúdo */}
      <div className="mt-4">
        <p className="text-sm font-medium text-gray-900">Largura do conteúdo</p>
        <p className="mt-0.5 text-sm text-gray-500">
          Quanto o app aproveita a tela. Em monitores largos, “Larga” ou “Tela cheia”
          fazem caber mais — inclusive os nomes completos dos fornecedores.
        </p>
        <div className="mt-3 inline-flex flex-wrap gap-1 rounded-full border border-gray-200 bg-gray-50 p-1">
          {OPCOES_LARGURA.map((o) => (
            <button
              key={o.valor}
              type="button"
              onClick={() => setLarguraLayout(o.valor)}
              title={o.hint}
              aria-pressed={larguraLayout === o.valor}
              className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                larguraLayout === o.valor
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>

      {/* Lembrar histórico de tela */}
      <label className="mt-5 flex cursor-pointer items-start gap-3 border-t border-gray-100 pt-5">
        <input
          type="checkbox"
          checked={lembrarHistorico}
          onChange={(e) => setLembrarHistorico(e.target.checked)}
          className="mt-0.5 h-5 w-5 shrink-0 accent-blue-600"
        />
        <span className="text-sm text-gray-700">
          <span className="font-medium text-gray-900">Voltar para a última tela aberta</span>
          <br />
          Ao clicar em “Notas” ou “Fornecedores” no menu, volta pra onde você estava (a
          nota ou o fornecedor que estava aberto) em vez de sempre pra a lista.
        </span>
      </label>
    </div>
    </SecaoRecolhivel>
  )
}

/**
 * Controle de custo ("O Olho"): botão pra reconstruir o histórico de preço item
 * a item a partir dos XMLs antigos (snapshots). Roda em blocos até zerar — é
 * seguro (só preenche a tabela de itens, não altera nenhuma nota).
 */
function SecaoCusto() {
  const [rodando, setRodando] = useState(false)
  const [resultado, setResultado] = useState<string | null>(null)

  async function reprocessar() {
    setRodando(true)
    setResultado(null)
    try {
      let processadasTotal = 0
      let itensTotal = 0
      // roda em blocos até `restantes` chegar a 0 (teto de segurança de voltas)
      for (let volta = 0; volta < 50; volta++) {
        const r = await reprocessarItens(100)
        processadasTotal += r.processadas
        itensTotal += r.itens_gravados
        if (r.restantes === 0 || r.processadas === 0) break
      }
      setResultado(
        processadasTotal === 0
          ? 'Já estava tudo reconstruído — nada novo a fazer. ✓'
          : `Pronto! ${processadasTotal} nota(s) reprocessada(s), ${itensTotal} item(ns) de custo reconstruído(s).`,
      )
      toast.success('Histórico de custo reconstruído.')
    } catch {
      toast.error('Não consegui reprocessar agora. Tente de novo.')
    } finally {
      setRodando(false)
    }
  }

  return (
    <SecaoRecolhivel id="custo" titulo="Controle de custo (O Olho)">
      <div className="card p-6">
        <p className="text-sm text-gray-600">
          O Olho aprende o preço justo de cada item pelo seu histórico. Se você já
          tinha notas no sistema antes dessa novidade, reconstrua o histórico a
          partir dos arquivos originais (XML) pra ele já nascer enxergando o
          passado. É seguro — não altera nenhuma nota, só monta o histórico de
          preços.
        </p>
        <button
          type="button"
          onClick={reprocessar}
          disabled={rodando}
          className="btn-primary mt-4"
        >
          {rodando ? 'Reprocessando…' : '🔄 Reconstruir histórico de custo'}
        </button>
        {resultado && <p className="mt-3 text-sm text-green-700">{resultado}</p>}
      </div>
    </SecaoRecolhivel>
  )
}

export default function Configuracoes() {
  useTitulo('Configurações · AutorizaNF')
  const usuarioSessao = useSessao((s) => s.usuario)
  const ehPrincipal = podeGerenciarUsuarios(usuarioSessao?.papel)

  const [gestores, setGestores] = useState<Gestor[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erroCarga, setErroCarga] = useState<string | null>(null)

  // rascunho editável de cada gestor (id -> campos)
  const [rascunhos, setRascunhos] = useState<Record<string, Rascunho>>({})
  const [salvandoId, setSalvandoId] = useState<string | null>(null)
  const [erros, setErros] = useState<Record<string, string | null>>({})

  // form de novo aprovador avulso
  const [novoNome, setNovoNome] = useState('')
  const [novoWhatsapp, setNovoWhatsapp] = useState('')
  const [adicionando, setAdicionando] = useState(false)

  // PIN por gestor (input) e ação em curso
  const [pins, setPins] = useState<Record<string, string>>({})
  const [pinEmAcao, setPinEmAcao] = useState<string | null>(null)

  async function salvarPin(gestor: Gestor) {
    const pin = (pins[gestor.id] ?? '').trim()
    if (!/^\d{4,6}$/.test(pin)) {
      toast.error('O PIN deve ter de 4 a 6 dígitos numéricos.')
      return
    }
    setPinEmAcao(gestor.id)
    try {
      await definirPinGestor(gestor.id, pin)
      setGestores((lista) => lista.map((g) => (g.id === gestor.id ? { ...g, tem_pin: true } : g)))
      setPins((p) => ({ ...p, [gestor.id]: '' }))
      toast.success(`PIN de ${gestor.nome} definido.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPinEmAcao(null)
    }
  }

  async function removerPin(gestor: Gestor) {
    setPinEmAcao(gestor.id)
    try {
      await removerPinGestor(gestor.id)
      setGestores((lista) => lista.map((g) => (g.id === gestor.id ? { ...g, tem_pin: false } : g)))
      toast.success(`PIN de ${gestor.nome} removido.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPinEmAcao(null)
    }
  }

  // Copia o link permanente da página do aprovador (/p/…) pro clipboard
  const [copiandoLinkId, setCopiandoLinkId] = useState<string | null>(null)

  async function copiarLinkPagina(gestor: Gestor) {
    setCopiandoLinkId(gestor.id)
    try {
      const link = await obterLinkPaginaAprovador(gestor.id)
      try {
        await navigator.clipboard.writeText(link)
      } catch {
        // navegador sem clipboard API (ou permissão negada): fallback clássico
        const area = document.createElement('textarea')
        area.value = link
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        document.execCommand('copy')
        area.remove()
      }
      toast.success(`Link da página de ${gestor.nome} copiado.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setCopiandoLinkId(null)
    }
  }

  function secaoPin(gestor: Gestor) {
    const emAcao = pinEmAcao === gestor.id
    return (
      <div className="mt-5 rounded-2xl bg-gray-50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-gray-700">
            PIN de aprovação{' '}
            {gestor.tem_pin ? (
              <span className="text-xs font-normal text-green-600">· definido ✓</span>
            ) : (
              <span className="text-xs font-normal text-amber-600">· ainda sem PIN</span>
            )}
          </p>
          {gestor.tem_pin && (
            <button
              type="button"
              onClick={() => removerPin(gestor)}
              disabled={emAcao}
              className="text-xs font-medium text-red-600 transition-colors hover:underline disabled:opacity-50"
            >
              Remover PIN
            </button>
          )}
        </div>
        <p className="mt-1 text-xs text-gray-500">
          Sem PIN, o link abre direto. Com PIN, o gestor digita ele pra ver e autorizar
          as notas. Passe o PIN ao gestor por um canal seguro.
        </p>
        <div className="mt-3 flex gap-2">
          <input
            type="text"
            inputMode="numeric"
            value={pins[gestor.id] ?? ''}
            onChange={(e) =>
              setPins((p) => ({ ...p, [gestor.id]: e.target.value.replace(/\D/g, '').slice(0, 6) }))
            }
            placeholder={gestor.tem_pin ? 'Novo PIN (4 a 6 dígitos)' : 'PIN (4 a 6 dígitos)'}
            className={`${inputClasses} border-gray-200 focus:border-blue-400`}
          />
          <button
            type="button"
            onClick={() => salvarPin(gestor)}
            disabled={emAcao}
            className="btn-secondary shrink-0 px-5"
          >
            {emAcao ? '…' : gestor.tem_pin ? 'Trocar' : 'Definir'}
          </button>
        </div>
      </div>
    )
  }

  function aplicarLista(lista: Gestor[]) {
    setGestores(lista)
    const iniciais: Record<string, Rascunho> = {}
    for (const gestor of lista) {
      iniciais[gestor.id] = {
        nome: gestor.nome,
        whatsapp: gestor.whatsapp,
        ufs: [...gestor.ufs],
      }
    }
    setRascunhos(iniciais)
  }

  useEffect(() => {
    let ativo = true
    listarGestores()
      .then((lista) => {
        if (ativo) aplicarLista(lista)
      })
      .catch((e: Error) => {
        if (ativo) setErroCarga(e.message)
      })
      .finally(() => {
        if (ativo) setCarregando(false)
      })
    return () => {
      ativo = false
    }
  }, [])

  function alterarRascunho(id: string, mudanca: Partial<Rascunho>) {
    setRascunhos((atual) => {
      const rascunho = atual[id]
      if (!rascunho) return atual
      return { ...atual, [id]: { ...rascunho, ...mudanca } }
    })
  }

  function alternarUf(id: string, uf: string) {
    setRascunhos((atual) => {
      const rascunho = atual[id]
      if (!rascunho) return atual
      const ufs = rascunho.ufs.includes(uf)
        ? rascunho.ufs.filter((u) => u !== uf)
        : [...rascunho.ufs, uf]
      return { ...atual, [id]: { ...rascunho, ufs } }
    })
  }

  async function salvar(gestor: Gestor) {
    const rascunho = rascunhos[gestor.id]
    if (!rascunho) return

    const nome = rascunho.nome.trim()
    const whatsapp = rascunho.whatsapp.trim()

    if (!nome) {
      setErros((e) => ({ ...e, [gestor.id]: 'Informe o nome.' }))
      return
    }
    if (!whatsappValido(whatsapp)) {
      setErros((e) => ({
        ...e,
        [gestor.id]:
          'WhatsApp inválido: use só dígitos, começando com 55, com 10 a 15 dígitos (ex.: 5549999990000).',
      }))
      return
    }

    setSalvandoId(gestor.id)
    setErros((e) => ({ ...e, [gestor.id]: null }))
    try {
      const atualizado = await atualizarGestor(gestor.id, {
        nome,
        whatsapp,
        ufs: rascunho.ufs,
      })
      setGestores((lista) => lista.map((g) => (g.id === atualizado.id ? atualizado : g)))
      setRascunhos((atual) => ({
        ...atual,
        [gestor.id]: {
          nome: atualizado.nome,
          whatsapp: atualizado.whatsapp,
          ufs: [...atualizado.ufs],
        },
      }))
      toast.success(`${atualizado.nome}: alterações salvas.`)
    } catch (e) {
      const msg = (e as Error).message
      setErros((errs) => ({ ...errs, [gestor.id]: msg }))
      toast.error(msg)
    } finally {
      setSalvandoId(null)
    }
  }

  async function adicionarAvulso(evento: React.FormEvent) {
    evento.preventDefault()
    const nome = novoNome.trim()
    const whatsapp = novoWhatsapp.trim()
    if (!nome) {
      toast.error('Informe o nome do aprovador.')
      return
    }
    if (!whatsappValido(whatsapp)) {
      toast.error('WhatsApp inválido — use 55 + DDD + número, só dígitos.')
      return
    }
    setAdicionando(true)
    try {
      const criado = await criarDestinatario({ nome, whatsapp })
      setGestores((lista) => [...lista, criado])
      setRascunhos((atual) => ({
        ...atual,
        [criado.id]: { nome: criado.nome, whatsapp: criado.whatsapp, ufs: [] },
      }))
      setNovoNome('')
      setNovoWhatsapp('')
      toast.success(`${criado.nome} adicionado.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setAdicionando(false)
    }
  }

  async function removerAvulso(gestor: Gestor) {
    setSalvandoId(gestor.id)
    try {
      await excluirDestinatario(gestor.id)
      setGestores((lista) => lista.filter((g) => g.id !== gestor.id))
      toast.success(`${gestor.nome} removido.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSalvandoId(null)
    }
  }

  async function alternarAtivo(gestor: Gestor) {
    setSalvandoId(gestor.id)
    try {
      await alternarAtivoGestor(gestor.id, !gestor.ativo)
      setGestores((lista) =>
        lista.map((g) => (g.id === gestor.id ? { ...g, ativo: !gestor.ativo } : g)),
      )
      toast.success(gestor.ativo ? `${gestor.nome} desativado.` : `${gestor.nome} ativado.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSalvandoId(null)
    }
  }

  const manutencao = gestores.filter((g) => g.tipo === 'manutencao')
  const avulsos = gestores.filter((g) => g.tipo === 'avulso')

  // ---- Avisos ao vivo (só os de manutenção têm UF) ----
  const rascunhosManutencao = manutencao
    .map((g) => rascunhos[g.id])
    .filter((r): r is Rascunho => Boolean(r))

  const ufsDuplicadas = TODAS_UFS.filter(
    (uf) => rascunhosManutencao.filter((r) => r.ufs.includes(uf)).length >= 2,
  )
  const ufsSemGestor =
    rascunhosManutencao.length === 0
      ? []
      : TODAS_UFS.filter((uf) => rascunhosManutencao.every((r) => !r.ufs.includes(uf)))

  const avisosUfs = (ufsDuplicadas.length > 0 || ufsSemGestor.length > 0) && (
    <div className="space-y-3">
      {ufsDuplicadas.length > 0 && (
        <div className="rounded-2xl border border-amber-100 bg-amber-50 p-4 text-sm text-amber-800">
          {ufsDuplicadas.length === 1 ? (
            <>
              A UF <strong>{ufsDuplicadas[0]}</strong> está atribuída aos dois
              gestores — a sugestão automática vai escolher um deles.
            </>
          ) : (
            <>
              As UFs <strong>{ufsDuplicadas.join(', ')}</strong> estão atribuídas
              aos dois gestores — a sugestão automática vai escolher um deles.
            </>
          )}
        </div>
      )}
      {ufsSemGestor.length > 0 && (
        <div className="rounded-2xl border border-gray-200 bg-gray-50 p-4 text-sm text-gray-600">
          UFs sem gestor (seleção manual no upload):{' '}
          <strong>{ufsSemGestor.join(', ')}</strong>
        </div>
      )}
    </div>
  )

  function cardManutencao(gestor: Gestor) {
    const rascunho = rascunhos[gestor.id]
    if (!rascunho) return null
    const whatsappInvalido =
      rascunho.whatsapp.trim() !== '' && !whatsappValido(rascunho.whatsapp.trim())
    const salvando = salvandoId === gestor.id

    return (
      <div className={`card p-6 ${!gestor.ativo ? 'opacity-60' : ''}`}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight text-gray-900">{gestor.nome}</h2>
          <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium capitalize text-blue-700">
            Região {gestor.regiao}
          </span>
          {!gestor.ativo && (
            <span className="rounded-full bg-gray-200 px-2.5 py-0.5 text-xs font-medium text-gray-600">
              inativo
            </span>
          )}
          <button
            type="button"
            onClick={() => alternarAtivo(gestor)}
            disabled={salvandoId !== null}
            className="ml-auto text-xs font-medium text-gray-500 transition-colors hover:underline disabled:opacity-50"
          >
            {gestor.ativo ? 'Desativar' : 'Ativar'}
          </button>
        </div>
        {!gestor.ativo && (
          <p className="mt-2 text-xs text-gray-500">
            Inativo: não recebe sugestão automática nem aparece como destino. As notas e o
            histórico continuam.
          </p>
        )}

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`nome-${gestor.id}`} className="mb-1.5 block text-sm font-medium text-gray-700">
              Nome
            </label>
            <input
              id={`nome-${gestor.id}`}
              type="text"
              value={rascunho.nome}
              onChange={(e) => alterarRascunho(gestor.id, { nome: e.target.value })}
              placeholder="Nome do gestor"
              className={`${inputClasses} border-gray-200 focus:border-blue-400`}
            />
          </div>
          <div>
            <label htmlFor={`whatsapp-${gestor.id}`} className="mb-1.5 block text-sm font-medium text-gray-700">
              WhatsApp
            </label>
            <input
              id={`whatsapp-${gestor.id}`}
              type="text"
              inputMode="numeric"
              value={rascunho.whatsapp}
              onChange={(e) => alterarRascunho(gestor.id, { whatsapp: e.target.value })}
              placeholder="5549999990000"
              className={`${inputClasses} ${
                whatsappInvalido
                  ? 'border-red-300 focus:border-red-400 focus:ring-red-100'
                  : 'border-gray-200 focus:border-blue-400'
              }`}
            />
            <p className="mt-1.5 text-xs text-gray-500">
              55 + DDD + número, só dígitos (ex.: 5549999990000)
            </p>
          </div>
        </div>

        <div className="mt-5">
          <p className="mb-1.5 text-sm font-medium text-gray-700">
            UFs sob responsabilidade{' '}
            <span className="font-normal text-gray-500">({rascunho.ufs.length} de 27)</span>
          </p>
          <div className="grid grid-cols-6 gap-2 sm:grid-cols-9">
            {TODAS_UFS.map((uf) => {
              const selecionada = rascunho.ufs.includes(uf)
              return (
                <button
                  key={uf}
                  type="button"
                  onClick={() => alternarUf(gestor.id, uf)}
                  aria-pressed={selecionada}
                  aria-label={`UF ${uf}${selecionada ? ' selecionada' : ''}`}
                  className={`rounded-full border py-2 text-xs font-medium transition-colors ${
                    selecionada
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-gray-200 bg-white text-gray-600 hover:border-blue-300 hover:text-blue-700'
                  }`}
                >
                  {uf}
                </button>
              )
            })}
          </div>
        </div>

        {secaoPin(gestor)}

        {erros[gestor.id] && <div className="mt-5"><CaixaErro>{erros[gestor.id]}</CaixaErro></div>}

        <div className="mt-5 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => salvar(gestor)}
            disabled={salvandoId !== null}
            className="btn-primary px-6"
          >
            {salvando ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </div>
    )
  }

  function cardAvulso(gestor: Gestor) {
    const rascunho = rascunhos[gestor.id]
    if (!rascunho) return null
    const whatsappInvalido =
      rascunho.whatsapp.trim() !== '' && !whatsappValido(rascunho.whatsapp.trim())
    const salvando = salvandoId === gestor.id

    return (
      <div key={gestor.id} className={`card p-6 ${!gestor.ativo ? 'opacity-60' : ''}`}>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <h3 className="text-base font-semibold tracking-tight text-gray-900">{gestor.nome}</h3>
          <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-600">
            aprovador
          </span>
          {!gestor.ativo && (
            <span className="rounded-full bg-gray-200 px-2.5 py-0.5 text-xs font-medium text-gray-600">
              inativo
            </span>
          )}
          <button
            type="button"
            onClick={() => alternarAtivo(gestor)}
            disabled={salvandoId !== null}
            className="ml-auto text-xs font-medium text-gray-500 transition-colors hover:underline disabled:opacity-50"
          >
            {gestor.ativo ? 'Desativar' : 'Ativar'}
          </button>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-gray-700">Nome</label>
            <input
              type="text"
              value={rascunho.nome}
              onChange={(e) => alterarRascunho(gestor.id, { nome: e.target.value })}
              placeholder="Nome do aprovador"
              className={`${inputClasses} border-gray-200 focus:border-blue-400`}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-gray-700">WhatsApp</label>
            <input
              type="text"
              inputMode="numeric"
              value={rascunho.whatsapp}
              onChange={(e) => alterarRascunho(gestor.id, { whatsapp: e.target.value })}
              placeholder="5549999990000"
              className={`${inputClasses} ${
                whatsappInvalido
                  ? 'border-red-300 focus:border-red-400 focus:ring-red-100'
                  : 'border-gray-200 focus:border-blue-400'
              }`}
            />
          </div>
        </div>

        {secaoPin(gestor)}

        {gestor.ativo && (
          <div className="mt-3 rounded-2xl bg-gray-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-gray-700">Página do aprovador</p>
              <button
                type="button"
                onClick={() => copiarLinkPagina(gestor)}
                disabled={copiandoLinkId !== null}
                className="btn-secondary shrink-0 px-4 py-1.5 text-sm"
              >
                {copiandoLinkId === gestor.id ? 'Copiando…' : '🔗 Copiar link da página'}
              </button>
            </div>
            <p className="mt-1 text-xs text-gray-500">
              Link fixo onde {gestor.nome} vê e autoriza as notas dele (o mesmo da opção
              "🔔 Só avisar"). Pode salvar nos favoritos do celular — não expira.
            </p>
          </div>
        )}

        {erros[gestor.id] && <div className="mt-4"><CaixaErro>{erros[gestor.id]}</CaixaErro></div>}

        <div className="mt-4 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => removerAvulso(gestor)}
            disabled={salvandoId !== null}
            className="rounded-full px-4 py-2 text-sm font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50"
          >
            Remover
          </button>
          <button
            type="button"
            onClick={() => salvar(gestor)}
            disabled={salvandoId !== null}
            className="btn-primary px-6"
          >
            {salvando ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-gray-900">Configurações</h1>
        <p className="mt-1 text-sm text-gray-500">
          Destinatários que aprovam as notas: gestores de manutenção (por UF) e
          outros aprovadores.
        </p>
      </div>

      {ehPrincipal && <SecaoUsuarios />}

      {ehPrincipal && <SecaoCusto />}

      {erroCarga && (
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {erroCarga}
        </div>
      )}

      {carregando ? (
        <>
          <SkeletonCard />
          <SkeletonCard />
        </>
      ) : (
        <>
          {/* Gestores de manutenção (por UF) */}
          <SecaoRecolhivel id="gestores-manutencao" titulo="Gestores de manutenção">
            {manutencao.map((gestor, i) => (
              <Fragment key={gestor.id}>
                {i === 1 && avisosUfs}
                {cardManutencao(gestor)}
              </Fragment>
            ))}
            {manutencao.length === 1 && avisosUfs}
          </SecaoRecolhivel>

          {/* Outros aprovadores (avulsos) */}
          <SecaoRecolhivel id="outros-aprovadores" titulo="Outros aprovadores">
          <p className="text-sm text-gray-500">
            Pessoas que aprovam notas fora do fluxo por UF (você liga um
            fornecedor a elas na tela Fornecedores).
          </p>
          {avulsos.length === 0 ? (
            <div className="card p-6 text-center text-sm text-gray-500">
              Nenhum aprovador avulso ainda. Adicione um abaixo.
            </div>
          ) : (
            avulsos.map((gestor) => cardAvulso(gestor))
          )}

          {/* Adicionar aprovador */}
          <form onSubmit={adicionarAvulso} className="card p-6">
            <h3 className="text-sm font-semibold text-gray-900">Adicionar aprovador</h3>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-gray-700">Nome</label>
                <input
                  type="text"
                  value={novoNome}
                  onChange={(e) => setNovoNome(e.target.value)}
                  placeholder="Ex.: João da Silva"
                  className={`${inputClasses} border-gray-200 focus:border-blue-400`}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-gray-700">WhatsApp</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={novoWhatsapp}
                  onChange={(e) => setNovoWhatsapp(e.target.value)}
                  placeholder="5549999990000"
                  className={`${inputClasses} border-gray-200 focus:border-blue-400`}
                />
              </div>
            </div>
            <div className="mt-4 flex justify-end">
              <button type="submit" disabled={adicionando} className="btn-primary px-6">
                {adicionando ? 'Adicionando…' : 'Adicionar'}
              </button>
            </div>
          </form>
          </SecaoRecolhivel>

          {/* Delegação temporária (Fase 2) */}
          <SecaoDelegacoes gestores={gestores} />

          {/* Ajustes gerais: guias + avisos (Etapa 4) */}
          <AjustesGerais />

          {/* Preferências de navegação (Fase 2) */}
          <PreferenciasNavegacao />
        </>
      )}
    </div>
  )
}
