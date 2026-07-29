// "ESTOU ESPERANDO" (item 2 do plano de automação) — o AGING DE APROVAÇÃO,
// como bloco da Mesa (a regra da casa é não criar terceira superfície).
//
// O sistema já tinha o aging de PAGAMENTO (semáforo de vencimento). O de
// APROVAÇÃO faltava — e é o buraco que o setor documenta: "nota presa em
// aprovação é invisível até ser lançada". Aqui ela aparece: o que saiu da sua
// mão, pra quem, há quantos dias, em FAIXAS, com o que fazer do lado.
//
// A régua vem do setor (Medius/GEP): 70–80% deveria estar em "0–2 dias";
// acima de 20% com 8+ dias é bandeira vermelha.
import {
  BellRinging,
  CaretDown,
  CaretUp,
  CheckCircle,
  Flag,
  HourglassMedium,
} from '@phosphor-icons/react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { cobrarAprovador, type Esperando, type FaixaEspera, type GrupoEsperando } from '../lib/api'
import { dinheiro } from '../lib/formato'

const FAIXAS: { chave: FaixaEspera; rotulo: string; cor: string; barra: string }[] = [
  { chave: 'em_dia', rotulo: '0–2 dias', cor: 'text-emerald-700', barra: 'bg-emerald-500' },
  { chave: 'atencao', rotulo: '3–7 dias', cor: 'text-amber-700', barra: 'bg-amber-400' },
  { chave: 'atrasado', rotulo: '8–15 dias', cor: 'text-orange-700', barra: 'bg-orange-500' },
  { chave: 'critico', rotulo: '15+ dias', cor: 'text-red-700', barra: 'bg-red-600' },
]

function chipFaixa(faixa: FaixaEspera): string {
  if (faixa === 'em_dia') return 'bg-emerald-50 text-emerald-700'
  if (faixa === 'atencao') return 'bg-amber-50 text-amber-800'
  if (faixa === 'atrasado') return 'bg-orange-100 text-orange-800'
  return 'bg-red-100 text-red-700'
}

