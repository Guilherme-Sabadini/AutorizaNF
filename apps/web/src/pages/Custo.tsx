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
import Paginador, { OPCOES_POR_PAGINA_CUSTO } from '../components/Paginador'
import type {
  CustoModelo,
  CustoVeiculo,
  MudancaPreco,
  OportunidadeEconomia,
  PeriodoVeiculo,
  RankingFornecedor,
  TrocaPrecipitada,
} from '../lib/api'
import {
  usePainelCusto,
  useCustoVeiculos,
  useSerieCusto,
  useRankingCusto,
  useCustoModelos,
  useCompararFornecedoresCusto,
  useTrocasPrecipitadas,
} from '../hooks/queries'
import { GraficoLinhaMeses, GraficoBarrasHorizontais } from '../components/GraficosCusto'
import ModalProdutoCusto from '../components/ModalProdutoCusto'
import CategoriasPeca from '../components/CategoriasPeca'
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
      <p className="text-xs uppercase tracking-wide text-gray-500">{rotulo}</p>
      <p className={`mt-1 text-2xl font-semibold tracking-tight ${cor ?? 'text-gray-900'}`}>{valor}</p>
    </div>
  )
}

/** Botão discreto que abre o "abre a conta" (todas as compras do produto). */
function BotaoCompras({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-xs font-medium text-blue-700 hover:underline"
    >
      🔍 Ver as compras
    </button>
  )
}

