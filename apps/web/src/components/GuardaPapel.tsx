// Guarda de rota por papel: além de esconder o item no menu, impede que alguém
// abra a tela pela URL direta. Redireciona pra home quem não tem o papel. (A
// trava real dos DADOS é sempre no servidor; isto é a camada de UX.)
import { Navigate, Outlet } from 'react-router-dom'
import { useSessao } from '../stores/sessao'
import type { Papel } from '../lib/api'

export default function GuardaPapel({
  permitir,
}: {
  permitir: (papel: Papel | null | undefined) => boolean
}) {
  const papel = useSessao((s) => s.usuario?.papel ?? null)
  if (!permitir(papel)) return <Navigate to="/" replace />
  return <Outlet />
}
