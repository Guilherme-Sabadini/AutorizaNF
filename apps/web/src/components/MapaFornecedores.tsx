// MAPA DOS FORNECEDORES — reforma de 28/07/2026 (pedido do Guilherme: "mapa
// MUITO BONITO E FLUIDO, sem aquelas bolas feias, e que dê pra mexer como se
// fosse a 240 fps").
//
// COMO FOI FEITO (e por quê):
// • Base cartográfica REAL do CARTO (Positron no claro / Dark Matter no
//   escuro) — o estilo minimalista que painel de empresa grande usa. Leaflet
//   cuida só do mapa base e do gesto (arrastar/aproximar); ele NÃO desenha
//   nenhum fornecedor.
// • Tudo que é nosso (mancha de calor + bolhas + nomes) é pintado por NÓS em
//   duas telas de canvas. Antes eram círculos SVG + marcadores de HTML: cada
//   fornecedor virava elemento na página, e o navegador tinha que recalcular
//   layout a cada gesto — daí a sensação de travado e o aspecto de "bola".
//   Com canvas o desenho é uma passada só de pintura, e sobra quadro.
// • LONGE = MANCHA DE CALOR (onde o dinheiro se concentra). PERTO = as cidades
//   viram bolhas com nome. A troca é contínua, comandada pelo zoom.
// • O laço de animação só roda quando tem o que animar (entrada, hover,
//   seleção). Parado = zero CPU.
//
// LIMITE HONESTO: a NF-e dá a localização por MUNICÍPIO (código IBGE), não o
// endereço da rua. Cada bolha fica no ponto do município — não dá pra cravar a
// esquina. Sobre o mapa real, dá pra separar cidade de cidade e aproximar à
// vontade.
import 'leaflet/dist/leaflet.css'
import L from 'leaflet'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Buildings, GlobeHemisphereWest, MapPin, Minus, Plus, Trophy } from '@phosphor-icons/react'
import type { MapaCusto } from '../lib/api'

/* ────────────────────────── números da régua ────────────────────────── */

/** O olho subestima círculo grande — Flannery corrige (mesma régua do FT). */
const FLANNERY = 0.5716
/** Quanto se desenha além da janela (pra arrastar sem "borda" aparecendo). */
const FOLGA = 0.18
/** A mancha é borrão: pintar em meia resolução é 4× mais barato e igual. */
const ESCALA_CALOR = 0.5
/** A REGRA (Guilherme, 28/07, depois de duas tentativas minhas erradas):
 *  • a MANCHA DE CALOR nunca some — vale em todo zoom, de longe e de perto;
 *  • as BOLHAS aparecem só quando o zoom chega PERTO DA CIDADE.
 *  Tentei antes deixar as bolhas sempre visíveis: com o país na tela vira um
 *  amontoado de pontos em cima da mancha. Voltou a ser por zoom. */
const Z_BOLHA_A = 8
const Z_BOLHA_B = 10

const semMovimento = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/* ────────────────────────── dinheiro ────────────────────────── */

function reais(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}
function reaisCurto(centavos: number): string {
  const v = centavos / 100
  if (v >= 1_000_000) return `R$ ${(v / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`
  if (v >= 1_000) return `R$ ${(v / 1_000).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mil`
  return `R$ ${v.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`
}

/* ────────────────────────── dados ────────────────────────── */

interface Cidade {
  id: string
  municipio: string | null
  uf: string
  lat: number
  lng: number
  total: number
  notas: number
  fornecedores: MapaCusto['pontos']
}

/** Estado de animação de cada cidade (vive fora do React — é por quadro). */
interface Anim {
  entrada: number // 0→1 (aparecer)
  atraso: number // ms de espera antes de entrar (efeito cascata)
  hover: number // 0→1
}

/* ────────────────────────── paleta ────────────────────────── */

type Parada = { t: number; cor: [number, number, number] }

/** Claro: azul pálido → azul-marinho → violeta → rosa → âmbar.
 *  A subida passa POR DENTRO do roxo: azul e âmbar puxados um pro outro em
 *  linha reta dão marrom sujo (foi a 1ª tentativa — feio). Pelo violeta a
 *  passagem fica limpa e o topo "queima" de verdade. */
const CALOR_CLARO: Parada[] = [
  { t: 0.0, cor: [150, 199, 232] },
  { t: 0.3, cor: [79, 148, 205] },
  { t: 0.55, cor: [40, 86, 148] },
  { t: 0.74, cor: [92, 64, 126] },
  { t: 0.89, cor: [193, 88, 100] },
  { t: 1.0, cor: [244, 168, 92] },
]
/** Escuro: azul frio → turquesa → âmbar/creme (brilha sobre o quase-preto). */
const CALOR_ESCURO: Parada[] = [
  { t: 0.0, cor: [42, 98, 148] },
  { t: 0.32, cor: [64, 152, 196] },
  { t: 0.56, cor: [122, 205, 214] },
  { t: 0.78, cor: [244, 176, 106] },
  { t: 1.0, cor: [255, 236, 208] },
]

/** Tabela de 256 cores (índice = quanto acumulou de calor naquele pixel). */
function montarLut(paradas: Parada[]): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256 * 4)
  for (let i = 0; i < 256; i++) {
    const t = i / 255
    let a = paradas[0]
    let b = paradas[paradas.length - 1]
    for (let k = 0; k < paradas.length - 1; k++) {
      if (t >= paradas[k].t && t <= paradas[k + 1].t) {
        a = paradas[k]
        b = paradas[k + 1]
        break
      }
    }
    const f = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t)
    lut[i * 4] = a.cor[0] + (b.cor[0] - a.cor[0]) * f
    lut[i * 4 + 1] = a.cor[1] + (b.cor[1] - a.cor[1]) * f
    lut[i * 4 + 2] = a.cor[2] + (b.cor[2] - a.cor[2]) * f
    // A borda tem que sumir de vez (senão vira mancha com contorno duro), mas
    // sem apagar o miolo das cidades pequenas — daí o expoente baixo.
    lut[i * 4 + 3] = Math.min(255, Math.round(255 * Math.pow(t, 0.55) * 0.94))
  }
  return lut
}

