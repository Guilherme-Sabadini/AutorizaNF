// Seção recolhível reutilizável da área Custo (Fatia 1 do lote de melhorias).
// Segue o padrão que já existia na tabela "Categorias de peça": botão com o
// chevron ⌃/⌄ e o conteúdo aparecendo/sumindo. O estado (aberto/fechado) fica
// no store de telas (sessionStorage) por `id`, então sair e voltar da aba
// mantém o que o usuário recolheu.
//
// Duas formas:
//  - card (padrão): a seção É um card, pra blocos soltos (um gráfico, um form).
//  - semCard: só o cabeçalho + conteúdo, sem moldura — pra envolver uma LISTA
//    que já é feita de cards (senão vira card dentro de card).
import type { ReactNode } from 'react'
import { useTelas } from '../stores/telas'

export default function SecaoRecolhivel({
  id,
  titulo,
  subtitulo,
  padraoFechado = false,
  semCard = false,
  children,
}: {
  id: string
  titulo: ReactNode
  subtitulo?: ReactNode
  padraoFechado?: boolean
  semCard?: boolean
  children: ReactNode
}) {
  const registrado = useTelas((s) => s.custoSecoes[id])
  const setCustoSecao = useTelas((s) => s.setCustoSecao)
  const aberto = registrado ?? !padraoFechado

  const cabecalho = (
    <button
      type="button"
      onClick={() => setCustoSecao(id, !aberto)}
      className="flex w-full items-center justify-between gap-3 text-left"
    >
      <span>
        <span className="text-sm font-medium text-[var(--texto-medio)]">{titulo}</span>
        {subtitulo && <span className="mt-0.5 block text-xs text-[var(--texto-2)]">{subtitulo}</span>}
      </span>
      <span className="shrink-0 text-[var(--texto-3)]">{aberto ? '⌃' : '⌄'}</span>
    </button>
  )

  if (semCard) {
    return (
      <div>
        {cabecalho}
        {aberto && <div className="mt-3">{children}</div>}
      </div>
    )
  }

  return (
    <div className="card p-5">
      {cabecalho}
      {aberto && <div className="mt-4 border-t border-[var(--separador)] pt-4">{children}</div>}
    </div>
  )
}
