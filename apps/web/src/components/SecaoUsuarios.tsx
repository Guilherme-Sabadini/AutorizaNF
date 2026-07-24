// Área de USUÁRIOS (só admin principal). Criar/editar/desativar/excluir pessoas,
// definir papel, resetar senha, e ligar/desligar a entrada de emergência (senha
// mestre). Toda ação é conferida de novo no servidor (RBAC) — aqui é a tela.
import { useEffect, useState } from 'react'
import SelectBonito from './SelectBonito'
import { toast } from 'sonner'
import {
  ApiError,
  alternarLoginMestre,
  criarUsuario,
  editarUsuario,
  excluirUsuario,
  listarUsuarios,
  obterConfiguracoes,
  resetarSenhaUsuario,
  type Papel,
  type Usuario,
} from '../lib/api'
import { PAPEL_LABEL } from '../lib/permissoes'
import { dataHoraBr } from '../lib/formato'

const PAPEIS: Papel[] = ['visualizador', 'operador', 'administrador', 'admin_principal', 'estoque']

// ---- Modal criar/editar ----
function ModalUsuario({
  usuario,
  onFechar,
  onSalvo,
}: {
  usuario: Usuario | null // null = criar
  onFechar: () => void
  onSalvo: () => void
}) {
  const editando = usuario !== null
  const [nome, setNome] = useState(usuario?.nome ?? '')
  const [login, setLogin] = useState(usuario?.login ?? '')
  const [senha, setSenha] = useState('')
  const [papel, setPapel] = useState<Papel>(usuario?.papel ?? 'operador')
  const [salvando, setSalvando] = useState(false)

  async function salvar(e: React.FormEvent) {
    e.preventDefault()
    if (nome.trim() === '') return toast.error('Informe o nome.')
    if (login.trim().length < 3) return toast.error('O login precisa ter ao menos 3 caracteres.')
    if (!editando && senha.length < 8) {
      return toast.error('A senha precisa ter ao menos 8 caracteres.')
    }
    setSalvando(true)
    try {
      if (editando) {
        await editarUsuario(usuario.id, { nome: nome.trim(), login: login.trim(), papel })
        toast.success('Usuário atualizado.')
      } else {
        await criarUsuario({ nome: nome.trim(), login: login.trim(), senha, papel })
        toast.success('Usuário criado.')
      }
      onSalvo()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Não foi possível salvar.')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
      <form onSubmit={salvar} className="w-full max-w-md animate-sheet-in card p-6 shadow-2xl">
        <h2 className="text-lg font-semibold tracking-tight text-[var(--texto)]">
          {editando ? 'Editar usuário' : 'Novo usuário'}
        </h2>
        <div className="mt-4 space-y-3">
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--texto-medio)]">Nome</label>
            <input value={nome} onChange={(e) => setNome(e.target.value)} className="campo" placeholder="Ex.: João da Silva" />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--texto-medio)]">Login (usuário)</label>
            <input
              value={login}
              onChange={(e) => setLogin(e.target.value)}
              className="campo"
              placeholder="ex.: joao"
              autoCapitalize="none"
            />
            <p className="mt-1 text-xs text-[var(--texto-2)]">3–40 caracteres: letras, números, . _ -</p>
          </div>
          {!editando && (
            <div>
              <label className="mb-1 block text-sm font-medium text-[var(--texto-medio)]">Senha inicial</label>
              <input
                type="password"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                className="campo"
                placeholder="ao menos 8 caracteres"
                autoComplete="new-password"
              />
            </div>
          )}
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--texto-medio)]">Papel</label>
            <SelectBonito
              rotulo="Papel"
              valor={papel}
              aoMudar={(v) => setPapel(v as Papel)}
              classeGatilho="w-full"
              opcoes={PAPEIS.map((p) => ({ valor: p, label: PAPEL_LABEL[p] }))}
            />
          </div>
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
            {salvando ? 'Salvando…' : editando ? 'Salvar' : 'Criar'}
          </button>
        </div>
      </form>
    </div>
  )
}

