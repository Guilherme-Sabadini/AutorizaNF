import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowBendUpRight,
  ArrowLeft,
  ArrowsClockwise,
  Bell,
  CheckCircle,
  CaretDown,
  CaretUp,
  CurrencyDollar,
  DownloadSimple,
  FilePdf,
  Files,
  Faders,
  LinkSimple,
  Lightning,
  ListNumbers,
  NotePencil,
  Package,
  PaperPlaneTilt,
  Prohibit,
  Receipt,
  Signature,
  SortAscending,
  Trash,
  Warning,
  WhatsappLogo,
  X,
} from '@phosphor-icons/react'
import Colapsavel from '../components/Colapsavel'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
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
  rotuloFilial,
  urlBlobProtegido,
  type AcaoLote,
  type Gestor,
  type ModoEnvioLote,
  type NotaResumo,
  type PlanoLote,
  type ResultadoEnvioLote,
  type StatusNota,
  type TipoNota,
} from '../lib/api'
import {
  chaves,
  useAdicionarAoLinkLote,
  useAplicarLote,
  useAjustarAgendamento,
  useDefinirPadraoAprovador,
  useEditarNota,
  usePlanoLote,
  useEnviarLote,
  useCategorias,
  useFiliaisNotas,
  useGestores,
  useNotas,
} from '../hooks/queries'
import CelulaAprovador, { DESTINO_ESTOQUE } from '../components/CelulaAprovador'
import ModalPlanoLote from '../components/ModalPlanoLote'
import ChipAgendamento from '../components/ChipAgendamento'
import { useTelas } from '../stores/telas'
import { useSessao } from '../stores/sessao'
import { ehSomenteLeitura } from '../lib/permissoes'
import ModalGuia from '../components/ModalGuia'
import ModalConfirmarEnvio from '../components/ModalConfirmarEnvio'
import AbasNotas from '../components/AbasNotas'
import NomeCompleto from '../components/NomeCompleto'
import Paginador from '../components/Paginador'
import SelectBonito from '../components/SelectBonito'

import { usePreferencias } from '../stores/preferencias'
import { useTitulo } from '../lib/titulo'
import {
  dataBr,
  dataHoraBr,
  decisorTexto,
  dinheiro,
  STATUS_LABEL,
  statusVisual,
  TIPO_LABEL,
} from '../lib/formato'

const OPCOES_STATUS: { valor: StatusNota; label: string }[] = (
  Object.keys(STATUS_LABEL) as StatusNota[]
).map((s) => ({ valor: s, label: STATUS_LABEL[s] }))

// Converte o que o usuário digita no campo de valor (em REAIS, pt-BR) pra
// CENTAVOS inteiros. Convenção: vírgula = decimal, ponto = milhar
// (ex.: "1.500,00" e "1500" → 150000). Vazio/inválido → undefined (não filtra).
function reaisParaCentavos(txt: string): number | undefined {
  const limpo = txt.trim().replace(/[^\d.,]/g, '')
  if (!limpo) return undefined
  const norm = limpo.includes(',')
    ? limpo.replace(/\./g, '').replace(',', '.')
    : limpo
  const n = Number(norm)
  if (!isFinite(n) || n < 0) return undefined
  return Math.round(n * 100)
}

const OPCOES_TIPO: { valor: TipoNota; label: string }[] = [
  { valor: 'nfe', label: 'NF-e' },
  { valor: 'cte', label: 'CT-e' },
  { valor: 'nfse', label: 'NFS-e' },
]

// Filiais/empresas pro filtro: derivadas do BANCO (Trilha A, achado B6) — a
// lista fixa de 3 CNPJs deixava 8 das 11 filiais infiltráveis. O hook
// useFiliaisNotas traz os CNPJs que realmente existem nas notas; o rótulo
// humano vem de rotuloFilial (api.ts).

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

