// Hooks de dados com React Query — a fonte da fluidez estilo Multa Control.
// As telas leem daqui em vez de fazer fetch na mão: ao voltar numa tela, os
// dados vêm do cache NA HORA e revalidam em segundo plano (sem skeleton).
// As mutações invalidam as chaves certas pra tudo ficar coerente sozinho.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  adicionarComentario,
  atualizarPlacaNota,
  autorizarNotaAdmin,
  enviarAnexoNota,
  removerAnexoNota,
  contadorAvisos,
  desfazerEnviadaFinanceiro,
  editarNota,
  reabrirNota,
  descartarFornecedorNota,
  recuperarNota,
  removerComentario,
  salvarPlacasNota,
  salvarRateioNota,
  salvarTagsNota,
  editarResumoNota,
  gerarDanfeNota,
  enviarLote,
  enviarWhatsApp,
  excluirNota,
  gerarGuia,
  ignorarAviso,
  listarAvisos,
  listarFilaPagar,
  listarFornecedoresPagina,
  listarGestores,
  listarNotas,
  listarSla,
  marcarAvisosLidos,
  marcarEnviadaFinanceiro,
  obterConfiguracoes,
  obterNota,
  resolverAviso,
  salvarConfiguracoes,
  listarLembretes,
  contadorLembretes,
  criarLembrete,
  editarLembrete,
  concluirLembrete,
  reabrirLembrete,
  excluirLembrete,
  type Aviso,
  type CamposEditaveisNota,
  type Configuracoes,
  type DadosLembrete,
  type FiltrosNotas,
  type ItemFilaPagar,
  type ModoEnvioLote,
  type PeriodoSla,
} from '../lib/api'

// Parâmetros da lista paginada de fornecedores (chave de cache da tela)
export interface ParamsFornecedores {
  pagina: number
  por_pagina?: number
  busca?: string
}

// Chaves de cache centralizadas (evita string solta e erro de digitação)
export const chaves = {
  notas: (filtros: FiltrosNotas) => ['notas', filtros] as const,
  notasTodas: ['notas'] as const,
  nota: (id: string) => ['nota', id] as const,
  filaPagar: ['fila-pagar'] as const,
  gestores: ['gestores'] as const,
  sla: (dias: PeriodoSla) => ['sla', dias] as const,
  avisos: (arquivados: boolean, pagina: number) => ['avisos', arquivados, pagina] as const,
  avisosTodos: ['avisos'] as const,
  avisosContador: ['avisos', 'contador'] as const,
  fornecedores: (params: ParamsFornecedores) => ['fornecedores', params] as const,
  fornecedoresTodos: ['fornecedores'] as const,
  configuracoes: ['configuracoes'] as const,
  lembretes: ['lembretes'] as const,
  lembretesContador: ['lembretes', 'contador'] as const,
}

// ---- Leituras ----

export function useNotas(filtros: FiltrosNotas) {
  return useQuery({
    queryKey: chaves.notas(filtros),
    queryFn: () => listarNotas(filtros),
  })
}

export function useNota(id: string | undefined) {
  return useQuery({
    queryKey: chaves.nota(id ?? ''),
    queryFn: () => obterNota(id as string),
    enabled: Boolean(id),
  })
}

export function useFilaPagar() {
  return useQuery({ queryKey: chaves.filaPagar, queryFn: listarFilaPagar })
}

export function useGestores() {
  return useQuery({ queryKey: chaves.gestores, queryFn: listarGestores })
}

export function useSla(dias: PeriodoSla) {
  return useQuery({ queryKey: chaves.sla(dias), queryFn: () => listarSla(dias) })
}

// Contador do sininho — revalida a cada 60s e ao voltar o foco pra janela.
// staleTime 0 pra o refetchOnWindowFocus não ser bloqueado pelo staleTime
// global de 5 min (main.tsx).
export function useContadorAvisos() {
  return useQuery({
    queryKey: chaves.avisosContador,
    queryFn: contadorAvisos,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    staleTime: 0,
  })
}