function coresTema(escuro: boolean) {
  return escuro
    ? {
        bolha: '#f8c68e',
        // No escuro, cor translúcida vira BARRO (mistura com o preto). Aqui a
        // pintura é quase opaca e clara — é o que brilha em vez de sujar.
        bolhaCentro: 'rgba(252,214,168,0.92)',
        bolhaBorda: 'rgba(238,163,84,0.62)',
        cheia: '#f4b06a',
        halo: 'rgba(12,15,20,0.85)',
        sombra: 'rgba(0,0,0,0.55)',
        texto: '#eef3f8',
        textoFraco: 'rgba(238,243,248,0.7)',
        papel: 'rgba(12,15,20,0.92)',
        brilho: 'rgba(244,176,106,0.6)',
      }
    : {
        bolha: '#1e3a5f',
        bolhaCentro: 'rgba(70,124,180,0.72)',
        bolhaBorda: 'rgba(30,58,95,0.34)',
        cheia: '#1e3a5f',
        halo: 'rgba(255,255,255,0.95)',
        sombra: 'rgba(16,24,40,0.28)',
        texto: '#16233a',
        textoFraco: 'rgba(22,35,58,0.64)',
        papel: 'rgba(255,255,255,0.94)',
        brilho: 'rgba(30,58,95,0.4)',
      }
}

function tilesCarto(escuro: boolean): string {
  // O "@2x" é escolhido na mão (e não pelo detectRetina do Leaflet, que de
  // quebra pede o zoom seguinte e quadruplica a conta de tiles).
  const r = typeof window !== 'undefined' && window.devicePixelRatio > 1.4 ? '@2x' : ''
  return `https://{s}.basemaps.cartocdn.com/${escuro ? 'dark_all' : 'light_all'}/{z}/{x}/{y}${r}.png`
}

function camadaBase(escuro: boolean): L.TileLayer {
  return L.tileLayer(tilesCarto(escuro), {
    subdomains: 'abcd',
    maxZoom: 19,
    // Segura mais quadradinhos vizinhos: arrastar não abre buraco branco.
    keepBuffer: 4,
    // ⚠️ NÃO ligar `updateWhenZooming: false` aqui. Parece economia (não
    // carregar durante a animação), mas quebra o mapa: no Leaflet, o nível dos
    // quadradinhos só é atualizado se `updateWhenZooming` for verdadeiro
    // (GridLayer._setView, "tileZoomChanged"). Desligado, o zoom deixa o nível
    // ANTIGO congelado e o mapa passa a carregar quadradinhos do nível errado
    // pro enquadramento novo — eles cobrem só um pedaço e o resto fica BRANCO,
    // voltando ao normal só quando algum salto maior força o recálculo. Foi
    // exatamente o "mapa fica branco e volta depois" que o Guilherme viu.
    updateWhenIdle: false,
    attribution: '© OpenStreetMap · © CARTO',
  })
}

/* ────────────────────── auxiliares de desenho ────────────────────── */

const suave = (x: number) => {
  const t = Math.max(0, Math.min(1, x))
  return t * t * (3 - 2 * t)
}
/** Mola bem curta pra entrada/hover (o quique do iOS, sem exagero). */
const mola = (t: number) => 1 - Math.pow(1 - t, 3)

type MapaInterno = L.Map & {
  _getNewPixelOrigin(centro: L.LatLng, zoom: number): L.Point
}

/* ══════════════════════════════════════════════════════════════════════
   O PINTOR — dono das duas telas de canvas, do laço de animação e do
   hover. Fica FORA do React de propósito: mexer no mapa não pode disparar
   re-render de componente (é isso que faz interface travar).
   ══════════════════════════════════════════════════════════════════════ */

interface OpcoesPintor {
  aoClicar: (id: string | null) => void
  aoPassar: (id: string | null) => void
}

class Pintor {
  private mapa: L.Map
  private opcoes: OpcoesPintor
  private caixa: HTMLDivElement
  private telaCalor: HTMLCanvasElement
  private telaBolhas: HTMLCanvasElement
  private ctxCalor: CanvasRenderingContext2D
  private ctxBolhas: CanvasRenderingContext2D
  private pincel: HTMLCanvasElement // borrão preto reaproveitado
  private raioPincel = 0
  private dica: HTMLDivElement

  private cidades: Cidade[] = []
  private maior = 0
  private escuro = false
  private lut: Uint8ClampedArray
  private anim = new Map<string, Anim>()

  private cantoLayer = L.point(0, 0)
  private largura = 0
  private altura = 0
  private centro: L.LatLng
  private zoom: number
  private dpr = 1

  private sel: string | null = null
  private hover: string | null = null
  private inicioSel = 0
  private ultimoT = 0
  private raf: number | null = null
  private precisaCalor = true
  private morto = false

