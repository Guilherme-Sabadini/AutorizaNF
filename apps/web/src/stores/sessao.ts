// Usuário logado. PERSISTIDO em localStorage (junto com a chave de sessão) pra
// o app abrir INSTANTANEAMENTE com o menu certo — sem esperar a validação da
// sessão na rede (o RequireAuth valida em segundo plano e derruba se inválida).
// Aqui ficam só nome/login/papel (nada sensível): a trava REAL de cada ação é
// sempre no servidor (RBAC) — este cache é só pra interface não piscar.
import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type { UsuarioSessao } from '../lib/api'

interface EstadoSessao {
  usuario: UsuarioSessao | null
  setUsuario: (u: UsuarioSessao | null) => void
}

export const useSessao = create<EstadoSessao>()(
  persist(
    (set) => ({
      usuario: null,
      setUsuario: (usuario) => set({ usuario }),
    }),
    {
      name: 'autorizanf-usuario',
      storage: createJSONStorage(() => localStorage),
    },
  ),
)
