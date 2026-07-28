// Lixeira da importação (24/07/2026) — fim do descarte silencioso na porta
// automática. Tudo que o /api/importar filtra deixa rastro; aqui o admin revisa
// o que vale olho humano (posto, XML não reconhecido), baixa o XML original e
// RECUPERA o que o filtro pegou errado — o documento re-entra ignorando os
// filtros e vira nota normal. O filtro "Todas" mostra também o lixo legítimo
// (carga de terceiros, eventos, notas do próprio grupo), só pra conferência.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import {
  ArrowCounterClockwise,
  ArrowsLeftRight,
  Buildings,
  Check,
  DownloadSimple,
  FileX,
  GasPump,
  Prohibit,
  Recycle,
  Truck,
} from '@phosphor-icons/react'
import {
  caminhoXmlDescarte,
  urlBlobProtegido,
  type CategoriaDescarte,
  type DescarteImportacao,
  type FiltroDescartes,
} from '../lib/api'
import { useDescartes, useRecuperarDescarte } from '../hooks/queries'
import { dataHoraBr, dinheiro, cnpj } from '../lib/formato'
import { useTitulo } from '../lib/titulo'
import { useSessao } from '../stores/sessao'
import { ehSomenteLeitura } from '../lib/permissoes'
import AbasNotas from '../components/AbasNotas'
import Paginador from '../components/Paginador'

const CATEGORIA_INFO: Record<CategoriaDescarte, { label: string; Icone: typeof FileX }> = {
  nao_reconhecido: { label: 'Não reconhecido', Icone: FileX },
  combustivel_posto: { label: 'Combustível de posto', Icone: GasPump },
  evento: { label: 'Evento (cancelamento)', Icone: ArrowsLeftRight },
  propria_empresa: { label: 'Emitida pelo grupo', Icone: Buildings },
  nota_de_entrada: { label: 'Nota de entrada', Icone: ArrowCounterClockwise },
  nao_destinatario: { label: 'Só transportamos', Icone: Truck },
}

const FILTROS: Array<{ valor: FiltroDescartes; label: string }> = [
  { valor: 'revisaveis', label: 'Para revisar' },
  { valor: 'todos', label: 'Todas' },
  { valor: 'recuperados', label: 'Recuperadas' },
]

