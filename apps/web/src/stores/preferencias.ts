// Preferências de navegação por NAVEGADOR (Fase 2). Em localStorage — duram
// entre sessões (diferente do estado das telas, que é sessionStorage e some ao
// fechar o navegador). Hoje guarda só o toggle do "lembrar histórico de tela".
import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'

/** Largura do conteúdo — quanto o app aproveita a tela (por navegador). */
export type LarguraLayout = 'padrao' | 'larga' | 'cheia'

/** Tema (DESIGN.md §7). 'automatico' segue o aparelho/sistema. */
export type Tema = 'claro' | 'escuro' | 'automatico'

interface EstadoPreferencias {
  /** Voltar pra última tela aberta em cada seção do menu (Notas, Fornecedores).
   *  Ligado por padrão; a pessoa pode desligar em Configurações. */
  lembrarHistorico: boolean
  setLembrarHistorico: (valor: boolean) => void
  /** Largura do layout: 'padrao' (como sempre), 'larga' ou 'cheia' */
  larguraLayout: LarguraLayout
  setLarguraLayout: (valor: LarguraLayout) => void
  /** Linhas por página nas listagens (Etapa 3 do batch): 30 padrão, 30–100. */
  porPagina: number
  setPorPagina: (valor: number) => void
  /** Linhas por página na lente "Por veículo" do Custo (10–100). */
  porPaginaCusto: number
  setPorPaginaCusto: (valor: number) => void
  /** Claro / escuro / automático (segue o sistema). Nasce CLARO: mudar o
   *  visual de todo mundo sem avisar seria surpresa em sistema em uso. */
  tema: Tema
  setTema: (valor: Tema) => void
}

export const usePreferencias = create<EstadoPreferencias>()(
  persist(
    (set) => ({
      lembrarHistorico: true,
      setLembrarHistorico: (valor) => set({ lembrarHistorico: valor }),
      larguraLayout: 'padrao',
      setLarguraLayout: (valor) => set({ larguraLayout: valor }),
      porPagina: 30,
      setPorPagina: (valor) => set({ porPagina: Math.min(100, Math.max(10, valor)) }),
      porPaginaCusto: 30,
      setPorPaginaCusto: (valor) => set({ porPaginaCusto: Math.min(100, Math.max(10, valor)) }),
      tema: 'claro',
      setTema: (valor) => set({ tema: valor }),
    }),
    {
      name: 'autorizanf-preferencias',
      storage: createJSONStorage(() => localStorage),
    },
  ),
)