export function useAvisos(arquivados: boolean, pagina: number, porPagina = 50) {
  return useQuery({
    queryKey: chaves.avisos(arquivados, pagina),
    queryFn: () => listarAvisos(arquivados, { pagina, por_pagina: porPagina }),
  })
}

// Fornecedores paginados por grupo (Fase 1) — a tela lê daqui; o cache guarda
// cada página/busca separadamente pra a revisita ser instantânea.
export function useFornecedoresPagina(params: ParamsFornecedores) {
  return useQuery({
    queryKey: chaves.fornecedores(params),
    queryFn: () => listarFornecedoresPagina(params),
  })
}

// Forma dos caches de lista de avisos (pros updates otimistas abaixo).
// CUIDADO: a chave do CONTADOR (['avisos','contador']) também casa o prefixo
// ['avisos'] — todo update otimista precisa checar a forma do dado antes.
type CacheAvisos = { avisos: Aviso[]; nao_lidos: number; paginacao: unknown }
function ehCacheListaAvisos(dados: unknown): dados is CacheAvisos {
  return Boolean(dados && typeof dados === 'object' && Array.isArray((dados as CacheAvisos).avisos))
}

// Ao abrir a central, zera o badge NA HORA (otimista) e confirma no servidor
export function useMarcarAvisosLidos() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => marcarAvisosLidos(),
    onMutate: () => {
      qc.setQueryData(chaves.avisosContador, 0)
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: chaves.avisosTodos })
    },
  })
}

// Resolver/ignorar: o aviso SOME da lista na hora (otimista); se o servidor
// recusar, volta como estava (rollback) e o toast de erro global avisa.
export function useArquivarAviso() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, acao }: { id: string; acao: 'resolver' | 'ignorar' }) =>
      acao === 'resolver' ? resolverAviso(id) : ignorarAviso(id),
    onMutate: async ({ id }) => {
      await qc.cancelQueries({ queryKey: chaves.avisosTodos })
      const anteriores = qc.getQueriesData({ queryKey: chaves.avisosTodos })
      qc.setQueriesData({ queryKey: chaves.avisosTodos }, (dados: unknown) => {
        if (!ehCacheListaAvisos(dados)) return dados
        return { ...dados, avisos: dados.avisos.filter((a) => a.id !== id) }
      })
      return { anteriores }
    },
    onError: (_erro, _vars, ctx) => {
      for (const [chave, dados] of ctx?.anteriores ?? []) qc.setQueryData(chave, dados)
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: chaves.avisosTodos })
    },
  })
}

// ---- Mutações (invalidam o que precisa; o erro vira toast no MutationCache) ----

// Toda mudança de status mexe na fila, nos contadores da lista e na própria nota
function useInvalidarAposStatus() {
  const qc = useQueryClient()
  return (notaId: string) => {
    qc.invalidateQueries({ queryKey: chaves.notasTodas })
    qc.invalidateQueries({ queryKey: chaves.filaPagar })
    qc.invalidateQueries({ queryKey: chaves.nota(notaId) })
  }
}

// Marcar como enviada ao financeiro: a linha SOME da fila na hora (otimista,
// com o total ajustado); rollback automático se o servidor recusar.
type CacheFilaPagar = { notas: ItemFilaPagar[]; total_centavos: number }

export function useMarcarFinanceiro() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => marcarEnviadaFinanceiro(id),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: chaves.filaPagar })
      const anterior = qc.getQueryData<CacheFilaPagar>(chaves.filaPagar)
      if (anterior) {
        const alvo = anterior.notas.find((n) => n.id === id)
        qc.setQueryData<CacheFilaPagar>(chaves.filaPagar, {
          notas: anterior.notas.filter((n) => n.id !== id),
          total_centavos:
            anterior.total_centavos - (alvo ? (alvo.boleto_valor ?? alvo.valor ?? 0) : 0),
        })
      }
      return { anterior }
    },
    onError: (_erro, _id, ctx) => {
      if (ctx?.anterior) qc.setQueryData(chaves.filaPagar, ctx.anterior)
    },
    onSuccess: (nota) => {
      qc.setQueryData(chaves.nota(nota.id), nota)
      invalidar(nota.id)
    },
  })
}

