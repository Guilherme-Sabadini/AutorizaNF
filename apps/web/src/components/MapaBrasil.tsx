// MAPA DO BRASIL (Fase 2 do plano de fornecedores): choropleth por UF (gasto)
// + bolhas de fornecedores por município (área ∝ gasto). SVG puro sobre o
// asset estático mapa-brasil.ts (malha do IBGE convertida no build) — nenhum
// serviço de mapa, nenhuma lib, tema claro/escuro sob controle.
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { MapaCusto } from '../lib/api'
import { MAPA_LARGURA, MAPA_ALTURA, UF_PATHS, projetarMapa } from '../lib/mapa-brasil'

function reais(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

/** Azul da marca com intensidade ∝ gasto (escala por raiz, senão SP esmaga tudo). */
function corDaUf(total: number, maximo: number): string {
  if (total <= 0 || maximo <= 0) return 'var(--fundo-sutil-2)'
  const t = Math.sqrt(total / maximo)
  return `rgba(30, 58, 95, ${(0.12 + 0.78 * t).toFixed(2)})`
}

export default function MapaBrasil({ dados }: { dados: MapaCusto }) {
  const [ufAtiva, setUfAtiva] = useState<string | null>(null)

  const porUf = useMemo(() => new Map(dados.ufs.map((u) => [u.uf, u])), [dados.ufs])
  const maximo = dados.ufs[0]?.total ?? 0
  const maiorPonto = dados.pontos[0]?.total ?? 0

  // Ranking regional (Fase 3): dentro da UF, do melhor pro pior.
  const fornecedoresDaUf = ufAtiva
    ? [...dados.pontos.filter((p) => p.uf === ufAtiva)].sort((a, b) => b.ranking - a.ranking)
    : []

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <div className="card p-4">
        <svg
          viewBox={`0 0 ${MAPA_LARGURA} ${MAPA_ALTURA}`}
          className="h-auto w-full"
          role="img"
          aria-label="Mapa do Brasil com gasto por estado e fornecedores"
        >
          {UF_PATHS.map(({ uf, d }) => {
            const info = porUf.get(uf)
            return (
              <path
                key={uf}
                d={d}
                fill={corDaUf(info?.total ?? 0, maximo)}
                stroke={ufAtiva === uf ? '#F59E0B' : 'var(--fundo-elevado)'}
                strokeWidth={ufAtiva === uf ? 2.5 : 1}
                className="cursor-pointer transition-opacity hover:opacity-80"
                onClick={() => setUfAtiva(ufAtiva === uf ? null : uf)}
              >
                <title>
                  {uf}
                  {info ? ` — ${reais(info.total)} · ${info.notas} nota(s) · ${info.fornecedores} fornecedor(es)` : ' — sem gasto no período'}
                </title>
              </path>
            )
          })}
          {dados.pontos.map((p) => {
            const [x, y] = projetarMapa(p.lat, p.lng)
            const r = 3 + 11 * Math.sqrt(maiorPonto > 0 ? p.total / maiorPonto : 0)
            return (
              <circle
                key={p.fornecedor_id}
                cx={x}
                cy={y}
                r={r}
                fill="rgba(217, 119, 6, 0.55)"
                stroke="#B45309"
                strokeWidth={0.8}
                className="cursor-pointer"
                onClick={() => setUfAtiva(p.uf)}
              >
                <title>{`${p.nome} — ${p.municipio ?? '?'} · ${reais(p.total)} · ${p.notas} nota(s)`}</title>
              </circle>
            )
          })}
        </svg>
        <p className="mt-2 text-xs text-[var(--texto-2)]">
          Cor do estado = gasto no período · bolha = fornecedor localizado pela NF-e (área ∝ gasto) ·
          clique num estado pra ver a lista.
          {dados.sem_localizacao > 0 && (
            <span className="ml-1 text-amber-600">
              {dados.sem_localizacao} fornecedor(es) com gasto ainda sem localização (NFS-e) ficam fora das bolhas.
            </span>
          )}
        </p>
      </div>

      <div className="card p-4">
        {ufAtiva ? (
          <>
            <p className="text-sm font-semibold">
              {ufAtiva} — {reais(porUf.get(ufAtiva)?.total ?? 0)} ·{' '}
              {porUf.get(ufAtiva)?.notas ?? 0} nota(s)
            </p>
            {fornecedoresDaUf.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--texto-2)]">
                Nenhum fornecedor LOCALIZADO neste estado (os sem cMun não aparecem aqui).
              </p>
            ) : (
              <>
              <ul className="mt-3 max-h-96 space-y-1 overflow-y-auto text-sm">
                {fornecedoresDaUf.map((p, i) => (
                  <li key={p.fornecedor_id} className="border-t border-gray-100 py-1.5 first:border-t-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <Link to={`/fornecedores/${p.fornecedor_id}`} className="min-w-0 truncate text-[var(--marca)] hover:underline">
                        {i === 0 && !p.ranking_poucos_dados ? '🏆 ' : ''}{p.nome}
                      </Link>
                      <span
                        title={`Ranking regional: ${p.ranking}/100 (preço vs vizinhos${p.preco_score != null ? ` ${p.preco_score}` : ' —'} · confiabilidade ${p.confiabilidade})`}
                        className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
                          p.ranking_poucos_dados
                            ? 'bg-[var(--fundo-sutil-2)] text-[var(--texto-2)]'
                            : p.ranking >= 70
                              ? 'bg-emerald-100 text-emerald-700'
                              : p.ranking >= 45
                                ? 'bg-amber-100 text-amber-700'
                                : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {p.ranking}{p.ranking_poucos_dados ? '*' : ''}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--texto-2)]">
                      {p.municipio ?? '?'} · {reais(p.total)} · {p.notas} nota(s)
                    </p>
                  </li>
                ))}
              </ul>
              {fornecedoresDaUf.some((p) => p.ranking_poucos_dados) && (
                <p className="mt-2 text-xs text-[var(--texto-2)]">* poucos dados — nota conservadora (média da região)</p>
              )}
              </>
            )}
            <button type="button" onClick={() => setUfAtiva(null)} className="mt-3 text-xs text-[var(--texto-2)] underline">
              limpar seleção
            </button>
          </>
        ) : (
          <>
            <p className="text-sm font-semibold">Top estados</p>
            <ul className="mt-3 space-y-1 text-sm">
              {dados.ufs.slice(0, 10).map((u) => (
                <li key={u.uf} className="flex items-baseline justify-between gap-2 border-t border-gray-100 py-1.5 first:border-t-0">
                  <button type="button" onClick={() => setUfAtiva(u.uf)} className="text-[var(--marca)] hover:underline">
                    {u.uf}
                  </button>
                  <span className="text-xs tabular-nums text-[var(--texto-2)]">
                    {reais(u.total)} · {u.fornecedores} forn.
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  )
}
