// Tela de login da área admin (Etapa 4) — só uma senha, sem usuário/cadastro.
import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ApiError, login } from '../lib/api'

export default function Login() {
  const [senha, setSenha] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const navigate = useNavigate()
  const location = useLocation()
  const destino = (location.state as { de?: string } | null)?.de ?? '/'

  async function handleSubmit(evento: React.FormEvent) {
    evento.preventDefault()
    setEnviando(true)
    setErro(null)
    try {
      await login(senha)
      navigate(destino, { replace: true })
    } catch (e) {
      setErro(e instanceof ApiError ? e.message : 'Não foi possível entrar. Tente de novo.')
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-100 px-4 font-sans antialiased">
      <div className="w-full max-w-sm rounded-3xl bg-white p-8 shadow-[0_8px_30px_rgba(0,0,0,0.06)] animate-fade-in">
        <img src="/blue-logo.png" alt="Blue" className="mx-auto h-12 w-auto object-contain" />
        <p className="mt-4 text-center text-xs font-medium uppercase tracking-widest text-gray-400">
          Barbieri Transportes
        </p>
        <h1 className="mt-1 text-center text-lg font-semibold tracking-tight text-gray-900">
          AutorizaNF
        </h1>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="senha" className="mb-1.5 block text-sm font-medium text-gray-700">
              Senha
            </label>
            <input
              id="senha"
              type="password"
              autoFocus
              required
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              className="w-full rounded-2xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-900 outline-none transition focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-100"
            />
          </div>

          {erro && (
            <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{erro}</p>
          )}

          <button
            type="submit"
            disabled={enviando || senha.trim() === ''}
            className="w-full rounded-full bg-blue-600 px-4 py-3 text-sm font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {enviando ? 'Entrando…' : 'Entrar'}
          </button>
        </form>
      </div>
    </div>
  )
}
