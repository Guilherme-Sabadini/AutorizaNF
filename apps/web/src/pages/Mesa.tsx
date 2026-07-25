// MESA DE TRABALHO (Trilha B do plano Mesa) — a nova tela inicial. Responde
// "o que precisa de mim AGORA?" em 4 blocos por urgência, com número e R$
// grandes e a ação do lado. Bloco zerado some — Mesa vazia é dia em paz.
// A lista completa continua em /notas (arquivo/busca/histórico).
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  Bell,
  BellRinging,
  CheckCircle,
  Coffee,
  HourglassMedium,
  Recycle,
  Tray,
  Wallet,
} from '@phosphor-icons/react'
import { cobrarAprovador, rotuloFilial, type MesaAprovador } from '../lib/api'
import { useMesa } from '../hooks/queries'
import { dataBr, dinheiro } from '../lib/formato'
import { useTitulo } from '../lib/titulo'

function CabecalhoBloco({
  icone,
  titulo,
  resumo,
  cor,
}: {
  icone: React.ReactNode
  titulo: string
  resumo: string
  cor: string
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className={`flex items-center gap-2 text-base font-semibold ${cor}`}>
        {icone}
        {titulo}
      </h2>
      <p className="text-sm font-medium text-[var(--texto-medio)]">{resumo}</p>
    </div>
  )
}

