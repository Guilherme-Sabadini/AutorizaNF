// Guarda de rota da área admin. FLUIDEZ: quem tem sessão + usuário guardados
// entra DIRETO (zero "Carregando…" no arranque) — a validação da sessão roda em
// segundo plano e, se ela tiver expirado/sido revogada, derruba pro /login na
// hora (as próprias chamadas 401 também derrubam, via EVENTO_NAO_AUTENTICADO).
// A segurança não depende deste atalho: toda rota da API confere a sessão e o
// papel no servidor — aqui é só a casca da interface.
import { useEffect, useState } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { EVENTO_NAO_AUTENTICADO, obterChaveSessao, verificarSessao } from '../lib/api'
import { useSessao } from '../stores/sessao'

export default function RequireAuth() {
  const setUsuario = useSessao((s) => s.setUsuario)
  const usuarioCache = useSessao((s) => s.usuario)

  // Estado inicial OTIMISTA: chave + usuário em cache = autenticado (instantâneo).
  // Sem chave = login direto. Chave sem usuário em cache (raro, 1ª carga pós-
  // atualização) = verifica antes de mostrar.
  const [status, setStatus] = useState<'verificando' | 'autenticado' | 'nao-autenticado'>(() => {
    const temChave = Boolean(obterChaveSessao())
    if (!temChave) return 'nao-autenticado'
    return usuarioCache ? 'autenticado' : 'verificando'
  })
  const location = useLocation()

  // Validação em segundo plano (sempre roda): atualiza o usuário/papel do cache
  // e derruba a sessão inválida.
  useEffect(() => {
    let ativo = true
    verificarSessao().then((usuario) => {
      if (!ativo) return
      setUsuario(usuario)
      setStatus(usuario ? 'autenticado' : 'nao-autenticado')
    })
    return () => {
      ativo = false
    }
  }, [setUsuario])

  useEffect(() => {
    const aoExpirar = () => {
      setUsuario(null)
      setStatus('nao-autenticado')
    }
    window.addEventListener(EVENTO_NAO_AUTENTICADO, aoExpirar)
    return () => window.removeEventListener(EVENTO_NAO_AUTENTICADO, aoExpirar)
  }, [setUsuario])

  if (status === 'verificando') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--fundo-sutil-2)] text-sm text-[var(--texto-2)]">
        Carregando…
      </div>
    )
  }

  if (status === 'nao-autenticado') {
    return <Navigate to="/login" replace state={{ de: location.pathname }} />
  }

  // O papel 'estoque' só tem a área de estoque — se cair em qualquer outra rota
  // (ex.: recarregar em "/"), manda pra /estoque em vez do painel admin.
  if (usuarioCache?.papel === 'estoque' && !location.pathname.startsWith('/estoque')) {
    return <Navigate to="/estoque" replace />
  }

  return <Outlet />
}
