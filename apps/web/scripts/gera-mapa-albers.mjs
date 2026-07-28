// Gera o asset do mapa do Brasil em projeção ALBERS CÔNICA EQUIVALENTE (a que o
// IBGE usa pro Brasil: lon_0=-54, lat_0=-12, paralelos-padrão -2 e -22).
//
// Entrada: o asset ANTIGO (equiretangular linear), que é reversível —
//   lng = x/20 - 74 ; lat = 5.5 - y/20
// Assim não preciso baixar GeoJSON de novo: reprojeto o que já está no repo.
//
// De quebra: (1) joga fora ilhota irrelevante (SP tinha 60 anéis, quase todos
// lixo de 1 pixel), (2) simplifica por Douglas–Peucker com tolerância medida em
// PIXEL do viewBox final, (3) devolve centro do rótulo e bbox de cada UF (pro
// zoom-no-estado e pra sigla escrita no mapa).
import fs from 'node:fs'

// ATENÇÃO: a entrada é o asset EQUIRETANGULAR antigo (reversível). Depois de
// gerar a versão Albers, rodar de novo em cima da SAÍDA não funciona — a
// inversa aqui embaixo é a do formato antigo. Guarde uma cópia do antigo se
// precisar regerar (ou troque a inversa por Albers-inversa).
const ENTRADA = process.argv[2] ?? 'src/lib/mapa-brasil-equiretangular.ts'
const SAIDA = process.argv[3] ?? 'src/lib/mapa-brasil.ts'

const LARGURA_ALVO = 1000
const MARGEM = 8 // px de folga em volta do país
const TOL_MAX = 0.35 // erro máximo da simplificação (estado grande), em px do viewBox
const TOL_MIN = 0.05 // estado pequeno (DF!) quase não simplifica
const AREA_MINIMA_RELATIVA = 0.0015 // anel menor que isso (vs o maior da UF) sai

/** Tolerância proporcional ao tamanho do anel: o mesmo erro absoluto que é
 *  invisível no Amazonas apaga o Distrito Federal. */
function toleranciaDoAnel(pontos) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [x, y] of pontos) {
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  const tamanho = Math.max(x1 - x0, y1 - y0)
  return Math.max(TOL_MIN, Math.min(TOL_MAX, tamanho / 400))
}

const NOMES = {
  AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia',
  CE: 'Ceará', DF: 'Distrito Federal', ES: 'Espírito Santo', GO: 'Goiás',
  MA: 'Maranhão', MT: 'Mato Grosso', MS: 'Mato Grosso do Sul',
  MG: 'Minas Gerais', PA: 'Pará', PB: 'Paraíba', PR: 'Paraná',
  PE: 'Pernambuco', PI: 'Piauí', RJ: 'Rio de Janeiro',
  RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul', RO: 'Rondônia',
  RR: 'Roraima', SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe',
  TO: 'Tocantins',
}

// ---------- Albers cônica equivalente (esfera unitária — é pra desenhar) ----------
const RAD = Math.PI / 180
const LAT0 = -12 * RAD, LON0 = -54 * RAD, LAT1 = -2 * RAD, LAT2 = -22 * RAD
const N = (Math.sin(LAT1) + Math.sin(LAT2)) / 2
const C = Math.cos(LAT1) ** 2 + 2 * N * Math.sin(LAT1)
const RHO0 = Math.sqrt(C - 2 * N * Math.sin(LAT0)) / N

function albers(lat, lng) {
  const phi = lat * RAD, lam = lng * RAD
  const rho = Math.sqrt(C - 2 * N * Math.sin(phi)) / N
  const theta = N * (lam - LON0)
  return [rho * Math.sin(theta), RHO0 - rho * Math.cos(theta)] // y já cresce pro SUL
}

