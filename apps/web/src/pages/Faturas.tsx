// CONTAS (Fase 3 do AutorizaNF 2.0): fatura de concessionária (luz, telefone,
// água) e guia de tributo (GNRE, DARF, DAS...).
//
// POR QUE é uma tela separada das Notas: essas contas NÃO têm aprovador.
// Ninguém "autoriza" a conta de energia — ela chega, alguém CONFERE o valor e
// paga. Misturá-las com as notas fiscais na fila do aprovador só criava
// trabalho inútil. Aqui o fluxo é o real: chegou → confere → vai pra pagar.
import { Bank, CheckCircle, FileText, Lightning, Receipt } from '@phosphor-icons/react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useNotas, useConferirConta } from '../hooks/queries'
import type { NotaResumo } from '../lib/api'
import { dataBr, dinheiro } from '../lib/formato'
import { useTitulo } from '../lib/titulo'
import { descricaoVencimento, urgencia, URGENCIA_COR } from '../lib/semaforo'
import NomeCompleto from '../components/NomeCompleto'

type Aba = 'conferir' | 'conferidas'

const CLASSE_ROTULO: Record<string, string> = {
  fatura: 'Fatura',
  guia: 'Tributo',
}

function SeloClasse({ classe }: { classe: string }) {
  const ehGuia = classe === 'guia'
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
        ehGuia
          ? 'bg-indigo-50 text-indigo-700'
          : 'bg-teal-50 text-teal-700'
      }`}
    >
      {ehGuia ? <Bank size={12} /> : <Lightning size={12} />}
      {CLASSE_ROTULO[classe] ?? classe}
    </span>
  )
}

function Placar({
  titulo,
  valor,
  detalhe,
}: {
  titulo: string
  valor: string
  detalhe?: string
}) {
  return (
    <div className="card px-5 py-4">
      <p className="text-xs font-medium text-[var(--texto-2)]">{titulo}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight">{valor}</p>
      {detalhe && <p className="mt-0.5 text-xs text-[var(--texto-2)]">{detalhe}</p>}
    </div>
  )
}

function LinhaConta({
  conta,
  aba,
  onConferir,
  conferindo,
}: {
  conta: NotaResumo
  aba: Aba
  onConferir: (conta: NotaResumo) => void
  conferindo: boolean
}) {
  const venc = conta.boleto_vencimento
  const urg = venc ? urgencia(venc) : null

  return (
    <tr className="border-t border-[var(--separador)] transition-colors hover:bg-[var(--fundo-2)]">
      <td className="px-4 py-2.5">
        <div className="flex items-center gap-2">
          <SeloClasse classe={conta.classe ?? 'fatura'} />
          <Link
            to={`/notas/${conta.id}`}
            className="text-sm font-medium text-[var(--marca)] hover:underline"
          >
            <NomeCompleto texto={conta.emitente_nome ?? 'Sem nome'} />
          </Link>
        </div>
      </td>
      <td className="px-4 py-2.5 text-sm text-[var(--texto-2)]">
        {conta.numero ? `nº ${conta.numero}` : '—'}
      </td>
      <td className="px-4 py-2.5 text-right text-sm font-semibold tabular-nums">
        {dinheiro(conta.valor)}
      </td>
      <td className="px-4 py-2.5 text-sm">
        {venc ? (
          <span className={urg ? URGENCIA_COR[urg] : undefined}>
            {dataBr(venc)}
            <span className="ml-1 text-xs text-[var(--texto-2)]">
              {descricaoVencimento(venc)}
            </span>
          </span>
        ) : (
          <span className="text-xs text-[var(--texto-2)]">sem vencimento</span>
        )}
      </td>
      <td className="px-4 py-2.5 text-right">
        {aba === 'conferir' ? (
          <button
            type="button"
            disabled={conferindo}
            onClick={() => onConferir(conta)}
            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--marca)] px-4 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <CheckCircle size={14} /> Conferir
          </button>
        ) : (
          <span className="text-xs text-[var(--texto-2)]">
            {conta.decidido_por ? `conferida por ${conta.decidido_por}` : 'conferida'}
          </span>
        )}
      </td>
    </tr>
  )
}

export default function Faturas() {
  useTitulo('Faturas e tributos · AutorizaNF')
  const [aba, setAba] = useState<Aba>('conferir')
  const conferir = useConferirConta()

  // As duas abas vêm da MESMA rota de notas, só mudando o status — sem
  // endpoint novo e sem risco de divergir da listagem principal.
  const paraConferir = useNotas({ classe: 'conta', status: 'recebida', por_pagina: 100 })
  const conferidas = useNotas({ classe: 'conta', status: 'autorizada', por_pagina: 100 })

  const atual = aba === 'conferir' ? paraConferir : conferidas
  const contas = useMemo(() => atual.data?.notas ?? [], [atual.data])

  const total = useMemo(
    () => contas.reduce((soma, c) => soma + (c.valor ?? 0), 0),
    [contas],
  )
  const semVencimento = useMemo(
    () => contas.filter((c) => !c.boleto_vencimento).length,
    [contas],
  )

  const aoConferir = (conta: NotaResumo) => {
    conferir.mutate(
      { id: conta.id },
      {
        onSuccess: () =>
          toast.success(`${conta.emitente_nome ?? 'Conta'} conferida — já entra pra pagar.`),
        onError: (e) => toast.error((e as Error).message),
      },
    )
  }

  return (
    <div className="mx-auto max-w-[var(--largura-app)] px-4 py-6">
      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight">Faturas e tributos</h1>
        <p className="mt-1 text-sm text-[var(--texto-2)]">
          Luz, telefone, água e guias de tributo. Elas não passam por aprovador — você
          confere o valor e vão direto pra fila de pagamento.
        </p>
      </header>

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <Placar
          titulo={aba === 'conferir' ? 'Esperando conferência' : 'Já conferidas'}
          valor={String(contas.length)}
          detalhe={atual.isLoading ? 'carregando…' : undefined}
        />
        <Placar titulo="Somam" valor={dinheiro(total)} />
        <Placar
          titulo="Sem vencimento"
          valor={String(semVencimento)}
          detalhe={semVencimento > 0 ? 'o boleto ainda não chegou' : undefined}
        />
      </div>

      <div className="mb-3 flex gap-2">
        {(
          [
            ['conferir', 'Pra conferir', paraConferir.data?.notas.length],
            ['conferidas', 'Conferidas', conferidas.data?.notas.length],
          ] as const
        ).map(([chave, rotulo, n]) => (
          <button
            key={chave}
            type="button"
            onClick={() => setAba(chave)}
            className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
              aba === chave
                ? 'bg-[var(--marca)] text-white'
                : 'bg-[var(--fundo-2)] text-[var(--texto-2)] hover:bg-[var(--fundo-3)]'
            }`}
          >
            {rotulo}
            {n != null && n > 0 && <span className="ml-1.5 opacity-70">{n}</span>}
          </button>
        ))}
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px]">
            <thead>
              <tr className="bg-[var(--fundo-2)] text-left text-xs font-medium text-[var(--texto-2)]">
                <th className="px-4 py-2.5">Quem cobra</th>
                <th className="px-4 py-2.5">Documento</th>
                <th className="px-4 py-2.5 text-right">Valor</th>
                <th className="px-4 py-2.5">Vencimento</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {atual.isLoading && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-sm text-[var(--texto-2)]">
                    Carregando…
                  </td>
                </tr>
              )}
              {!atual.isLoading && contas.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center">
                    <Receipt size={28} className="mx-auto mb-2 text-[var(--texto-3)]" />
                    <p className="text-sm text-[var(--texto-2)]">
                      {aba === 'conferir'
                        ? 'Nenhuma conta esperando conferência.'
                        : 'Nenhuma conta conferida ainda.'}
                    </p>
                    <p className="mt-1 text-xs text-[var(--texto-2)]">
                      Contas aparecem aqui quando o fornecedor está marcado como
                      &quot;emite fatura&quot; ou quando a leitura reconhece uma guia de tributo.
                    </p>
                  </td>
                </tr>
              )}
              {contas.map((conta) => (
                <LinhaConta
                  key={conta.id}
                  conta={conta}
                  aba={aba}
                  onConferir={aoConferir}
                  conferindo={conferir.isPending}
                />
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <p className="mt-4 flex items-start gap-2 text-xs text-[var(--texto-2)]">
        <FileText size={14} className="mt-0.5 shrink-0" />
        <span>
          Uma conta vira &quot;fatura&quot; automaticamente quando o fornecedor está
          configurado assim (aba Padrões do fornecedor). Guia de tributo é reconhecida
          pelo próprio documento.
        </span>
      </p>
    </div>
  )
}
