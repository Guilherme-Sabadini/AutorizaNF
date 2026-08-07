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
  /** true = lista na ordem do PDF "Baixar organizado" (dia > fornecedor >
   *  filial) — pra conferir a pilha impressa nota por nota. */
  notasOrganizado: boolean
  setNotasOrganizado: (valor: boolean) => void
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
      | 'notasDespesasGerais'
      | 'notasOrganizado',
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

  // ---- Tela Custo: seções recolhíveis (Fatia 1) ----
  // Guarda o estado EXPLÍCITO (aberto/fechado) por id de seção. Ausente = usa o
  // padrão de cada seção (aberta, salvo padraoFechado). Assim funciona pros dois
  // defaults e sobrevive à troca de aba/reload; fechar o navegador limpa.
  custoSecoes: Record<string, boolean>
  setCustoSecao: (id: string, aberto: boolean) => void

  // ---- Tela Custo: aba atual + filtros (Fatia 3) ----
  // Tudo persistido (sessionStorage): volta pra a mesma aba e os mesmos filtros
  // ao trocar de tela/recarregar. Período em DIAS (90 | 365 | 'tudo').
  custoAba: string
  custoPeriodo: 90 | 365 | 'tudo'
  /** Período das lentes de PREÇO, separado: comparar preço quer histórico
   *  longo (90 dias esconderia quase tudo), então nasce em 'tudo'. */
  custoPeriodoPreco: 90 | 365 | 'tudo'
  custoFornecedor: string // CNPJ do fornecedor filtrado
  custoCategoria: string // nome da categoria de peça
  /** Busca livre da lente (produto, código, nº de peça, fornecedor). */
  custoBusca: string
  /** 'importa' = só o que pede ação; 'tudo' = mostra também neutro e sem comparação. */
  custoModo: 'importa' | 'tudo'
  /** Página da lente atual (volta pra 1 quando busca/filtro/lente mudam). */
  custoPagina: number
  setCustoAba: (aba: string) => void
  setCustoBusca: (v: string) => void
  setCustoModo: (v: 'importa' | 'tudo') => void
  setCustoPagina: (v: number) => void
  setCustoFiltro: (
    campo: 'custoPeriodo' | 'custoPeriodoPreco' | 'custoFornecedor' | 'custoCategoria',
    valor: 90 | 365 | 'tudo' | string,
  ) => void
  limparFiltrosCusto: () => void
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
      notasOrganizado: false,
      // Trocar a ordem muda o conjunto (o modo organizado só traz nota com PDF)
      // e a posição de tudo — voltar pra página 1 é o único comportamento que
      // não deixa você no meio de uma sequência que mudou.
      setNotasOrganizado: (valor) => set({ notasOrganizado: valor, notasPagina: 1 }),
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

      ultimaRotaNotas: '/notas',
      ultimaRotaFornecedores: '/fornecedores',
      setUltimaRota: (secao, rota) =>
        set(secao === 'notas' ? { ultimaRotaNotas: rota } : { ultimaRotaFornecedores: rota }),

      custoSecoes: {},
      setCustoSecao: (id, aberto) =>
        set((s) => ({ custoSecoes: { ...s.custoSecoes, [id]: aberto } })),

      custoAba: 'geral',
      custoPeriodo: 90,
      custoPeriodoPreco: 'tudo',
      custoFornecedor: '',
      custoCategoria: '',
      custoBusca: '',
      custoModo: 'importa',
      custoPagina: 1,
      // Trocar de lente sempre volta pra a página 1 — senão você cai na página 7
      // de uma lista que agora tem 2 páginas.
      setCustoAba: (aba) => set({ custoAba: aba, custoPagina: 1 }),
      setCustoBusca: (v) => set({ custoBusca: v, custoPagina: 1 }),
      setCustoModo: (v) => set({ custoModo: v, custoPagina: 1 }),
      setCustoPagina: (v) => set({ custoPagina: Math.max(1, v) }),
      setCustoFiltro: (campo, valor) =>
        set({ [campo]: valor, custoPagina: 1 } as Partial<EstadoTelas>),
      limparFiltrosCusto: () =>
        set({
          custoPeriodo: 90,
          custoPeriodoPreco: 'tudo',
          custoFornecedor: '',
          custoCategoria: '',
          custoBusca: '',
          custoPagina: 1,
        }),
    }),
    {
      name: 'autorizanf-telas',
      storage: createJSONStorage(() => sessionStorage),
    },
  ),
)
