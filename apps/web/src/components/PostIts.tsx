// Post-its fixáveis na tela (Etapa 5 do batch 22/07/2026). Overlay GLOBAL —
// renderizado no Layout raiz, então os post-its persistem visíveis ao trocar
// de aba/tela. Arrastáveis (posição em % da janela, salva no D1 por usuário),
// texto editável inline (salva ao sair do campo), cor e fechar/arquivar.
import {
  X,
} from '@phosphor-icons/react'
import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { listarPostits, editarPostit, arquivarPostit, type Postit } from '../lib/api'

const COR_CLASSES: Record<Postit['cor'], string> = {
  amarelo: 'bg-yellow-100 border-yellow-300',
  verde: 'bg-green-100 border-green-300',
  azul: 'bg-sky-100 border-sky-300',
  rosa: 'bg-pink-100 border-pink-300',
}
const CORES: Postit['cor'][] = ['amarelo', 'verde', 'azul', 'rosa']

function Cartao({ p, aoMudar }: { p: Postit; aoMudar: () => void }) {
  const [pos, setPos] = useState({ x: p.x, y: p.y })
  const [texto, setTexto] = useState(p.texto)
  // O arraste é ESTADO (não ref) porque é ele que liga/desliga os ouvintes da
  // janela no efeito abaixo. `posRef` guarda a posição mais recente pra salvar
  // no fim sem depender do fechamento (closure) antigo.
  const [arraste, setArraste] = useState<{ dx: number; dy: number } | null>(null)
  const posRef = useRef(pos)
  const ref = useRef<HTMLDivElement>(null)

  // Sincroniza quando o servidor mudar (outro dispositivo)
  useEffect(() => setPos({ x: p.x, y: p.y }), [p.x, p.y])
  useEffect(() => setTexto(p.texto), [p.texto])
  useEffect(() => {
    posRef.current = pos
  }, [pos])

  function aoPressionar(e: React.PointerEvent) {
    // Só o botão principal arrasta (o do meio/direito não gruda o post-it).
    if (e.button !== 0) return
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setArraste({ dx: e.clientX - r.left, dy: e.clientY - r.top })
  }

  // ARRASTE OUVINDO A JANELA — e não o elemento.
  // A versão anterior usava setPointerCapture no CARTÃO enquanto os handlers
  // estavam na BARRA: com a captura ligada, os eventos passavam a ser
  // entregues ao cartão, e a barra nunca via "movi"/"soltei". Resultado: o
  // arraste de verdade não funcionava e o post-it só se mexia depois, no
  // hover, com a marca de arraste presa. Ouvir na janela não depende de
  // captura nem de qual elemento está embaixo do cursor, e o cleanup do efeito
  // garante que nada fica preso quando o arraste acaba de qualquer jeito.
  useEffect(() => {
    if (!arraste) return

    const mover = (e: PointerEvent) => {
      // Nenhum botão pressionado = o "soltei" se perdeu (mouse largado fora da
      // janela). Encerra em vez de sair colado no cursor.
      if (e.buttons === 0) {
        setArraste(null)
        return
      }
      const x = ((e.clientX - arraste.dx) / window.innerWidth) * 100
      const y = ((e.clientY - arraste.dy) / window.innerHeight) * 100
      setPos({ x: Math.min(95, Math.max(0, x)), y: Math.min(95, Math.max(0, y)) })
    }
    const soltar = () => setArraste(null)

    window.addEventListener('pointermove', mover)
    window.addEventListener('pointerup', soltar)
    window.addEventListener('pointercancel', soltar)
    // Perder o foco da aba no meio do arraste também encerra.
    window.addEventListener('blur', soltar)
    return () => {
      window.removeEventListener('pointermove', mover)
      window.removeEventListener('pointerup', soltar)
      window.removeEventListener('pointercancel', soltar)
      window.removeEventListener('blur', soltar)
      // Salva a posição final UMA vez, quando o arraste termina.
      void editarPostit(p.id, { x: posRef.current.x, y: posRef.current.y }).then(aoMudar)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arraste])

  return (
    <div
      ref={ref}
      className={`pointer-events-auto fixed z-40 w-56 rounded-xl border shadow-lg ${COR_CLASSES[p.cor]}`}
      style={{ left: `${pos.x}vw`, top: `${pos.y}vh` }}
    >
      {/* Barra de arrastar + ações */}
      <div
        className="flex cursor-grab touch-none items-center justify-between rounded-t-xl px-2 py-1 active:cursor-grabbing"
        onPointerDown={aoPressionar}
      >
        <div className="flex gap-1">
          {CORES.map((c) => (
            <button
              key={c}
              type="button"
              title={c}
              // Clicar num botão da barra não pode iniciar arraste.
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => void editarPostit(p.id, { cor: c }).then(aoMudar)}
              className={`h-3.5 w-3.5 rounded-full border ${COR_CLASSES[c]} ${
                c === p.cor ? 'ring-1 ring-gray-500' : ''
              }`}
            />
          ))}
        </div>
        <button
          type="button"
          title="Fechar (arquivar)"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => void arquivarPostit(p.id).then(aoMudar)}
          className="rounded-full px-1.5 text-sm leading-none text-[var(--texto-2)] hover:bg-black/10"
        >
          <X className="inline align-[-0.15em]" /> 
        </button>
      </div>
      <textarea
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        onBlur={() => {
          if (texto !== p.texto) void editarPostit(p.id, { texto }).then(aoMudar)
        }}
        placeholder="Anote aqui…"
        rows={4}
        // Sem o sublinhado vermelho do corretor do navegador: é bloco de
        // recado (sigla, placa, nº de nota), não texto pra revisar.
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        className="w-full resize-none bg-transparent px-2.5 pb-2 text-sm text-[var(--texto)] outline-none placeholder:text-[var(--texto-3)]"
      />
    </div>
  )
}

/** Overlay global — desenha os post-its do usuário por cima de tudo. */
export default function PostIts() {
  const qc = useQueryClient()
  const { data } = useQuery({
    queryKey: ['postits'],
    queryFn: listarPostits,
    staleTime: 60_000,
  })
  const recarregar = () => void qc.invalidateQueries({ queryKey: ['postits'] })
  if (!data || data.length === 0) return null
  return (
    <div className="pointer-events-none fixed inset-0 z-40">
      {data.map((p) => (
        <Cartao key={p.id} p={p} aoMudar={recarregar} />
      ))}
    </div>
  )
}
