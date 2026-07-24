// Tela de login — usuário + senha (multi-usuário, migration 0026). O admin
// principal também pode entrar pela senha mestre de emergência (deixe o campo
// usuário em branco e use a senha mestre), enquanto ela estiver ligada.
import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ApiError, login } from '../lib/api'
import { useSessao } from '../stores/sessao'

export default function Login() {
  const [usuario, setUsuario] = useState('')
  const [senha, setSenha] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const navigate = useNavigate()
  const location = useLocation()
  const setUsuarioSessao = useSessao((s) => s.setUsuario)
  const destino = (location.state as { de?: string } | null)?.de ?? '/'

  async function handleSubmit(evento: React.FormEvent) {
    evento.preventDefault()
    setEnviando(true)
    setErro(null)
    try {
      const u = await login(usuario, senha)
      setUsuarioSessao(u)
      // Estoque tem área própria; o resto vai pro destino pedido (ou a home).
      navigate(u.papel === 'estoque' ? '/estoque' : destino, { replace: true })
    } catch (e) {
      setErro(e instanceof ApiError ? e.message : 'Não foi possível entrar. Tente de novo.')
    } finally {
      setEnviando(false)
    }
  }

  const campo =
    'w-full rounded-2xl border border-[var(--separador)] bg-[var(--fundo-sutil)] px-4 py-3 text-sm text-[var(--texto)] outline-none transition focus:border-blue-500 focus:bg-[var(--fundo-elevado)] focus:ring-2 focus:ring-blue-100'

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--fundo-sutil-2)] px-4 font-sans antialiased">
      <div className="w-full max-w-sm card p-8 animate-fade-in">
        <img src="/blue-logo.png" alt="Blue" className="mx-auto h-12 w-auto object-contain" />
        <p className="mt-4 text-center text-xs font-medium uppercase tracking-widest text-[var(--texto-2)]">
          Barbieri Transportes
        </p>
        <h1 className="mt-1 text-center text-lg font-semibold tracking-tight text-[var(--texto)]">
          AutorizaNF
        </h1>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="usuario" className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">
              Usuário
            </label>
            <input
              id="usuario"
              type="text"
              autoFocus
              autoComplete="username"
              value={usuario}
              onChange={(e) => setUsuario(e.target.value)}
              placeholder="seu login"
              className={campo}
            />
          </div>
          <div>
            <label htmlFor="senha" className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">
              Senha
            </label>
            <input
              id="senha"
              type="password"
              required
              autoComplete="current-password"
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              className={campo}
            />
          </div>

          {erro && (
            <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">{erro}</p>
          )}

          <button
            type="submit"
            disabled={enviando || senha.trim() === ''}
            className="btn-primary w-full"
          >
            {enviando ? 'Entrando…' : 'Entrar'}
          </button>
        </form>
      </div>
    </div>
  )
}
