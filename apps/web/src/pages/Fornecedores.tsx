// Fornecedores (Etapa 5): o "histórico" que liga cada CNPJ ao destinatário
// padrão. Preenche sozinho ao salvar notas (aprende pelo CNPJ) e é editável
// aqui — trocar o destinatário, adicionar ou remover.
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  excluirFornecedor,
  listarFornecedores,
  listarGestores,
  salvarFornecedor,
  type Fornecedor,
  type Gestor,
} from '../lib/api'
import { cnpj as formatarCnpj } from '../lib/formato'
import { useTitulo } from '../lib/titulo'

function rotuloDestinatario(g: Gestor): string {
  if (g.tipo === 'manutencao') {
    return `${g.nome}${g.regiao ? ` (${g.regiao})` : ''}`
  }
  return `${g.nome} (aprovador)`
}

export default function Fornecedores() {
  useTitulo('Fornecedores · AutorizaNF')

  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([])
  const [gestores, setGestores] = useState<Gestor[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [salvandoId, setSalvandoId] = useState<string | null>(null)

  // formulário de novo fornecedor
  const [novoCnpj, setNovoCnpj] = useState('')
  const [novoNome, setNovoNome] = useState('')
  const [novoDestinatario, setNovoDestinatario] = useState('')
  const [adicionando, setAdicionando] = useState(false)

  async function carregar() {
    setCarregando(true)
    try {
      const [f, g] = await Promise.all([listarFornecedores(), listarGestores()])
      setFornecedores(f)
      setGestores(g)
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

  async function trocarDestinatario(f: Fornecedor, destinatarioId: string) {
    setSalvandoId(f.id)
    try {
      const salvo = await salvarFornecedor({
        cnpj: f.cnpj,
        destinatario_id: destinatarioId || null,
      })
      setFornecedores((lista) => lista.map((x) => (x.id === f.id ? salvo : x)))
      toast.success('Fornecedor atualizado.')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSalvandoId(null)
    }
  }

  async function remover(f: Fornecedor) {
    setSalvandoId(f.id)
    try {
      await excluirFornecedor(f.id)
      setFornecedores((lista) => lista.filter((x) => x.id !== f.id))
      toast.success('Fornecedor removido.')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSalvandoId(null)
    }
  }

  async function adicionar(evento: React.FormEvent) {
    evento.preventDefault()
    const digitos = novoCnpj.replace(/\D/g, '')
    if (digitos.length !== 14) {
      toast.error('CNPJ inválido — informe os 14 dígitos.')
      return
    }
    setAdicionando(true)
    try {
      await salvarFornecedor({
        cnpj: digitos,
        nome: novoNome.trim() || null,
        destinatario_id: novoDestinatario || null,
      })
      setNovoCnpj('')
      setNovoNome('')
      setNovoDestinatario('')
      toast.success('Fornecedor cadastrado.')
      await carregar()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setAdicionando(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-gray-900">
          Fornecedores
        </h1>
        <p className="mt-1 text-sm text-gray-500">
          Cada CNPJ manda pra um destinatário. O sistema preenche isto sozinho
          ao salvar notas — e você pode ajustar aqui.
        </p>
      </div>

      {/* Adicionar fornecedor */}
      <form onSubmit={adicionar} className="card p-6">
        <h2 className="text-sm font-semibold text-gray-900">Adicionar fornecedor</h2>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-gray-700">CNPJ</label>
            <input
              type="text"
              inputMode="numeric"
              value={novoCnpj}
              onChange={(e) => setNovoCnpj(e.target.value)}
              placeholder="00.000.000/0000-00"
              className="campo"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-gray-700">
              Nome <span className="font-normal text-gray-400">(opcional)</span>
            </label>
            <input
              type="text"
              value={novoNome}
              onChange={(e) => setNovoNome(e.target.value)}
              placeholder="Nome do fornecedor"
              className="campo"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-gray-700">
              Destinatário
            </label>
            <select
              value={novoDestinatario}
              onChange={(e) => setNovoDestinatario(e.target.value)}
              className="campo"
            >
              <option value="">Sem destinatário definido</option>
              {gestores.map((g) => (
                <option key={g.id} value={g.id}>
                  {rotuloDestinatario(g)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <button type="submit" disabled={adicionando} className="btn-primary px-6">
            {adicionando ? 'Salvando…' : 'Adicionar'}
          </button>
        </div>
      </form>

      {erro && (
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {erro}
        </div>
      )}

      {/* Lista */}
      {carregando ? (
        <div className="card p-6">
          <div className="skeleton h-5 w-40" />
          <div className="mt-4 space-y-3">
            <div className="skeleton h-12 w-full" />
            <div className="skeleton h-12 w-full" />
          </div>
        </div>
      ) : fornecedores.length === 0 ? (
        <div className="card p-10 text-center">
          <p className="text-sm text-gray-500">
            Nenhum fornecedor no histórico ainda. Eles aparecem aqui conforme
            você cadastra notas — ou adicione um acima.
          </p>
        </div>
      ) : (
        <div className="card divide-y divide-gray-100 overflow-hidden">
          {fornecedores.map((f) => (
            <div
              key={f.id}
              className="flex flex-wrap items-center gap-4 p-4 sm:flex-nowrap"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-gray-900">
                  {f.nome ?? '(sem nome)'}
                </p>
                <p className="font-mono text-xs text-gray-500">{formatarCnpj(f.cnpj)}</p>
              </div>
              <select
                value={f.destinatario_id ?? ''}
                disabled={salvandoId === f.id}
                onChange={(e) => trocarDestinatario(f, e.target.value)}
                className="campo h-10 w-full sm:w-64"
                aria-label={`Destinatário de ${f.nome ?? f.cnpj}`}
              >
                <option value="">Sem destinatário</option>
                {gestores.map((g) => (
                  <option key={g.id} value={g.id}>
                    {rotuloDestinatario(g)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => remover(f)}
                disabled={salvandoId === f.id}
                className="shrink-0 rounded-full px-3 py-2 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50"
              >
                Remover
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
