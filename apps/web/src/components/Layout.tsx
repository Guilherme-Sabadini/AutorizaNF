import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { API_URL, logout } from '../lib/api'
import { useContadorAvisos } from '../hooks/queries'

type StatusApi = 'carregando' | 'ok' | 'erro'

// Links de navegação — num array só pra não repetir markup no desktop e no
// menu mobile. O sino (avisos) e "Nova nota"/"Sair" são tratados à parte.
const LINKS: { to: string; label: string; end?: boolean }[] = [
  { to: '/', label: 'Notas', end: true },
  { to: '/a-pagar', label: 'A pagar' },
  { to: '/contas', label: 'Contas' },
  { to: '/fornecedores', label: 'Fornecedores' },
  { to: '/desempenho', label: 'Desempenho' },
  { to: '/configuracoes', label: 'Configurações' },
]

// Sininho de avisos (Etapa 3) — badge com o número de avisos não lidos,
// atualizado sozinho (polling de 60s). Leva pra Central de Avisos.
function SininhoAvisos({ aoNavegar }: { aoNavegar?: () => void }) {
  const { data: naoLidos = 0 } = useContadorAvisos()
  return (
    <NavLink
      to="/avisos"
      onClick={aoNavegar}
      aria-label={`Avisos${naoLidos > 0 ? ` (${naoLidos} não lidos)` : ''}`}
      title="Avisos"
      className={({ isActive }) =>
        `relative flex shrink-0 items-center rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
          isActive
            ? 'bg-blue-500 text-white'
            : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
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

export default function Layout() {
  const [statusApi, setStatusApi] = useState<StatusApi>('carregando')
  const [menuAberto, setMenuAberto] = useState(false)
  const navigate = useNavigate()
  const location = useLocation()

  async function handleSair() {
    await logout()
    navigate('/login', { replace: true })
  }

  // Fecha o menu mobile ao trocar de rota
  useEffect(() => {
    setMenuAberto(false)
  }, [location.pathname])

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
      ? 'bg-gray-300 animate-pulse'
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
        : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
    }`

  return (
    <div className="flex min-h-screen flex-col bg-gray-100 font-sans antialiased">
      <header className="sticky top-0 z-20 border-b border-gray-200/70 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-3 px-4">
          <Link
            to="/"
            className="flex shrink-0 items-center gap-2.5 text-base font-semibold tracking-tight text-gray-900"
          >
            <img src="/blue-logo.png" alt="Blue" className="h-7 w-auto object-contain" />
            AutorizaNF
          </Link>

          {/* Navegação desktop (lg+) — sem quebra de linha */}
          <nav className="hidden items-center gap-1.5 lg:flex">
            {LINKS.map((l) => (
              <NavLink key={l.to} to={l.to} end={l.end} className={({ isActive }) => pill(isActive)}>
                {l.label}
              </NavLink>
            ))}
            <SininhoAvisos />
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
            <button
              type="button"
              onClick={handleSair}
              className="whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
            >
              Sair
            </button>
          </nav>

          {/* Ações mobile (< lg): sino sempre visível + botão de menu */}
          <div className="flex items-center gap-1 lg:hidden">
            <SininhoAvisos />
            <NavLink
              to="/nova"
              aria-label="Nova nota"
              className={({ isActive }) =>
                `flex h-9 w-9 items-center justify-center rounded-full text-white transition-colors ${
                  isActive ? 'bg-blue-700' : 'bg-blue-600 hover:bg-blue-700'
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
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
            </NavLink>
            <button
              type="button"
              onClick={() => setMenuAberto((v) => !v)}
              aria-label="Menu"
              aria-expanded={menuAberto}
              className="flex h-9 w-9 items-center justify-center rounded-full text-gray-600 transition-colors hover:bg-gray-100"
            >
              <svg
                aria-hidden="true"
                className="h-6 w-6"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                {menuAberto ? (
                  <>
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </>
                ) : (
                  <>
                    <line x1="3" y1="12" x2="21" y2="12" />
                    <line x1="3" y1="6" x2="21" y2="6" />
                    <line x1="3" y1="18" x2="21" y2="18" />
                  </>
                )}
              </svg>
            </button>
          </div>
        </div>

        {/* Painel do menu mobile */}
        {menuAberto && (
          <nav className="animate-fade-in border-t border-gray-100 bg-white px-4 py-3 lg:hidden">
            <div className="mx-auto grid max-w-6xl grid-cols-2 gap-2">
              {LINKS.map((l) => (
                <NavLink
                  key={l.to}
                  to={l.to}
                  end={l.end}
                  className={({ isActive }) =>
                    `rounded-2xl px-4 py-2.5 text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-blue-500 text-white'
                        : 'bg-gray-50 text-gray-700 hover:bg-gray-100'
                    }`
                  }
                >
                  {l.label}
                </NavLink>
              ))}
              <NavLink
                to="/avisos"
                className={({ isActive }) =>
                  `rounded-2xl px-4 py-2.5 text-sm font-medium transition-colors ${
                    isActive ? 'bg-blue-500 text-white' : 'bg-gray-50 text-gray-700 hover:bg-gray-100'
                  }`
                }
              >
                Avisos
              </NavLink>
              <button
                type="button"
                onClick={handleSair}
                className="rounded-2xl bg-gray-50 px-4 py-2.5 text-left text-sm font-medium text-red-600 transition-colors hover:bg-red-50"
              >
                Sair
              </button>
            </div>
          </nav>
        )}
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
        {/* key por rota => o conteúdo entra com um fade suave a cada navegação */}
        <div key={location.pathname} className="animate-fade-in">
          <Outlet />
        </div>
      </main>

      <footer className="mx-auto flex w-full max-w-5xl items-center justify-center gap-2 px-4 pb-6 text-xs text-gray-400">
        <span>Uso interno · Barbieri Transportes</span>
        <span title={tituloPontinho} className={`h-2 w-2 rounded-full ${corPontinho}`} />
      </footer>
    </div>
  )
}
