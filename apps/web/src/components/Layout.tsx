import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  CaretDown,
  List,
  MagnifyingGlass,
  Plus,
  X,
} from '@phosphor-icons/react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  API_URL,
  listarAutorizacoes,
  listarAvisos,
  listarFornecedoresPagina,
  listarGestores,
  listarSla,
  logout,
  painelCusto,
  type Papel,
} from '../lib/api'
import { chaves, useContadorAvisos, useContadorLembretes } from '../hooks/queries'
import { useTelas } from '../stores/telas'
import { usePreferencias } from '../stores/preferencias'
import { useSessao } from '../stores/sessao'
import { podeEscreverConfig, podeEscreverOperacional, PAPEL_LABEL } from '../lib/permissoes'
import ModalTrocarSenha from './ModalTrocarSenha'
import BuscaGlobal from './BuscaGlobal'
import PostIts from './PostIts'

type StatusApi = 'carregando' | 'ok' | 'erro'

// Links de navegação — num array só pra não repetir markup no desktop e no
// menu mobile. O sino (avisos) e "Nova nota"/"Sair" são tratados à parte.
const LINKS: {
  to: string
  label: string
  end?: boolean
  mostrar?: (p: Papel) => boolean
  /** B4 do plano Mesa: itens com grupo saem da barra e entram no menu "Gestão ▾"
   *  (desktop). No mobile e na busca global continuam listados normalmente. */
  grupo?: 'gestao'
}[] = [
  // Trilha B do plano Mesa: a inicial virou a MESA ("o que precisa de mim
  // agora?"); a lista completa segue viva em /notas (arquivo/busca).
  // Autorizados saiu daqui — virou ABA dentro de Notas (junto com a Lixeira).
  { to: '/', label: 'Mesa', end: true },
  { to: '/notas', label: 'Notas' },
  { to: '/contas', label: 'Contas' },
  { to: '/faturas', label: 'Faturas' },
  { to: '/boletos', label: 'Boletos' },
  { to: '/lembretes', label: 'Lembretes' },
  { to: '/fornecedores', label: 'Fornecedores' },
  // Veículos e Itens agora vivem DENTRO de Custo (grupos da própria área), pra
  // enxugar este menu. As rotas /veiculos e /itens-canonicos seguem existindo
  // (deep-links, ficha do veículo, links do emitente) — só saíram daqui.
  { to: '/custo', label: 'Custo' },
  { to: '/desempenho', label: 'Desempenho', grupo: 'gestao' },
  { to: '/regras', label: 'Regras', mostrar: podeEscreverConfig, grupo: 'gestao' },
  { to: '/configuracoes', label: 'Configurações', mostrar: podeEscreverConfig, grupo: 'gestao' },
]

// ---- Fluidez: pré-carregamento ----
// (1) CÓDIGO: com o code splitting, a 1ª visita de cada tela baixava o arquivo
// dela na hora do clique. Aqui, assim que o admin está logado e o navegador
// fica ocioso, TODOS os chunks das telas são baixados em segundo plano — a
// navegação nunca mais espera download. (Roda só no Layout = só na área admin;
// a página pública do gestor continua leve, sem baixar o app inteiro.)
let chunksPrecarregados = false
function precarregarChunks() {
  if (chunksPrecarregados) return
  chunksPrecarregados = true
  const carregar = () => {
    void Promise.allSettled([
      import('../pages/ListaNotas'),
      import('../pages/DetalheNota'),
      import('../pages/Autorizados'),
      import('../pages/ContasRecorrentes'),
      import('../pages/Faturas'),
      import('../pages/Fornecedores'),
      import('../pages/FornecedorDetalhe'),
      import('../pages/DesempenhoGestores'),
      // A tela Custo NÃO entra no pré-carregamento: ela puxa a biblioteca de
      // gráficos (~113 kB comprimidos, chunk "graficos"). Baixar isso no ocioso
      // de todo mundo — inclusive de quem nunca abre Custo, e no celular do
      // aprovador — não compensa. Ela continua com prefetch no hover do menu.
      import('../pages/Veiculos'),
      import('../pages/VeiculoDetalhe'),
      import('../pages/ItensCanonicos'),
      import('../pages/NovaNota'),
      import('../pages/ImportarLote'),
      import('../pages/Avisos'),
      import('../pages/Regras'),
      import('../pages/Configuracoes'),
    ])
  }
  if ('requestIdleCallback' in window) {
    window.requestIdleCallback(carregar, { timeout: 3000 })
  } else {
    setTimeout(carregar, 1500)
  }
}

