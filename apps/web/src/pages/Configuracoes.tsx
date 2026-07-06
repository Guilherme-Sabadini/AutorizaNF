// Tela de Configurações (Etapa 4/5): destinatários que aprovam as notas.
// - Gestores de MANUTENÇÃO (Norte/Sul): editam nome, WhatsApp e UFs (chips).
// - Outros APROVADORES (avulsos): nome + WhatsApp, criados/removidos aqui.
// Os avisos de UF duplicada / sem gestor olham só os de manutenção, ao vivo.
import { Fragment, useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  atualizarGestor,
  criarDestinatario,
  definirPinGestor,
  excluirDestinatario,
  listarGestores,
  removerPinGestor,
  type Gestor,
} from '../lib/api'
import { useTitulo } from '../lib/titulo'

/** As 27 UFs do Brasil, em ordem alfabética de sigla */
const TODAS_UFS = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR',
  'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
]

/** Mesma validação do servidor: só dígitos, 10 a 15, começando com 55. */
function whatsappValido(valor: string): boolean {
  return /^55\d{8,13}$/.test(valor)
}

/** Telefones fictícios do seed começam com este prefixo. */
const PREFIXO_PLACEHOLDER = '5500000'

const TITULO_REGIAO: Record<string, string> = {
  norte: 'Gestor Norte',
  sul: 'Gestor Sul',
}

interface Rascunho {
  nome: string
  whatsapp: string
  ufs: string[]
}

const inputClasses =
  'h-11 w-full rounded-2xl border bg-white px-4 text-sm text-gray-800 shadow-sm outline-none placeholder:text-gray-400 focus:ring-2 focus:ring-blue-100'

function CaixaErro({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-red-100 bg-red-50 p-4 text-sm text-red-700">
      {children}
    </div>
  )
}

function SkeletonCard() {
  return (
    <div className="card p-6">
      <div className="skeleton h-5 w-40" />
      <div className="mt-5 space-y-4">
        <div className="skeleton h-11 w-full" />
        <div className="skeleton h-11 w-full" />
        <div className="skeleton h-24 w-full" />
      </div>
    </div>
  )
}