// ---------- Douglas–Peucker ----------
function distPontoSegmento([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay
  const len2 = dx * dx + dy * dy
  if (len2 === 0) return Math.hypot(px - ax, py - ay)
  let t = ((px - ax) * dx + (py - ay) * dy) / len2
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

function simplifica(pontos, tol) {
  if (pontos.length < 3) return pontos
  let pior = 0, idx = 0
  for (let i = 1; i < pontos.length - 1; i++) {
    const d = distPontoSegmento(pontos[i], pontos[0], pontos[pontos.length - 1])
    if (d > pior) { pior = d; idx = i }
  }
  if (pior <= tol) return [pontos[0], pontos[pontos.length - 1]]
  const esq = simplifica(pontos.slice(0, idx + 1), tol)
  const dir = simplifica(pontos.slice(idx), tol)
  return [...esq.slice(0, -1), ...dir]
}

function areaAnel(pontos) {
  let s = 0
  for (let i = 0, j = pontos.length - 1; i < pontos.length; j = i++) {
    s += pontos[j][0] * pontos[i][1] - pontos[i][0] * pontos[j][1]
  }
  return Math.abs(s / 2)
}

/** Centróide (média ponderada por área) do anel. */
function centroAnel(pontos) {
  let a = 0, cx = 0, cy = 0
  for (let i = 0, j = pontos.length - 1; i < pontos.length; j = i++) {
    const f = pontos[j][0] * pontos[i][1] - pontos[i][0] * pontos[j][1]
    a += f
    cx += (pontos[j][0] + pontos[i][0]) * f
    cy += (pontos[j][1] + pontos[i][1]) * f
  }
  a *= 0.5
  if (a === 0) return pontos[0]
  return [cx / (6 * a), cy / (6 * a)]
}

// ---------- 1. lê o asset antigo ----------
const src = fs.readFileSync(ENTRADA, 'utf8')
const bloco = src.match(/export const UF_PATHS[^=]*=\s*(\[[\s\S]*?\]);?\s*$/)
if (!bloco) throw new Error('não achei UF_PATHS no asset atual')
const antigos = JSON.parse(bloco[1])
if (antigos.length !== 27) throw new Error('esperava 27 UFs, achei ' + antigos.length)

// ---------- 2. path -> anéis em lat/lng -> Albers ----------
const estados = antigos.map(({ uf, d }) => {
  const aneisTexto = d.split('M').filter((p) => p.trim() !== '')
  let aneis = aneisTexto.map((parte) => {
    const nums = parte.replace(/Z/g, '').trim().split(/[L\s]+/).filter((x) => x !== '')
    const pts = []
    for (let i = 0; i + 1 < nums.length; i += 2) {
      const x = Number(nums[i]), y = Number(nums[i + 1])
      const lng = x / 20 - 74
      const lat = 5.5 - y / 20
      pts.push(albers(lat, lng))
    }
    return pts
  }).filter((p) => p.length >= 3)

  const areas = aneis.map(areaAnel)
  const maior = Math.max(...areas)
  aneis = aneis.filter((_, i) => areas[i] >= maior * AREA_MINIMA_RELATIVA)
  return { uf, aneis }
})

// ---------- 3. bbox global -> transformação pro viewBox ----------
let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
for (const { aneis } of estados) {
  for (const anel of aneis) {
    for (const [x, y] of anel) {
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
}
const escala = (LARGURA_ALVO - 2 * MARGEM) / (maxX - minX)
const ALTURA = Math.round((maxY - minY) * escala + 2 * MARGEM)
const paraTela = ([x, y]) => [MARGEM + (x - minX) * escala, MARGEM + (maxY - y) * escala]

// ---------- 4. simplifica na escala da tela, monta o `d` ----------
const n1 = (v) => Math.round(v * 10) / 10
const saida = estados.map(({ uf, aneis }) => {
  const aneisTela = aneis.map((a) => {
    const tela = a.map(paraTela)
    return simplifica(tela, toleranciaDoAnel(tela))
  })
  const d = aneisTela
    .map((a) => 'M' + a.map(([x, y]) => `${n1(x)} ${n1(y)}`).join('L') + 'Z')
    .join('')
  // rótulo: centróide do MAIOR anel (o corpo do estado)
  const maiorAnel = aneisTela.reduce((m, a) => (areaAnel(a) > areaAnel(m) ? a : m), aneisTela[0])
  const [cx, cy] = centroAnel(maiorAnel)
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity
  for (const a of aneisTela) for (const [x, y] of a) {
    if (x < bx0) bx0 = x
    if (x > bx1) bx1 = x
    if (y < by0) by0 = y
    if (y > by1) by1 = y
  }
  return {
    uf,
    nome: NOMES[uf],
    d,
    cx: n1(cx),
    cy: n1(cy),
    bbox: [n1(bx0), n1(by0), n1(bx1 - bx0), n1(by1 - by0)],
    pontos: aneisTela.reduce((s, a) => s + a.length, 0),
    aneis: aneisTela.length,
  }
})

// ---------- 5. escreve o asset ----------
const linhas = saida
  .sort((a, b) => (a.uf < b.uf ? -1 : 1))
  .map((s) =>
    `  { uf: '${s.uf}', nome: '${s.nome}', cx: ${s.cx}, cy: ${s.cy}, ` +
    `bbox: [${s.bbox.join(', ')}], d: '${s.d}' },`
  )
  .join('\n')

const arquivo = `// GERADO por gera-mapa-albers.mjs — NÃO editar à mão.
//
// Malha dos 27 estados (origem: GeoJSON público do IBGE via
// giuliano-macedo/geodata-br-states) reprojetada em **ALBERS CÔNICA
// EQUIVALENTE**, a projeção que o IBGE usa pro Brasil (lon_0 = -54,
// lat_0 = -12, paralelos-padrão -2 e -22, SIRGAS 2000). A versão anterior era
// equiretangular linear, que estica o país no sentido leste-oeste e deixa o Sul
// achatado — em Albers a silhueta fica com a forma que todo mundo reconhece e
// área de estado vira comparável.
//
// Use SEMPRE projetarMapa() pra plotar ponto (lat/lng) no mesmo espaço dos
// paths — a matemática aqui embaixo é a MESMA usada pra gerar o \`d\`.
export const MAPA_LARGURA = ${LARGURA_ALVO}
export const MAPA_ALTURA = ${ALTURA}

const RAD = Math.PI / 180
const LAT0 = -12 * RAD
const LON0 = -54 * RAD
const LAT1 = -2 * RAD
const LAT2 = -22 * RAD
const N = (Math.sin(LAT1) + Math.sin(LAT2)) / 2
const C = Math.cos(LAT1) ** 2 + 2 * N * Math.sin(LAT1)
const RHO0 = Math.sqrt(C - 2 * N * Math.sin(LAT0)) / N
const ESCALA = ${escala}
const MIN_X = ${minX}
const MAX_Y = ${maxY}
const MARGEM = ${MARGEM}

/** lat/lng → [x, y] no viewBox do mapa (Albers + o mesmo enquadramento). */
export function projetarMapa(lat: number, lng: number): [number, number] {
  const phi = lat * RAD
  const rho = Math.sqrt(C - 2 * N * Math.sin(phi)) / N
  const theta = N * (lng * RAD - LON0)
  const x = rho * Math.sin(theta)
  const y = RHO0 - rho * Math.cos(theta)
  return [MARGEM + (x - MIN_X) * ESCALA, MARGEM + (MAX_Y - y) * ESCALA]
}

export interface FormaUf {
  uf: string
  /** Nome do estado (tooltip e leitor de tela). */
  nome: string
  /** Centro do MAIOR anel — âncora do rótulo/sigla. */
  cx: number
  cy: number
  /** [x, y, largura, altura] — usado pro zoom no estado. */
  bbox: [number, number, number, number]
  d: string
}

export const UF_PATHS: FormaUf[] = [
${linhas}
]
`

fs.writeFileSync(SAIDA, arquivo)
const totalPontos = saida.reduce((s, x) => s + x.pontos, 0)
const totalAneis = saida.reduce((s, x) => s + x.aneis, 0)
console.log(`OK — viewBox ${LARGURA_ALVO}x${ALTURA}, ${totalAneis} anéis, ${totalPontos} pontos`)
console.log(`asset: ${(arquivo.length / 1024).toFixed(0)} KB (antes: ${(src.length / 1024).toFixed(0)} KB)`)
console.log(saida.map((s) => `${s.uf} ${s.aneis}a/${s.pontos}p c=(${s.cx},${s.cy})`).join(' | '))
