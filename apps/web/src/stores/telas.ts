// Estado persistente das telas (Etapa 6.1) — Zustand + sessionStorage.
// Sair de uma tela e voltar restaura filtros, busca, seleção E a página exatamente
// como estavam; um reload acidental também sobrevive. Fechar o navegador LIMPA
// (sessionStorage) — rascunho velho não reaparece dias depois.
//
// Fase 1: cada lista guarda também a PÁGINA atual. Mudar qualquer filtro/busca
// zera a página pra 1 aqui mesmo (no store) — os componentes não precisam
// lembrar de resetar.
import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'

interface EstadoTelas {
  // ---- Tela Notas: filtros + seleção em lote + página ----
  notasStatus: string
  notasTipo: string
  notasGestorId: string
  notasEmpresa: string
  notasDataDe: string
  notasDataAte: string
  notasBusca: string
  // ---- Filtros Detalhados (painel avançado) ----
  notasCategoria: string
  notasCriadaDe: string
  notasCriadaAte: string
  notasValorMin: string // em REAIS, como digitado
  notasValorMax: string
  notasPlaca: string
  notasSemPlaca: boolean
  notasComRessalva: boolean
  notasRecorrente: boolean
  notasComRetencao: boolean
  notasRotaEstoque: boolean
  notasPedeCodigo: boolean
  notasDespesasGerais: boolean
  notasSelecionadas: string[]
  notasPagina: number
  setNotasFiltro: (
    campo:
      | 'notasStatus'
      | 'notasTipo'
      | 'notasGestorId'
      | 'notasEmpresa'
      | 'notasDataDe'
      | 'notasDataAte'
      | 'notasBusca'
      | 'notasCategoria'
      | 'notasCriadaDe'
      | 'notasCriadaAte'
      | 'notasValorMin'
      | 'notasValorMax'
      | 'notasPlaca'
      | 'notasSemPlaca'
      | 'notasComRessalva'
      | 'notasRecorrente'
      | 'notasComRetencao'
      | 'notasRotaEstoque'
      | 'notasPedeCodigo'
      | 'notasDespesasGerais',
    valor: string | boolean,
  ) => void
  setNotasSelecionadas: (ids: string[]) => void
  setNotasPagina: (pagina: number) => void
  limparFiltrosNotas: () => void

  // ---- Tela Fornecedores: busca + página ----
  fornecedoresBusca: string
  fornecedoresPagina: number
  setFornecedoresBusca: (valor: string) => void
  setFornecedoresPagina: (pagina: number) => void

  // ---- Tela Avisos: toggle de arquivados + página ----
  avisosArquivados: boolean
  avisosPagina: number
  setAvisosArquivados: (valor: boolean) => void
  setAvisosPagina: (pagina: number) => void

  // ---- Histórico de navegação por seção (Fase 2) ----
  // Última rota visitada dentro de Notas (lista OU detalhe) e Fornecedores.
  // O menu volta pra cá quando "lembrar histórico" está ligado.
  ultimaRotaNotas: string
  ultimaRotaFornecedores: string
  setUltimaRota: (secao: 'notas' | 'fornecedores', rota: string) => void
}

export const useTelas = create<EstadoTelas>()(
  persist(
    (set) => ({
      notasStatus: '',
      notasTipo: '',
      notasGestorId: '',
      notasEmpresa: '',
      notasDataDe: '',
      notasDataAte: '',
      notasBusca: '',
      notasCategoria: '',
      notasCriadaDe: '',
      notasCriadaAte: '',
      notasValorMin: '',
      notasValorMax: '',
      notasPlaca: '',
      notasSemPlaca: false,
      notasComRessalva: false,
      notasRecorrente: false,
      notasComRetencao: false,
      notasRotaEstoque: false,
      notasPedeCodigo: false,
      notasDespesasGerais: false,
      notasSelecionadas: [],
      notasPagina: 1,
      // Mudar filtro/busca volta pra página 1 (o conjunto de resultados muda)
      setNotasFiltro: (campo, valor) => set({ [campo]: valor, notasPagina: 1 }),
      setNotasSelecionadas: (ids) => set({ notasSelecionadas: ids }),
      setNotasPagina: (pagina) => set({ notasPagina: pagina }),
      limparFiltrosNotas: () =>
        set({
          notasStatus: '',
          notasTipo: '',
          notasGestorId: '',
          notasEmpresa: '',
          notasDataDe: '',
          notasDataAte: '',
          notasBusca: '',
          notasCategoria: '',
          notasCriadaDe: '',
          notasCriadaAte: '',
          notasValorMin: '',
          notasValorMax: '',
          notasPlaca: '',
          notasSemPlaca: false,
          notasComRessalva: false,
          notasRecorrente: false,
          notasComRetencao: false,
          notasRotaEstoque: false,
          notasPedeCodigo: false,
          notasDespesasGerais: false,
          notasPagina: 1,
        }),

      fornecedoresBusca: '',
      fornecedoresPagina: 1,
      setFornecedoresBusca: (valor) => set({ fornecedoresBusca: valor, fornecedoresPagina: 1 }),
      setFornecedoresPagina: (pagina) => set({ fornecedoresPagina: pagina }),

      avisosArquivados: false,
      avisosPagina: 1,
      setAvisosArquivados: (valor) => set({ avisosArquivados: valor, avisosPagina: 1 }),
      setAvisosPagina: (pagina) => set({ avisosPagina: pagina }),

      ultimaRotaNotas: '/',
      ultimaRotaFornecedores: '/fornecedores',
      setUltimaRota: (secao, rota) =>
        set(secao === 'notas' ? { ultimaRotaNotas: rota } : { ultimaRotaFornecedores: rota }),
    }),
    {
      name: 'autorizanf-telas',
      storage: createJSONStorage(() => sessionStorage),
    },
  ),
)
