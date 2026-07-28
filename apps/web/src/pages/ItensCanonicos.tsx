// Itens canônicos (Etapa 7 do batch) — tudo sobre "é a mesma peça?".
// Três abas:
//   • Itens        — lista, renomeia, JUNTA/ SEPARA à mão (como sempre foi).
//   • Categorizar  — confirma em lote a categoria de cada item (a tabela nasce
//                    com 0 confirmados; é isso que alimenta "trocou antes da
//                    hora", "melhor por categoria" e "serve entre anos").
//   • Sugestões    — pares que provavelmente são a MESMA peça mas ficaram
//                    separados (o casamento automático é conservador).
import {
  ArrowsClockwise,
  Check,
  LinkSimple,
  Scissors,
  Sparkle,
  Tag,
  TrendUp,
  Warning,
  X,
} from '@phosphor-icons/react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  listarCanonicos,
  obterCanonico,
  renomearCanonico,
  juntarCanonicos,
  separarProdutoCanonico,
  reprocessarCanonicos,
  listarCategoriasPeca,
  itensParaCategorizar,
  confirmarCategoriasLote,
  sugerirCategoriasComIa,
  sugestoesJuncao,
  type Canonico,
  type ItemParaCategorizar,
  type SugestaoJuncao,
} from '../lib/api'
import { cnpj as fmtCnpj } from '../lib/formato'
import { useTitulo } from '../lib/titulo'
import { usePreferencias } from '../stores/preferencias'
import Paginador from '../components/Paginador'
import SelectBonito from '../components/SelectBonito'

type Aba = 'itens' | 'categorizar' | 'sugestoes'

