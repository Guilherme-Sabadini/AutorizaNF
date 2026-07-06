// Tela de Configurações (Etapa 4, seção 10 da especificação): edição dos
// dois gestores regionais — nome, WhatsApp e UFs sob responsabilidade.
// Os avisos de UF duplicada / UF sem gestor são recalculados AO VIVO conforme
// os chips são clicados, antes mesmo de salvar.
import { Fragment, useEffect, useState } from 'react'
import { atualizarGestor, listarGestores, type Gestor } from '../lib/api'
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
    <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
      <div className="h-5 w-40 animate-pulse rounded-lg bg-gray-100" />
      <div className="mt-5 space-y-4">
        <div className="h-11 w-full animate-pulse rounded-2xl bg-gray-100" />
        <div className="h-11 w-full animate-pulse rounded-2xl bg-gray-100" />
        <div className="h-24 w-full animate-pulse rounded-2xl bg-gray-100" />
      </div>
    </div>
  )
}

export default function Configuracoes() {
  useTitulo('Configurações · AutorizaNF')

  const [gestores, setGestores] = useState<Gestor[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erroCarga, setErroCarga] = useState<string | null>(null)

  // rascunho editável de cada gestor (id -> campos), independente do que
  // está salvo — os avisos abaixo olham pro rascunho, não pro banco
  const [rascunhos, setRascunhos] = useState<Record<string, Rascunho>>({})
  const [salvandoId, setSalvandoId] = useState<string | null>(null)
  const [salvoId, setSalvoId] = useState<string | null>(null)
  const [erros, setErros] = useState<Record<string, string | null>>({})

  useEffect(() => {
    let ativo = true
    listarGestores()
      .then((lista) => {
        if (!ativo) return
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

  // some sozinho depois de alguns segundos
  useEffect(() => {
    if (!salvoId) return
    const timer = setTimeout(() => setSalvoId(null), 3000)
    return () => clearTimeout(timer)
  }, [salvoId])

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
      setErros((e) => ({ ...e, [gestor.id]: 'Informe o nome do gestor.' }))
      return
    }
    if (!whatsappValido(whatsapp)) {
      setErros((e) => ({
        ...e,
        [gestor.id]:
          'WhatsApp inválido: use só dígitos, começando com 55, com 10 a 15 dígitos no total (ex.: 5549999990000).',
      }))
      return
    }

    setSalvandoId(gestor.id)
    setSalvoId(null)
    setErros((e) => ({ ...e, [gestor.id]: null }))
    try {
      const atualizado = await atualizarGestor(gestor.id, {
        nome,
        whatsapp,
        ufs: rascunho.ufs,
      })
      setGestores((lista) =>
        lista.map((g) => (g.id === atualizado.id ? atualizado : g)),
      )
      setRascunhos((atual) => ({
        ...atual,
        [gestor.id]: {
          nome: atualizado.nome,
          whatsapp: atualizado.whatsapp,
          ufs: [...atualizado.ufs],
        },
      }))
      setSalvoId(gestor.id)
    } catch (e) {
      setErros((errs) => ({ ...errs, [gestor.id]: (e as Error).message }))
    } finally {
      setSalvandoId(null)
    }
  }

  // ---- Avisos ao vivo (calculados sobre os rascunhos) ----
  const listaRascunhos = gestores
    .map((g) => rascunhos[g.id])
    .filter((r): r is Rascunho => Boolean(r))

  const ufsDuplicadas = TODAS_UFS.filter(
    (uf) => listaRascunhos.filter((r) => r.ufs.includes(uf)).length >= 2,
  )
  const ufsSemGestor =
    listaRascunhos.length === 0
      ? []
      : TODAS_UFS.filter((uf) =>
          listaRascunhos.every((r) => !r.ufs.includes(uf)),
        )

  const temTelefonePlaceholder = listaRascunhos.some((r) =>
    r.whatsapp.startsWith(PREFIXO_PLACEHOLDER),
  )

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
              As UFs <strong>{ufsDuplicadas.join(', ')}</strong> estão
              atribuídas aos dois gestores — a sugestão automática vai escolher
              um deles.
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

  function cardGestor(gestor: Gestor) {
    const rascunho = rascunhos[gestor.id]
    if (!rascunho) return null

    const whatsappInvalido =
      rascunho.whatsapp.trim() !== '' && !whatsappValido(rascunho.whatsapp.trim())
    const salvando = salvandoId === gestor.id

    return (
      <div className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight text-gray-900">
            {TITULO_REGIAO[gestor.regiao] ?? gestor.nome}
          </h2>
          <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium capitalize text-blue-700">
            Região {gestor.regiao}
          </span>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor={`nome-${gestor.id}`}
              className="mb-1.5 block text-sm font-medium text-gray-700"
            >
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
            <label
              htmlFor={`whatsapp-${gestor.id}`}
              className="mb-1.5 block text-sm font-medium text-gray-700"
            >
              WhatsApp
            </label>
            <input
              id={`whatsapp-${gestor.id}`}
              type="text"
              inputMode="numeric"
              value={rascunho.whatsapp}
              onChange={(e) =>
                alterarRascunho(gestor.id, { whatsapp: e.target.value })
              }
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
            <span className="font-normal text-gray-400">
              ({rascunho.ufs.length} de 27)
            </span>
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

        {erros[gestor.id] && (
          <div className="mt-5">
            <CaixaErro>{erros[gestor.id]}</CaixaErro>
          </div>
        )}

        <div className="mt-5 flex items-center justify-end gap-3">
          {salvoId === gestor.id && (
            <span className="text-sm font-medium text-green-600">
              Alterações salvas ✓
            </span>
          )}
          <button
            type="button"
            onClick={() => salvar(gestor)}
            disabled={salvandoId !== null}
            className="rounded-full bg-blue-600 px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-300"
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
        <h1 className="text-2xl font-semibold tracking-tight text-gray-900">
          Configurações
        </h1>
        <p className="mt-1 text-sm text-gray-500">
          Nome, WhatsApp e UFs de responsabilidade de cada gestor regional.
        </p>
      </div>

      {temTelefonePlaceholder && (
        <div className="rounded-2xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Os telefones cadastrados ainda são <strong>exemplos</strong> — troque
          pelos números reais dos gestores antes de usar o sistema de verdade.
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
      ) : gestores.length === 0 && !erroCarga ? (
        <div className="rounded-3xl bg-white p-10 text-center shadow-[0_8px_30px_rgba(0,0,0,0.06)]">
          <p className="text-sm text-gray-500">
            Nenhum gestor cadastrado. Os gestores são criados pelo seed do
            banco — fale com o suporte técnico.
          </p>
        </div>
      ) : (
        gestores.map((gestor, i) => (
          <Fragment key={gestor.id}>
            {/* Avisos ao vivo ficam ENTRE os dois cards */}
            {i === 1 && avisosUfs}
            {cardGestor(gestor)}
          </Fragment>
        ))
      )}

      {/* Com menos de 2 gestores os avisos aparecem no fim */}
      {!carregando && gestores.length === 1 && avisosUfs}
    </div>
  )
}
