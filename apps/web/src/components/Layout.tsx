import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { API_URL, logout } from '../lib/api'

type StatusApi = 'carregando' | 'ok' | 'erro'

export default function Layout() {
  const [statusApi, setStatusApi] = useState<StatusApi>('carregando')
  const navigate = useNavigate()
  const location = useLocation()

  async function handleSair() {
    await logout()
    navigate('/login', { replace: true })
  }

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

  return (
    <div className="flex min-h-screen flex-col bg-gray-100 font-sans antialiased">
      <header className="sticky top-0 z-20 border-b border-gray-200/70 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-3 px-4">
          <Link
            to="/"
            className="flex items-center gap-2.5 text-base font-semibold tracking-tight text-gray-900"
          >
            <img src="/blue-logo.png" alt="Blue" className="h-7 w-auto object-contain" />
            AutorizaNF
          </Link>

          <nav className="flex items-center gap-2">
            <NavLink
              to="/"
              end
              className={({ isActive }) =>
                `rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-blue-500 text-white'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                }`
              }
            >
              Notas
            </NavLink>
            <NavLink
              to="/a-pagar"
              className={({ isActive }) =>
                `rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-blue-500 text-white'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                }`
              }
            >
              A pagar
            </NavLink>
            <NavLink
              to="/contas"
              className={({ isActive }) =>
                `rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-blue-500 text-white'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                }`
              }
            >
              Contas
            </NavLink>
            <NavLink
              to="/fornecedores"
              className={({ isActive }) =>
                `rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-blue-500 text-white'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                }`
              }
            >
              Fornecedores
            </NavLink>
            <NavLink
              to="/configuracoes"
              aria-label="Configurações"
              title="Configurações"
              className={({ isActive }) =>
                `flex items-center rounded-full px-3 py-1.5 text-sm font-medium transition-colors sm:px-4 ${
                  isActive
                    ? 'bg-blue-500 text-white'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                }`
              }
            >
              <span className="hidden sm:inline">Configurações</span>
              {/* Em telas estreitas o link vira só o ícone de engrenagem */}
              <svg
                aria-hidden="true"
                className="h-4 w-4 sm:hidden"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </NavLink>
            <NavLink
              to="/nova"
              className={({ isActive }) =>
                `rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-blue-700 text-white'
                    : 'bg-blue-600 text-white hover:bg-blue-700'
                }`
              }
            >
              Nova nota
            </NavLink>
            <button
              type="button"
              onClick={handleSair}
              className="rounded-full px-4 py-1.5 text-sm font-medium text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
            >
              Sair
            </button>
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
        {/* key por rota => o conteúdo entra com um fade suave a cada navegação */}
        <div key={location.pathname} className="animate-fade-in">
          <Outlet />
        </div>
      </main>

      <footer className="mx-auto flex w-full max-w-5xl items-center justify-center gap-2 px-4 pb-6 text-xs text-gray-400">
        <span>Uso interno · Barbieri Transportes</span>
        <span
          title={tituloPontinho}
          className={`h-2 w-2 rounded-full ${corPontinho}`}
        />
      </footer>
    </div>
  )
}