// (2) DADOS: ao PASSAR O MOUSE num item do menu, os dados daquela tela já são
// buscados — quando o clique chega, está tudo em cache e a tela abre pronta.
// (staleTime de 30s evita repetir a busca em hovers seguidos.)
function prefetchDadosRota(qc: QueryClient, to: string) {
  const t = useTelas.getState()
  switch (to) {
    case '/autorizados': {
      const f = { pagina: 1, por_pagina: 50 }
      void qc.prefetchQuery({
        queryKey: chaves.autorizacoes(f),
        queryFn: () => listarAutorizacoes(f),
        staleTime: 30_000,
      })
      break
    }
    case '/fornecedores': {
      const params = {
        pagina: t.fornecedoresPagina,
        por_pagina: 50,
        busca: t.fornecedoresBusca.trim() || undefined,
      }
      void qc.prefetchQuery({
        queryKey: chaves.fornecedores(params),
        queryFn: () => listarFornecedoresPagina(params),
        staleTime: 30_000,
      })
      break
    }
    case '/desempenho':
      void qc.prefetchQuery({ queryKey: chaves.sla(30), queryFn: () => listarSla(30), staleTime: 30_000 })
      break
    case '/custo':
      void qc.prefetchQuery({ queryKey: chaves.custoPainel, queryFn: painelCusto, staleTime: 30_000 })
      break
    case '/avisos':
      void qc.prefetchQuery({
        queryKey: chaves.avisos(t.avisosArquivados, t.avisosPagina),
        queryFn: () => listarAvisos(t.avisosArquivados, { pagina: t.avisosPagina, por_pagina: 50 }),
        staleTime: 30_000,
      })
      break
    case '/configuracoes':
    case '/regras':
      void qc.prefetchQuery({ queryKey: chaves.gestores, queryFn: listarGestores, staleTime: 30_000 })
      break
  }
}

// Sininho de avisos (Etapa 3) — badge com o número de avisos não lidos,
// atualizado sozinho (polling de 60s). Leva pra Central de Avisos.
function SininhoAvisos({ aoNavegar }: { aoNavegar?: () => void }) {
  const { data: naoLidos = 0 } = useContadorAvisos()
  const qc = useQueryClient()
  return (
    <NavLink
      to="/avisos"
      onClick={aoNavegar}
      onMouseEnter={() => prefetchDadosRota(qc, '/avisos')}
      aria-label={`Avisos${naoLidos > 0 ? ` (${naoLidos} não lidos)` : ''}`}
      title="Avisos"
      className={({ isActive }) =>
        `relative flex shrink-0 items-center rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
          isActive
            ? 'bg-blue-500 text-white'
            : 'text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil-2)] hover:text-[var(--texto)]'
        }`
      }
    >
      <svg
        aria-hidden="true"
        className="h-5 w-5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
      </svg>
      {naoLidos > 0 && (
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
          {naoLidos > 9 ? '9+' : naoLidos}
        </span>
      )}
    </NavLink>
  )
}

// Rótulo do menu com um badge opcional (usado nos Lembretes que estão chegando)
function RotuloComBadge({ label, badge }: { label: string; badge: number }) {
  if (badge <= 0) return <>{label}</>
  return (
    <span className="inline-flex items-center gap-1.5">
      {label}
      <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[11px] font-semibold leading-none text-white">
        {badge > 99 ? '99+' : badge}
      </span>
    </span>
  )
}

