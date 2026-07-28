// "NÃO É MINHA" — item 5 do plano de automação. Usado pelas DUAS telas do
// aprovador (magic link /a/ e página fixa /p/), por isso mora aqui.
//
// Mobile-first como o resto da página do aprovador: alvos grandes, uma coisa
// por vez, e nenhuma decisão irreversível sem confirmação explícita.
//
// Fluxo: link discreto "não é minha" → pergunta DE QUEM é:
//   - toca no nome de um aprovador → a nota vai direto pra fila dele;
//   - "Não sei de quem é" → volta pra triagem do admin.
import { useState } from 'react'

export default function NaoEMinha({
  aprovadores,
  enviando,
  onDevolver,
}: {
  aprovadores: { id: string; nome: string }[]
  enviando: boolean
  /** destino null = "sem conhecimento" (volta pra triagem) */
  onDevolver: (destino: string | null, observacao: string) => void
}) {
  const [aberto, setAberto] = useState(false)
  const [observacao, setObservacao] = useState('')

  if (!aberto) {
    return (
      <button
        type="button"
        onClick={() => setAberto(true)}
        className="mt-3 min-h-[44px] w-full rounded-2xl text-sm font-medium text-[var(--texto-2)] transition-colors hover:text-[var(--texto)]"
      >
        Esta nota não é minha
      </button>
    )
  }

  return (
    <div className="mt-3 rounded-2xl border border-[var(--separador)] bg-[var(--fundo-sutil)] p-4">
      <p className="text-base font-semibold text-[var(--texto)]">De quem é esta nota?</p>
      <p className="mt-1 text-sm text-[var(--texto-2)]">
        Escolha o responsável — ela vai direto pra fila dele, sem passar pelo escritório.
      </p>

      <div className="mt-3 space-y-2">
        {aprovadores.map((a) => (
          <button
            key={a.id}
            type="button"
            disabled={enviando}
            onClick={() => onDevolver(a.id, observacao)}
            className="min-h-[52px] w-full rounded-2xl border border-blue-200 bg-[var(--fundo-elevado)] px-4 text-base font-semibold text-blue-700 transition-colors hover:bg-blue-50 disabled:opacity-50"
          >
            É do {a.nome}
          </button>
        ))}
        {aprovadores.length === 0 && (
          <p className="text-sm text-[var(--texto-2)]">
            Não há outro aprovador cadastrado — use "Não sei de quem é".
          </p>
        )}
      </div>

      <textarea
        value={observacao}
        onChange={(e) => setObservacao(e.target.value)}
        rows={2}
        maxLength={300}
        placeholder="Quer explicar? (opcional)"
        className="campo mt-3 w-full text-base"
      />

      <button
        type="button"
        disabled={enviando}
        onClick={() => onDevolver(null, observacao)}
        className="mt-2 min-h-[52px] w-full rounded-2xl border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 text-base font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)] disabled:opacity-50"
      >
        Não sei de quem é — devolver pro escritório
      </button>

      <button
        type="button"
        onClick={() => setAberto(false)}
        className="mt-2 min-h-[44px] w-full text-sm text-[var(--texto-2)]"
      >
        Voltar
      </button>
    </div>
  )
}
