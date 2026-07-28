// Chip da JANELA DE ARREPENDIMENTO (item 1) — "vai pro Rover em 28 min".
//
// É o rosto da ideia: a nota sai sozinha, mas você mantém veto total enquanto
// o relógio corre. Cada CANCELAR seu é a medição do erro do roteamento
// automático (shadow mode com valor entregue) — por isso o botão é fácil.
//
// Some sozinho quando o prazo vence (a lista revalida e a nota já foi).
import { Timer, X } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'

/** "em 28 min" / "em 1h12" / "a qualquer momento" (já venceu, cron a caminho) */
export function faltaPara(iso: string, agora = Date.now()): string {
  const ms = new Date(iso).getTime() - agora
  if (!Number.isFinite(ms)) return ''
  if (ms <= 0) return 'a qualquer momento'
  const min = Math.round(ms / 60000)
  if (min < 60) return `em ${min} min`
  const h = Math.floor(min / 60)
  const resto = min % 60
  return resto === 0 ? `em ${h}h` : `em ${h}h${String(resto).padStart(2, '0')}`
}

export default function ChipAgendamento({
  enviarEm,
  destino,
  ocupado,
  onCancelar,
}: {
  enviarEm: string
  destino: string | null
  ocupado: boolean
  onCancelar: () => void
}) {
  // Recalcula a cada 30s pra a contagem não ficar mentindo na tela aberta
  const [agora, setAgora] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])

  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800"
      title={`Esta nota vai sozinha pro aprovador ${faltaPara(enviarEm, agora)}. Clique no X pra segurar.`}
    >
      <Timer size={12} weight="fill" />
      {destino ? `vai pro ${destino}` : 'vai pro aprovador'} {faltaPara(enviarEm, agora)}
      <button
        type="button"
        disabled={ocupado}
        onClick={(e) => {
          e.stopPropagation()
          onCancelar()
        }}
        title="Cancelar o envio automático — a nota fica esperando você"
        className="ml-0.5 rounded-full px-1 text-amber-900 transition-colors hover:bg-amber-200 disabled:opacity-50"
      >
        <X size={10} weight="bold" />
      </button>
    </span>
  )
}