// Menu suspenso "Gestão ▾" (B4 do plano Mesa): agrupa as áreas de configuração
// e análise que não são do dia a dia — a barra fica com o essencial. Fecha ao
// clicar fora ou trocar de rota; o hover pré-carrega os dados de cada item.
function GrupoMenu({
  rotulo,
  itens,
  pill,
  qc,
}: {
  rotulo: string
  itens: { to: string; label: string }[]
  pill: (ativo: boolean) => string
  qc: QueryClient
}) {
  const [aberto, setAberto] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const location = useLocation()

  useEffect(() => setAberto(false), [location.pathname])
  useEffect(() => {
    function fora(e: globalThis.MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setAberto(false)
    }
    document.addEventListener('mousedown', fora)
    return () => document.removeEventListener('mousedown', fora)
  }, [])

  if (itens.length === 0) return null
  const ativo = itens.some((i) => location.pathname.startsWith(i.to))

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setAberto((a) => !a)}
        aria-expanded={aberto}
        className={pill(ativo)}
      >
        {rotulo} <CaretDown size={11} aria-hidden className="inline align-[-0.1em]" />
      </button>
      {aberto && (
        <div className="absolute right-0 top-full z-30 mt-1.5 min-w-44 rounded-2xl border border-[var(--separador)] bg-[var(--fundo-elevado)] p-1.5 shadow-lg">
          {itens.map((i) => (
            <NavLink
              key={i.to}
              to={i.to}
              onMouseEnter={() => prefetchDadosRota(qc, i.to)}
              className={({ isActive }) =>
                `block rounded-xl px-3.5 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-blue-500 text-white'
                    : 'text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil)]'
                }`
              }
            >
              {i.label}
            </NavLink>
          ))}
        </div>
      )}
    </div>
  )
}

