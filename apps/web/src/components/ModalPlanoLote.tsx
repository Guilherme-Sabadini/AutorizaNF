// ModalPlanoLote — item 9.4 do plano de automação, no espírito do
// `terraform plan`: antes de aplicar uma ação em MASSA, o sistema mostra o
// plano linha a linha (o que vai mudar, o que está BLOQUEADO e quais avisos
// existem), e o "aplicar" executa EXATAMENTE aquilo.
//
// O requisito veio explícito do Guilherme: "ação em lote não pode esconder
// alerta". Então:
//  - cada nota aparece com seus avisos (fornecedor bloqueado, recusa parecida,
//    guia ativa, link que será invalidado…);
//  - as bloqueadas aparecem TAMBÉM, com o motivo — não somem da conta;
//  - o aplicar manda de volta o par (id, status DO PLANO). Se a nota mudou
//    entre a tela e o clique, o servidor não altera e devolve "mudou desde o
//    plano". O que você confirmou é o que acontece.
import { Warning, Prohibit, CheckCircle } from '@phosphor-icons/react'
import { dinheiro } from '../lib/formato'
import type { PlanoLote } from '../lib/api'

export default function ModalPlanoLote({
  plano,
  titulo,
  descricao,
  aplicando,
  onAplicar,
  onFechar,
  children,
}: {
  plano: PlanoLote
  titulo: string
  descricao: string
  aplicando: boolean
  onAplicar: () => void
  onFechar: () => void
  /** Controles extras da ação (ex.: o alcance pontual × padrão da troca) */
  children?: React.ReactNode
}) {
  const aplicaveis = plano.itens.filter((i) => i.ok)
  const bloqueadas = plano.itens.filter((i) => !i.ok)
  const total = aplicaveis.reduce((s, i) => s + (i.valor ?? 0), 0)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-2xl animate-sheet-in overflow-y-auto card p-6 shadow-2xl">
        <h2 className="text-lg font-semibold tracking-tight text-[var(--texto)]">{titulo}</h2>
        <p className="mt-1 text-sm text-[var(--texto-2)]">{descricao}</p>

        {/* Placar do plano — o que vai acontecer, em números */}
        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-2xl bg-green-50 p-3">
            <p className="text-xl font-semibold text-green-700">{plano.resumo.aplicaveis}</p>
            <p className="text-[11px] uppercase tracking-wide text-green-800">vão mudar</p>
          </div>
          <div className="rounded-2xl bg-amber-50 p-3">
            <p className="text-xl font-semibold text-amber-700">{plano.resumo.com_aviso}</p>
            <p className="text-[11px] uppercase tracking-wide text-amber-800">com aviso</p>
          </div>
          <div className="rounded-2xl bg-[var(--fundo-sutil-2)] p-3">
            <p className="text-xl font-semibold text-[var(--texto-medio)]">
              {plano.resumo.bloqueadas}
            </p>
            <p className="text-[11px] uppercase tracking-wide text-[var(--texto-2)]">bloqueadas</p>
          </div>
        </div>

        {plano.resumo.aplicaveis > 0 && (
          <p className="mt-3 text-sm text-[var(--texto-medio)]">
            Total das que vão mudar: <strong>{dinheiro(total)}</strong>
            {plano.destino_nome && (
              <>
                {' '}
                · destino: <strong>{plano.destino_nome}</strong>
              </>
            )}
          </p>
        )}

        {children}

        {/* Linhas aplicáveis, com seus avisos */}
        <div className="mt-4 space-y-2">
          {aplicaveis.map((i) => (
            <div
              key={i.id}
              className={`rounded-2xl border p-3 ${
                i.avisos.length > 0
                  ? 'border-amber-200 bg-amber-50/60'
                  : 'border-[var(--separador)] bg-[var(--fundo-sutil)]'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[var(--texto)]">
                    {i.emitente_nome ?? '(sem emitente)'}
                  </p>
                  <p className="text-xs text-[var(--texto-2)]">
                    NF {i.numero ?? 's/nº'} · {i.status}
                    {i.gestor_nome ? ` · hoje com ${i.gestor_nome}` : ' · sem aprovador'}
                  </p>
                </div>
                <span className="shrink-0 text-sm font-medium text-[var(--texto)]">
                  {dinheiro(i.valor)}
                </span>
              </div>
              {i.avisos.map((a, idx) => (
                <p
                  key={idx}
                  className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-amber-800"
                >
                  <Warning size={13} weight="fill" className="mt-px shrink-0" />
                  {a}
                </p>
              ))}
            </div>
          ))}
        </div>

        {/* Bloqueadas: aparecem SEMPRE, com o motivo (nada some em silêncio) */}
        {bloqueadas.length > 0 && (
          <div className="mt-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-[var(--texto-2)]">
              Fora do lote ({bloqueadas.length})
            </p>
            <div className="mt-2 space-y-1.5">
              {bloqueadas.map((i) => (
                <p
                  key={i.id}
                  className="flex items-start gap-1.5 text-xs text-[var(--texto-2)]"
                >
                  <Prohibit size={13} className="mt-px shrink-0" />
                  <span>
                    <strong className="text-[var(--texto-medio)]">
                      {i.emitente_nome ?? i.id.slice(0, 8)}
                    </strong>{' '}
                    NF {i.numero ?? 's/nº'} — {i.bloqueio}
                  </span>
                </p>
              ))}
            </div>
          </div>
        )}

        <div className="mt-6 flex gap-2">
          <button type="button" onClick={onFechar} className="btn-secundario flex-1">
            Cancelar
          </button>
          <button
            type="button"
            onClick={onAplicar}
            disabled={aplicando || plano.resumo.aplicaveis === 0}
            className="btn-primary flex-1 disabled:opacity-50"
          >
            {aplicando ? (
              'Aplicando…'
            ) : (
              <>
                <CheckCircle size={16} weight="fill" className="mr-1 inline align-[-0.15em]" />
                Aplicar em {plano.resumo.aplicaveis} nota
                {plano.resumo.aplicaveis === 1 ? '' : 's'}
              </>
            )}
          </button>
        </div>
        <p className="mt-2 text-center text-[11px] text-[var(--texto-3)]">
          Só as {plano.resumo.aplicaveis} listadas acima são alteradas. Se alguma mudar de
          situação antes do clique, ela é pulada e avisada.
        </p>
      </div>
    </div>
  )
}