// ---- Modal resetar senha ----
function ModalReset({
  usuario,
  onFechar,
}: {
  usuario: Usuario
  onFechar: () => void
}) {
  const [senha, setSenha] = useState('')
  const [salvando, setSalvando] = useState(false)
  async function salvar(e: React.FormEvent) {
    e.preventDefault()
    if (senha.length < 8) return toast.error('A senha precisa ter ao menos 8 caracteres.')
    setSalvando(true)
    try {
      await resetarSenhaUsuario(usuario.id, senha)
      toast.success(`Senha de ${usuario.nome} redefinida. As sessões dele foram encerradas.`)
      onFechar()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Não foi possível redefinir.')
    } finally {
      setSalvando(false)
    }
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
      <form onSubmit={salvar} className="w-full max-w-sm animate-sheet-in card p-6 shadow-2xl">
        <h2 className="text-lg font-semibold tracking-tight text-[var(--texto)]">
          Redefinir senha de {usuario.nome}
        </h2>
        <input
          type="password"
          value={senha}
          onChange={(e) => setSenha(e.target.value)}
          className="campo mt-4"
          placeholder="Nova senha (mín. 8)"
          autoComplete="new-password"
          autoFocus
        />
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
            {salvando ? 'Salvando…' : 'Redefinir'}
          </button>
        </div>
      </form>
    </div>
  )
}

const CHIP_PAPEL: Record<Papel, string> = {
  visualizador: 'bg-[var(--fundo-sutil-2)] text-[var(--texto-medio)]',
  operador: 'bg-blue-50 text-blue-700',
  administrador: 'bg-amber-100 text-amber-800',
  admin_principal: 'bg-green-100 text-green-700',
  estoque: 'bg-purple-100 text-purple-700',
}

