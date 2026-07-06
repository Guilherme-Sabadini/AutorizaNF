// Guarda de rota da área admin: confere a sessão antes de mostrar qualquer
// tela protegida e manda pro /login quem não estiver autenticado. Também
// escuta o evento disparado pela API quando uma sessão expira no meio do uso.
import { useEffect, useState } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { EVENTO_NAO_AUTENTICADO, verificarSessao } from '../lib/api'

export default function RequireAuth() {
  const [status, setStatus] = useState<'verificando' | 'autenticado' | 'nao-autenticado'>(
    'verificando',
  )
  const location = useLocation()

  useEffect(() => {
    let ativo = true
    verificarSessao().then((autenticado) => {
      if (ativo) setStatus(autenticado ? 'autenticado' : 'nao-autenticado')
    })
    return () => {
      ativo = false
    }
  }, [])

  useEffect(() => {
    const aoExpirar = () => setStatus('nao-autenticado')
    window.addEventListener(EVENTO_NAO_AUTENTICADO, aoExpirar)
    return () => window.removeEventListener(EVENTO_NAO_AUTENTICADO, aoExpirar)
  }, [])

  if (status === 'verificando') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-100 text-sm text-gray-400">
        Carregando…
      </div>
    )
  }

  if (status === 'nao-autenticado') {
    return <Navigate to="/login" replace state={{ de: location.pathname }} />
  }

  return <Outlet />
}
