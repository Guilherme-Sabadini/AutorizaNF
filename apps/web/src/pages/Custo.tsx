// Área "Custo" — o módulo de relatórios do "O Olho" (Etapa 8 do batch).
// Seis lentes, uma consulta cada, todas em cima do que o sistema lê item a item
// no momento em que a nota chega (é isso que um BI de retrovisor não faz):
//   📊 Visão geral   — a curva do gasto mês a mês + onde o dinheiro está indo
//   💰 Onde economizar — o mesmo item mais barato em outro fornecedor
//   📈 O que mudou    — produto que subiu de preço (pico × degrau)
//   🏷️ Fornecedores   — ranking de quem cobra caro + comparador de dois a dois
//   🚚 Por veículo    — gasto por placa
//   🔧 Por modelo     — gasto por modelo de caminhão/carreta + peças que servem
//                       entre anos (tabela editável de categorias)
//   ⏱️ Trocas         — peça essencial comprada de novo pro mesmo caminhão
//                       antes do intervalo esperado (Etapa 9)
// Regra da casa: a tela só ENXERGA e aponta — quem decide é você.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { usePreferencias } from '../stores/preferencias'
import { useTelas } from '../stores/telas'
import Paginador, { OPCOES_POR_PAGINA_CUSTO } from '../components/Paginador'
import SelectBonito from '../components/SelectBonito'
import type {
  EstadoCategoria,
  EstadoComparacao,
  EstadoMovimento,
  SituacaoFornecedorCusto,
  LinhaMovimento,
  LinhaProduto,
  CustoModelo,
  CustoVeiculo,
  FiltrosCusto,
  GastoPorCategoria as GastoCategoriaResp,
  AlertasCusto as AlertasCustoResp,
  MelhorPorCategoria,
  PecaPorFornecedor,
  PeriodoVeiculo,
  RankingFornecedor,
  TrocaPrecipitada,
} from '../lib/api'
import {
  useComparacaoCusto,
  useMovimentoCusto,
  usePainelCusto,
  useCustoVeiculos,
  useSerieCusto,
  useGastoCategoria,
  useAlertasCusto,
  useFornecedorItensCusto,
  useRankingCusto,
  useCustoModelos,
  useCompararFornecedoresCusto,
  useTrocasPrecipitadas,
  useCategoriasPeca,
  useMelhorPorCategoria,
  useModeloPecas,
} from '../hooks/queries'
import { GraficoLinhaMeses, GraficoBarrasHorizontais } from '../components/GraficosCusto'
import ModalProdutoCusto from '../components/ModalProdutoCusto'
import CategoriasPeca from '../components/CategoriasPeca'
import SecaoRecolhivel from '../components/SecaoRecolhivel'
import ItensCanonicos from './ItensCanonicos'
import Veiculos from './Veiculos'
import {
  ArrowDown,
  ArrowUp,
  ArrowsClockwise,
  Bell,
  CaretDown,
  CaretRight,
  ChartBar,
  Equals,
  Eye,
  Gear,
  MagnifyingGlass,
  Medal,
  PiggyBank,
  Storefront,
  Tag,
  Timer,
  TrendDown,
  TrendUp,
  Truck,
  Warning,
  Wrench,
  X,
} from '@phosphor-icons/react'
import { useTitulo } from '../lib/titulo'

