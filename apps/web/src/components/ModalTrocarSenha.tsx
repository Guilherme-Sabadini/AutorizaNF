// Modal "Trocar minha senha" — disponível pra QUALQUER usuário logado (é o
// único jeito de operador/visualizador, que não veem Configurações, trocarem a
// própria senha). O admin principal que entrou pela senha mestre pode deixar a
// "senha atual" em branco na 1ª vez (ainda não tem senha).
import { useState } from 'react'
import { toast } from 'sonner'
import { trocarMinhaSenha, ApiError } from '../lib/api'

export default function ModalTrocarSenha({ onFechar }: { onFechar: () => void }) {
  const [atual, setAtual] = useState('')
  const [nova, setNova] = useState('')
  const [confirma, setConfirma] = useState('')
  const [salvando, setSalvando] = useState(false)

  async function salvar(e: React.FormEvent) {
    e.preventDefault()
    if (nova.length < 8) {
      toast.error('A nova senha precisa ter pelo menos 8 caracteres.')
      return
    }
    if (nova !== confirma) {
      toast.error('A confirmação não bate com a nova senha.')
      return
    }
    setSalvando(true)
    try {
      await trocarMinhaSenha(atual, nova)
      toast.success('Senha alterada. Suas outras sessões foram encerradas.')
      onFechar()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Não foi possível trocar a senha.')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
      <form onSubmit={salvar} className="w-full max-w-sm animate-sheet-in card p-6 shadow-2xl">
        <h2 className="text-lg font-semibold tracking-tight text-[var(--texto)]">Trocar minha senha</h2>
        <p className="mt-1 text-sm text-[var(--texto-2)]">
          A nova senha precisa ter ao menos 8 caracteres. Ao trocar, suas outras sessões
          são encerradas.
        </p>
        <div className="mt-4 space-y-3">
          <input
            type="password"
            autoComplete="current-password"
            value={atual}
            onChange={(e) => setAtual(e.target.value)}
            placeholder="Senha atual"
            className="campo"
          />
          <input
            type="password"
            autoComplete="new-password"
            value={nova}
            onChange={(e) => setNova(e.target.value)}
            placeholder="Nova senha"
            className="campo"
          />
          <input
            type="password"
            autoComplete="new-password"
            value={confirma}
            onChange={(e) => setConfirma(e.target.value)}
            placeholder="Confirmar nova senha"
            className="campo"
          />
        </div>
        <div className="mt-5 flex gap-2">
          <button
            type="button"
            onClick={onFechar}
            disabled={salvando}
            className="flex-1 rounded-full px-4 py-2.5 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
          >
            Cancelar
          </button>
          <button type="submit" disabled={salvando} className="btn-primary flex-1">
            {salvando ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </form>
    </div>
  )
}
