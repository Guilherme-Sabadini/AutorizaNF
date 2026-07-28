import {
  ArrowRight,
  Buildings,
  FileText,
  MagnifyingGlass,
} from '@phosphor-icons/react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { listarNotas, listarFornecedoresPagina } from '../lib/api'
import { dinheiro } from '../lib/formato'

// Item 5 — Busca global (a lupinha do cabeçalho). Abre uma paleta que:
//  - lista as ÁREAS do sistema (as que o papel do usuário pode ver, vindas do
//    Layout) pra pular pra qualquer tela;
//  - e, a partir de 2 letras, busca ao vivo NOTAS (nº/emitente/chave) e
//    FORNECEDORES (nome/apelido/CNPJ) — clicar abre o detalhe.
// Teclado: ↑/↓ navega, Enter abre o selecionado, Esc fecha.

type Area = { to: string; label: string }

type Item =
  | { tipo: 'area'; to: string; rotulo: string }
  | { tipo: 'nota'; to: string; rotulo: string; detalhe: string }
  | { tipo: 'fornecedor'; to: string; rotulo: string; detalhe: string }

const POR_TIPO = 5 // máx. de resultados por categoria (nota/fornecedor)

export default function BuscaGlobal({
  areas,
  onFechar,
}: {
  areas: Area[]
  onFechar: () => void
}) {
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [notas, setNotas] = useState<Item[]>([])
  const [fornecedores, setFornecedores] = useState<Item[]>([])
  const [carregando, setCarregando] = useState(false)
  const [sel, setSel] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const reqId = useRef(0)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const termo = q.trim()

  // Áreas casam por rótulo (sem acento/caixa)
  const normaliza = (s: string) =>
    s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const areasFiltradas: Item[] = areas
    .filter((a) => !termo || normaliza(a.label).includes(normaliza(termo)))
    .map((a) => ({ tipo: 'area', to: a.to, rotulo: a.label }))

  // Busca ao vivo (debounce 250ms) de notas + fornecedores
  useEffect(() => {
    if (termo.length < 2) {
      setNotas([])
      setFornecedores([])
      setCarregando(false)
      return
    }
    const id = ++reqId.current
    setCarregando(true)
    const timer = setTimeout(async () => {
      try {
        const [rn, rf] = await Promise.all([
          listarNotas({ busca: termo, por_pagina: POR_TIPO, pagina: 1 }),
          listarFornecedoresPagina({ busca: termo, por_pagina: POR_TIPO, pagina: 1 }),
        ])
        if (id !== reqId.current) return // resposta velha: ignora
        setNotas(
          rn.notas.map((n) => ({
            tipo: 'nota',
            to: `/notas/${n.id}`,
            rotulo: n.emitente_nome ?? 'Sem emitente',
            detalhe: [n.numero ? `nº ${n.numero}` : null, dinheiro(n.valor)]
              .filter(Boolean)
              .join(' · '),
          })),
        )
        setFornecedores(
          rf.fornecedores.map((f) => ({
            tipo: 'fornecedor',
            to: `/fornecedores/${f.id}`,
            rotulo: f.apelido || f.nome || 'Sem nome',
            detalhe: f.cnpj,
          })),
        )
      } catch {
        if (id !== reqId.current) return
        setNotas([])
        setFornecedores([])
      } finally {
        if (id === reqId.current) setCarregando(false)
      }
    }, 250)
    return () => clearTimeout(timer)
  }, [termo])

  // Lista achatada (na ordem exibida) pra navegação por teclado
  const itens: Item[] = [...areasFiltradas, ...notas, ...fornecedores]

  useEffect(() => {
    setSel(0)
  }, [q, notas.length, fornecedores.length])

  function ir(item: Item | undefined) {
    if (!item) return
    navigate(item.to)
    onFechar()
  }

  function aoTeclar(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault()
      onFechar()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSel((s) => Math.min(s + 1, itens.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSel((s) => Math.max(s - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      ir(itens[sel])
    }
  }

  // Ícone por tipo de resultado — componentes Phosphor (regra do projeto:
  // nenhum emoji na interface).
  const ICONE: Record<Item['tipo'], typeof FileText> = {
    area: ArrowRight,
    nota: FileText,
    fornecedor: Buildings,
  }

  let indiceGlobal = -1
  function Linha({ item }: { item: Item }) {
    indiceGlobal += 1
    const idx = indiceGlobal
    const ativo = idx === sel
    return (
      <button
        type="button"
        onClick={() => ir(item)}
        onMouseEnter={() => setSel(idx)}
        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
          ativo ? 'bg-blue-50' : 'hover:bg-[var(--fundo-sutil)]'
        }`}
      >
        <span aria-hidden className="text-base">
          {(() => {
            const Icone = ICONE[item.tipo]
            return <Icone size={16} className="text-[var(--texto-2)]" />
          })()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-[var(--texto)]">{item.rotulo}</span>
          {'detalhe' in item && item.detalhe && (
            <span className="block truncate text-xs text-[var(--texto-2)]">{item.detalhe}</span>
          )}
        </span>
      </button>
    )
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[var(--acao-forte)]/40 px-4 pt-[12vh] backdrop-blur-sm"
      onClick={onFechar}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-3xl bg-[var(--fundo-elevado)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-[var(--separador)] px-4">
          <span aria-hidden className="text-[var(--texto-3)]">
            <MagnifyingGlass className="inline align-[-0.15em]" /> 
          </span>
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={aoTeclar}
            placeholder="Buscar áreas, notas (nº/emitente) ou fornecedores…"
            className="w-full bg-transparent py-3.5 text-sm outline-none placeholder:text-[var(--texto-3)]"
          />
          {carregando && <span className="text-xs text-[var(--texto-3)]">buscando…</span>}
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2">
          {areasFiltradas.length > 0 && (
            <>
              <p className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-[var(--texto-3)]">
                Ir para
              </p>
              {areasFiltradas.map((item) => (
                <Linha key={`a-${item.to}`} item={item} />
              ))}
            </>
          )}

          {notas.length > 0 && (
            <>
              <p className="px-3 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-[var(--texto-3)]">
                Notas
              </p>
              {notas.map((item) => (
                <Linha key={`n-${item.to}`} item={item} />
              ))}
            </>
          )}

          {fornecedores.length > 0 && (
            <>
              <p className="px-3 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-[var(--texto-3)]">
                Fornecedores
              </p>
              {fornecedores.map((item) => (
                <Linha key={`f-${item.to}`} item={item} />
              ))}
            </>
          )}

          {itens.length === 0 && (
            <p className="px-3 py-6 text-center text-sm text-[var(--texto-2)]">
              {termo.length < 2
                ? 'Digite pra buscar notas e fornecedores.'
                : carregando
                  ? 'Buscando…'
                  : 'Nada encontrado.'}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--separador)] px-4 py-2 text-xs text-[var(--texto-3)]">
          <span>setas navegam · Enter abre · Esc fecha</span>
          <span>Ctrl+K</span>
        </div>
      </div>
    </div>
  )
}