function CartaoDescarte({
  d,
  somenteLeitura,
}: {
  d: DescarteImportacao
  somenteLeitura: boolean
}) {
  const info = CATEGORIA_INFO[d.categoria] ?? { label: d.categoria, Icone: FileX }
  const recuperar = useRecuperarDescarte()
  const [confirmando, setConfirmando] = useState(false)
  const [baixando, setBaixando] = useState(false)

  async function baixarXml() {
    setBaixando(true)
    try {
      const url = await urlBlobProtegido(caminhoXmlDescarte(d.id))
      const a = document.createElement('a')
      a.href = url
      a.download = d.nome_arquivo || `descarte-${d.id}.xml`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      toast.error('Não foi possível baixar o XML.')
    } finally {
      setBaixando(false)
    }
  }

  function confirmarRecuperar() {
    recuperar.mutate(d.id, {
      onSuccess: (r) => {
        toast.success(
          r.ja_existia
            ? 'A nota já existia no sistema — o descarte foi ligado a ela.'
            : 'Recuperada! A nota entrou como "recebida".',
        )
        setConfirmando(false)
      },
      onError: (erro) => {
        toast.error(erro instanceof Error ? erro.message : 'Não foi possível recuperar.')
        setConfirmando(false)
      },
    })
  }

  const recuperado = d.status === 'recuperado'

  return (
    <div className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-lg text-[var(--texto-medio)]" aria-hidden>
              <info.Icone />
            </span>
            <span className="rounded-full bg-[var(--fundo-sutil-2)] px-2.5 py-0.5 text-xs font-medium text-[var(--texto-medio)]">
              {info.label}
            </span>
            {recuperado && (
              <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                <Check size={12} weight="bold" className="inline align-[-0.1em]" /> recuperada
              </span>
            )}
            {d.visto_vezes > 1 && (
              <span
                className="rounded-full bg-[var(--fundo-sutil)] px-2.5 py-0.5 text-xs text-[var(--texto-2)]"
                title="Quantas vezes esse mesmo arquivo bateu na porta"
              >
                visto {d.visto_vezes}×
              </span>
            )}
          </div>
          <p className="mt-2 truncate text-base font-semibold text-[var(--texto)]">
            {d.emitente_nome ?? d.nome_arquivo ?? 'Documento sem identificação'}
          </p>
          <p className="mt-0.5 text-sm text-[var(--texto-2)]">
            {d.valor !== null && <span className="font-medium">{dinheiro(d.valor)} · </span>}
            {d.numero && <span>NF {d.numero} · </span>}
            {d.emitente_cnpj && <span>{cnpj(d.emitente_cnpj)} · </span>}
            <span>{dataHoraBr(d.criado_em)}</span>
          </p>
          {d.motivo && (
            <p className="mt-1 text-xs text-[var(--texto-2)]">Motivo: {d.motivo}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={baixarXml}
            disabled={baixando}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil)] disabled:opacity-50"
          >
            <DownloadSimple /> XML
          </button>
          {recuperado && d.nota_id ? (
            <Link
              to={`/notas/${d.nota_id}`}
              className="inline-flex min-h-[40px] items-center rounded-full bg-[var(--fundo-sutil-2)] px-4 text-sm font-semibold text-[var(--texto)] transition-colors hover:bg-[var(--fundo-sutil)]"
            >
              Ver a nota ›
            </Link>
          ) : somenteLeitura ? null : confirmando ? (
            <span className="inline-flex items-center gap-2">
              <button
                type="button"
                onClick={confirmarRecuperar}
                disabled={recuperar.isPending}
                className="inline-flex min-h-[40px] items-center rounded-full bg-emerald-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60"
              >
                {recuperar.isPending ? 'Recuperando…' : 'Confirmar'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmando(false)}
                className="inline-flex min-h-[40px] items-center rounded-full px-3 text-sm text-[var(--texto-2)] hover:text-[var(--texto)]"
              >
                Cancelar
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmando(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-4 text-sm font-semibold text-emerald-700 transition-colors hover:bg-emerald-100"
            >
              <ArrowCounterClockwise /> Recuperar
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export default function Lixeira() {
  useTitulo('Lixeira da importação')
  const somenteLeitura = ehSomenteLeitura(useSessao((s) => s.usuario?.papel ?? null))
  const [filtro, setFiltro] = useState<FiltroDescartes>('revisaveis')
  const [pagina, setPagina] = useState(1)
  const { data, isLoading } = useDescartes(filtro, pagina)

  function mudarFiltro(f: FiltroDescartes) {
    setFiltro(f)
    setPagina(1)
  }

  return (
    <div className="animate-fade-in space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight text-[var(--texto)]">
            <Recycle aria-hidden /> Lixeira da importação
          </h1>
          <p className="mt-1 text-sm text-[var(--texto-2)]">
            Tudo que a entrada automática filtrou fica guardado aqui — nada é descartado em
            silêncio. Se o filtro pegou uma nota boa, é só recuperar.
          </p>
        </div>
        <AbasNotas />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {FILTROS.map((f) => (
          <button
            key={f.valor}
            type="button"
            onClick={() => mudarFiltro(f.valor)}
            className={`min-h-[40px] rounded-full px-4 text-sm font-medium transition-colors ${
              filtro === f.valor
                ? 'bg-[var(--texto)] text-[var(--fundo-elevado)]'
                : 'border border-[var(--separador)] bg-[var(--fundo-elevado)] text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil)]'
            }`}
          >
            {f.label}
            {f.valor === 'revisaveis' && (data?.revisaveis ?? 0) > 0 && (
              <span className="ml-1.5 rounded-full bg-amber-400/90 px-1.5 py-0.5 text-[11px] font-bold text-amber-950">
                {data?.revisaveis}
              </span>
            )}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="card p-8 text-center text-sm text-[var(--texto-2)]">Carregando…</div>
      ) : (data?.descartes.length ?? 0) === 0 ? (
        <div className="card p-8 text-center">
          <span className="text-3xl" aria-hidden>
            <Prohibit className="mx-auto text-[var(--texto-2)]" />
          </span>
          <p className="mt-2 text-sm text-[var(--texto-2)]">
            {filtro === 'revisaveis'
              ? 'Nada aguardando revisão — o filtro não segurou nenhum documento que valha olho humano.'
              : filtro === 'recuperados'
                ? 'Nenhum descarte foi recuperado ainda.'
                : 'Nenhum descarte registrado ainda.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {data!.descartes.map((d) => (
            <CartaoDescarte key={d.id} d={d} somenteLeitura={somenteLeitura} />
          ))}
        </div>
      )}

      {data && (
        <Paginador
          pagina={data.paginacao.pagina}
          totalPaginas={data.paginacao.total_paginas}
          total={data.paginacao.total}
          onMudar={setPagina}
          rotulo={{ singular: 'descarte', plural: 'descartes' }}
        />
      )}
    </div>
  )
}