  constructor(mapa: L.Map, opcoes: OpcoesPintor) {
    this.mapa = mapa
    this.opcoes = opcoes
    this.escuro = document.documentElement.getAttribute('data-theme') === 'dark'
    this.lut = montarLut(this.escuro ? CALOR_ESCURO : CALOR_CLARO)
    this.centro = mapa.getCenter()
    this.zoom = mapa.getZoom()
    this.dpr = Math.min(2, window.devicePixelRatio || 1)

    // As duas telas moram no "overlayPane": arrastar o mapa move o painel
    // inteiro de uma vez (a placa de vídeo faz), sem redesenhar nada.
    // 'leaflet-zoom-animated' é o que faz a nossa pintura ser ANIMADA junto com
    // os quadradinhos do mapa (é a mesma classe que o renderizador de canvas do
    // Leaflet usa). Sem ela, a transformação que aplicamos no zoom vale na hora
    // e as bolhas SALTAM pro lugar final enquanto a base ainda está a caminho —
    // desencontro que o olho lê como "travado".
    this.caixa = L.DomUtil.create('div', 'mapa-pintura leaflet-zoom-animated') as HTMLDivElement
    this.caixa.style.position = 'absolute'
    this.caixa.style.pointerEvents = 'none'
    this.telaCalor = document.createElement('canvas')
    this.telaBolhas = document.createElement('canvas')
    for (const t of [this.telaCalor, this.telaBolhas]) {
      t.style.position = 'absolute'
      t.style.left = '0'
      t.style.top = '0'
      t.style.pointerEvents = 'none'
      this.caixa.appendChild(t)
    }
    mapa.getPanes().overlayPane.appendChild(this.caixa)
    // willReadFrequently: a mancha é lida pixel a pixel pra virar cor; sem isso
    // o navegador guarda a tela na placa de vídeo e cada leitura vira um
    // engasgo de ida-e-volta.
    this.ctxCalor = this.telaCalor.getContext('2d', { willReadFrequently: true })!
    this.ctxBolhas = this.telaBolhas.getContext('2d')!
    this.pincel = document.createElement('canvas')

    // Balão de informação: HTML solto por cima do mapa (não entra no canvas
    // pra poder usar a tipografia e a sombra do DESIGN.md).
    this.dica = document.createElement('div')
    this.dica.className = 'mapa-dica'
    this.dica.style.display = 'none'
    mapa.getContainer().appendChild(this.dica)

    // ATENÇÃO: só 'moveend', NUNCA 'move'. Arrastando, o Leaflet desloca o
    // painel inteiro (nossas telas vão junto, de graça, pela placa de vídeo).
    // Repintar a cada quadro do arrasto era o que faria o mapa travar.
    mapa.on('moveend zoomend resize', this.reposicionar, this)
    mapa.on('zoomanim', this.aoAnimarZoom, this)
    mapa.on('mousemove', this.aoMover, this)
    mapa.on('mouseout', this.aoSair, this)
    mapa.on('click', this.aoClicar, this)
    document.fonts?.ready.then(() => this.pedirQuadro())
    // Aba em segundo plano congela os quadros de animação: ao voltar, repinta.
    document.addEventListener('visibilitychange', this.aoVoltar)

    this.reposicionar()
  }

  destruir() {
    this.morto = true
    if (this.raf) cancelAnimationFrame(this.raf)
    this.mapa.off('moveend zoomend resize', this.reposicionar, this)
    this.mapa.off('zoomanim', this.aoAnimarZoom, this)
    this.mapa.off('mousemove', this.aoMover, this)
    this.mapa.off('mouseout', this.aoSair, this)
    this.mapa.off('click', this.aoClicar, this)
    document.removeEventListener('visibilitychange', this.aoVoltar)
    this.caixa.remove()
    this.dica.remove()
  }

  private aoVoltar = () => {
    if (document.visibilityState === 'visible') {
      this.precisaCalor = true
      this.pedirQuadro()
    }
  }

  /* ─────────── entradas vindas do React ─────────── */

  definirDados(cidades: Cidade[], estrear: boolean) {
    this.cidades = [...cidades].sort((a, b) => b.total - a.total)
    this.maior = Math.max(0, ...this.cidades.map((c) => c.total))
    const parado = semMovimento()
    const anterior = this.anim
    this.anim = new Map()
    this.cidades.forEach((c, i) => {
      const velho = anterior.get(c.id)
      this.anim.set(c.id, {
        entrada: velho ? velho.entrada : parado || !estrear ? 1 : 0,
        atraso: parado ? 0 : Math.min(340, i * 16),
        hover: velho ? velho.hover : 0,
      })
    })
    this.precisaCalor = true
    this.pedirQuadro()
  }

  definirTema(escuro: boolean) {
    this.escuro = escuro
    this.lut = montarLut(escuro ? CALOR_ESCURO : CALOR_CLARO)
    this.precisaCalor = true
    this.pedirQuadro()
  }

  definirSelecao(id: string | null) {
    if (this.sel === id) return
    this.sel = id
    this.inicioSel = performance.now()
    this.pedirQuadro()
  }

  /* ─────────── geometria ─────────── */

  private reposicionar() {
    if (this.morto) return
    const tamanho = this.mapa.getSize()
    const min = this.mapa.containerPointToLayerPoint(tamanho.multiplyBy(-FOLGA)).round()
    const larg = Math.round(tamanho.x * (1 + FOLGA * 2))
    const alt = Math.round(tamanho.y * (1 + FOLGA * 2))
    const mudouTamanho = larg !== this.largura || alt !== this.altura
    this.cantoLayer = min
    this.largura = larg
    this.altura = alt
    this.centro = this.mapa.getCenter()
    this.zoom = this.mapa.getZoom()

    L.DomUtil.setPosition(this.caixa, min)
    this.caixa.style.width = `${larg}px`
    this.caixa.style.height = `${alt}px`
    if (mudouTamanho) {
      this.telaCalor.width = Math.max(1, Math.round(larg * ESCALA_CALOR))
      this.telaCalor.height = Math.max(1, Math.round(alt * ESCALA_CALOR))
      this.telaCalor.style.width = `${larg}px`
      this.telaCalor.style.height = `${alt}px`
      this.telaBolhas.width = Math.max(1, Math.round(larg * this.dpr))
      this.telaBolhas.height = Math.max(1, Math.round(alt * this.dpr))
      this.telaBolhas.style.width = `${larg}px`
      this.telaBolhas.style.height = `${alt}px`
    }
    this.precisaCalor = true
    this.pedirQuadro()
  }

  /** Durante a animação de aproximar, a pintura acompanha por transformação
   *  (a placa de vídeo escala o que já está pronto) e só é repintada no fim —
   *  é o mesmo truque do renderizador de canvas do próprio Leaflet. */
  private aoAnimarZoom(ev: L.ZoomAnimEvent) {
    const escala = this.mapa.getZoomScale(ev.zoom, this.zoom)
    const meia = this.mapa.getSize().multiplyBy(0.5 + FOLGA)
    // ⚠️ O centro tem que ser projetado no zoom NOVO (ev.zoom), não no atual.
    // Com o zoom antigo aqui, a conta do deslocamento sai errada por um fator:
    // a pintura ESCORREGA para o lado durante toda a animação e só se acerta
    // no fim, com um tranco. Era ESSE o "buga quando dou/tiro zoom" — e não o
    // que eu tinha suposto antes. (É a mesma linha do renderizador de canvas
    // do Leaflet, que eu tinha copiado errado.)
    const centroAtual = this.mapa.project(this.centro, ev.zoom)
    const desloc = meia
      .multiplyBy(-escala)
      .add(centroAtual)
      .subtract((this.mapa as MapaInterno)._getNewPixelOrigin(ev.center, ev.zoom))
    L.DomUtil.setTransform(this.caixa, desloc, escala)
  }