function IdadeChip({ dias }: { dias: number }) {
  const cor =
    dias >= 2
      ? 'bg-red-100 text-red-700'
      : dias === 1
        ? 'bg-amber-100 text-amber-800'
        : 'bg-[var(--fundo-sutil-2)] text-[var(--texto-2)]'
  const texto = dias >= 1 ? `${dias} dia${dias > 1 ? 's' : ''}` : 'hoje'
  return (
    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${cor}`}>
      {texto}
    </span>
  )
}

function LinhaAprovador({ a }: { a: MesaAprovador }) {
  const [cobrando, setCobrando] = useState(false)

  async function cobrar() {
    if (!a.gestor_id || cobrando) return
    setCobrando(true)
    try {
      const r = await cobrarAprovador(a.gestor_id)
      window.open(r.wa_url, '_blank', 'noopener')
      toast.success('Lembrete pronto — o WhatsApp abriu com a mensagem. É só enviar.')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível gerar a cobrança.')
    } finally {
      setCobrando(false)
    }
  }

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${
        a.estourou ? 'bg-red-50' : ''
      }`}
    >
      <div className="min-w-0">
        <p className={`truncate text-sm font-semibold ${a.estourou ? 'text-red-800' : 'text-[var(--texto)]'}`}>
          {a.gestor_nome ?? 'Sem aprovador definido'}
          {a.estourou && (
            <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white">
              passou do prazo
            </span>
          )}
        </p>
        <p className="mt-0.5 text-xs text-[var(--texto-2)]">
          {a.q} nota{a.q > 1 ? 's' : ''} · {dinheiro(a.soma)} · esperando{' '}
          {a.dias_esperando >= 1
            ? `há ${a.dias_esperando} dia${a.dias_esperando > 1 ? 's' : ''}`
            : 'desde hoje'}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Link
          to={`/notas?status=enviada_gestor&gestor=${a.gestor_id ?? ''}`}
          className="rounded-full px-3 py-1.5 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
        >
          Ver notas ›
        </Link>
        {a.gestor_id && (
          <button
            type="button"
            onClick={cobrar}
            disabled={cobrando}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-colors disabled:opacity-50 ${
              a.estourou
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
  )
}

export default function Mesa() {
  useTitulo('Mesa')
  const navigate = useNavigate()
  const { data: mesa, isLoading } = useMesa()

  if (isLoading && !mesa) {
    return (
      <div className="animate-fade-in space-y-4">
        {[0, 1, 2].map((i) => (
          <div key={i} className="card p-6">
            <div className="h-5 w-64 animate-pulse rounded bg-[var(--fundo-sutil-2)]" />
            <div className="mt-4 h-4 w-full animate-pulse rounded bg-[var(--fundo-sutil-2)]" />
          </div>
        ))}
      </div>
    )
  }
  if (!mesa) return null

  const tudoEmDia =
    mesa.triagem.total === 0 &&
    mesa.aprovadores.length === 0 &&
    mesa.pagar.vencidas === 0 &&
    mesa.revisar.lixeira === 0

  return (
    <div className="animate-fade-in space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">Mesa</h1>
        <p className="mt-1 text-sm text-[var(--texto-2)]">
          O que precisa de ação agora, do mais urgente pro menos. Bloco vazio some.
        </p>
      </div>

      {tudoEmDia && (
        <div className="card p-10 text-center">
          <Coffee size={40} className="mx-auto text-[var(--texto-2)]" aria-hidden />
          <p className="mt-3 text-base font-semibold text-[var(--texto)]">Tudo em dia.</p>
          <p className="mt-1 text-sm text-[var(--texto-2)]">
            Nada esperando você, nada parado nos aprovadores, nada vencido.
          </p>
        </div>
      )}

      {/* Bloco 1 — esperando VOCÊ */}
      {mesa.triagem.total > 0 && (
        <div className="card overflow-hidden border-l-4 border-l-red-500 p-0">
          <div className="p-5 pb-3">
            <CabecalhoBloco
              icone={<Tray size={20} weight="fill" aria-hidden />}
              titulo={`Esperando VOCÊ — ${mesa.triagem.total} nota${mesa.triagem.total > 1 ? 's' : ''}`}
              resumo={dinheiro(mesa.triagem.soma)}
              cor="text-red-700"
            />
            <p className="mt-1 text-xs text-[var(--texto-2)]">
              Chegaram e aguardam sua triagem — as mais antigas primeiro.
            </p>
          </div>
          <div className="divide-y divide-[var(--separador)] border-t border-[var(--separador)]">
            {mesa.triagem.notas.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => navigate(`/notas/${n.id}`)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--fundo-sutil)]"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[var(--texto)]">
                    {n.emitente_nome ?? '(sem emitente)'}
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--texto-2)]">
                    {dinheiro(n.valor)}
                    {n.empresa_cnpj ? ` · ${rotuloFilial(n.empresa_cnpj)}` : ''}
                  </p>
                </div>
                <IdadeChip dias={n.dias_esperando} />
              </button>
            ))}
          </div>
          <div className="border-t border-[var(--separador)] px-4 py-3">
            <Link
              to="/notas?status=recebida"
              className="text-sm font-semibold text-red-700 hover:underline"
            >
              Ver todas e enviar aos aprovadores ›
            </Link>
          </div>
        </div>
      )}

      {/* Bloco 2 — esperando OS OUTROS */}
      {mesa.aprovadores.length > 0 && (
        <div className="card overflow-hidden border-l-4 border-l-amber-500 p-0">
          <div className="p-5 pb-3">
            <CabecalhoBloco
              icone={<HourglassMedium size={20} weight="fill" aria-hidden />}
              titulo={`Esperando os aprovadores — ${mesa.aprovadores.reduce((s, a) => s + a.q, 0)} nota${mesa.aprovadores.reduce((s, a) => s + a.q, 0) > 1 ? 's' : ''}`}
              resumo={dinheiro(mesa.aprovadores.reduce((s, a) => s + a.soma, 0))}
              cor="text-amber-700"
            />
            <p className="mt-1 text-xs text-[var(--texto-2)]">
              Vermelho = passou do prazo de {mesa.prazo_aprovador_horas}h. "Cobrar" manda um
              lembrete com link novo.
            </p>
          </div>
          <div className="divide-y divide-[var(--separador)] border-t border-[var(--separador)]">
            {mesa.aprovadores.map((a) => (
              <LinhaAprovador key={a.gestor_id ?? 'sem'} a={a} />
            ))}
          </div>
        </div>
      )}

      {/* Bloco 3 — pra PAGAR */}
      {mesa.pagar.total > 0 && (
        <div className="card overflow-hidden border-l-4 border-l-emerald-500 p-0">
          <div className="p-5 pb-3">
            <CabecalhoBloco
              icone={<Wallet size={20} weight="fill" aria-hidden />}
              titulo={`Pra pagar — ${mesa.pagar.total} autorizada${mesa.pagar.total > 1 ? 's' : ''}`}
              resumo={dinheiro(mesa.pagar.soma)}
              cor="text-emerald-700"
            />
            <p className="mt-1 text-xs text-[var(--texto-2)]">
              {mesa.pagar.vencidas > 0 && (
                <span className="font-semibold text-red-700">
                  {mesa.pagar.vencidas} vencida{mesa.pagar.vencidas > 1 ? 's' : ''} ·{' '}
                </span>
              )}
              ordenadas pelo vencimento
              {mesa.pagar.sem_vencimento > 0 &&
                ` · ${mesa.pagar.sem_vencimento} sem vencimento informado`}
              .
            </p>
          </div>
          <div className="divide-y divide-[var(--separador)] border-t border-[var(--separador)]">
            {mesa.pagar.notas.map((n) => {
              const hoje = new Date().toISOString().slice(0, 10)
              const vencida = n.boleto_vencimento !== null && n.boleto_vencimento < hoje
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => navigate(`/notas/${n.id}`)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--fundo-sutil)]"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[var(--texto)]">
                      {n.emitente_nome ?? '(sem emitente)'}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--texto-2)]">
                      {dinheiro(n.boleto_valor ?? n.valor)}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      vencida
                        ? 'bg-red-100 text-red-700'
                        : n.boleto_vencimento
                          ? 'bg-[var(--fundo-sutil-2)] text-[var(--texto-2)]'
                          : 'bg-amber-50 text-amber-700'
                    }`}
                  >
                    {n.boleto_vencimento ? `vence ${dataBr(n.boleto_vencimento)}` : 'sem vencimento'}
                  </span>
                </button>
              )
            })}
          </div>
          <div className="border-t border-[var(--separador)] px-4 py-3">
            <Link
              to="/notas?status=autorizada"
              className="text-sm font-semibold text-emerald-700 hover:underline"
            >
              Ver todas as autorizadas ›
            </Link>
          </div>
        </div>
      )}

      {/* Bloco 4 — pra REVISAR */}
      {(mesa.revisar.lixeira > 0 || mesa.revisar.avisos > 0) && (
        <div className="card p-5">
          <CabecalhoBloco
            icone={<CheckCircle size={20} aria-hidden />}
            titulo="Pra revisar quando der"
            resumo=""
            cor="text-[var(--texto-medio)]"
          />
          <div className="mt-3 flex flex-wrap gap-3">
            {mesa.revisar.lixeira > 0 && (
              <Link
                to="/lixeira"
                className="inline-flex items-center gap-2 rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-2 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)]"
              >
                <Recycle size={16} />
                Lixeira da importação
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
                  {mesa.revisar.lixeira}
                </span>
              </Link>
            )}
            {mesa.revisar.avisos > 0 && (
              <Link
                to="/avisos"
                className="inline-flex items-center gap-2 rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-2 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)]"
              >
                <Bell size={16} />
                Avisos abertos
                <span className="rounded-full bg-[var(--fundo-sutil-2)] px-2 py-0.5 text-xs font-bold text-[var(--texto-medio)]">
                  {mesa.revisar.avisos}
                </span>
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
