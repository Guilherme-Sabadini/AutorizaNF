// Semáforo de urgência da fila "A pagar" (seção 8 da especificação):
// vencido (< hoje) · crítico (≤3 dias) · alerta (4–7) · atenção (8–15) ·
// em dia (>15) · sem vencimento (boleto sem data).

export type Urgencia =
  | 'vencido'
  | 'critico'
  | 'alerta'
  | 'atencao'
  | 'em_dia'
  | 'sem_vencimento'

/** Dias corridos até o vencimento (negativo = vencido); null se não há data. */
export function diasAteVencimento(vencimento: string | null): number | null {
  if (!vencimento) return null
  const [ano, mes, dia] = vencimento.slice(0, 10).split('-').map(Number)
  if (!ano || !mes || !dia) return null
  const hoje = new Date()
  hoje.setHours(0, 0, 0, 0)
  const data = new Date(ano, mes - 1, dia)
  return Math.round((data.getTime() - hoje.getTime()) / 86_400_000)
}

export function urgencia(vencimento: string | null): Urgencia {
  const dias = diasAteVencimento(vencimento)
  if (dias === null) return 'sem_vencimento'
  if (dias < 0) return 'vencido'
  if (dias <= 3) return 'critico'
  if (dias <= 7) return 'alerta'
  if (dias <= 15) return 'atencao'
  return 'em_dia'
}

export const URGENCIA_LABEL: Record<Urgencia, string> = {
  vencido: 'Vencido',
  critico: 'Crítico',
  alerta: 'Alerta',
  atencao: 'Atenção',
  em_dia: 'Em dia',
  sem_vencimento: 'Sem vencimento',
}

/** Classes Tailwind do badge (mesma linguagem visual dos badges de status) */
export const URGENCIA_COR: Record<Urgencia, string> = {
  vencido: 'bg-red-900 text-red-50',
  critico: 'bg-red-100 text-red-700',
  alerta: 'bg-orange-100 text-orange-700',
  atencao: 'bg-yellow-100 text-yellow-800',
  em_dia: 'bg-green-100 text-green-700',
  sem_vencimento: 'bg-gray-100 text-gray-600',
}

/** Texto humano: "venceu há 3 dias", "vence hoje", "vence em 12 dias"… */
export function descricaoVencimento(vencimento: string | null): string {
  const dias = diasAteVencimento(vencimento)
  if (dias === null) return 'sem vencimento informado'
  if (dias < -1) return `venceu há ${-dias} dias`
  if (dias === -1) return 'venceu ontem'
  if (dias === 0) return 'vence hoje'
  if (dias === 1) return 'vence amanhã'
  return `vence em ${dias} dias`
}
