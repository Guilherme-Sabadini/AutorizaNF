// Hooks de dados com React Query — a fonte da fluidez estilo Multa Control.
// As telas leem daqui em vez de fazer fetch na mão: ao voltar numa tela, os
// dados vêm do cache NA HORA e revalidam em segundo plano (sem skeleton).
// As mutações invalidam as chaves certas pra tudo ficar coerente sozinho.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  atualizarPlacaNota,
  contadorAvisos,
  desfazerEnviadaFinanceiro,
  editarNota,
  enviarLote,
  enviarWhatsApp,
  excluirNota,
  gerarGuia,
  ignorarAviso,
  listarAvisos,
  listarFilaPagar,
  listarGestores,
  listarNotas,
  listarSla,
  marcarAvisosLidos,
  marcarEnviadaFinanceiro,
  obterConfiguracoes,
  obterNota,
  resolverAviso,
  salvarConfiguracoes,
  type CamposEditaveisNota,
  type Configuracoes,
  type FiltrosNotas,
  type PeriodoSla,
} from '../lib/api'

// Chaves de cache centralizadas (evita string solta e erro de digitação)
export const chaves = {
  notas: (filtros: FiltrosNotas) => ['notas', filtros] as const,
  notasTodas: ['notas'] as const,
  nota: (id: string) => ['nota', id] as const,
  filaPagar: ['fila-pagar'] as const,
  gestores: ['gestores'] as const,
  sla: (dias: PeriodoSla) => ['sla', dias] as const,
  avisos: (arquivados: boolean) => ['avisos', arquivados] as const,
  avisosContador: ['avisos', 'contador'] as const,
  configuracoes: ['configuracoes'] as const,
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

export function useAvisos(arquivados: boolean) {
  return useQuery({
    queryKey: chaves.avisos(arquivados),
    queryFn: () => listarAvisos(arquivados),
  })
}

// Ao abrir a central, zera o badge (marca os abertos como lidos)
export function useMarcarAvisosLidos() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => marcarAvisosLidos(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['avisos'] })
    },
  })
}

// Resolver/ignorar arquiva o aviso — revalida lista e contador
export function useArquivarAviso() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, acao }: { id: string; acao: 'resolver' | 'ignorar' }) =>
      acao === 'resolver' ? resolverAviso(id) : ignorarAviso(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['avisos'] })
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

export function useMarcarFinanceiro() {
  const invalidar = useInvalidarAposStatus()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => marcarEnviadaFinanceiro(id),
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
    }: {
      notaIds: string[]
      overrideGestorId?: string
      pedirEstoque?: boolean
    }) => enviarLote(notaIds, overrideGestorId, pedirEstoque),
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
