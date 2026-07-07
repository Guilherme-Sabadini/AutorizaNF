// Hooks de dados com React Query — a fonte da fluidez estilo Multa Control.
// As telas leem daqui em vez de fazer fetch na mão: ao voltar numa tela, os
// dados vêm do cache NA HORA e revalidam em segundo plano (sem skeleton).
// As mutações invalidam as chaves certas pra tudo ficar coerente sozinho.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  atualizarPlacaNota,
  desfazerEnviadaFinanceiro,
  editarNota,
  enviarLote,
  enviarWhatsApp,
  excluirNota,
  listarFilaPagar,
  listarGestores,
  listarNotas,
  marcarEnviadaFinanceiro,
  obterNota,
  type CamposEditaveisNota,
  type FiltrosNotas,
} from '../lib/api'

// Chaves de cache centralizadas (evita string solta e erro de digitação)
export const chaves = {
  notas: (filtros: FiltrosNotas) => ['notas', filtros] as const,
  notasTodas: ['notas'] as const,
  nota: (id: string) => ['nota', id] as const,
  filaPagar: ['fila-pagar'] as const,
  gestores: ['gestores'] as const,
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
    mutationFn: (notaIds: string[]) => enviarLote(notaIds),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chaves.notasTodas })
      qc.invalidateQueries({ queryKey: chaves.filaPagar })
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
