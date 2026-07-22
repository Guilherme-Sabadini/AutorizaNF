// Itens canônicos (Etapa 7 do batch) — a tela "é a mesma peça? sim/não".
// Lista os itens canônicos (a mesma peça entre fornecedores), com busca e filtro
// "só comparáveis" (2+ fornecedores). Você pode: renomear, JUNTAR dois que são a
// mesma peça (seleciona 2+ → escolhe qual fica) e SEPARAR um produto que foi
// agrupado errado. Botão "Reconstruir" atribui canônico aos itens que faltam.
import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  listarCanonicos,
  obterCanonico,
  renomearCanonico,
  juntarCanonicos,
  separarProdutoCanonico,
  reprocessarCanonicos,
  type Canonico,
} from '../lib/api'
import { cnpj as fmtCnpj } from '../lib/formato'
import { useTitulo } from '../lib/titulo'
import { usePreferencias } from '../stores/preferencias'
import Paginador from '../components/Paginador'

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
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onClick={aoFechar}>
      <div className="card max-h-[92vh] w-full max-w-2xl overflow-y-auto p-6" onClick={(e) => e.stopPropagation()}>
        {isLoading || !canonico ? (
          <div className="skeleton h-40 rounded-2xl" />
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <label className="text-xs uppercase tracking-wide text-gray-500">Nome da peça</label>
                <input
                  className="campo mt-1 w-full"
                  value={nomeAtual}
                  onChange={(e) => setNome(e.target.value)}
                  onBlur={salvarNome}
                />
                <p className="mt-1 text-xs text-gray-500">
                  NCM {canonico.ncm ?? '—'} · unidade {canonico.unidade_canonica ?? '—'} ·{' '}
                  {canonico.n_fornecedores} fornecedor(es)
                </p>
              </div>
              <button type="button" onClick={aoFechar} className="rounded-full px-2 text-lg text-gray-400 hover:bg-gray-100">
                ✕
              </button>
            </div>

            <h3 className="mt-5 text-sm font-semibold text-gray-900">
              Produtos agrupados aqui — confira se são a MESMA peça
            </h3>
            <div className="mt-2 divide-y divide-gray-100">
              {itens.map((it) => (
                <div key={`${it.emitente_cnpj}-${it.codigo}`} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-gray-900">{it.descricao}</p>
                    <p className="truncate text-xs text-gray-500">
                      {it.fornecedor_apelido || it.fornecedor_nome || fmtCnpj(it.emitente_cnpj ?? '')} · cód {it.codigo} ·{' '}
                      {it.compras} compra(s) · {it.unidade}
                    </p>
                  </div>
                  {it.emitente_cnpj && it.codigo && (
                    <button
                      type="button"
                      onClick={() => separar(it.emitente_cnpj!, it.codigo!)}
                      className="shrink-0 rounded-full px-3 py-1 text-xs font-medium text-amber-700 hover:bg-amber-50"
                      title="Não é a mesma peça — separar num canônico novo"
                    >
                      ✂ Separar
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

export default function ItensCanonicos() {
  useTitulo('Itens canônicos · AutorizaNF')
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

  // debounce simples da busca
  useEffect(() => {
    const t = setTimeout(() => { setBuscaDeb(busca.trim()); setPagina(1) }, 400)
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
    <div className="animate-fade-in space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-gray-900">Itens canônicos</h1>
          <p className="mt-1 text-sm text-gray-500">
            A mesma peça entre fornecedores. Junte os que são iguais, separe os que o sistema
            agrupou errado — é isso que deixa a comparação de preço confiável.
          </p>
        </div>
        <button type="button" onClick={reconstruir} disabled={reprocessando} className="btn-secondary">
          {reprocessando ? 'Reconstruindo…' : '🔄 Reconstruir'}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <input
          className="campo flex-1"
          placeholder="Buscar por nome ou NCM…"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
        <label className="flex items-center gap-2 text-sm text-gray-600">
          <input type="checkbox" checked={soComparaveis} onChange={(e) => { setSoComparaveis(e.target.checked); setPagina(1) }} />
          Só comparáveis (2+ fornecedores)
        </label>
      </div>

      {/* Barra de juntar */}
      {selecionados.length >= 2 && (
        <div className="card flex flex-wrap items-center justify-between gap-3 border border-blue-200 bg-blue-50/50 p-3">
          <span className="text-sm font-medium text-blue-900">{selecionados.length} selecionados</span>
          <JuntarBar selecionados={selecionados} aoJuntar={() => { setSel(new Set()); revalidar() }} />
        </div>
      )}

      {isLoading && !data ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton h-14 rounded-2xl" />)}
        </div>
      ) : canonicos.length > 0 ? (
        <div className="card divide-y divide-gray-100 overflow-hidden p-0">
          {canonicos.map((c) => (
            <div key={c.id} className="flex items-center gap-3 px-4 py-3">
              <input type="checkbox" checked={sel.has(c.id)} onChange={() => toggle(c.id)} />
              <button type="button" onClick={() => setDetalhe(c.id)} className="min-w-0 flex-1 text-left">
                <p className="truncate font-medium text-gray-900">{c.nome}</p>
                <p className="truncate text-xs text-gray-500">
                  NCM {c.ncm ?? '—'} · {c.unidade_canonica ?? '—'} · {c.n_itens} compra(s)
                </p>
              </button>
              {c.n_fornecedores >= 2 ? (
                <span className="shrink-0 rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-medium text-green-700">
                  {c.n_fornecedores} fornecedores
                </span>
              ) : (
                <span className="shrink-0 rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-500">
                  1 fornecedor
                </span>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="card p-6 text-center text-sm text-gray-500">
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
          onPorPagina={(v) => { setPorPagina(v); setPagina(1) }}
        />
      )}

      {detalhe && <DetalheCanonico id={detalhe} aoFechar={() => setDetalhe(null)} aoMudar={revalidar} />}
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
      <button type="button" onClick={() => { setPara(selecionados[0]?.id ?? ''); setAberto(true) }} className="btn-primary">
        🔗 Juntar (são a mesma peça)
      </button>
      {aberto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setAberto(false)}>
          <div className="card w-full max-w-lg p-6" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-semibold text-gray-900">Juntar itens — qual nome FICA?</h2>
            <p className="mt-1 text-sm text-gray-500">Os outros viram o escolhido; o histórico se junta.</p>
            <div className="mt-4 space-y-2">
              {selecionados.map((c) => (
                <label key={c.id} className="flex items-center gap-2 rounded-xl border border-gray-200 p-3 text-sm">
                  <input type="radio" name="para" checked={para === c.id} onChange={() => setPara(c.id)} />
                  <span className="min-w-0 flex-1 truncate">
                    {c.nome}{' '}
                    <span className="text-xs text-gray-400">({c.n_fornecedores} forn · {c.n_itens} compras)</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="mt-5 flex gap-3">
              <button type="button" onClick={() => setAberto(false)} className="btn-secondary flex-1">Cancelar</button>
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