/** R$ a partir de centavos. */
function reais(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

/** R$ por unidade (arredonda o centavo — preço unitário pode ser fracionário). */
function reaisUn(centavos: number, unidade: string | null): string {
  const v = reais(Math.round(centavos))
  return unidade ? `${v}/${unidade}` : v
}

function Tile({ rotulo, valor, cor }: { rotulo: string; valor: string; cor?: string }) {
  return (
    <div className="card p-5">
      <p className="text-xs uppercase tracking-wide text-[var(--texto-2)]">{rotulo}</p>
      <p className={`mt-1 text-2xl font-semibold tracking-tight ${cor ?? 'text-[var(--texto)]'}`}>{valor}</p>
    </div>
  )
}

const PERIODOS_VEIC: { valor: PeriodoVeiculo; label: string }[] = [
  { valor: 90, label: '90 dias' },
  { valor: 365, label: '1 ano' },
  { valor: 'tudo', label: 'Tudo' },
]

function CardVeiculo({ v, alto }: { v: CustoVeiculo; alto: boolean }) {
  const [aberto, setAberto] = useState(false)
  const subindo = v.variacao_pct != null && v.variacao_pct >= 20
  return (
    <div className={`card border p-5 ${alto ? 'border-red-200' : 'border-[var(--separador)]/70'}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono font-semibold tracking-wide text-[var(--texto)]">
            {v.placa}
            {!v.cadastrado && (
              <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 font-sans text-xs font-medium text-amber-700">
                não cadastrado
              </span>
            )}
          </p>
          <p className="mt-0.5 truncate text-xs text-[var(--texto-2)]">
            {[v.marca_modelo, v.tipo, v.ano_modelo].filter(Boolean).join(' · ') ||
              (v.cadastrado ? '' : 'placa fora da frota')}
            {v.marca_modelo || v.tipo || v.ano_modelo ? ' · ' : ''}
            {v.notas} nota{v.notas === 1 ? '' : 's'}
          </p>
        </div>
        <div className="text-right">
          <p className="text-lg font-semibold text-[var(--texto)]">{reais(v.total)}</p>
          {v.variacao_pct != null && (
            <p className={`text-xs font-semibold ${v.variacao_pct > 0 ? 'text-red-600' : 'text-green-600'}`}>
              {v.variacao_pct > 0 ? '▲' : '▼'} {Math.abs(v.variacao_pct)}% vs anterior
            </p>
          )}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {alto && (
          <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">
            gasto alto
          </span>
        )}
        {subindo && (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">
            <ArrowUp className="inline align-[-0.15em]" /> subindo
          </span>
        )}
        {v.top_itens.length > 0 && (
          <button
            type="button"
            onClick={() => setAberto((x) => !x)}
            className="text-xs font-medium text-blue-700 hover:underline"
          >
            {aberto ? 'Ocultar itens' : 'Ver o que pesou'}
          </button>
        )}
      </div>
      {aberto && v.top_itens.length > 0 && (
        <div className="mt-3 space-y-1.5 border-t border-[var(--separador)] pt-3">
          {v.top_itens.map((it, i) => (
            <div key={i} className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 truncate text-[var(--texto-medio)]">{it.descricao}</span>
              <span className="shrink-0 font-medium text-[var(--texto)]">{reais(it.total)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** Uma peça do modelo comparada entre fornecedores (F5). */
function LinhaPecaModelo({
  p,
  onAbrir,
}: {
  p: PecaPorFornecedor
  onAbrir: (chave: string) => void
}) {
  const base = p.fornecedores[0]?.preco ?? 0
  return (
    <div className="rounded-2xl border border-[var(--separador)]/70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onAbrir(p.chave)}
          className="min-w-0 flex-1 truncate text-left text-sm font-medium text-blue-700 hover:underline"
          title="Ver as compras e as notas dessa peça"
        >
          {p.descricao}
        </button>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
            p.compativel_entre_anos ? 'bg-green-100 text-green-700' : 'bg-[var(--fundo-sutil-2)] text-[var(--texto-medio)]'
          }`}
          title={
            p.compativel_entre_anos
              ? 'Categoria que costuma servir entre anos da mesma geração — anos juntados na comparação.'
              : 'Categoria específica por ano/motor — comparada só dentro do mesmo ano.'
          }
        >
          {p.compativel_entre_anos ? 'serve entre anos' : p.ano ? `ano ${p.ano}` : 'por ano'}
        </span>
      </div>
      <div className="mt-2 space-y-1">
        {p.fornecedores.map((f, i) => {
          const barato = i === 0
          return (
            <div
              key={f.cnpj}
              className={`flex items-center justify-between gap-3 rounded-xl px-2.5 py-1.5 text-sm ${
                barato ? 'bg-green-50' : 'bg-[var(--fundo-sutil)]'
              }`}
            >
              <span className="min-w-0 truncate text-[var(--texto-medio)]">
                {barato && <span className="mr-1">✓</span>}
                {f.fornecedor}
              </span>
              <span className="shrink-0 font-medium text-[var(--texto)]">
                {reaisUn(f.preco, p.unidade)}
                {!barato && base > 0 && f.preco > base && (
                  <span className="ml-1 text-xs font-semibold text-amber-600">
                    +{Math.round((f.preco / base - 1) * 100)}%
                  </span>
                )}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** Um modelo da frota: gasto total, média por veículo e o que servia entre anos. */
function CardModelo({
  m,
  filtros,
  onAbrirProduto,
}: {
  m: CustoModelo
  filtros: FiltrosCusto
  onAbrirProduto: (chave: string) => void
}) {
  const [aberto, setAberto] = useState(false)
  const [verPecas, setVerPecas] = useState(false)
  const { data: pecasResp, isLoading: carregandoPecas } = useModeloPecas(m.modelo, verPecas, filtros)
  const anos = m.anos.length > 0 ? `${m.anos[0]}–${m.anos[m.anos.length - 1]}` : '—'
  return (
    <div
      className={`card p-5 ${
        m.sem_cadastro ? 'border border-amber-200 bg-amber-50/40' : 'border border-[var(--separador)]/70'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 font-medium text-[var(--texto)]">
            {m.sem_cadastro && <Warning size={15} weight="fill" className="text-amber-600" />}
            {m.rotulo}
          </p>
          <p className="mt-0.5 text-xs text-[var(--texto-2)]">
            {m.sem_cadastro
              ? `${m.veiculos_com_gasto} placa${m.veiculos_com_gasto === 1 ? '' : 's'} sem cadastro`
              : [m.tipo, `anos ${anos}`].filter(Boolean).join(' · ') +
                ` · ${m.veiculos_com_gasto} de ${m.veiculos} veículo${m.veiculos === 1 ? '' : 's'} com gasto`}{' '}
            · {m.notas} nota{m.notas === 1 ? '' : 's'}
          </p>
        </div>
        <div className="text-right">
          <p className="text-lg font-semibold text-[var(--texto)]">{reais(m.total)}</p>
          <p className="text-xs text-[var(--texto-2)]">{reais(m.media_por_veiculo)} por veículo</p>
        </div>
      </div>

      {m.top_itens.length > 0 && (
        <div className="mt-3 space-y-1.5 border-t border-[var(--separador)] pt-3">
          {m.top_itens.map((it, i) => (
            <div key={i} className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 truncate text-[var(--texto-medio)]">
                {it.descricao}
                {it.categoria && (
                  <span
                    className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      it.compativel_entre_anos
                        ? 'bg-green-100 text-green-700'
                        : 'bg-[var(--fundo-sutil-2)] text-[var(--texto-medio)]'
                    }`}
                    title={
                      it.compativel_entre_anos
                        ? 'Essa categoria costuma servir entre anos da mesma geração — confirme na tabela de categorias.'
                        : 'Essa categoria costuma ser específica por ano/motor.'
                    }
                  >
                    {it.categoria}
                    {it.compativel_entre_anos ? ' · serve entre anos' : ' · por ano'}
                  </span>
                )}
              </span>
              <span className="shrink-0 font-medium text-[var(--texto)]">{reais(it.total)}</span>
            </div>
          ))}
        </div>
      )}

      {m.placas.length > 0 && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setAberto((x) => !x)}
            className="text-xs font-medium text-blue-700 hover:underline"
          >
            {aberto ? 'Ocultar veículos' : `Ver os ${m.placas.length} veículos`}
          </button>
          {aberto && (
            <div className="mt-2 space-y-1 border-t border-[var(--separador)] pt-2">
              {m.placas.map((p) => (
                <div key={p.placa} className="flex items-center justify-between gap-3 text-sm">
                  <span className="font-mono text-[var(--texto-medio)]">
                    {p.placa}
                    {p.ano_modelo && (
                      <span className="ml-2 font-sans text-xs text-[var(--texto-3)]">{p.ano_modelo}</span>
                    )}
                  </span>
                  <span className="shrink-0 font-medium text-[var(--texto)]">{reais(p.total)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Comparar peças por fornecedor (F5) — respeita "serve entre anos". */}
      <div className="mt-3 border-t border-[var(--separador)] pt-3">
        <button
          type="button"
          onClick={() => setVerPecas((x) => !x)}
          className="text-xs font-medium text-blue-700 hover:underline"
        >
          {verPecas ? (
            'Ocultar comparação de peças'
          ) : (
            <>
              <Wrench className="inline align-[-0.15em]" /> Comparar peças por fornecedor
            </>
          )}
        </button>
        {verPecas && (
          <div className="mt-2 space-y-2">
            {carregandoPecas || !pecasResp ? (
              <div className="skeleton h-16 rounded-2xl" />
            ) : pecasResp.pecas.length > 0 ? (
              pecasResp.pecas
                
                .map((p) => (
                  <LinhaPecaModelo key={`${p.chave}-${p.ano ?? 'pool'}`} p={p} onAbrir={onAbrirProduto} />
                ))
            ) : (
              <p className="rounded-2xl bg-[var(--fundo-sutil)] p-3 text-center text-xs text-[var(--texto-2)]">
                Ainda não dá pra comparar peças desse modelo — falta a <strong>mesma peça</strong>{' '}
                comprada de fornecedores diferentes nas notas com placa desse modelo.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** Linha do ranking de fornecedores. */
function LinhaRanking({ f, filtros }: { f: RankingFornecedor; filtros: FiltrosCusto }) {
  const caro = f.indice_preco != null && f.indice_preco > 105
  const [aberto, setAberto] = useState(false)
  // Só busca o detalhamento quando expande E quando há o que cobrar (cobra mais).
  const podeDetalhar = f.estado === 'cobra_mais' || (f.indice_preco != null && f.indice_preco > 100)
  const { data: detalhe, isLoading } = useFornecedorItensCusto(
    aberto && podeDetalhar ? f.cnpj : null,
    filtros,
  )
  return (
    <div className="card border border-[var(--separador)]/70 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1">
        {f.estado && (
          <div className="mb-1.5">
            <Selo estado={f.estado} />
          </div>
        )}
        {f.fornecedor_id ? (
          <Link
            to={`/fornecedores/${f.fornecedor_id}`}
            className="truncate font-medium text-blue-700 hover:underline"
            title="Ver o fornecedor (e as notas dele)"
          >
            {f.fornecedor} <span className="text-[var(--texto-3)]">›</span>
          </Link>
        ) : (
          <p className="truncate font-medium text-[var(--texto)]">{f.fornecedor}</p>
        )}
        <p className="mt-0.5 text-xs text-[var(--texto-2)]">
          {reais(f.gasto_total)} em compras · {f.produtos} produto{f.produtos === 1 ? '' : 's'}
          {f.produtos_comparados > 0 && (
            <>
              {' '}
              · {f.produtos_comparados} dá pra comparar (mais barato em {f.vezes_mais_barato}, mais caro
              em {f.vezes_mais_caro})
            </>
          )}
          {/* Matriz + filiais contam como UMA empresa aqui — deixar isso escrito
              evita a dúvida de "por que só aparece uma linha da ALIS?". */}
          {f.unidades > 1 && (
            <>
              {' '}
              · <strong>matriz e {f.unidades - 1} filial{f.unidades > 2 ? 'is' : ''} juntas</strong>
            </>
          )}
        </p>
      </div>
      <div className="flex items-center gap-3">
        {f.indice_preco != null && (
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
              caro ? 'bg-amber-100 text-amber-700' : 'bg-green-100 text-green-700'
            }`}
            title="100 = sempre o mais barato. 120 = em média 20% acima do mais barato nos itens comparáveis."
          >
            índice {f.indice_preco}
          </span>
        )}
        {f.sobrepreco_anual > 0 && (
          <div className="text-right">
            <p className="text-sm font-semibold text-red-700">{reais(f.sobrepreco_anual)}</p>
            <p className="text-[11px] text-[var(--texto-2)]">a mais por ano</p>
          </div>
        )}
      </div>
    </div>

      {/* Munição de negociação: em QUAIS itens ele cobra mais que o mais barato. */}
      {podeDetalhar && (
        <button
          type="button"
          onClick={() => setAberto((v) => !v)}
          className="mt-2 text-xs font-medium text-blue-700 hover:underline"
        >
          {aberto ? 'Ocultar' : 'Ver onde ele cobra mais'}
        </button>
      )}
      {aberto && podeDetalhar && (
        <div className="mt-2 rounded-2xl bg-[var(--fundo-sutil)] p-3">
          {isLoading ? (
            <div className="skeleton h-16 rounded-xl" />
          ) : detalhe && detalhe.itens.length > 0 ? (
            <>
              <p className="mb-2 text-xs text-[var(--texto-2)]">
                Nos itens que dá pra comparar, ele cobra mais nestes — leve os números pra negociar:
              </p>
              <div className="space-y-1.5">
                {detalhe.itens.map((it) => (
                  <div
                    key={it.chave}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--fundo-elevado)] px-3 py-2 text-sm"
                  >
                    <span className="min-w-0 flex-1 truncate text-[var(--texto-medio)]">
                      {it.descricao}
                    </span>
                    <span className="dinheiro shrink-0 text-[var(--texto-2)]">
                      {reaisUn(it.seu_preco, it.unidade)}
                    </span>
                    <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">
                      +{it.diferenca_pct}%
                    </span>
                    <span className="w-full text-xs text-[var(--texto-3)] sm:w-auto">
                      vs {reaisUn(it.menor_preco, it.unidade)} ({it.menor_fornecedor})
                      {it.sobrepreco_anual > 0 && ` · ${reais(it.sobrepreco_anual)}/ano`}
                    </span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="text-xs text-[var(--texto-2)]">
              Nada a apontar item a item neste recorte — o sobrepreço vem da média, sem um item
              campeão. Tente o período “tudo”.
            </p>
          )}
        </div>
      )}
    </div>
  )
}

/** Uma peça essencial que voltou antes da hora (Etapa 9). */
function CardTroca({ t }: { t: TrocaPrecipitada }) {
  const dataBr = (iso: string) => new Date(iso).toLocaleDateString('pt-BR')
  return (
    <div className="card border border-amber-200 p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-[var(--texto)]">
            {t.descricao}
            <span className="ml-2 font-mono text-sm text-[var(--texto-2)]">{t.placa}</span>
          </p>
          <p className="mt-0.5 text-xs text-[var(--texto-2)]">
            {t.categoria}
            {!t.categoria_confirmada && (
              <span
                className="ml-2 rounded-full bg-[var(--fundo-sutil-2)] px-2 py-0.5 text-[11px] text-[var(--texto-medio)]"
                title="A categoria foi deduzida pela descrição. Confirme na tabela de categorias de peça."
              >
                categoria sugerida
              </span>
            )}
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-700">
          {t.antecipacao_dias} dias antes
        </span>
      </div>

      <p className="mt-2 text-sm text-[var(--texto-medio)]">
        Comprada em <strong>{dataBr(t.anterior.data)}</strong> e de novo em{' '}
        <strong>{dataBr(t.atual.data)}</strong> — {t.dias_entre} dias depois, quando o esperado pra{' '}
        {t.categoria} é {t.intervalo_dias} dias.
      </p>

      <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
        {t.anterior.nota_id && (
          <Link to={`/notas/${t.anterior.nota_id}`} className="text-blue-700 hover:underline">
            1ª compra{t.anterior.numero ? ` · NF ${t.anterior.numero}` : ''}
          </Link>
        )}
        {t.atual.nota_id && (
          <Link to={`/notas/${t.atual.nota_id}`} className="text-blue-700 hover:underline">
            2ª compra{t.atual.numero ? ` · NF ${t.atual.numero}` : ''} · {reais(t.atual.valor)}
          </Link>
        )}
      </div>
    </div>
  )
}

type Aba =
  | 'geral'
  | 'categoria-gasto'
  | 'economizar'
  | 'mudou'
  | 'melhorou'
  | 'fornecedores'
  | 'melhor'
  | 'veiculo'
  | 'modelo'
  | 'trocas'
  | 'itens'
  | 'veiculos'

type IconePhosphor = typeof ChartBar

/** Os quatro assuntos da área. Cada um responde UMA pergunta e guarda suas
 *  lentes por dentro — em vez de nove abas numa fila só. */
type Grupo = 'panorama' | 'preco' | 'fornecedores' | 'frota' | 'itens' | 'veiculos'

const GRUPOS: {
  valor: Grupo
  label: string
  pergunta: string
  Icone: IconePhosphor
  lentes: { valor: Aba; label: string; Icone: IconePhosphor }[]
}[] = [
  {
    valor: 'panorama',
    label: 'Panorama',
    pergunta: 'Quanto eu gastei e pra onde foi?',
    Icone: ChartBar,
    lentes: [
      { valor: 'geral', label: 'Visão geral', Icone: ChartBar },
      { valor: 'categoria-gasto', label: 'Por categoria', Icone: Tag },
    ],
  },
  {
    valor: 'preco',
    label: 'Preço',
    pergunta: 'O preço do item está certo?',
    Icone: TrendUp,
    lentes: [
      { valor: 'economizar', label: 'Onde economizar', Icone: PiggyBank },
      { valor: 'mudou', label: 'Subiu', Icone: TrendUp },
      { valor: 'melhorou', label: 'Melhorou', Icone: TrendDown },
    ],
  },
  {
    valor: 'fornecedores',
    label: 'Fornecedores',
    pergunta: 'Meu fornecedor é bom?',
    Icone: Storefront,
    lentes: [
      { valor: 'fornecedores', label: 'Ranking e comparador', Icone: Storefront },
      { valor: 'melhor', label: 'Melhor por categoria', Icone: Medal },
    ],
  },
  {
    valor: 'frota',
    label: 'Frota',
    pergunta: 'O caminhão está caro?',
    Icone: Truck,
    lentes: [
      { valor: 'veiculo', label: 'Por veículo', Icone: Truck },
      { valor: 'modelo', label: 'Por modelo', Icone: Wrench },
      { valor: 'trocas', label: 'Trocas antes da hora', Icone: Timer },
    ],
  },
  {
    valor: 'itens',
    label: 'Itens',
    pergunta: 'As peças estão bem identificadas?',
    Icone: Tag,
    lentes: [{ valor: 'itens', label: 'Identidade das peças', Icone: Tag }],
  },
  {
    valor: 'veiculos',
    label: 'Veículos',
    pergunta: 'A frota está cadastrada?',
    Icone: Truck,
    lentes: [{ valor: 'veiculos', label: 'Cadastro de veículos', Icone: Truck }],
  },
]

/** De qual grupo é a lente aberta (o grupo não precisa ser guardado). */
function grupoDaLente(aba: Aba): Grupo {
  return GRUPOS.find((g) => g.lentes.some((l) => l.valor === aba))?.valor ?? 'panorama'
}

/**
 * Gráfico das MAIORES + a lista COMPLETA embaixo (dobrável). Barra demais vira
 * borrão, mas esconder o resto é mentir por omissão — então o gráfico mostra as
 * 10 primeiras e o "ver a lista completa" entrega todas, com o valor de cada.
 */
function ListaComGrafico({
  dados,
  rotulo,
  cor,
}: {
  dados: { nome: string; total: number }[]
  rotulo: string
  cor?: string
}) {
  const [verTudo, setVerTudo] = useState(false)
  const NO_GRAFICO = 10
  return (
    <div>
      <GraficoBarrasHorizontais dados={dados.slice(0, NO_GRAFICO)} cor={cor} />
      {dados.length > NO_GRAFICO && (
        <button
          type="button"
          onClick={() => setVerTudo((v) => !v)}
          className="mt-2 text-xs font-medium text-blue-700 hover:underline"
        >
          {verTudo
            ? 'Ocultar a lista completa'
            : `Ver a lista completa (${dados.length} ${rotulo})`}
        </button>
      )}
      {verTudo && (
        <div className="mt-2 max-h-80 overflow-y-auto rounded-2xl border border-[var(--separador)]">
          {dados.map((d, i) => (
            <div
              key={`${d.nome}-${i}`}
              className="flex items-center justify-between gap-3 border-b border-[var(--separador)] px-3 py-2 text-sm last:border-b-0"
            >
              <span className="min-w-0 flex-1 truncate text-[var(--texto-medio)]">
                <span className="mr-2 text-[var(--texto-3)]">{i + 1}.</span>
                {d.nome}
              </span>
              <span className="dinheiro shrink-0 font-medium text-[var(--texto)]">
                {reais(d.total)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** Painel "onde meu dinheiro está indo" — gasto por categoria de peça. */
function GastoPorCategoria({ dados }: { dados: GastoCategoriaResp }) {
  const naoClass = dados.categorias.find((c) => c.categoria === 'não classificado')
  const maior = Math.max(1, ...dados.categorias.map((c) => c.total))
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Tile rotulo="Gasto em peças no período" valor={reais(dados.total_pecas)} />
        <Tile
          rotulo="vs período anterior"
          valor={
            dados.variacao_pct == null
              ? '—'
              : `${dados.variacao_pct > 0 ? '+' : ''}${dados.variacao_pct}%`
          }
          cor={dados.variacao_pct != null && dados.variacao_pct > 0 ? 'text-red-600' : 'text-green-600'}
        />
        <Tile
          rotulo={`Serviço / sem itens (${dados.servico.notas} notas)`}
          valor={reais(dados.servico.total)}
        />
      </div>

      <p className="text-xs text-[var(--texto-2)]">
        Só o que é <strong>peça itemizada</strong> (NF-e) entra aqui. O gasto com serviço (NFS-e) e
        com nota sem itens aparece à parte, no card acima — não some, mas não tem peça pra comparar.
      </p>

      {/* Quando a maior fatia é "não classificado", o painel só fica útil depois
          de categorizar — então esse é o empurrão pra a aba certa. */}
      {naoClass && naoClass.pct >= 20 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-amber-900">
            <Warning size={16} weight="fill" />
            {naoClass.pct}% do gasto em peças ({reais(naoClass.total)}) ainda está sem categoria
          </p>
          <p className="mt-1 text-xs text-amber-800">
            O sistema só consegue dividir por tipo de peça o que está categorizado. Confirme as
            categorias e este painel ganha vida.
          </p>
          <Link
            to="/itens-canonicos"
            className="mt-2 inline-block rounded-full bg-white px-3 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
          >
            <Tag className="inline align-[-0.15em]" /> Ir categorizar os itens
          </Link>
        </div>
      )}

      <div className="card divide-y divide-[var(--separador)] overflow-hidden p-0">
        {dados.categorias.map((c) => {
          const semCat = c.categoria === 'não classificado'
          return (
            <div key={c.categoria} className="px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <span
                  className={`min-w-0 flex-1 truncate font-medium ${
                    semCat ? 'text-amber-800' : 'text-[var(--texto)]'
                  }`}
                >
                  {c.categoria}
                  <span className="ml-2 text-xs font-normal text-[var(--texto-2)]">
                    {c.itens} item{c.itens === 1 ? '' : 's'}
                    {!semCat && c.confirmada_pct < 100 && (
                      <span className="ml-1 text-[var(--texto-3)]">
                        · {c.confirmada_pct}% confirmado
                      </span>
                    )}
                  </span>
                </span>
                <span className="dinheiro shrink-0 font-semibold text-[var(--texto)]">
                  {reais(c.total)}
                </span>
                {c.variacao_pct != null && (
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${
                      c.variacao_pct > 0 ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'
                    }`}
                    title="Variação vs o período anterior de mesmo tamanho"
                  >
                    {c.variacao_pct > 0 ? '+' : ''}
                    {c.variacao_pct}%
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--fundo-sutil-2)]">
                  <div
                    className={`h-full rounded-full ${semCat ? 'bg-amber-400' : 'bg-blue-500'}`}
                    style={{ width: `${Math.max(2, Math.round((c.total / maior) * 100))}%` }}
                  />
                </div>
                <span className="w-9 shrink-0 text-right text-xs text-[var(--texto-2)]">{c.pct}%</span>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** Sino da área de Custo: itens caros e oportunidades de troca, ao vivo. */
function SinoCusto({
  alertas,
  aberto,
  onAlternar,
  onAbrirProduto,
}: {
  alertas: AlertasCustoResp | undefined
  aberto: boolean
  onAlternar: () => void
  onAbrirProduto: (chave: string) => void
}) {
  const total = alertas?.total ?? 0
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={onAlternar}
        aria-label="Alertas de custo"
        className="relative rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] p-2.5 text-[var(--texto-medio)] shadow-sm hover:bg-[var(--fundo-sutil-2)]"
      >
        <Bell size={20} weight={total > 0 ? 'fill' : 'regular'} />
        {total > 0 && (
          <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-bold text-white">
            {total}
          </span>
        )}
      </button>

      {aberto && (
        <>
          <div className="fixed inset-0 z-40" onClick={onAlternar} />
          <div className="absolute right-0 z-50 mt-2 max-h-[70vh] w-80 overflow-y-auto rounded-2xl border border-[var(--separador)] bg-[var(--fundo-elevado)] p-3 shadow-xl">
            <p className="px-1 pb-2 text-sm font-semibold text-[var(--texto)]">
              Alertas de custo{total > 0 ? ` (${total})` : ''}
            </p>
            {total === 0 ? (
              <p className="px-1 py-4 text-center text-sm text-[var(--texto-2)]">
                Nada gritando agora. Aviso aqui quando um item entrar caro ou der pra comprar bem
                mais barato em outro fornecedor.
              </p>
            ) : (
              <div className="space-y-1.5">
                {alertas?.economia.map((a) => (
                  <button
                    key={`e-${a.chave}`}
                    type="button"
                    onClick={() => onAbrirProduto(a.chave)}
                    className="w-full rounded-xl bg-green-50 p-2.5 text-left hover:bg-green-100"
                  >
                    <p className="flex items-center gap-1.5 text-sm font-medium text-green-800">
                      <PiggyBank size={14} weight="fill" /> Dá pra economizar
                    </p>
                    <p className="mt-0.5 truncate text-xs text-[var(--texto-medio)]">{a.descricao}</p>
                    <p className="text-xs text-green-700">
                      {a.economia_pct}% mais barato em {a.mais_barato} · até {reais(a.valor_anual)}/ano
                    </p>
                  </button>
                ))}
                {alertas?.subiu.map((a) => (
                  <button
                    key={`s-${a.chave}`}
                    type="button"
                    onClick={() => onAbrirProduto(a.chave)}
                    className="w-full rounded-xl bg-red-50 p-2.5 text-left hover:bg-red-100"
                  >
                    <p className="flex items-center gap-1.5 text-sm font-medium text-red-800">
                      <ArrowUp size={14} weight="fill" /> Subiu de preço
                    </p>
                    <p className="mt-0.5 truncate text-xs text-[var(--texto-medio)]">{a.descricao}</p>
                    <p className="text-xs text-red-700">
                      +{a.variacao_pct}%
                      {a.fornecedor ? ` · ${a.fornecedor}` : ''} · custa {reais(a.valor_anual)}/ano a mais
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

/** Lentes que listam item a item — são as que têm busca, modo e paginação. */
function ehLenteDePreco(aba: Aba): boolean {
  return aba === 'economizar' || aba === 'mudou' || aba === 'melhorou'
}

/**
 * A linha de PROVA da lente: quantos itens foram analisados e como se
 * dividiram. É o que transforma "não apareceu nada" em "foram X, e Y não
 * mudaram" — sem isso, tela vazia parece defeito.
 */
function ResumoLente({
  carregando,
  total,
  partes,
  modo,
  substantivo = { singular: 'item', plural: 'itens' },
}: {
  carregando: boolean
  total: number
  partes: { label: string; valor: number }[]
  modo: 'importa' | 'tudo'
  /** O que está sendo contado nesta lente (item, fornecedor, categoria…). */
  substantivo?: { singular: string; plural: string }
}) {
  const analisados = partes.reduce((soma, p) => soma + p.valor, 0)
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl bg-[var(--fundo-sutil)] px-4 py-2.5 text-sm text-[var(--texto-medio)]">
      <span className="font-medium text-[var(--texto)]">
        {/* "Analisados: 5 categorias" em vez de "5 categorias analisados" —
            assim a frase serve pro masculino e pro feminino. */}
        {carregando
          ? 'Analisando…'
          : `Analisados: ${analisados} ${
              analisados === 1 ? substantivo.singular : substantivo.plural
            }`}
      </span>
      {partes.map((p) => (
        <span key={p.label} className="text-[var(--texto-2)]">
          <strong className="text-[var(--texto-medio)]">{p.valor}</strong> {p.label}
        </span>
      ))}
      <span className="ml-auto text-xs text-[var(--texto-3)]">
        {modo === 'tudo'
          ? `mostrando todos os ${total} nesta lente`
          : `mostrando ${total} que ${total === 1 ? 'pede' : 'pedem'} atenção`}
      </span>
    </div>
  )
}

/** Selo de ESTADO: é ele que faz "não mudou" virar uma afirmação, não um vazio. */
const SELO: Record<
  EstadoComparacao | EstadoMovimento | SituacaoFornecedorCusto | EstadoCategoria,
  { label: string; classe: string; Icone: IconePhosphor }
> = {
  oportunidade: {
    label: 'Dá pra economizar',
    classe: 'bg-green-100 text-green-700',
    Icone: PiggyBank,
  },
  empate: { label: 'Neutro — preço igual', classe: 'bg-[var(--fundo-sutil-3)] text-[var(--texto-medio)]', Icone: Equals },
  sem_comparacao: {
    label: 'Sem comparação',
    classe: 'bg-[var(--fundo-sutil-3)] text-[var(--texto-medio)]',
    Icone: Storefront,
  },
  subiu: { label: 'Subiu', classe: 'bg-red-100 text-red-700', Icone: ArrowUp },
  caiu: { label: 'Caiu', classe: 'bg-green-100 text-green-700', Icone: ArrowDown },
  neutro: { label: 'Neutro — sem mudança', classe: 'bg-[var(--fundo-sutil-3)] text-[var(--texto-medio)]', Icone: Equals },
  historico_curto: {
    label: 'Histórico curto',
    classe: 'bg-[var(--fundo-sutil-3)] text-[var(--texto-2)]',
    Icone: Timer,
  },
  codigo_reutilizado: {
    label: 'Código repetido',
    classe: 'bg-amber-100 text-amber-800',
    Icone: Warning,
  },
  cobra_mais: { label: 'Cobra mais', classe: 'bg-red-100 text-red-700', Icone: ArrowUp },
  melhor_preco: { label: 'Melhor preço', classe: 'bg-green-100 text-green-700', Icone: Medal },
  com_oportunidade: {
    label: 'Dá pra economizar',
    classe: 'bg-green-100 text-green-700',
    Icone: PiggyBank,
  },
}

function Selo({
  estado,
}: {
  estado: EstadoComparacao | EstadoMovimento | SituacaoFornecedorCusto | EstadoCategoria
}) {
  const s = SELO[estado]
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${s.classe}`}
    >
      <s.Icone size={12} weight="fill" />
      {s.label}
    </span>
  )
}

/** Casca de tabela: rolagem própria no celular, cabeçalho fixo no estilo da casa. */
function Tabela({ colunas, children }: { colunas: string[]; children: React.ReactNode }) {
  return (
    <div className="card overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-3xl text-left text-sm">
          <thead className="border-b border-[var(--separador)] bg-[var(--fundo-sutil)]">
            <tr>
              {colunas.map((c) => (
                <th
                  key={c}
                  className="px-4 py-3 text-xs font-semibold uppercase tracking-wide text-[var(--texto-2)]"
                >
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </div>
    </div>
  )
}

/** Linha de "onde economizar": clicar ABRE o detalhe (preço de cada fornecedor). */
function LinhaComparacao({
  l,
  aberta,
  onAlternar,
  onAbrirCompras,
}: {
  l: LinhaProduto
  aberta: boolean
  onAlternar: () => void
  onAbrirCompras: (chave: string) => void
}) {
  const maisCaro = l.fornecedores[l.fornecedores.length - 1]
  return (
    <>
      <tr
        onClick={onAlternar}
        className="cursor-pointer border-t border-[var(--separador)] transition-colors hover:bg-[var(--fundo-sutil)]"
      >
        <td className="px-4 py-3">
          <div className="flex items-start gap-2">
            {aberta ? (
              <CaretDown size={14} className="mt-1 shrink-0 text-[var(--texto-3)]" />
            ) : (
              <CaretRight size={14} className="mt-1 shrink-0 text-[var(--texto-3)]" />
            )}
            <div className="min-w-0">
              <p className="font-medium text-[var(--texto)]">{l.descricao || 'Produto'}</p>
              <p className="mt-0.5 text-xs text-[var(--texto-2)]">
                NCM {l.ncm || '—'}
                {l.unidade ? ` · por ${l.unidade}` : ''}
                {l.numero_peca ? ` · nº ${l.numero_peca}` : ''}
              </p>
            </div>
          </div>
        </td>
        <td className="px-4 py-3 text-[var(--texto-medio)]">{l.fornecedores.length}</td>
        <td className="px-4 py-3">
          <span className="dinheiro font-medium text-[var(--texto)]">
            {reaisUn(l.mais_barato.preco, l.unidade)}
          </span>
          <span className="ml-1 block text-xs text-[var(--texto-2)]">{l.mais_barato.fornecedor}</span>
        </td>
        <td className="px-4 py-3">
          {l.estado === 'oportunidade' ? (
            <>
              <span className="dinheiro font-medium text-[var(--texto)]">
                {reaisUn(maisCaro.preco, l.unidade)}
              </span>
              <span className="ml-1 block text-xs text-[var(--texto-2)]">{maisCaro.fornecedor}</span>
            </>
          ) : (
            <span className="text-[var(--texto-3)]">—</span>
          )}
        </td>
        <td className="px-4 py-3">
          {l.estado === 'oportunidade' ? (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">
              {l.economia_pct}%
            </span>
          ) : (
            <span className="text-[var(--texto-3)]">—</span>
          )}
        </td>
        <td className="px-4 py-3">
          {l.economia_anual > 0 ? (
            <span className="dinheiro font-semibold text-green-700">{reais(l.economia_anual)}</span>
          ) : l.estado === 'oportunidade' ? (
            <>
              <span className="dinheiro font-semibold text-[var(--texto)]">
                {reaisUn(l.economia_por_unidade, l.unidade)}
              </span>
              <span className="block text-xs text-[var(--texto-3)]">
                {l.suspeita_item_diferente ? 'confira o item' : 'por unidade'}
              </span>
            </>
          ) : (
            <span className="text-[var(--texto-3)]">—</span>
          )}
        </td>
        <td className="px-4 py-3">
          <div className="flex flex-wrap items-center gap-1">
            <Selo estado={l.estado} />
            {l.suspeita_item_diferente && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                <Warning size={12} weight="fill" />É a mesma peça?
              </span>
            )}
          </div>
        </td>
      </tr>
      {aberta && (
        <tr className="border-t border-[var(--separador)] bg-[var(--fundo-sutil)]">
          <td colSpan={7} className="px-4 py-4">
            <p className="text-sm text-[var(--texto-medio)]">{l.motivo}</p>
            {l.estado === 'oportunidade' && !l.projecao_confiavel && !l.suspeita_item_diferente && (
              <p className="mt-2 text-xs text-[var(--texto-2)]">
                Sem repetição de compra ainda — dá pra afirmar a diferença por unidade, mas não
                projetar quanto isso daria no ano.
              </p>
            )}
            <div className="mt-3 space-y-1.5">
              {l.fornecedores.map((f, i) => (
                <div
                  key={f.cnpj}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-xl px-3 py-2 text-sm ${
                    i === 0 && l.estado === 'oportunidade'
                      ? 'bg-green-50'
                      : 'bg-[var(--fundo-elevado)]'
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate text-[var(--texto-medio)]">
                    {f.fornecedor}
                    <span className="ml-1 text-xs text-[var(--texto-3)]">
                      ({f.descricao || '—'} · {f.compras} compra{f.compras === 1 ? '' : 's'}
                      {f.unidades > 1 ? ` · ${f.unidades} unidades da empresa` : ''})
                    </span>
                  </span>
                  <span className="dinheiro shrink-0 font-medium text-[var(--texto)]">
                    {reaisUn(f.preco, l.unidade)}
                  </span>
                </div>
              ))}
            </div>
            {l.artefatos_ignorados > 0 && (
              <p className="mt-2 text-xs text-amber-700">
                {l.artefatos_ignorados} compra(s) ficaram de fora por quantidade suspeita no XML
                (preço muito fora da faixa) — abra as compras pra conferir.
              </p>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onAbrirCompras(l.chave)
              }}
              className="mt-3 text-xs font-medium text-blue-700 hover:underline"
            >
              <MagnifyingGlass className="inline align-[-0.15em]" /> Ver todas as compras
            </button>
          </td>
        </tr>
      )}
    </>
  )
}

/** Linha de movimento de preço (subiu / caiu / neutro / histórico curto). */
function LinhaMovimentoTabela({
  l,
  aberta,
  onAlternar,
  onAbrirCompras,
}: {
  l: LinhaMovimento
  aberta: boolean
  onAlternar: () => void
  onAbrirCompras: (chave: string) => void
}) {
  const subiu = l.variacao_pct > 0
  const caiu = l.variacao_pct < 0
  return (
    <>
      <tr
        onClick={onAlternar}
        className="cursor-pointer border-t border-[var(--separador)] transition-colors hover:bg-[var(--fundo-sutil)]"
      >
        <td className="px-4 py-3">
          <div className="flex items-start gap-2">
            {aberta ? (
              <CaretDown size={14} className="mt-1 shrink-0 text-[var(--texto-3)]" />
            ) : (
              <CaretRight size={14} className="mt-1 shrink-0 text-[var(--texto-3)]" />
            )}
            <div className="min-w-0">
              <p className="font-medium text-[var(--texto)]">{l.descricao || 'Produto'}</p>
              <p className="mt-0.5 text-xs text-[var(--texto-2)]">
                {/* NOTAS, não linhas: duas linhas da mesma nota são UMA compra. */}
                {l.compras} nota{l.compras === 1 ? '' : 's'}
                {l.linhas > l.compras ? ` (${l.linhas} linhas)` : ''} · última em{' '}
                {/* a data vem como carimbo ISO completo — só a parte do dia interessa */}
                {l.ultima_compra.slice(0, 10).split('-').reverse().join('/')}
              </p>
            </div>
          </div>
        </td>
        <td className="px-4 py-3 text-[var(--texto-medio)]">{l.fornecedor ?? '—'}</td>
        <td className="dinheiro px-4 py-3 text-[var(--texto-medio)]">
          {l.preco_anterior != null ? reaisUn(l.preco_anterior, l.unidade) : '—'}
        </td>
        <td className="dinheiro px-4 py-3 font-medium text-[var(--texto)]">
          {reaisUn(l.preco_atual, l.unidade)}
        </td>
        <td className="px-4 py-3">
          {l.variacao_pct !== 0 ? (
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                subiu ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'
              }`}
            >
              {subiu ? '+' : ''}
              {l.variacao_pct}%
            </span>
          ) : (
            <span className="text-[var(--texto-3)]">—</span>
          )}
        </td>
        <td
          className={`dinheiro px-4 py-3 font-semibold ${
            l.impacto_anual > 0 ? 'text-red-700' : caiu ? 'text-green-700' : 'text-[var(--texto-3)]'
          }`}
        >
          {l.impacto_anual !== 0 ? reais(Math.abs(l.impacto_anual)) : '—'}
        </td>
        <td className="px-4 py-3">
          <Selo estado={l.estado} />
        </td>
      </tr>
      {aberta && (
        <tr className="border-t border-[var(--separador)] bg-[var(--fundo-sutil)]">
          <td colSpan={7} className="px-4 py-4">
            <p className="text-sm text-[var(--texto-medio)]">{l.motivo}</p>
            {l.classificacao && l.classificacao !== 'estavel' && (
              <p className="mt-1 text-xs text-[var(--texto-2)]">
                {l.classificacao === 'degrau'
                  ? 'Degrau: mudou e ficou nesse patamar.'
                  : 'Pico: mexeu só na última compra — pode voltar.'}
              </p>
            )}
            {l.artefatos_ignorados > 0 && (
              <p className="mt-2 text-xs text-amber-700">
                {l.artefatos_ignorados} compra(s) ficaram de fora por quantidade suspeita no XML.
              </p>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onAbrirCompras(l.chave)
              }}
              className="mt-3 text-xs font-medium text-blue-700 hover:underline"
            >
              <MagnifyingGlass className="inline align-[-0.15em]" /> Ver todas as compras
            </button>
          </td>
        </tr>
      )}
    </>
  )
}

/** Uma categoria com o fornecedor mais barato + o ranking (recolhível). */
function CardCategoria({ cat }: { cat: MelhorPorCategoria }) {
  return (
    <SecaoRecolhivel
      id={`custo-melhor-${cat.categoria}`}
      padraoFechado
      titulo={
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-[var(--texto)]">{cat.categoria}</span>
          {cat.estado && <Selo estado={cat.estado} />}
          {cat.melhor ? (
            <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-700">
              <Medal className="inline align-[-0.15em]" /> mais barato: {cat.melhor.fornecedor}
              {cat.melhor.indice_preco != null ? ` · índice ${cat.melhor.indice_preco}` : ''}
            </span>
          ) : (
            <span className="rounded-full bg-[var(--fundo-sutil-2)] px-2 py-0.5 text-xs text-[var(--texto-2)]">
              sem itens repetidos entre fornecedores pra comparar
            </span>
          )}
          {cat.sugerida && (
            <span
              className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] text-amber-700"
              title="Parte dos itens caiu nesta categoria por sugestão automática — confirme em Por modelo → Categorias de peça."
            >
              categoria em parte sugerida
            </span>
          )}
        </span>
      }
      subtitulo={`${cat.comparaveis} de ${cat.fornecedores} ${
        cat.fornecedores === 1 ? 'fornecedor dá' : 'fornecedores dão'
      } pra comparar · ${cat.itens} ${cat.itens === 1 ? 'compra' : 'compras'}`}
    >
      <div className="space-y-3">
        {cat.ranking.map((f) => (
          <LinhaRanking key={f.cnpj} f={f} filtros={{ categoria: cat.categoria }} />
        ))}
      </div>
    </SecaoRecolhivel>
  )
}

export default function Custo() {
  useTitulo('Custo · AutorizaNF')
  const { data, isLoading, isError, error } = usePainelCusto()
  // Aba e filtros ficam no store (persistem entre trocas de tela/reload — F3).
  const aba = useTelas((s) => s.custoAba) as Aba
  const setAba = useTelas((s) => s.setCustoAba)
  const periodo = useTelas((s) => s.custoPeriodo)
  // As lentes de PREÇO têm período próprio: comparar preço quer histórico longo,
  // e o padrão de 90 dias das lentes de frota esconderia quase todas as compras.
  const periodoPreco = useTelas((s) => s.custoPeriodoPreco)
  const fornecedorFiltro = useTelas((s) => s.custoFornecedor)
  const categoriaFiltro = useTelas((s) => s.custoCategoria)
  const setCustoFiltro = useTelas((s) => s.setCustoFiltro)
  const limparFiltrosCusto = useTelas((s) => s.limparFiltrosCusto)
  const [produtoAberto, setProdutoAberto] = useState<string | null>(null)
  const [fornA, setFornA] = useState('')
  const [fornB, setFornB] = useState('')
  /** Escapatória: mostrar no 2º seletor até quem não tem item em comum. */
  const [verTodosB, setVerTodosB] = useState(false)
  /** Linha expandida da tabela (uma por vez) — é o "detalhe ao clicar". */
  const [linhaAberta, setLinhaAberta] = useState<string | null>(null)

  const busca = useTelas((s) => s.custoBusca)
  const setBusca = useTelas((s) => s.setCustoBusca)
  const modo = useTelas((s) => s.custoModo)
  const setModo = useTelas((s) => s.setCustoModo)
  const pagina = useTelas((s) => s.custoPagina)
  const setPagina = useTelas((s) => s.setCustoPagina)

  const grupo = grupoDaLente(aba)
  const grupoAtual = GRUPOS.find((g) => g.valor === grupo) ?? GRUPOS[0]
  /** Grupos que embutem uma tela inteira (Itens/Veículos) — sem barra de custo. */
  const ehAreaEmbutida = aba === 'itens' || aba === 'veiculos'
  /** O período que vale na lente aberta (as de preço têm o seu). */
  const periodoAtivo = ehLenteDePreco(aba) ? periodoPreco : periodo

  const [sinoAberto, setSinoAberto] = useState(false)
  const { data: alertas } = useAlertasCusto()

  const porPaginaCusto = usePreferencias((s) => s.porPaginaCusto)
  const setPorPaginaCusto = usePreferencias((s) => s.setPorPaginaCusto)

  /** Os controles da lente aberta — um objeto só, usado por todas as consultas
   *  que listam (item, fornecedor, categoria, troca). */
  const controles = {
    fornecedor: fornecedorFiltro || undefined,
    categoria: categoriaFiltro || undefined,
    dias: periodoAtivo,
    modo,
    busca,
    pagina,
    por_pagina: porPaginaCusto,
  }

  const { data: categorias } = useCategoriasPeca()
  const { data: dadosVeic, isLoading: carregandoVeic } = useCustoVeiculos(periodo, aba === 'veiculo')
  const { data: serie, isLoading: carregandoSerie } = useSerieCusto(12, fornecedorFiltro || undefined)
  const { data: ranking, isLoading: carregandoRanking } = useRankingCusto(
    aba === 'fornecedores',
    controles,
  )
  // Sempre ativo: alimenta a LISTA de fornecedores do filtro (usada também na
  // Visão geral), além do comparador em si.
  const { data: comparacao } = useCompararFornecedoresCusto(fornA || undefined, fornB || undefined, true, {
    categoria: categoriaFiltro || undefined,
    dias: periodo,
  })
  const { data: melhorCat, isLoading: carregandoMelhor } = useMelhorPorCategoria(
    aba === 'melhor',
    controles,
  )
  const { data: modelos, isLoading: carregandoModelos } = useCustoModelos(periodo, aba === 'modelo')
  const { data: gastoCat, isLoading: carregandoGastoCat } = useGastoCategoria(
    periodo,
    aba === 'categoria-gasto',
  )
  const { data: trocas, isLoading: carregandoTrocas } = useTrocasPrecipitadas(
    periodo,
    aba === 'trocas',
    controles,
  )

  const { data: comparacaoLente, isFetching: buscandoComparacao } = useComparacaoCusto(
    aba === 'economizar',
    controles,
  )
  const { data: movimento, isFetching: buscandoMovimento } = useMovimentoCusto(
    aba === 'melhorou' ? 'melhorou' : 'subiu',
    aba === 'mudou' || aba === 'melhorou',
    controles,
  )

  const estado = data?.estado
  const placar = data?.placar
  const veiculos = dadosVeic?.veiculos ?? []

  // Paginação da lente de veículos: os dados já vêm agregados numa consulta só,
  // então paginar aqui é fatiar a lista pronta (client-side).
  const [paginaVeic, setPaginaVeic] = useState(1)
  const totalPaginasVeic = Math.max(1, Math.ceil(veiculos.length / porPaginaCusto))
  const paginaVeicSegura = Math.min(paginaVeic, totalPaginasVeic)
  const veiculosPagina = veiculos.slice(
    (paginaVeicSegura - 1) * porPaginaCusto,
    paginaVeicSegura * porPaginaCusto,
  )
  const limiteAlto = (dadosVeic?.mediana ?? 0) * 2

  const mostraPeriodo =
    ehLenteDePreco(aba) ||
    aba === 'categoria-gasto' ||
    aba === 'veiculo' ||
    aba === 'modelo' ||
    aba === 'trocas' ||
    aba === 'fornecedores' ||
    aba === 'melhor'
  const mostraFiltroForn =
    aba === 'geral' || aba === 'fornecedores' || ehLenteDePreco(aba)
  const mostraFiltroCategoria =
    aba === 'fornecedores' || aba === 'melhor' || aba === 'modelo' || ehLenteDePreco(aba)
  // Busca vale em toda lente que LISTA coisa; o "Só o que importa × Tudo" vale
  // onde existe estado (item, fornecedor, categoria) — na frota, quem manda é o
  // período, não faz sentido dizer que um caminhão é "neutro".
  const temBusca =
    ehLenteDePreco(aba) || aba === 'fornecedores' || aba === 'melhor' || aba === 'trocas'
  const temModo = ehLenteDePreco(aba) || aba === 'fornecedores' || aba === 'melhor'
  const temFiltroAtivo =
    !!fornecedorFiltro ||
    !!categoriaFiltro ||
    !!busca ||
    (ehLenteDePreco(aba) ? periodoPreco !== 'tudo' : periodo !== 90)

  // Quem dá pra comparar com o 1º fornecedor escolhido (o servidor conta os
  // itens em comum); sem escolha, a lista inteira.
  const comparaveisComA = (comparacao?.disponiveis ?? []).filter(
    (f) => f.cnpj !== fornA && (f.itens_em_comum ?? 0) > 0,
  )
  const opcoesB = !fornA
    ? []
    : verTodosB
      ? (comparacao?.disponiveis ?? []).filter((f) => f.cnpj !== fornA)
      : comparaveisComA

  return (
    <div className="animate-fade-in space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight text-[var(--texto)]">
            <Eye weight="duotone" /> Custo — O Olho
          </h1>
          <p className="mt-1 text-sm text-[var(--texto-2)]">
            O sistema aprende o preço de cada item pelas suas notas e aponta onde dá pra economizar, o que
            mudou de preço e para onde o dinheiro está indo. Ele só mostra — quem decide é você.
          </p>
        </div>
        <SinoCusto
          alertas={alertas}
          aberto={sinoAberto}
          onAlternar={() => setSinoAberto((v) => !v)}
          onAbrirProduto={(chave) => {
            setSinoAberto(false)
            setProdutoAberto(chave)
          }}
        />
      </div>

      {isError && (
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {(error as Error).message}
        </div>
      )}

      {/* Painel de estado (só nas lentes de análise; as áreas embutidas têm o seu) */}
      {!ehAreaEmbutida && (
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {isLoading || !estado ? (
          Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-24 rounded-3xl" />)
        ) : (
          <>
            <Tile rotulo="Itens acompanhados" valor={String(estado.itens_total)} />
            <Tile rotulo="Produtos rastreados" valor={String(estado.produtos)} />
            <Tile rotulo="Dá pra comparar" valor={String(estado.produtos_comparaveis)} />
            <Tile rotulo="Fornecedores" valor={String(estado.fornecedores)} />
          </>
        )}
      </div>
      )}

      {/* Aviso de backfill pendente (dá propósito ao "Reconstruir histórico") */}
      {!ehAreaEmbutida && estado && estado.pendentes_backfill > 0 && (
        <div className="rounded-3xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-800">
          Ainda faltam <strong>{estado.pendentes_backfill}</strong> nota(s) entrarem na comparação. Rode o{' '}
          <strong>“<ArrowsClockwise className="inline align-[-0.15em]" /> Reconstruir histórico de custo”</strong> em Configurações → Controle de custo pra ler
          os XMLs antigos e completar o NCM de cada item.
        </div>
      )}

      {/* Placar */}
      {!ehAreaEmbutida && placar && (placar.economia_anual > 0 || placar.impacto_anual > 0) && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {placar.economia_anual > 0 && (
            <div className="rounded-3xl bg-green-50 p-5 text-center">
              <p className="text-sm text-green-700">Economia possível trocando pro mais barato (ano)</p>
              <p className="text-3xl font-bold text-green-700">{reais(placar.economia_anual)}</p>
              <p className="mt-1 text-xs text-green-600">{placar.oportunidades} oportunidade(s)</p>
            </div>
          )}
          {placar.impacto_anual > 0 && (
            <div className="rounded-3xl bg-red-50 p-5 text-center">
              <p className="text-sm text-red-700">Aumentos que já entraram (custo no ano)</p>
              <p className="text-3xl font-bold text-red-700">{reais(placar.impacto_anual)}</p>
              <p className="mt-1 text-xs text-red-600">{placar.produtos_subindo} produto(s) subindo</p>
            </div>
          )}
        </div>
      )}

      {/* Grupo (a pergunta) */}
      <div className="flex flex-wrap gap-1 rounded-3xl bg-[var(--fundo-sutil-2)] p-1">
        {GRUPOS.map((g) => (
          <button
            key={g.valor}
            type="button"
            onClick={() => setAba(g.lentes[0].valor)}
            title={g.pergunta}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium transition-colors ${
              grupo === g.valor
                ? 'bg-[var(--fundo-elevado)] text-[var(--texto)] shadow-sm'
                : 'text-[var(--texto-2)] hover:text-[var(--texto)]'
            }`}
          >
            <g.Icone size={17} weight={grupo === g.valor ? 'fill' : 'regular'} />
            {g.label}
          </button>
        ))}
      </div>

      {/* Áreas embutidas: renderiza a tela inteira (Itens / Veículos) dentro do
          Custo, sem a barra de controle de custo. As rotas próprias seguem
          existindo pra deep-link; aqui é só o mesmo componente incorporado. */}
      {aba === 'itens' && <ItensCanonicos />}
      {aba === 'veiculos' && <Veiculos />}

      {/* Sub-lentes do grupo (só aparece quando o grupo tem mais de uma) */}
      {!ehAreaEmbutida && grupoAtual.lentes.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          {grupoAtual.lentes.map((l) => (
            <button
              key={l.valor}
              type="button"
              onClick={() => setAba(l.valor)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors ${
                aba === l.valor
                  ? 'border-blue-300 bg-blue-50 text-blue-700'
                  : 'border-[var(--separador)] bg-[var(--fundo-elevado)] text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil-2)]'
              }`}
            >
              <l.Icone size={15} weight={aba === l.valor ? 'fill' : 'regular'} />
              {l.label}
            </button>
          ))}
          <span className="text-xs text-[var(--texto-3)]">{grupoAtual.pergunta}</span>
        </div>
      )}

      {/* Barra de CONTROLE, igual em toda lente: busca, período, fornecedor,
          categoria, e o alternador "Só o que importa × Tudo". */}
      {(mostraPeriodo || mostraFiltroForn || temBusca) && (
        <div className="flex flex-wrap items-center gap-2">
          {temBusca && (
            <div className="relative min-w-56 flex-1">
              <MagnifyingGlass
                size={16}
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--texto-3)]"
              />
              <input
                type="search"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar produto, código, nº de peça ou fornecedor…"
                aria-label="Buscar nesta lente"
                className="h-11 w-full rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] pl-10 pr-4 text-sm text-[var(--texto-medio)] shadow-sm outline-none placeholder:text-[var(--texto-3)] focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
              />
            </div>
          )}

          {temModo && (
            <div className="inline-flex rounded-full bg-[var(--fundo-sutil-2)] p-1">
              {([
                { valor: 'importa' as const, label: 'Só o que importa' },
                { valor: 'tudo' as const, label: 'Tudo' },
              ]).map((m) => (
                <button
                  key={m.valor}
                  type="button"
                  onClick={() => setModo(m.valor)}
                  title={
                    m.valor === 'tudo'
                      ? 'Mostra também o que foi analisado e não deu em nada (neutro, sem comparação, histórico curto)'
                      : 'Mostra só o que pede uma ação sua'
                  }
                  className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
                    modo === m.valor
                      ? 'bg-[var(--fundo-elevado)] text-[var(--texto)] shadow-sm'
                      : 'text-[var(--texto-2)] hover:text-[var(--texto)]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          )}

          {mostraPeriodo && (
            <div className="inline-flex rounded-full bg-[var(--fundo-sutil-2)] p-1">
              {PERIODOS_VEIC.map((p) => (
                <button
                  key={String(p.valor)}
                  type="button"
                  onClick={() =>
                    setCustoFiltro(
                      ehLenteDePreco(aba) ? 'custoPeriodoPreco' : 'custoPeriodo',
                      p.valor,
                    )
                  }
                  className={`rounded-full px-3.5 py-1 text-sm font-medium transition-colors ${
                    periodoAtivo === p.valor
                      ? 'bg-[var(--fundo-elevado)] text-[var(--texto)] shadow-sm'
                      : 'text-[var(--texto-2)] hover:text-[var(--texto)]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}

          {mostraFiltroForn && (
            <SelectBonito
              rotulo="Filtrar por fornecedor"
              valor={fornecedorFiltro}
              aoMudar={(v) => setCustoFiltro('custoFornecedor', v)}
              opcoes={[
                { valor: '', label: 'Todos os fornecedores' },
                ...(comparacao?.disponiveis ?? []).map((f) => ({ valor: f.cnpj, label: f.nome })),
              ]}
            />
          )}

          {mostraFiltroCategoria && (
            <SelectBonito
              rotulo="Filtrar por categoria de peça"
              valor={categoriaFiltro}
              aoMudar={(v) => setCustoFiltro('custoCategoria', v)}
              opcoes={[
                { valor: '', label: 'Todas as categorias' },
                ...(categorias ?? []).map((cat) => ({ valor: cat.categoria, label: cat.categoria })),
              ]}
            />
          )}

          {temFiltroAtivo && (
            <button
              type="button"
              onClick={limparFiltrosCusto}
              className="rounded-full px-3 py-1 text-sm font-medium text-[var(--texto-2)] hover:text-[var(--texto)]"
            >
              <X className="inline align-[-0.15em]" /> Limpar filtros
            </button>
          )}
        </div>
      )}

      {/* ---------------- VISÃO GERAL ---------------- */}
      {aba === 'geral' &&
        (carregandoSerie || !serie ? (
          <div className="skeleton h-72 rounded-3xl" />
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Tile rotulo="Gasto nos 12 meses" valor={reais(serie.total_periodo)} />
              <Tile
                rotulo="Direção do gasto"
                valor={
                  serie.tendencia === 'subindo'
                    ? '▲ subindo'
                    : serie.tendencia === 'caindo'
                      ? '▼ caindo'
                      : serie.tendencia === 'estavel'
                        ? 'estável'
                        : '—'
                }
                cor={
                  serie.tendencia === 'subindo'
                    ? 'text-red-600'
                    : serie.tendencia === 'caindo'
                      ? 'text-green-600'
                      : undefined
                }
              />
              <Tile
                rotulo="Último mês vs normal"
                valor={serie.variacao_pct == null ? '—' : `${serie.variacao_pct > 0 ? '+' : ''}${serie.variacao_pct}%`}
                cor={serie.variacao_pct != null && serie.variacao_pct > 0 ? 'text-red-600' : undefined}
              />
            </div>

            <SecaoRecolhivel id="custo-geral-serie" titulo="Gasto mês a mês">
              <GraficoLinhaMeses serie={serie.serie} />
            </SecaoRecolhivel>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <SecaoRecolhivel id="custo-geral-fornecedores" titulo="Onde o dinheiro foi (fornecedor)">
                <ListaComGrafico dados={serie.top_fornecedores} rotulo="fornecedores" />
              </SecaoRecolhivel>
              <SecaoRecolhivel id="custo-geral-categoria" titulo="Por categoria de nota">
                <ListaComGrafico dados={serie.por_categoria} rotulo="categorias" cor="#0F766E" />
              </SecaoRecolhivel>
            </div>
          </div>
        ))}

      {/* ---------------- POR CATEGORIA DE PEÇA ---------------- */}
      {aba === 'categoria-gasto' &&
        (carregandoGastoCat || !gastoCat ? (
          <div className="skeleton h-72 rounded-3xl" />
        ) : (
          <GastoPorCategoria dados={gastoCat} />
        ))}

      {/* ---------------- ONDE ECONOMIZAR ---------------- */}
      {aba === 'economizar' && (
        <div className="space-y-3">
          <ResumoLente
            carregando={buscandoComparacao}
            total={comparacaoLente?.paginacao.total ?? 0}
            partes={[
              { label: 'dá pra economizar', valor: comparacaoLente?.contadores.oportunidade ?? 0 },
              { label: 'preço igual', valor: comparacaoLente?.contadores.empate ?? 0 },
              { label: 'sem comparação', valor: comparacaoLente?.contadores.sem_comparacao ?? 0 },
            ]}
            modo={modo}
          />

          {(comparacaoLente?.linhas.length ?? 0) > 0 ? (
            <>
              <Tabela
                colunas={[
                  'Produto',
                  'Fornecedores',
                  'Mais barato',
                  'Mais caro',
                  'Diferença',
                  'Economia/ano',
                  'Situação',
                ]}
              >
                {(comparacaoLente?.linhas ?? []).map((l) => (
                  <LinhaComparacao
                    key={l.chave}
                    l={l}
                    aberta={linhaAberta === l.chave}
                    onAlternar={() => setLinhaAberta(linhaAberta === l.chave ? null : l.chave)}
                    onAbrirCompras={setProdutoAberto}
                  />
                ))}
              </Tabela>
              <Paginador
                pagina={comparacaoLente?.paginacao.pagina ?? 1}
                totalPaginas={comparacaoLente?.paginacao.total_paginas ?? 1}
                total={comparacaoLente?.paginacao.total ?? 0}
                onMudar={setPagina}
                porPagina={porPaginaCusto}
                onPorPagina={setPorPaginaCusto}
                opcoesPorPagina={OPCOES_POR_PAGINA_CUSTO}
              />
            </>
          ) : (
            <div className="card p-6 text-center text-sm text-[var(--texto-2)]">
              {busca
                ? 'Nada encontrado com esse texto. Tente outro trecho do nome, do código ou do fornecedor.'
                : modo === 'tudo'
                  ? 'Ainda não há item nenhum com preço lido nas notas deste filtro.'
                  : 'Nenhuma oportunidade neste recorte. Troque pra "Tudo" pra ver o que foi comparado e empatou.'}
            </div>
          )}
        </div>
      )}

      {/* ---------------- SUBIU / MELHOROU (movimento de preço) ---------------- */}
      {(aba === 'mudou' || aba === 'melhorou') && (
        <div className="space-y-3">
          <ResumoLente
            carregando={buscandoMovimento}
            total={movimento?.paginacao.total ?? 0}
            partes={[
              {
                label: (movimento?.contadores.subiu ?? 0) === 1 ? 'subiu' : 'subiram',
                valor: movimento?.contadores.subiu ?? 0,
              },
              {
                label: (movimento?.contadores.caiu ?? 0) === 1 ? 'caiu' : 'caíram',
                valor: movimento?.contadores.caiu ?? 0,
              },
              { label: 'sem mudança', valor: movimento?.contadores.neutro ?? 0 },
              { label: 'com 1 compra só', valor: movimento?.contadores.historico_curto ?? 0 },
              {
                label: 'com código repetido',
                valor: movimento?.contadores.codigo_reutilizado ?? 0,
              },
            ]}
            modo={modo}
          />

          {(movimento?.linhas.length ?? 0) > 0 ? (
            <>
              <Tabela
                colunas={[
                  'Produto',
                  'Fornecedor',
                  'Era',
                  'Agora',
                  'Variação',
                  aba === 'melhorou' ? 'Economia/ano' : 'Impacto/ano',
                  'Situação',
                ]}
              >
                {(movimento?.linhas ?? []).map((l) => (
                  <LinhaMovimentoTabela
                    key={l.chave}
                    l={l}
                    aberta={linhaAberta === l.chave}
                    onAlternar={() => setLinhaAberta(linhaAberta === l.chave ? null : l.chave)}
                    onAbrirCompras={setProdutoAberto}
                  />
                ))}
              </Tabela>
              <Paginador
                pagina={movimento?.paginacao.pagina ?? 1}
                totalPaginas={movimento?.paginacao.total_paginas ?? 1}
                total={movimento?.paginacao.total ?? 0}
                onMudar={setPagina}
                porPagina={porPaginaCusto}
                onPorPagina={setPorPaginaCusto}
                opcoesPorPagina={OPCOES_POR_PAGINA_CUSTO}
              />
            </>
          ) : (
            <div className="card p-6 text-center text-sm text-[var(--texto-2)]">
              {busca
                ? 'Nada encontrado com esse texto.'
                : aba === 'melhorou'
                  ? 'Nenhum produto ficou mais barato neste recorte. Troque pra "Tudo" pra ver o que se manteve.'
                  : 'Nenhum produto subiu de preço neste recorte. Troque pra "Tudo" pra ver o que se manteve.'}
            </div>
          )}
        </div>
      )}

      {/* ---------------- FORNECEDORES (ranking + comparador) ---------------- */}
      {aba === 'fornecedores' && (
        <div className="space-y-5">
          {/* Comparador escolhido a dedo */}
          <SecaoRecolhivel
            id="custo-forn-comparador"
            titulo="Comparar dois fornecedores"
            subtitulo="Só compara o que os dois vendem — item a item, na mesma unidade."
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <p className="mb-1 text-xs font-medium text-[var(--texto-2)]">1º fornecedor</p>
                <SelectBonito
                  rotulo="Primeiro fornecedor"
                  classeGatilho="w-full"
                  valor={fornA}
                  aoMudar={(v) => {
                    setFornA(v)
                    setFornB('') // trocar o 1º invalida o 2º (a lista de comparáveis muda)
                  }}
                  opcoes={[
                    { valor: '', label: 'Escolha o primeiro…' },
                    ...(comparacao?.disponiveis ?? []).map((f) => ({
                      valor: f.cnpj,
                      label: `${f.nome} (${f.itens} itens)`,
                    })),
                  ]}
                />
              </div>
              <div>
                <p className="mb-1 flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--texto-2)]">
                  2º fornecedor
                  {fornA && !verTodosB && (
                    <span className="text-[var(--texto-3)]">
                      · só quem tem item em comum ({comparaveisComA.length})
                    </span>
                  )}
                  {fornA && (
                    <button
                      type="button"
                      onClick={() => setVerTodosB((v) => !v)}
                      className="font-medium text-blue-700 hover:underline"
                    >
                      {verTodosB ? 'mostrar só os comparáveis' : 'mostrar todos mesmo assim'}
                    </button>
                  )}
                </p>
                <SelectBonito
                  rotulo="Segundo fornecedor"
                  classeGatilho="w-full"
                  desabilitado={!fornA}
                  valor={fornB}
                  aoMudar={setFornB}
                  opcoes={[
                    {
                      valor: '',
                      label: fornA ? 'Escolha o segundo…' : 'Escolha o primeiro antes',
                    },
                    ...opcoesB.map((f) => ({
                      valor: f.cnpj,
                      label:
                        f.itens_em_comum != null && f.itens_em_comum > 0
                          ? `${f.nome} — ${f.itens_em_comum} em comum`
                          : `${f.nome} (nenhum item em comum)`,
                    })),
                  ]}
                />
              </div>
            </div>

            {fornA && comparaveisComA.length === 0 && (
              <p className="mt-3 rounded-2xl bg-[var(--fundo-sutil)] p-3 text-sm text-[var(--texto-2)]">
                Nenhum outro fornecedor vende algum item que este também vende — por isso não há
                dupla pra comparar. Isso costuma mudar conforme entram notas novas.
              </p>
            )}

            {comparacao?.comparacao?.mesma_empresa && fornA && fornB && (
              <div className="mt-4 rounded-2xl border border-amber-100 bg-amber-50 p-4 text-sm text-amber-800">
                Esses dois CNPJs são a <strong>mesma empresa</strong> (matriz e filial). A área Custo
                trata as unidades juntas — comparar uma com a outra não é negociação, é o mesmo
                fornecedor. Escolha outra empresa.
              </div>
            )}

            {comparacao?.comparacao?.sem_itens_em_comum &&
              !comparacao.comparacao.mesma_empresa &&
              fornA &&
              fornB && (
                <div className="mt-4 rounded-2xl border border-amber-100 bg-amber-50 p-4 text-sm text-amber-800">
                  Esses dois não têm <strong>nenhum item em comum</strong> no histórico — não dá pra
                  comparar preço sem comparar a mesma coisa. Escolha outra dupla ou espere entrar
                  mais nota.
                </div>
              )}

            {comparacao?.comparacao && !comparacao.comparacao.sem_itens_em_comum && (
              <div className="mt-4 space-y-2">
                <p className="text-sm text-[var(--texto-medio)]">
                  <strong>{comparacao.comparacao.itens_em_comum}</strong> item(ns) em comum ·{' '}
                  {comparacao.a?.nome} ganha em {comparacao.comparacao.vitorias_a} ·{' '}
                  {comparacao.b?.nome} ganha em {comparacao.comparacao.vitorias_b} · escolhendo sempre o
                  mais barato:{' '}
                  <strong className="text-green-700">{reais(comparacao.comparacao.economia_anual)}</strong>{' '}
                  no ano
                </p>
                {comparacao.comparacao.linhas.map((l) => (
                  <div
                    key={l.chave}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--fundo-sutil)] px-3 py-2 text-sm"
                  >
                    <span className="min-w-0 flex-1 truncate text-[var(--texto-medio)]">{l.descricao}</span>
                    <span
                      className={`shrink-0 ${l.vencedor === 'a' ? 'font-semibold text-green-700' : 'text-[var(--texto-medio)]'}`}
                    >
                      {reaisUn(l.preco_a, l.unidade)}
                    </span>
                    <span className="shrink-0 text-[var(--texto-3)]">×</span>
                    <span
                      className={`shrink-0 ${l.vencedor === 'b' ? 'font-semibold text-green-700' : 'text-[var(--texto-medio)]'}`}
                    >
                      {reaisUn(l.preco_b, l.unidade)}
                    </span>
                    {l.diferenca_pct > 0 && (
                      <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">
                        {l.diferenca_pct}% de diferença
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </SecaoRecolhivel>

          {/* Ranking */}
          <ResumoLente
            carregando={carregandoRanking}
            total={ranking?.paginacao.total ?? 0}
            partes={[
              {
                label: (ranking?.contadores.cobra_mais ?? 0) === 1 ? 'cobra mais' : 'cobram mais',
                valor: ranking?.contadores.cobra_mais ?? 0,
              },
              { label: 'melhor preço', valor: ranking?.contadores.melhor_preco ?? 0 },
              { label: 'sem comparação', valor: ranking?.contadores.sem_comparacao ?? 0 },
            ]}
            modo={modo}
            substantivo={{ singular: 'fornecedor', plural: 'fornecedores' }}
          />

          {carregandoRanking || !ranking ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="skeleton h-20 rounded-3xl" />
              ))}
            </div>
          ) : ranking.ranking.length > 0 ? (
            <SecaoRecolhivel
              semCard
              id="custo-forn-ranking"
              titulo={`Ranking de fornecedores (${ranking.paginacao.total})`}
              subtitulo={
                <>
                  {ranking.comparaveis} de {ranking.fornecedores} dá pra comparar · sobrepreço total{' '}
                  {reais(ranking.total_sobrepreco_anual)} por ano
                </>
              }
            >
              <div className="space-y-3">
                {ranking.ranking.map((f) => (
                  <LinhaRanking
                    key={f.cnpj}
                    f={f}
                    filtros={{ categoria: categoriaFiltro || undefined, dias: periodoAtivo }}
                  />
                ))}
              </div>
              <Paginador
                className="mt-3"
                pagina={ranking.paginacao.pagina}
                totalPaginas={ranking.paginacao.total_paginas}
                total={ranking.paginacao.total}
                onMudar={setPagina}
                rotulo={{ singular: 'fornecedor', plural: 'fornecedores' }}
                porPagina={porPaginaCusto}
                onPorPagina={setPorPaginaCusto}
                opcoesPorPagina={OPCOES_POR_PAGINA_CUSTO}
              />
            </SecaoRecolhivel>
          ) : (
            <div className="card p-6 text-center text-sm text-[var(--texto-2)]">
              {busca
                ? 'Nenhum fornecedor com esse nome nesta lente.'
                : modo === 'tudo'
                  ? 'Ainda não há itens com preço no histórico pra montar o ranking.'
                  : 'Nenhum fornecedor cobrando a mais neste recorte. Troque pra "Tudo" pra ver todos, inclusive os que estão no melhor preço.'}
            </div>
          )}
        </div>
      )}

      {/* ---------------- MELHOR POR CATEGORIA (F1) ---------------- */}
      {aba === 'melhor' && (
        <div className="space-y-3">
          <ResumoLente
            carregando={carregandoMelhor}
            total={melhorCat?.paginacao.total ?? 0}
            partes={[
              { label: 'dá pra economizar', valor: melhorCat?.contadores.com_oportunidade ?? 0 },
              { label: 'preço igual', valor: melhorCat?.contadores.empate ?? 0 },
              { label: 'sem comparação', valor: melhorCat?.contadores.sem_comparacao ?? 0 },
            ]}
            modo={modo}
            substantivo={{ singular: 'categoria', plural: 'categorias' }}
          />
          {carregandoMelhor || !melhorCat ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="skeleton h-16 rounded-3xl" />
              ))}
            </div>
          ) : melhorCat.categorias.length > 0 ? (
            <>
              <p className="text-sm text-[var(--texto-2)]">
                Para cada categoria de peça, quem entrega mais barato — comparando o{' '}
                <strong>mesmo item</strong> entre fornecedores (nunca média de coisas diferentes). Abra
                uma categoria pra ver o ranking; clique no fornecedor pra ir às notas dele.
              </p>
              {melhorCat.categorias.map((cat) => (
                <CardCategoria key={cat.categoria} cat={cat} />
              ))}
              <Paginador
                pagina={melhorCat.paginacao.pagina}
                totalPaginas={melhorCat.paginacao.total_paginas}
                total={melhorCat.paginacao.total}
                onMudar={setPagina}
                rotulo={{ singular: 'categoria', plural: 'categorias' }}
                porPagina={porPaginaCusto}
                onPorPagina={setPorPaginaCusto}
                opcoesPorPagina={OPCOES_POR_PAGINA_CUSTO}
              />
            </>
          ) : (
            <div className="card p-6 text-center text-sm text-[var(--texto-2)]">
              {busca
                ? 'Nenhuma categoria ou fornecedor com esse nome.'
                : modo === 'tudo'
                  ? 'Nenhum item caiu numa categoria ainda — confirme as categorias em Por modelo → Categorias de peça.'
                  : 'Nenhuma categoria com diferença de preço neste recorte. Troque pra "Tudo" pra ver as que foram comparadas e empataram.'}
            </div>
          )}
        </div>
      )}

      {/* ---------------- POR VEÍCULO ---------------- */}
      {aba === 'veiculo' &&
        (carregandoVeic ? (
          <div className="space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton h-20 rounded-3xl" />
            ))}
          </div>
        ) : veiculos.length > 0 ? (
          <div className="space-y-3">
            {dadosVeic && (
              <p className="text-sm text-[var(--texto-2)]">
                <strong className="text-[var(--texto-medio)]">{dadosVeic.com_custo}</strong> de {dadosVeic.frota_total}{' '}
                veículos com custo no período.
                {dadosVeic.nao_cadastrados > 0 && (
                  <span className="text-amber-700">
                    {' '}
                    {dadosVeic.nao_cadastrados} placa(s) fora do cadastro — confira na aba Veículos.
                  </span>
                )}
              </p>
            )}
            {veiculosPagina.map((v) => (
              <CardVeiculo key={v.placa} v={v} alto={limiteAlto > 0 && v.total > limiteAlto} />
            ))}
            <Paginador
              pagina={paginaVeicSegura}
              totalPaginas={totalPaginasVeic}
              total={veiculos.length}
              onMudar={setPaginaVeic}
              rotulo={{ singular: 'veículo', plural: 'veículos' }}
              porPagina={porPaginaCusto}
              onPorPagina={(v) => {
                setPorPaginaCusto(v)
                setPaginaVeic(1)
              }}
              opcoesPorPagina={OPCOES_POR_PAGINA_CUSTO}
              className="pt-1"
            />
          </div>
        ) : (
          <div className="card p-6 text-center text-sm text-[var(--texto-2)]">
            Nenhum gasto por veículo no período. As notas precisam ter placa pra entrar aqui.
          </div>
        ))}

      {/* ---------------- POR MODELO ---------------- */}
      {aba === 'modelo' && (
        <div className="space-y-4">
          {carregandoModelos || !modelos ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="skeleton h-28 rounded-3xl" />
              ))}
            </div>
          ) : modelos.modelos.length > 0 ? (
            <>
              <p className="text-sm text-[var(--texto-2)]">
                {modelos.modelos.length} modelo(s) com gasto no período, de {modelos.veiculos_na_frota}{' '}
                veículos cadastrados. Total: <strong className="text-[var(--texto-medio)]">{reais(modelos.total)}</strong>.
                O número comparável entre modelos é o <strong>gasto por veículo</strong>.
              </p>

              {/* Placa que aparece em nota mas não existe no cadastro: esse gasto
                  sumia da tela sem avisar. Agora aparece — e dá pra ir corrigir. */}
              {modelos.sem_cadastro.quantidade > 0 && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
                  <p className="flex items-center gap-2 text-sm font-semibold text-amber-900">
                    <Warning size={16} weight="fill" />
                    {reais(modelos.sem_cadastro.total)} em {modelos.sem_cadastro.notas} nota
                    {modelos.sem_cadastro.notas === 1 ? '' : 's'} com placa fora do cadastro de
                    veículos
                  </p>
                  <p className="mt-1 text-xs text-amber-800">
                    Esse gasto não entra em nenhum modelo. Ou a placa foi digitada errada na nota, ou
                    o veículo ainda não está cadastrado. Aparece abaixo como “Placa fora do cadastro
                    de veículos”.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {modelos.sem_cadastro.placas.map((p) => (
                      <Link
                        key={p.placa}
                        to="/veiculos"
                        className="rounded-full bg-white px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
                        title={`${reais(p.total)} — abrir Veículos pra cadastrar ou corrigir`}
                      >
                        {p.placa} · {reais(p.total)}
                      </Link>
                    ))}
                  </div>
                </div>
              )}
              {modelos.modelos.map((m) => (
                <CardModelo
                  key={m.modelo}
                  m={m}
                  filtros={{ categoria: categoriaFiltro || undefined, dias: periodo }}
                  onAbrirProduto={setProdutoAberto}
                />
              ))}
            </>
          ) : (
            <div className="card p-6 text-center text-sm text-[var(--texto-2)]">
              Nenhum gasto por modelo no período. Isso depende de a nota ter placa e a placa estar no
              cadastro de Veículos.
            </div>
          )}

          {/* A tabela editável que alimenta os selos "serve entre anos" */}
          <SecaoRecolhivel
            id="custo-modelo-categorias"
            padraoFechado
            titulo={
              <span className="flex items-center gap-1.5">
                <Gear /> Categorias de peça e compatibilidade entre anos
              </span>
            }
            subtitulo="O sistema sugere pela descrição; você confirma o que serve entre anos."
          >
            <CategoriasPeca />
          </SecaoRecolhivel>
        </div>
      )}

      {/* ---------------- TROCAS ANTES DA HORA (Etapa 9) ---------------- */}
      {aba === 'trocas' && (
        <div className="space-y-3">
          <div className="rounded-3xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-800">
            Aqui aparece a <strong>peça essencial</strong> que foi comprada de novo pro{' '}
            <strong>mesmo caminhão</strong> antes do intervalo esperado. Pode ser peça que falhou,
            serviço refeito, placa errada na nota ou nota duplicada — o sistema só aponta. O intervalo
            de cada tipo de peça você ajusta em <strong>Por modelo → Categorias de peça</strong>.
          </div>

          {carregandoTrocas || !trocas ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="skeleton h-28 rounded-3xl" />
              ))}
            </div>
          ) : trocas.trocas.length > 0 ? (
            <>
              <p className="text-sm text-[var(--texto-2)]">
                <strong className="text-amber-700">{trocas.total}</strong> repetição(ões) no período ·{' '}
                {reais(trocas.custo_repeticoes)} nas compras repetidas · vigiando{' '}
                {trocas.pecas_vigiadas} peça(s) essencial(is) em {trocas.placas_vigiadas} placa(s).
              </p>
              {trocas.trocas.map((t, i) => (
                <CardTroca key={`${t.placa}-${t.produto}-${i}`} t={t} />
              ))}
              <Paginador
                pagina={trocas.paginacao.pagina}
                totalPaginas={trocas.paginacao.total_paginas}
                total={trocas.paginacao.total}
                onMudar={setPagina}
                rotulo={{ singular: 'troca', plural: 'trocas' }}
                porPagina={porPaginaCusto}
                onPorPagina={setPorPaginaCusto}
                opcoesPorPagina={OPCOES_POR_PAGINA_CUSTO}
              />
            </>
          ) : (
            <div className="card p-6 text-center text-sm text-[var(--texto-2)]">
              {trocas.compras_vigiadas === 0 ? (
                <>
                  Nenhuma peça essencial sendo vigiada ainda. Pra isso funcionar, a nota precisa ter{' '}
                  <strong>uma placa só</strong> e o item precisa cair numa categoria marcada como{' '}
                  <strong>essencial</strong> com intervalo de dias (veja em Por modelo → Categorias de
                  peça).
                </>
              ) : (
                <>
                  Nenhuma troca antes da hora no período. Estou vigiando {trocas.pecas_vigiadas} peça(s)
                  em {trocas.placas_vigiadas} placa(s).
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Drill-down: as compras do produto escolhido */}
      {produtoAberto && (
        <ModalProdutoCusto chave={produtoAberto} onFechar={() => setProdutoAberto(null)} />
      )}
    </div>
  )
}