export default function ItensCanonicos() {
  useTitulo('Itens canônicos · AutorizaNF')
  const [aba, setAba] = useState<Aba>('itens')

  return (
    <div className="animate-fade-in space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">Itens canônicos</h1>
        <p className="mt-1 text-sm text-[var(--texto-2)]">
          A mesma peça entre fornecedores. É aqui que a comparação de preço fica confiável: junte os
          iguais, confirme a categoria de cada um e separe o que o sistema agrupou errado.
        </p>
      </div>

      <div className="flex flex-wrap gap-1 border-b border-[var(--separador)]">
        {(
          [
            ['itens', 'Itens'],
            ['categorizar', 'Categorizar'],
            ['sugestoes', 'Sugestões de junção'],
          ] as [Aba, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setAba(id)}
            className={`-mb-px rounded-t-lg px-4 py-2 text-sm font-medium transition-colors ${
              aba === id
                ? 'border-b-2 border-blue-600 text-blue-700'
                : 'text-[var(--texto-2)] hover:text-[var(--texto)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {aba === 'itens' && <AbaItens />}
      {aba === 'categorizar' && <AbaCategorizar />}
      {aba === 'sugestoes' && <AbaSugestoes />}
    </div>
  )
}

// ===========================================================================
// ABA 1 — Itens (lista + juntar/separar/renomear + reconstruir)
// ===========================================================================
function AbaItens() {
  const qc = useQueryClient()
  const [busca, setBusca] = useState('')
  const [buscaDeb, setBuscaDeb] = useState('')
  const [soComparaveis, setSoComparaveis] = useState(false)
  const [pagina, setPagina] = useState(1)
  const porPagina = usePreferencias((s) => s.porPagina)
  const setPorPagina = usePreferencias((s) => s.setPorPagina)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [detalhe, setDetalhe] = useState<string | null>(null)
  const [reprocessando, setReprocessando] = useState(false)

  useEffect(() => {
    const t = setTimeout(() => {
      setBuscaDeb(busca.trim())
      setPagina(1)
    }, 400)
    return () => clearTimeout(t)
  }, [busca])

  const params = useMemo(
    () => ({ busca: buscaDeb, comparavel: soComparaveis, pagina, por_pagina: porPagina }),
    [buscaDeb, soComparaveis, pagina, porPagina],
  )
  const { data, isLoading } = useQuery({
    queryKey: ['canonicos', params],
    queryFn: () => listarCanonicos(params),
    placeholderData: (a) => a,
  })
  const canonicos = data?.canonicos ?? []
  const paginacao = data?.paginacao ?? null

  function revalidar() {
    void qc.invalidateQueries({ queryKey: ['canonicos'] })
  }

  function toggle(id: string) {
    setSel((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  }

  async function reconstruir() {
    setReprocessando(true)
    try {
      let restantes = Infinity
      let voltas = 0
      while (restantes > 0 && voltas < 50) {
        const r = await reprocessarCanonicos()
        restantes = r.restantes
        voltas++
      }
      toast.success('Histórico de itens reconstruído.')
      revalidar()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setReprocessando(false)
    }
  }

  const selecionados = canonicos.filter((c) => sel.has(c.id))

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <input
          className="campo flex-1"
          placeholder="Buscar por nome ou NCM…"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
        <label className="flex items-center gap-2 text-sm text-[var(--texto-medio)]">
          <input
            type="checkbox"
            checked={soComparaveis}
            onChange={(e) => {
              setSoComparaveis(e.target.checked)
              setPagina(1)
            }}
          />
          Só comparáveis (2+ fornecedores)
        </label>
        <button type="button" onClick={reconstruir} disabled={reprocessando} className="btn-secondary">
          {reprocessando ? (
            'Reconstruindo…'
          ) : (
            <>
              <ArrowsClockwise className="inline align-[-0.15em]" /> Reconstruir
            </>
          )}
        </button>
      </div>

      {selecionados.length >= 2 && (
        <div className="card flex flex-wrap items-center justify-between gap-3 border border-blue-200 bg-blue-50/50 p-3">
          <span className="text-sm font-medium text-blue-900">{selecionados.length} selecionados</span>
          <JuntarBar
            selecionados={selecionados}
            aoJuntar={() => {
              setSel(new Set())
              revalidar()
            }}
          />
        </div>
      )}

      {isLoading && !data ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="skeleton h-14 rounded-2xl" />
          ))}
        </div>
      ) : canonicos.length > 0 ? (
        <div className="card divide-y divide-[var(--separador)] overflow-hidden p-0">
          {canonicos.map((c) => (
            <div key={c.id} className="flex items-center gap-3 px-4 py-3">
              <input type="checkbox" checked={sel.has(c.id)} onChange={() => toggle(c.id)} />
              <button type="button" onClick={() => setDetalhe(c.id)} className="min-w-0 flex-1 text-left">
                <p className="truncate font-medium text-[var(--texto)]">{c.nome}</p>
                <p className="truncate text-xs text-[var(--texto-2)]">
                  NCM {c.ncm ?? '—'} · {c.unidade_canonica ?? '—'} · {c.n_itens} compra(s)
                </p>
              </button>
              {c.n_fornecedores >= 2 ? (
                <span className="shrink-0 rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-medium text-green-700">
                  {c.n_fornecedores} fornecedores
                </span>
              ) : (
                <span className="shrink-0 rounded-full bg-[var(--fundo-sutil-2)] px-2.5 py-0.5 text-xs font-medium text-[var(--texto-2)]">
                  1 fornecedor
                </span>
              )}
              <Link
                to={`/custo/item/${c.id}`}
                title="Ficha do item — série de preço, fornecedores e aplicação"
                className="shrink-0 rounded-full px-2 py-1 text-sm hover:bg-[var(--fundo-sutil-2)]"
              >
                <TrendUp size={14} className="inline align-[-0.15em]" />
              </Link>
            </div>
          ))}
        </div>
      ) : (
        <div className="card p-6 text-center text-sm text-[var(--texto-2)]">
          {buscaDeb ? 'Nenhum item canônico pra essa busca.' : 'Nenhum item canônico ainda — clique em Reconstruir.'}
        </div>
      )}

      {paginacao && (
        <Paginador
          pagina={paginacao.pagina}
          totalPaginas={paginacao.total_paginas}
          total={paginacao.total}
          onMudar={setPagina}
          rotulo={{ singular: 'item', plural: 'itens' }}
          porPagina={porPagina}
          onPorPagina={(v) => {
            setPorPagina(v)
            setPagina(1)
          }}
        />
      )}

      {detalhe && <DetalheCanonico id={detalhe} aoFechar={() => setDetalhe(null)} aoMudar={revalidar} />}
    </div>
  )
}

// ===========================================================================
// ABA 2 — Categorizar em lote
// ===========================================================================
function AbaCategorizar() {
  const qc = useQueryClient()
  const [modo, setModo] = useState<'nao_confirmados' | 'todos'>('nao_confirmados')
  const [busca, setBusca] = useState('')
  const [buscaDeb, setBuscaDeb] = useState('')
  const [pagina, setPagina] = useState(1)
  const porPagina = usePreferencias((s) => s.porPagina)
  const setPorPagina = usePreferencias((s) => s.setPorPagina)
  // Edições locais pendentes: id → categoria escolhida (antes de salvar).
  const [escolhas, setEscolhas] = useState<Record<string, string | null>>({})
  const [salvando, setSalvando] = useState(false)
  const [pensandoIa, setPensandoIa] = useState(false)

  useEffect(() => {
    const t = setTimeout(() => {
      setBuscaDeb(busca.trim())
      setPagina(1)
    }, 400)
    return () => clearTimeout(t)
  }, [busca])

  const { data: categorias } = useQuery({
    queryKey: ['categorias-peca'],
    queryFn: listarCategoriasPeca,
  })
  const params = useMemo(
    () => ({ modo, busca: buscaDeb, pagina, por_pagina: porPagina }),
    [modo, buscaDeb, pagina, porPagina],
  )
  const { data, isLoading } = useQuery({
    queryKey: ['itens-categorizar', params],
    queryFn: () => itensParaCategorizar(params),
    placeholderData: (a) => a,
  })

  const itens = data?.itens ?? []
  const paginacao = data?.paginacao ?? null
  const contadores = data?.contadores

  const opcoesCategoria = useMemo(
    () => [
      { valor: '', label: '— sem categoria —' },
      ...(categorias ?? []).map((c) => ({ valor: c.categoria, label: c.categoria })),
    ],
    [categorias],
  )

  // Categoria que vale AGORA pra um item: a escolha local, ou a confirmada, ou a sugerida.
  function categoriaAtual(it: ItemParaCategorizar): string {
    if (it.id in escolhas) return escolhas[it.id] ?? ''
    return it.categoria_confirmada ?? it.categoria_sugerida ?? ''
  }

  function escolher(id: string, categoria: string) {
    setEscolhas((e) => ({ ...e, [id]: categoria || null }))
  }

  // Pede à IA um palpite pros itens VISÍVEIS que ainda não têm categoria — cai
  // como escolha local (fica no seletor pra você revisar antes de confirmar).
  async function sugerirComIa() {
    const alvo = itens.filter((it) => !it.categoria_confirmada && !(it.id in escolhas)).map((it) => it.id)
    if (alvo.length === 0) {
      toast.info('Nada pra sugerir nesta página.')
      return
    }
    setPensandoIa(true)
    try {
      const r = await sugerirCategoriasComIa(alvo)
      const n = Object.keys(r.sugestoes).length
      if (n === 0) {
        toast.info('A IA não teve certeza de nenhum destes. Categorize à mão.')
      } else {
        setEscolhas((e) => ({ ...e, ...r.sugestoes }))
        toast.success(`IA sugeriu ${n} de ${r.analisados}. Revise e confirme.`)
      }
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPensandoIa(false)
    }
  }

  // Marca TODAS as sugestões visíveis pra confirmar como estão (sem trocar nada).
  function aceitarSugestoesVisiveis() {
    setEscolhas((e) => {
      const n = { ...e }
      for (const it of itens) {
        if (!(it.id in n) && !it.categoria_confirmada && it.categoria_sugerida) {
          n[it.id] = it.categoria_sugerida
        }
      }
      return n
    })
    toast.info('Sugestões marcadas. Confira e clique em Confirmar.')
  }

  // O que será enviado: só os itens visíveis que TÊM uma categoria pra gravar e
  // que MUDAM algo (ou é escolha local, ou é uma sugestão nova sendo aceita).
  const paraConfirmar = itens
    .map((it) => {
      const atual = categoriaAtual(it) || null
      const jaConfirmada = it.categoria_confirmada
      if (atual === jaConfirmada) return null // nada mudou
      if (atual === null && jaConfirmada === null) return null
      return { id: it.id, categoria: atual }
    })
    .filter((x): x is { id: string; categoria: string | null } => x !== null)

  async function confirmar() {
    if (paraConfirmar.length === 0) return
    setSalvando(true)
    try {
      const r = await confirmarCategoriasLote(paraConfirmar)
      toast.success(`${r.confirmados} item(ns) categorizado(s).`)
      setEscolhas({})
      void qc.invalidateQueries({ queryKey: ['itens-categorizar'] })
      // As lentes de custo dependem disso — revalida tudo.
      void qc.invalidateQueries({ queryKey: ['custo'] })
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div className="space-y-5">
      {contadores && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Contador rotulo="Total de itens" valor={contadores.total} />
          <Contador rotulo="Já confirmados" valor={contadores.confirmados} destaque="verde" />
          <Contador rotulo="Com sugestão" valor={contadores.sugeridos} destaque="azul" />
          <Contador rotulo="Sem sugestão" valor={contadores.sem_sugestao} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <input
          className="campo flex-1"
          placeholder="Buscar por nome ou NCM…"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
        <div className="w-56">
          <SelectBonito
            rotulo="Filtrar itens"
            valor={modo}
            aoMudar={(v) => {
              setModo(v as 'nao_confirmados' | 'todos')
              setPagina(1)
            }}
            opcoes={[
              { valor: 'nao_confirmados', label: 'Só os não confirmados' },
              { valor: 'todos', label: 'Todos (rever confirmados)' },
            ]}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={sugerirComIa}
            disabled={pensandoIa}
            className="btn-secondary text-sm"
            title="A IA lê a descrição e propõe a categoria — você revisa antes de confirmar"
          >
            <Sparkle className="inline align-[-0.15em]" />{' '}
            {pensandoIa ? 'IA pensando…' : 'Sugerir com IA'}
          </button>
          <button type="button" onClick={aceitarSugestoesVisiveis} className="btn-secondary text-sm">
            <Tag className="inline align-[-0.15em]" /> Marcar as sugestões desta página
          </button>
        </div>
        <button
          type="button"
          onClick={confirmar}
          disabled={salvando || paraConfirmar.length === 0}
          className="btn-primary"
        >
          <Check className="inline align-[-0.15em]" />{' '}
          {salvando
            ? 'Confirmando…'
            : paraConfirmar.length > 0
              ? `Confirmar ${paraConfirmar.length} item(ns)`
              : 'Nada pra confirmar'}
        </button>
      </div>

      {isLoading && !data ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="skeleton h-16 rounded-2xl" />
          ))}
        </div>
      ) : itens.length > 0 ? (
        <div className="card divide-y divide-[var(--separador)] overflow-hidden p-0">
          {itens.map((it) => {
            const atual = categoriaAtual(it)
            const mexido = it.id in escolhas
            const ehSugestao = !it.categoria_confirmada && !mexido && !!it.categoria_sugerida
            return (
              <div key={it.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-[var(--texto)]">{it.nome}</p>
                  <p className="truncate text-xs text-[var(--texto-2)]">
                    NCM {it.ncm ?? '—'} · {it.unidade ?? '—'} · {it.n_itens} compra(s)
                    {it.n_fornecedores >= 2 && (
                      <span className="ml-1 text-green-700">· {it.n_fornecedores} fornecedores</span>
                    )}
                  </p>
                </div>
                {it.categoria_confirmada && !mexido && (
                  <span className="shrink-0 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700">
                    <Check size={11} className="inline align-[-0.1em]" /> confirmada
                  </span>
                )}
                {ehSugestao && (
                  <span className="shrink-0 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-700">
                    sugestão
                  </span>
                )}
                {!it.categoria_confirmada && !it.categoria_sugerida && !mexido && (
                  <span className="shrink-0 rounded-full bg-[var(--fundo-sutil-2)] px-2 py-0.5 text-xs font-medium text-[var(--texto-2)]">
                    sem palpite
                  </span>
                )}
                <div className="w-44 shrink-0">
                  <SelectBonito
                    rotulo={`Categoria de ${it.nome}`}
                    valor={atual}
                    aoMudar={(v) => escolher(it.id, v)}
                    opcoes={opcoesCategoria}
                  />
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="card p-6 text-center text-sm text-[var(--texto-2)]">
          {modo === 'nao_confirmados'
            ? 'Tudo categorizado neste filtro. Troque pra "Todos" pra revisar.'
            : 'Nenhum item pra essa busca.'}
        </div>
      )}

      {paginacao && (
        <Paginador
          pagina={paginacao.pagina}
          totalPaginas={paginacao.total_paginas}
          total={paginacao.total}
          onMudar={setPagina}
          rotulo={{ singular: 'item', plural: 'itens' }}
          porPagina={porPagina}
          onPorPagina={(v) => {
            setPorPagina(v)
            setPagina(1)
          }}
        />
      )}
    </div>
  )
}

function Contador({
  rotulo,
  valor,
  destaque,
}: {
  rotulo: string
  valor: number
  destaque?: 'verde' | 'azul'
}) {
  const cor =
    destaque === 'verde' ? 'text-green-700' : destaque === 'azul' ? 'text-blue-700' : 'text-[var(--texto)]'
  return (
    <div className="card p-3">
      <p className="text-xs text-[var(--texto-2)]">{rotulo}</p>
      <p className={`text-xl font-semibold ${cor}`}>{valor}</p>
    </div>
  )
}

// ===========================================================================
// ABA 3 — Sugestões de junção
// ===========================================================================
function AbaSugestoes() {
  const qc = useQueryClient()
  const [soAlta, setSoAlta] = useState(false)
  const [pagina, setPagina] = useState(1)
  const porPagina = usePreferencias((s) => s.porPagina)

  const params = useMemo(
    () => ({ confianca: soAlta ? ('alta' as const) : undefined, pagina, por_pagina: porPagina }),
    [soAlta, pagina, porPagina],
  )
  const { data, isLoading } = useQuery({
    queryKey: ['sugestoes-juncao', params],
    queryFn: () => sugestoesJuncao(params),
    placeholderData: (a) => a,
  })
  const sugestoes = data?.sugestoes ?? []
  const paginacao = data?.paginacao ?? null
  const contadores = data?.contadores

  function revalidar() {
    void qc.invalidateQueries({ queryKey: ['sugestoes-juncao'] })
    void qc.invalidateQueries({ queryKey: ['canonicos'] })
    void qc.invalidateQueries({ queryKey: ['custo'] })
  }

  return (
    <div className="space-y-5">
      <p className="text-sm text-[var(--texto-2)]">
        Prováveis <strong>mesmas peças</strong> que ficaram em cadastros separados. O sistema não junta
        sozinho — você confirma. Juntar traz esses itens pra comparação de preço entre fornecedores.
      </p>

      {contadores && (
        <div className="flex flex-wrap items-center gap-4">
          <span className="text-sm text-[var(--texto-medio)]">
            {contadores.total} sugestão(ões) · {contadores.alta} alta confiança · {contadores.media} média
          </span>
          <label className="flex items-center gap-2 text-sm text-[var(--texto-medio)]">
            <input
              type="checkbox"
              checked={soAlta}
              onChange={(e) => {
                setSoAlta(e.target.checked)
                setPagina(1)
              }}
            />
            Só alta confiança
          </label>
        </div>
      )}

      {isLoading && !data ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="skeleton h-28 rounded-2xl" />
          ))}
        </div>
      ) : sugestoes.length > 0 ? (
        <div className="space-y-3">
          {sugestoes.map((s, i) => (
            <CardSugestao key={i} s={s} aoJuntar={revalidar} />
          ))}
        </div>
      ) : (
        <div className="card p-6 text-center text-sm text-[var(--texto-2)]">
          Nenhuma sugestão agora — o que dava pra casar automaticamente já foi casado. Novas notas
          podem trazer mais.
        </div>
      )}

      {paginacao && paginacao.total_paginas > 1 && (
        <Paginador
          pagina={paginacao.pagina}
          totalPaginas={paginacao.total_paginas}
          total={paginacao.total}
          onMudar={setPagina}
          rotulo={{ singular: 'sugestão', plural: 'sugestões' }}
          porPagina={porPagina}
        />
      )}
    </div>
  )
}

function CardSugestao({ s, aoJuntar }: { s: SugestaoJuncao; aoJuntar: () => void }) {
  const [para, setPara] = useState(s.itens[0]?.id ?? '')
  const [juntando, setJuntando] = useState(false)
  const [feito, setFeito] = useState(false)

  async function confirmar() {
    const de = s.itens.map((i) => i.id).filter((id) => id !== para)
    if (!para || de.length === 0) return
    setJuntando(true)
    try {
      await juntarCanonicos(para, de)
      toast.success('Itens juntados.')
      setFeito(true)
      aoJuntar()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setJuntando(false)
    }
  }

  if (feito) {
    return (
      <div className="card border border-green-200 bg-green-50/50 p-4 text-sm text-green-800">
        <Check className="inline align-[-0.15em]" /> Juntado.
      </div>
    )
  }

  return (
    <div
      className={`card p-4 ${
        s.confianca === 'alta' ? 'border border-green-200' : 'border border-amber-200'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            s.confianca === 'alta' ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-800'
          }`}
        >
          {s.confianca === 'alta' ? (
            <Check size={12} weight="bold" />
          ) : (
            <Warning size={12} weight="fill" />
          )}
          {s.confianca === 'alta' ? 'Alta confiança' : 'Confira antes'}
        </span>
        <span className="text-xs text-[var(--texto-2)]">
          juntar passa a comparar {s.empresas_apos} empresas
        </span>
      </div>
      <p className="mt-2 text-sm text-[var(--texto-medio)]">{s.motivo}</p>

      <div className="mt-3 space-y-1.5">
        {s.itens.map((it) => (
          <label
            key={it.id}
            className="flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--separador)] px-3 py-2 text-sm"
          >
            <input type="radio" name={`para-${s.itens[0]?.id}`} checked={para === it.id} onChange={() => setPara(it.id)} />
            <span className="min-w-0 flex-1 truncate">
              {it.nome}
              <span className="ml-1 text-xs text-[var(--texto-3)]">
                (NCM {it.ncm ?? '—'} · {it.compras} compra{it.compras === 1 ? '' : 's'})
              </span>
            </span>
          </label>
        ))}
      </div>
      <p className="mt-1.5 text-xs text-[var(--texto-3)]">O selecionado é o nome que FICA.</p>

      <button type="button" onClick={confirmar} disabled={juntando} className="btn-primary mt-3">
        <LinkSimple className="inline align-[-0.15em]" /> {juntando ? 'Juntando…' : 'Juntar (é a mesma peça)'}
      </button>
    </div>
  )
}

// ===========================================================================
// Detalhe de um canônico (usado pela aba Itens)
// ===========================================================================
function DetalheCanonico({ id, aoFechar, aoMudar }: { id: string; aoFechar: () => void; aoMudar: () => void }) {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: ['canonico', id], queryFn: () => obterCanonico(id) })
  const [nome, setNome] = useState('')

  const canonico = data?.canonico
  const itens = data?.itens ?? []
  const nomeAtual = nome || canonico?.nome || ''

  function revalidar() {
    void qc.invalidateQueries({ queryKey: ['canonico', id] })
    aoMudar()
  }

  async function salvarNome() {
    if (!canonico || !nomeAtual.trim() || nomeAtual === canonico.nome) return
    try {
      await renomearCanonico(id, { nome: nomeAtual.trim() })
      toast.success('Nome atualizado.')
      aoMudar()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  async function separar(cnpj: string, codigo: string) {
    if (!confirm('Separar esse produto num item canônico novo?')) return
    try {
      await separarProdutoCanonico(id, cnpj, codigo)
      toast.success('Separado.')
      revalidar()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
      onClick={aoFechar}
    >
      <div className="card max-h-[92vh] w-full max-w-2xl overflow-y-auto p-6" onClick={(e) => e.stopPropagation()}>
        {isLoading || !canonico ? (
          <div className="skeleton h-40 rounded-2xl" />
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <label className="text-xs uppercase tracking-wide text-[var(--texto-2)]">Nome da peça</label>
                <input
                  className="campo mt-1 w-full"
                  value={nomeAtual}
                  onChange={(e) => setNome(e.target.value)}
                  onBlur={salvarNome}
                />
                <p className="mt-1 text-xs text-[var(--texto-2)]">
                  NCM {canonico.ncm ?? '—'} · unidade {canonico.unidade_canonica ?? '—'} ·{' '}
                  {canonico.n_fornecedores} fornecedor(es)
                </p>
              </div>
              <button
                type="button"
                onClick={aoFechar}
                className="rounded-full px-2 text-lg text-[var(--texto-3)] hover:bg-[var(--fundo-sutil-2)]"
              >
                <X className="inline align-[-0.15em]" />
              </button>
            </div>

            <h3 className="mt-5 text-sm font-semibold text-[var(--texto)]">
              Produtos agrupados aqui — confira se são a MESMA peça
            </h3>
            <div className="mt-2 divide-y divide-[var(--separador)]">
              {itens.map((it) => (
                <div key={`${it.emitente_cnpj}-${it.codigo}`} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[var(--texto)]">{it.descricao}</p>
                    <p className="truncate text-xs text-[var(--texto-2)]">
                      {it.fornecedor_apelido || it.fornecedor_nome || fmtCnpj(it.emitente_cnpj ?? '')} · cód{' '}
                      {it.codigo} · {it.compras} compra(s) · {it.unidade}
                    </p>
                  </div>
                  {it.emitente_cnpj && it.codigo && (
                    <button
                      type="button"
                      onClick={() => separar(it.emitente_cnpj!, it.codigo!)}
                      className="shrink-0 rounded-full px-3 py-1 text-xs font-medium text-amber-700 hover:bg-amber-50"
                      title="Não é a mesma peça — separar num canônico novo"
                    >
                      <Scissors className="inline align-[-0.15em]" /> Separar
                    </button>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function JuntarBar({ selecionados, aoJuntar }: { selecionados: Canonico[]; aoJuntar: () => void }) {
  const [aberto, setAberto] = useState(false)
  const [para, setPara] = useState(selecionados[0]?.id ?? '')
  const [juntando, setJuntando] = useState(false)

  async function confirmar() {
    const de = selecionados.map((c) => c.id).filter((id) => id !== para)
    if (!para || de.length === 0) return
    setJuntando(true)
    try {
      await juntarCanonicos(para, de)
      toast.success('Itens juntados.')
      setAberto(false)
      aoJuntar()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setJuntando(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setPara(selecionados[0]?.id ?? '')
          setAberto(true)
        }}
        className="btn-primary"
      >
        <LinkSimple className="inline align-[-0.15em]" /> Juntar (são a mesma peça)
      </button>
      {aberto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setAberto(false)}>
          <div className="card w-full max-w-lg p-6" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-semibold text-[var(--texto)]">Juntar itens — qual nome FICA?</h2>
            <p className="mt-1 text-sm text-[var(--texto-2)]">Os outros viram o escolhido; o histórico se junta.</p>
            <div className="mt-4 space-y-2">
              {selecionados.map((c) => (
                <label key={c.id} className="flex items-center gap-2 rounded-xl border border-[var(--separador)] p-3 text-sm">
                  <input type="radio" name="para" checked={para === c.id} onChange={() => setPara(c.id)} />
                  <span className="min-w-0 flex-1 truncate">
                    {c.nome}{' '}
                    <span className="text-xs text-[var(--texto-3)]">
                      ({c.n_fornecedores} forn · {c.n_itens} compras)
                    </span>
                  </span>
                </label>
              ))}
            </div>
            <div className="mt-5 flex gap-3">
              <button type="button" onClick={() => setAberto(false)} className="btn-secondary flex-1">
                Cancelar
              </button>
              <button type="button" onClick={confirmar} disabled={juntando} className="btn-primary flex-1">
                {juntando ? 'Juntando…' : 'Juntar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
