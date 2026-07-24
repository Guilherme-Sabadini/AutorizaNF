// Gráficos reutilizáveis da área Custo (Recharts).
// Regra da casa: todo dinheiro chega aqui em CENTAVOS (inteiro) e só vira
// texto na hora de mostrar. Tema claro, sem legenda, eixos discretos.
import {
  ResponsiveContainer,
  LineChart,
  Line,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts'
import type { PontoMes } from '../lib/api'

/** Azul-marinho da marca (mesmo tom do tema). */
const AZUL_MARCA = '#1E3A5F'
const AMBAR = '#B45309'
const VERDE = '#15803D'
const CINZA_TICK = { fontSize: 11, fill: '#6b7280' }
const ALTURA_PADRAO = 240

/** R$ cheio a partir de centavos. */
function reais(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

/** R$ curtinho pro eixo Y: "R$ 850", "R$ 12 mil", "R$ 1,2 mi". */
function reaisCompacto(centavos: number): string {
  const valor = centavos / 100
  const negativo = valor < 0
  const abs = Math.abs(valor)
  let texto: string
  if (abs >= 1_000_000) {
    texto = `R$ ${(abs / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`
  } else if (abs >= 1_000) {
    texto = `R$ ${(abs / 1_000).toLocaleString('pt-BR', { maximumFractionDigits: abs >= 10_000 ? 0 : 1 })} mil`
  } else {
    texto = `R$ ${abs.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`
  }
  return negativo ? `-${texto}` : texto
}

const MESES_CURTOS = [
  'jan',
  'fev',
  'mar',
  'abr',
  'mai',
  'jun',
  'jul',
  'ago',
  'set',
  'out',
  'nov',
  'dez',
]

/** "2026-07" -> "jul/26". Se vier algo estranho, devolve como está. */
function mesCurto(mes: string): string {
  const partes = mes.split('-')
  if (partes.length < 2) return mes
  const ano = partes[0]
  const indice = Number(partes[1]) - 1
  const nome = MESES_CURTOS[indice]
  if (!nome || ano.length < 4) return mes
  return `${nome}/${ano.slice(2)}`
}

/** "2026-07-14" (ou ISO com hora) -> "14/07". */
function dataCurta(data: string): string {
  const so = data.slice(0, 10).split('-')
  if (so.length < 3) return data
  return `${so[2]}/${so[1]}`
}

function SemDados({ altura }: { altura: number }) {
  return (
    <div
      className="flex items-center justify-center text-sm text-[var(--texto-2)]"
      style={{ height: altura }}
    >
      Sem dados para o gráfico ainda.
    </div>
  )
}

/** Formato que o Recharts entrega pro tooltip (só o que a gente usa). */
interface PropsTooltip<T> {
  active?: boolean
  payload?: { payload?: T }[]
}

function CaixaTooltip({ titulo, linhas }: { titulo: string; linhas: string[] }) {
  return (
    <div className="rounded-2xl border border-[var(--separador)]/70 bg-[var(--fundo-elevado)] px-3 py-2 shadow-lg">
      <p className="text-xs font-medium text-[var(--texto-2)]">{titulo}</p>
      {linhas.map((l, i) => (
        <p key={i} className="mt-0.5 text-sm font-semibold text-[var(--texto)]">
          {l}
        </p>
      ))}
    </div>
  )
}

// ---------- 1) Linha do gasto mês a mês ----------

function TooltipMeses({ active, payload }: PropsTooltip<PontoMes>) {
  const ponto = payload?.[0]?.payload
  if (!active || !ponto) return null
  return (
    <CaixaTooltip
      titulo={mesCurto(ponto.mes)}
      linhas={[reais(ponto.total), `${ponto.notas} nota${ponto.notas === 1 ? '' : 's'}`]}
    />
  )
}

/** Curva do gasto por mês (área suave + linha azul-marinho). */
export function GraficoLinhaMeses({
  serie,
  altura = ALTURA_PADRAO,
}: {
  serie: PontoMes[]
  altura?: number
}) {
  if (serie.length === 0) return <SemDados altura={altura} />
  return (
    <ResponsiveContainer width="100%" height={altura}>
      <AreaChart data={serie} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="gradienteCusto" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={AZUL_MARCA} stopOpacity={0.22} />
            <stop offset="100%" stopColor={AZUL_MARCA} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false} />
        <XAxis
          dataKey="mes"
          tickFormatter={mesCurto}
          tick={CINZA_TICK}
          tickLine={false}
          axisLine={false}
        />
        <YAxis
          tickFormatter={reaisCompacto}
          tick={CINZA_TICK}
          tickLine={false}
          axisLine={false}
          width={72}
        />
        <Tooltip content={<TooltipMeses />} cursor={{ stroke: '#cbd5e1', strokeDasharray: '3 3' }} />
        <Area
          type="monotone"
          dataKey="total"
          stroke={AZUL_MARCA}
          strokeWidth={2}
          fill="url(#gradienteCusto)"
          dot={false}
          activeDot={{ r: 4, fill: AZUL_MARCA }}
        />
      </AreaChart>
    </ResponsiveContainer>
  )
}

// ---------- 2) Barras horizontais (ranking) ----------

interface LinhaRanking {
  nome: string
  total: number
}

/** Corta nomes longos pra caber no eixo. */
function nomeCurto(nome: string, limite = 28): string {
  const limpo = nome.trim()
  return limpo.length > limite ? `${limpo.slice(0, limite - 1)}…` : limpo
}

function TooltipRanking({ active, payload }: PropsTooltip<LinhaRanking>) {
  const item = payload?.[0]?.payload
  if (!active || !item) return null
  return <CaixaTooltip titulo={item.nome} linhas={[reais(item.total)]} />
}

/** Ranking (top fornecedores, por categoria…) em barras deitadas. */
export function GraficoBarrasHorizontais({
  dados,
  altura = ALTURA_PADRAO,
  cor = AZUL_MARCA,
}: {
  dados: LinhaRanking[]
  altura?: number
  cor?: string
}) {
  if (dados.length === 0) return <SemDados altura={altura} />
  return (
    <ResponsiveContainer width="100%" height={altura}>
      <BarChart data={dados} layout="vertical" margin={{ top: 4, right: 16, left: 0, bottom: 4 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} />
        <XAxis
          type="number"
          tickFormatter={reaisCompacto}
          tick={CINZA_TICK}
          tickLine={false}
          axisLine={false}
        />
        <YAxis
          type="category"
          dataKey="nome"
          tickFormatter={(nome: string) => nomeCurto(nome)}
          tick={CINZA_TICK}
          tickLine={false}
          axisLine={false}
          width={170}
        />
        <Tooltip content={<TooltipRanking />} cursor={{ fill: 'rgba(148,163,184,0.12)' }} />
        <Bar dataKey="total" fill={cor} radius={[0, 8, 8, 0]} maxBarSize={22} />
      </BarChart>
    </ResponsiveContainer>
  )
}

// ---------- 3) Preço unitário de um produto no tempo ----------

interface PontoPreco {
  data: string
  preco: number
}

function TooltipPreco({
  active,
  payload,
  unidade,
}: PropsTooltip<PontoPreco> & { unidade: string | null }) {
  const ponto = payload?.[0]?.payload
  if (!active || !ponto) return null
  const preco = reais(Math.round(ponto.preco))
  return (
    <CaixaTooltip
      titulo={dataCurta(ponto.data)}
      linhas={[unidade ? `${preco}/${unidade}` : preco]}
    />
  )
}

/** Preço unitário ao longo do tempo (drill-down de um produto).
 *  Âmbar quando terminou mais caro do que começou; verde quando barateou. */
export function GraficoSerieProduto({
  serie,
  unidade,
  altura = ALTURA_PADRAO,
}: {
  serie: PontoPreco[]
  unidade: string | null
  altura?: number
}) {
  if (serie.length === 0) return <SemDados altura={altura} />
  const primeiro = serie[0].preco
  const ultimo = serie[serie.length - 1].preco
  const cor = ultimo > primeiro ? AMBAR : ultimo < primeiro ? VERDE : AZUL_MARCA

  return (
    <ResponsiveContainer width="100%" height={altura}>
      <LineChart data={serie} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false} />
        <XAxis
          dataKey="data"
          tickFormatter={dataCurta}
          tick={CINZA_TICK}
          tickLine={false}
          axisLine={false}
        />
        <YAxis
          tickFormatter={reaisCompacto}
          tick={CINZA_TICK}
          tickLine={false}
          axisLine={false}
          width={72}
        />
        <Tooltip
          content={<TooltipPreco unidade={unidade} />}
          cursor={{ stroke: '#cbd5e1', strokeDasharray: '3 3' }}
        />
        <Line
          type="monotone"
          dataKey="preco"
          stroke={cor}
          strokeWidth={2}
          dot={{ r: 3, fill: cor, strokeWidth: 0 }}
          activeDot={{ r: 5, fill: cor }}
        />
      </LineChart>
    </ResponsiveContainer>
  )
}