export default function Configuracoes() {
  useTitulo('Configurações · AutorizaNF')

  const [gestores, setGestores] = useState<Gestor[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erroCarga, setErroCarga] = useState<string | null>(null)

  // rascunho editável de cada gestor (id -> campos)
  const [rascunhos, setRascunhos] = useState<Record<string, Rascunho>>({})
  const [salvandoId, setSalvandoId] = useState<string | null>(null)
  const [erros, setErros] = useState<Record<string, string | null>>({})

  // form de novo aprovador avulso
  const [novoNome, setNovoNome] = useState('')
  const [novoWhatsapp, setNovoWhatsapp] = useState('')
  const [adicionando, setAdicionando] = useState(false)

  // PIN por gestor (input) e ação em curso
  const [pins, setPins] = useState<Record<string, string>>({})
  const [pinEmAcao, setPinEmAcao] = useState<string | null>(null)

  async function salvarPin(gestor: Gestor) {
    const pin = (pins[gestor.id] ?? '').trim()
    if (!/^\d{4,6}$/.test(pin)) {
      toast.error('O PIN deve ter de 4 a 6 dígitos numéricos.')
      return
    }
    setPinEmAcao(gestor.id)
    try {
      await definirPinGestor(gestor.id, pin)
      setGestores((lista) => lista.map((g) => (g.id === gestor.id ? { ...g, tem_pin: true } : g)))
      setPins((p) => ({ ...p, [gestor.id]: '' }))
      toast.success(`PIN de ${gestor.nome} definido.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPinEmAcao(null)
    }
  }

  async function removerPin(gestor: Gestor) {
    setPinEmAcao(gestor.id)
    try {
      await removerPinGestor(gestor.id)
      setGestores((lista) => lista.map((g) => (g.id === gestor.id ? { ...g, tem_pin: false } : g)))
      toast.success(`PIN de ${gestor.nome} removido.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPinEmAcao(null)
    }
  }

  function secaoPin(gestor: Gestor) {
    const emAcao = pinEmAcao === gestor.id
    return (
      <div className="mt-5 rounded-2xl bg-gray-50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-gray-700">
            PIN de aprovação{' '}
            {gestor.tem_pin ? (
              <span className="text-xs font-normal text-green-600">· definido ✓</span>
            ) : (
              <span className="text-xs font-normal text-amber-600">· ainda sem PIN</span>
            )}
          </p>
          {gestor.tem_pin && (
            <button
              type="button"
              onClick={() => removerPin(gestor)}
              disabled={emAcao}
              className="text-xs font-medium text-red-600 transition-colors hover:underline disabled:opacity-50"
            >
              Remover PIN
            </button>
          )}
        </div>
        <p className="mt-1 text-xs text-gray-400">
          Sem PIN, o link abre direto. Com PIN, o gestor digita ele pra ver e autorizar
          as notas. Passe o PIN ao gestor por um canal seguro.
        </p>
        <div className="mt-3 flex gap-2">
          <input
            type="text"
            inputMode="numeric"
            value={pins[gestor.id] ?? ''}
            onChange={(e) =>
              setPins((p) => ({ ...p, [gestor.id]: e.target.value.replace(/\D/g, '').slice(0, 6) }))
            }
            placeholder={gestor.tem_pin ? 'Novo PIN (4 a 6 dígitos)' : 'PIN (4 a 6 dígitos)'}
            className={`${inputClasses} border-gray-200 focus:border-blue-400`}
          />
          <button
            type="button"
            onClick={() => salvarPin(gestor)}
            disabled={emAcao}
            className="btn-secondary shrink-0 px-5"
          >
            {emAcao ? '…' : gestor.tem_pin ? 'Trocar' : 'Definir'}
          </button>
        </div>
      </div>
    )
  }

  function aplicarLista(lista: Gestor[]) {
    setGestores(lista)
    const iniciais: Record<string, Rascunho> = {}
    for (const gestor of lista) {
      iniciais[gestor.id] = {
        nome: gestor.nome,
        whatsapp: gestor.whatsapp,
        ufs: [...gestor.ufs],
      }
    }
    setRascunhos(iniciais)
  }

  useEffect(() => {
    let ativo = true
    listarGestores()
      .then((lista) => {
        if (ativo) aplicarLista(lista)
      })
      .catch((e: Error) => {
        if (ativo) setErroCarga(e.message)
      })
      .finally(() => {
        if (ativo) setCarregando(false)
      })
    return () => {
      ativo = false
    }
  }, [])

  function alterarRascunho(id: string, mudanca: Partial<Rascunho>) {
    setRascunhos((atual) => {
      const rascunho = atual[id]
      if (!rascunho) return atual
      return { ...atual, [id]: { ...rascunho, ...mudanca } }
    })
  }

  function alternarUf(id: string, uf: string) {
    setRascunhos((atual) => {
      const rascunho = atual[id]
      if (!rascunho) return atual
      const ufs = rascunho.ufs.includes(uf)
        ? rascunho.ufs.filter((u) => u !== uf)
        : [...rascunho.ufs, uf]
      return { ...atual, [id]: { ...rascunho, ufs } }
    })
  }

  async function salvar(gestor: Gestor) {
    const rascunho = rascunhos[gestor.id]
    if (!rascunho) return

    const nome = rascunho.nome.trim()
    const whatsapp = rascunho.whatsapp.trim()

    if (!nome) {
      setErros((e) => ({ ...e, [gestor.id]: 'Informe o nome.' }))
      return
    }
    if (!whatsappValido(whatsapp)) {
      setErros((e) => ({
        ...e,
        [gestor.id]:
          'WhatsApp inválido: use só dígitos, começando com 55, com 10 a 15 dígitos (ex.: 5549999990000).',
      }))
      return
    }

    setSalvandoId(gestor.id)
    setErros((e) => ({ ...e, [gestor.id]: null }))
    try {
      const atualizado = await atualizarGestor(gestor.id, {
        nome,
        whatsapp,
        ufs: rascunho.ufs,
      })
      setGestores((lista) => lista.map((g) => (g.id === atualizado.id ? atualizado : g)))
      setRascunhos((atual) => ({
        ...atual,
        [gestor.id]: {
          nome: atualizado.nome,
          whatsapp: atualizado.whatsapp,
          ufs: [...atualizado.ufs],
        },
      }))
      toast.success(`${atualizado.nome}: alterações salvas.`)
    } catch (e) {
      const msg = (e as Error).message
      setErros((errs) => ({ ...errs, [gestor.id]: msg }))
      toast.error(msg)
    } finally {
      setSalvandoId(null)
    }
  }

  async function adicionarAvulso(evento: React.FormEvent) {
    evento.preventDefault()
    const nome = novoNome.trim()
    const whatsapp = novoWhatsapp.trim()
    if (!nome) {
      toast.error('Informe o nome do aprovador.')
      return
    }
    if (!whatsappValido(whatsapp)) {
      toast.error('WhatsApp inválido — use 55 + DDD + número, só dígitos.')
      return
    }
    setAdicionando(true)
    try {
      const criado = await criarDestinatario({ nome, whatsapp })
      setGestores((lista) => [...lista, criado])
      setRascunhos((atual) => ({
        ...atual,
        [criado.id]: { nome: criado.nome, whatsapp: criado.whatsapp, ufs: [] },
      }))
      setNovoNome('')
      setNovoWhatsapp('')
      toast.success(`${criado.nome} adicionado.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setAdicionando(false)
    }
  }

  async function removerAvulso(gestor: Gestor) {
    setSalvandoId(gestor.id)
    try {
      await excluirDestinatario(gestor.id)
      setGestores((lista) => lista.filter((g) => g.id !== gestor.id))
      toast.success(`${gestor.nome} removido.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSalvandoId(null)
    }
  }

  const manutencao = gestores.filter((g) => g.tipo === 'manutencao')
  const avulsos = gestores.filter((g) => g.tipo === 'avulso')

  // ---- Avisos ao vivo (só os de manutenção têm UF) ----
  const rascunhosManutencao = manutencao
    .map((g) => rascunhos[g.id])
    .filter((r): r is Rascunho => Boolean(r))

  const ufsDuplicadas = TODAS_UFS.filter(
    (uf) => rascunhosManutencao.filter((r) => r.ufs.includes(uf)).length >= 2,
  )
  const ufsSemGestor =
    rascunhosManutencao.length === 0
      ? []
      : TODAS_UFS.filter((uf) => rascunhosManutencao.every((r) => !r.ufs.includes(uf)))

  const temTelefonePlaceholder = gestores.some((g) => g.whatsapp.startsWith(PREFIXO_PLACEHOLDER))

  const avisosUfs = (ufsDuplicadas.length > 0 || ufsSemGestor.length > 0) && (
    <div className="space-y-3">
      {ufsDuplicadas.length > 0 && (
        <div className="rounded-2xl border border-amber-100 bg-amber-50 p-4 text-sm text-amber-800">
          {ufsDuplicadas.length === 1 ? (
            <>
              A UF <strong>{ufsDuplicadas[0]}</strong> está atribuída aos dois
              gestores — a sugestão automática vai escolher um deles.
            </>
          ) : (
            <>
              As UFs <strong>{ufsDuplicadas.join(', ')}</strong> estão atribuídas
              aos dois gestores — a sugestão automática vai escolher um deles.
            </>
          )}
        </div>
      )}
      {ufsSemGestor.length > 0 && (
        <div className="rounded-2xl border border-gray-200 bg-gray-50 p-4 text-sm text-gray-600">
          UFs sem gestor (seleção manual no upload):{' '}
          <strong>{ufsSemGestor.join(', ')}</strong>
        </div>
      )}
    </div>
  )

  function cardManutencao(gestor: Gestor) {
    const rascunho = rascunhos[gestor.id]
    if (!rascunho) return null
    const whatsappInvalido =
      rascunho.whatsapp.trim() !== '' && !whatsappValido(rascunho.whatsapp.trim())
    const salvando = salvandoId === gestor.id

    return (
      <div className="card p-6">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight text-gray-900">
            {TITULO_REGIAO[gestor.regiao ?? ''] ?? gestor.nome}
          </h2>
          <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium capitalize text-blue-700">
            Região {gestor.regiao}
          </span>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`nome-${gestor.id}`} className="mb-1.5 block text-sm font-medium text-gray-700">
              Nome
            </label>
            <input
              id={`nome-${gestor.id}`}
              type="text"
              value={rascunho.nome}
              onChange={(e) => alterarRascunho(gestor.id, { nome: e.target.value })}
              placeholder="Nome do gestor"
              className={`${inputClasses} border-gray-200 focus:border-blue-400`}
            />
          </div>
          <div>
            <label htmlFor={`whatsapp-${gestor.id}`} className="mb-1.5 block text-sm font-medium text-gray-700">
              WhatsApp
            </label>
            <input
              id={`whatsapp-${gestor.id}`}
              type="text"
              inputMode="numeric"
              value={rascunho.whatsapp}
              onChange={(e) => alterarRascunho(gestor.id, { whatsapp: e.target.value })}
              placeholder="5549999990000"
              className={`${inputClasses} ${
                whatsappInvalido
                  ? 'border-red-300 focus:border-red-400 focus:ring-red-100'
                  : 'border-gray-200 focus:border-blue-400'
              }`}
            />
            <p className="mt-1.5 text-xs text-gray-400">
              55 + DDD + número, só dígitos (ex.: 5549999990000)
            </p>
          </div>
        </div>

        <div className="mt-5">
          <p className="mb-1.5 text-sm font-medium text-gray-700">
            UFs sob responsabilidade{' '}
            <span className="font-normal text-gray-400">({rascunho.ufs.length} de 27)</span>
          </p>
          <div className="grid grid-cols-6 gap-2 sm:grid-cols-9">
            {TODAS_UFS.map((uf) => {
              const selecionada = rascunho.ufs.includes(uf)
              return (
                <button
                  key={uf}
                  type="button"
                  onClick={() => alternarUf(gestor.id, uf)}
                  aria-pressed={selecionada}
                  aria-label={`UF ${uf}${selecionada ? ' selecionada' : ''}`}
                  className={`rounded-full border py-2 text-xs font-medium transition-colors ${
                    selecionada
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-gray-200 bg-white text-gray-600 hover:border-blue-300 hover:text-blue-700'
                  }`}
                >
                  {uf}
                </button>
              )
            })}
          </div>
        </div>

        {secaoPin(gestor)}

        {erros[gestor.id] && <div className="mt-5"><CaixaErro>{erros[gestor.id]}</CaixaErro></div>}

        <div className="mt-5 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => salvar(gestor)}
            disabled={salvandoId !== null}
            className="btn-primary px-6"
          >
            {salvando ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </div>
    )
  }

  function cardAvulso(gestor: Gestor) {
    const rascunho = rascunhos[gestor.id]
    if (!rascunho) return null
    const whatsappInvalido =
      rascunho.whatsapp.trim() !== '' && !whatsappValido(rascunho.whatsapp.trim())
    const salvando = salvandoId === gestor.id

    return (
      <div key={gestor.id} className="card p-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-gray-700">Nome</label>
            <input
              type="text"
              value={rascunho.nome}
              onChange={(e) => alterarRascunho(gestor.id, { nome: e.target.value })}
              placeholder="Nome do aprovador"
              className={`${inputClasses} border-gray-200 focus:border-blue-400`}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-gray-700">WhatsApp</label>
            <input
              type="text"
              inputMode="numeric"
              value={rascunho.whatsapp}
              onChange={(e) => alterarRascunho(gestor.id, { whatsapp: e.target.value })}
              placeholder="5549999990000"
              className={`${inputClasses} ${
                whatsappInvalido
                  ? 'border-red-300 focus:border-red-400 focus:ring-red-100'
                  : 'border-gray-200 focus:border-blue-400'
              }`}
            />
          </div>
        </div>

        {secaoPin(gestor)}

        {erros[gestor.id] && <div className="mt-4"><CaixaErro>{erros[gestor.id]}</CaixaErro></div>}

        <div className="mt-4 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => removerAvulso(gestor)}
            disabled={salvandoId !== null}
            className="rounded-full px-4 py-2 text-sm font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50"
          >
            Remover
          </button>
          <button
            type="button"
            onClick={() => salvar(gestor)}
            disabled={salvandoId !== null}
            className="btn-primary px-6"
          >
            {salvando ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-gray-900">Configurações</h1>
        <p className="mt-1 text-sm text-gray-500">
          Destinatários que aprovam as notas: gestores de manutenção (por UF) e
          outros aprovadores.
        </p>
      </div>

      {temTelefonePlaceholder && (
        <div className="rounded-2xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Alguns telefones ainda são <strong>exemplos</strong> — troque pelos
          números reais antes de usar o sistema de verdade.
        </div>
      )}

      {erroCarga && (
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {erroCarga}
        </div>
      )}

      {carregando ? (
        <>
          <SkeletonCard />
          <SkeletonCard />
        </>
      ) : (
        <>
          {/* Gestores de manutenção (por UF) */}
          <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-400">
            Gestores de manutenção
          </h2>
          {manutencao.map((gestor, i) => (
            <Fragment key={gestor.id}>
              {i === 1 && avisosUfs}
              {cardManutencao(gestor)}
            </Fragment>
          ))}
          {manutencao.length === 1 && avisosUfs}

          {/* Outros aprovadores (avulsos) */}
          <h2 className="pt-2 text-sm font-semibold uppercase tracking-wide text-gray-400">
            Outros aprovadores
          </h2>
          <p className="-mt-3 text-sm text-gray-500">
            Pessoas que aprovam notas fora do fluxo por UF (você liga um
            fornecedor a elas na tela Fornecedores).
          </p>
          {avulsos.length === 0 ? (
            <div className="card p-6 text-center text-sm text-gray-500">
              Nenhum aprovador avulso ainda. Adicione um abaixo.
            </div>
          ) : (
            avulsos.map((gestor) => cardAvulso(gestor))
          )}

          {/* Adicionar aprovador */}
          <form onSubmit={adicionarAvulso} className="card p-6">
            <h3 className="text-sm font-semibold text-gray-900">Adicionar aprovador</h3>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-gray-700">Nome</label>
                <input
                  type="text"
                  value={novoNome}
                  onChange={(e) => setNovoNome(e.target.value)}
                  placeholder="Ex.: João da Silva"
                  className={`${inputClasses} border-gray-200 focus:border-blue-400`}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-gray-700">WhatsApp</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={novoWhatsapp}
                  onChange={(e) => setNovoWhatsapp(e.target.value)}
                  placeholder="5549999990000"
                  className={`${inputClasses} border-gray-200 focus:border-blue-400`}
                />
              </div>
            </div>
            <div className="mt-4 flex justify-end">
              <button type="submit" disabled={adicionando} className="btn-primary px-6">
                {adicionando ? 'Adicionando…' : 'Adicionar'}
              </button>
            </div>
          </form>
        </>
      )}
    </div>
  )
}