export default function Layout() {
  const [statusApi, setStatusApi] = useState<StatusApi>('carregando')
  const [menuAberto, setMenuAberto] = useState(false)
  const [trocarSenhaAberto, setTrocarSenhaAberto] = useState(false)
  const [buscaAberta, setBuscaAberta] = useState(false)
  const qc = useQueryClient()

  // Fluidez: baixa os chunks de todas as telas em segundo plano (1× por sessão)
  useEffect(() => {
    precarregarChunks()
  }, [])
  const navigate = useNavigate()
  const location = useLocation()

  // Histórico de tela (Fase 2): guarda a última rota de Notas/Fornecedores e faz
  // o menu voltar pra ela (quando ligado nas preferências, por navegador).
  const lembrarHistorico = usePreferencias((s) => s.lembrarHistorico)
  const larguraLayout = usePreferencias((s) => s.larguraLayout)
  const ultimaRotaNotas = useTelas((s) => s.ultimaRotaNotas)
  const ultimaRotaFornecedores = useTelas((s) => s.ultimaRotaFornecedores)
  const setUltimaRota = useTelas((s) => s.setUltimaRota)

  // Usuário logado + papel — decide quais itens do menu aparecem (RBAC no front;
  // a trava real é no servidor).
  const usuario = useSessao((s) => s.usuario)
  const setUsuario = useSessao((s) => s.setUsuario)
  const papel = usuario?.papel ?? null
  const linksVisiveis = LINKS.filter((l) => !l.mostrar || (papel ? l.mostrar(papel) : false))
  const podeCriarNota = podeEscreverOperacional(papel)

  // Badge privado dos Lembretes (quantos meus estão chegando/vencidos)
  const { data: lembretesChegando = 0 } = useContadorLembretes()

  // Item 5 — áreas da busca global: os links do menu (já filtrados por papel)
  // + Avisos + (se puder criar nota) Nova nota / Importar em lote.
  const areasBusca = [
    ...linksVisiveis.map((l) => ({ to: l.to, label: l.label })),
    { to: '/avisos', label: 'Avisos' },
    ...(podeCriarNota
      ? [
          { to: '/nova', label: 'Nova nota' },
          { to: '/importar', label: 'Importar em lote' },
        ]
      : []),
  ]

  // Atalho ⌘K / Ctrl+K abre a busca global (padrão de command palette)
  useEffect(() => {
    function aoTeclar(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault()
        setBuscaAberta(true)
      }
    }
    window.addEventListener('keydown', aoTeclar)
    return () => window.removeEventListener('keydown', aoTeclar)
  }, [])

  async function handleSair() {
    await logout()
    setUsuario(null)
    navigate('/login', { replace: true })
  }

  // Menu "Notas"/"Fornecedores": volta pra última tela aberta da seção quando o
  // "lembrar histórico" está ligado (senão vai pra base — comportamento antigo).
  function aoClicarSecao(e: MouseEvent<HTMLAnchorElement>, to: string) {
    if (!lembrarHistorico) return
    const destino =
      to === '/notas' ? ultimaRotaNotas : to === '/fornecedores' ? ultimaRotaFornecedores : null
    if (destino && destino !== to && destino !== location.pathname) {
      e.preventDefault()
      navigate(destino)
    }
  }

  // Fecha o menu mobile ao trocar de rota
  useEffect(() => {
    setMenuAberto(false)
  }, [location.pathname])

  // Rastreia a última rota de cada seção com sub-páginas (Fase 2)
  useEffect(() => {
    const p = location.pathname
    if (p === '/notas' || p.startsWith('/notas/')) setUltimaRota('notas', p)
    else if (p === '/fornecedores' || p.startsWith('/fornecedores/'))
      setUltimaRota('fornecedores', p)
  }, [location.pathname, setUltimaRota])

  // Aplica a largura escolhida (preferência por navegador) no documento inteiro
  useEffect(() => {
    document.documentElement.dataset.largura = larguraLayout
  }, [larguraLayout])

  useEffect(() => {
    let ativo = true
    fetch(`${API_URL}/api/health`)
      .then((res) => {
        if (ativo) setStatusApi(res.ok ? 'ok' : 'erro')
      })
      .catch(() => {
        if (ativo) setStatusApi('erro')
      })
    return () => {
      ativo = false
    }
  }, [])

  const corPontinho =
    statusApi === 'carregando'
      ? 'bg-[var(--fundo-sutil-3)] animate-pulse'
      : statusApi === 'ok'
        ? 'bg-green-500'
        : 'bg-red-500'

  const tituloPontinho =
    statusApi === 'carregando'
      ? 'Verificando API…'
      : statusApi === 'ok'
        ? 'API online'
        : 'API fora do ar'

  const pill = (isActive: boolean) =>
    `whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
      isActive
        ? 'bg-blue-500 text-white'
        : 'text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil-2)] hover:text-[var(--texto)]'
    }`

  return (
    <div className="flex min-h-screen flex-col bg-[var(--fundo)] font-sans antialiased">
      <header className="barra-topo sticky top-0 z-20 border-b border-[var(--separador)]">
        <div className="mx-auto flex h-14 w-full max-w-[var(--largura-app)] items-center justify-between gap-3 px-4">
          <Link
            to="/"
            className="flex shrink-0 items-center gap-2.5 text-base font-semibold tracking-tight text-[var(--texto)]"
          >
            <img src="/blue-logo.png" alt="Blue" className="h-7 w-auto object-contain" />
            AutorizaNF
          </Link>

          {/* Item 5 — lupa da busca global, coladinha na marca */}
          <button
            type="button"
            onClick={() => setBuscaAberta(true)}
            aria-label="Buscar (Ctrl+K)"
            title="Buscar áreas, notas e fornecedores (Ctrl+K)"
            className="-ml-1 mr-auto flex h-9 w-9 items-center justify-center rounded-full text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-2)] hover:text-[var(--texto)]"
          >
            <MagnifyingGlass size={20} aria-hidden />
          </button>

          {/* Navegação desktop (lg+) — sem quebra de linha. B4 do plano Mesa:
              os itens de "Gestão" saem da barra e viram um menu suspenso —
              menos coisa disputando atenção com a Mesa e as Notas. */}
          <nav className="hidden items-center gap-1.5 lg:flex">
            {linksVisiveis
              .filter((l) => !l.grupo)
              .map((l) => (
                <NavLink
                  key={l.to}
                  to={l.to}
                  end={l.end}
                  onClick={(e) => aoClicarSecao(e, l.to)}
                  onMouseEnter={() => prefetchDadosRota(qc, l.to)}
                  onFocus={() => prefetchDadosRota(qc, l.to)}
                  className={({ isActive }) => pill(isActive)}
                >
                  <RotuloComBadge label={l.label} badge={l.to === '/lembretes' ? lembretesChegando : 0} />
                </NavLink>
              ))}
            <GrupoMenu
              rotulo="Gestão"
              itens={linksVisiveis.filter((l) => l.grupo === 'gestao')}
              pill={pill}
              qc={qc}
            />
            <SininhoAvisos />
            {podeCriarNota && (
              <NavLink
                to="/nova"
                className={({ isActive }) =>
                  `whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-medium text-white transition-colors ${
                    isActive ? 'bg-blue-700' : 'bg-blue-600 hover:bg-blue-700'
                  }`
                }
              >
                Nova nota
              </NavLink>
            )}
            {usuario && (
              <button
                type="button"
                onClick={() => setTrocarSenhaAberto(true)}
                className="ml-1 max-w-[10rem] truncate rounded-full px-3 py-1.5 text-sm text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
                title={`${usuario.nome} · ${PAPEL_LABEL[usuario.papel]} — clique pra trocar a senha`}
              >
                {usuario.nome}
              </button>
            )}
            <button
              type="button"
              onClick={handleSair}
              className="whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-2)] hover:text-[var(--texto)]"
            >
              Sair
            </button>
          </nav>

          {/* Ações mobile (< lg): sino sempre visível + botão de menu */}
          <div className="flex items-center gap-1 lg:hidden">
            <SininhoAvisos />
            {podeCriarNota && (
            <NavLink
              to="/nova"
              aria-label="Nova nota"
              className={({ isActive }) =>
                `flex h-9 w-9 items-center justify-center rounded-full text-white transition-colors ${
                  isActive ? 'bg-blue-700' : 'bg-blue-600 hover:bg-blue-700'
                }`
              }
            >
              <Plus size={20} aria-hidden />
            </NavLink>
            )}
            <button
              type="button"
              onClick={() => setMenuAberto((v) => !v)}
              aria-label="Menu"
              aria-expanded={menuAberto}
              className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
            >
              {menuAberto ? <X size={24} aria-hidden /> : <List size={24} aria-hidden />}
            </button>
          </div>
        </div>

        {/* Painel do menu mobile */}
        {menuAberto && (
          <nav className="animate-fade-in border-t border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-3 lg:hidden">
            <div className="mx-auto grid max-w-[var(--largura-app)] grid-cols-2 gap-2">
              {linksVisiveis.map((l) => (
                <NavLink
                  key={l.to}
                  to={l.to}
                  end={l.end}
                  onClick={(e) => aoClicarSecao(e, l.to)}
                  className={({ isActive }) =>
                    `rounded-2xl px-4 py-2.5 text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-blue-500 text-white'
                        : 'bg-[var(--fundo-sutil)] text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil-2)]'
                    }`
                  }
                >
                  <RotuloComBadge label={l.label} badge={l.to === '/lembretes' ? lembretesChegando : 0} />
                </NavLink>
              ))}
              <NavLink
                to="/avisos"
                className={({ isActive }) =>
                  `rounded-2xl px-4 py-2.5 text-sm font-medium transition-colors ${
                    isActive ? 'bg-blue-500 text-white' : 'bg-[var(--fundo-sutil)] text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil-2)]'
                  }`
                }
              >
                Avisos
              </NavLink>
              <button
                type="button"
                onClick={() => {
                  setMenuAberto(false)
                  setTrocarSenhaAberto(true)
                }}
                className="rounded-2xl bg-[var(--fundo-sutil)] px-4 py-2.5 text-left text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
              >
                Trocar senha
              </button>
              <button
                type="button"
                onClick={handleSair}
                className="rounded-2xl bg-[var(--fundo-sutil)] px-4 py-2.5 text-left text-sm font-medium text-red-600 transition-colors hover:bg-red-50"
              >
                Sair
              </button>
            </div>
          </nav>
        )}
      </header>

      {trocarSenhaAberto && <ModalTrocarSenha onFechar={() => setTrocarSenhaAberto(false)} />}

      {buscaAberta && (
        <BuscaGlobal areas={areasBusca} onFechar={() => setBuscaAberta(false)} />
      )}

      {/* Etapa 5 do batch: post-its fixáveis — overlay GLOBAL, persistem ao
          trocar de aba (por isso ficam aqui no Layout raiz, não numa página) */}
      <PostIts />

      <main className="mx-auto w-full max-w-[var(--largura-app)] flex-1 px-4 py-8">
        {/* key por rota => o conteúdo entra com um fade suave a cada navegação */}
        <div key={location.pathname} className="animate-fade-in">
          <Outlet />
        </div>
      </main>

      <footer className="pb-segura mx-auto flex w-full max-w-[var(--largura-app)] items-center justify-center gap-2 px-4 pt-2 pb-6 text-xs text-[var(--texto-2)]">
        <span>Uso interno · Barbieri Transportes</span>
        <span title={tituloPontinho} className={`h-2 w-2 rounded-full ${corPontinho}`} />
      </footer>
    </div>
  )
}