  /** Quanto a bolha já "nasceu": 0 longe, 1 perto da cidade (zoom 10). */
  private forcaBolhas(z = this.zoom) {
    return suave((z - Z_BOLHA_A) / (Z_BOLHA_B - Z_BOLHA_A))
  }

  private ponto(c: Cidade): L.Point {
    return this.mapa.latLngToLayerPoint([c.lat, c.lng]).subtract(this.cantoLayer)
  }

  /** Área ∝ R$ (com a correção de Flannery). O piso de 7px existe pra que a
   *  cidade de gasto miúdo continue um ponto CLICÁVEL e visível de longe —
   *  nada de bolha que some por ser pequena. */
  private raioBolha(c: Cidade): number {
    const prop = this.maior > 0 ? c.total / this.maior : 0
    return 7 + 25 * Math.pow(prop, FLANNERY)
  }

  /* ─────────── interação ─────────── */

  private aoMover(ev: L.LeafletMouseEvent) {
    const achou = this.cidadeEm(ev.containerPoint)
    if (achou?.id !== this.hover) {
      this.hover = achou?.id ?? null
      this.opcoes.aoPassar(this.hover)
      this.pedirQuadro()
    }
    const cont = this.mapa.getContainer()
    cont.style.cursor = achou ? 'pointer' : ''
    if (achou) {
      this.dica.innerHTML = `<b>${escapar(achou.municipio ?? '?')} · ${achou.uf}</b><span>${reais(
        achou.total,
      )} · ${achou.fornecedores.length} fornecedor${achou.fornecedores.length === 1 ? '' : 'es'}</span>`
      this.dica.style.display = 'block'
      const larguraDica = this.dica.offsetWidth
      const x = ev.containerPoint.x
      const vira = x + larguraDica + 28 > cont.clientWidth
      this.dica.style.transform = `translate3d(${Math.round(
        vira ? x - larguraDica - 16 : x + 16,
      )}px, ${Math.round(ev.containerPoint.y - this.dica.offsetHeight - 14)}px, 0)`
    } else {
      this.dica.style.display = 'none'
    }
  }

  private aoSair() {
    if (this.hover) {
      this.hover = null
      this.opcoes.aoPassar(null)
      this.pedirQuadro()
    }
    this.dica.style.display = 'none'
  }

  private aoClicar(ev: L.LeafletMouseEvent) {
    const achou = this.cidadeEm(ev.containerPoint)
    this.opcoes.aoClicar(achou?.id ?? null)
  }

  /** Qual cidade está debaixo do ponteiro. Mesmo com a mancha (sem bolha
   *  visível) o alvo continua valendo — senão o mapa longe seria só enfeite. */
  private cidadeEm(p: L.Point): Cidade | null {
    const local = this.mapa.containerPointToLayerPoint(p).subtract(this.cantoLayer)
    let melhor: Cidade | null = null
    let melhorD = Infinity
    for (const c of this.cidades) {
      const q = this.ponto(c)
      const d = Math.hypot(q.x - local.x, q.y - local.y)
      const alcance = Math.max(16, this.raioBolha(c) + 6)
      if (d < alcance && d < melhorD) {
        melhorD = d
        melhor = c
      }
    }
    return melhor
  }

  /* ─────────── laço de quadro ─────────── */

  private pedirQuadro() {
    if (this.morto || this.raf !== null) return
    this.raf = requestAnimationFrame((t) => {
      this.raf = null
      this.quadro(t)
    })
  }

  private quadro(t: number) {
    if (this.morto) return
    const dt = this.ultimoT ? Math.min(64, t - this.ultimoT) : 16
    this.ultimoT = t

    if (this.precisaCalor) {
      this.pintarCalor()
      this.precisaCalor = false
    }
    const animando = this.pintarBolhas(dt, t)
    if (animando) this.pedirQuadro()
  }

  /* ─────────── mancha de calor ─────────── */

  private prepararPincel(raio: number) {
    if (this.raioPincel === raio) return
    this.raioPincel = raio
    const d = Math.max(2, Math.ceil(raio * 2))
    this.pincel.width = d
    this.pincel.height = d
    const c = this.pincel.getContext('2d')!
    c.clearRect(0, 0, d, d)
    const g = c.createRadialGradient(raio, raio, 0, raio, raio, raio)
    // Queda RÁPIDA: núcleo quente pequeno e halo largo e frio. Com queda lenta
    // o topo da paleta se espalha e a mancha vira uma bolha de lava (foi o que
    // aconteceu na 1ª calibragem).
    g.addColorStop(0, 'rgba(0,0,0,1)')
    g.addColorStop(0.3, 'rgba(0,0,0,0.5)')
    g.addColorStop(0.62, 'rgba(0,0,0,0.16)')
    g.addColorStop(1, 'rgba(0,0,0,0)')
    c.fillStyle = g
    c.beginPath()
    c.arc(raio, raio, raio, 0, Math.PI * 2)
    c.fill()
  }

