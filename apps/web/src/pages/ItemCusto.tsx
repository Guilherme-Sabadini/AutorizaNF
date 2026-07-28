// PÁGINA DO ITEM (reforma do Custo, Fase 3): cada peça é um ativo com ficha
// própria — série de preço tipo "cotação de ação", comparação por fornecedor,
// em quais modelos/placas já foi aplicada e os apelidos que cada fornecedor
// usa (auditável: dá pra ver o que foi fundido e desfazer na tela Itens).
import { Link, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  Barcode,
  Receipt,
  SealCheck,
  Storefront,
  Tag,
  TrendUp,
  Truck,
} from '@phosphor-icons/react'
import { useItemCusto } from '../hooks/queries'
import { GraficoLinhaMeses } from '../components/GraficosCusto'

function reais(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function dataCurta(iso: string): string {
  const [ano, mes, dia] = iso.slice(0, 10).split('-')
  return `${dia}/${mes}/${ano?.slice(2)}`
}

export default function ItemCusto() {
  const { id } = useParams<{ id: string }>()
  const { data, isLoading, isError } = useItemCusto(id)

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="card p-6"><div className="skeleton h-6 w-72" /></div>
        <div className="card p-6"><div className="skeleton h-40 w-full" /></div>
      </div>
    )
  }
  if (isError || !data) {
    return (
      <div className="card p-6 text-sm text-red-700">
        Item não encontrado.{' '}
        <Link to="/itens-canonicos" className="underline">Voltar pra lista de itens</Link>
      </div>
    )
  }

  const { canonico, identidade, resumo, serie, compras, fornecedores, modelos, apelidos } = data

  return (
    <div className="space-y-5">
      {/* Cabeçalho */}
      <div className="card p-6">
        <Link to="/itens-canonicos" className="inline-flex items-center gap-1 text-sm text-[var(--texto-2)] hover:underline">
          <ArrowLeft size={16} /> Itens
        </Link>
        <h1 className="mt-2 text-xl font-bold">{canonico.nome}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          {canonico.ncm && (
            <span className="rounded-full bg-gray-100 px-2.5 py-1">NCM {canonico.ncm}</span>
          )}
          {resumo.unidade && (
            <span className="rounded-full bg-gray-100 px-2.5 py-1">por {resumo.unidade}</span>
          )}
          {canonico.categoria_peca && (
            <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-1 text-blue-800">
              <Tag size={12} /> {canonico.categoria_peca}
            </span>
          )}
          {identidade.gtins.length > 0 && (
            <span
              className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-emerald-800"
              title={`Código de barras validado: ${identidade.gtins.join(', ')} — identidade nível ouro entre fornecedores`}
            >
              <Barcode size={12} /> GTIN {identidade.gtins[0]}
            </span>
          )}
          {identidade.confirmada && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-emerald-800">
              <SealCheck size={12} /> identidade confirmada
            </span>
          )}
        </div>
      </div>

      {/* Placar de preço */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="card p-4">
          <p className="text-xs uppercase tracking-wide text-[var(--texto-2)]">Mediana</p>
          <p className="mt-1 text-lg font-bold tabular-nums">{reais(resumo.mediana)}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs uppercase tracking-wide text-[var(--texto-2)]">Mín · Máx</p>
          <p className="mt-1 text-lg font-bold tabular-nums">{reais(resumo.minimo)} · {reais(resumo.maximo)}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs uppercase tracking-wide text-[var(--texto-2)]">Última compra</p>
          <p className="mt-1 text-lg font-bold tabular-nums">
            {resumo.ultima ? `${reais(resumo.ultima.preco)}` : '—'}
          </p>
          {resumo.ultima && (
            <p className="text-xs text-[var(--texto-2)]">{dataCurta(resumo.ultima.data)}</p>
          )}
        </div>
        <div className="card p-4">
          <p className="text-xs uppercase tracking-wide text-[var(--texto-2)]">Compras</p>
          <p className="mt-1 text-lg font-bold tabular-nums">{resumo.compras}</p>
          {(resumo.fora_da_unidade > 0 || resumo.sem_preco > 0) && (
            <p className="text-xs text-amber-600">
              {resumo.fora_da_unidade > 0 && `${resumo.fora_da_unidade} em outra unidade`}
              {resumo.fora_da_unidade > 0 && resumo.sem_preco > 0 && ' · '}
              {resumo.sem_preco > 0 && `${resumo.sem_preco} sem preço`}
            </p>
          )}
        </div>
      </div>

      {/* Série de preço */}
      <div className="card p-6">
        <p className="text-sm font-semibold"><TrendUp size={14} className="inline align-[-0.15em]" /> Preço mês a mês (mediana{resumo.unidade ? ` por ${resumo.unidade}` : ''})</p>
        <div className="mt-3">
          <GraficoLinhaMeses serie={serie} />
        </div>
      </div>

      {/* Por fornecedor */}
      <div className="card p-6">
        <p className="text-sm font-semibold"><Storefront size={14} className="inline align-[-0.15em]" /> Por fornecedor (do mais barato ao mais caro)</p>
        {fornecedores.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--texto-2)]">Sem compras com preço nesta unidade.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-[var(--texto-2)]">
                  <th className="pb-2 pr-4">Fornecedor</th>
                  <th className="pb-2 pr-4 text-right">Mediana</th>
                  <th className="pb-2 pr-4 text-right">vs melhor</th>
                  <th className="pb-2 pr-4 text-right">Compras</th>
                  <th className="pb-2 text-right">Última</th>
                </tr>
              </thead>
              <tbody>
                {fornecedores.map((f) => (
                  <tr key={f.raiz} className="border-t border-gray-100">
                    <td className="py-2 pr-4">{f.nome ?? f.raiz}</td>
                    <td className="py-2 pr-4 text-right tabular-nums font-medium">{reais(f.mediana)}</td>
                    <td className={`py-2 pr-4 text-right tabular-nums ${f.pct_vs_melhor > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                      {f.pct_vs_melhor > 0 ? `+${f.pct_vs_melhor}%` : 'melhor '}
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums">{f.compras}</td>
                    <td className="py-2 text-right tabular-nums">{reais(f.ultimo_preco)} · {dataCurta(f.ultima_data)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Aplicação conhecida */}
      {modelos.length > 0 && (
        <div className="card p-6">
          <p className="text-sm font-semibold"><Truck size={14} className="inline align-[-0.15em]" /> Onde essa peça já foi aplicada</p>
          <p className="mt-1 text-xs text-[var(--texto-2)]">
            Aprendido do próprio histórico (nota <ArrowRight size={13} className="inline align-[-0.15em]" /> placa <ArrowRight size={13} className="inline align-[-0.15em]" /> modelo). É a base da comparação justa
            por modelo.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {modelos.map((m) => (
              <span key={m.modelo} className="rounded-full bg-gray-100 px-3 py-1 text-xs">
                {m.modelo} <span className="text-[var(--texto-2)]">×{m.compras}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Todas as compras */}
      <div className="card p-6">
        <p className="text-sm font-semibold"><Receipt size={14} className="inline align-[-0.15em]" /> Todas as compras (mais recente primeiro)</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-[var(--texto-2)]">
                <th className="pb-2 pr-4">Data</th>
                <th className="pb-2 pr-4">Fornecedor</th>
                <th className="pb-2 pr-4 text-right">Qtd</th>
                <th className="pb-2 pr-4 text-right">Preço un.</th>
                <th className="pb-2 pr-4">Placa(s)</th>
                <th className="pb-2">Nota</th>
              </tr>
            </thead>
            <tbody>
              {compras.map((cp, i) => (
                <tr key={`${cp.nota_id}-${i}`} className="border-t border-gray-100">
                  <td className="py-2 pr-4 tabular-nums">{dataCurta(cp.data)}</td>
                  <td className="py-2 pr-4">{cp.fornecedor ?? '—'}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">
                    {cp.quantidade} {cp.unidade ?? ''}
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums font-medium">{reais(cp.preco)}</td>
                  <td className="py-2 pr-4 text-xs">{cp.placas.join(' · ') || '—'}</td>
                  <td className="py-2">
                    <Link to={`/notas/${cp.nota_id}`} className="text-xs text-[var(--marca)] underline">
                      {cp.numero ? `NF ${cp.numero}` : 'abrir'}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Apelidos */}
      <div className="card p-6">
        <p className="text-sm font-semibold"><Tag size={14} className="inline align-[-0.15em]" /> Como cada fornecedor escreve o nome</p>
        <p className="mt-1 text-xs text-[var(--texto-2)]">
          As descrições cruas que apontam pra este item — dá pra auditar o que foi agrupado (e
          separar na tela Itens, se algo estiver errado).
        </p>
        <ul className="mt-3 space-y-1 text-sm">
          {apelidos.map((a, i) => (
            <li key={i} className="flex flex-wrap items-baseline justify-between gap-2 border-t border-gray-100 py-1.5 first:border-t-0">
              <span>
                {a.descricao}
                {a.codigo && <span className="ml-2 text-xs text-[var(--texto-2)]">cód. {a.codigo}</span>}
              </span>
              <span className="text-xs text-[var(--texto-2)]">{a.fornecedor ?? '—'} · ×{a.n}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
