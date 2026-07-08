// Estado persistente das telas (Etapa 6.1) — Zustand + sessionStorage.
// Sair de uma tela e voltar restaura filtros, busca e seleção exatamente como
// estavam; um reload acidental também sobrevive. Fechar o navegador LIMPA
// (sessionStorage) — rascunho velho não reaparece dias depois.
import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'

interface EstadoTelas {
  // ---- Tela Notas: filtros + seleção em lote ----
  notasStatus: string
  notasTipo: string
  notasGestorId: string
  notasBusca: string
  notasSelecionadas: string[]
  setNotasFiltro: (
    campo: 'notasStatus' | 'notasTipo' | 'notasGestorId' | 'notasBusca',
    valor: string,
  ) => void
  setNotasSelecionadas: (ids: string[]) => void
  limparFiltrosNotas: () => void

  // ---- Tela Fornecedores: busca ----
  fornecedoresBusca: string
  setFornecedoresBusca: (valor: string) => void

  // ---- Tela Avisos: toggle de arquivados ----
  avisosArquivados: boolean
  setAvisosArquivados: (valor: boolean) => void
}

export const useTelas = create<EstadoTelas>()(
  persist(
    (set) => ({
      notasStatus: '',
      notasTipo: '',
      notasGestorId: '',
      notasBusca: '',
      notasSelecionadas: [],
      setNotasFiltro: (campo, valor) => set({ [campo]: valor }),
      setNotasSelecionadas: (ids) => set({ notasSelecionadas: ids }),
      limparFiltrosNotas: () =>
        set({ notasStatus: '', notasTipo: '', notasGestorId: '', notasBusca: '' }),

      fornecedoresBusca: '',
      setFornecedoresBusca: (valor) => set({ fornecedoresBusca: valor }),

      avisosArquivados: false,
      setAvisosArquivados: (valor) => set({ avisosArquivados: valor }),
    }),
    {
      name: 'autorizanf-telas',
      storage: createJSONStorage(() => sessionStorage),
    },
  ),
)