export function useDesfazerFinanceiro() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => desfazerEnviadaFinanceiro(id),
    onSuccess: (nota) => {
      qc.setQueryData(chaves.nota(nota.id), nota)
      invalidar(nota.id)
    },
  })
}

export function useEnviarWhatsApp() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => enviarWhatsApp(id),
    onSuccess: (resposta) => {
      qc.setQueryData(chaves.nota(resposta.nota.id), resposta.nota)
      invalidar(resposta.nota.id)
    },
  })
}

export function useAutorizarAdmin() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, observacao }: { id: string; observacao?: string }) =>
      autorizarNotaAdmin(id, observacao),
    onSuccess: (nota) => {
      qc.setQueryData(chaves.nota(nota.id), nota)
      invalidar(nota.id)
    },
  })
}

export function useReabrirNota() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => reabrirNota(id),
    onSuccess: (nota) => {
      qc.setQueryData(chaves.nota(nota.id), nota)
      invalidar(nota.id)
    },
  })
}

// Descarte por fornecedor (0037): arquiva as pendentes do CNPJ + marca o
// fornecedor. Some da fila principal — invalida listas/contadores.
export function useDescartarFornecedor() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => descartarFornecedorNota(id),
    onSuccess: (_arquivadas, id) => {
      invalidar(id)
      qc.invalidateQueries({ queryKey: ['fornecedores'] })
    },
  })
}

// Recupera uma nota descartada (volta pra fila) — atualiza a nota + listas.
export function useRecuperarNota() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => recuperarNota(id),
    onSuccess: (nota) => {
      qc.setQueryData(chaves.nota(nota.id), nota)
      invalidar(nota.id)
    },
  })
}

// Anotações (Fase 3B) — só a nota em si muda; não mexe em fila/contadores
export function useAdicionarComentario() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, texto }: { id: string; texto: string }) => adicionarComentario(id, texto),
    onSuccess: (nota) => qc.setQueryData(chaves.nota(nota.id), nota),
  })
}

export function useRemoverComentario() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, comentarioId }: { id: string; comentarioId: string }) =>
      removerComentario(id, comentarioId),
    onSuccess: (nota) => qc.setQueryData(chaves.nota(nota.id), nota),
  })
}

export function useSalvarTags() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, tags }: { id: string; tags: string[] }) => salvarTagsNota(id, tags),
    onSuccess: (nota) => qc.setQueryData(chaves.nota(nota.id), nota),
  })
}

// Item 4: editar o resumo que o gestor vê. Só o detalhe da nota muda.
export function useEditarResumo() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, resumo }: { id: string; resumo: string | null }) =>
      editarResumoNota(id, resumo),
    onSuccess: (nota) => qc.setQueryData(chaves.nota(nota.id), nota),
  })
}

// DANFE: (re)gera o documento auxiliar do XML. Só o detalhe da nota muda.
export function useGerarDanfe() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => gerarDanfeNota(id),
    onSuccess: (nota) => qc.setQueryData(chaves.nota(nota.id), nota),
  })
}

export function useEnviarAnexo() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      arquivo,
      tipo,
      lerIa,
    }: {
      id: string
      arquivo: File
      tipo: 'os' | 'outro'
      lerIa?: boolean
    }) => enviarAnexoNota(id, arquivo, tipo, lerIa),
    onSuccess: (nota) => qc.setQueryData(chaves.nota(nota.id), nota),
  })
}

export function useRemoverAnexo() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, anexoId }: { id: string; anexoId: string }) =>
      removerAnexoNota(id, anexoId),
    onSuccess: (nota) => qc.setQueryData(chaves.nota(nota.id), nota),
  })
}

export function useSalvarRateio() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      rateio,
    }: {
      id: string
      rateio: { rotulo: string; valor_centavos: number }[]
    }) => salvarRateioNota(id, rateio),
    onSuccess: (nota) => qc.setQueryData(chaves.nota(nota.id), nota),
  })
}

