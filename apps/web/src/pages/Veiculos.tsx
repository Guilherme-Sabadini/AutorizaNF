// Cadastro de VEÍCULOS (a frota da empresa) — a fonte da verdade em que o custo
// por veículo se pendura. Lista com busca + contadores, adicionar/editar e
// ativar/desativar. Clicar numa placa abre a ficha (/veiculos/:id). Importada
// da planilha "Controle de Licenciamento".
import {
  LinkSimple,
  Plus,
  X,
} from '@phosphor-icons/react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import type { Veiculo } from '../lib/api'
import {
  useVeiculos,
  useAtivarVeiculo,
  useExcluirVeiculo,
  useModelosFrota,
  useUnificarModelos,
} from '../hooks/queries'
import { useTitulo } from '../lib/titulo'
import { usePreferencias } from '../stores/preferencias'
import Paginador from '../components/Paginador'
import ModalVeiculo from '../components/ModalVeiculo'

// Unificar MODELOS (0058): "FH 460" e "FH460 4X2" são o mesmo caminhão — aqui
// o admin marca as grafias e dá um nome só. A lente por modelo do Custo, a
// aplicação de peça e a ficha do item passam a agrupar de verdade.
function UnificarModelos() {
  const [aberto, setAberto] = useState(false)
  const { data: modelos, isLoading } = useModelosFrota(aberto)
  const unificar = useUnificarModelos()
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [nome, setNome] = useState('')

  function toggle(m: string) {
    setSel((s) => {
      const novo = new Set(s)
      if (novo.has(m)) novo.delete(m)
      else {
        novo.add(m)
        if (!nome.trim()) setNome(m)
      }
      return novo
    })
  }

  async function confirmar() {
    const de = [...sel]
    if (de.length < 1 || !nome.trim()) return
    const pergunta =
      de.length === 1
        ? `Renomear "${de[0]}" pra "${nome.trim().toUpperCase()}"?`
        : `Unificar ${de.length} modelos como "${nome.trim().toUpperCase()}"?`
    if (!confirm(pergunta)) return
    try {
      const r = await unificar.mutateAsync({ de, para: nome.trim() })
      toast.success(`${r.veiculos} veículo(s) agora são "${r.para}".`)
      setSel(new Set())
      setNome('')
    } catch (e) {
      toast.error((e as Error).message || 'Não consegui unificar.')
    }
  }

  return (
    <div className="card p-5">
      <button type="button" onClick={() => setAberto((v) => !v)} className="flex w-full items-center justify-between text-left">
        <div>
          <p className="text-sm font-semibold text-[var(--texto)]"><LinkSimple size={14} className="inline align-[-0.15em]" /> Unificar modelos</p>
          <p className="mt-0.5 text-xs text-[var(--texto-2)]">
            A planilha escreve o mesmo modelo de vários jeitos ("FH 460" vs "FH460 4X2") e isso
            fatia a comparação por modelo. Marque as grafias que são o MESMO veículo e dê um nome só.
          </p>
        </div>
        <span className="ml-3 shrink-0 text-[var(--texto-2)]">{aberto ? '' : ''}</span>
      </button>

      {aberto && (
        <div className="mt-4 space-y-3">
          {isLoading && <div className="skeleton h-24 rounded-2xl" />}
          {!isLoading && (modelos ?? []).length === 0 && (
            <p className="text-sm text-[var(--texto-2)]">Nenhum modelo na frota ainda.</p>
          )}
          {!isLoading && (modelos ?? []).length > 0 && (
            <>
              <div className="max-h-80 space-y-1 overflow-y-auto pr-1">
                {(modelos ?? []).map((m) => (
                  <label
                    key={m.modelo}
                    className={`flex cursor-pointer items-center gap-3 rounded-2xl px-3 py-2 text-sm transition-colors ${
                      sel.has(m.modelo) ? 'bg-blue-50' : 'hover:bg-[var(--fundo-sutil)]'
                    }`}
                  >
                    <input type="checkbox" checked={sel.has(m.modelo)} onChange={() => toggle(m.modelo)} />
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{m.modelo}</span>
                      {m.unificado && (
                        <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-700">unificado</span>
                      )}
                      {m.grafias.length > 1 && (
                        <span className="block truncate text-xs text-[var(--texto-2)]">
                          grafias: {m.grafias.map((g) => g.grafia).join(' · ')}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-xs text-[var(--texto-2)]">
                      {m.veiculos} veíc.{m.tipos.length ? ` · ${m.tipos.join('/')}` : ''}
                    </span>
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  className="campo max-w-xs"
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                  placeholder="Nome do modelo unificado"
                  maxLength={80}
                />
                <button
                  type="button"
                  onClick={confirmar}
                  disabled={sel.size < 1 || !nome.trim() || unificar.isPending}
                  className="min-h-[44px] rounded-full bg-blue-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
                >
                  {unificar.isPending
                    ? 'Unificando…'
                    : sel.size === 1
                      ? 'Renomear o grupo'
                      : `Unificar ${sel.size || ''} selecionados`}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function Tile({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div className="card p-4">
      <p className="text-xs uppercase tracking-wide text-[var(--texto-2)]">{rotulo}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight text-[var(--texto)]">{valor}</p>
    </div>
  )
}

export default function Veiculos() {
  useTitulo('Veículos · AutorizaNF')
  const [busca, setBusca] = useState('')
  const [pagina, setPagina] = useState(1)
  const [modal, setModal] = useState<{ aberto: boolean; editando: Veiculo | null }>({
    aberto: false,
    editando: null,
  })

  const porPagina = usePreferencias((s) => s.porPagina)
  const setPorPagina = usePreferencias((s) => s.setPorPagina)
  const params = useMemo(
    () => ({ busca: busca.trim(), pagina, por_pagina: porPagina }),
    [busca, pagina, porPagina],
  )
  const { data, isLoading } = useVeiculos(params)
  const ativar = useAtivarVeiculo()
  const excluir = useExcluirVeiculo()

  const veiculos = data?.veiculos ?? []
  const cont = data?.contadores
  const pag = data?.paginacao

  async function alternarAtivo(v: Veiculo) {
    try {
      await ativar.mutateAsync({ id: v.id, ativo: v.ativo !== 1 })
    } catch (e) {
      toast.error((e as Error).message || 'Não consegui alterar.')
    }
  }

  async function remover(v: Veiculo) {
    if (!confirm(`Excluir o veículo ${v.placa} do cadastro?`)) return
    try {
      await excluir.mutateAsync(v.id)
      toast.success('Veículo excluído.')
    } catch (e) {
      toast.error((e as Error).message || 'Não consegui excluir.')
    }
  }

  return (
    <div className="animate-fade-in space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">Veículos</h1>
          <p className="mt-1 text-sm text-[var(--texto-2)]">
            A frota da empresa — a base do custo por veículo. Clique numa placa pra ver a ficha.
          </p>
        </div>
        <button type="button" onClick={() => setModal({ aberto: true, editando: null })} className="btn-primary">
          <Plus size={13} className="inline align-[-0.15em]" /> Novo veículo
        </button>
      </div>

      {/* Contadores */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {cont ? (
          <>
            <Tile rotulo="Total" valor={String(cont.total)} />
            <Tile rotulo="Ativos" valor={String(cont.ativos)} />
            <Tile rotulo="Cavalos" valor={String(cont.cavalos)} />
            <Tile rotulo="Carretas" valor={String(cont.carretas)} />
          </>
        ) : (
          Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-20 rounded-3xl" />)
        )}
      </div>

      <UnificarModelos />

      {/* Busca */}
      <input
        className="campo"
        value={busca}
        onChange={(e) => {
          setBusca(e.target.value)
          setPagina(1)
        }}
        placeholder="Buscar por placa, renavam, marca ou cidade…"
      />

      {/* Lista */}
      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton h-14 rounded-2xl" />)}
        </div>
      ) : veiculos.length > 0 ? (
        <div className="card divide-y divide-[var(--separador)] overflow-hidden p-0">
          {veiculos.map((v) => (
            <div
              key={v.id}
              className={`flex items-center gap-1 px-2 py-1.5 ${v.ativo !== 1 ? 'opacity-55' : ''}`}
            >
              <Link
                to={`/veiculos/${v.id}`}
                className="min-w-0 flex-1 rounded-2xl px-2 py-1.5 transition-colors hover:bg-blue-50/60"
              >
                <p className="font-mono font-semibold tracking-wide text-[var(--texto)]">
                  {v.placa}
                  {v.ativo !== 1 && (
                    <span className="ml-2 rounded-full bg-[var(--fundo-sutil-2)] px-2 py-0.5 font-sans text-xs font-medium text-[var(--texto-2)]">
                      inativo
                    </span>
                  )}
                </p>
                <p className="truncate text-xs text-[var(--texto-2)]">
                  {[v.marca_modelo, v.tipo, v.ano_modelo, v.cidade].filter(Boolean).join(' · ') ||
                    'sem outros dados'}
                </p>
              </Link>
              <button
                type="button"
                onClick={() => setModal({ aberto: true, editando: v })}
                className="shrink-0 rounded-full px-3 py-1.5 text-sm font-medium text-blue-700 hover:bg-blue-50"
              >
                Editar
              </button>
              <button
                type="button"
                onClick={() => alternarAtivo(v)}
                className="shrink-0 rounded-full px-3 py-1.5 text-sm font-medium text-[var(--texto-2)] hover:bg-[var(--fundo-sutil-2)]"
              >
                {v.ativo === 1 ? 'Desativar' : 'Ativar'}
              </button>
              <button
                type="button"
                onClick={() => remover(v)}
                className="shrink-0 rounded-full px-2 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50"
                title="Excluir"
              >
                <X className="inline align-[-0.15em]" /> 
              </button>
              <Link
                to={`/veiculos/${v.id}`}
                title="Ver a ficha do veículo"
                aria-label={`Ver a ficha de ${v.placa}`}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xl leading-none text-[var(--texto-3)] transition-colors hover:bg-blue-50 hover:text-blue-600"
              >
                ›
              </Link>
            </div>
          ))}
        </div>
      ) : (
        <div className="card p-6 text-center text-sm text-[var(--texto-2)]">
          {busca ? 'Nenhum veículo encontrado pra essa busca.' : 'Nenhum veículo cadastrado ainda.'}
        </div>
      )}

      {pag && (
        <Paginador
          pagina={pag.pagina}
          totalPaginas={pag.total_paginas}
          total={pag.total}
          onMudar={setPagina}
          rotulo={{ singular: 'veículo', plural: 'veículos' }}
          porPagina={porPagina}
          onPorPagina={(v) => {
            setPorPagina(v)
            setPagina(1)
          }}
        />
      )}

      {modal.aberto && (
        <ModalVeiculo editando={modal.editando} aoFechar={() => setModal({ aberto: false, editando: null })} />
      )}
    </div>
  )
}