  private pintarCalor() {
    const ctx = this.ctxCalor
    const w = this.telaCalor.width
    const h = this.telaCalor.height
    ctx.clearRect(0, 0, w, h)
    if (this.cidades.length === 0 || this.maior <= 0) return

    // O raio acompanha o zoom (a mancha é geográfica, não um borrão de tela
    // fixo) e acompanha a tela (mapa largo pede mancha maior pra não virar
    // pontilhado).
    const escalaTela = Math.max(0.85, Math.min(1.5, this.largura / 900))
    // Teto de 92px: sem ele, aproximado a mancha vira NEVOEIRO cobrindo a tela
    // inteira (a cauda fria do degradê se espalha). Com teto ela fica um
    // brilho em volta da cidade — que é o que se quer de perto.
    const raio =
      Math.max(28, Math.min(92, 38 * escalaTela * Math.pow(1.45, this.zoom - 4))) * ESCALA_CALOR
    this.prepararPincel(raio)
    for (const c of this.cidades) {
      const p = this.ponto(c).multiplyBy(ESCALA_CALOR)
      const forca = Math.pow(c.total / this.maior, 0.32)
      const r = raio * (0.7 + 0.6 * forca)
      if (p.x + r < 0 || p.y + r < 0 || p.x - r > w || p.y - r > h) continue
      ctx.globalAlpha = 0.26 + 0.6 * forca
      ctx.drawImage(this.pincel, p.x - r, p.y - r, r * 2, r * 2)
    }
    ctx.globalAlpha = 1

    // Troca "quanto acumulou" por cor (é o que transforma borrão em calor).
    const img = ctx.getImageData(0, 0, w, h)
    const d = img.data
    const lut = this.lut
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3]
      if (a === 0) continue
      const j = a * 4
      d[i] = lut[j]
      d[i + 1] = lut[j + 1]
      d[i + 2] = lut[j + 2]
      d[i + 3] = lut[j + 3]
    }
    ctx.putImageData(img, 0, 0)
  }

  /* ─────────── bolhas + nomes ─────────── */

  private pintarBolhas(dt: number, agora: number): boolean {
    const ctx = this.ctxBolhas
    const w = this.telaBolhas.width
    const h = this.telaBolhas.height
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    ctx.clearRect(0, 0, w / this.dpr, h / this.dpr)

    const cor = coresTema(this.escuro)
    const forca = this.forcaBolhas()
    let animando = false

    // 1ª passada: bolhas (da maior pra menor, pra pequena nunca sumir embaixo).
    const visiveis: { c: Cidade; p: L.Point; r: number; a: number }[] = []
    for (const c of this.cidades) {
      const est = this.anim.get(c.id)
      if (!est) continue
      // cascata de entrada
      if (est.entrada < 1) {
        if (est.atraso > 0) est.atraso -= dt
        else est.entrada = Math.min(1, est.entrada + dt / 420)
        animando = true
      }
      const querHover = this.hover === c.id ? 1 : 0
      if (est.hover !== querHover) {
        const passo = dt / 160
        est.hover = querHover > est.hover ? Math.min(1, est.hover + passo) : Math.max(0, est.hover - passo)
        animando = true
      }

      const p = this.ponto(c)
      // A bolha aparece com o zoom (perto da cidade). Passar o mouse ou estar
      // selecionada traz ela na hora, em qualquer distância — senão não dava
      // pra apontar uma cidade de longe.
      const visivel = Math.max(forca, est.hover, this.sel === c.id ? 1 : 0)
      if (visivel <= 0.01) continue
      const r =
        this.raioBolha(c) * (0.6 + 0.4 * mola(est.entrada)) * (1 + 0.1 * est.hover) * (0.55 + 0.45 * visivel)
      if (p.x + r + 90 < 0 || p.y + r + 40 < 0 || p.x - r > this.largura + 90 || p.y - r > this.altura + 40) continue
      visiveis.push({ c, p, r, a: visivel * mola(est.entrada) })
    }

    for (const { c, p, r, a } of visiveis) {
      const selecionada = this.sel === c.id
      const est = this.anim.get(c.id)!
      ctx.globalAlpha = a

      // O acabamento acompanha o TAMANHO: halo de 2,6px numa bolinha de 4px
      // vira um monte de anéis (foi o que sujou o amontoado do oeste de SC no
      // 1º teste com 67 cidades). Bolha pequena = ponto limpo; bolha grande =
      // o acabamento cheio.
      const fino = Math.max(0.6, Math.min(1, r / 14))
      const halo = Math.max(1, Math.min(2.6, r * 0.16))

      // 1) sombra de contato: é o que descola a bolha do mapa e mata o
      //    aspecto de adesivo chapado (a "bola feia" da versão anterior)
      ctx.save()
      ctx.shadowColor = cor.sombra
      ctx.shadowBlur = (10 + 8 * est.hover) * fino
      ctx.shadowOffsetY = (2 + est.hover) * fino
      ctx.fillStyle = cor.halo
      ctx.beginPath()
      ctx.arc(p.x, p.y, r + halo * 0.6, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()

      // 2) brilho da cor por fora (só no hover/selecionada — senão borra tudo)
      if (est.hover > 0.01 || selecionada) {
        ctx.save()
        ctx.shadowColor = cor.brilho
        ctx.shadowBlur = 12 + 18 * est.hover + (selecionada ? 12 : 0)
        ctx.fillStyle = cor.bolhaBorda
        ctx.beginPath()
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }

      // 3) miolo: degradê de vidro (luz em cima à esquerda, fundo na borda).
      //    A selecionada vira cor cheia — não tem como confundir qual é.
      if (selecionada) {
        ctx.fillStyle = cor.cheia
      } else {
        const g = ctx.createRadialGradient(p.x - r * 0.32, p.y - r * 0.38, r * 0.08, p.x, p.y, r)
        g.addColorStop(0, cor.bolhaCentro)
        g.addColorStop(1, cor.bolhaBorda)
        ctx.fillStyle = g
      }
      ctx.beginPath()
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
      ctx.fill()

      // 4) anel nítido por cima
      ctx.strokeStyle = cor.bolha
      ctx.lineWidth = selecionada ? 2.4 : (1.5 + 0.7 * est.hover) * fino
      ctx.beginPath()
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
      ctx.stroke()

      // pulso da selecionada (3 batidas e para — não fica piscando pra sempre)
      if (selecionada) {
        const fase = (agora - this.inicioSel) / 1800
        if (fase < 3) {
          const f = fase % 1
          ctx.globalAlpha = a * 0.45 * (1 - f)
          ctx.strokeStyle = cor.bolha
          ctx.lineWidth = 2
          ctx.beginPath()
          ctx.arc(p.x, p.y, r + 6 + f * 26, 0, Math.PI * 2)
          ctx.stroke()
          animando = true
        }
      }
      ctx.globalAlpha = 1
    }

    // 2ª passada: nomes, com colocação gulosa (maior primeiro) e sem colisão.
    // O nome é o ÚNICO que se rende à falta de espaço: com o país inteiro na
    // tela não cabem 60 rótulos sem virar borrão. A bolha continua lá.
    {
      const ocupado: { x1: number; y1: number; x2: number; y2: number }[] = []
      const mostrarValor = this.zoom >= 7.6
      for (const { c, p, r, a } of visiveis) {
        const selecionada = this.sel === c.id
        const nome = c.municipio ?? '?'
        ctx.font = '600 12.5px Satoshi, system-ui, sans-serif'
        const larg = ctx.measureText(nome).width
        const x = p.x + r + 7
        const y = p.y + 4
        const cx = { x1: x - 2, y1: y - 12, x2: x + larg + 2, y2: y + (mostrarValor ? 16 : 4) }
        const bate = ocupado.some((o) => !(cx.x2 < o.x1 || cx.x1 > o.x2 || cx.y2 < o.y1 || cx.y1 > o.y2))
        if (bate && !selecionada) continue
        if (cx.x2 < 0 || cx.x1 > this.largura || cx.y2 < 0 || cx.y1 > this.altura) continue
        ocupado.push(cx)
        ctx.globalAlpha = a
        ctx.lineJoin = 'round'
        ctx.lineWidth = 3.4
        ctx.strokeStyle = cor.papel
        ctx.strokeText(nome, x, y)
        ctx.fillStyle = cor.texto
        ctx.fillText(nome, x, y)
        if (mostrarValor) {
          ctx.font = '500 11px Satoshi, system-ui, sans-serif'
          const v = reaisCurto(c.total)
          ctx.strokeText(v, x, y + 13)
          ctx.fillStyle = cor.textoFraco
          ctx.fillText(v, x, y + 13)
        }
        ctx.globalAlpha = 1
      }
    }

    return animando
  }
}