export function useSalvarPlacas() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, placas }: { id: string; placas: string[] }) => salvarPlacasNota(id, placas),
    onSuccess: (nota) => {
      qc.setQueryData(chaves.nota(nota.id), nota)
      invalidar(nota.id)
    },
  })
}

export function useAtualizarPlaca() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, placa }: { id: string; placa: string | null }) =>
      atualizarPlacaNota(id, placa),
    onSuccess: (nota) => {
      qc.setQueryData(chaves.nota(nota.id), nota)
      qc.invalidateQueries({ queryKey: chaves.notasTodas })
    },
  })
}

export function useEnviarLote() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      notaIds,
      overrideGestorId,
      pedirEstoque,
      modo,
    }: {
      notaIds: string[]
      overrideGestorId?: string
      pedirEstoque?: boolean
      modo?: ModoEnvioLote
    }) => enviarLote(notaIds, overrideGestorId, pedirEstoque, modo),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chaves.notasTodas })
      qc.invalidateQueries({ queryKey: chaves.filaPagar })
    },
  })
}

// ---- Configurações gerais (Etapa 4) ----

export function useConfiguracoes() {
  return useQuery({ queryKey: chaves.configuracoes, queryFn: obterConfiguracoes })
}

export function useSalvarConfiguracoes() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (campos: Partial<Configuracoes>) => salvarConfiguracoes(campos),
    onSuccess: (config) => {
      qc.setQueryData(chaves.configuracoes, config)
    },
  })
}

// Editar dados / trocar destinatário: atualiza a nota no cache e revalida as
// listas (emitente, valor, gestor aparecem lá).
export function useEditarNota() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, campos }: { id: string; campos: CamposEditaveisNota }) =>
      editarNota(id, campos),
    onSuccess: (nota) => {
      qc.setQueryData(chaves.nota(nota.id), nota)
      qc.invalidateQueries({ queryKey: chaves.notasTodas })
    },
  })
}

// Gerar guia de pagamento (Etapa 2): o detalhe de cada nota ganha o selo da
// guia, então invalida as notas envolvidas além das listas.
export function useGerarGuia() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (entrada: Parameters<typeof gerarGuia>[0]) => gerarGuia(entrada),
    onSuccess: (_guia, entrada) => {
      qc.invalidateQueries({ queryKey: chaves.notasTodas })
      qc.invalidateQueries({ queryKey: chaves.filaPagar })
      for (const id of entrada.nota_ids) {
        qc.invalidateQueries({ queryKey: chaves.nota(id) })
      }
    },
  })
}

// Excluir: tira a nota do cache e revalida listas e fila a pagar.
export function useExcluirNota() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => excluirNota(id),
    onSuccess: (_resultado, id) => {
      qc.removeQueries({ queryKey: chaves.nota(id) })
      qc.invalidateQueries({ queryKey: chaves.notasTodas })
      qc.invalidateQueries({ queryKey: chaves.filaPagar })
    },
  })
}

// ---- Lembretes (agenda pessoal, privada por usuário) ----

export function useLembretes() {
  return useQuery({ queryKey: chaves.lembretes, queryFn: listarLembretes })
}

// Badge no menu: polling leve, igual ao contador de avisos. Como a chave é
// prefixada por ['lembretes'], as mutações da lista já revalidam o badge.
export function useContadorLembretes() {
  return useQuery({
    queryKey: chaves.lembretesContador,
    queryFn: contadorLembretes,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    staleTime: 0,
  })
}

export function useCriarLembrete() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (dados: DadosLembrete) => criarLembrete(dados),
    onSuccess: () => qc.invalidateQueries({ queryKey: chaves.lembretes }),
  })
}

export function useEditarLembrete() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, dados }: { id: string; dados: DadosLembrete }) => editarLembrete(id, dados),
    onSuccess: () => qc.invalidateQueries({ queryKey: chaves.lembretes }),
  })
}

export function useConcluirLembrete() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, resolvido }: { id: string; resolvido: boolean }) =>
      resolvido ? reabrirLembrete(id) : concluirLembrete(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: chaves.lembretes }),
  })
}

export function useExcluirLembrete() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => excluirLembrete(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: chaves.lembretes }),
  })
}
