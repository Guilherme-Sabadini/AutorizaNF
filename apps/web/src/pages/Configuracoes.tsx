// Tela de Configurações (Etapa 4/5): destinatários que aprovam as notas.
// - Gestores de MANUTENÇÃO (Norte/Sul): editam nome, WhatsApp e UFs (chips).
// - Outros APROVADORES (avulsos): nome + WhatsApp, criados/removidos aqui.
// Os avisos de UF duplicada / sem gestor olham só os de manutenção, ao vivo.
import {
  ArrowsClockwise,
  CircleHalf,
  Check,
  LinkSimple,
  Moon,
  SealCheck,
  Warning,
  WarningOctagon,
  Sun,
  X,
} from '@phosphor-icons/react'
import { Fragment, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import {
  alternarAtivoGestor,
  atualizarGestor,
  criarCategoria,
  criarDelegacao,
  criarDestinatario,
  definirPinGestor,
  excluirCategoria,
  excluirDelegacao,
  excluirDestinatario,
  listarCategorias,
  listarDelegacoes,
  listarGestores,
  obterGastoIaHoje,
  obterLinkPaginaAprovador,
  removerPinGestor,
  reprocessarItens,
  type Categoria,
  type Delegacao,
  type Gestor,
  type TipoAviso,
} from '../lib/api'
import {
  useConfiguracoes,
  useLinterRoteamento,
  useSalvarConfiguracoes,
} from '../hooks/queries'
import { useTitulo } from '../lib/titulo'
import { usePreferencias, type LarguraLayout, type Tema } from '../stores/preferencias'
import { useSessao } from '../stores/sessao'
import { podeGerenciarUsuarios } from '../lib/permissoes'
import SecaoUsuarios from '../components/SecaoUsuarios'
import SelectBonito from '../components/SelectBonito'
import Colapsavel from '../components/Colapsavel'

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

// Rótulos e ajuda dos tipos de aviso (Etapa 4 — liga/desliga na seção Avisos)
const AVISOS_INFO: { tipo: TipoAviso; label: string; ajuda: string }[] = [
  { tipo: 'duplicata', label: 'Possível duplicata', ajuda: 'Nota igual a uma já cadastrada' },
  { tipo: 'filial', label: 'Possível filial', ajuda: 'CNPJ novo com raiz já conhecida' },
  { tipo: 'nome_parecido', label: 'Nomes parecidos', ajuda: 'Fornecedores com nome quase igual' },
  { tipo: 'divergencia', label: 'Divergência de dados', ajuda: 'NFS-e manual com CNPJ desconhecido' },
  { tipo: 'fornecedor_bloqueado', label: 'Fornecedor bloqueado', ajuda: 'Nota cadastrada de um CNPJ marcado como bloqueado' },
  { tipo: 'sla_parada', label: 'Nota parada (SLA)', ajuda: 'Nota há mais de 48h aguardando o gestor' },
  { tipo: 'conta_recorrente', label: 'Conta recorrente vencendo', ajuda: 'Lembrete de vencimento das contas recorrentes com alerta configurado' },
  { tipo: 'lote_concluido', label: 'Lote conferido pelo gestor', ajuda: 'Um gestor concluiu a autorização de um lote enviado por link' },
  { tipo: 'estoque_acao', label: 'Ação do estoque', ajuda: 'O pessoal do estoque autorizou, recusou ou conferiu uma nota com código' },
  { tipo: 'troca_precipitada', label: 'Troca antes da hora', ajuda: 'A mesma peça essencial foi comprada de novo pro mesmo caminhão antes do intervalo esperado' },
  { tipo: 'preco_acima_padrao', label: 'Preço acima do padrão', ajuda: 'Uma NF-e trouxe um item mais caro que o normal do próprio histórico daquele fornecedor' },
  { tipo: 'preco_acordado_furado', label: 'Acima do combinado', ajuda: 'Chegou uma nota com item acima do preço que você combinou com o fornecedor' },
  { tipo: 'fornecedor_novo', label: 'Fornecedor novo', ajuda: 'Primeira nota de um CNPJ — confira cadastro e dados de pagamento antes de pagar' },
  { tipo: 'robo_mudo', label: 'Robô parado', ajuda: 'O baixador de NF-e/NFS-e não reporta uma rodada há horas — nenhuma nota nova está entrando' },
  { tipo: 'ingestao_atrasada', label: 'Filial sem baixar', ajuda: 'CNPJ só tomando bloqueio 656 ou com fila grande na Receita' },
  { tipo: 'resumo_descartes', label: 'Resumo do filtro de posto', ajuda: 'Toda segunda: quantas notas de posto o filtro descartou na semana e quanto somavam' },
  { tipo: 'recorrente_sem_nota', label: 'Recorrente sem nota no mês', ajuda: 'Fornecedor que fatura todo mês e este mês está acabando sem nota dele' },
  { tipo: 'itens_nao_gravados', label: 'Itens fora do custo', ajuda: 'Uma nota foi cadastrada mas os itens não entraram no histórico de custo (dá pra completar com "Reconstruir histórico")' },
  { tipo: 'aplicacao_divergente', label: 'Peça fora da aplicação', ajuda: 'Item que sempre foi comprado pro mesmo modelo de caminhão apareceu pra outro — placa errada na nota, peça errada ou veículo novo' },
  { tipo: 'nota_devolvida', label: 'Aprovador devolveu a nota', ajuda: 'Alguém disse "não é minha" — indicando o responsável certo ou devolvendo pra sua triagem' },
  { tipo: 'envio_agendado', label: 'Notas enviadas sozinhas', ajuda: 'Resumo do que a janela de arrependimento mandou pro aprovador automaticamente' },
  { tipo: 'boleto_casado', label: 'Boleto casado por email', ajuda: 'Boleto que chegou no boletos@ e casou sozinho com a nota (vira registro na aba Atividade)' },
  { tipo: 'boleto_pendente', label: 'Boleto por email pendente', ajuda: 'Boleto que chegou por email mas não casou com nota nenhuma (ou ficou ambíguo/ilegível)' },
]

interface Rascunho {
  nome: string
  whatsapp: string
  ufs: string[]
}

// Estilo canônico de input do design system (index.css)
const inputClasses = 'campo'

function CaixaErro({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-red-100 bg-red-50 p-4 text-sm text-red-700">
      {children}
    </div>
  )
}

function SkeletonCard() {
  return (
    <div className="card p-6">
      <div className="skeleton h-5 w-40" />
      <div className="mt-5 space-y-4">
        <div className="skeleton h-11 w-full" />
        <div className="skeleton h-11 w-full" />
        <div className="skeleton h-24 w-full" />
      </div>
    </div>
  )
}

// Seção que recolhe/expande ao clicar no título — pra poupar rolagem nas
// Configurações. Fininho wrapper do componente-padrão `Colapsavel` (variante
// 'nu', sem card em volta), só com o rótulo em CAIXA ALTA cinza das seções de
// Configurações. Lembra o estado NESTE navegador (localStorage).
function SecaoRecolhivel({
  id,
  titulo,
  children,
}: {
  id: string
  titulo: string
  children: React.ReactNode
}) {
  return (
    <Colapsavel
      id={`cfg-${id}`}
      variante="nu"
      titulo={
        <span className="text-sm font-semibold uppercase tracking-wide text-[var(--texto-2)]">
          {titulo}
        </span>
      }
    >
      {children}
    </Colapsavel>
  )
}

// Ajustes gerais (Etapa 4): numeração/vencimento da guia + liga-desliga dos
// avisos. Usa React Query (config é cacheada e reusada pelo modal da guia).
function AjustesGerais() {
  const { data: config, isLoading } = useConfiguracoes()
  const salvar = useSalvarConfiguracoes()
  // Item 13 — linter do roteamento (só leitura, cache de 5 min)
  const linter = useLinterRoteamento()

  const [prefixo, setPrefixo] = useState('GP')
  const [vencDias, setVencDias] = useState('7')
  const [avisos, setAvisos] = useState<Record<TipoAviso, boolean>>({
    duplicata: true,
    filial: true,
    nome_parecido: true,
    divergencia: true,
    fornecedor_bloqueado: true,
    sla_parada: true,
    conta_recorrente: true,
    lote_concluido: true,
    estoque_acao: true,
    troca_precipitada: true,
    preco_acima_padrao: true,
    preco_acordado_furado: true,
    fornecedor_novo: true,
    robo_mudo: true,
    ingestao_atrasada: true,
    resumo_descartes: true,
    recorrente_sem_nota: true,
    itens_nao_gravados: true,
    aplicacao_divergente: true,
    nota_devolvida: true,
    envio_agendado: true,
    boleto_casado: true,
    boleto_pendente: true,
  })
  // Item 1 — janela de arrependimento (minutos; '0' = desligada)
  const [janelaMin, setJanelaMin] = useState('0')
  // Boletos por email (29/07): palavras de assunto que descartam direto
  const [palavrasDescarte, setPalavrasDescarte] = useState<string[]>([])
  const [novaPalavra, setNovaPalavra] = useState('')
  // Fase 2 (04/08): auto-descarte de comprovante pela IA
  const [autoDescarte, setAutoDescarte] = useState(true)
  // Fase 3 (06/08): fatura/guia vira nota sozinha
  const [faturaAuto, setFaturaAuto] = useState(true)
  // Freio de custo (10/08): IA automática no email + teto diário
  const [iaAutomatica, setIaAutomatica] = useState(true)
  const [iaTeto, setIaTeto] = useState('40')
  const [gastoIa, setGastoIa] = useState<{ pesadas: number; texto: number } | null>(null)

  useEffect(() => {
    if (config) {
      setPrefixo(config.guia_prefixo)
      setVencDias(String(config.guia_vencimento_dias))
      setAvisos(config.avisos_ativos)
      setJanelaMin(String(config.janela_envio_min ?? 0))
      setPalavrasDescarte(config.boletos_assuntos_descarte ?? [])
      setAutoDescarte(config.auto_descarte_comprovante ?? true)
      setFaturaAuto(config.fatura_automatica ?? true)
      setIaAutomatica(config.ia_email_automatica ?? true)
      setIaTeto(String(config.ia_teto_diario ?? 40))
    }
  }, [config])

  useEffect(() => {
    obterGastoIaHoje()
      .then(setGastoIa)
      .catch(() => setGastoIa(null))
  }, [])

  function adicionarPalavraDescarte() {
    const p = novaPalavra.trim().toLowerCase()
    if (p.length < 3 || p.length > 40) {
      toast.error('A palavra precisa ter de 3 a 40 letras.')
      return
    }
    if (palavrasDescarte.includes(p)) {
      toast.error('Essa palavra já está na lista.')
      return
    }
    setPalavrasDescarte((atual) => [...atual, p])
    setNovaPalavra('')
  }

  function salvarPalavrasDescarte() {
    salvar.mutate(
      { boletos_assuntos_descarte: palavrasDescarte },
      { onSuccess: () => toast.success('Lista de descarte salva.') },
    )
  }

  function salvarGuias() {
    const p = prefixo.trim().toUpperCase()
    if (!/^[A-Z0-9]{1,8}$/.test(p)) {
      toast.error('Prefixo inválido — use de 1 a 8 letras/números (ex.: GP).')
      return
    }
    const dias = Number(vencDias)
    if (!Number.isInteger(dias) || dias < 0 || dias > 180) {
      toast.error('Vencimento padrão inválido — informe um número de 0 a 180 dias.')
      return
    }
    salvar.mutate(
      { guia_prefixo: p, guia_vencimento_dias: dias },
      { onSuccess: () => toast.success('Ajustes das guias salvos.') },
    )
  }

  function salvarJanela() {
    const min = Number(janelaMin)
    if (!Number.isInteger(min) || min < 0 || min > 1440) {
      toast.error('Informe minutos de 0 (desligado) a 1440.')
      return
    }
    salvar.mutate(
      { janela_envio_min: min },
      {
        onSuccess: () =>
          toast.success(
            min > 0
              ? `Janela ligada: as notas novas saem sozinhas em ${min} min.`
              : 'Janela desligada — nada sai sem o seu clique.',
          ),
      },
    )
  }

  function salvarAvisos() {
    salvar.mutate(
      { avisos_ativos: avisos },
      { onSuccess: () => toast.success('Ajustes dos avisos salvos.') },
    )
  }

  if (isLoading) return <SkeletonCard />

  return (
    <>
      {/* Guias de pagamento */}
      <SecaoRecolhivel id="guias" titulo="Guias de pagamento">
      <div className="card p-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">
              Prefixo do número
            </label>
            <input
              type="text"
              value={prefixo}
              onChange={(e) => setPrefixo(e.target.value.toUpperCase().slice(0, 8))}
              placeholder="GP"
              className={`${inputClasses} border-[var(--separador)] focus:border-blue-400`}
            />
            <p className="mt-1.5 text-xs text-[var(--texto-2)]">
              Ex.: <strong>{(prefixo || 'GP')}-{new Date().getFullYear()}-0001</strong>
            </p>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">
              Vencimento sugerido (dias)
            </label>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={180}
              value={vencDias}
              onChange={(e) => setVencDias(e.target.value)}
              placeholder="7"
              className={`${inputClasses} border-[var(--separador)] focus:border-blue-400`}
            />
            <p className="mt-1.5 text-xs text-[var(--texto-2)]">
              No modal da guia, o vencimento vem preenchido com hoje + esses dias.
            </p>
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <button type="button" onClick={salvarGuias} disabled={salvar.isPending} className="btn-primary px-6">
            {salvar.isPending ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </div>
      </SecaoRecolhivel>

      {/* Item 13 — LINTER DO ROTEAMENTO: configuração incoerente vira erro
          visível (a auditoria de 26/07 achou isso à mão; agora é contínuo). */}
      <SecaoRecolhivel id="linter" titulo="Saúde do roteamento">
        <div className="card p-6">
          {linter.isLoading ? (
            <p className="text-sm text-[var(--texto-2)]">Conferindo…</p>
          ) : !linter.data || linter.data.total === 0 ? (
            <p className="text-sm text-emerald-800">
              <SealCheck size={15} weight="fill" className="mr-1 inline align-[-0.15em]" />
              Nenhuma incoerência: regras, UFs, fornecedores e delegações apontam pra
              aprovadores que existem e estão ativos.
            </p>
          ) : (
            <>
              <p className="text-sm text-[var(--texto-2)]">
                {linter.data.total} ponto{linter.data.total > 1 ? 's' : ''} de atenção
                {linter.data.altas > 0 && (
                  <span className="font-semibold text-red-700">
                    {' '}
                    · {linter.data.altas} que já está{linter.data.altas > 1 ? 'ão' : ''} quebrando
                    o roteamento
                  </span>
                )}
                . Nada é consertado sozinho — cada caso pede a sua decisão.
              </p>
              <div className="mt-3 space-y-2">
                {linter.data.problemas.map((p, i) => (
                  <div
                    key={i}
                    className={`rounded-2xl border p-3 ${
                      p.severidade === 'alta'
                        ? 'border-red-200 bg-red-50'
                        : 'border-amber-200 bg-amber-50/60'
                    }`}
                  >
                    <p
                      className={`text-sm font-semibold ${
                        p.severidade === 'alta' ? 'text-red-800' : 'text-amber-900'
                      }`}
                    >
                      {p.severidade === 'alta' ? (
                        <WarningOctagon size={14} weight="fill" className="mr-1 inline align-[-0.15em]" />
                      ) : (
                        <Warning size={14} weight="fill" className="mr-1 inline align-[-0.15em]" />
                      )}
                      {p.titulo}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--texto-medio)]">{p.detalhe}</p>
                    <Link
                      to={p.onde}
                      className="mt-1 inline-block text-xs font-medium text-blue-600 hover:underline"
                    >
                      Ir resolver ›
                    </Link>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </SecaoRecolhivel>

      {/* Item 1 — janela de arrependimento (envio automático ao aprovador) */}
      <SecaoRecolhivel id="janela" titulo="Envio automático ao aprovador (janela de arrependimento)">
        <div className="card p-6">
          <p className="text-sm text-[var(--texto-2)]">
            Com a janela ligada, toda nota nova <strong>com aprovador definido</strong> já entra
            agendada: aparece na lista com <em>"vai pro Fulano em 28 min"</em> e, se você não
            cancelar, ela vai sozinha pra fila dele. Você mantém o veto — cancelar é um clique.
          </p>
          <p className="mt-2 text-sm text-[var(--texto-2)]">
            Por que ajuda: hoje a nota espera <strong>dias</strong> na sua mesa até você clicar
            "enviar", enquanto o aprovador decide em meia hora. Nota de fornecedor bloqueado,
            de estoque ou sem aprovador <strong>nunca</strong> entra na janela.
          </p>
          <div className="mt-4 max-w-xs">
            <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">
              Minutos de espera (0 = desligado)
            </label>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={1440}
              value={janelaMin}
              onChange={(e) => setJanelaMin(e.target.value)}
              placeholder="0"
              className={`${inputClasses} border-[var(--separador)] focus:border-blue-400`}
            />
            <p className="mt-1.5 text-xs text-[var(--texto-2)]">
              {Number(janelaMin) > 0
                ? `Cada nota nova sai sozinha ${Number(janelaMin)} min depois de entrar.`
                : 'Desligado — nada sai sem você clicar (comportamento de sempre).'}
            </p>
          </div>
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={salvarJanela}
              disabled={salvar.isPending}
              className="btn-primary px-6"
            >
              {salvar.isPending ? 'Salvando…' : 'Salvar'}
            </button>
          </div>
        </div>
      </SecaoRecolhivel>

      {/* Boletos por email (29/07): lista branca + palavras de descarte */}
      <SecaoRecolhivel id="boletos-email" titulo="Boletos por email">
        {/* Freio de custo da IA (10/08): painel de gasto + toggle + teto */}
        <div className="card mb-4 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-[var(--texto)]">Uso da IA (créditos)</h3>
            {gastoIa && (
              <p className="text-sm text-[var(--texto-2)]">
                Hoje:{' '}
                <strong className="text-[var(--texto)]">
                  {gastoIa.pesadas} leitura{gastoIa.pesadas === 1 ? '' : 's'} de documento
                </strong>{' '}
                (teto {iaTeto}) · {gastoIa.texto} chamada{gastoIa.texto === 1 ? '' : 's'} de texto
              </p>
            )}
          </div>
          <label className="mt-4 flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={iaAutomatica}
              onChange={(e) => {
                const v = e.target.checked
                setIaAutomatica(v)
                salvar.mutate(
                  { ia_email_automatica: v },
                  {
                    onSuccess: () =>
                      toast.success(
                        v ? 'Leitura automática por IA ligada.' : 'Leitura automática desligada — agora só pelo botão "Ler com IA".',
                      ),
                    onError: () => setIaAutomatica(!v),
                  },
                )
              }}
              className="mt-0.5 h-5 w-5 shrink-0 rounded accent-blue-600"
            />
            <span className="text-sm">
              <span className="font-medium text-[var(--texto)]">
                Leitura automática por IA (só documento comprovadamente nosso)
              </span>
              <span className="mt-0.5 block text-xs text-[var(--texto-2)]">
                A IA só lê um PDF quando a leitura por regra falhou <strong>e</strong> o documento
                tem o CNPJ/nome da Barbieri impresso — no máximo <strong>1 chamada</strong> por
                documento. Foto e scan <strong>nunca</strong> são lidos sozinhos (use o botão "Ler
                com IA" na área Boletos). Desligado, nada gasta sem clique seu.
              </span>
            </span>
          </label>
          <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-[var(--separador)] pt-4">
            <label className="text-sm">
              <span className="mb-1 block text-xs font-medium text-[var(--texto-2)]">
                Teto diário de leituras de documento
              </span>
              <input
                type="number"
                min={1}
                max={500}
                value={iaTeto}
                onChange={(e) => setIaTeto(e.target.value)}
                className={`${inputClasses} w-28`}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                const v = parseInt(iaTeto, 10)
                if (!Number.isInteger(v) || v < 1 || v > 500) {
                  toast.error('Informe um teto de 1 a 500.')
                  return
                }
                salvar.mutate(
                  { ia_teto_diario: v },
                  { onSuccess: () => toast.success(`Teto diário salvo: ${v} leituras.`) },
                )
              }}
              disabled={salvar.isPending}
              className="btn-primary px-6"
            >
              Salvar teto
            </button>
            <p className="w-full text-xs text-[var(--texto-2)]">
              Estourou o teto, o documento fica <strong>aguardando</strong> e entra sozinho no dia
              seguinte (ou na hora, pelo botão "Ler com IA"). O resumo das notas e outras chamadas
              só de texto não contam no teto — são as baratas.
            </p>
          </div>
        </div>

        {/* Fase 2 (04/08): auto-descarte de comprovante pela IA */}
        <div className="card mb-4 p-6">
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={autoDescarte}
              onChange={(e) => {
                const v = e.target.checked
                setAutoDescarte(v)
                salvar.mutate(
                  { auto_descarte_comprovante: v },
                  {
                    onSuccess: () =>
                      toast.success(v ? 'Auto-descarte ligado.' : 'Auto-descarte desligado.'),
                    onError: () => setAutoDescarte(!v),
                  },
                )
              }}
              className="mt-0.5 h-5 w-5 shrink-0 rounded accent-blue-600"
            />
            <span className="text-sm">
              <span className="font-medium text-[var(--texto)]">
                Descartar comprovante de descarga/chapa automaticamente
              </span>
              <span className="mt-0.5 block text-xs text-[var(--texto-2)]">
                Quando a IA reconhece com alta confiança um recibo de descarga/chapa/acerto (o
                reembolso de motorista, que não é boleto), ele vai sozinho pros descartados e o
                aviso do sino é arquivado. <strong>Sempre recuperável</strong> (botão Reprocessar).
                Boleto, nota e fatura nunca são tocados por isto.
              </span>
            </span>
          </label>

          <label className="mt-4 flex cursor-pointer items-start gap-3 border-t border-[var(--separador)] pt-4">
            <input
              type="checkbox"
              checked={faturaAuto}
              onChange={(e) => {
                const v = e.target.checked
                setFaturaAuto(v)
                salvar.mutate(
                  { fatura_automatica: v },
                  {
                    onSuccess: () =>
                      toast.success(v ? 'Fatura automática ligada.' : 'Fatura automática desligada.'),
                    onError: () => setFaturaAuto(!v),
                  },
                )
              }}
              className="mt-0.5 h-5 w-5 shrink-0 rounded accent-blue-600"
            />
            <span className="text-sm">
              <span className="font-medium text-[var(--texto)]">
                Cadastrar fatura e guia de tributo automaticamente
              </span>
              <span className="mt-0.5 block text-xs text-[var(--texto-2)]">
                Conta de energia, telefone, água e guias (GNRE/DARF) que chegam por email viram
                nota sozinhas, com fornecedor, valor, vencimento e o PDF — prontas pra você
                conferir e pagar. Entram como <strong>"recebida"</strong>: nunca são autorizadas
                nem pagas sozinhas. Nota fiscal comum não entra por aqui (é lida do documento).
              </span>
            </span>
          </label>
        </div>
        <div className="card p-6">
          <p className="text-sm text-[var(--texto-2)]">
            O que chega em <strong>boletos@boletosbluetransportes.com</strong> é aceito de{' '}
            <strong>qualquer remetente</strong> (fornecedor manda direto), mas passa por travas de
            conteúdo: só boleto <strong>cujo pagador é a Barbieri/Blue</strong> e só nota{' '}
            <strong>endereçada ao grupo</strong>. Aqui você edita a trava de assunto: emails cujo
            ASSUNTO contenha alguma destas palavras vão direto pros descartados (sem aviso):
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {palavrasDescarte.map((p) => (
              <span
                key={p}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fundo-sutil-2)] px-3 py-1 text-sm text-[var(--texto)]"
              >
                {p}
                <button
                  type="button"
                  aria-label={`Remover ${p}`}
                  onClick={() => setPalavrasDescarte((atual) => atual.filter((x) => x !== p))}
                  className="text-[var(--texto-2)] transition-colors hover:text-red-600"
                >
                  <X size={13} className="inline align-[-0.15em]" />
                </button>
              </span>
            ))}
            <input
              value={novaPalavra}
              onChange={(e) => setNovaPalavra(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  adicionarPalavraDescarte()
                }
              }}
              placeholder="nova palavra (Enter)"
              className={`${inputClasses} w-48 border-[var(--separador)] focus:border-blue-400`}
            />
          </div>
          <p className="mt-2 text-xs text-[var(--texto-2)]">
            Ex.: "acerto" descarta "RES: ACERTO 6648 — MICHAEL". Mínimo 3 letras por palavra; a
            comparação ignora maiúsculas.
          </p>
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={salvarPalavrasDescarte}
              disabled={salvar.isPending}
              className="btn-primary px-6"
            >
              {salvar.isPending ? 'Salvando…' : 'Salvar'}
            </button>
          </div>
        </div>
      </SecaoRecolhivel>

      {/* Avisos (sino) */}
      <SecaoRecolhivel id="avisos" titulo="Avisos (sino)">
      <div className="card p-6">
        <p className="text-sm text-[var(--texto-2)]">
          Escolha quais avisos o sistema mostra no sininho. Desligar um tipo não apaga os
          que já existem.
        </p>
        <div className="mt-4 space-y-2">
          {AVISOS_INFO.map((a) => (
            <label
              key={a.tipo}
              className="flex cursor-pointer items-start gap-3 rounded-2xl bg-[var(--fundo-sutil)] p-4"
            >
              <input
                type="checkbox"
                checked={avisos[a.tipo]}
                onChange={(e) => setAvisos((v) => ({ ...v, [a.tipo]: e.target.checked }))}
                className="mt-0.5 h-5 w-5 shrink-0 rounded accent-blue-600"
              />
              <span className="text-sm">
                <span className="font-medium text-[var(--texto)]">{a.label}</span>
                <span className="mt-0.5 block text-xs text-[var(--texto-2)]">{a.ajuda}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="mt-4 flex justify-end">
          <button type="button" onClick={salvarAvisos} disabled={salvar.isPending} className="btn-primary px-6">
            {salvar.isPending ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </div>
      </SecaoRecolhivel>

      <SecaoCategorias />
    </>
  )
}

// Categorias de nota/conta (Fase 1): lista EDITÁVEL que alimenta os selects da
// Nova nota e a "categoria padrão" do fornecedor. Excluir categoria em uso é
// bloqueado pelo servidor (a mensagem explica onde ela está sendo usada).
function SecaoCategorias() {
  const [categorias, setCategorias] = useState<Categoria[]>([])
  const [carregando, setCarregando] = useState(true)
  const [novoNome, setNovoNome] = useState('')
  const [emAcao, setEmAcao] = useState(false)

  useEffect(() => {
    listarCategorias()
      .then(setCategorias)
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setCarregando(false))
  }, [])

  async function adicionar(evento: React.FormEvent) {
    evento.preventDefault()
    const nome = novoNome.trim()
    if (nome.length < 2) {
      toast.error('Informe o nome da categoria (mínimo 2 caracteres).')
      return
    }
    setEmAcao(true)
    try {
      const criada = await criarCategoria(nome)
      setCategorias((lista) => [...lista, criada].sort((a, b) => a.nome.localeCompare(b.nome)))
      setNovoNome('')
      toast.success(`Categoria "${criada.nome}" criada.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setEmAcao(false)
    }
  }

  async function remover(cat: Categoria) {
    setEmAcao(true)
    try {
      await excluirCategoria(cat.id)
      setCategorias((lista) => lista.filter((c) => c.id !== cat.id))
      toast.success(`Categoria "${cat.nome}" excluída.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setEmAcao(false)
    }
  }

  return (
    <SecaoRecolhivel id="categorias" titulo="Categorias de nota">
      <div className="card p-6">
        <p className="text-sm text-[var(--texto-2)]">
          Usadas pra classificar as notas (na Nova nota e como categoria padrão do
          fornecedor). Excluir só é possível quando nenhuma nota ou fornecedor usa a
          categoria.
        </p>

        {carregando ? (
          <div className="mt-4 space-y-2">
            <div className="skeleton h-9 w-full" />
            <div className="skeleton h-9 w-2/3" />
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap gap-2">
            {categorias.map((cat) => (
              <span
                key={cat.id}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fundo-sutil-2)] py-1 pl-3 pr-1.5 text-sm text-[var(--texto-medio)]"
              >
                {cat.nome}
                <button
                  type="button"
                  onClick={() => remover(cat)}
                  disabled={emAcao}
                  title={`Excluir a categoria "${cat.nome}"`}
                  className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--texto-3)] transition-colors hover:bg-red-100 hover:text-red-600 disabled:opacity-50"
                >
                  <X className="inline align-[-0.15em]" /> 
                </button>
              </span>
            ))}
            {categorias.length === 0 && (
              <p className="text-sm text-[var(--texto-2)]">Nenhuma categoria cadastrada.</p>
            )}
          </div>
        )}

        <form onSubmit={adicionar} className="mt-4 flex gap-2">
          <input
            type="text"
            value={novoNome}
            onChange={(e) => setNovoNome(e.target.value)}
            placeholder="Nova categoria (ex.: pedágio)"
            maxLength={40}
            className={`${inputClasses} flex-1`}
          />
          <button type="submit" disabled={emAcao} className="btn-primary shrink-0 px-5">
            Adicionar
          </button>
        </form>
      </div>
    </SecaoRecolhivel>
  )
}

// Delegação temporária (Fase 2): "o gestor X está ausente de A a B; o suplente
// Y cobre". No envio ao gestor, uma delegação vigente reatribui a nota ao
// suplente (o link vai pra ele). Só destinatários ATIVOS entram nos selects.
function fmtData(iso: string): string {
  return iso.split('-').reverse().join('/')
}

function SecaoDelegacoes({ gestores }: { gestores: Gestor[] }) {
  const [delegacoes, setDelegacoes] = useState<Delegacao[]>([])
  const [carregando, setCarregando] = useState(true)
  const [gestorId, setGestorId] = useState('')
  const [suplenteId, setSuplenteId] = useState('')
  const [inicio, setInicio] = useState('')
  const [fim, setFim] = useState('')
  const [emAcao, setEmAcao] = useState(false)

  const ativos = gestores.filter((g) => g.ativo)

  function recarregar() {
    return listarDelegacoes()
      .then(setDelegacoes)
      .catch((e: Error) => toast.error(e.message))
  }

  useEffect(() => {
    recarregar().finally(() => setCarregando(false))
  }, [])

  async function adicionar(evento: React.FormEvent) {
    evento.preventDefault()
    if (!gestorId || !suplenteId) return toast.error('Escolha o gestor ausente e o suplente.')
    if (gestorId === suplenteId) return toast.error('O suplente precisa ser diferente do gestor.')
    if (!inicio || !fim) return toast.error('Informe o período (início e fim).')
    if (fim < inicio) return toast.error('O fim não pode ser antes do início.')
    setEmAcao(true)
    try {
      await criarDelegacao({ gestor_id: gestorId, suplente_id: suplenteId, inicio, fim })
      await recarregar()
      setGestorId('')
      setSuplenteId('')
      setInicio('')
      setFim('')
      toast.success('Delegação criada.')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setEmAcao(false)
    }
  }

  async function remover(d: Delegacao) {
    setEmAcao(true)
    try {
      await excluirDelegacao(d.id)
      setDelegacoes((lista) => lista.filter((x) => x.id !== d.id))
      toast.success('Delegação cancelada.')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setEmAcao(false)
    }
  }

  return (
    <SecaoRecolhivel id="delegacoes" titulo="Delegação temporária">
      <div className="card p-6">
        <p className="text-sm text-[var(--texto-2)]">
          Quando um gestor estiver de férias/licença, as notas que iriam pra ele
          são enviadas ao suplente durante o período — o link, o PIN e a fila
          passam a ser do suplente. Fica tudo registrado.
        </p>

        {carregando ? (
          <div className="mt-4 space-y-2">
            <div className="skeleton h-12 w-full" />
            <div className="skeleton h-12 w-2/3" />
          </div>
        ) : delegacoes.length === 0 ? (
          <p className="mt-4 text-sm text-[var(--texto-2)]">Nenhuma delegação cadastrada.</p>
        ) : (
          <ul className="mt-4 space-y-2">
            {delegacoes.map((d) => (
              <li
                key={d.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--fundo-sutil)] px-4 py-3"
              >
                <div className="text-sm text-[var(--texto-medio)]">
                  <span className="font-medium text-[var(--texto)]">{d.gestor_nome ?? '—'}</span>
                  {' '}
                  <span className="font-medium text-[var(--texto)]">{d.suplente_nome ?? '—'}</span>
                  <span className="ml-2 text-[var(--texto-2)]">
                    {fmtData(d.inicio)} a {fmtData(d.fim)}
                  </span>
                  {d.vigente && (
                    <span className="ml-2 inline-flex items-center rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-700">
                      vigente
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => remover(d)}
                  disabled={emAcao}
                  className="flex h-8 items-center rounded-full px-3 text-sm font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50"
                >
                  Cancelar
                </button>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={adicionar} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">Gestor ausente</label>
            <SelectBonito
              rotulo="Gestor ausente"
              valor={gestorId}
              aoMudar={setGestorId}
              classeGatilho="w-full"
              opcoes={[
                { valor: '', label: 'Escolha…' },
                ...ativos.map((g) => ({ valor: g.id, label: g.nome })),
              ]}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">Suplente (cobre)</label>
            <SelectBonito
              rotulo="Suplente (cobre)"
              valor={suplenteId}
              aoMudar={setSuplenteId}
              classeGatilho="w-full"
              opcoes={[
                { valor: '', label: 'Escolha…' },
                ...ativos
                  .filter((g) => g.id !== gestorId)
                  .map((g) => ({ valor: g.id, label: g.nome })),
              ]}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">Início</label>
            <input
              type="date"
              value={inicio}
              onChange={(e) => setInicio(e.target.value)}
              className={`${inputClasses} border-[var(--separador)] focus:border-blue-400`}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">Fim</label>
            <input
              type="date"
              value={fim}
              onChange={(e) => setFim(e.target.value)}
              className={`${inputClasses} border-[var(--separador)] focus:border-blue-400`}
            />
          </div>
          <div className="sm:col-span-2 flex justify-end">
            <button type="submit" disabled={emAcao} className="btn-primary px-6">
              {emAcao ? 'Salvando…' : 'Criar delegação'}
            </button>
          </div>
        </form>
      </div>
    </SecaoRecolhivel>
  )
}

// Preferências de aparência e navegação (Fase 2 + largura) — client-side, por navegador.
const OPCOES_LARGURA: { valor: LarguraLayout; label: string; hint: string }[] = [
  { valor: 'padrao', label: 'Padrão', hint: 'A largura de sempre' },
  { valor: 'larga', label: 'Larga', hint: 'Aproveita mais o espaço' },
  { valor: 'cheia', label: 'Tela cheia', hint: 'Usa toda a largura da tela' },
]

const OPCOES_TEMA: { valor: Tema; label: string; hint: string; Icone: typeof Sun }[] = [
  { valor: 'claro', label: 'Claro', hint: 'Sempre claro', Icone: Sun },
  { valor: 'escuro', label: 'Escuro', hint: 'Sempre escuro', Icone: Moon },
  {
    valor: 'automatico',
    label: 'Automático',
    hint: 'Segue o aparelho: escurece de noite se o celular/computador escurece',
    Icone: CircleHalf,
  },
]

function PreferenciasNavegacao() {
  const lembrarHistorico = usePreferencias((s) => s.lembrarHistorico)
  const setLembrarHistorico = usePreferencias((s) => s.setLembrarHistorico)
  const larguraLayout = usePreferencias((s) => s.larguraLayout)
  const setLarguraLayout = usePreferencias((s) => s.setLarguraLayout)
  const tema = usePreferencias((s) => s.tema)
  const setTema = usePreferencias((s) => s.setTema)

  return (
    <SecaoRecolhivel id="aparencia" titulo="Aparência e navegação (neste navegador)">
    <div className="card p-6">
      {/* Tema claro/escuro (DESIGN.md §7) */}
      <div>
        <p className="text-sm font-medium text-[var(--texto)]">Tema</p>
        <p className="mt-0.5 text-sm text-[var(--texto-2)]">
          Vale só neste navegador — não muda nada pros outros usuários nem pro
          aprovador que abre o link no celular.
        </p>
        <div className="mt-3 inline-flex flex-wrap gap-1 rounded-full border border-[var(--separador)] bg-[var(--fundo-sutil)] p-1">
          {OPCOES_TEMA.map((o) => (
            <button
              key={o.valor}
              type="button"
              onClick={() => setTema(o.valor)}
              title={o.hint}
              aria-pressed={tema === o.valor}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                tema === o.valor
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-[var(--texto-medio)] hover:text-[var(--texto)]'
              }`}
            >
              <o.Icone size={16} weight={tema === o.valor ? 'fill' : 'regular'} />
              {o.label}
            </button>
          ))}
        </div>
      </div>

      {/* Largura do conteúdo */}
      <div className="mt-5 border-t border-[var(--separador)] pt-5">
        <p className="text-sm font-medium text-[var(--texto)]">Largura do conteúdo</p>
        <p className="mt-0.5 text-sm text-[var(--texto-2)]">
          Quanto o app aproveita a tela. Em monitores largos, “Larga” ou “Tela cheia”
          fazem caber mais — inclusive os nomes completos dos fornecedores.
        </p>
        <div className="mt-3 inline-flex flex-wrap gap-1 rounded-full border border-[var(--separador)] bg-[var(--fundo-sutil)] p-1">
          {OPCOES_LARGURA.map((o) => (
            <button
              key={o.valor}
              type="button"
              onClick={() => setLarguraLayout(o.valor)}
              title={o.hint}
              aria-pressed={larguraLayout === o.valor}
              className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                larguraLayout === o.valor
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-[var(--texto-medio)] hover:text-[var(--texto)]'
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>

      {/* Lembrar histórico de tela */}
      <label className="mt-5 flex cursor-pointer items-start gap-3 border-t border-[var(--separador)] pt-5">
        <input
          type="checkbox"
          checked={lembrarHistorico}
          onChange={(e) => setLembrarHistorico(e.target.checked)}
          className="mt-0.5 h-5 w-5 shrink-0 accent-blue-600"
        />
        <span className="text-sm text-[var(--texto-medio)]">
          <span className="font-medium text-[var(--texto)]">Voltar para a última tela aberta</span>
          <br />
          Ao clicar em “Notas” ou “Fornecedores” no menu, volta pra onde você estava (a
          nota ou o fornecedor que estava aberto) em vez de sempre pra a lista.
        </span>
      </label>
    </div>
    </SecaoRecolhivel>
  )
}

/**
 * Controle de custo ("O Olho"): botão pra reconstruir o histórico de preço item
 * a item a partir dos XMLs antigos (snapshots). Roda em blocos até zerar — é
 * seguro (só preenche a tabela de itens, não altera nenhuma nota).
 */
function SecaoCusto() {
  const [rodando, setRodando] = useState(false)
  const [resultado, setResultado] = useState<string | null>(null)

  async function reprocessar() {
    setRodando(true)
    setResultado(null)
    try {
      let processadasTotal = 0
      let itensTotal = 0
      // roda em blocos até `restantes` chegar a 0 (teto de segurança de voltas)
      for (let volta = 0; volta < 50; volta++) {
        const r = await reprocessarItens(100)
        processadasTotal += r.processadas
        itensTotal += r.itens_gravados
        if (r.restantes === 0 || r.processadas === 0) break
      }
      setResultado(
        processadasTotal === 0
          ? 'Já estava tudo reconstruído — nada novo a fazer.'
          : `Pronto! ${processadasTotal} nota(s) reprocessada(s), ${itensTotal} item(ns) de custo reconstruído(s).`,
      )
      toast.success('Histórico de custo reconstruído.')
    } catch {
      toast.error('Não consegui reprocessar agora. Tente de novo.')
    } finally {
      setRodando(false)
    }
  }

  return (
    <SecaoRecolhivel id="custo" titulo="Controle de custo (O Olho)">
      <div className="card p-6">
        <p className="text-sm text-[var(--texto-medio)]">
          O Olho aprende o preço justo de cada item pelo seu histórico. Se você já
          tinha notas no sistema antes dessa novidade, reconstrua o histórico a
          partir dos arquivos originais (XML) pra ele já nascer enxergando o
          passado. É seguro — não altera nenhuma nota, só monta o histórico de
          preços.
        </p>
        <button
          type="button"
          onClick={reprocessar}
          disabled={rodando}
          className="btn-primary mt-4"
        >
          {rodando ? (
            'Reprocessando…'
          ) : (
            <>
              <ArrowsClockwise className="inline align-[-0.15em]" /> Reconstruir histórico de custo
            </>
          )}
        </button>
        {resultado && <p className="mt-3 text-sm text-green-700">{resultado}</p>}
      </div>
    </SecaoRecolhivel>
  )
}

export default function Configuracoes() {
  useTitulo('Configurações · AutorizaNF')
  const usuarioSessao = useSessao((s) => s.usuario)
  const ehPrincipal = podeGerenciarUsuarios(usuarioSessao?.papel)

  const [gestores, setGestores] = useState<Gestor[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erroCarga, setErroCarga] = useState<string | null>(null)

  // rascunho editável de cada gestor (id -> campos)
  const [rascunhos, setRascunhos] = useState<Record<string, Rascunho>>({})
  const [salvandoId, setSalvandoId] = useState<string | null>(null)
  const [erros, setErros] = useState<Record<string, string | null>>({})

  // form de novo aprovador avulso
  const [novoNome, setNovoNome] = useState('')
  const [novoWhatsapp, setNovoWhatsapp] = useState('')
  const [adicionando, setAdicionando] = useState(false)

  // PIN por gestor (input) e ação em curso
  const [pins, setPins] = useState<Record<string, string>>({})
  const [pinEmAcao, setPinEmAcao] = useState<string | null>(null)

  async function salvarPin(gestor: Gestor) {
    const pin = (pins[gestor.id] ?? '').trim()
    if (!/^\d{4,6}$/.test(pin)) {
      toast.error('O PIN deve ter de 4 a 6 dígitos numéricos.')
      return
    }
    setPinEmAcao(gestor.id)
    try {
      await definirPinGestor(gestor.id, pin)
      setGestores((lista) => lista.map((g) => (g.id === gestor.id ? { ...g, tem_pin: true } : g)))
      setPins((p) => ({ ...p, [gestor.id]: '' }))
      toast.success(`PIN de ${gestor.nome} definido.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPinEmAcao(null)
    }
  }

  async function removerPin(gestor: Gestor) {
    setPinEmAcao(gestor.id)
    try {
      await removerPinGestor(gestor.id)
      setGestores((lista) => lista.map((g) => (g.id === gestor.id ? { ...g, tem_pin: false } : g)))
      toast.success(`PIN de ${gestor.nome} removido.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPinEmAcao(null)
    }
  }

  // Copia o link permanente da página do aprovador (/p/…) pro clipboard
  const [copiandoLinkId, setCopiandoLinkId] = useState<string | null>(null)

  async function copiarLinkPagina(gestor: Gestor) {
    setCopiandoLinkId(gestor.id)
    try {
      const link = await obterLinkPaginaAprovador(gestor.id)
      try {
        await navigator.clipboard.writeText(link)
      } catch {
        // navegador sem clipboard API (ou permissão negada): fallback clássico
        const area = document.createElement('textarea')
        area.value = link
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        document.execCommand('copy')
        area.remove()
      }
      toast.success(`Link da página de ${gestor.nome} copiado.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setCopiandoLinkId(null)
    }
  }

  function secaoPin(gestor: Gestor) {
    const emAcao = pinEmAcao === gestor.id
    return (
      <div className="mt-5 rounded-2xl bg-[var(--fundo-sutil)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-[var(--texto-medio)]">
            PIN de aprovação{' '}
            {gestor.tem_pin ? (
              <span className="inline-flex items-center gap-0.5 text-xs font-normal text-green-600">
                          · definido <Check size={11} weight="bold" />
                        </span>
            ) : (
              <span className="text-xs font-normal text-amber-600">· ainda sem PIN</span>
            )}
          </p>
          {gestor.tem_pin && (
            <button
              type="button"
              onClick={() => removerPin(gestor)}
              disabled={emAcao}
              className="text-xs font-medium text-red-600 transition-colors hover:underline disabled:opacity-50"
            >
              Remover PIN
            </button>
          )}
        </div>
        <p className="mt-1 text-xs text-[var(--texto-2)]">
          Sem PIN, o link abre direto. Com PIN, o gestor digita ele pra ver e autorizar
          as notas. Passe o PIN ao gestor por um canal seguro.
        </p>
        <div className="mt-3 flex gap-2">
          <input
            type="text"
            inputMode="numeric"
            value={pins[gestor.id] ?? ''}
            onChange={(e) =>
              setPins((p) => ({ ...p, [gestor.id]: e.target.value.replace(/\D/g, '').slice(0, 6) }))
            }
            placeholder={gestor.tem_pin ? 'Novo PIN (4 a 6 dígitos)' : 'PIN (4 a 6 dígitos)'}
            className={`${inputClasses} border-[var(--separador)] focus:border-blue-400`}
          />
          <button
            type="button"
            onClick={() => salvarPin(gestor)}
            disabled={emAcao}
            className="btn-secondary shrink-0 px-5"
          >
            {emAcao ? '…' : gestor.tem_pin ? 'Trocar' : 'Definir'}
          </button>
        </div>
      </div>
    )
  }

  function aplicarLista(lista: Gestor[]) {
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
  }

  useEffect(() => {
    let ativo = true
    listarGestores()
      .then((lista) => {
        if (ativo) aplicarLista(lista)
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
      setErros((e) => ({ ...e, [gestor.id]: 'Informe o nome.' }))
      return
    }
    if (!whatsappValido(whatsapp)) {
      setErros((e) => ({
        ...e,
        [gestor.id]:
          'WhatsApp inválido: use só dígitos, começando com 55, com 10 a 15 dígitos (ex.: 5549999990000).',
      }))
      return
    }

    setSalvandoId(gestor.id)
    setErros((e) => ({ ...e, [gestor.id]: null }))
    try {
      const atualizado = await atualizarGestor(gestor.id, {
        nome,
        whatsapp,
        ufs: rascunho.ufs,
      })
      setGestores((lista) => lista.map((g) => (g.id === atualizado.id ? atualizado : g)))
      setRascunhos((atual) => ({
        ...atual,
        [gestor.id]: {
          nome: atualizado.nome,
          whatsapp: atualizado.whatsapp,
          ufs: [...atualizado.ufs],
        },
      }))
      toast.success(`${atualizado.nome}: alterações salvas.`)
    } catch (e) {
      const msg = (e as Error).message
      setErros((errs) => ({ ...errs, [gestor.id]: msg }))
      toast.error(msg)
    } finally {
      setSalvandoId(null)
    }
  }

  async function adicionarAvulso(evento: React.FormEvent) {
    evento.preventDefault()
    const nome = novoNome.trim()
    const whatsapp = novoWhatsapp.trim()
    if (!nome) {
      toast.error('Informe o nome do aprovador.')
      return
    }
    if (!whatsappValido(whatsapp)) {
      toast.error('WhatsApp inválido — use 55 + DDD + número, só dígitos.')
      return
    }
    setAdicionando(true)
    try {
      const criado = await criarDestinatario({ nome, whatsapp })
      setGestores((lista) => [...lista, criado])
      setRascunhos((atual) => ({
        ...atual,
        [criado.id]: { nome: criado.nome, whatsapp: criado.whatsapp, ufs: [] },
      }))
      setNovoNome('')
      setNovoWhatsapp('')
      toast.success(`${criado.nome} adicionado.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setAdicionando(false)
    }
  }

  async function removerAvulso(gestor: Gestor) {
    setSalvandoId(gestor.id)
    try {
      await excluirDestinatario(gestor.id)
      setGestores((lista) => lista.filter((g) => g.id !== gestor.id))
      toast.success(`${gestor.nome} removido.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSalvandoId(null)
    }
  }

  async function alternarAtivo(gestor: Gestor) {
    setSalvandoId(gestor.id)
    try {
      await alternarAtivoGestor(gestor.id, !gestor.ativo)
      setGestores((lista) =>
        lista.map((g) => (g.id === gestor.id ? { ...g, ativo: !gestor.ativo } : g)),
      )
      toast.success(gestor.ativo ? `${gestor.nome} desativado.` : `${gestor.nome} ativado.`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSalvandoId(null)
    }
  }

  const manutencao = gestores.filter((g) => g.tipo === 'manutencao')
  const avulsos = gestores.filter((g) => g.tipo === 'avulso')

  // ---- Avisos ao vivo (só os de manutenção têm UF) ----
  const rascunhosManutencao = manutencao
    .map((g) => rascunhos[g.id])
    .filter((r): r is Rascunho => Boolean(r))

  const ufsDuplicadas = TODAS_UFS.filter(
    (uf) => rascunhosManutencao.filter((r) => r.ufs.includes(uf)).length >= 2,
  )
  const ufsSemGestor =
    rascunhosManutencao.length === 0
      ? []
      : TODAS_UFS.filter((uf) => rascunhosManutencao.every((r) => !r.ufs.includes(uf)))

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
              As UFs <strong>{ufsDuplicadas.join(', ')}</strong> estão atribuídas
              aos dois gestores — a sugestão automática vai escolher um deles.
            </>
          )}
        </div>
      )}
      {ufsSemGestor.length > 0 && (
        <div className="rounded-2xl border border-[var(--separador)] bg-[var(--fundo-sutil)] p-4 text-sm text-[var(--texto-medio)]">
          UFs sem gestor (seleção manual no upload):{' '}
          <strong>{ufsSemGestor.join(', ')}</strong>
        </div>
      )}
    </div>
  )

  function cardManutencao(gestor: Gestor) {
    const rascunho = rascunhos[gestor.id]
    if (!rascunho) return null
    const whatsappInvalido =
      rascunho.whatsapp.trim() !== '' && !whatsappValido(rascunho.whatsapp.trim())
    const salvando = salvandoId === gestor.id

    return (
      <div className={`card p-6 ${!gestor.ativo ? 'opacity-60' : ''}`}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight text-[var(--texto)]">{gestor.nome}</h2>
          <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium capitalize text-blue-700">
            Região {gestor.regiao}
          </span>
          {!gestor.ativo && (
            <span className="rounded-full bg-[var(--fundo-sutil-3)] px-2.5 py-0.5 text-xs font-medium text-[var(--texto-medio)]">
              inativo
            </span>
          )}
          <button
            type="button"
            onClick={() => alternarAtivo(gestor)}
            disabled={salvandoId !== null}
            className="ml-auto text-xs font-medium text-[var(--texto-2)] transition-colors hover:underline disabled:opacity-50"
          >
            {gestor.ativo ? 'Desativar' : 'Ativar'}
          </button>
        </div>
        {!gestor.ativo && (
          <p className="mt-2 text-xs text-[var(--texto-2)]">
            Inativo: não recebe sugestão automática nem aparece como destino. As notas e o
            histórico continuam.
          </p>
        )}

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`nome-${gestor.id}`} className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">
              Nome
            </label>
            <input
              id={`nome-${gestor.id}`}
              type="text"
              value={rascunho.nome}
              onChange={(e) => alterarRascunho(gestor.id, { nome: e.target.value })}
              placeholder="Nome do gestor"
              className={`${inputClasses} border-[var(--separador)] focus:border-blue-400`}
            />
          </div>
          <div>
            <label htmlFor={`whatsapp-${gestor.id}`} className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">
              WhatsApp
            </label>
            <input
              id={`whatsapp-${gestor.id}`}
              type="text"
              inputMode="numeric"
              value={rascunho.whatsapp}
              onChange={(e) => alterarRascunho(gestor.id, { whatsapp: e.target.value })}
              placeholder="5549999990000"
              className={`${inputClasses} ${
                whatsappInvalido
                  ? 'border-red-300 focus:border-red-400 focus:ring-red-100'
                  : 'border-[var(--separador)] focus:border-blue-400'
              }`}
            />
            <p className="mt-1.5 text-xs text-[var(--texto-2)]">
              55 + DDD + número, só dígitos (ex.: 5549999990000)
            </p>
          </div>
        </div>

        <div className="mt-5">
          <p className="mb-1.5 text-sm font-medium text-[var(--texto-medio)]">
            UFs sob responsabilidade{' '}
            <span className="font-normal text-[var(--texto-2)]">({rascunho.ufs.length} de 27)</span>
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
                      : 'border-[var(--separador)] bg-[var(--fundo-elevado)] text-[var(--texto-medio)] hover:border-blue-300 hover:text-blue-700'
                  }`}
                >
                  {uf}
                </button>
              )
            })}
          </div>
        </div>

        {secaoPin(gestor)}

        {erros[gestor.id] && <div className="mt-5"><CaixaErro>{erros[gestor.id]}</CaixaErro></div>}

        <div className="mt-5 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => salvar(gestor)}
            disabled={salvandoId !== null}
            className="btn-primary px-6"
          >
            {salvando ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </div>
    )
  }

  function cardAvulso(gestor: Gestor) {
    const rascunho = rascunhos[gestor.id]
    if (!rascunho) return null
    const whatsappInvalido =
      rascunho.whatsapp.trim() !== '' && !whatsappValido(rascunho.whatsapp.trim())
    const salvando = salvandoId === gestor.id

    return (
      <div key={gestor.id} className={`card p-6 ${!gestor.ativo ? 'opacity-60' : ''}`}>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <h3 className="text-base font-semibold tracking-tight text-[var(--texto)]">{gestor.nome}</h3>
          <span className="rounded-full bg-[var(--fundo-sutil-2)] px-2.5 py-0.5 text-xs font-medium text-[var(--texto-medio)]">
            aprovador
          </span>
          {!gestor.ativo && (
            <span className="rounded-full bg-[var(--fundo-sutil-3)] px-2.5 py-0.5 text-xs font-medium text-[var(--texto-medio)]">
              inativo
            </span>
          )}
          <button
            type="button"
            onClick={() => alternarAtivo(gestor)}
            disabled={salvandoId !== null}
            className="ml-auto text-xs font-medium text-[var(--texto-2)] transition-colors hover:underline disabled:opacity-50"
          >
            {gestor.ativo ? 'Desativar' : 'Ativar'}
          </button>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">Nome</label>
            <input
              type="text"
              value={rascunho.nome}
              onChange={(e) => alterarRascunho(gestor.id, { nome: e.target.value })}
              placeholder="Nome do aprovador"
              className={`${inputClasses} border-[var(--separador)] focus:border-blue-400`}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">WhatsApp</label>
            <input
              type="text"
              inputMode="numeric"
              value={rascunho.whatsapp}
              onChange={(e) => alterarRascunho(gestor.id, { whatsapp: e.target.value })}
              placeholder="5549999990000"
              className={`${inputClasses} ${
                whatsappInvalido
                  ? 'border-red-300 focus:border-red-400 focus:ring-red-100'
                  : 'border-[var(--separador)] focus:border-blue-400'
              }`}
            />
          </div>
        </div>

        {secaoPin(gestor)}

        {gestor.ativo && (
          <div className="mt-3 rounded-2xl bg-[var(--fundo-sutil)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-[var(--texto-medio)]">Página do aprovador</p>
              <button
                type="button"
                onClick={() => copiarLinkPagina(gestor)}
                disabled={copiandoLinkId !== null}
                className="btn-secondary shrink-0 px-4 py-1.5 text-sm"
              >
                {copiandoLinkId === gestor.id ? (
                  'Copiando…'
                ) : (
                  <>
                    <LinkSimple className="inline align-[-0.15em]" /> Copiar link da página
                  </>
                )}
              </button>
            </div>
            <p className="mt-1 text-xs text-[var(--texto-2)]">
              Link fixo onde {gestor.nome} vê e autoriza as notas dele (o mesmo da opção
              "Só avisar"). Pode salvar nos favoritos do celular — não expira.
            </p>
          </div>
        )}

        {erros[gestor.id] && <div className="mt-4"><CaixaErro>{erros[gestor.id]}</CaixaErro></div>}

        <div className="mt-4 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => removerAvulso(gestor)}
            disabled={salvandoId !== null}
            className="rounded-full px-4 py-2 text-sm font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50"
          >
            Remover
          </button>
          <button
            type="button"
            onClick={() => salvar(gestor)}
            disabled={salvandoId !== null}
            className="btn-primary px-6"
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
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--texto)]">Configurações</h1>
        <p className="mt-1 text-sm text-[var(--texto-2)]">
          Destinatários que aprovam as notas: gestores de manutenção (por UF) e
          outros aprovadores.
        </p>
      </div>

      {ehPrincipal && <SecaoUsuarios />}

      {ehPrincipal && <SecaoCusto />}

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
      ) : (
        <>
          {/* Gestores de manutenção (por UF) */}
          <SecaoRecolhivel id="gestores-manutencao" titulo="Gestores de manutenção">
            {manutencao.map((gestor, i) => (
              <Fragment key={gestor.id}>
                {i === 1 && avisosUfs}
                {cardManutencao(gestor)}
              </Fragment>
            ))}
            {manutencao.length === 1 && avisosUfs}
          </SecaoRecolhivel>

          {/* Outros aprovadores (avulsos) */}
          <SecaoRecolhivel id="outros-aprovadores" titulo="Outros aprovadores">
          <p className="text-sm text-[var(--texto-2)]">
            Pessoas que aprovam notas fora do fluxo por UF (você liga um
            fornecedor a elas na tela Fornecedores).
          </p>
          {avulsos.length === 0 ? (
            <div className="card p-6 text-center text-sm text-[var(--texto-2)]">
              Nenhum aprovador avulso ainda. Adicione um abaixo.
            </div>
          ) : (
            avulsos.map((gestor) => cardAvulso(gestor))
          )}

          {/* Adicionar aprovador */}
          <form onSubmit={adicionarAvulso} className="card p-6">
            <h3 className="text-sm font-semibold text-[var(--texto)]">Adicionar aprovador</h3>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">Nome</label>
                <input
                  type="text"
                  value={novoNome}
                  onChange={(e) => setNovoNome(e.target.value)}
                  placeholder="Ex.: João da Silva"
                  className={`${inputClasses} border-[var(--separador)] focus:border-blue-400`}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-[var(--texto-medio)]">WhatsApp</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={novoWhatsapp}
                  onChange={(e) => setNovoWhatsapp(e.target.value)}
                  placeholder="5549999990000"
                  className={`${inputClasses} border-[var(--separador)] focus:border-blue-400`}
                />
              </div>
            </div>
            <div className="mt-4 flex justify-end">
              <button type="submit" disabled={adicionando} className="btn-primary px-6">
                {adicionando ? 'Adicionando…' : 'Adicionar'}
              </button>
            </div>
          </form>
          </SecaoRecolhivel>

          {/* Delegação temporária (Fase 2) */}
          <SecaoDelegacoes gestores={gestores} />

          {/* Ajustes gerais: guias + avisos (Etapa 4) */}
          <AjustesGerais />

          {/* Preferências de navegação (Fase 2) */}
          <PreferenciasNavegacao />
        </>
      )}
    </div>
  )
}