const FUGA: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
function escapar(s: string): string {
  return s.replace(/[&<>"]/g, (c) => FUGA[c] ?? c)
}

/* ══════════════════════════════════════════════════════════════════════
   O COMPONENTE
   ══════════════════════════════════════════════════════════════════════ */

export default function MapaFornecedores({ dados }: { dados: MapaCusto }) {
  const refCaixa = useRef<HTMLDivElement>(null)
  const refMapa = useRef<L.Map | null>(null)
  const refPintor = useRef<Pintor | null>(null)
  const refBase = useRef<L.TileLayer | null>(null)
  const refEnquadrou = useRef(false)
  const [sel, setSel] = useState<string | null>(null)
  const [emCima, setEmCima] = useState<string | null>(null)
  const [zoom, setZoom] = useState(4)
  const [pronto, setPronto] = useState(false)

  // ── agrega os fornecedores por CIDADE ──
  const cidades = useMemo<Cidade[]>(() => {
    const m = new Map<string, Cidade>()
    for (const p of dados.pontos) {
      const chave = `${p.uf}|${(p.municipio ?? `${p.lat.toFixed(3)},${p.lng.toFixed(3)}`).toLowerCase()}`
      const c =
        m.get(chave) ??
        ({
          id: chave,
          municipio: p.municipio,
          uf: p.uf,
          lat: p.lat,
          lng: p.lng,
          total: 0,
          notas: 0,
          fornecedores: [],
        } as Cidade)
      c.total += p.total
      c.notas += p.notas
      c.fornecedores.push(p)
      m.set(chave, c)
    }
    return [...m.values()].sort((a, b) => b.total - a.total)
  }, [dados.pontos])

  const maiorCidade = useMemo(() => Math.max(0, ...cidades.map((c) => c.total)), [cidades])
  const totalPeriodo = useMemo(() => dados.ufs.reduce((s, u) => s + u.total, 0), [dados.ufs])
  const cidadeAtiva = cidades.find((c) => c.id === sel) ?? null

  const irPara = useCallback(
    (c: Cidade, zoomAlvo?: number) => {
      const mapa = refMapa.current
      if (!mapa) return
      // 11 = "perto da cidade": é o zoom em que as bolhas já estão inteiras.
      const z = Math.max(zoomAlvo ?? mapa.getZoom(), 11)
      if (semMovimento()) mapa.setView([c.lat, c.lng], z)
      else mapa.flyTo([c.lat, c.lng], z, { duration: 0.85, easeLinearity: 0.22 })
    },
    [],
  )

  const escolher = useCallback(
    (id: string | null, voar = true) => {
      setSel(id)
      refPintor.current?.definirSelecao(id)
      const c = cidades.find((x) => x.id === id)
      if (c && voar) irPara(c)
    },
    [cidades, irPara],
  )

  // O pintor nasce UMA vez e guarda este atalho pra avisar quem foi clicado —
  // assim o mapa nunca depende de um callback que muda a cada render.
  const escolherRef = useRef(escolher)
  useEffect(() => {
    escolherRef.current = escolher
  }, [escolher])

  // ── cria o mapa quando o card JÁ TEM tamanho ──
  // (o bug antigo era um setTimeout de 60ms: se o CSS do Leaflet ou o layout
  //  chegassem depois, o mapa nascia com o tamanho errado e os quadradinhos
  //  saíam desencontrados. Agora quem manda é o observador de tamanho.)
  useEffect(() => {
    const caixa = refCaixa.current
    if (!caixa) return
    let mapa: L.Map | null = null

    const criar = () => {
      const escuro = document.documentElement.getAttribute('data-theme') === 'dark'
      mapa = L.map(caixa, {
        center: [-15.2, -52],
        zoom: 4,
        minZoom: 3,
        maxZoom: 17,
        zoomControl: false,
        attributionControl: true,
        // zoom SEM degrau = aproximar contínuo, sensação de Google Maps
        zoomSnap: 0,
        zoomDelta: 0.6,
        wheelPxPerZoomLevel: 70,
        // 12ms era "responsivo" na teoria e PICOTADO na prática: cada
        // dentinho da rodinha virava uma animação de zoom própria, e a
        // seguinte cortava a anterior no meio (o Leaflet dá _stop()). Com 40
        // (o padrão da biblioteca) os dentinhos se somam num movimento só.
        wheelDebounceTime: 40,
        inertia: true,
        inertiaDeceleration: 2600,
        easeLinearity: 0.22,
        zoomAnimation: true,
        // Aparecer-com-fade dos quadradinhos DESLIGADO de propósito: essa
        // animação do Leaflet roda em quadro de animação e, se a aba estiver
        // em segundo plano enquanto o mapa carrega, o navegador congela os
        // quadros e os quadradinhos ficam presos meio transparentes — mapa
        // branco pra sempre. Era esse o "buga ao abrir".
        fadeAnimation: false,
        // não deixa o usuário se perder do outro lado do mundo
        maxBounds: L.latLngBounds([-45, -90], [12, -20]),
        maxBoundsViscosity: 0.6,
      })
      refBase.current = camadaBase(escuro).addTo(mapa)
      mapa.attributionControl.setPosition('bottomleft')
      refPintor.current = new Pintor(mapa, {
        aoClicar: (id) => escolherRef.current(id, true),
        aoPassar: (id) => setEmCima(id),
      })
      mapa.on('zoomend', () => setZoom(mapa!.getZoom()))
      refMapa.current = mapa
      setZoom(mapa.getZoom())
      setPronto(true)
    }

    const ro = new ResizeObserver(() => {
      if (!mapa) {
        if (caixa.clientWidth > 40 && caixa.clientHeight > 40) criar()
      } else {
        mapa.invalidateSize({ animate: false })
      }
    })
    ro.observe(caixa)

    return () => {
      ro.disconnect()
      refPintor.current?.destruir()
      refPintor.current = null
      mapa?.remove()
      refMapa.current = null
      refBase.current = null
      refEnquadrou.current = false
    }
  }, [])

  // ── dados no pintor + enquadramento da 1ª carga ──
  useEffect(() => {
    const pintor = refPintor.current
    const mapa = refMapa.current
    if (!pintor || !mapa) return
    const estrear = !refEnquadrou.current
    pintor.definirDados(cidades, estrear)
    if (estrear && cidades.length > 0) {
      const b = L.latLngBounds(cidades.map((c) => [c.lat, c.lng] as [number, number]))
      mapa.fitBounds(b, { padding: [56, 56], maxZoom: 8, animate: false })
      refEnquadrou.current = true
      setZoom(mapa.getZoom())
    }
  }, [cidades, pronto])

  // ── tema (claro/escuro) ──
  // A base é TROCADA (camada nova entra, velha sai quando a nova carrega) em
  // vez de `setUrl`. Motivo: o `setUrl` chama o redraw do Leaflet, que — com
  // zoom contínuo ligado — remonta os endereços com o zoom QUEBRADO
  // (".../dark_all/8.5/127/209.png"), o servidor devolve 404 e o mapa fica
  // preto. Camada nova nasce arredondando o zoom, como tem que ser.
  useEffect(() => {
    const alvo = document.documentElement
    const obs = new MutationObserver(() => {
      const escuro = alvo.getAttribute('data-theme') === 'dark'
      const mapa = refMapa.current
      if (mapa) {
        const velha = refBase.current
        const nova = camadaBase(escuro).addTo(mapa)
        refBase.current = nova
        const tirarVelha = () => {
          if (velha && mapa.hasLayer(velha)) mapa.removeLayer(velha)
        }
        nova.once('load', tirarVelha)
        setTimeout(tirarVelha, 3000) // rede ruim: não deixa duas camadas
      }
      refPintor.current?.definirTema(escuro)
    })
    obs.observe(alvo, { attributes: true, attributeFilter: ['data-theme'] })
    return () => obs.disconnect()
  }, [])

  const aproximar = (delta: number) => {
    const mapa = refMapa.current
    if (!mapa) return
    mapa.setZoom(mapa.getZoom() + delta, { animate: true })
  }

  const verBrasil = () => {
    const mapa = refMapa.current
    if (!mapa || cidades.length === 0) return
    escolher(null)
    const b = L.latLngBounds(cidades.map((c) => [c.lat, c.lng] as [number, number]))
    mapa.flyToBounds(b, { padding: [56, 56], maxZoom: 8, duration: 0.8 })
  }

  const semDado = dados.pontos.length === 0
  // A legenda troca quando as BOLHAS passam a mandar na tela (não quando a
  // mancha some por completo — aí o texto já estaria mentindo há tempo).
  const mostrandoCalor = zoom < 9

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      {/* ─────────────────────────── MAPA ─────────────────────────── */}
      {/* flex + flex-1: a coluna do mapa é esticada pelo painel do lado (grade
          com alturas iguais). Sem isso sobrava uma faixa branca embaixo do
          mapa e a legenda flutuava fora dele. */}
      <div className="card relative flex flex-col overflow-hidden p-0">
        <div
          ref={refCaixa}
          className="mapa-fornecedores min-h-[clamp(420px,62vh,700px)] w-full flex-1"
          style={{ background: 'var(--fundo-sutil)' }}
        />

        {/* controles (44px, DESIGN §4) */}
        <div className="pointer-events-none absolute right-3 top-3 z-[500] flex flex-col gap-2">
          <button
            type="button"
            onClick={() => aproximar(0.8)}
            aria-label="Aproximar"
            className="mapa-botao pointer-events-auto"
          >
            <Plus size={18} weight="bold" />
          </button>
          <button
            type="button"
            onClick={() => aproximar(-0.8)}
            aria-label="Afastar"
            className="mapa-botao pointer-events-auto"
          >
            <Minus size={18} weight="bold" />
          </button>
          <button
            type="button"
            onClick={verBrasil}
            aria-label="Ver o Brasil inteiro"
            title="Ver o Brasil inteiro"
            className="mapa-botao pointer-events-auto"
          >
            <GlobeHemisphereWest size={18} />
          </button>
        </div>

        {/* legenda / dica de uso — flutua sobre o mapa, acima do crédito */}
        <div className="pointer-events-none absolute bottom-4 left-1/2 z-[500] w-[min(92%,32rem)] -translate-x-1/2">
          <div className="mapa-faixa">
            {semDado ? (
              <span>Nenhum fornecedor localizado no período.</span>
            ) : mostrandoCalor ? (
              <span>
                <strong>Onde o dinheiro se concentra.</strong> Aproxime pra ver cidade por cidade.
              </span>
            ) : (
              <span>
                Cada bolha é uma <strong>cidade</strong> — o tamanho é o R$ gasto ali. Clique pra ver
                os fornecedores.
              </span>
            )}
          </div>
        </div>
      </div>

      {/* ────────────────────────── PAINEL ────────────────────────── */}
      <div className="card flex flex-col p-4">
        {dados.sem_localizacao > 0 && (
          <p className="order-last mt-3 border-t border-[var(--separador)] pt-3 text-[11px] leading-snug text-[var(--texto-2)]">
            {dados.sem_localizacao} fornecedor(es) com gasto ainda <strong>sem localização</strong>{' '}
            (NFS-e não traz o município) não aparecem no mapa.
          </p>
        )}
        {cidadeAtiva ? (
          <>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-base font-semibold text-[var(--texto)]">
                  {cidadeAtiva.municipio ?? 'Município'} · {cidadeAtiva.uf}
                </p>
                <p className="mt-0.5 text-xs tabular-nums text-[var(--texto-2)]">
                  {reais(cidadeAtiva.total)} · {cidadeAtiva.notas} nota(s) ·{' '}
                  {cidadeAtiva.fornecedores.length} fornecedor(es)
                </p>
              </div>
              <button
                type="button"
                onClick={() => escolher(null, false)}
                className="shrink-0 rounded-full border border-[var(--separador)] px-3 py-1.5 text-[11px] text-[var(--texto-2)] transition-colors hover:text-[var(--texto)]"
              >
                limpar
              </button>
            </div>
            <p className="mt-4 t-mini text-[var(--texto-2)]">Fornecedores dali — do maior pro menor</p>
            <ul className="mt-1 max-h-[26rem] space-y-0.5 overflow-y-auto pr-1">
              {[...cidadeAtiva.fornecedores]
                .sort((a, b) => b.total - a.total)
                .map((p, i) => {
                  const maior = Math.max(...cidadeAtiva.fornecedores.map((f) => f.total))
                  const fracao = maior > 0 ? p.total / maior : 0
                  return (
                    <li
                      key={p.fornecedor_id}
                      className="rounded-xl border-t border-[var(--separador)] px-2 py-2 first:border-t-0"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <Link
                          to={`/fornecedores/${p.fornecedor_id}`}
                          className="min-w-0 truncate text-sm text-[var(--marca)] hover:underline"
                        >
                          {i === 0 && (
                            <Trophy
                              size={12}
                              weight="fill"
                              className="mr-1 inline align-[-0.15em] text-amber-500"
                            />
                          )}
                          {p.nome}
                        </Link>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                            p.ranking_poucos_dados
                              ? 'bg-[var(--fundo-sutil-2)] text-[var(--texto-2)]'
                              : p.ranking >= 70
                                ? 'bg-emerald-100 text-emerald-700'
                                : p.ranking >= 45
                                  ? 'bg-amber-100 text-amber-700'
                                  : 'bg-red-100 text-red-700'
                          }`}
                        >
                          {p.ranking}
                          {p.ranking_poucos_dados ? '*' : ''}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-2">
                        <span
                          className="h-1.5 min-w-1.5 rounded-full bg-[var(--marca)]/70"
                          style={{ width: `${Math.max(fracao * 100, 3)}%` }}
                        />
                        <span className="shrink-0 text-[11px] tabular-nums text-[var(--texto-2)]">
                          {reaisCurto(p.total)}
                        </span>
                      </div>
                    </li>
                  )
                })}
            </ul>
          </>
        ) : (
          <>
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-base font-semibold text-[var(--texto)]">Onde está o dinheiro</p>
              <span className="dinheiro text-xs text-[var(--texto-2)]">{reaisCurto(totalPeriodo)}</span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--texto-2)]">
              <Buildings size={12} className="mr-1 inline align-[-0.15em]" />
              {dados.pontos.length} fornecedor(es) em {cidades.length} cidade(s)
            </p>
            {semDado ? (
              <p className="mt-4 text-sm text-[var(--texto-2)]">
                Nenhum fornecedor localizado no período — escolha um período maior no filtro acima.
              </p>
            ) : (
              <ul className="mt-4 max-h-[28rem] space-y-1 overflow-y-auto pr-1">
                {cidades.slice(0, 20).map((c) => {
                  const fracao = maiorCidade > 0 ? c.total / maiorCidade : 0
                  const aceso = emCima === c.id
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => escolher(c.id)}
                        className={`group w-full rounded-xl px-2 py-1.5 text-left transition-colors ${
                          aceso ? 'bg-[var(--fundo-sutil-2)]' : 'hover:bg-[var(--fundo-sutil)]'
                        }`}
                      >
                        <div className="flex items-baseline justify-between gap-2 text-sm">
                          <span className="min-w-0 truncate text-[var(--texto-medio)] group-hover:text-[var(--texto)]">
                            {c.municipio ?? '?'} <span className="text-xs text-[var(--texto-2)]">{c.uf}</span>
                          </span>
                          <span className="dinheiro shrink-0 text-xs text-[var(--texto-2)]">
                            {reaisCurto(c.total)}
                          </span>
                        </div>
                        <span className="mt-1 block h-1.5 rounded-full bg-[var(--fundo-sutil-2)]">
                          <span
                            className="block h-1.5 rounded-full bg-[var(--marca)]/70 transition-[width] duration-300"
                            style={{ width: `${Math.max(fracao * 100, 2)}%` }}
                          />
                        </span>
                        <p className="mt-0.5 truncate text-[11px] text-[var(--texto-2)]">
                          <MapPin size={11} className="mr-0.5 inline align-[-0.15em]" />
                          {c.fornecedores.length} fornecedor(es) · {c.notas} nota(s)
                        </p>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  )
}
