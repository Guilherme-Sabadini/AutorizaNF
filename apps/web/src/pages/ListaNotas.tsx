import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Colapsavel from '../components/Colapsavel'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  ApiError,
  baixarLotePdf,
  caminhoDanfe,
  excluirNota,
  gerarDanfeNota,
  listarNotas,
  obterNota,
  urlBlobProtegido,
  type ModoEnvioLote,
  type NotaResumo,
  type ResultadoEnvioLote,
  type StatusNota,
  type TipoNota,
} from '../lib/api'
import { chaves, useEnviarLote, useGestores, useNotas } from '../hooks/queries'
import { useTelas } from '../stores/telas'
import { useSessao } from '../stores/sessao'
import { ehSomenteLeitura } from '../lib/permissoes'
import ModalGuia from '../components/ModalGuia'
import ModalConfirmarEnvio from '../components/ModalConfirmarEnvio'
import NomeCompleto from '../components/NomeCompleto'
import Paginador from '../components/Paginador'
import SelectBonito from '../components/SelectBonito'

const POR_PAGINA = 50
import {
  dataBr,
  dataHoraBr,
  dinheiro,
  STATUS_COR,
  STATUS_LABEL,
  TIPO_LABEL,
} from '../lib/formato'

const OPCOES_STATUS: { valor: StatusNota; label: string }[] = (
  Object.keys(STATUS_LABEL) as StatusNota[]
).map((s) => ({ valor: s, label: STATUS_LABEL[s] }))

const OPCOES_TIPO: { valor: TipoNota; label: string }[] = [
  { valor: 'nfe', label: 'NF-e' },
  { valor: 'cte', label: 'CT-e' },
  { valor: 'nfse', label: 'NFS-e' },
]

// Filiais/empresas do grupo (CNPJ da tomadora), pro filtro de filial. O valor é
// o CNPJ só com dígitos, igual ao que a importação grava em notas.empresa_cnpj.
const OPCOES_EMPRESA: { valor: string; label: string }[] = [
  { valor: '07063949000180', label: 'Barbieri matriz' },
  { valor: '07063949000260', label: 'Barbieri filial' },
  { valor: '22043688000120', label: 'Blue Transportes' },
]

// Notas que ainda dá pra enviar ao gestor (as já autorizadas/finalizadas não)
const ENVIAVEIS = new Set<StatusNota>(['recebida', 'enviada_gestor', 'recusada'])
// Notas que entram numa guia de pagamento (Etapa 2): tudo MENOS recusada —
// dá pra gerar a guia antes de o gestor autorizar (fica pronta pra quando
// ele autorizar; o controle do pagamento é manual do admin)
const PAGAVEIS = new Set<StatusNota>([
  'recebida',
  'enviada_gestor',
  'autorizada',
  'enviada_financeiro',
])

const NUM_COLUNAS = 11

function CardContador({
  titulo,
  valor,
  carregando,
  cor,
}: {
  titulo: string
  valor: number | null
  carregando: boolean
  cor: string
}) {
  return (
    <div className="card p-5">
      <p className="text-sm text-gray-500">{titulo}</p>
      {carregando ? (
        <div className="mt-2 h-8 w-14 animate-pulse rounded-lg bg-gray-100" />
      ) : (
        <p className={`mt-1 text-3xl font-semibold tracking-tight ${cor}`}>
          {valor ?? '—'}
        </p>
      )}
    </div>
  )
}

