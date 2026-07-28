// CelulaAprovador — itens 9.2 e 9.3 do plano de automação (spec do Guilherme):
// a coluna "Aprovador" da tela Notas deixa de ser texto morto e vira o lugar
// onde o roteamento se resolve, SEM abrir a nota e SEM abrir o fornecedor.
//
// DOIS seletores, com intenções distintas e explícitas (a ambiguidade era o
// problema: hoje o sistema só aprende o destinatário na PRIMEIRA nota do
// fornecedor, e mudar o padrão de verdade obriga a abrir a ficha):
//   1. "só esta nota"  -> desvio pontual; NÃO mexe no fornecedor;
//   2. "padrão do fornecedor" -> muda a ficha e, de quebra, as notas dele que
//      ainda não foram enviadas (inclusive esta) — é o efeito esperado de
//      "a partir de agora é com fulano".
//
// E DOIS selos (9.3), que respondem "por que este nome está aqui?":
//   ✅ verde = é o padrão FORMAL declarado no fornecedor;
//   🔵 azul  = não é declarado, mas o HISTÓRICO mostra que é ele na maioria
//              (padrão OBSERVADO) — com o convite pra promover a padrão.
import { useState } from 'react'
import { Buildings, Circle, Package, SealCheck, X } from '@phosphor-icons/react'
import SelectBonito from './SelectBonito'
import type { Gestor, NotaResumo } from '../lib/api'

/** Sentinela do destino "fila compartilhada do Estoque" (mesma convenção da
 *  ficha do fornecedor) — não é um gestor, é uma rota. */
export const DESTINO_ESTOQUE = '__estoque__'

export type SeloAprovador = { tipo: 'formal' | 'observado'; texto: string } | null

/**
 * Qual selo vale pra esta nota. PURO — a regra do 9.3 num lugar só:
 *  - o aprovador atual é o padrão declarado do fornecedor  -> ✅ formal
 *  - não é declarado, mas é quem decidiu a maioria (o backend só manda
 *    `historico_*` quando há maioria clara)                -> 🔵 observado
 *  - qualquer outro caso                                   -> sem selo
 */
export function seloDaNota(nota: NotaResumo): SeloAprovador {
  const atual = nota.rota_estoque ? DESTINO_ESTOQUE : nota.gestor_id
  if (!atual) return null
  const formal = nota.fornecedor_destinatario_id
    ? nota.fornecedor_destinatario_id
    : nota.fornecedor_rota_estoque
      ? DESTINO_ESTOQUE
      : null
  if (formal && atual === formal) {
    return { tipo: 'formal', texto: 'Padrão declarado deste fornecedor' }
  }
  if (nota.historico_gestor_id && atual === nota.historico_gestor_id) {
    const n = nota.historico_notas ?? 0
    return {
      tipo: 'observado',
      texto: `${n} ${n === 1 ? 'nota decidida' : 'notas decididas'} por ${nota.historico_gestor_nome ?? 'este aprovador'} — o sistema notou o padrão, mas ninguém declarou. Use "padrão do fornecedor" pra confirmar.`,
    }
  }
  return null
}

/** Destino atual da nota no formato dos seletores.
 *  A rota do FORNECEDOR conta igual à da nota: a fila do estoque é montada com
 *  `nota.rota_estoque = 1 OR fornecedor.rota_estoque = 1` (e o envio ao gestor é
 *  bloqueado pelo mesmo critério), então quem manda na exibição é esse "ou" —
 *  senão a tela mostra um gestor que nunca vai decidir a nota. */
function destinoAtual(nota: NotaResumo): string {
  if (nota.rota_estoque || nota.fornecedor_rota_estoque) return DESTINO_ESTOQUE
  return nota.gestor_id ?? ''
}

/** Padrão do fornecedor no formato dos seletores ('' = sem padrão). */
function padraoAtual(nota: NotaResumo): string {
  if (nota.fornecedor_rota_estoque) return DESTINO_ESTOQUE
  return nota.fornecedor_destinatario_id ?? ''
}

