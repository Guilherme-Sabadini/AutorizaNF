import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom'
import { API_URL, logout } from '../lib/api'

type StatusApi = 'carregando' | 'ok' | 'erro'

export default function Layout() {
  const [statusApi, setStatusApi] = useState<StatusApi>('carregando')
  const navigate = useNavigate()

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
            className="text-base font-semibold tracking-tight text-gray-900"
          >
            AutorizaNF
          </Link>

          <nav className="flex items-center gap-2">
            <NavLink
              to="/"
              end
              className={({ isActive }) =>
                `rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-gray-900 text-white'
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
                    ? 'bg-gray-900 text-white'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                }`
              }
            >
              A pagar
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
        <Outlet />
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
