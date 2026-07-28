// Confirmação do envio em lote (Etapa 6.3) — antes de mandar pro WhatsApp,
// mostra TUDO que importa de cada nota: fornecedor, nº, valor, placa, flag de
// estoque e o aprovador de destino (com o aviso de override quando o admin
// escolheu mandar tudo pra outra pessoa). O admin também escolhe COMO avisar:
// o link de autorização (padrão) ou só um aviso com o link da página
// permanente do aprovador (gestores de manutenção sempre recebem o link de
// autorização — a página deles será diferente, a definir).
import {
  ArrowBendUpRight,
  ArrowRight,
  BellRinging,
  Package,
  PaperPlaneTilt,
  RadioButton,
  Truck,
  Warning,
} from '@phosphor-icons/react'
import { useState } from 'react'
import type { Gestor, ModoEnvioLote, NotaResumo } from '../lib/api'
import { dinheiro } from '../lib/formato'

export default function ModalConfirmarEnvio({
  notas,
  foraDaPagina = 0,
  destinoOverride,
  pedirEstoque,
  enviando,
  onConfirmar,
  onFechar,
}: {
  notas: NotaResumo[]
  /** Trilha A (achado B5): notas selecionadas em OUTRAS páginas — serão
   *  enviadas também, mas não dá pra listar aqui (os dados não estão na tela).
   *  O banner deixa isso explícito antes da confirmação. */
  foraDaPagina?: number
  /** Aprovador escolhido no override — null = destinatário de cada nota */
  destinoOverride: Gestor | null
  pedirEstoque: boolean
  enviando: boolean
  onConfirmar: (modo: ModoEnvioLote) => void
  onFechar: () => void
}) {
  const total = notas.reduce((s, n) => s + (n.valor ?? 0), 0)
  const totalNotas = notas.length + foraDaPagina
  const [modo, setModo] = useState<ModoEnvioLote>('link')

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-lg animate-sheet-in overflow-y-auto card p-6 shadow-2xl">
        <h2 className="text-lg font-semibold tracking-tight text-[var(--texto)]">
          Confirmar envio ao gestor
        </h2>
        <p className="mt-1 text-sm text-[var(--texto-2)]">
          {totalNotas} nota{totalNotas > 1 ? 's' : ''}
          {foraDaPagina > 0
            ? ` · ${dinheiro(total)} nas ${notas.length} desta página`
            : ` · total ${dinheiro(total)}`}
        </p>

        {foraDaPagina > 0 && (
          <div className="mt-3 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <Warning size={14} weight="fill" className="mr-1 inline align-[-0.15em]" />
            Sua seleção inclui <strong>{foraDaPagina} nota{foraDaPagina > 1 ? 's' : ''} de
            outras páginas</strong> — ela{foraDaPagina > 1 ? 's' : ''} também ser
            {foraDaPagina > 1 ? 'ão' : 'á'} enviada{foraDaPagina > 1 ? 's' : ''}, mas não
            aparece{foraDaPagina > 1 ? 'm' : ''} na lista abaixo. Se não era a intenção,
            volte e clique em "Limpar".
          </div>
        )}

        {destinoOverride && (
          <div className="mt-3 rounded-2xl border border-blue-100 bg-blue-50 p-3 text-sm text-blue-900">
            <ArrowBendUpRight className="inline align-[-0.15em]" /> Todas irão para <strong>{destinoOverride.nome}</strong> (só neste envio — o
            aprovador padrão dos fornecedores não muda).
          </div>
        )}
        {pedirEstoque && (
          <div className="mt-2 rounded-2xl border border-blue-100 bg-blue-50 p-3 text-sm text-blue-900">
            <Package className="inline align-[-0.15em]" /> O gestor vai digitar os <strong>códigos de estoque</strong> na aprovação.
          </div>
        )}

        {/* Como avisar o aprovador */}
        <div className="mt-3 space-y-2">
          <button
            type="button"
            onClick={() => setModo('link')}
            className={`w-full rounded-2xl border p-3 text-left text-sm transition-colors ${
              modo === 'link'
                ? 'border-blue-300 bg-blue-50 text-blue-900'
                : 'border-[var(--separador)] bg-[var(--fundo-elevado)] text-[var(--texto-medio)]'
            }`}
          >
            <span className="inline-flex items-center gap-1.5 font-semibold">
                <RadioButton size={15} weight={modo === 'link' ? 'fill' : 'regular'} />
                <PaperPlaneTilt size={14} /> Link de autorização
              </span>
            <span className="mt-0.5 block text-xs opacity-80">
              Como hoje: o aprovador abre o link e responde as notas (válido por 7 dias).
            </span>
          </button>
          <button
            type="button"
            onClick={() => setModo('aviso')}
            className={`w-full rounded-2xl border p-3 text-left text-sm transition-colors ${
              modo === 'aviso'
                ? 'border-blue-300 bg-blue-50 text-blue-900'
                : 'border-[var(--separador)] bg-[var(--fundo-elevado)] text-[var(--texto-medio)]'
            }`}
          >
            <span className="inline-flex items-center gap-1.5 font-semibold">
                <RadioButton size={15} weight={modo === 'aviso' ? 'fill' : 'regular'} />
                <BellRinging size={14} /> Só avisar (página do aprovador)
              </span>
            <span className="mt-0.5 block text-xs opacity-80">
              Manda o link fixo da página dele avisando que há notas novas — lá ele vê todas
              as pendentes. Gestores de manutenção continuam recebendo o link de autorização.
            </span>
          </button>
        </div>

        <div className="mt-4 max-h-72 divide-y divide-[var(--separador)] overflow-y-auto rounded-2xl border border-[var(--separador)]">
          {notas.map((n) => {
            const comOverride = destinoOverride && destinoOverride.id !== n.gestor_id
            return (
              <div key={n.id} className="px-4 py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="min-w-0 truncate text-sm font-medium text-[var(--texto)]">
                    {n.emitente_nome ?? '(sem emitente)'}
                  </p>
                  <p className="shrink-0 text-sm font-semibold text-[var(--texto)]">
                    {dinheiro(n.valor)}
                  </p>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--texto-2)]">
                  <span>NF {n.numero ?? 'sem número'}</span>
                  {n.placa && (
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Truck size={12} /> {n.placa}
                    </span>
                  )}
                  {(n.estoque || pedirEstoque) && <span><Package className="inline align-[-0.15em]" /> estoque</span>}
                  <span>
                    <ArrowRight size={12} className="inline align-[-0.15em]" />{' '}
                    {destinoOverride ? (
                      <>
                        <strong className="text-[var(--texto-medio)]">{destinoOverride.nome}</strong>
                        {comOverride && n.gestor_nome && (
                          <span className="text-amber-700">
                            {' '}
                            (override — padrão era {n.gestor_nome})
                          </span>
                        )}
                      </>
                    ) : (
                      <strong className="text-[var(--texto-medio)]">{n.gestor_nome ?? 'sem gestor'}</strong>
                    )}
                  </span>
                </div>
              </div>
            )
          })}
        </div>

        <div className="mt-5 flex gap-2">
          <button
            type="button"
            onClick={onFechar}
            disabled={enviando}
            className="flex-1 rounded-full px-4 py-2.5 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
          >
            Voltar
          </button>
          <button
            type="button"
            onClick={() => onConfirmar(modo)}
            disabled={enviando}
            className="btn-primary flex-1"
          >
            {enviando ? (
              'Enviando…'
            ) : modo === 'aviso' ? (
              <>
                <BellRinging size={15} className="mr-1 inline align-[-0.15em]" /> Confirmar aviso
              </>
            ) : (
              <>
                <PaperPlaneTilt size={15} className="mr-1 inline align-[-0.15em]" /> Confirmar envio
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