export default function CelulaAprovador({
  nota,
  gestores,
  editavel,
  onTrocarNota,
  onDefinirPadrao,
  salvando,
}: {
  nota: NotaResumo
  gestores: Gestor[]
  /** false = nota já decidida/paga: mostra só leitura (o backend recusaria) */
  editavel: boolean
  onTrocarNota: (notaId: string, destino: string) => void
  onDefinirPadrao: (nota: NotaResumo, destino: string) => void
  salvando: boolean
}) {
  const [mostrarPadrao, setMostrarPadrao] = useState(false)
  const selo = seloDaNota(nota)
  const atual = destinoAtual(nota)
  const padrao = padraoAtual(nota)

  const opcoes = [
    { valor: '', label: '— sem aprovador —' },
    ...gestores
      .filter((g) => g.ativo)
      .map((g) => ({ valor: g.id, label: g.nome })),
    { valor: DESTINO_ESTOQUE, label: 'Estoque (fila compartilhada)' },
  ]

  // Item 3 — o "por quê" do roteamento vira tooltip em qualquer estado.
  const porque = nota.porque_este_aprovador
    ? `Foi pro ${nota.gestor_nome ?? 'este destino'} porque ${nota.porque_este_aprovador}`
    : undefined

  if (!editavel) {
    return (
      <div className="text-[var(--texto-medio)]" title={porque}>
        {/* A ROTA vence o nome do gestor: nota que foi pra fila do estoque é do
            estoque, mesmo que tenha sobrado um gestor_id antigo na linha —
            senão a tela dizia que o gestor decidiu (bug de 28/07/2026). */}
        {nota.rota_estoque || nota.fornecedor_rota_estoque ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700">
            <Package size={12} />
            Estoque
          </span>
        ) : nota.gestor_nome ? (
          <span>{nota.gestor_nome}</span>
        ) : (
          '—'
        )}
      </div>
    )
  }

  // O 2º seletor (padrão do fornecedor) troca de lugar com o 1º quando abre, em
  // vez de empilhar embaixo: linha de tabela não pode crescer por causa de um
  // controle secundário (era o que engrossava TODA a lista).
  const dicaPadrao = nota.fornecedor_destinatario_nome
    ? `Padrão atual do fornecedor: ${nota.fornecedor_destinatario_nome}`
    : nota.fornecedor_rota_estoque
      ? 'Padrão atual do fornecedor: Estoque'
      : 'Este fornecedor ainda não tem aprovador padrão'

  if (mostrarPadrao) {
    return (
      <div className="flex min-w-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
        <span className="shrink-0 text-[10px] uppercase tracking-wide text-[var(--texto-3)]">padrão</span>
        <SelectBonito
          compacto
          rotulo={`Aprovador padrão do fornecedor ${nota.emitente_nome ?? ''}`}
          valor={padrao}
          opcoes={[{ valor: '', label: '— sem padrão —' }, ...opcoes.slice(1)]}
          desabilitado={salvando}
          classeGatilho="max-w-40 text-[11px]"
          aoMudar={(v) => {
            if (v !== padrao && v !== '') onDefinirPadrao(nota, v)
          }}
        />
        <button
          type="button"
          onClick={() => setMostrarPadrao(false)}
          title="Voltar pro aprovador desta nota"
          className="shrink-0 rounded-full p-1.5 text-[var(--texto-3)] transition-colors hover:bg-[var(--fundo-sutil-2)] hover:text-[var(--texto)]"
        >
          <X size={12} weight="bold" />
        </button>
      </div>
    )
  }

  return (
    <div className="flex min-w-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()} title={porque}>
      <SelectBonito
        compacto
        rotulo={`Aprovador desta nota (${nota.numero ?? 'sem número'})`}
        valor={atual}
        opcoes={opcoes}
        desabilitado={salvando}
        classeGatilho="max-w-40"
        aoMudar={(v) => {
          // '' é só o estado "ainda sem aprovador" — daqui não se REMOVE
          // aprovador (a nota precisa de destino pra sair).
          if (v !== '' && v !== atual) onTrocarNota(nota.id, v)
        }}
      />
      {selo?.tipo === 'formal' && (
        <span title={selo.texto} aria-label={selo.texto} className="inline-flex shrink-0">
          <SealCheck size={15} weight="fill" className="text-green-600" />
        </span>
      )}
      {selo?.tipo === 'observado' && (
        <span title={selo.texto} aria-label={selo.texto} className="inline-flex shrink-0">
          <Circle size={10} weight="fill" className="text-blue-500" />
        </span>
      )}
      {/* 2º seletor (padrão do fornecedor): vira ÍCONE pra não criar 2ª linha.
          Azul quando o histórico sugere promover a padrão (selo observado). */}
      <button
        type="button"
        onClick={() => setMostrarPadrao(true)}
        title={
          selo?.tipo === 'observado'
            ? `Virar padrão do fornecedor? ${dicaPadrao}`
            : `Aprovador padrão do fornecedor — ${dicaPadrao}`
        }
        aria-label="Trocar o aprovador padrão do fornecedor"
        className={`shrink-0 rounded-full p-1.5 transition-colors hover:bg-[var(--fundo-sutil-2)] ${
          selo?.tipo === 'observado'
            ? 'text-blue-600 hover:text-blue-700'
            : 'text-[var(--texto-3)] hover:text-[var(--texto)]'
        }`}
      >
        <Buildings size={14} />
      </button>
    </div>
  )
}