// F3-13 (29/07): 13 → 10 colunas. Tipo entrou na célula do número; UF e
// "Emitida em" viraram tooltip do número (e seguem nos filtros/detalhe).
const NUM_COLUNAS = 9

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
      <p className="text-sm text-[var(--texto-2)]">{titulo}</p>
      {carregando ? (
        <div className="mt-2 h-8 w-14 animate-pulse rounded-lg bg-[var(--fundo-sutil-2)]" />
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
        <tr key={i} className="border-t border-[var(--separador)]">
          {Array.from({ length: NUM_COLUNAS }).map((_, j) => (
            <td key={j} className="px-4 py-2.5">
              <div className="h-4 w-full max-w-24 animate-pulse rounded bg-[var(--fundo-sutil-2)]" />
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
        <h2 className="text-lg font-semibold tracking-tight text-[var(--texto)]">
          {total} nota{total !== 1 ? 's' : ''} na fila
        </h2>
        <p className="mt-1 text-sm text-[var(--texto-2)]">
          Agora abra o WhatsApp de cada gestor pra mandar o link. Ele digita o PIN e vê
          todas na fila pra autorizar.
        </p>

        <div className="mt-5 space-y-3">
          {resultado.enviados.map((e) => (
            <div
              key={e.gestor_id}
              className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--fundo-sutil)] p-4"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-[var(--texto)]">{e.gestor_nome}</p>
                <p className="text-xs text-[var(--texto-2)]">
                  {e.quantidade} nota{e.quantidade !== 1 ? 's' : ''}
                  {e.modo_aviso ? (
                    <>
                      {' · '}
                      <Bell size={13} className="inline align-[-0.15em]" /> aviso (página do
                      aprovador)
                    </>
                  ) : null}
                </p>
              </div>
              <a
                href={e.wa_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-green-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-green-700"
              >
                <WhatsappLogo size={18} />
                WhatsApp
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
  /** Posição na sequência do PDF organizado (global entre páginas). null =
   *  ordem normal da tela, sem numeração. */
  posicao: number | null
  marcada: boolean
  podeSelecionar: boolean
  onAlternar: (id: string) => void
  onAbrir: (id: string) => void
  /** Fluidez: pré-carrega o DETALHE da nota ao passar o mouse — quando o
   *  clique chega, a tela abre pronta, sem skeleton. */
  onPrefetch: (id: string) => void
  // 9.2/9.3 — roteamento resolvido na própria linha
  gestores: Gestor[]
  onTrocarAprovador: (notaId: string, destino: string) => void
  onDefinirPadrao: (nota: NotaResumo, destino: string) => void
  salvandoAprovador: boolean
  // Item 1 — janela de arrependimento
  onCancelarAgendamento: (notaId: string) => void
  agendamentoOcupado: boolean
}

const LinhaNota = memo(function LinhaNota({
  nota,
  posicao,
  marcada,
  podeSelecionar,
  onAlternar,
  onAbrir,
  onPrefetch,
  gestores,
  onTrocarAprovador,
  onDefinirPadrao,
  salvandoAprovador,
  onCancelarAgendamento,
  agendamentoOcupado,
}: LinhaNotaProps) {
  return (
    <tr
      onClick={() => onAbrir(nota.id)}
      onMouseEnter={() => onPrefetch(nota.id)}
      className={`cursor-pointer border-t border-[var(--separador)] transition-colors hover:bg-[var(--fundo-sutil)] ${
        marcada ? 'bg-blue-50/60' : ''
      }`}
    >
      <td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={marcada}
            disabled={!podeSelecionar}
            onChange={() => onAlternar(nota.id)}
            className="h-4 w-4 accent-blue-600 disabled:opacity-40"
            aria-label={`Selecionar nota de ${nota.emitente_nome ?? 'emitente'}`}
            title=""
          />
          {posicao !== null &&
            (nota.sai_no_pdf === 0 ? (
              // 06/08: nota SEM PDF (NFS-e cujo documento a Receita ainda não
              // entregou). Antes ela era ESCONDIDA deste modo — e sumir da tela
              // é pior que ficar fora da pilha. Agora aparece, marcada.
              <span
                className="text-xs text-amber-600"
                title="Esta nota NÃO sai no PDF organizado (ainda sem documento em PDF) — mas está no sistema"
              >
                —
              </span>
            ) : (
              <span
                className="mono text-xs tabular-nums text-[var(--texto-2)]"
                title="Posição na lista, na mesma ordem do PDF organizado"
              >
                {posicao}
              </span>
            ))}
        </div>
      </td>
      <td className="max-w-72 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <NomeCompleto texto={nota.emitente_nome} className="font-medium text-[var(--texto)]" />
          {/* Fase 3: fatura (conta de consumo) não vai pro aprovador — é conferir e pagar */}
          {nota.classe === 'fatura' && (
            <span
              className="shrink-0 rounded-full bg-teal-100 px-2 py-0.5 text-[11px] font-medium text-teal-800"
              title="Fatura (conta de consumo) — não precisa de aprovador, é conferir e pagar"
            >
              fatura
            </span>
          )}
          {nota.classe === 'guia' && (
            <span
              className="shrink-0 rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-medium text-indigo-800"
              title="Guia de tributo"
            >
              tributo
            </span>
          )}
          {/* Agenciamento de carga / despachante: consta aqui, mas nunca vai
              pra fila de aprovador — quem trata é você. */}
          {nota.classe === 'carga' && (
            <span
              className="shrink-0 rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700"
              title="Agenciamento de carga / despachante — não vai pra aprovador, você mesmo trata"
            >
              carga
            </span>
          )}
          {nota.placa_ausente ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
              <Warning size={12} weight="fill" />
              sem placa
            </span>
          ) : nota.fornecedor_placa_dispensada && !nota.placa ? (
            <span className="shrink-0 rounded-full bg-[var(--fundo-sutil-2)] px-2 py-0.5 text-[11px] font-medium text-[var(--texto-2)]">
              placa não obrigatória
            </span>
          ) : null}
        </div>
        {/* Item 1 — janela de arrependimento: quando esta nota sai sozinha */}
        {nota.enviar_em && nota.status === 'recebida' && (
          <div className="mt-1">
            <ChipAgendamento
              enviarEm={nota.enviar_em}
              destino={nota.gestor_nome}
              ocupado={agendamentoOcupado}
              onCancelar={() => onCancelarAgendamento(nota.id)}
            />
          </div>
        )}
      </td>
      {/* F3-13: tipo entrou aqui; UF e data de emissão viram tooltip (seguem
          nos filtros e no detalhe) — 3 colunas viraram 1. */}
      <td
        className="px-4 py-2.5 text-[var(--texto-medio)]"
        title={`${TIPO_LABEL[nota.tipo]}${nota.uf_emitente ? ` · ${nota.uf_emitente}` : ''}${nota.data_emissao ? ` · emitida em ${dataBr(nota.data_emissao)}` : ''}`}
      >
        {nota.numero ?? '—'}
        <span className="ml-1.5 text-xs text-[var(--texto-2)]">{TIPO_LABEL[nota.tipo]}</span>
      </td>
      <td
        className="px-4 py-2.5 text-xs text-[var(--texto-2)]"
        title={nota.empresa_cnpj ?? ''}
      >
        {nota.empresa_cnpj ? rotuloFilial(nota.empresa_cnpj) : '—'}
      </td>
      <td className="px-4 py-2.5">
        {nota.placa ? (
          nota.placa_fora_frota ? (
            <span
              className="mono inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium tracking-wide text-amber-800"
              title="Placa fora da frota cadastrada — confira (digitação errada na nota, ou caminhão novo ainda fora do cadastro)"
            >
              <Warning size={12} weight="fill" />
              {nota.placa}
            </span>
          ) : (
            <span className="mono inline-block rounded-full bg-[var(--fundo-sutil-2)] px-2.5 py-0.5 text-xs font-medium tracking-wide text-[var(--texto-medio)]">
              {nota.placa}
            </span>
          )
        ) : nota.estoque ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700">
            <Package size={12} />
            estoque
          </span>
        ) : (
          <span className="text-xs text-[var(--texto-2)]">sem placa</span>
        )}
      </td>
      <td
        className="px-4 py-2.5 font-medium text-[var(--texto)]"
        title={nota.garantia ? 'Natureza de garantia — não se paga (fora da fila a pagar)' : undefined}
      >
        {dinheiro(nota.valor)}
        {nota.garantia && (
          <span className="ml-1.5 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800">
            garantia
          </span>
        )}
      </td>
      <td className="px-4 py-2.5 text-[var(--texto-medio)]">
        <CelulaAprovador
          nota={nota}
          gestores={gestores}
          // Nota já decidida/paga não troca de aprovador (o backend recusa) —
          // aí a célula vira leitura pura, como era antes do 9.2.
          editavel={
            nota.status === 'recebida' ||
            nota.status === 'enviada_gestor' ||
            nota.status === 'recusada'
          }
          onTrocarNota={onTrocarAprovador}
          onDefinirPadrao={onDefinirPadrao}
          salvando={salvandoAprovador}
        />
      </td>
      <td className="px-4 py-2.5">
        {(() => {
          const v = statusVisual(nota.status, nota.decisao_origem, nota.com_ressalva)
          // 9.1: o nome de quem decidiu aparece embaixo do badge (e inteiro no
          // tooltip) — "aprovada pelo Estoque" não pode virar adivinhação.
          const quem = decisorTexto(nota.status, nota.decisao_origem, nota.decidido_por)
          // Badge e nome na MESMA linha: empilhar engordava TODA a tabela
          // (a linha ia a 73px por causa desta célula).
          return (
            <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
              <span
                title={quem ?? undefined}
                className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${v.cor}`}
              >
                {v.label}
              </span>
              {nota.decidido_por && (
                <span
                  title={quem ?? undefined}
                  className="inline-flex min-w-0 items-center gap-1 text-[11px] text-[var(--texto-2)]"
                >
                  {nota.decisao_origem === 'auto' ? (
                    <Lightning size={11} weight="fill" className="shrink-0" />
                  ) : (
                    <Signature size={11} className="shrink-0" />
                  )}
                  <span className="max-w-[8rem] truncate">{nota.decidido_por}</span>
                </span>
              )}
            </div>
          )
        })()}
      </td>
      <td className="px-4 py-2.5 text-[var(--texto-medio)]">{dataBr(nota.boleto_vencimento)}</td>
      <td className="px-4 py-2.5 text-[var(--texto-2)]">{dataHoraBr(nota.criada_em)}</td>
    </tr>
  )
})

export default function ListaNotas() {
  useTitulo('Notas · AutorizaNF')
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
  // ---- Filtros Detalhados (painel avançado) ----
  const categoria = useTelas((s) => s.notasCategoria)
  const criadaDe = useTelas((s) => s.notasCriadaDe)
  const criadaAte = useTelas((s) => s.notasCriadaAte)
  const valorMinTxt = useTelas((s) => s.notasValorMin)
  const valorMaxTxt = useTelas((s) => s.notasValorMax)
  const placaFiltro = useTelas((s) => s.notasPlaca)
  const semPlaca = useTelas((s) => s.notasSemPlaca)
  const comRessalva = useTelas((s) => s.notasComRessalva)
  const recorrente = useTelas((s) => s.notasRecorrente)
  const comRetencao = useTelas((s) => s.notasComRetencao)
  const rotaEstoque = useTelas((s) => s.notasRotaEstoque)
  const pedeCodigo = useTelas((s) => s.notasPedeCodigo)
  const despesasGerais = useTelas((s) => s.notasDespesasGerais)
  const verOrganizado = useTelas((s) => s.notasOrganizado)
  const setFiltro = useTelas((s) => s.setNotasFiltro)
  const limparFiltros = useTelas((s) => s.limparFiltrosNotas)

  // Trilha B (Mesa): links tipo /notas?status=recebida&gestor=X aplicam o
  // filtro no store e limpam a URL (o estado da tela vive no store, como sempre).
  const [searchParams, setSearchParams] = useSearchParams()
  useEffect(() => {
    const st = searchParams.get('status')
    const ge = searchParams.get('gestor')
    if (st !== null || ge !== null) {
      limparFiltros()
      if (st) setFiltro('notasStatus', st)
      if (ge) setFiltro('notasGestorId', ge)
      setSearchParams({}, { replace: true })
    }
    // roda só na entrada da tela — depois o store manda
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const selecionadasArray = useTelas((s) => s.notasSelecionadas)
  const setSelecionadasArray = useTelas((s) => s.setNotasSelecionadas)
  const selecionadas = useMemo(() => new Set(selecionadasArray), [selecionadasArray])
  const setSelecionadas = (nova: Set<string>) => setSelecionadasArray([...nova])
  const pagina = useTelas((s) => s.notasPagina)
  const setPagina = useTelas((s) => s.setNotasPagina)
  // Ordem do PDF organizado (dia > fornecedor > filial) pra conferir a pilha
  // impressa nota por nota, sem pesquisar uma a uma.
  const organizado = useTelas((s) => s.notasOrganizado)
  const setOrganizado = useTelas((s) => s.setNotasOrganizado)
  const POR_PAGINA = usePreferencias((s) => s.porPagina)
  const setPorPagina = usePreferencias((s) => s.setPorPagina)
  const somenteLeitura = ehSomenteLeitura(useSessao((s) => s.usuario?.papel ?? null))

  // Área "Descartadas" (0037): view local (não persiste) — mostra só as notas
  // arquivadas por fornecedor filtrado; clicar numa abre o detalhe (recuperar lá).
  const [verDescartadas, setVerDescartadas] = useState(false)
  // Painel "Filtros Detalhados" recolhido/aberto (view local)
  const [filtrosAbertos, setFiltrosAbertos] = useState(false)
  // Item 8 (28/07): categorias do cache compartilhado (antes cada visita
  // pedia a lista de novo — e duas vezes, por causa do StrictMode)
  const { data: categorias = [] } = useCategorias()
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
  // Opção: baixar o lote ORGANIZADO por dia > fornecedor > filial
  const [baixandoOrganizado, setBaixandoOrganizado] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setBuscaDebounced(busca.trim()), 400)
    return () => clearTimeout(timer)
  }, [busca])


  // Campos de texto livre do painel (placa e valor) também com debounce, pra
  // não disparar uma busca a cada tecla.
  const [placaDebounced, setPlacaDebounced] = useState(placaFiltro.trim())
  const [valorMinDebounced, setValorMinDebounced] = useState(valorMinTxt)
  const [valorMaxDebounced, setValorMaxDebounced] = useState(valorMaxTxt)
  useEffect(() => {
    const t = setTimeout(() => {
      setPlacaDebounced(placaFiltro.trim())
      setValorMinDebounced(valorMinTxt)
      setValorMaxDebounced(valorMaxTxt)
    }, 400)
    return () => clearTimeout(t)
  }, [placaFiltro, valorMinTxt, valorMaxTxt])

  const valorMin = useMemo(() => reaisParaCentavos(valorMinDebounced), [valorMinDebounced])
  const valorMax = useMemo(() => reaisParaCentavos(valorMaxDebounced), [valorMaxDebounced])

  const filtros = useMemo(
    () => ({
      status: status || undefined,
      tipo: tipo || undefined,
      gestor_id: gestorId || undefined,
      empresa_cnpj: empresa || undefined,
      data_de: dataDe || undefined,
      data_ate: dataAte || undefined,
      busca: buscaDebounced || undefined,
      categoria: categoria || undefined,
      criada_de: criadaDe || undefined,
      criada_ate: criadaAte || undefined,
      valor_min: valorMin,
      valor_max: valorMax,
      placa: placaDebounced || undefined,
      sem_placa: semPlaca || undefined,
      com_ressalva: comRessalva || undefined,
      recorrente: recorrente || undefined,
      com_retencao: comRetencao || undefined,
      rota_estoque: rotaEstoque || undefined,
      pede_codigo: pedeCodigo || undefined,
      despesas_gerais: despesasGerais || undefined,
      // Modo de VISUALIZAÇÃO (não filtro): a tela na ordem do PDF organizado
      pagina,
      por_pagina: POR_PAGINA,
      descartada: verDescartadas || undefined,
      // Na área "Descartadas" a ordem organizada não faz sentido (não é pilha
      // que se imprime) — fica só na lista normal.
      ordenar: organizado && !verDescartadas ? ('organizado' as const) : undefined,
    }),
    [
      status, tipo, gestorId, empresa, dataDe, dataAte, buscaDebounced,
      categoria, criadaDe, criadaAte, valorMin, valorMax, placaDebounced,
      semPlaca, comRessalva, recorrente, comRetencao, rotaEstoque, pedeCodigo,
      despesasGerais, pagina, POR_PAGINA, verDescartadas, organizado,
    ],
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
      a.busca !== filtros.busca ||
      a.categoria !== filtros.categoria ||
      a.criada_de !== filtros.criada_de ||
      a.criada_ate !== filtros.criada_ate ||
      a.valor_min !== filtros.valor_min ||
      a.valor_max !== filtros.valor_max ||
      a.placa !== filtros.placa ||
      a.sem_placa !== filtros.sem_placa ||
      a.com_ressalva !== filtros.com_ressalva ||
      a.recorrente !== filtros.recorrente ||
      a.com_retencao !== filtros.com_retencao ||
      a.rota_estoque !== filtros.rota_estoque ||
      a.pede_codigo !== filtros.pede_codigo ||
      a.despesas_gerais !== filtros.despesas_gerais ||
      // trocar a ordem muda o CONJUNTO (o organizado só traz nota com PDF)
      a.ordenar !== filtros.ordenar
    filtrosAnteriores.current = filtros
    if (mudou) setSelecionadasArray([])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtros])

  const { data, isLoading, isError, error } = useNotas(filtros)
  const notas = data?.notas ?? []
  const contadores = data?.contadores ?? null
  const paginacao = data?.paginacao ?? null
  const { data: gestores = [] } = useGestores()
  const { data: filiais } = useFiliaisNotas()
  const enviarLoteMut = useEnviarLote()
  const adicionarLinkMut = useAdicionarAoLinkLote()
  // 9.2: troca pontual (PUT da nota) × padrão do fornecedor (por CNPJ)
  const editarNotaMut = useEditarNota()
  const padraoMut = useDefinirPadraoAprovador()
  const agendamentoMut = useAjustarAgendamento()
  // 9.4: plano da ação em lote (mostra) e aplicação (executa o que mostrou)
  const planoMut = usePlanoLote()
  const aplicarMut = useAplicarLote()
  const [plano, setPlano] = useState<PlanoLote | null>(null)
  const [escopoLote, setEscopoLote] = useState<'nota' | 'padrao'>('nota')
  const [linkLoteMsg, setLinkLoteMsg] = useState<string | null>(null)

  function adicionarSelecionadasAoLink() {
    if (selecionadas.size === 0) return
    setLinkLoteMsg(null)
    adicionarLinkMut.mutate(
      { notaIds: [...selecionadas], gestorId: overrideGestor || undefined },
      {
        onSuccess: (r) => {
          const falhas = r.resultados.filter((x) => !x.ok).length
          setLinkLoteMsg(
            falhas === 0
              ? `${r.total_adicionadas} nota${r.total_adicionadas === 1 ? '' : 's'} no link do aprovador.`
              : `${r.total_adicionadas} adicionada${r.total_adicionadas === 1 ? '' : 's'} · ${falhas} não deu (ex.: já decidida ou sem aprovador de página fixa).`,
          )
          setSelecionadas(new Set())
        },
        onError: (e) =>
          setLinkLoteMsg(`${e instanceof Error ? e.message : 'Não foi possível adicionar ao link.'}`),
      },
    )
  }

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
    () =>
      Boolean(
        status || tipo || gestorId || empresa || dataDe || dataAte || buscaDebounced ||
        categoria || criadaDe || criadaAte || valorMin != null || valorMax != null ||
        placaDebounced || semPlaca || comRessalva || recorrente || comRetencao ||
        rotaEstoque || pedeCodigo || despesasGerais,
      ),
    [
      status, tipo, gestorId, empresa, dataDe, dataAte, buscaDebounced,
      categoria, criadaDe, criadaAte, valorMin, valorMax, placaDebounced,
      semPlaca, comRessalva, recorrente, comRetencao, rotaEstoque, pedeCodigo,
      despesasGerais,
    ],
  )

  // Quantos filtros do PAINEL estão ativos (pro contador no botão)
  const qtdFiltrosDetalhados =
    (categoria ? 1 : 0) + (criadaDe ? 1 : 0) + (criadaAte ? 1 : 0) +
    (valorMin != null ? 1 : 0) + (valorMax != null ? 1 : 0) + (placaDebounced ? 1 : 0) +
    (semPlaca ? 1 : 0) + (comRessalva ? 1 : 0) + (recorrente ? 1 : 0) +
    (comRetencao ? 1 : 0) + (rotaEstoque ? 1 : 0) + (pedeCodigo ? 1 : 0) +
    (despesasGerais ? 1 : 0)

  // Fatia 3: baixa o LOTE em PDF único das notas filtradas. organizado=false =
  // ordem da tela (criada_em); organizado=true = por dia > fornecedor > filial,
  // com página separadora por grupo (opção, não padrão).
  const handleBaixarLote = useCallback(
    async (organizado: boolean) => {
      const setBusy = organizado ? setBaixandoOrganizado : setBaixandoLote
      setBusy(true)
      try {
        // Reusa EXATAMENTE os filtros da tela (inclui os Detalhados); pagina/
        // por_pagina são ignorados pelo lote.
        await baixarLotePdf(filtros, { organizado })
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Não foi possível baixar o lote.')
      } finally {
        setBusy(false)
      }
    },
    [filtros],
  )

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
  // Trilha A (achado B5): a seleção persiste ENTRE páginas, mas as validações e
  // o modal só enxergavam a página atual — o admin confirmava N e o sistema
  // enviava N+M. `foraDaPagina` deixa a diferença EXPLÍCITA em toda ação.
  const foraDaPagina = selecionadas.size - notasSelecionadas.length
  const selecaoEnviavel =
    notasSelecionadas.length > 0 && notasSelecionadas.every((n) => ENVIAVEIS.has(n.status))
  const selecaoPagavel =
    notasSelecionadas.length > 0 && notasSelecionadas.every((n) => PAGAVEIS.has(n.status))
  const cnpjsSelecao = new Set(notasSelecionadas.map((n) => n.emitente_cnpj ?? ''))
  const mesmoFornecedor =
    cnpjsSelecao.size === 1 && !cnpjsSelecao.has('') && notasSelecionadas.length > 0
  // Guia precisa dos DADOS das notas (que só existem da página atual) — com
  // seleção de outras páginas, bloqueia e explica em vez de gerar pela metade.
  const podeGerarGuia = selecaoPagavel && mesmoFornecedor && foraDaPagina === 0

  // Por que o botão da guia está desabilitado (mostrado na barra)
  const motivoGuia = !selecaoPagavel
    ? 'Nota RECUSADA não entra em guia de pagamento — tire ela da seleção.'
    : !mesmoFornecedor
      ? 'A guia precisa de notas do MESMO fornecedor (mesmo CNPJ) — separe a seleção.'
      : foraDaPagina > 0
        ? `Sua seleção tem ${foraDaPagina} nota(s) de outras páginas — a guia usa só as visíveis. Limpe a seleção ou filtre pelo fornecedor.`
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

  // Item 1 — segurar o envio automático desta nota. Cada cancelamento é a
  // medição do erro do roteamento automático (é de propósito que seja 1 clique).
  const cancelarAgendamento = useCallback(
    (notaId: string) => {
      agendamentoMut.mutate(
        { notaId, dados: { cancelar: true } },
        {
          onSuccess: () =>
            toast.success('Envio automático cancelado — a nota fica esperando você.'),
          onError: (e) =>
            toast.error(e instanceof ApiError ? e.message : 'Não consegui cancelar o envio.'),
        },
      )
    },
    [agendamentoMut],
  )

  // 9.4 — calcula o PLANO da ação em lote e abre o modal. Nada muda aqui: o
  // plano só mostra (o aplicar vem depois, com o plano na mão).
  function abrirPlano(acao: AcaoLote, destino?: string) {
    if (selecionadas.size === 0) return
    planoMut.mutate(
      { nota_ids: [...selecionadas], acao, destino },
      {
        onSuccess: (p) => setPlano(p),
        onError: (e) =>
          toast.error(e instanceof ApiError ? e.message : 'Não consegui montar o plano.'),
      },
    )
  }

  // Executa EXATAMENTE o plano exibido (id + status que apareceu na tela).
  function aplicarPlano() {
    if (!plano) return
    const itens = plano.itens.filter((i) => i.ok).map((i) => ({ id: i.id, status: i.status }))
    aplicarMut.mutate(
      {
        acao: plano.acao,
        destino: plano.destino ?? undefined,
        escopo: plano.acao === 'trocar_aprovador' ? escopoLote : undefined,
        itens,
      },
      {
        onSuccess: (r) => {
          setPlano(null)
          setSelecionadas(new Set())
          const extra =
            r.divergentes.length > 0
              ? `${r.divergentes.length} mudaram de situação antes do clique e foram puladas.`
              : r.padroes_definidos
                ? `Padrão gravado em ${r.padroes_definidos} fornecedor(es).`
                : undefined
          toast.success(`${r.aplicadas} nota(s) atualizada(s).`, { description: extra })
        },
        onError: (e) =>
          toast.error(e instanceof ApiError ? e.message : 'Não consegui aplicar o plano.'),
      },
    )
  }

  // 9.2 — os dois seletores da coluna Aprovador. Callbacks ESTÁVEIS (useCallback)
  // pra não quebrar a memoização das 50 linhas.
  const trocarAprovador = useCallback(
    (notaId: string, destino: string) => {
      const campos =
        destino === DESTINO_ESTOQUE ? { rota_estoque: true } : { gestor_id: destino }
      editarNotaMut.mutate(
        { id: notaId, campos },
        {
          onSuccess: (nota) => {
            toast.success(
              destino === DESTINO_ESTOQUE
                ? 'Nota roteada pro Estoque (só esta nota).'
                : `Aprovador desta nota: ${nota.gestor_nome ?? 'atualizado'}.`,
              {
                description:
                  nota.status === 'recebida'
                    ? 'O padrão do fornecedor NÃO mudou. Se ela já tinha link, ele foi invalidado — reenvie.'
                    : undefined,
              },
            )
          },
          onError: (e) =>
            toast.error(e instanceof ApiError ? e.message : 'Não consegui trocar o aprovador.'),
        },
      )
    },
    [editarNotaMut],
  )

  const definirPadraoAprovador = useCallback(
    (nota: NotaResumo, destino: string) => {
      if (!nota.emitente_cnpj) {
        toast.error('Esta nota está sem CNPJ do emitente — não dá pra definir o padrão por aqui.')
        return
      }
      padraoMut.mutate(
        {
          cnpj: nota.emitente_cnpj,
          nome: nota.emitente_nome,
          destino: destino === DESTINO_ESTOQUE ? 'estoque' : destino,
        },
        {
          onSuccess: (r) => {
            const nome =
              destino === DESTINO_ESTOQUE
                ? 'Estoque'
                : (gestores.find((g) => g.id === destino)?.nome ?? 'o aprovador escolhido')
            toast.success(`Padrão do fornecedor agora é ${nome}.`, {
              description:
                r.notas_atualizadas > 0
                  ? `${r.notas_atualizadas} nota(s) ainda não enviada(s) deste fornecedor passaram pro novo destino.`
                  : 'Vale pras próximas notas deste CNPJ.',
            })
          },
          onError: (e) =>
            toast.error(e instanceof ApiError ? e.message : 'Não consegui definir o padrão.'),
        },
      )
    },
    [padraoMut, gestores],
  )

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
    // Trilha A (achado B5): itera a seleção COMPLETA (inclui outras páginas),
    // igual ao contador exibido — antes processava só a página atual em silêncio.
    const numeroPorId = new Map(notas.map((n) => [n.id, n.numero]))
    for (const notaId of [...selecionadas]) {
      try {
        await gerarDanfeNota(notaId) // gera/atualiza no servidor (caminho único)
        const url = await urlBlobProtegido(caminhoDanfe(notaId))
        const a = document.createElement('a')
        a.href = url
        a.download = `DANFE-${numeroPorId.get(notaId) ?? notaId}.pdf`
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
    if (erro === 0) toast.success(`${ok} nota(s) excluída(s).`)
    else toast.error(`${ok} excluída(s) · ${erro} não pôde(ram) ser excluída(s) (autorizada ou em guia ativa).`)
  }

  return (
    <div className="animate-fade-in space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">Notas</h1>
          <p className="mt-1 text-sm text-[var(--texto-2)]">
            Acompanhe as notas fiscais enviadas para autorização.
          </p>
        </div>
        {/* B4 do plano Mesa: Todas / Autorizados / Lixeira viraram abas */}
        <AbasNotas />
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
          cor="text-[var(--texto)]"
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
            ...(filiais ?? []).map((f) => ({
              valor: f.empresa_cnpj,
              label: `${rotuloFilial(f.empresa_cnpj)} (${f.notas})`,
            })),
          ]}
        />

        {/* Período por data de emissão */}
        <label className="flex items-center gap-1 text-xs text-[var(--texto-2)]">
          De
          <input
            type="date"
            value={dataDe}
            onChange={(e) => setFiltro('notasDataDe', e.target.value)}
            className="h-10 rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-3 text-sm text-[var(--texto-medio)] shadow-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
            aria-label="Data de emissão inicial"
          />
        </label>
        <label className="flex items-center gap-1 text-xs text-[var(--texto-2)]">
          até
          <input
            type="date"
            value={dataAte}
            onChange={(e) => setFiltro('notasDataAte', e.target.value)}
            className="h-10 rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-3 text-sm text-[var(--texto-medio)] shadow-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
            aria-label="Data de emissão final"
          />
        </label>

        {/* Abre/fecha o painel de Filtros Detalhados (fica logo abaixo) */}
        <button
          type="button"
          onClick={() => setFiltrosAbertos((v) => !v)}
          aria-expanded={filtrosAbertos}
          className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-sm font-medium transition-colors ${
            filtrosAbertos || qtdFiltrosDetalhados > 0
              ? 'border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100'
              : 'border-[var(--separador)] bg-[var(--fundo-elevado)] text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil-2)]'
          }`}
        >
          <Faders size={16} />
          Filtros detalhados
          {qtdFiltrosDetalhados > 0 && (
            <span className="ml-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-blue-600 px-1.5 text-[11px] font-semibold text-white">
              {qtdFiltrosDetalhados}
            </span>
          )}
          {filtrosAbertos ? <CaretUp size={14} /> : <CaretDown size={14} />}
        </button>

        <input
          type="search"
          value={busca}
          onChange={(e) => setFiltro('notasBusca', e.target.value)}
          placeholder="Buscar por emitente, número ou chave…"
          className="h-10 min-w-56 flex-1 rounded-full border border-[var(--separador)] bg-[var(--fundo-elevado)] px-4 text-sm text-[var(--texto-medio)] shadow-sm outline-none placeholder:text-[var(--texto-3)] focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
          aria-label="Buscar notas"
        />

        {temFiltro && (
          <button
            type="button"
            onClick={limparFiltros}
            className="inline-flex items-center gap-1 rounded-full px-3 py-2 text-xs font-medium text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-3)] hover:text-[var(--texto-medio)]"
          >
            <X size={13} />
            Limpar filtros
          </button>
        )}

        {!verDescartadas && (
          <>
            {/* Conferência da pilha impressa: a tela assume a MESMA ordem e o
                MESMO recorte do PDF organizado, pra ir passando nota por nota. */}
            <button
              type="button"
              onClick={() => setOrganizado(!organizado)}
              aria-pressed={organizado}
              title={
                organizado
                  ? 'Voltar pra ordem normal (mais recentes primeiro)'
                  : 'Lista as notas na MESMA ordem do PDF organizado (dia > fornecedor > filial), pra conferir a pilha impressa nota por nota'
              }
              className={`ml-auto inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium transition-colors ${
                organizado
                  ? 'bg-blue-600 text-white hover:bg-blue-700'
                  : 'border border-[var(--separador-forte)] bg-[var(--fundo-elevado)] text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil-2)]'
              }`}
            >
              <ListNumbers size={14} />
              {organizado ? 'Na ordem do PDF' : 'Ver na ordem do PDF'}
            </button>
            <button
              type="button"
              onClick={() => handleBaixarLote(false)}
              disabled={baixandoLote || baixandoOrganizado}
              title="Junta os PDF das notas filtradas num arquivo só (ordem da tela)"
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--acao-forte)] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[var(--acao-forte-hover)] disabled:opacity-50"
            >
              {baixandoLote ? (
                'Gerando…'
              ) : (
                <>
                  <DownloadSimple size={14} />
                  Baixar lote (PDF)
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => handleBaixarLote(true)}
              disabled={baixandoLote || baixandoOrganizado}
              title="PDF único agrupado por dia > fornecedor > filial — cada nota sai com o BOLETO dela logo atrás (quando o sistema tem o boleto)"
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--separador-forte)] bg-[var(--fundo-elevado)] px-4 py-2 text-xs font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-sutil-2)] disabled:opacity-50"
            >
              {baixandoOrganizado ? (
                'Organizando…'
              ) : (
                <>
                  <Files size={14} />
                  Baixar organizado (dia/fornecedor/filial)
                </>
              )}
            </button>
            {/* 30/07: a TELA na mesma ordem do PDF organizado — liga/desliga e
                fica lembrado; pra conferir contra o PDF sem pesquisar nota a nota. */}
            <button
              type="button"
              onClick={() => setFiltro('notasOrganizado', !verOrganizado)}
              title="Mostra a lista na mesma ordem do PDF organizado: dia de emissão > fornecedor > filial"
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium transition-colors ${
                verOrganizado
                  ? 'bg-blue-600 text-white hover:bg-blue-700'
                  : 'border border-[var(--separador-forte)] bg-[var(--fundo-elevado)] text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil-2)]'
              }`}
            >
              <SortAscending size={14} />
              {verOrganizado ? 'Vendo organizado' : 'Ver organizado'}
            </button>
          </>
        )}

        <button
          type="button"
          onClick={() => {
            setVerDescartadas((v) => !v)
            setPagina(1)
          }}
          className={`${verDescartadas ? 'ml-auto ' : ''}inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-medium transition-colors ${
            verDescartadas
              ? 'bg-amber-100 text-amber-800 hover:bg-amber-200'
              : 'text-[var(--texto-2)] hover:bg-[var(--fundo-sutil-3)] hover:text-[var(--texto-medio)]'
          }`}
        >
          {verDescartadas ? (
            <>
              <ArrowLeft size={14} />
              Voltar às notas
            </>
          ) : (
            <>
              <Prohibit size={14} />
              Ver descartadas
            </>
          )}
        </button>
      </div>

      {/* ---- Painel de Filtros Detalhados ---- */}
      {filtrosAbertos && (
        <div className="animate-sheet-in card space-y-5 p-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {/* Tipo de nota (categoria: aluguel, estoque, manutenção...) */}
            <div>
              <p className="mb-1.5 text-xs font-medium text-[var(--texto-2)]">Tipo de nota (categoria)</p>
              <SelectBonito
                valor={categoria}
                aoMudar={(v) => setFiltro('notasCategoria', v)}
                rotulo="Filtrar por categoria"
                opcoes={[
                  { valor: '', label: 'Todas as categorias' },
                  ...categorias.map((cat) => ({
                    valor: cat.nome,
                    label: cat.nome.charAt(0).toUpperCase() + cat.nome.slice(1),
                  })),
                ]}
              />
            </div>

            {/* Período por data de EMISSÃO — espelha os campos de cima, aqui
                dentro do painel pra ficar tudo junto */}
            <div>
              <p className="mb-1.5 text-xs font-medium text-[var(--texto-2)]">Emissão (data da nota)</p>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={dataDe}
                  onChange={(e) => setFiltro('notasDataDe', e.target.value)}
                  className="campo h-10 flex-1"
                  aria-label="Emissão de"
                />
                <span className="text-xs text-[var(--texto-3)]">até</span>
                <input
                  type="date"
                  value={dataAte}
                  onChange={(e) => setFiltro('notasDataAte', e.target.value)}
                  className="campo h-10 flex-1"
                  aria-label="Emissão até"
                />
              </div>
            </div>

            {/* Data de CRIAÇÃO (entrada no sistema) */}
            <div>
              <p className="mb-1.5 text-xs font-medium text-[var(--texto-2)]">Entrou no sistema (criação)</p>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={criadaDe}
                  onChange={(e) => setFiltro('notasCriadaDe', e.target.value)}
                  className="campo h-10 flex-1"
                  aria-label="Criada de"
                />
                <span className="text-xs text-[var(--texto-3)]">até</span>
                <input
                  type="date"
                  value={criadaAte}
                  onChange={(e) => setFiltro('notasCriadaAte', e.target.value)}
                  className="campo h-10 flex-1"
                  aria-label="Criada até"
                />
              </div>
            </div>

            {/* Faixa de valor (líquido) */}
            <div>
              <p className="mb-1.5 text-xs font-medium text-[var(--texto-2)]">Valor (R$)</p>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="decimal"
                  value={valorMinTxt}
                  onChange={(e) => setFiltro('notasValorMin', e.target.value)}
                  placeholder="mínimo"
                  className="campo h-10 flex-1"
                  aria-label="Valor mínimo"
                />
                <span className="text-xs text-[var(--texto-3)]">a</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={valorMaxTxt}
                  onChange={(e) => setFiltro('notasValorMax', e.target.value)}
                  placeholder="máximo"
                  className="campo h-10 flex-1"
                  aria-label="Valor máximo"
                />
              </div>
            </div>

            {/* Placa específica */}
            <div>
              <p className="mb-1.5 text-xs font-medium text-[var(--texto-2)]">Placa</p>
              <input
                type="text"
                value={placaFiltro}
                onChange={(e) => setFiltro('notasPlaca', e.target.value)}
                placeholder="ex.: ABC1D23"
                className="campo h-10 w-full uppercase"
                aria-label="Placa"
              />
            </div>
          </div>

          {/* Marcadores (sim/não) */}
          <div>
            <p className="mb-2 text-xs font-medium text-[var(--texto-2)]">Marcadores</p>
            <div className="flex flex-wrap gap-2">
              {[
                { on: semPlaca, campo: 'notasSemPlaca' as const, label: 'Sem placa', Icone: Warning },
                {
                  on: comRessalva,
                  campo: 'notasComRessalva' as const,
                  label: 'Com ressalva',
                  Icone: NotePencil,
                },
                {
                  on: recorrente,
                  campo: 'notasRecorrente' as const,
                  label: 'Recorrente',
                  Icone: ArrowsClockwise,
                },
                {
                  on: comRetencao,
                  campo: 'notasComRetencao' as const,
                  label: 'Com retenção',
                  Icone: CurrencyDollar,
                },
                {
                  on: rotaEstoque,
                  campo: 'notasRotaEstoque' as const,
                  label: 'Fila do estoque',
                  Icone: Package,
                },
                {
                  on: pedeCodigo,
                  campo: 'notasPedeCodigo' as const,
                  label: 'Pede código',
                  Icone: ListNumbers,
                },
                {
                  on: despesasGerais,
                  campo: 'notasDespesasGerais' as const,
                  label: 'Despesas gerais',
                  Icone: Receipt,
                },
              ].map((m) => (
                <button
                  key={m.campo}
                  type="button"
                  onClick={() => setFiltro(m.campo, !m.on)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors ${
                    m.on
                      ? 'border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100'
                      : 'border-[var(--separador)] bg-[var(--fundo-elevado)] text-[var(--texto-medio)] hover:bg-[var(--fundo-sutil-2)]'
                  }`}
                >
                  <m.Icone size={15} />
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {temFiltro && (
            <div className="flex justify-end border-t border-[var(--separador)] pt-4">
              <button
                type="button"
                onClick={limparFiltros}
                className="inline-flex items-center gap-1 rounded-full px-3 py-2 text-xs font-medium text-[var(--texto-2)] transition-colors hover:bg-[var(--fundo-sutil-3)] hover:text-[var(--texto-medio)]"
              >
                <X size={13} />
                Limpar todos os filtros
              </button>
            </div>
          )}
        </div>
      )}

      {/* Barra de ação em lote: enviar ao gestor (pendentes) ou gerar guia (autorizadas) */}
      {selecionadas.size > 0 && !somenteLeitura && !verDescartadas && (
        <div className="rounded-2xl border border-blue-100 bg-blue-50 px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-medium text-blue-900">
              {selecionadas.size} nota{selecionadas.size > 1 ? 's' : ''} selecionada
              {selecionadas.size > 1 ? 's' : ''}
              {foraDaPagina > 0 && (
                <span className="ml-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                  {foraDaPagina} em outras páginas
                </span>
              )}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelecionadas(new Set())
                  setConfirmandoExclusao(false)
                }}
                className="rounded-full px-4 py-2 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-elevado)]"
              >
                Limpar
              </button>
              <button
                type="button"
                onClick={gerarDanfesLote}
                disabled={gerandoDanfes}
                title="Gera e baixa o DANFE de cada nota selecionada (só NF-e)"
                className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-[var(--fundo-elevado)] px-5 py-2 text-sm font-semibold text-blue-700 transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {gerandoDanfes ? (
                  'Gerando…'
                ) : (
                  <>
                    <FilePdf size={16} />
                    Gerar DANFEs
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setConfirmandoExclusao(true)}
                disabled={excluindo}
                className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-[var(--fundo-elevado)] px-5 py-2 text-sm font-semibold text-red-700 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash size={16} />
                Excluir
              </button>
              <button
                type="button"
                onClick={() => setNotasGuia(notasSelecionadas)}
                disabled={!podeGerarGuia}
                title={motivoGuia ?? ''}
                className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-[var(--fundo-elevado)] px-5 py-2 text-sm font-semibold text-blue-700 transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Receipt size={16} />
                Gerar guia de pagamento
              </button>
              {/* 9.4 — ações em LOTE com plano consumível: trocar o aprovador
                  de várias de uma vez, e autorizar direto em massa. */}
              <SelectBonito
                valor=""
                aoMudar={(v) => {
                  if (v) abrirPlano('trocar_aprovador', v)
                }}
                rotulo="Trocar o aprovador das selecionadas"
                opcoes={[
                  { valor: '', label: 'Trocar aprovador de todas…' },
                  ...gestores
                    .filter((g) => g.ativo)
                    .map((g) => ({ valor: g.id, label: `Passar para: ${g.nome}` })),
                  { valor: 'estoque', label: 'Passar para: Estoque' },
                ]}
              />
              <button
                type="button"
                onClick={() => abrirPlano('autorizar_admin')}
                disabled={planoMut.isPending}
                title="Autoriza as selecionadas você mesmo (mostra antes o que está bloqueado e os avisos)"
                className="inline-flex items-center gap-1.5 rounded-full border border-green-200 bg-[var(--fundo-elevado)] px-5 py-2 text-sm font-semibold text-green-700 transition-colors hover:bg-green-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {planoMut.isPending ? (
                  'Calculando…'
                ) : (
                  <>
                    <CheckCircle size={15} weight="fill" /> Autorizar direto
                  </>
                )}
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
              {selecaoEnviavel && (
                <button
                  type="button"
                  onClick={adicionarSelecionadasAoLink}
                  disabled={adicionarLinkMut.isPending}
                  title="Coloca as notas na página fixa do aprovador, sem enviar mensagem"
                  className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-[var(--fundo-elevado)] px-5 py-2 text-sm font-semibold text-blue-700 transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {adicionarLinkMut.isPending ? (
                    'Adicionando…'
                  ) : (
                    <>
                      <LinkSimple size={16} />
                      Adicionar ao link
                    </>
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => setConfirmandoEnvio(true)}
                disabled={enviarLoteMut.isPending || !selecaoEnviavel}
                title={selecaoEnviavel ? '' : 'Só notas ainda não autorizadas vão pro gestor'}
                className="btn-primary inline-flex items-center gap-1.5 px-5 disabled:cursor-not-allowed"
              >
                <PaperPlaneTilt size={16} />
                Enviar ao gestor
              </button>
            </div>
          </div>
          {linkLoteMsg && (
            <p className="mt-2 text-xs text-blue-800/80">{linkLoteMsg}</p>
          )}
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
                  className="rounded-full px-4 py-2 text-sm font-medium text-[var(--texto-medio)] transition-colors hover:bg-[var(--fundo-elevado)]"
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
            <p className="mt-2 text-xs text-blue-800/80">{motivoGuia}</p>
          )}
          {overrideGestor && selecaoEnviavel && (
            <p className="mt-2 text-xs text-blue-800/80">
              <ArrowBendUpRight size={13} className="inline align-[-0.15em]" /> Todas irão para{' '}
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
              <Package size={14} className="shrink-0" />
              <span>
                Pedir códigos de estoque na aprovação (o gestor digita o código de cada item; o
                PDF sai com a página dos códigos)
              </span>
            </label>
          )}
        </div>
      )}

      {isError && (
        <div className="rounded-3xl border border-red-100 bg-red-50 p-5 text-sm text-red-700">
          {(error as Error).message}
        </div>
      )}

      {organizado && !verDescartadas && (
        <div className="flex flex-wrap items-center gap-2 rounded-3xl border border-blue-100 bg-blue-50 px-5 py-3 text-sm text-blue-900">
          <ListNumbers size={16} className="shrink-0" />
          <span>
            Mesma ordem do <strong>PDF organizado</strong>: por dia de emissão, depois
            fornecedor (A-Z), depois filial. Cada linha traz o número da sequência —
            confira a pilha impressa de cima pra baixo. Aparecem{' '}
            <strong>todas</strong> as {paginacao ? <strong>{paginacao.total}</strong> : ''} notas
            do filtro; as marcadas com <span className="font-semibold text-amber-700">—</span> no
            lugar do número <strong>não saem no arquivo</strong> (ainda sem PDF), mas estão no
            sistema.
          </span>
          <button
            type="button"
            onClick={() => setOrganizado(false)}
            className="ml-auto shrink-0 rounded-full px-3 py-1 text-xs font-semibold text-blue-800 transition-colors hover:bg-blue-100"
          >
            Voltar pra ordem normal
          </button>
        </div>
      )}

      <Colapsavel variante="nu" id="lista-notas" titulo="Notas">
      <div className="overflow-hidden card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-max text-left text-sm">
            <thead>
              <tr className="text-xs font-medium uppercase tracking-wide text-[var(--texto-2)]">
                <th className="px-4 py-2.5">
                  <input
                    type="checkbox"
                    checked={todasSelecionadas}
                    onChange={alternarTodas}
                    disabled={idsEnviaveis.length === 0 || somenteLeitura}
                    className="h-4 w-4 accent-blue-600"
                    aria-label="Selecionar todas as que podem ser enviadas"
                  />
                </th>
                <th className="px-4 py-2.5">Emitente</th>
                <th className="px-4 py-2.5">Número</th>
                <th className="px-4 py-2.5">Filial</th>
                <th className="px-4 py-2.5">Placa</th>
                <th className="px-4 py-2.5">Valor</th>
                <th className="px-4 py-2.5">Aprovador</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Venc. boleto</th>
                <th className="px-4 py-2.5">Criada em</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <LinhasSkeleton />
              ) : notas.length === 0 ? (
                <tr className="border-t border-[var(--separador)]">
                  <td colSpan={NUM_COLUNAS} className="px-4 py-14 text-center">
                    <p className="text-sm text-[var(--texto-2)]">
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
                notas.map((nota, i) => {
                  // No modo organizado, uma faixa marca a virada de DIA (é
                  // assim que a pilha impressa está separada) e a numeração
                  // segue GLOBAL entre páginas — "estou na 63 de 187".
                  const diaAtual = nota.data_emissao?.slice(0, 10) ?? null
                  const diaAnterior = i > 0 ? (notas[i - 1].data_emissao?.slice(0, 10) ?? null) : undefined
                  const novoDia = organizado && !verDescartadas && diaAtual !== diaAnterior
                  const posicao = (paginacao ? (paginacao.pagina - 1) * POR_PAGINA : 0) + i + 1
                  return (
                    <Fragment key={nota.id}>
                      {novoDia && (
                        <tr className="border-t border-[var(--separador)] bg-[var(--fundo-sutil-2)]">
                          <td
                            colSpan={NUM_COLUNAS}
                            className="px-4 py-1.5 text-xs font-semibold text-[var(--texto-medio)]"
                          >
                            {diaAtual
                              ? `Emitidas em ${dataBr(diaAtual)}`
                              : 'Sem data de emissão (vão no fim, como no PDF)'}
                          </td>
                        </tr>
                      )}
                      <LinhaNota
                        nota={nota}
                        posicao={organizado && !verDescartadas ? posicao : null}
                        marcada={selecionadas.has(nota.id)}
                        podeSelecionar={
                          !somenteLeitura && (ENVIAVEIS.has(nota.status) || PAGAVEIS.has(nota.status))
                        }
                        onAlternar={alternar}
                        onAbrir={abrir}
                        onPrefetch={prefetchNota}
                        gestores={gestores}
                        onTrocarAprovador={trocarAprovador}
                        onDefinirPadrao={definirPadraoAprovador}
                        salvandoAprovador={editarNotaMut.isPending || padraoMut.isPending}
                        onCancelarAgendamento={cancelarAgendamento}
                        agendamentoOcupado={agendamentoMut.isPending}
                      />
                    </Fragment>
                  )
                })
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
            porPagina={POR_PAGINA}
            onPorPagina={(v) => {
              setPorPagina(v)
              setPagina(1)
            }}
            className="border-t border-[var(--separador)] px-4 py-3"
          />
        )}
      </div>
      </Colapsavel>

      {confirmandoEnvio && (
        <ModalConfirmarEnvio
          notas={notasSelecionadas}
          foraDaPagina={foraDaPagina}
          destinoOverride={gestores.find((g) => g.id === overrideGestor) ?? null}
          pedirEstoque={pedirEstoque}
          enviando={enviarLoteMut.isPending}
          onConfirmar={confirmarEnvio}
          onFechar={() => setConfirmandoEnvio(false)}
        />
      )}

      {plano && (
        <ModalPlanoLote
          plano={plano}
          titulo={
            plano.acao === 'autorizar_admin'
              ? 'Autorizar direto em lote'
              : `Trocar o aprovador para ${plano.destino_nome ?? '—'}`
          }
          descricao={
            plano.acao === 'autorizar_admin'
              ? 'Você assume a decisão destas notas (fica registrado no seu nome). Confira os avisos antes.'
              : escopoLote === 'padrao'
                ? 'Muda o aprovador destas notas E grava esse aprovador como PADRÃO dos fornecedores envolvidos.'
                : 'Muda só estas notas — o padrão dos fornecedores não é alterado.'
          }
          aplicando={aplicarMut.isPending}
          onAplicar={aplicarPlano}
          onFechar={() => setPlano(null)}
        >
          {plano.acao === 'trocar_aprovador' && (
            <div className="mt-4 rounded-2xl border border-[var(--separador)] p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--texto-2)]">
                Alcance da troca
              </p>
              <label className="mt-2 flex cursor-pointer items-start gap-2 text-sm text-[var(--texto-medio)]">
                <input
                  type="radio"
                  name="escopo-lote"
                  checked={escopoLote === 'nota'}
                  onChange={() => setEscopoLote('nota')}
                  className="mt-1 accent-blue-600"
                />
                <span>
                  <strong>Só estas notas</strong> — desvio pontual, o fornecedor continua como está.
                </span>
              </label>
              <label className="mt-1.5 flex cursor-pointer items-start gap-2 text-sm text-[var(--texto-medio)]">
                <input
                  type="radio"
                  name="escopo-lote"
                  checked={escopoLote === 'padrao'}
                  onChange={() => setEscopoLote('padrao')}
                  className="mt-1 accent-blue-600"
                />
                <span>
                  <strong>Virar o padrão do fornecedor</strong> — as próximas notas destes CNPJs já
                  vêm com este aprovador.
                </span>
              </label>
            </div>
          )}
        </ModalPlanoLote>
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