function LinhasSkeleton() {
  return (
    <>
      {[0, 1, 2, 3, 4].map((i) => (
        <tr key={i} className="border-t border-gray-100">
          {Array.from({ length: NUM_COLUNAS }).map((_, j) => (
            <td key={j} className="px-4 py-3.5">
              <div className="h-4 w-full max-w-24 animate-pulse rounded bg-gray-100" />
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}

// Modal com o resultado do envio em lote — um botão de WhatsApp por gestor
function ModalResultado({
  resultado,
  onFechar,
}: {
  resultado: ResultadoEnvioLote
  onFechar: () => void
}) {
  const total = resultado.enviados.reduce((s, e) => s + e.quantidade, 0)
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
      <div className="w-full max-w-md animate-sheet-in card p-6 shadow-2xl">
        <h2 className="text-lg font-semibold tracking-tight text-gray-900">
          {total} nota{total !== 1 ? 's' : ''} na fila
        </h2>
        <p className="mt-1 text-sm text-gray-500">
          Agora abra o WhatsApp de cada gestor pra mandar o link. Ele digita o PIN e vê
          todas na fila pra autorizar.
        </p>

        <div className="mt-5 space-y-3">
          {resultado.enviados.map((e) => (
            <div
              key={e.gestor_id}
              className="flex items-center justify-between gap-3 rounded-2xl bg-gray-50 p-4"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-gray-900">{e.gestor_nome}</p>
                <p className="text-xs text-gray-500">
                  {e.quantidade} nota{e.quantidade !== 1 ? 's' : ''}
                  {e.modo_aviso ? ' · 🔔 aviso (página do aprovador)' : ''}
                </p>
              </div>
              <a
                href={e.wa_url}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 rounded-full bg-green-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-green-700"
              >
                📲 WhatsApp
              </a>
            </div>
          ))}
        </div>

        {resultado.ignorados.length > 0 && (
          <p className="mt-4 rounded-2xl bg-amber-50 p-3 text-xs text-amber-800">
            {resultado.ignorados.length} nota(s) foram ignoradas (sem gestor definido ou já
            autorizadas).
          </p>
        )}

        <button type="button" onClick={onFechar} className="btn-primary mt-5 w-full">
          Fechar
        </button>
      </div>
    </div>
  )
}

// Linha memoizada: só re-renderiza quando ALGO dela muda (a seleção daquela
// linha, os dados). Clicar num checkbox re-renderiza uma linha, não as 50 —
// é o que mantém a rolagem/interação fluida com a lista cheia.
type LinhaNotaProps = {
  nota: NotaResumo
  marcada: boolean
  podeSelecionar: boolean
  onAlternar: (id: string) => void
  onAbrir: (id: string) => void
  /** Fluidez: pré-carrega o DETALHE da nota ao passar o mouse — quando o
   *  clique chega, a tela abre pronta, sem skeleton. */
  onPrefetch: (id: string) => void
}

const LinhaNota = memo(function LinhaNota({
  nota,
  marcada,
  podeSelecionar,
  onAlternar,
  onAbrir,
  onPrefetch,
}: LinhaNotaProps) {
  return (
    <tr
      onClick={() => onAbrir(nota.id)}
      onMouseEnter={() => onPrefetch(nota.id)}
      className={`cursor-pointer border-t border-gray-100 transition-colors hover:bg-gray-50 ${
        marcada ? 'bg-blue-50/60' : ''
      }`}
    >
      <td className="px-4 py-3.5" onClick={(e) => e.stopPropagation()}>
        <input
          type="checkbox"
          checked={marcada}
          disabled={!podeSelecionar}
          onChange={() => onAlternar(nota.id)}
          className="h-4 w-4 accent-blue-600 disabled:opacity-40"
          aria-label={`Selecionar nota de ${nota.emitente_nome ?? 'emitente'}`}
          title=""
        />
      </td>
      <td className="max-w-72 px-4 py-3.5">
        <div className="flex items-center gap-2">
          <NomeCompleto texto={nota.emitente_nome} className="font-medium text-gray-900" />
          {nota.placa_ausente ? (
            <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
              ⚠ sem placa
            </span>
          ) : nota.fornecedor_placa_dispensada && !nota.placa ? (
            <span className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-500">
              placa não obrigatória
            </span>
          ) : null}
        </div>
      </td>
      <td className="px-4 py-3.5 text-gray-600">{nota.numero ?? '—'}</td>
      <td className="px-4 py-3.5 text-gray-600">{TIPO_LABEL[nota.tipo]}</td>
      <td className="px-4 py-3.5 text-gray-600">{nota.uf_emitente ?? '—'}</td>
      <td className="px-4 py-3.5">
        {nota.placa ? (
          <span className="inline-block rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium tracking-wide text-gray-700">
            {nota.placa}
          </span>
        ) : nota.estoque ? (
          <span className="inline-block rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700">
            📦 estoque
          </span>
        ) : (
          <span className="text-xs text-gray-400">sem placa</span>
        )}
      </td>
      <td className="px-4 py-3.5 font-medium text-gray-900">{dinheiro(nota.valor)}</td>
      <td className="px-4 py-3.5 text-gray-600">{nota.gestor_nome ?? '—'}</td>
      <td className="px-4 py-3.5">
        <span
          className={`inline-block rounded-full px-2.5 py-1 text-xs font-medium ${STATUS_COR[nota.status]}`}
        >
          {STATUS_LABEL[nota.status]}
        </span>
      </td>
      <td className="px-4 py-3.5 text-gray-600">{dataBr(nota.boleto_vencimento)}</td>
      <td className="px-4 py-3.5 text-gray-500">{dataHoraBr(nota.criada_em)}</td>
    </tr>
  )
})

export default function ListaNotas() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  // Estado PERSISTENTE da tela (Etapa 6.1): filtros, busca e seleção vivem no
  // store (sessionStorage) — sair pra outra tela e voltar restaura tudo.
  const status = useTelas((s) => s.notasStatus)
  const tipo = useTelas((s) => s.notasTipo)
  const gestorId = useTelas((s) => s.notasGestorId)
  const empresa = useTelas((s) => s.notasEmpresa)
  const dataDe = useTelas((s) => s.notasDataDe)
  const dataAte = useTelas((s) => s.notasDataAte)
  const busca = useTelas((s) => s.notasBusca)
  const setFiltro = useTelas((s) => s.setNotasFiltro)
  const limparFiltros = useTelas((s) => s.limparFiltrosNotas)
  const selecionadasArray = useTelas((s) => s.notasSelecionadas)
  const setSelecionadasArray = useTelas((s) => s.setNotasSelecionadas)
  const selecionadas = useMemo(() => new Set(selecionadasArray), [selecionadasArray])
  const setSelecionadas = (nova: Set<string>) => setSelecionadasArray([...nova])
  const pagina = useTelas((s) => s.notasPagina)
  const setPagina = useTelas((s) => s.setNotasPagina)
  const somenteLeitura = ehSomenteLeitura(useSessao((s) => s.usuario?.papel ?? null))

  // Área "Descartadas" (0037): view local (não persiste) — mostra só as notas
  // arquivadas por fornecedor filtrado; clicar numa abre o detalhe (recuperar lá).
  const [verDescartadas, setVerDescartadas] = useState(false)
  const [buscaDebounced, setBuscaDebounced] = useState(busca.trim())
  const [resultado, setResultado] = useState<ResultadoEnvioLote | null>(null)
  const [notasGuia, setNotasGuia] = useState<NotaResumo[] | null>(null)
  // Confirmação do envio em lote (Etapa 6.3)
  const [confirmandoEnvio, setConfirmandoEnvio] = useState(false)
  // Override de aprovador no envio em lote (Etapa 4.3) — '' = destinatário de cada nota
  const [overrideGestor, setOverrideGestor] = useState('')
  // Etapa 5: marcar o lote pra pedir códigos de estoque na aprovação
  const [pedirEstoque, setPedirEstoque] = useState(false)
  // Estágio 4: ações em lote — gerar DANFEs e excluir
  const [gerandoDanfes, setGerandoDanfes] = useState(false)
  const [excluindo, setExcluindo] = useState(false)
  const [confirmandoExclusao, setConfirmandoExclusao] = useState(false)
  // Fatia 3: baixar o lote em PDF único (usa os filtros atuais)
  const [baixandoLote, setBaixandoLote] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setBuscaDebounced(busca.trim()), 400)
    return () => clearTimeout(timer)
  }, [busca])

  const filtros = useMemo(
    () => ({
      status: status || undefined,
      tipo: tipo || undefined,
      gestor_id: gestorId || undefined,
      empresa_cnpj: empresa || undefined,
      data_de: dataDe || undefined,
      data_ate: dataAte || undefined,
      busca: buscaDebounced || undefined,
      pagina,
      por_pagina: POR_PAGINA,
      descartada: verDescartadas || undefined,
    }),
    [status, tipo, gestorId, empresa, dataDe, dataAte, buscaDebounced, pagina, verDescartadas],
  )

  // A cada mudança REAL de filtro, zera a seleção (as linhas mudam). Compara
  // os VALORES (não a identidade do objeto): montar a tela de novo com os
  // filtros restaurados do store não pode matar a seleção restaurada junto.
  const filtrosAnteriores = useRef(filtros)
  useEffect(() => {
    const a = filtrosAnteriores.current
    const mudou =
      a.status !== filtros.status ||
      a.tipo !== filtros.tipo ||
      a.gestor_id !== filtros.gestor_id ||
      a.empresa_cnpj !== filtros.empresa_cnpj ||
      a.data_de !== filtros.data_de ||
      a.data_ate !== filtros.data_ate ||
      a.busca !== filtros.busca
    filtrosAnteriores.current = filtros
    if (mudou) setSelecionadasArray([])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtros])

  const { data, isLoading, isError, error } = useNotas(filtros)
  const notas = data?.notas ?? []
  const contadores = data?.contadores ?? null
  const paginacao = data?.paginacao ?? null
  const { data: gestores = [] } = useGestores()
  const enviarLoteMut = useEnviarLote()

  // Se a página guardada não existe mais (ex.: filtrou e sobraram menos
  // páginas), volta pra última válida — sem tela vazia.
  useEffect(() => {
    if (paginacao && pagina > paginacao.total_paginas) {
      setPagina(paginacao.total_paginas)
    }
  }, [paginacao, pagina, setPagina])

  // Prefetch da próxima página em background: avançar parece instantâneo.
  useEffect(() => {
    if (!paginacao || pagina >= paginacao.total_paginas) return
    const proximos = { ...filtros, pagina: pagina + 1 }
    void qc.prefetchQuery({
      queryKey: chaves.notas(proximos),
      queryFn: () => listarNotas(proximos),
    })
  }, [qc, filtros, pagina, paginacao])

  const temFiltro = useMemo(
    () => Boolean(status || tipo || gestorId || empresa || dataDe || dataAte || buscaDebounced),
    [status, tipo, gestorId, empresa, dataDe, dataAte, buscaDebounced],
  )

  // Fatia 3: baixa o LOTE em PDF único das notas filtradas (mesma ordem da tela).
  const handleBaixarLote = useCallback(async () => {
    setBaixandoLote(true)
    try {
      await baixarLotePdf({
        status: status || undefined,
        tipo: tipo || undefined,
        gestor_id: gestorId || undefined,
        empresa_cnpj: empresa || undefined,
        data_de: dataDe || undefined,
        data_ate: dataAte || undefined,
        busca: buscaDebounced || undefined,
        descartada: verDescartadas || undefined,
      })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível baixar o lote.')
    } finally {
      setBaixandoLote(false)
    }
  }, [status, tipo, gestorId, empresa, dataDe, dataAte, buscaDebounced, verDescartadas])

  const idsEnviaveis = useMemo(
    () => notas.filter((n) => ENVIAVEIS.has(n.status)).map((n) => n.id),
    [notas],
  )
  const todasSelecionadas =
    idsEnviaveis.length > 0 && idsEnviaveis.every((id) => selecionadas.has(id))

  // O que a seleção atual permite fazer (enviar ao gestor × gerar guia)
  const notasSelecionadas = useMemo(
    () => notas.filter((n) => selecionadas.has(n.id)),
    [notas, selecionadas],
  )
  const selecaoEnviavel =
    notasSelecionadas.length > 0 && notasSelecionadas.every((n) => ENVIAVEIS.has(n.status))
  const selecaoPagavel =
    notasSelecionadas.length > 0 && notasSelecionadas.every((n) => PAGAVEIS.has(n.status))
  const cnpjsSelecao = new Set(notasSelecionadas.map((n) => n.emitente_cnpj ?? ''))
  const mesmoFornecedor =
    cnpjsSelecao.size === 1 && !cnpjsSelecao.has('') && notasSelecionadas.length > 0
  const podeGerarGuia = selecaoPagavel && mesmoFornecedor

  // Por que o botão da guia está desabilitado (mostrado na barra)
  const motivoGuia = !selecaoPagavel
    ? 'Nota RECUSADA não entra em guia de pagamento — tire ela da seleção.'
    : !mesmoFornecedor
      ? 'A guia precisa de notas do MESMO fornecedor (mesmo CNPJ) — separe a seleção.'
      : null

  // Callbacks ESTÁVEIS (useCallback) pra as linhas memoizadas — lê a seleção
  // atual via getState() pra não recriar a função a cada mudança de seleção.
  const alternar = useCallback(
    (id: string) => {
      const atual = new Set(useTelas.getState().notasSelecionadas)
      if (atual.has(id)) atual.delete(id)
      else atual.add(id)
      setSelecionadasArray([...atual])
    },
    [setSelecionadasArray],
  )

  const abrir = useCallback((id: string) => navigate(`/notas/${id}`), [navigate])

  // Pré-carrega o detalhe da nota no hover da linha (estável pro memo; o
  // staleTime de 30s garante no máx. 1 busca por nota por meio minuto)
  const prefetchNota = useCallback(
    (id: string) => {
      void qc.prefetchQuery({
        queryKey: chaves.nota(id),
        queryFn: () => obterNota(id),
        staleTime: 30_000,
      })
    },
    [qc],
  )

  function alternarTodas() {
    setSelecionadas(
      todasSelecionadas ? new Set() : new Set([...selecionadas, ...idsEnviaveis]),
    )
  }

  // O envio passa pelo modal de confirmação (Etapa 6.3) — mostra fornecedor,
  // NF, valor, placa, estoque e destino de cada nota antes de mandar.
  function confirmarEnvio(modo: ModoEnvioLote) {
    if (selecionadas.size === 0) return
    enviarLoteMut.mutate(
      {
        notaIds: [...selecionadas],
        overrideGestorId: overrideGestor || undefined,
        pedirEstoque: pedirEstoque || undefined,
        modo,
      },
      {
        onSuccess: (r) => {
          setConfirmandoEnvio(false)
          setResultado(r)
          const total = r.enviados.reduce((s, e) => s + e.quantidade, 0)
          if (total > 0) toast.success(`${total} nota(s) enviada(s) ao gestor.`)
          setSelecionadas(new Set())
          setOverrideGestor('')
          setPedirEstoque(false)
        },
        onError: () => setConfirmandoEnvio(false),
      },
    )
  }

  // Estágio 4 — Gerar DANFEs em lote. Reusa EXATAMENTE o caminho individual
  // (gerarDanfeNota → mesma montagem de PDF do servidor) e baixa cada PDF. Nota
  // que não é XML de NF-e cai no 400 e é contada como "pulada" (não tem DANFE).
  async function gerarDanfesLote() {
    if (selecionadas.size === 0 || gerandoDanfes) return
    setGerandoDanfes(true)
    let ok = 0
    let pulada = 0
    let erro = 0
    for (const nota of notasSelecionadas) {
      try {
        await gerarDanfeNota(nota.id) // gera/atualiza no servidor (caminho único)
        const url = await urlBlobProtegido(caminhoDanfe(nota.id))
        const a = document.createElement('a')
        a.href = url
        a.download = `DANFE-${nota.numero ?? nota.id}.pdf`
        document.body.appendChild(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 10_000)
        ok++
      } catch (e) {
        // 400 = não é NF-e (modelo 55) → não tem DANFE; o resto é erro real
        if (e instanceof ApiError && e.status === 400) pulada++
        else erro++
      }
    }
    setGerandoDanfes(false)
    const partes = [ok > 0 && `${ok} DANFE(s) gerado(s)`, pulada > 0 && `${pulada} sem DANFE (não é NF-e)`, erro > 0 && `${erro} com erro`].filter(Boolean)
    if (ok > 0) toast.success(partes.join(' · '))
    else toast.error(partes.join(' · ') || 'Nada para gerar.')
  }

  // Estágio 4 — Excluir em lote. Reusa o DELETE individual (que já protege guia
  // ativa / nota autorizada e limpa R2+auditoria); falha por item é reportada.
  async function excluirLote() {
    if (selecionadas.size === 0 || excluindo) return
    setExcluindo(true)
    const ids = [...selecionadas]
    let ok = 0
    let erro = 0
    for (const id of ids) {
      try {
        await excluirNota(id)
        ok++
      } catch {
        erro++
      }
    }
    setExcluindo(false)
    setConfirmandoExclusao(false)
    setSelecionadas(new Set())
    qc.invalidateQueries({ queryKey: chaves.notasTodas })
    qc.invalidateQueries({ queryKey: chaves.filaPagar })
    if (erro === 0) toast.success(`${ok} nota(s) excluída(s).`)
    else toast.error(`${ok} excluída(s) · ${erro} não pôde(ram) ser excluída(s) (autorizada ou em guia ativa).`)
  }

  return (
    <div className="animate-fade-in space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-gray-900">Notas</h1>
        <p className="mt-1 text-sm text-gray-500">
          Acompanhe as notas fiscais enviadas para autorização.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <CardContador
          titulo="Aguardando gestor"
          valor={contadores?.aguardando_gestor ?? null}
          carregando={isLoading && contadores === null}
          cor="text-blue-700"
        />
        <CardContador
          titulo="Autorizadas"
          valor={contadores?.autorizadas ?? null}
          carregando={isLoading && contadores === null}
          cor="text-green-700"
        />
        <CardContador
          titulo="Fila a pagar"
          valor={contadores?.a_pagar ?? null}
          carregando={isLoading && contadores === null}
          cor="text-gray-900"
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {/* Filtros com o SelectBonito (Etapa 6.4): popover arredondado no
            padrão do app, no lugar do popup quadrado do sistema */}
        <SelectBonito
          valor={status}
          aoMudar={(v) => setFiltro('notasStatus', v)}
          rotulo="Filtrar por status"
          opcoes={[
            { valor: '', label: 'Todos os status' },
            ...OPCOES_STATUS.map((o) => ({ valor: o.valor as string, label: o.label })),
          ]}
        />
        <SelectBonito
          valor={tipo}
          aoMudar={(v) => setFiltro('notasTipo', v)}
          rotulo="Filtrar por tipo"
          opcoes={[
            { valor: '', label: 'Todos os tipos' },
            ...OPCOES_TIPO.map((o) => ({ valor: o.valor as string, label: o.label })),
          ]}
        />
        <SelectBonito
          valor={gestorId}
          aoMudar={(v) => setFiltro('notasGestorId', v)}
          rotulo="Filtrar por gestor"
          opcoes={[
            { valor: '', label: 'Todos os gestores' },
            ...gestores.map((g) => ({ valor: g.id, label: g.nome })),
          ]}
        />
        <SelectBonito
          valor={empresa}
          aoMudar={(v) => setFiltro('notasEmpresa', v)}
          rotulo="Filtrar por filial"
          opcoes={[
            { valor: '', label: 'Todas as filiais' },
            ...OPCOES_EMPRESA.map((o) => ({ valor: o.valor, label: o.label })),
          ]}
        />

        {/* Período por data de emissão */}
        <label className="flex items-center gap-1 text-xs text-gray-500">
          De
          <input
            type="date"
            value={dataDe}
            onChange={(e) => setFiltro('notasDataDe', e.target.value)}
            className="h-10 rounded-full border border-gray-200 bg-white px-3 text-sm text-gray-700 shadow-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
            aria-label="Data de emissão inicial"
          />
        </label>
        <label className="flex items-center gap-1 text-xs text-gray-500">
          até
          <input
            type="date"
            value={dataAte}
            onChange={(e) => setFiltro('notasDataAte', e.target.value)}
            className="h-10 rounded-full border border-gray-200 bg-white px-3 text-sm text-gray-700 shadow-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
            aria-label="Data de emissão final"
          />
        </label>

        <input
          type="search"
          value={busca}
          onChange={(e) => setFiltro('notasBusca', e.target.value)}
          placeholder="Buscar por emitente, número ou chave…"
          className="h-10 min-w-56 flex-1 rounded-full border border-gray-200 bg-white px-4 text-sm text-gray-700 shadow-sm outline-none placeholder:text-gray-400 focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
          aria-label="Buscar notas"
        />

        {temFiltro && (
          <button
            type="button"
            onClick={limparFiltros}
            className="rounded-full px-3 py-2 text-xs font-medium text-gray-500 transition-colors hover:bg-gray-200 hover:text-gray-700"
          >
            ✕ Limpar filtros
          </button>
        )}

        {!verDescartadas && (
          <button
            type="button"
            onClick={handleBaixarLote}
            disabled={baixandoLote}
            title="Junta os PDF das notas filtradas num arquivo só"
            className="ml-auto rounded-full bg-gray-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-gray-700 disabled:opacity-50"
          >
            {baixandoLote ? 'Gerando…' : '📥 Baixar lote (PDF)'}
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            setVerDescartadas((v) => !v)
            setPagina(1)
          }}
          className={`${verDescartadas ? 'ml-auto ' : ''}rounded-full px-3 py-2 text-xs font-medium transition-colors ${
            verDescartadas
              ? 'bg-amber-100 text-amber-800 hover:bg-amber-200'
              : 'text-gray-500 hover:bg-gray-200 hover:text-gray-700'
          }`}
        >
          {verDescartadas ? '← Voltar às notas' : '🚫 Ver descartadas'}
        </button>
      </div>

      {/* Barra de ação em lote: enviar ao gestor (pendentes) ou gerar guia (autorizadas) */}
      {selecionadas.size > 0 && !somenteLeitura && !verDescartadas && (
        <div className="rounded-2xl border border-blue-100 bg-blue-50 px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-medium text-blue-900">
              {selecionadas.size} nota{selecionadas.size > 1 ? 's' : ''} selecionada
              {selecionadas.size > 1 ? 's' : ''}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelecionadas(new Set())
                  setConfirmandoExclusao(false)
                }}
                className="rounded-full px-4 py-2 text-sm font-medium text-gray-600 transition-colors hover:bg-white"
              >
                Limpar
              </button>
              <button
                type="button"
                onClick={gerarDanfesLote}
                disabled={gerandoDanfes}
                title="Gera e baixa o DANFE de cada nota selecionada (só NF-e)"
                className="rounded-full border border-blue-200 bg-white px-5 py-2 text-sm font-semibold text-blue-700 transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {gerandoDanfes ? 'Gerando…' : '📄 Gerar DANFEs'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmandoExclusao(true)}
                disabled={excluindo}
                className="rounded-full border border-red-200 bg-white px-5 py-2 text-sm font-semibold text-red-700 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                🗑 Excluir
              </button>
              <button
                type="button"
                onClick={() => setNotasGuia(notasSelecionadas)}
                disabled={!podeGerarGuia}
                title={motivoGuia ?? ''}
                className="rounded-full border border-blue-200 bg-white px-5 py-2 text-sm font-semibold text-blue-700 transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                🧾 Gerar guia de pagamento
              </button>
              {selecaoEnviavel && (
                <SelectBonito
                  valor={overrideGestor}
                  aoMudar={setOverrideGestor}
                  rotulo="Enviar para qual aprovador"
                  opcoes={[
                    { valor: '', label: 'Destinatário de cada nota' },
                    ...gestores
                      .filter((g) => g.ativo)
                      .map((g) => ({ valor: g.id, label: `Enviar tudo para: ${g.nome}` })),
                  ]}
                />
              )}
              <button
                type="button"
                onClick={() => setConfirmandoEnvio(true)}
                disabled={enviarLoteMut.isPending || !selecaoEnviavel}
                title={selecaoEnviavel ? '' : 'Só notas ainda não autorizadas vão pro gestor'}
                className="btn-primary px-5 disabled:cursor-not-allowed"
              >
                📤 Enviar ao gestor
              </button>
            </div>
          </div>
          {confirmandoExclusao && (
            <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3">
              <p className="text-sm font-medium text-red-800">
                Excluir {selecionadas.size} nota{selecionadas.size > 1 ? 's' : ''} selecionada
                {selecionadas.size > 1 ? 's' : ''}? Não dá pra desfazer.
              </p>
              <div className="ml-auto flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmandoExclusao(false)}
                  disabled={excluindo}
                  className="rounded-full px-4 py-2 text-sm font-medium text-gray-600 transition-colors hover:bg-white"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={excluirLote}
                  disabled={excluindo}
                  className="rounded-full bg-red-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
                >
                  {excluindo ? 'Excluindo…' : 'Sim, excluir todas'}
                </button>
              </div>
            </div>
          )}
          {motivoGuia && (
            <p className="mt-2 text-xs text-blue-800/80">ℹ️ {motivoGuia}</p>
          )}
          {overrideGestor && selecaoEnviavel && (
            <p className="mt-2 text-xs text-blue-800/80">
              ↪️ Todas irão para{' '}
              <strong>{gestores.find((g) => g.id === overrideGestor)?.nome}</strong> só neste
              envio — o destinatário padrão dos fornecedores não muda.
            </p>
          )}
          {selecaoEnviavel && (
            <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-blue-900">
              <input
                type="checkbox"
                checked={pedirEstoque}
                onChange={(e) => setPedirEstoque(e.target.checked)}
                className="h-4 w-4 accent-blue-600"
              />
              📦 Pedir códigos de estoque na aprovação (o gestor digita o código de cada
              item; o PDF sai com a página dos códigos)
            </label>
          )}
        </div>
      )}

      {isError && (
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {(error as Error).message}
        </div>
      )}

      <Colapsavel variante="nu" id="lista-notas" titulo="Notas">
      <div className="overflow-hidden card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-max text-left text-sm">
            <thead>
              <tr className="text-xs font-medium uppercase tracking-wide text-gray-500">
                <th className="px-4 py-3.5">
                  <input
                    type="checkbox"
                    checked={todasSelecionadas}
                    onChange={alternarTodas}
                    disabled={idsEnviaveis.length === 0 || somenteLeitura}
                    className="h-4 w-4 accent-blue-600"
                    aria-label="Selecionar todas as que podem ser enviadas"
                  />
                </th>
                <th className="px-4 py-3.5">Emitente</th>
                <th className="px-4 py-3.5">Número</th>
                <th className="px-4 py-3.5">Tipo</th>
                <th className="px-4 py-3.5">UF</th>
                <th className="px-4 py-3.5">Placa</th>
                <th className="px-4 py-3.5">Valor</th>
                <th className="px-4 py-3.5">Gestor</th>
                <th className="px-4 py-3.5">Status</th>
                <th className="px-4 py-3.5">Venc. boleto</th>
                <th className="px-4 py-3.5">Criada em</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <LinhasSkeleton />
              ) : notas.length === 0 ? (
                <tr className="border-t border-gray-100">
                  <td colSpan={NUM_COLUNAS} className="px-4 py-14 text-center">
                    <p className="text-sm text-gray-500">
                      {temFiltro
                        ? 'Nenhuma nota encontrada com esses filtros.'
                        : 'Nenhuma nota por aqui ainda — clique em '}
                      {!temFiltro && (
                        <Link to="/nova" className="font-medium text-blue-600 hover:underline">
                          Nova nota
                        </Link>
                      )}
                      {!temFiltro && ' para começar.'}
                    </p>
                  </td>
                </tr>
              ) : (
                notas.map((nota) => (
                  <LinhaNota
                    key={nota.id}
                    nota={nota}
                    marcada={selecionadas.has(nota.id)}
                    podeSelecionar={
                      !somenteLeitura && (ENVIAVEIS.has(nota.status) || PAGAVEIS.has(nota.status))
                    }
                    onAlternar={alternar}
                    onAbrir={abrir}
                    onPrefetch={prefetchNota}
                  />
                ))
              )}
            </tbody>
          </table>
        </div>
        {!isLoading && notas.length > 0 && paginacao && (
          <Paginador
            pagina={paginacao.pagina}
            totalPaginas={paginacao.total_paginas}
            total={paginacao.total}
            onMudar={setPagina}
            rotulo={{ singular: 'nota', plural: 'notas' }}
            className="border-t border-gray-100 px-4 py-3"
          />
        )}
      </div>
      </Colapsavel>

      {confirmandoEnvio && (
        <ModalConfirmarEnvio
          notas={notasSelecionadas}
          destinoOverride={gestores.find((g) => g.id === overrideGestor) ?? null}
          pedirEstoque={pedirEstoque}
          enviando={enviarLoteMut.isPending}
          onConfirmar={confirmarEnvio}
          onFechar={() => setConfirmandoEnvio(false)}
        />
      )}

      {resultado && (
        <ModalResultado resultado={resultado} onFechar={() => setResultado(null)} />
      )}

      {notasGuia && (
        <ModalGuia
          notas={notasGuia}
          onFechar={() => {
            setNotasGuia(null)
            setSelecionadas(new Set())
          }}
        />
      )}
    </div>
  )
}
