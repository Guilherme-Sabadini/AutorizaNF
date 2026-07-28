// Detalhamento de um lote enviado por link (Estágio 8): o que o gestor
// autorizou / recusou / autorizou com ressalva, com os motivos. Aberto ao
// clicar na notificação do sino.
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle,
  Hourglass,
  XCircle,
} from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { obterLote, type DecisaoLote, type LoteDetalhe } from '../lib/api'
import { dataHoraBr, dinheiro } from '../lib/formato'
import { useTitulo } from '../lib/titulo'

const DECISAO_INFO: Record<DecisaoLote, { label: string; cor: string; emoji: string }> = {
  autorizada: { label: 'Autorizada', cor: 'bg-green-100 text-green-700', emoji: '' },
  autorizada_com_ressalva: {
    label: 'Autorizada com ressalva',
    cor: 'bg-amber-100 text-amber-800',
    emoji: '',
  },
  recusada: { label: 'Recusada', cor: 'bg-red-100 text-red-700', emoji: '' },
  pendente: { label: 'Ainda pendente', cor: 'bg-[var(--fundo-sutil-2)] text-[var(--texto-medio)]', emoji: '' },
}

export default function LoteDetalhe() {
  const { id } = useParams<{ id: string }>()
  const [lote, setLote] = useState<LoteDetalhe | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(true)

  useTitulo('Lote conferido · AutorizaNF')

  useEffect(() => {
    if (!id) return
    let ativo = true
    setCarregando(true)
    obterLote(id)
      .then((l) => ativo && setLote(l))
      .catch((e: Error) => ativo && setErro(e.message))
      .finally(() => ativo && setCarregando(false))
    return () => {
      ativo = false
    }
  }, [id])

  if (carregando) {
    return (
      <div className="flex justify-center py-16">
        <div className="h-9 w-9 animate-spin rounded-full border-[3px] border-blue-200 border-t-blue-600" />
      </div>
    )
  }

  if (erro || !lote) {
    return (
      <div className="animate-fade-in space-y-4">
        <Link to="/avisos" className="text-sm font-medium text-blue-600 hover:underline">
          <ArrowLeft size={13} className="inline align-[-0.15em]" /> Voltar aos avisos
        </Link>
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {erro ?? 'Lote não encontrado.'}
        </div>
      </div>
    )
  }

  const autorizadas = lote.notas.filter(
    (n) => n.decisao === 'autorizada' || n.decisao === 'autorizada_com_ressalva',
  ).length
  const recusadas = lote.notas.filter((n) => n.decisao === 'recusada').length
  const pendentes = lote.notas.filter((n) => n.decisao === 'pendente').length

  return (
    <div className="animate-fade-in space-y-6">
      <div>
        <Link to="/avisos" className="text-sm font-medium text-blue-600 hover:underline">
          <ArrowLeft size={13} className="inline align-[-0.15em]" /> Voltar aos avisos
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-[var(--texto)]">
          Lote conferido por {lote.gestor_nome ?? 'gestor'}
        </h1>
        <p className="mt-1 text-sm text-[var(--texto-2)]">
          {lote.total_notas} nota(s) · enviado em {dataHoraBr(lote.criado_em)}
          {lote.concluido_em && ` · concluído em ${dataHoraBr(lote.concluido_em)}`}
        </p>
        <div className="mt-3 flex flex-wrap gap-2 text-xs font-medium">
          <span className="rounded-full bg-green-100 px-3 py-1 text-green-700">
            <CheckCircle className="inline align-[-0.15em]" /> {autorizadas} autorizada(s)
          </span>
          <span className="rounded-full bg-red-100 px-3 py-1 text-red-700">
            <XCircle className="inline align-[-0.15em]" /> {recusadas} recusada(s)
          </span>
          {pendentes > 0 && (
            <span className="rounded-full bg-[var(--fundo-sutil-2)] px-3 py-1 text-[var(--texto-medio)]">
              <Hourglass className="inline align-[-0.15em]" /> {pendentes} pendente(s)
            </span>
          )}
        </div>
      </div>

      <div className="space-y-3">
        {lote.notas.map((n) => {
          const info = DECISAO_INFO[n.decisao]
          return (
            <div key={n.id} className="card p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-medium text-[var(--texto)]">
                    {n.emitente_nome ?? 'Emitente não informado'}
                  </p>
                  <p className="mt-0.5 text-sm text-[var(--texto-2)]">
                    {n.numero ? `NF ${n.numero}` : 'sem número'} · {dinheiro(n.valor)}
                    {n.respondida_em && ` · ${dataHoraBr(n.respondida_em)}`}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${info.cor}`}
                >
                  {info.emoji} {info.label}
                </span>
              </div>

              {n.decisao === 'recusada' && n.motivo_recusa && (
                <div className="mt-3 rounded-xl bg-red-50 px-4 py-2 text-sm text-red-800">
                  <strong>Motivo:</strong> {n.motivo_recusa}
                </div>
              )}
              {n.decisao === 'autorizada_com_ressalva' && n.ressalva && (
                <div className="mt-3 rounded-xl bg-amber-50 px-4 py-2 text-sm text-amber-800">
                  <strong>Ressalva:</strong> {n.ressalva}
                </div>
              )}

              <div className="mt-3">
                <Link
                  to={`/notas/${n.id}`}
                  className="text-sm font-medium text-blue-600 hover:underline"
                >
                  Abrir nota <ArrowRight size={13} className="inline align-[-0.15em]" />
                </Link>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
