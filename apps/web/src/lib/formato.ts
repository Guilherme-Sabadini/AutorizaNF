import type { StatusNota, TipoNota } from './api'

const formatadorDinheiro = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
})

/** 123456 -> "R$ 1.234,56" · null -> "—" */
export function dinheiro(centavos: number | null | undefined): string {
  if (centavos === null || centavos === undefined) return '—'
  return formatadorDinheiro.format(centavos / 100)
}

/** "2026-06-15" ou ISO completo -> "15/06/2026" */
export function dataBr(iso: string | null | undefined): string {
  if (!iso) return '—'
  const [ano, mes, dia] = iso.slice(0, 10).split('-')
  if (!ano || !mes || !dia) return iso
  return `${dia}/${mes}/${ano}`
}

/** ISO com hora -> "15/06/2026 14:32" */
export function dataHoraBr(iso: string | null | undefined): string {
  if (!iso) return '—'
  const data = new Date(iso)
  if (Number.isNaN(data.getTime())) return dataBr(iso)
  return data.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** "11222333000181" -> "11.222.333/0001-81" */
export function cnpj(valor: string | null | undefined): string {
  if (!valor) return '—'
  const digitos = valor.replace(/\D/g, '')
  if (digitos.length !== 14) return valor
  return digitos.replace(
    /^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,
    '$1.$2.$3/$4-$5',
  )
}

/**
 * "1.234,56" ou "1234,56" ou "1234" -> centavos (int).
 * Retorna null quando o texto não é um valor válido.
 */
export function parseDinheiroBr(texto: string): number | null {
  const limpo = texto.trim().replace(/^R\$\s*/i, '')
  if (!limpo) return null
  if (!/^[\d.,]+$/.test(limpo)) return null
  // remove separador de milhar e troca vírgula decimal por ponto
  const normalizado = limpo.replace(/\./g, '').replace(',', '.')
  const numero = Number(normalizado)
  if (!Number.isFinite(numero) || numero < 0) return null
  return Math.round(numero * 100)
}

export const STATUS_LABEL: Record<StatusNota, string> = {
  recebida: 'Recebida',
  enviada_gestor: 'Aguardando gestor',
  autorizada: 'Autorizada',
  recusada: 'Recusada',
  // Diagnóstico 28/07 (item 6): o valor interno continua 'enviada_financeiro'
  // (mudar o CHECK exigiria recriar a tabela notas), mas o CONCEITO virou
  // "paga" — o pagamento acontece fora do sistema (guia + banco), e gerar a
  // guia marca as notas. O rótulo acompanha o conceito.
  enviada_financeiro: 'Paga',
}

/** Classes Tailwind do badge de status */
export const STATUS_COR: Record<StatusNota, string> = {
  recebida: 'bg-gray-100 text-gray-700',
  enviada_gestor: 'bg-blue-100 text-blue-700',
  autorizada: 'bg-green-100 text-green-700',
  recusada: 'bg-red-100 text-red-700',
  enviada_financeiro: 'bg-purple-100 text-purple-700',
}

/**
 * Rótulo + cor do badge de status considerando COMO a nota foi autorizada
 * (Etapa 2 do batch 22/07): autorizada direto pelo admin = CIANO (pra
 * distinguir "fui eu"); autorizada com ressalva = AMARELO. Os demais status
 * seguem STATUS_LABEL/STATUS_COR.
 */
export function statusVisual(
  status: StatusNota,
  decisaoOrigem?: string | null,
  comRessalva?: boolean,
): { label: string; cor: string } {
  if (status === 'autorizada') {
    if (comRessalva) return { label: 'Com ressalva', cor: 'bg-amber-100 text-amber-800' }
    if (decisaoOrigem === 'admin')
      return { label: 'Autorizada direto', cor: 'bg-cyan-100 text-cyan-700' }
  }
  return { label: STATUS_LABEL[status], cor: STATUS_COR[status] }
}

/** Nome do canal por onde a decisão veio (0042) — em português de gente. */
const CANAL_LABEL: Record<string, string> = {
  gestor: 'link do WhatsApp',
  pagina_aprovador: 'página do aprovador',
  admin: 'direto no sistema',
  estoque: 'fila do Estoque',
  auto: 'regra automática',
}

/**
 * Item 9.1 — QUEM decidiu, sem ambiguidade: "Aprovada por Sassa (link do
 * WhatsApp)", "Recusada pelo Estoque — Thales", "Autorizada automaticamente
 * pela regra X". Devolve null quando a nota não tem decisão registrada (ou é
 * anterior à migration 0061, que só sabe o canal).
 */
export function decisorTexto(
  status: StatusNota,
  decisaoOrigem?: string | null,
  decididoPor?: string | null,
): string | null {
  if (status !== 'autorizada' && status !== 'recusada' && status !== 'enviada_financeiro') return null
  if (!decisaoOrigem && !decididoPor) return null
  const verbo = status === 'recusada' ? 'Recusada' : 'Autorizada'
  const canal = decisaoOrigem ? CANAL_LABEL[decisaoOrigem] ?? decisaoOrigem : null

  if (decisaoOrigem === 'auto') {
    return decididoPor
      ? `${verbo} automaticamente pela regra “${decididoPor}”`
      : `${verbo} automaticamente por uma regra`
  }
  if (decisaoOrigem === 'estoque') {
    return decididoPor ? `${verbo} pelo Estoque — ${decididoPor}` : `${verbo} pelo Estoque`
  }
  if (!decididoPor) return canal ? `${verbo} — ${canal}` : null
  return canal ? `${verbo} por ${decididoPor} (${canal})` : `${verbo} por ${decididoPor}`
}

export const TIPO_LABEL: Record<TipoNota, string> = {
  nfe: 'NF-e',
  cte: 'CT-e',
  nfse: 'NFS-e',
}