function LinhaGrupo({
  g,
  onAssumir,
}: {
  g: GrupoEsperando
  onAssumir: (notaIds: string[], nome: string) => void
}) {
  const [aberto, setAberto] = useState(false)
  const [cobrando, setCobrando] = useState(false)
  const atrasadas = g.faixas.atrasado + g.faixas.critico

  async function cobrar() {
    if (!g.gestor_id || cobrando) return
    setCobrando(true)
    try {
      const r = await cobrarAprovador(g.gestor_id)
      window.open(r.wa_url, '_blank', 'noopener')
      toast.success('Lembrete pronto — o WhatsApp abriu com a mensagem. É só enviar.')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível gerar a cobrança.')
    } finally {
      setCobrando(false)
    }
  }

  return (
    <div className={atrasadas > 0 ? 'bg-red-50/40' : ''}>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <button type="button" onClick={() => setAberto((v) => !v)} className="min-w-0 flex-1 text-left">
          <p className="truncate text-sm font-semibold text-[var(--texto)]">
            {g.gestor_nome ?? 'Sem aprovador definido'}
            <span className="ml-2 text-xs font-normal text-[var(--texto-2)]">
              {g.total} nota{g.total > 1 ? 's' : ''} · {dinheiro(g.soma)}
            </span>
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {FAIXAS.map((f) =>
              g.faixas[f.chave] > 0 ? (
                <span
                  key={f.chave}
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${chipFaixa(f.chave)}`}
                >
                  {g.faixas[f.chave]} · {f.rotulo}
                </span>
              ) : null,
            )}
            <span className="text-[11px] text-[var(--texto-3)]">
              {aberto ? (
                <>
                  ocultar <CaretUp size={10} className="inline align-[-0.1em]" />
                </>
              ) : (
                <>
                  ver as notas <CaretDown size={10} className="inline align-[-0.1em]" />
                </>
              )}
            </span>
          </div>
        </button>
        <div className="flex items-center gap-2">
          {g.gestor_id && (
            <button
              type="button"
              onClick={() => onAssumir(g.notas.map((n) => n.id), g.gestor_nome ?? 'este aprovador')}
              title="Autorizar você mesmo as notas deste aprovador (mostra o plano antes)"
              className="inline-flex min-h-[36px] items-center rounded-full border border-green-200 bg-[var(--fundo-elevado)] px-3 text-xs font-semibold text-green-700 transition-colors hover:bg-green-50"
            >
              <CheckCircle size={13} weight="fill" className="mr-1 inline align-[-0.15em]" />
              Assumir
            </button>
          )}
          {g.gestor_id && g.tem_whatsapp && (
            <button
              type="button"
              onClick={cobrar}
              disabled={cobrando}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-colors disabled:opacity-50 ${
                atrasadas > 0
                  ? 'bg-red-600 text-white hover:bg-red-700'
                  : 'border border-[var(--separador)] bg-[var(--fundo-elevado)] text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil)]'
              }`}
            >
              <BellRinging size={15} />
              {cobrando ? 'Gerando…' : 'Cobrar'}
            </button>
          )}
        </div>
      </div>

      {aberto && (
        <div className="border-t border-[var(--separador)] bg-[var(--fundo-sutil)] px-4 py-2">
          {g.notas.map((n) => (
            <Link
              key={n.id}
              to={`/notas/${n.id}`}
              className="flex items-center justify-between gap-3 rounded-xl px-2 py-1.5 text-sm transition-colors hover:bg-[var(--fundo-elevado)]"
            >
              <span className="min-w-0 truncate text-[var(--texto-medio)]">
                {n.emitente_nome ?? '(sem emitente)'}{' '}
                <span className="text-[var(--texto-2)]">NF {n.numero ?? 's/nº'}</span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="text-xs text-[var(--texto-2)]">{dinheiro(n.valor)}</span>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${chipFaixa(n.faixa)}`}>
                  {n.dias === 0 ? 'hoje' : `${n.dias}d`}
                </span>
              </span>
            </Link>
          ))}
          {g.total > g.notas.length && (
            <Link
              to={`/notas?status=enviada_gestor&gestor=${g.gestor_id ?? ''}`}
              className="mt-1 block px-2 py-1 text-xs font-medium text-blue-600 hover:underline"
            >
              Ver as {g.total} na tela Notas ›
            </Link>
          )}
        </div>
      )}
    </div>
  )
}

export default function BlocoEsperando({
  dados,
  onAssumir,
}: {
  dados: Esperando
  onAssumir: (notaIds: string[], nome: string) => void
}) {
  if (dados.total === 0) return null

  return (
    <div className="card overflow-hidden border-l-4 border-l-amber-500 p-0">
      <div className="p-5 pb-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold tracking-tight text-amber-700">
            <HourglassMedium size={19} weight="fill" className="mr-1.5 inline align-[-0.15em]" />
            Estou esperando — {dados.total} nota{dados.total > 1 ? 's' : ''}
          </h2>
          <span className="text-sm font-medium text-[var(--texto-medio)]">{dinheiro(dados.soma)}</span>
        </div>

        {/* Barra do aging: cada faixa proporcional ao que há nela */}
        <div className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-[var(--fundo-sutil-2)]">
          {FAIXAS.map((f) => {
            const q = dados.faixas[f.chave]
            if (q === 0) return null
            return (
              <div
                key={f.chave}
                className={f.barra}
                style={{ width: `${(q / dados.total) * 100}%` }}
                title={`${q} nota(s) em ${f.rotulo}`}
              />
            )
          })}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {FAIXAS.map((f) => (
            <span key={f.chave} className={dados.faixas[f.chave] > 0 ? f.cor : 'text-[var(--texto-3)]'}>
              <strong>{dados.faixas[f.chave]}</strong> em {f.rotulo}
            </span>
          ))}
        </div>

        {/* A régua, escrita ao lado do número (só 25% dos profissionais de AP
            conhecem a própria meta — aqui ela não fica implícita) */}
        <p
          className={`mt-2 text-xs ${
            dados.bandeira_vermelha ? 'font-semibold text-red-700' : 'text-[var(--texto-2)]'
          }`}
        >
          {dados.pct_em_dia}% respondendo em até 2 dias{' '}
          <span className="text-[var(--texto-2)]">(a régua do setor é 70–80%)</span> ·{' '}
          {dados.pct_atrasado}% parado há 8+ dias{' '}
          {dados.bandeira_vermelha ? (
            <>
              <Flag size={12} weight="fill" className="inline align-[-0.1em]" /> acima dos 20% que
              o setor considera aceitável
            </>
          ) : (
            '(limite: 20%)'
          )}
        </p>
      </div>

      <div className="divide-y divide-[var(--separador)] border-t border-[var(--separador)]">
        {dados.grupos.map((g) => (
          <LinhaGrupo key={g.gestor_id ?? 'sem'} g={g} onAssumir={onAssumir} />
        ))}
      </div>
    </div>
  )
}
