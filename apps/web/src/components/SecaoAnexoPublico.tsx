import {
  CheckCircle,
  Paperclip,
} from '@phosphor-icons/react'
import { useState, type ChangeEvent } from 'react'
import { toast } from 'sonner'
import { ApiError } from '../lib/api'

/** Anexar foto(s)/PDF(s) numa nota pelas telas PÚBLICAS do aprovador (/p/) e do
 *  gestor (/a/). Aceita VÁRIOS arquivos de uma vez e mostra confirmação local
 *  (não re-busca a fila — mesmo espírito do anexo da área do estoque). O `enviar`
 *  é injetado por cada tela (leva token/PIN/nota_id certos). */
export default function SecaoAnexoPublico({
  enviar,
}: {
  enviar: (arquivos: File[]) => Promise<{ id: string; nome: string }[]>
}) {
  const [enviando, setEnviando] = useState(false)
  const [enviados, setEnviados] = useState<string[]>([])

  async function aoEscolher(e: ChangeEvent<HTMLInputElement>) {
    const arquivos = Array.from(e.target.files ?? [])
    e.target.value = '' // permite reenviar os mesmos arquivos
    if (arquivos.length === 0) return
    setEnviando(true)
    try {
      const anexos = await enviar(arquivos)
      setEnviados((atual) => [...atual, ...anexos.map((a) => a.nome)])
      toast.success(anexos.length === 1 ? 'Anexo enviado.' : `${anexos.length} anexos enviados.`)
    } catch (e) {
      if (e instanceof ApiError) toast.error(e.message)
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div className="mt-3 rounded-2xl border border-[var(--separador)] bg-[var(--fundo-sutil)] p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--texto-medio)]">
        <Paperclip size={13} /> Anexar:
      </span>
        <label
          className={`cursor-pointer rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 py-2 text-sm font-medium text-[var(--texto-medio)] transition-transform active:scale-95 ${
            enviando ? 'opacity-50' : ''
          }`}
        >
          {enviando ? 'Enviando…' : '+ Fotos/PDFs'}
          <input
            type="file"
            multiple
            accept="image/*,application/pdf"
            onChange={aoEscolher}
            disabled={enviando}
            className="hidden"
          />
        </label>
        <span className="text-xs text-[var(--texto-3)]">pode escolher vários · até 10 MB cada</span>
      </div>
      {enviados.length > 0 && (
        <ul className="mt-2 space-y-1">
          {enviados.map((nome, i) => (
            <li key={i} className="text-xs text-green-700">
              <CheckCircle className="inline align-[-0.15em]" /> {nome}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