export default function SecaoUsuarios() {
  const [usuarios, setUsuarios] = useState<Usuario[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [loginMestre, setLoginMestre] = useState(true)
  const [modalNovo, setModalNovo] = useState(false)
  const [editar, setEditar] = useState<Usuario | null>(null)
  const [reset, setReset] = useState<Usuario | null>(null)
  const [confirmandoExcluir, setConfirmandoExcluir] = useState<string | null>(null)
  const [ocupadoId, setOcupadoId] = useState<string | null>(null)

  async function carregar() {
    setCarregando(true)
    try {
      const [lista, cfg] = await Promise.all([listarUsuarios(), obterConfiguracoes()])
      setUsuarios(lista)
      setLoginMestre(cfg.login_mestre_ativo)
      setErro(null)
    } catch (e) {
      setErro((e as Error).message)
    } finally {
      setCarregando(false)
    }
  }
  useEffect(() => {
    void carregar()
  }, [])

  async function mudarPapel(u: Usuario, papel: Papel) {
    setOcupadoId(u.id)
    try {
      const salvo = await editarUsuario(u.id, { papel })
      setUsuarios((l) => l.map((x) => (x.id === u.id ? salvo : x)))
      toast.success('Papel atualizado.')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setOcupadoId(null)
    }
  }

  async function alternarStatus(u: Usuario) {
    setOcupadoId(u.id)
    try {
      const novo = u.status === 'ativo' ? 'inativo' : 'ativo'
      const salvo = await editarUsuario(u.id, { status: novo })
      setUsuarios((l) => l.map((x) => (x.id === u.id ? salvo : x)))
      toast.success(novo === 'ativo' ? 'Usuário ativado.' : 'Usuário desativado (sessões encerradas).')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setOcupadoId(null)
    }
  }

  async function excluir(u: Usuario) {
    setOcupadoId(u.id)
    try {
      await excluirUsuario(u.id)
      setUsuarios((l) => l.filter((x) => x.id !== u.id))
      toast.success('Usuário excluído.')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setOcupadoId(null)
      setConfirmandoExcluir(null)
    }
  }

  async function toggleMestre() {
    try {
      await alternarLoginMestre(!loginMestre)
      setLoginMestre((v) => !v)
      toast.success(!loginMestre ? 'Entrada de emergência ligada.' : 'Entrada de emergência desligada.')
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Não foi possível alterar.')
    }
  }

  return (
    <div className="card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-[var(--texto)]">Usuários</h3>
        <button type="button" onClick={() => setModalNovo(true)} className="btn-primary px-5">
          + Adicionar usuário
        </button>
      </div>
      <p className="mt-1 text-sm text-[var(--texto-2)]">
        Só você (admin principal) vê e gerencia esta área. Cada pessoa entra com o próprio
        login e senha.
      </p>

      {erro && (
        <div className="mt-4 rounded-2xl border border-red-100 bg-red-50 p-3 text-sm text-red-700">
          {erro}
        </div>
      )}

      {carregando ? (
        <div className="mt-4 space-y-2">
          <div className="skeleton h-14 w-full" />
          <div className="skeleton h-14 w-full" />
        </div>
      ) : (
        <div className="mt-4 divide-y divide-[var(--separador)] overflow-hidden rounded-2xl border border-[var(--separador)]">
          {usuarios.map((u) => (
            <div key={u.id} className="flex flex-wrap items-center gap-3 p-3 sm:flex-nowrap">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-sm font-medium text-[var(--texto)]">{u.nome}</span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${CHIP_PAPEL[u.papel]}`}>
                    {PAPEL_LABEL[u.papel]}
                  </span>
                  {u.status === 'inativo' && (
                    <span className="shrink-0 rounded-full bg-[var(--fundo-sutil-3)] px-2 py-0.5 text-[11px] font-medium text-[var(--texto-medio)]">
                      inativo
                    </span>
                  )}
                  {!u.tem_senha && (
                    <span
                      className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800"
                      title="Ainda sem senha própria — entra só pela senha mestre"
                    >
                      sem senha
                    </span>
                  )}
                </div>
                <p className="font-mono text-xs text-[var(--texto-2)]">
                  {u.login}
                  {u.ultimo_acesso_em && ` · último acesso ${dataHoraBr(u.ultimo_acesso_em)}`}
                </p>
              </div>

              <SelectBonito
                rotulo={`Papel de ${u.nome}`}
                valor={u.papel}
                desabilitado={ocupadoId === u.id}
                aoMudar={(v) => mudarPapel(u, v as Papel)}
                classeGatilho="w-full sm:w-44"
                opcoes={PAPEIS.map((p) => ({ valor: p, label: PAPEL_LABEL[p] }))}
              />

              <div className="flex shrink-0 flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => setEditar(u)}
                  className="rounded-full px-3 py-1.5 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
                >
                  Editar
                </button>
                <button
                  type="button"
                  onClick={() => setReset(u)}
                  className="rounded-full px-3 py-1.5 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)]"
                >
                  Senha
                </button>
                <button
                  type="button"
                  onClick={() => alternarStatus(u)}
                  disabled={ocupadoId === u.id}
                  className="rounded-full px-3 py-1.5 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)] disabled:opacity-50"
                >
                  {u.status === 'ativo' ? 'Desativar' : 'Ativar'}
                </button>
                {confirmandoExcluir === u.id ? (
                  <button
                    type="button"
                    onClick={() => excluir(u)}
                    disabled={ocupadoId === u.id}
                    className="rounded-full bg-red-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
                  >
                    Confirmar
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmandoExcluir(u.id)}
                    className="rounded-full px-3 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-50"
                  >
                    Excluir
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Entrada de emergência (senha mestre) */}
      <div className="mt-5 rounded-2xl bg-[var(--fundo-sutil)] p-4">
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={loginMestre}
            onChange={toggleMestre}
            className="mt-0.5 h-5 w-5 shrink-0 accent-blue-600"
          />
          <span className="text-sm text-[var(--texto-medio)]">
            <span className="font-medium text-[var(--texto)]">Entrada de emergência (senha mestre)</span>
            <br />
            Enquanto ligada, a senha mestre do sistema entra como admin principal — garante
            que você nunca fica trancado fora. Só desligue depois de ter certeza da sua senha.
          </span>
        </label>
      </div>

      {modalNovo && (
        <ModalUsuario
          usuario={null}
          onFechar={() => setModalNovo(false)}
          onSalvo={() => {
            setModalNovo(false)
            void carregar()
          }}
        />
      )}
      {editar && (
        <ModalUsuario
          usuario={editar}
          onFechar={() => setEditar(null)}
          onSalvo={() => {
            setEditar(null)
            void carregar()
          }}
        />
      )}
      {reset && <ModalReset usuario={reset} onFechar={() => setReset(null)} />}
    </div>
  )
}