function CardEconomia({ o, onAbrir }: { o: OportunidadeEconomia; onAbrir: (chave: string) => void }) {
  return (
    <div className="card border border-green-200 p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-gray-900">
            {o.descricao || 'Produto'}
            {o.numero_peca && (
              <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 font-mono text-xs text-gray-500">
                nº {o.numero_peca}
              </span>
            )}
          </p>
          <p className="mt-0.5 text-xs text-gray-500">
            NCM {o.ncm}
            {o.unidade ? ` · por ${o.unidade}` : ''} ·{' '}
            {o.numero_peca ? 'mesmo item (nº de peça confirma)' : 'confira se é o mesmo item'}
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-green-100 px-2.5 py-1 text-xs font-semibold text-green-700">
          até −{o.economia_pct}%
        </span>
      </div>

      <div className="mt-3 space-y-1.5">
        {o.fornecedores.map((f, i) => {
          const barato = i === 0
          const dif = f.preco - o.mais_barato.preco
          return (
            <div
              key={f.cnpj}
              className={`flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-sm ${
                barato ? 'bg-green-50' : 'bg-gray-50'
              }`}
            >
              <span className="min-w-0 truncate text-gray-700">
                {barato && <span className="mr-1">✓</span>}
                {f.fornecedor}
                <span className="ml-1 text-xs text-gray-400">({f.descricao || '—'})</span>
              </span>
              <span className="shrink-0 font-medium text-gray-900">
                {reaisUn(f.preco, o.unidade)}
                {!barato && dif > 0 && (
                  <span className="ml-1 text-xs font-semibold text-amber-600">
                    +{Math.round((dif / o.mais_barato.preco) * 100)}%
                  </span>
                )}
              </span>
            </div>
          )
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        {o.economia_anual > 0 ? (
          <p className="text-sm text-gray-600">
            Comprando tudo no mais barato ({o.mais_barato.fornecedor}), a economia estimada é de{' '}
            <strong className="text-green-700">{reais(o.economia_anual)}</strong> no ano.
          </p>
        ) : (
          <span />
        )}
        <BotaoCompras onClick={() => onAbrir(o.chave)} />
      </div>
    </div>
  )
}

function CardMudanca({ m, onAbrir }: { m: MudancaPreco; onAbrir: (chave: string) => void }) {
  const degrau = m.classificacao === 'degrau'
  return (
    <div className="card border border-amber-200 p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-gray-900">{m.descricao || 'Produto'}</p>
          {m.fornecedor && <p className="mt-0.5 text-xs text-gray-500">{m.fornecedor}</p>}
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${
            degrau ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'
          }`}
        >
          {degrau ? '⬆ degrau' : 'pico'} +{m.variacao_pct}%
        </span>
      </div>

      <p className="mt-2 text-sm text-gray-600">
        Era {reaisUn(m.preco_anterior, m.unidade)} → agora{' '}
        <strong className="text-gray-900">{reaisUn(m.preco_atual, m.unidade)}</strong>
        {degrau ? ' (subiu e ficou)' : ' (susto pontual — confira se veio pra ficar)'}
      </p>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        {m.impacto_anual > 0 ? (
          <p className="text-sm text-red-700">
            Se ficar nesse preço, custa <strong>{reais(m.impacto_anual)}</strong> a mais em 12 meses.
          </p>
        ) : (
          <span />
        )}
        <BotaoCompras onClick={() => onAbrir(m.chave)} />
      </div>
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
    <div className={`card border p-5 ${alto ? 'border-red-200' : 'border-gray-200/70'}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono font-semibold tracking-wide text-gray-900">
            {v.placa}
            {!v.cadastrado && (
              <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 font-sans text-xs font-medium text-amber-700">
                não cadastrado
              </span>
            )}
          </p>
          <p className="mt-0.5 truncate text-xs text-gray-500">
            {[v.marca_modelo, v.tipo, v.ano_modelo].filter(Boolean).join(' · ') ||
              (v.cadastrado ? '' : 'placa fora da frota')}
            {v.marca_modelo || v.tipo || v.ano_modelo ? ' · ' : ''}
            {v.notas} nota{v.notas === 1 ? '' : 's'}
          </p>
        </div>
        <div className="text-right">
          <p className="text-lg font-semibold text-gray-900">{reais(v.total)}</p>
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
            ⬆ subindo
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
        <div className="mt-3 space-y-1.5 border-t border-gray-100 pt-3">
          {v.top_itens.map((it, i) => (
            <div key={i} className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 truncate text-gray-700">{it.descricao}</span>
              <span className="shrink-0 font-medium text-gray-900">{reais(it.total)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** Um modelo da frota: gasto total, média por veículo e o que servia entre anos. */
function CardModelo({ m }: { m: CustoModelo }) {
  const [aberto, setAberto] = useState(false)
  const anos = m.anos.length > 0 ? `${m.anos[0]}–${m.anos[m.anos.length - 1]}` : '—'
  return (
    <div className="card border border-gray-200/70 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-gray-900">{m.rotulo}</p>
          <p className="mt-0.5 text-xs text-gray-500">
            {[m.tipo, `anos ${anos}`].filter(Boolean).join(' · ')} · {m.veiculos_com_gasto} de{' '}
            {m.veiculos} veículo{m.veiculos === 1 ? '' : 's'} com gasto · {m.notas} nota
            {m.notas === 1 ? '' : 's'}
          </p>
        </div>
        <div className="text-right">
          <p className="text-lg font-semibold text-gray-900">{reais(m.total)}</p>
          <p className="text-xs text-gray-500">{reais(m.media_por_veiculo)} por veículo</p>
        </div>
      </div>

      {m.top_itens.length > 0 && (
        <div className="mt-3 space-y-1.5 border-t border-gray-100 pt-3">
          {m.top_itens.map((it, i) => (
            <div key={i} className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 truncate text-gray-700">
                {it.descricao}
                {it.categoria && (
                  <span
                    className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      it.compativel_entre_anos
                        ? 'bg-green-100 text-green-700'
                        : 'bg-gray-100 text-gray-600'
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
              <span className="shrink-0 font-medium text-gray-900">{reais(it.total)}</span>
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
            <div className="mt-2 space-y-1 border-t border-gray-100 pt-2">
              {m.placas.map((p) => (
                <div key={p.placa} className="flex items-center justify-between gap-3 text-sm">
                  <span className="font-mono text-gray-700">
                    {p.placa}
                    {p.ano_modelo && (
                      <span className="ml-2 font-sans text-xs text-gray-400">{p.ano_modelo}</span>
                    )}
                  </span>
                  <span className="shrink-0 font-medium text-gray-900">{reais(p.total)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** Linha do ranking de fornecedores. */
function LinhaRanking({ f }: { f: RankingFornecedor }) {
  const caro = f.indice_preco != null && f.indice_preco > 105
  return (
    <div className="card flex flex-wrap items-center justify-between gap-3 border border-gray-200/70 p-4">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-gray-900">{f.fornecedor}</p>
        <p className="mt-0.5 text-xs text-gray-500">
          {reais(f.gasto_total)} em compras · {f.produtos} produto{f.produtos === 1 ? '' : 's'}
          {f.produtos_comparados > 0 && (
            <>
              {' '}
              · {f.produtos_comparados} dá pra comparar (mais barato em {f.vezes_mais_barato}, mais caro
              em {f.vezes_mais_caro})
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
            <p className="text-[11px] text-gray-500">a mais por ano</p>
          </div>
        )}
      </div>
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
          <p className="font-medium text-gray-900">
            {t.descricao}
            <span className="ml-2 font-mono text-sm text-gray-500">{t.placa}</span>
          </p>
          <p className="mt-0.5 text-xs text-gray-500">
            {t.categoria}
            {!t.categoria_confirmada && (
              <span
                className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-[11px] text-gray-600"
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

      <p className="mt-2 text-sm text-gray-600">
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

type Aba = 'geral' | 'economizar' | 'mudou' | 'fornecedores' | 'veiculo' | 'modelo' | 'trocas'

const ABAS: { valor: Aba; label: string }[] = [
  { valor: 'geral', label: '📊 Visão geral' },
  { valor: 'economizar', label: '💰 Onde economizar' },
  { valor: 'mudou', label: '📈 O que mudou' },
  { valor: 'fornecedores', label: '🏷️ Fornecedores' },
  { valor: 'veiculo', label: '🚚 Por veículo' },
  { valor: 'modelo', label: '🔧 Por modelo' },
  { valor: 'trocas', label: '⏱️ Trocas antes da hora' },
]

export default function Custo() {
  useTitulo('Custo · AutorizaNF')
  const { data, isLoading, isError, error } = usePainelCusto()
  const [aba, setAba] = useState<Aba>('geral')
  const [periodo, setPeriodo] = useState<PeriodoVeiculo>(90)
  const [produtoAberto, setProdutoAberto] = useState<string | null>(null)
  const [tabelaAberta, setTabelaAberta] = useState(false)
  const [fornA, setFornA] = useState('')
  const [fornB, setFornB] = useState('')

  const { data: dadosVeic, isLoading: carregandoVeic } = useCustoVeiculos(periodo, aba === 'veiculo')
  const { data: serie, isLoading: carregandoSerie } = useSerieCusto(12)
  const { data: ranking, isLoading: carregandoRanking } = useRankingCusto(aba === 'fornecedores')
  const { data: comparacao } = useCompararFornecedoresCusto(
    fornA || undefined,
    fornB || undefined,
    aba === 'fornecedores',
  )
  const { data: modelos, isLoading: carregandoModelos } = useCustoModelos(periodo, aba === 'modelo')
  const { data: trocas, isLoading: carregandoTrocas } = useTrocasPrecipitadas(periodo, aba === 'trocas')

  const estado = data?.estado
  const placar = data?.placar
  const economias = data?.economias ?? []
  const mudancas = data?.mudancas ?? []
  const veiculos = dadosVeic?.veiculos ?? []

  // Paginação da lente de veículos: os dados já vêm agregados numa consulta só,
  // então paginar aqui é fatiar a lista pronta (client-side).
  const porPaginaCusto = usePreferencias((s) => s.porPaginaCusto)
  const setPorPaginaCusto = usePreferencias((s) => s.setPorPaginaCusto)
  const [paginaVeic, setPaginaVeic] = useState(1)
  const totalPaginasVeic = Math.max(1, Math.ceil(veiculos.length / porPaginaCusto))
  const paginaVeicSegura = Math.min(paginaVeic, totalPaginasVeic)
  const veiculosPagina = veiculos.slice(
    (paginaVeicSegura - 1) * porPaginaCusto,
    paginaVeicSegura * porPaginaCusto,
  )
  const limiteAlto = (dadosVeic?.mediana ?? 0) * 2

  const mostraPeriodo = aba === 'veiculo' || aba === 'modelo' || aba === 'trocas'

  return (
    <div className="animate-fade-in space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-gray-900">👁️ Custo — O Olho</h1>
        <p className="mt-1 text-sm text-gray-500">
          O sistema aprende o preço de cada item pelas suas notas e aponta onde dá pra economizar, o que
          mudou de preço e para onde o dinheiro está indo. Ele só mostra — quem decide é você.
        </p>
      </div>

      {isError && (
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {(error as Error).message}
        </div>
      )}

      {/* Painel de estado */}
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

      {/* Aviso de backfill pendente (dá propósito ao "Reconstruir histórico") */}
      {estado && estado.pendentes_backfill > 0 && (
        <div className="rounded-3xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-800">
          Ainda faltam <strong>{estado.pendentes_backfill}</strong> nota(s) entrarem na comparação. Rode o{' '}
          <strong>“🔄 Reconstruir histórico de custo”</strong> em Configurações → Controle de custo pra ler
          os XMLs antigos e completar o NCM de cada item.
        </div>
      )}

      {/* Placar */}
      {placar && (placar.economia_anual > 0 || placar.impacto_anual > 0) && (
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

      {/* Abas */}
      <div className="flex flex-wrap gap-1 rounded-3xl bg-gray-100 p-1">
        {ABAS.map((a) => (
          <button
            key={a.valor}
            type="button"
            onClick={() => setAba(a.valor)}
            className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
              aba === a.valor ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'
            }`}
          >
            {a.label}
          </button>
        ))}
      </div>

      {/* Seletor de período (lentes de frota) */}
      {mostraPeriodo && (
        <div className="inline-flex rounded-full bg-gray-100 p-1">
          {PERIODOS_VEIC.map((p) => (
            <button
              key={String(p.valor)}
              type="button"
              onClick={() => setPeriodo(p.valor)}
              className={`rounded-full px-3.5 py-1 text-sm font-medium transition-colors ${
                periodo === p.valor ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'
              }`}
            >
              {p.label}
            </button>
          ))}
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
                      : 'estável'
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

            <div className="card p-5">
              <p className="mb-3 text-sm font-medium text-gray-700">Gasto mês a mês</p>
              <GraficoLinhaMeses serie={serie.serie} />
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="card p-5">
                <p className="mb-3 text-sm font-medium text-gray-700">Onde o dinheiro foi (fornecedor)</p>
                <GraficoBarrasHorizontais dados={serie.top_fornecedores} />
              </div>
              <div className="card p-5">
                <p className="mb-3 text-sm font-medium text-gray-700">Por categoria de nota</p>
                <GraficoBarrasHorizontais dados={serie.por_categoria} cor="#0F766E" />
              </div>
            </div>
          </div>
        ))}

      {/* ---------------- ONDE ECONOMIZAR ---------------- */}
      {aba === 'economizar' &&
        (isLoading ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="skeleton h-28 rounded-3xl" />
            ))}
          </div>
        ) : economias.length > 0 ? (
          <div className="space-y-3">
            {economias.map((o, i) => (
              <CardEconomia key={`${o.chave}-${i}`} o={o} onAbrir={setProdutoAberto} />
            ))}
          </div>
        ) : (
          <div className="card p-6 text-center text-sm text-gray-500">
            Nenhuma oportunidade ainda. Conforme você for comprando o <strong>mesmo item</strong> de
            fornecedores diferentes, as comparações aparecem aqui.
          </div>
        ))}

      {/* ---------------- O QUE MUDOU ---------------- */}
      {aba === 'mudou' &&
        (isLoading ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="skeleton h-28 rounded-3xl" />
            ))}
          </div>
        ) : mudancas.length > 0 ? (
          <div className="space-y-3">
            {mudancas.map((m, i) => (
              <CardMudanca key={`${m.chave}-${i}`} m={m} onAbrir={setProdutoAberto} />
            ))}
          </div>
        ) : (
          <div className="card p-6 text-center text-sm text-gray-500">
            Nenhum produto com preço subindo no histórico. Bom sinal — ou o histórico ainda é curto.
          </div>
        ))}

      {/* ---------------- FORNECEDORES (ranking + comparador) ---------------- */}
      {aba === 'fornecedores' && (
        <div className="space-y-5">
          {/* Comparador escolhido a dedo */}
          <div className="card p-5">
            <p className="text-sm font-medium text-gray-700">Comparar dois fornecedores</p>
            <p className="mt-0.5 text-xs text-gray-500">
              Só compara o que os dois vendem — item a item, na mesma unidade.
            </p>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <select className="campo" value={fornA} onChange={(e) => setFornA(e.target.value)}>
                <option value="">Escolha o primeiro…</option>
                {(comparacao?.disponiveis ?? []).map((f) => (
                  <option key={f.cnpj} value={f.cnpj}>
                    {f.nome} ({f.itens} itens)
                  </option>
                ))}
              </select>
              <select className="campo" value={fornB} onChange={(e) => setFornB(e.target.value)}>
                <option value="">Escolha o segundo…</option>
                {(comparacao?.disponiveis ?? []).map((f) => (
                  <option key={f.cnpj} value={f.cnpj}>
                    {f.nome} ({f.itens} itens)
                  </option>
                ))}
              </select>
            </div>

            {comparacao?.comparacao?.sem_itens_em_comum && fornA && fornB && (
              <div className="mt-4 rounded-2xl border border-amber-100 bg-amber-50 p-4 text-sm text-amber-800">
                Esses dois não têm <strong>nenhum item em comum</strong> no histórico — não dá pra comparar
                preço sem comparar a mesma coisa. Escolha outra dupla ou espere entrar mais nota.
              </div>
            )}

            {comparacao?.comparacao && !comparacao.comparacao.sem_itens_em_comum && (
              <div className="mt-4 space-y-2">
                <p className="text-sm text-gray-600">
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
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-gray-50 px-3 py-2 text-sm"
                  >
                    <span className="min-w-0 flex-1 truncate text-gray-700">{l.descricao}</span>
                    <span
                      className={`shrink-0 ${l.vencedor === 'a' ? 'font-semibold text-green-700' : 'text-gray-600'}`}
                    >
                      {reaisUn(l.preco_a, l.unidade)}
                    </span>
                    <span className="shrink-0 text-gray-300">×</span>
                    <span
                      className={`shrink-0 ${l.vencedor === 'b' ? 'font-semibold text-green-700' : 'text-gray-600'}`}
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
          </div>

          {/* Ranking */}
          {carregandoRanking || !ranking ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="skeleton h-20 rounded-3xl" />
              ))}
            </div>
          ) : ranking.ranking.length > 0 ? (
            <div className="space-y-3">
              <p className="text-sm text-gray-500">
                {ranking.comparaveis} de {ranking.fornecedores} fornecedores têm item que dá pra comparar.
                Somando o sobrepreço de todos:{' '}
                <strong className="text-red-700">{reais(ranking.total_sobrepreco_anual)}</strong> por ano.
              </p>
              {ranking.ranking.slice(0, 40).map((f) => (
                <LinhaRanking key={f.cnpj} f={f} />
              ))}
            </div>
          ) : (
            <div className="card p-6 text-center text-sm text-gray-500">
              Ainda não há itens com preço no histórico pra montar o ranking.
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
              <p className="text-sm text-gray-500">
                <strong className="text-gray-700">{dadosVeic.com_custo}</strong> de {dadosVeic.frota_total}{' '}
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
          <div className="card p-6 text-center text-sm text-gray-500">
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
              <p className="text-sm text-gray-500">
                {modelos.modelos.length} modelo(s) com gasto no período, de {modelos.veiculos_na_frota}{' '}
                veículos cadastrados. Total: <strong className="text-gray-700">{reais(modelos.total)}</strong>.
                O número comparável entre modelos é o <strong>gasto por veículo</strong>.
              </p>
              {modelos.modelos.map((m) => (
                <CardModelo key={m.modelo} m={m} />
              ))}
            </>
          ) : (
            <div className="card p-6 text-center text-sm text-gray-500">
              Nenhum gasto por modelo no período. Isso depende de a nota ter placa e a placa estar no
              cadastro de Veículos.
            </div>
          )}

          {/* A tabela editável que alimenta os selos "serve entre anos" */}
          <div className="card p-5">
            <button
              type="button"
              onClick={() => setTabelaAberta((x) => !x)}
              className="flex w-full items-center justify-between gap-3 text-left"
            >
              <span>
                <span className="text-sm font-medium text-gray-700">
                  ⚙️ Categorias de peça e compatibilidade entre anos
                </span>
                <span className="mt-0.5 block text-xs text-gray-500">
                  O sistema sugere pela descrição; você confirma o que serve entre anos.
                </span>
              </span>
              <span className="text-gray-400">{tabelaAberta ? '⌃' : '⌄'}</span>
            </button>
            {tabelaAberta && (
              <div className="mt-4 border-t border-gray-100 pt-4">
                <CategoriasPeca />
              </div>
            )}
          </div>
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
              <p className="text-sm text-gray-500">
                <strong className="text-amber-700">{trocas.total}</strong> repetição(ões) no período ·{' '}
                {reais(trocas.custo_repeticoes)} nas compras repetidas · vigiando{' '}
                {trocas.pecas_vigiadas} peça(s) essencial(is) em {trocas.placas_vigiadas} placa(s).
              </p>
              {trocas.trocas.map((t, i) => (
                <CardTroca key={`${t.placa}-${t.produto}-${i}`} t={t} />
              ))}
            </>
          ) : (
            <div className="card p-6 text-center text-sm text-gray-500">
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
