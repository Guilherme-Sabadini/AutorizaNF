export const API_URL =
  import.meta.env.VITE_API_URL ??
  'https://autorizanf-api.guilhermesabadiniii.workers.dev'

// ---------- Sessão admin (Etapa 4) ----------
// Frontend (pages.dev) e API (workers.dev) são domínios diferentes, então em
// vez de cookie a chave de sessão fica no localStorage e viaja no cabeçalho
// Authorization em cada pedido.
const CHAVE_SESSAO_STORAGE = 'autorizanf_sessao'

export function obterChaveSessao(): string | null {
  return localStorage.getItem(CHAVE_SESSAO_STORAGE)
}

function salvarChaveSessao(chave: string): void {
  localStorage.setItem(CHAVE_SESSAO_STORAGE, chave)
}

export function limparChaveSessao(): void {
  localStorage.removeItem(CHAVE_SESSAO_STORAGE)
}

/** Disparado sempre que uma chamada volta 401 — a tela de login escuta isso. */
export const EVENTO_NAO_AUTENTICADO = 'autorizanf:nao-autenticado'

// ---------- Tipos do contrato ----------

export type TipoNota = 'nfe' | 'cte' | 'nfse'

export type StatusNota =
  | 'recebida'
  | 'enviada_gestor'
  | 'autorizada'
  | 'recusada'
  | 'enviada_financeiro'

export type TipoDestinatario = 'manutencao' | 'avulso'

export interface Gestor {
  id: string
  nome: string
  /** 'manutencao' = Norte/Sul por UF; 'avulso' = aprovador cadastrado à mão */
  tipo: TipoDestinatario
  /** null para avulsos */
  regiao: string | null
  whatsapp: string
  ufs: string[]
  /** true se o gestor tem PIN definido (o PIN em si nunca sai da API) */
  tem_pin: boolean
  ativo: boolean
}

/** Faixa de confiabilidade do score de fornecedor (Etapa D2) */
export type FaixaScore = 'confiavel' | 'atencao' | 'risco'

/** Score de confiabilidade 0–100 por fornecedor, com o detalhamento das
 *  penalidades (null quando há menos de 3 notas decididas). */
export interface ScoreFornecedor {
  score: number
  faixa: FaixaScore
  decididas: number
  recusadas: number
  com_ressalva: number
  reincidencias: number
  outliers: number
  penalidades: {
    recusa: number
    ressalva: number
    reincidencia: number
    outlier: number
  }
}

export type TipoPix = 'cnpj' | 'cpf' | 'email' | 'telefone' | 'aleatoria'

/** Dados de pagamento do fornecedor (Etapa 2) — tudo opcional */
export interface PagamentoFornecedor {
  pix_tipo: TipoPix | null
  pix_chave: string | null
  banco_nome: string | null
  banco_agencia: string | null
  banco_conta: string | null
  banco_tipo_conta: string | null
  banco_favorecido_nome: string | null
  banco_favorecido_doc: string | null
}

/** Estado do cadastro do fornecedor (Fase 1) */
export type EstadoFornecedor = 'ativo' | 'inativo' | 'bloqueado'
export type FormaPagamento = 'boleto' | 'pix' | 'transferencia'

export interface Fornecedor extends PagamentoFornecedor {
  id: string
  cnpj: string
  /** 8 primeiros caracteres do CNPJ — filiais do mesmo grupo compartilham (Etapa 1) */
  cnpj_raiz: string
  /** 1 = TODAS as notas deste fornecedor pedem código de estoque (Etapa 5) */
  estoque: number
  nome: string | null
  destinatario_id: string | null
  destinatario_nome: string | null
  destinatario_tipo: string | null
  atualizado_em: string
  /** Score de confiabilidade (D2) — null se histórico insuficiente (<3 decididas) */
  score: ScoreFornecedor | null
  // ---- Perfil com política (Fase 1, migration 0016) ----
  /** Apelido / nome fantasia — aparece nas listas junto do nome */
  apelido: string | null
  observacoes: string | null
  estado: EstadoFornecedor
  /** Nome de uma categoria cadastrada — a nota deste CNPJ já entra classificada */
  categoria_padrao: string | null
  /**
   * Fase 3: o que este fornecedor emite. 'fatura' (conta de consumo: energia,
   * telefone, água) faz a nota entrar sem aprovador, só pra conferir e pagar.
   * null = documento normal.
   */
  classe_padrao?: string | null
  /** Condição de pagamento em dias — pré-preenche o vencimento (1–365) */
  prazo_pagamento_dias: number | null
  forma_pagamento: FormaPagamento | null
  /** LEGADO (migration 0016): não é mais lido — a placa virou opt-out na 0027 */
  placa_obrigatoria: number
  /** 1 = fornecedor DISPENSADO do aviso de placa (item 3 — padrão é exigir) */
  placa_dispensada: number
  /** Resumo padrão (item 6) — vira o resumo de toda nota nova deste fornecedor */
  resumo_padrao: string | null
  /** 1 = aprovador padrão é o ESTOQUE (fila compartilhada) — as notas deste
   *  fornecedor vão pra fila do estoque em vez do gestor regional (0036) */
  rota_estoque: number
  /** 1 = descartar na importação — as NFS-e novas deste fornecedor entram
   *  ARQUIVADAS (fora da fila principal, recuperáveis) — 0037 */
  descartar_importacao: number
}

/** Uma categoria da lista editável (Fase 1) */
export interface Categoria {
  id: string
  nome: string
  criado_em: string
}

/** Nota do histórico de um fornecedor (aba Notas/Desempenho do detalhe) */
export interface NotaDoFornecedor {
  id: string
  tipo: TipoNota
  numero: string | null
  serie: string | null
  valor: number | null
  status: StatusNota
  data_emissao: string | null
  criada_em: string
  respondida_em: string | null
  ressalva: string | null
  motivo_recusa: string | null
  boleto_vencimento: string | null
  categoria: string | null
  placa: string | null
  /** 1 = tem documento salvo pra abrir */
  tem_arquivo: number
  /** Quem autorizou/recusou (o gestor da nota) */
  gestor_nome: string | null
}

/** Campos editáveis do fornecedor (PUT parcial — enviar null LIMPA o campo) */
export interface CamposEditaveisFornecedor extends Partial<PagamentoFornecedor> {
  nome?: string
  apelido?: string | null
  observacoes?: string | null
  estado?: EstadoFornecedor
  destinatario_id?: string | null
  categoria_padrao?: string | null
  /** Fase 3: 'fatura' | 'guia' | 'nota' | null (o que o fornecedor emite) */
  classe_padrao?: string | null
  prazo_pagamento_dias?: number | null
  forma_pagamento?: FormaPagamento | null
  /** LEGADO — mantido só por compat; o backend não usa mais */
  placa_obrigatoria?: boolean
  /** Item 3: dispensa o fornecedor do aviso de placa (padrão é exigir) */
  placa_dispensada?: boolean
  /** Item 6: resumo padrão que vira o resumo de toda nota nova (null limpa) */
  resumo_padrao?: string | null
  estoque?: boolean
  /** Aprovador padrão = Estoque (0036) — liga a rota da fila do estoque */
  rota_estoque?: boolean
  /** Descartar na importação (0037) — notas novas dele entram arquivadas */
  descartar_importacao?: boolean
}

export type Recorrencia = 'mensal' | 'bimestral' | 'trimestral' | 'semestral' | 'anual'
/** Categoria agora é o NOME de uma categoria da lista editável (Fase 1) */
export type CategoriaConta = string

export interface ContaRecorrente {
  id: string
  tipo: TipoNota
  emitente_nome: string | null
  categoria: CategoriaConta | null
  recorrencia: Recorrencia | null
  valor: number | null
  boleto_valor: number | null
  boleto_vencimento: string | null
  boleto_r2_key: string | null
  gestor_nome: string | null
  proximo_vencimento: string | null
  /** Config de alerta no sino (null = nunca configurada) */
  alerta: {
    dias_antes: number
    repeticoes: number
    proximo_vencimento_manual: string | null
    programado: boolean
  } | null
}

/** Salva/atualiza o alerta de vencimento (sino) de uma conta recorrente. */
export async function salvarAlertaRecorrente(
  id: string,
  entrada: {
    dias_antes: number
    repeticoes: number
    proximo_vencimento?: string | null
    programado: boolean
  },
): Promise<void> {
  await requisitar(`/api/notas/${id}/alerta-recorrente`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entrada),
  })
}

/** Um item da nota que veio acima do preço justo aprendido (a "tríade"). */
export interface AchadoCusto {
  descricao: string
  /** Preço que o sistema aprendeu como normal (centavos/unidade). */
  preco_justo: number
  /** Preço unitário da nota atual (centavos). */
  preco_atual: number
  excesso_pct: number
  /** Quanto acima por unidade (centavos). */
  excesso_por_unidade: number
  /** Quanto essa nota paga a mais agora (centavos). */
  excesso_nesta_nota: number
  /** Volume estimado do produto por ano (unidades). */
  volume_anual_estimado: number
  /** Quanto o aumento custa em 12 meses no seu volume (centavos). */
  custo_futuro_12m: number
  classificacao: 'estavel' | 'pico' | 'degrau'
  /** Mensagem pronta pra pedir revisão ao fornecedor. */
  contestacao: string
}

export interface CustoNota {
  fornecedor: string | null
  total_itens: number
  /** Quantos itens têm código (rastreáveis no tempo). */
  com_codigo: number
  achados: AchadoCusto[]
  total_nesta_nota: number
  total_futuro_12m: number
}

/** "O Olho" do custo: roda a tríade nos itens da nota contra o histórico. */
export async function custoDaNota(id: string): Promise<CustoNota> {
  const dados = await requisitar<{ ok: true } & CustoNota>(`/api/notas/${id}/custo`)
  return {
    fornecedor: dados.fornecedor,
    total_itens: dados.total_itens,
    com_codigo: dados.com_codigo,
    achados: dados.achados,
    total_nesta_nota: dados.total_nesta_nota,
    total_futuro_12m: dados.total_futuro_12m,
  }
}

/** Reprocessa os XMLs antigos (snapshots) pra preencher o histórico de itens. */
export async function reprocessarItens(
  limite = 100,
): Promise<{ processadas: number; com_itens: number; itens_gravados: number; restantes: number }> {
  return requisitar(`/api/notas/reprocessar-itens?limite=${limite}`, { method: 'POST' })
}

// ---- Painel de Custo (a área "onde dá pra economizar" + "o que mudou") ----

export interface PrecoDeFornecedor {
  cnpj: string
  /** Raiz do CNPJ: matriz e filiais contam como UMA empresa. */
  raiz: string
  fornecedor: string
  /** Nome do produto como ESTE fornecedor chama (pra conferir se é o mesmo). */
  descricao: string
  /** Mediana do preço unitário em centavos. */
  preco: number
  compras: number
  /** Quantas unidades (matriz/filiais) da empresa forneceram o item. */
  unidades: number
  /** 0 = compra única, sem base pra projetar o ano. */
  volume_anual: number
}

export interface OportunidadeEconomia {
  /** Chave do produto (abre o drill-down das compras). */
  chave: string
  ncm: string
  /** Nº de peça compartilhado entre fornecedores (confirma "mesmo item"), se houver. */
  numero_peca: string | null
  descricao: string
  unidade: string | null
  /** Do mais barato pro mais caro. */
  fornecedores: PrecoDeFornecedor[]
  mais_barato: PrecoDeFornecedor
  economia_pct: number
  /** Diferença por unidade em centavos (mais caro − mais barato). */
  economia_por_unidade: number
  /** Economia anual estimada movendo o volume caro pro mais barato (centavos). */
  economia_anual: number
}

export interface MudancaPreco {
  /** Chave do produto-no-fornecedor (abre o drill-down das compras). */
  chave: string
  cnpj: string | null
  fornecedor: string | null
  descricao: string
  unidade: string | null
  preco_anterior: number
  preco_atual: number
  variacao_pct: number
  classificacao: 'estavel' | 'pico' | 'degrau'
  impacto_anual: number
}

/** Em que pé está a comparação de um produto entre fornecedores. */
export type EstadoComparacao = 'oportunidade' | 'empate' | 'sem_comparacao'

/** Uma linha da lente "mesmo item, fornecedor diferente" — no modo "Tudo" vem
 *  também o que empatou e o que só tem um fornecedor, com o motivo escrito. */
export interface LinhaProduto extends OportunidadeEconomia {
  estado: EstadoComparacao
  motivo: string
  compras: number
  /** NOTAS distintas — repetição de verdade (compras conta linhas). */
  notas: number
  artefatos_ignorados: number
  /** Diferença grande demais pra ser a mesma peça: confira antes de acreditar. */
  suspeita_item_diferente: boolean
  /** Grau de confiança "é o mesmo item?" pela diferença de preço:
   *  ok = normal · conferir = 45–100% (conta, mas confirme) ·
   *  suspeita = 100–400% (fora da conta) · erro_quantidade = ≥400% (fora). */
  alerta_identidade: 'ok' | 'conferir' | 'suspeita' | 'erro_quantidade'
  /** A economia anual foi projetada em cima de repetição real? */
  projecao_confiavel: boolean
}

/** Em que pé está o preço de um produto no mesmo fornecedor, ao longo do tempo. */
export type EstadoMovimento =
  | 'subiu'
  | 'caiu'
  | 'neutro'
  | 'historico_curto'
  /** O fornecedor usa o mesmo código pra produtos diferentes — não dá pra seguir preço. */
  | 'codigo_reutilizado'

/** Uma linha da lente de preço no tempo. `variacao_pct` vem COM SINAL. */
export interface LinhaMovimento {
  chave: string
  cnpj: string | null
  fornecedor: string | null
  descricao: string
  unidade: string | null
  preco_anterior: number | null
  preco_atual: number
  variacao_pct: number
  classificacao: 'estavel' | 'pico' | 'degrau' | null
  /** Negativo = você economiza. */
  impacto_anual: number
  estado: EstadoMovimento
  motivo: string
  /** NOTAS distintas que sustentam a leitura. */
  compras: number
  /** Linhas de item somadas (uma nota pode trazer o produto em várias linhas). */
  linhas: number
  artefatos_ignorados: number
  ultima_compra: string
}

/** Situação de um fornecedor na lente de CUSTO (não confundir com o estado do
 *  cadastro, que é EstadoFornecedor). */
export type SituacaoFornecedorCusto = 'cobra_mais' | 'melhor_preco' | 'sem_comparacao'
/** Situação de uma categoria de peça. */
export type EstadoCategoria = 'com_oportunidade' | 'empate' | 'sem_comparacao'

export interface Paginacao {
  pagina: number
  por_pagina: number
  total: number
  total_paginas: number
}

/** Controles compartilhados por todas as lentes de Custo. */
export interface ControlesLente extends FiltrosCusto {
  /** 'importa' = só o que pede ação; 'tudo' = mostra neutro e sem comparação. */
  modo?: 'importa' | 'tudo'
  busca?: string
  pagina?: number
  por_pagina?: number
}

export interface RespostaComparacao {
  linhas: LinhaProduto[]
  paginacao: Paginacao
  contadores: { oportunidade: number; empate: number; sem_comparacao: number; total: number }
}

export interface RespostaMovimento {
  linhas: LinhaMovimento[]
  paginacao: Paginacao
  contadores: {
    subiu: number
    caiu: number
    neutro: number
    historico_curto: number
    codigo_reutilizado: number
    total: number
  }
}

export interface PainelCusto {
  estado: {
    notas_total: number
    notas_com_itens: number
    itens_total: number
    /** NF-e-XML que ainda precisam do "Reconstruir histórico" pra entrar na comparação. */
    pendentes_backfill: number
    fornecedores: number
    /** Produtos distintos (por NCM) rastreados. */
    produtos: number
    /** Produtos que aparecem em 2+ fornecedores (dá pra comparar). */
    produtos_comparaveis: number
  }
  placar: {
    economia_anual: number
    impacto_anual: number
    oportunidades: number
    produtos_subindo: number
  }
  economias: OportunidadeEconomia[]
  mudancas: MudancaPreco[]
}

/** A área "Custo": estado + placar + onde economizar + o que mudou de preço. */
export async function painelCusto(): Promise<PainelCusto> {
  const d = await requisitar<{ ok: true } & PainelCusto>('/api/notas/custo-painel')
  return { estado: d.estado, placar: d.placar, economias: d.economias, mudancas: d.mudancas }
}

export type PeriodoVeiculo = 90 | 365 | 'tudo'

export interface CustoVeiculo {
  placa: string
  /** Gasto no período (centavos). */
  total: number
  notas: number
  /** Variação vs período anterior (%); null sem base. */
  variacao_pct: number | null
  top_itens: { descricao: string; total: number }[]
  /** Está no cadastro da frota? */
  cadastrado: boolean
  renavam: string | null
  tipo: string | null
  marca_modelo: string | null
  ano_modelo: number | null
  /** Outlier de gasto de verdade (Tukey), calculado no servidor. */
  alto: boolean
}

export interface CustoVeiculos {
  dias: number | null
  veiculos: CustoVeiculo[]
  /** Gasto total da frota no período (centavos). */
  total_gasto: number
  /** Quantos veículos tiveram custo no período. */
  com_custo: number
  /** Placas com custo que NÃO estão no cadastro. */
  nao_cadastrados: number
  /** Total de veículos no cadastro. */
  frota_total: number
  /** Mediana dos gastos (referência). */
  mediana: number
  /** Aquisição de veículo (capex) à parte — fora do custo por veículo. */
  capex: { total: number; notas: number }
}

/** Custo por veículo (placa) no período, em cima do cadastro da frota. */
export async function custoVeiculos(dias: PeriodoVeiculo): Promise<CustoVeiculos> {
  const d = await requisitar<{ ok: true } & CustoVeiculos>(`/api/notas/custo-veiculos?dias=${dias}`)
  return {
    dias: d.dias,
    veiculos: d.veiculos,
    total_gasto: d.total_gasto,
    com_custo: d.com_custo,
    nao_cadastrados: d.nao_cadastrados,
    frota_total: d.frota_total,
    mediana: d.mediana,
    capex: d.capex ?? { total: 0, notas: 0 },
  }
}

// ---- Etapa 8: relatórios de custo (série, ranking, comparador, modelos) ----

export interface PontoMes {
  /** AAAA-MM. */
  mes: string
  total: number
  notas: number
}

export interface SerieCusto {
  inicio: string
  serie: PontoMes[]
  total_periodo: number
  tendencia: 'subindo' | 'caindo' | 'estavel' | null
  variacao_pct: number | null
  top_fornecedores: { nome: string; total: number; notas: number }[]
  por_categoria: { nome: string; total: number; notas: number }[]
  itens: number
  canonicos: number
  fornecedores_com_item: number
}

/** A curva de gasto mês a mês (gráfico) + os recortes de apoio do período. */
/** Filtros da área Custo (F3). Campo vazio/ausente = não filtra. */
export interface FiltrosCusto {
  fornecedor?: string
  categoria?: string
  dias?: PeriodoVeiculo
}

/** Monta o pedaço de querystring dos filtros (sem o `?`/`&` inicial). */
function qsFiltros(f?: FiltrosCusto): string {
  if (!f) return ''
  const p: string[] = []
  if (f.fornecedor) p.push(`fornecedor=${encodeURIComponent(f.fornecedor)}`)
  if (f.categoria) p.push(`categoria=${encodeURIComponent(f.categoria)}`)
  if (f.dias != null && f.dias !== 'tudo') p.push(`dias=${f.dias}`)
  return p.join('&')
}

/** Querystring dos controles da lente (filtros + modo + busca + paginação). */
function qsLente(c?: ControlesLente): string {
  const p: string[] = []
  const base = qsFiltros(c)
  if (base) p.push(base)
  if (c?.modo) p.push(`modo=${c.modo}`)
  if (c?.busca?.trim()) p.push(`busca=${encodeURIComponent(c.busca.trim())}`)
  if (c?.pagina) p.push(`pagina=${c.pagina}`)
  if (c?.por_pagina) p.push(`por_pagina=${c.por_pagina}`)
  return p.join('&')
}

/** Lente "onde economizar" — com modo 'tudo' traz empate e sem-comparação. */
export async function comparacaoCusto(c?: ControlesLente): Promise<RespostaComparacao> {
  const qs = qsLente(c)
  const d = await requisitar<{ ok: true } & RespostaComparacao>(
    `/api/custo/comparacao${qs ? `?${qs}` : ''}`,
  )
  return { linhas: d.linhas, paginacao: d.paginacao, contadores: d.contadores }
}

/** Lente de movimento de preço: 'subiu' (padrão), 'melhorou' (quedas) ou 'tudo'. */
export async function movimentoCusto(
  lente: 'subiu' | 'melhorou' | 'tudo',
  c?: ControlesLente,
): Promise<RespostaMovimento> {
  const qs = qsLente(c)
  const d = await requisitar<{ ok: true } & RespostaMovimento>(
    `/api/custo/movimento?lente=${lente}${qs ? `&${qs}` : ''}`,
  )
  return { linhas: d.linhas, paginacao: d.paginacao, contadores: d.contadores }
}

// ---- Fatia 1: PPV (variação de preço de compra) + Maverick (fora do padrão) ----

export interface PontoPpv {
  /** AAAA-MM. */
  mes: string
  /** Variação líquida (acima − abaixo) no mês, centavos. */
  ppv: number
  /** Pago acima do padrão no mês, centavos. */
  acima: number
  /** Pago abaixo do padrão no mês, centavos. */
  abaixo: number
}

export interface OfensorPpv {
  chave: string
  ncm: string
  descricao: string
  unidade: string | null
  cnpj: string | null
  fornecedor: string | null
  /** Preço-padrão do item (mediana do histórico), centavos/unidade. */
  preco_padrao: number
  /** Preço médio pago por este fornecedor, centavos/unidade. */
  preco_pago: number
  excesso_pct: number
  unidades: number
  compras: number
  /** PPV deste fornecedor neste item, centavos. */
  ppv: number
  /** Causa provável da variação (PPV etiquetado) + diagnóstico pronto. */
  causa: 'mercado' | 'volume' | 'fornecedor' | 'sem_causa'
  causa_frase: string
}

export interface PpvCusto {
  /** Σ pago acima do padrão no período (a manchete), centavos. */
  total_acima: number
  total_abaixo: number
  total_liquido: number
  serie: PontoPpv[]
  ofensores: OfensorPpv[]
  paginacao: Paginacao
  produtos_analisados: number
  produtos_sem_base: number
}

/** PPV: quanto se pagou acima do preço-padrão de cada item, em reais. */
export async function ppvCusto(c?: ControlesLente): Promise<PpvCusto> {
  const qs = qsLente(c)
  const d = await requisitar<{ ok: true } & PpvCusto>(`/api/custo/ppv${qs ? `?${qs}` : ''}`)
  return {
    total_acima: d.total_acima,
    total_abaixo: d.total_abaixo,
    total_liquido: d.total_liquido,
    serie: d.serie,
    ofensores: d.ofensores,
    paginacao: d.paginacao,
    produtos_analisados: d.produtos_analisados,
    produtos_sem_base: d.produtos_sem_base,
  }
}

export interface PontoMaverick {
  /** AAAA-MM. */
  mes: string
  vazado: number
}

export interface OfensorMaverick {
  chave: string
  ncm: string
  descricao: string
  unidade: string | null
  cnpj: string | null
  fornecedor: string | null
  seu_preco: number
  mais_barato_fornecedor: string
  mais_barato_preco: number
  excesso_pct: number
  unidades: number
  compras: number
  /** Vazado (centavos) = (seu_preco − mais_barato) × unidades. */
  vazado: number
}

export interface MaverickCusto {
  /** Σ do vazado no período, centavos. */
  total_vazado: number
  serie: PontoMaverick[]
  ofensores: OfensorMaverick[]
  paginacao: Paginacao
  produtos_analisados: number
}

/** Maverick: comprou do caro tendo o barato — o R$ deixado na mesa. */
export async function maverickCusto(c?: ControlesLente): Promise<MaverickCusto> {
  const qs = qsLente(c)
  const d = await requisitar<{ ok: true } & MaverickCusto>(`/api/custo/maverick${qs ? `?${qs}` : ''}`)
  return {
    total_vazado: d.total_vazado,
    serie: d.serie,
    ofensores: d.ofensores,
    paginacao: d.paginacao,
    produtos_analisados: d.produtos_analisados,
  }
}

// ---- Fatia 4: curva ABC + índice de preço da cesta (CPI) ----

export type EixoAbc = 'produto' | 'fornecedor'
export type ClasseAbc = 'A' | 'B' | 'C'

export interface ItemAbc {
  chave: string
  rotulo: string
  gasto: number
  participacao_pct: number
  acumulado_pct: number
  classe: ClasseAbc
}

export interface AbcCusto {
  eixo: EixoAbc
  itens: ItemAbc[]
  total: number
  contagem: { A: number; B: number; C: number }
  gasto: { A: number; B: number; C: number }
}

/** Curva ABC (80/20): onde o gasto se concentra, por produto ou fornecedor. */
export async function abcCusto(eixo: EixoAbc, f?: FiltrosCusto): Promise<AbcCusto> {
  const base = qsFiltros(f)
  const qs = [`eixo=${eixo}`, base].filter(Boolean).join('&')
  const d = await requisitar<{ ok: true } & AbcCusto>(`/api/custo/abc?${qs}`)
  return { eixo: d.eixo, itens: d.itens, total: d.total, contagem: d.contagem, gasto: d.gasto }
}

export interface PontoCpi {
  mes: string
  indice: number | null
  itens: number
}

export interface CpiCusto {
  base_mes: string | null
  indice_atual: number | null
  variacao_pct: number | null
  serie: PontoCpi[]
  puxadores: { descricao: string; variacao_pct: number; peso_pct: number }[]
}

/** CPI: inflação real da sua cesta (cesta fixa de Laspeyres). */
export async function cpiCusto(meses = 12, f?: FiltrosCusto): Promise<CpiCusto> {
  const base = qsFiltros(f)
  const qs = [`meses=${meses}`, base].filter(Boolean).join('&')
  const d = await requisitar<{ ok: true } & CpiCusto>(`/api/custo/cpi?${qs}`)
  return {
    base_mes: d.base_mes,
    indice_atual: d.indice_atual,
    variacao_pct: d.variacao_pct,
    serie: d.serie,
    puxadores: d.puxadores,
  }
}

// ---- Fatia 4 (resto): cubo de gastos + consolidação de fornecedores ----

export type EixoCubo = 'fornecedor' | 'categoria' | 'modelo'

export interface CuboCusto {
  linha_eixo: EixoCubo
  coluna_eixo: EixoCubo
  colunas: string[]
  linhas: { rotulo: string; total: number; celulas: { coluna: string; gasto: number }[] }[]
  total: number
}

/** Cubo: cruza dois eixos (fornecedor × categoria × veículo). */
export async function cuboCusto(linha: EixoCubo, coluna: EixoCubo, f?: FiltrosCusto): Promise<CuboCusto> {
  const base = qsFiltros(f)
  const qs = [`linha=${linha}`, `coluna=${coluna}`, base].filter(Boolean).join('&')
  const d = await requisitar<{ ok: true } & CuboCusto>(`/api/custo/cubo?${qs}`)
  return { linha_eixo: d.linha_eixo, coluna_eixo: d.coluna_eixo, colunas: d.colunas, linhas: d.linhas, total: d.total }
}

export interface ConsolidacaoCategoria {
  categoria: string
  gasto_total: number
  fornecedores: number
  concentracao_pct: number
  lider: string | null
  economia_anual: number
}

export interface ConsolidacaoCusto {
  categorias: ConsolidacaoCategoria[]
  economia_total: number
}

/** Consolidação: onde a compra está pulverizada e quanto dá pra economizar. */
export async function consolidacaoCusto(f?: FiltrosCusto): Promise<ConsolidacaoCusto> {
  const qs = qsFiltros(f)
  const d = await requisitar<{ ok: true } & ConsolidacaoCusto>(`/api/custo/consolidacao${qs ? `?${qs}` : ''}`)
  return { categorias: d.categorias, economia_total: d.economia_total }
}

// ---- Fatia 5: ROI (marcar "agi" + funil do mês) ----

export interface RoiCusto {
  serie: { mes: string; acoes: number; economia: number }[]
  total_acoes: number
  total_economia: number
}

export async function roiCusto(meses = 12): Promise<RoiCusto> {
  const d = await requisitar<{ ok: true } & RoiCusto>(`/api/custo/roi?meses=${meses}`)
  return { serie: d.serie, total_acoes: d.total_acoes, total_economia: d.total_economia }
}

// ---- Fatia 6: Benford (forense) ----

export type NivelBenford = 'conforme' | 'aceitavel' | 'marginal' | 'fora'

export interface ResultadoBenford {
  total: number
  distribuicao: { digito: number; esperado_pct: number; observado_pct: number; contagem: number }[]
  mad: number
  nivel: NivelBenford
  suspeito: boolean
}

export interface FornecedorBenford extends ResultadoBenford {
  raiz: string
  fornecedor: string
}

export interface BenfordCusto {
  min_amostra: number
  geral: ResultadoBenford | null
  fornecedores: FornecedorBenford[]
  suspeitos: number
}

/** Lei de Benford: valores das notas que fogem da curva (indício, não prova). */
export async function benfordCusto(): Promise<BenfordCusto> {
  const d = await requisitar<{ ok: true } & BenfordCusto>('/api/custo/benford')
  return { min_amostra: d.min_amostra, geral: d.geral, fornecedores: d.fornecedores, suspeitos: d.suspeitos }
}

// ---- Reforma Fase 1: lente "fora das contas" (o que o motor NÃO compara) ----

export interface ForaDasContas {
  /** Notas ativas sem NENHUM item no histórico (CT-e/NFS-e/PDF ou falha), por tipo. */
  notas_sem_itens: { tipo: string; notas: number; total: number }[]
  /** Itens sem identidade de produto (sem canônico e sem NCM). */
  itens_sem_identidade: { itens: number; total: number | null }
  /** Itens sem preço unitário calculável. */
  itens_sem_preco: { itens: number; total: number | null }
  /** Itens de nota com 2+ placas de modelos diferentes (sem modelo na lente). */
  modelo_indefinido: { notas: number; itens: number; total: number }
  /** Avisos abertos de falha de gravação de itens (monitor). */
  falhas_gravacao_abertas: number
  /** NF-e em XML ainda sem itens ricos — "Reconstruir histórico" resolve. */
  nfe_xml_pendentes_backfill: number
}

/** Tudo que ficou FORA das comparações de custo, com o porquê. */
export async function custoForaDasContas(): Promise<ForaDasContas> {
  const d = await requisitar<{ ok?: true } & ForaDasContas>('/api/custo/fora-das-contas')
  return {
    notas_sem_itens: d.notas_sem_itens,
    itens_sem_identidade: d.itens_sem_identidade,
    itens_sem_preco: d.itens_sem_preco,
    modelo_indefinido: d.modelo_indefinido,
    falhas_gravacao_abertas: d.falhas_gravacao_abertas,
    nfe_xml_pendentes_backfill: d.nfe_xml_pendentes_backfill,
  }
}

// ---- Categorizar o gasto (26/07): classificar fornecedores em massa ----

export interface FornecedorPraCategorizar {
  id: string
  cnpj: string
  nome: string | null
  apelido: string | null
  categoria_padrao: string | null
  notas: number
  notas_sem_categoria: number
  total: number
  total_sem_categoria: number
}

export interface PainelCategorizar {
  fornecedores: FornecedorPraCategorizar[]
  categorias: string[]
  resumo: {
    notas: number
    total: number
    sem_categoria: number
    total_sem_categoria: number
    pct_categorizado: number
  }
}

export async function painelCategorizar(): Promise<PainelCategorizar> {
  const d = await requisitar<{ ok: true } & PainelCategorizar>('/api/custo/categorizar')
  return { fornecedores: d.fornecedores, categorias: d.categorias, resumo: d.resumo }
}

/** Define a categoria padrão de vários fornecedores E retroage nas notas sem categoria. */
export async function categorizarLote(
  itens: { fornecedor_id: string; categoria: string }[],
): Promise<{ fornecedores: number; notas_atualizadas: number; erros: string[] }> {
  const d = await requisitar<{
    ok: true
    fornecedores: number
    notas_atualizadas: number
    erros: string[]
  }>('/api/custo/categorizar-lote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ itens }),
  })
  return { fornecedores: d.fornecedores, notas_atualizadas: d.notas_atualizadas, erros: d.erros ?? [] }
}

// ---- Consolidação regional (Fase 5): HHI + cauda 80/20 por categoria×UF ----

export interface GrupoConsolidacaoRegional {
  uf: string
  categoria: string
  total: number
  fornecedores: number
  hhi: number
  situacao: 'pulverizado' | 'equilibrado' | 'concentrado'
  lider: string | null
  lider_cnpj: string | null
  lider_pct: number
  cauda: { cnpj: string; fornecedor: string | null; total: number }[]
  cauda_total: number
  itens_absorviveis: { canonico_id: string; descricao: string }[]
  frase: string
}

export interface ConsolidacaoRegiao {
  grupos: GrupoConsolidacaoRegional[]
  paginacao: Paginacao
  total: number
  pulverizados: number
  concentrados: number
  cauda_total: number
}

export async function consolidacaoRegiao(controles?: ControlesLente): Promise<ConsolidacaoRegiao> {
  const qs = qsLente(controles)
  const d = await requisitar<{ ok: true } & ConsolidacaoRegiao>(
    `/api/custo/consolidacao-regiao${qs ? `?${qs}` : ''}`,
  )
  return {
    grupos: d.grupos,
    paginacao: d.paginacao,
    total: d.total,
    pulverizados: d.pulverizados,
    concentrados: d.concentrados,
    cauda_total: d.cauda_total,
  }
}

// ---- Oportunidades regionais (Fase 4): "podia ter comprado mais barato" ----

export interface OportunidadeRegional {
  canonico_id: string
  descricao: string
  unidade: string | null
  nivel: 'cidade' | 'estado'
  regiao: string
  cnpj: string | null
  fornecedor: string | null
  preco_pago: number
  cnpj_vizinho: string | null
  fornecedor_vizinho: string | null
  municipio_vizinho: string | null
  preco_vizinho: number
  compras_vizinho: number
  economia_pct: number
  unidades: number
  economia: number
  notas: string[]
  frase: string
}

export interface OportunidadesRegiao {
  oportunidades: OportunidadeRegional[]
  paginacao: Paginacao
  total: number
  economia_total: number
  na_cidade: number
  por_uf: { uf: string; economia: number }[]
}

export async function oportunidadesRegiao(controles?: ControlesLente): Promise<OportunidadesRegiao> {
  const qs = qsLente(controles)
  const d = await requisitar<{ ok: true } & OportunidadesRegiao>(
    `/api/custo/oportunidades-regiao${qs ? `?${qs}` : ''}`,
  )
  return {
    oportunidades: d.oportunidades,
    paginacao: d.paginacao,
    total: d.total,
    economia_total: d.economia_total,
    na_cidade: d.na_cidade,
    por_uf: d.por_uf,
  }
}

// ---- Mapa do Brasil (Fase 2 do plano de fornecedores) ----

export interface MapaCusto {
  dias: number | 'tudo'
  ufs: { uf: string; total: number; notas: number; fornecedores: number }[]
  pontos: {
    fornecedor_id: string
    nome: string
    municipio: string | null
    uf: string
    lat: number
    lng: number
    total: number
    notas: number
    /** Ranking regional 0–100 (Fase 3): preço vs vizinhos + confiabilidade + volume. */
    ranking: number
    ranking_poucos_dados: boolean
    preco_score: number | null
    confiabilidade: number
  }[]
  /** CNPJs com gasto mas sem localização (NFS-e sem cMun) — declarado. */
  sem_localizacao: number
}

export async function mapaCusto(dias: number | 'tudo'): Promise<MapaCusto> {
  const d = await requisitar<{ ok: true } & MapaCusto>(`/api/custo/mapa?dias=${dias}`)
  return { dias: d.dias, ufs: d.ufs, pontos: d.pontos, sem_localizacao: d.sem_localizacao }
}

// ---- Reforma Fase 3: página do item (ficha da peça com série de preço) ----

export interface CompraDoItem {
  nota_id: string
  numero: string | null
  fornecedor: string | null
  cnpj: string | null
  data: string
  /** Preço unitário em centavos, já na unidade efetiva (tributável quando há). */
  preco: number
  quantidade: number
  unidade: string | null
  gtin: string | null
  placas: string[]
}

export interface ItemCustoDetalhe {
  canonico: {
    id: string
    nome: string
    unidade_canonica: string | null
    ncm: string | null
    categoria_peca: string | null
  }
  identidade: { gtins: string[]; chaves: number; confirmada: boolean }
  resumo: {
    compras: number
    unidade: string | null
    fora_da_unidade: number
    sem_preco: number
    mediana: number
    minimo: number
    maximo: number
    ultima: CompraDoItem | null
  }
  /** Série mensal da MEDIANA de preço (centavos) na unidade dominante;
   *  `notas` = nº de compras no mês (o tooltip do gráfico usa). */
  serie: { mes: string; total: number; notas: number }[]
  compras: CompraDoItem[]
  fornecedores: {
    raiz: string
    nome: string | null
    compras: number
    mediana: number
    ultima_data: string
    ultimo_preco: number
    pct_vs_melhor: number
  }[]
  modelos: { modelo: string; compras: number }[]
  placas: string[]
  apelidos: { descricao: string; fornecedor: string | null; codigo: string | null; n: number }[]
}

/** A ficha completa de um item canônico (a "página do item"). */
export async function itemCustoDetalhe(id: string): Promise<ItemCustoDetalhe> {
  const d = await requisitar<{ ok: true } & ItemCustoDetalhe>(
    `/api/custo/item/${encodeURIComponent(id)}`
  )
  return {
    canonico: d.canonico,
    identidade: d.identidade,
    resumo: d.resumo,
    serie: d.serie,
    compras: d.compras,
    fornecedores: d.fornecedores,
    modelos: d.modelos,
    placas: d.placas,
    apelidos: d.apelidos,
  }
}

export async function acionarAchado(dados: {
  chave?: string | null
  descricao: string
  fornecedor?: string | null
  origem?: string
  economia_estimada?: number
}): Promise<void> {
  await requisitar('/api/custo/acionar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dados),
  })
}

export async function serieCusto(meses = 12, fornecedor?: string): Promise<SerieCusto> {
  const extra = fornecedor ? `&fornecedor=${encodeURIComponent(fornecedor)}` : ''
  const d = await requisitar<{ ok: true } & SerieCusto>(`/api/custo/serie?meses=${meses}${extra}`)
  return {
    inicio: d.inicio,
    serie: d.serie,
    total_periodo: d.total_periodo,
    tendencia: d.tendencia,
    variacao_pct: d.variacao_pct,
    top_fornecedores: d.top_fornecedores,
    por_categoria: d.por_categoria,
    itens: d.itens,
    canonicos: d.canonicos,
    fornecedores_com_item: d.fornecedores_com_item,
  }
}

export interface RankingFornecedor {
  /** CNPJ representativo da empresa (a unidade que mais forneceu). */
  cnpj: string
  /** Raiz do CNPJ — matriz e filiais contam como UMA empresa. */
  raiz: string
  /** Quantas unidades (matriz/filiais) aparecem no histórico. */
  unidades: number
  fornecedor: string
  gasto_total: number
  produtos: number
  produtos_comparados: number
  vezes_mais_barato: number
  vezes_mais_caro: number
  /** Quanto ele custa a mais que o mais barato, em 12 meses (centavos). */
  sobrepreco_anual: number
  /** 100 = sempre o mais barato; 120 = 20% acima na média. null sem comparação. */
  indice_preco: number | null
  /** id do fornecedor cadastrado (pra abrir o detalhe) — null se não cadastrado. */
  fornecedor_id?: string | null
  /** Situação: cobra mais, melhor preço, ou nem dá pra comparar. */
  estado?: SituacaoFornecedorCusto
  /** Frase pronta explicando a situação. */
  motivo?: string
}

export interface RankingCusto {
  ranking: RankingFornecedor[]
  paginacao: Paginacao
  contadores: { cobra_mais: number; melhor_preco: number; sem_comparacao: number; total: number }
  total_sobrepreco_anual: number
  fornecedores: number
  comparaveis: number
}

/** Ranking de fornecedores pelos produtos que repetem entre eles. */
export async function rankingCusto(controles?: ControlesLente): Promise<RankingCusto> {
  const q = qsLente(controles)
  const d = await requisitar<{ ok: true } & RankingCusto>(`/api/custo/fornecedores${q ? `?${q}` : ''}`)
  return {
    ranking: d.ranking,
    paginacao: d.paginacao,
    contadores: d.contadores,
    total_sobrepreco_anual: d.total_sobrepreco_anual,
    fornecedores: d.fornecedores,
    comparaveis: d.comparaveis,
  }
}

export interface PrecoDeFornecedor {
  cnpj: string
  fornecedor: string
  descricao: string
  preco: number
  compras: number
  volume_anual: number
}

export interface PecaPorFornecedor {
  chave: string
  descricao: string
  categoria: string | null
  compativel_entre_anos: boolean
  /** null = pool juntando anos (serve entre anos); número = um ano só. */
  ano: number | null
  unidade: string | null
  fornecedores: PrecoDeFornecedor[]
  mais_barato: PrecoDeFornecedor
  economia_pct: number
  economia_anual: number
}

export interface ModeloPecasResp {
  modelo: string
  pecas: PecaPorFornecedor[]
  total: number
}

/** Preço da mesma peça por fornecedor, dentro de um modelo (F5). */
export async function modeloPecas(modelo: string, filtros?: FiltrosCusto): Promise<ModeloPecasResp> {
  const qf = qsFiltros({ categoria: filtros?.categoria, dias: filtros?.dias })
  const d = await requisitar<{ ok: true } & ModeloPecasResp>(
    `/api/custo/modelo-pecas?modelo=${encodeURIComponent(modelo)}${qf ? `&${qf}` : ''}`,
  )
  return { modelo: d.modelo, pecas: d.pecas, total: d.total }
}

export interface MelhorPorCategoria {
  categoria: string
  itens: number
  fornecedores: number
  comparaveis: number
  /** Algum item caiu na categoria só por sugestão (não confirmado). */
  sugerida: boolean
  /** O fornecedor mais barato comparável; null se não dá pra comparar preço. */
  melhor: RankingFornecedor | null
  ranking: RankingFornecedor[]
  /** Sobrepreço somado da categoria (centavos/ano). */
  sobrepreco_anual?: number
  estado?: EstadoCategoria
  motivo?: string
}

export interface MelhorPorCategoriaResp {
  categorias: MelhorPorCategoria[]
  paginacao: Paginacao
  contadores: { com_oportunidade: number; empate: number; sem_comparacao: number; total: number }
  total_categorias: number
  economia_anual: number
}

/** Melhor fornecedor de cada categoria de peça (F1). */
export async function melhorPorCategoria(
  controles?: ControlesLente,
): Promise<MelhorPorCategoriaResp> {
  const q = qsLente({ ...controles, fornecedor: undefined })
  const d = await requisitar<{ ok: true } & MelhorPorCategoriaResp>(
    `/api/custo/melhor-por-categoria${q ? `?${q}` : ''}`,
  )
  return {
    categorias: d.categorias,
    paginacao: d.paginacao,
    contadores: d.contadores,
    total_categorias: d.total_categorias,
    economia_anual: d.economia_anual,
  }
}

export interface LinhaComparacao {
  chave: string
  descricao: string
  unidade: string | null
  descricao_a: string
  descricao_b: string
  preco_a: number
  preco_b: number
  diferenca_pct: number
  vencedor: 'a' | 'b' | 'empate'
  volume_anual: number
  economia_anual: number
}

export interface ComparacaoFornecedores {
  disponiveis: {
    cnpj: string
    nome: string
    itens: number
    /** null = ninguém escolheu o 1º ainda; número = itens que dá pra comparar com ele. */
    itens_em_comum: number | null
  }[]
  a?: { cnpj: string; nome: string }
  b?: { cnpj: string; nome: string }
  comparacao: {
    linhas: LinhaComparacao[]
    itens_em_comum: number
    economia_anual: number
    vitorias_a: number
    vitorias_b: number
    sem_itens_em_comum: boolean
    /** Os dois CNPJs são a MESMA empresa (matriz × filial) — não dá comparação. */
    mesma_empresa: boolean
  } | null
}

/** Compara DOIS fornecedores item a item (sem os dois CNPJs, só lista quem dá). */
export async function compararFornecedoresCusto(
  a?: string,
  b?: string,
  filtros?: FiltrosCusto,
): Promise<ComparacaoFornecedores> {
  const partes: string[] = []
  if (a && b) partes.push(`a=${encodeURIComponent(a)}`, `b=${encodeURIComponent(b)}`)
  // O comparador recorta por categoria/período, mas nunca por fornecedor.
  const qf = qsFiltros({ categoria: filtros?.categoria, dias: filtros?.dias })
  if (qf) partes.push(qf)
  const q = partes.length ? `?${partes.join('&')}` : ''
  const d = await requisitar<{ ok: true } & ComparacaoFornecedores>(`/api/custo/comparar${q}`)
  return { disponiveis: d.disponiveis, a: d.a, b: d.b, comparacao: d.comparacao }
}

export interface ItemDoModelo {
  descricao: string
  total: number
  categoria: string | null
  /** A tabela editável diz se essa categoria costuma servir entre anos. */
  compativel_entre_anos: boolean | null
}

export interface CustoModelo {
  modelo: string
  rotulo: string
  tipo: string | null
  veiculos: number
  veiculos_com_gasto: number
  notas: number
  total: number
  media_por_veiculo: number
  anos: number[]
  top_itens: ItemDoModelo[]
  placas: { placa: string; total: number; ano_modelo: number | null }[]
  /** Grupo das placas que aparecem em nota mas NÃO estão no cadastro de veículos. */
  sem_cadastro?: boolean
}

export interface CustoModelos {
  dias: number | 'tudo'
  modelos: CustoModelo[]
  total: number
  veiculos_na_frota: number
  /** Gasto preso em placa fora do cadastro (some da lente por modelo se ninguém avisar). */
  sem_cadastro: {
    placas: { placa: string; total: number }[]
    quantidade: number
    notas: number
    total: number
  }
}

/** Gasto por MODELO de veículo (junta as grafias do cadastro). */
export async function custoModelos(dias: PeriodoVeiculo): Promise<CustoModelos> {
  const d = await requisitar<{ ok: true } & CustoModelos>(`/api/custo/modelos?dias=${dias}`)
  return {
    dias: d.dias,
    modelos: d.modelos,
    total: d.total,
    veiculos_na_frota: d.veiculos_na_frota,
    sem_cadastro: d.sem_cadastro ?? { placas: [], quantidade: 0, notas: 0, total: 0 },
  }
}

export interface CompraDoProduto {
  nota_id: string | null
  cnpj: string | null
  fornecedor: string | null
  /** UF do emitente (de onde veio o produto) — F4. */
  uf: string | null
  descricao: string
  unidade: string | null
  quantidade: number
  preco: number
  total: number
  data: string
  /** Preço descartado da conta por ser artefato de escala (10×/100×). */
  suspeito: boolean
  numero: string | null
  data_emissao: string | null
}

export interface ProdutoDetalhe {
  chave: string
  descricao: string
  unidade: string | null
  compras: CompraDoProduto[]
  serie: { data: string; preco: number }[]
  analise: {
    atual: number
    baseline: number
    variacao_pct: number
    tendencia: 'subindo' | 'caindo' | 'estavel'
    classificacao: 'estavel' | 'pico' | 'degrau'
  } | null
}

/** Drill-down: todas as compras de um produto (o "abre a conta"). */
export async function produtoDoCusto(chave: string): Promise<ProdutoDetalhe> {
  const d = await requisitar<{ ok: true } & ProdutoDetalhe>(
    `/api/custo/produto?chave=${encodeURIComponent(chave)}`,
  )
  return {
    chave: d.chave,
    descricao: d.descricao,
    unidade: d.unidade,
    compras: d.compras,
    serie: d.serie,
    analise: d.analise,
  }
}

// ---- Etapa 9: peça essencial trocada antes da hora ----

export interface TrocaPrecipitada {
  placa: string
  produto: string
  descricao: string
  categoria: string
  /** false = a categoria é só sugestão do sistema (ainda não confirmada). */
  categoria_confirmada: boolean
  dias_entre: number
  intervalo_dias: number
  antecipacao_dias: number
  anterior: { nota_id: string | null; numero: string | null; data: string; valor: number }
  atual: { nota_id: string | null; numero: string | null; data: string; valor: number }
  frase: string
}

/** Recompra DENTRO da garantia (0057) — "não pague de novo, acione a garantia". */
export interface RecompraEmGarantia {
  placa: string
  produto: string
  descricao: string
  categoria: string
  categoria_confirmada: boolean
  dias_entre: number
  garantia_dias: number
  restavam_dias: number
  anterior: { nota_id: string | null; numero: string | null; data: string; valor: number }
  atual: { nota_id: string | null; numero: string | null; data: string; valor: number }
  valor_em_jogo: number
  frase: string
}

export interface TrocasPrecipitadas {
  dias: number | 'tudo'
  trocas: TrocaPrecipitada[]
  paginacao: Paginacao
  total: number
  compras_vigiadas: number
  placas_vigiadas: number
  pecas_vigiadas: number
  /** Quanto custaram as compras repetidas apontadas (centavos). */
  custo_repeticoes: number
  /** Garantia automática (0057). */
  garantias: RecompraEmGarantia[]
  valor_em_garantia: number
}

/** Peça essencial comprada de novo pra mesma placa antes do intervalo esperado. */
export async function trocasPrecipitadas(
  dias: PeriodoVeiculo,
  controles?: ControlesLente,
): Promise<TrocasPrecipitadas> {
  const extra = qsLente({ busca: controles?.busca, pagina: controles?.pagina, por_pagina: controles?.por_pagina })
  const d = await requisitar<{ ok: true } & TrocasPrecipitadas>(
    `/api/custo/trocas?dias=${dias}${extra ? `&${extra}` : ''}`,
  )
  return {
    dias: d.dias,
    paginacao: d.paginacao,
    trocas: d.trocas,
    total: d.total,
    compras_vigiadas: d.compras_vigiadas,
    placas_vigiadas: d.placas_vigiadas,
    pecas_vigiadas: d.pecas_vigiadas,
    custo_repeticoes: d.custo_repeticoes,
    garantias: d.garantias ?? [],
    valor_em_garantia: d.valor_em_garantia ?? 0,
  }
}

export interface CategoriaPeca {
  id: string
  categoria: string
  palavras_chave: string
  compativel_entre_anos: number
  essencial: number
  intervalo_dias: number | null
  /** Prazo de garantia em dias (0057) — null = sem controle. */
  garantia_dias: number | null
  observacao: string | null
}

/** A tabela EDITÁVEL de categorias de peça (compatibilidade entre anos). */
export async function listarCategoriasPeca(): Promise<CategoriaPeca[]> {
  const d = await requisitar<{ ok: true; categorias: CategoriaPeca[] }>('/api/custo/categorias-peca')
  return d.categorias
}

export type DadosCategoriaPeca = {
  categoria: string
  palavras_chave: string
  compativel_entre_anos: boolean
  essencial: boolean
  intervalo_dias: number | null
  garantia_dias: number | null
  observacao: string | null
}

export async function criarCategoriaPeca(dados: DadosCategoriaPeca): Promise<{ id: string }> {
  return requisitar('/api/custo/categorias-peca', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dados),
  })
}

export async function editarCategoriaPeca(id: string, dados: DadosCategoriaPeca): Promise<void> {
  await requisitar(`/api/custo/categorias-peca/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dados),
  })
}

export async function excluirCategoriaPeca(id: string): Promise<void> {
  await requisitar(`/api/custo/categorias-peca/${id}`, { method: 'DELETE' })
}

// ---------- Preços acordados (Custo 2.0, Fatia 3) ----------

export interface PrecoAcordado {
  id: string
  cnpj_raiz: string
  descricao: string
  nome_norm: string
  ncm: string | null
  numero_peca: string | null
  preco_centavos: number
  unidade: string | null
  vigente_de: string | null
  observacao: string | null
}

export type DadosPrecoAcordado = {
  cnpj?: string
  descricao: string
  preco_centavos: number
  unidade: string | null
  ncm: string | null
  vigente_de: string | null
  observacao: string | null
}

/** Preços combinados de um fornecedor (por CNPJ; casa a raiz matriz/filial). */
export async function listarPrecosAcordados(cnpj: string): Promise<PrecoAcordado[]> {
  const d = await requisitar<{ ok: true; acordos: PrecoAcordado[] }>(
    `/api/custo/precos-acordados?cnpj=${encodeURIComponent(cnpj)}`
  )
  return d.acordos
}

export async function criarPrecoAcordado(dados: DadosPrecoAcordado): Promise<{ id: string }> {
  return requisitar('/api/custo/precos-acordados', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dados),
  })
}

export async function editarPrecoAcordado(id: string, dados: DadosPrecoAcordado): Promise<void> {
  await requisitar(`/api/custo/precos-acordados/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dados),
  })
}

export async function excluirPrecoAcordado(id: string): Promise<void> {
  await requisitar(`/api/custo/precos-acordados/${id}`, { method: 'DELETE' })
}

export interface ItemComCategoria {
  id: string
  nome: string
  unidade_canonica: string | null
  ncm: string | null
  categoria_peca: string | null
  compras: number
  /** O que o sistema SUGERE pelas palavras-chave (você confirma). */
  sugestao: string | null
}

export async function itensComCategoria(): Promise<{
  itens: ItemComCategoria[]
  categorias: string[]
  sem_confirmacao: number
}> {
  const d = await requisitar<{
    ok: true
    itens: ItemComCategoria[]
    categorias: string[]
    sem_confirmacao: number
  }>('/api/custo/itens-categoria')
  return { itens: d.itens, categorias: d.categorias, sem_confirmacao: d.sem_confirmacao }
}

/** Confirma (ou limpa, com null) a categoria de um item canônico. */
export async function confirmarCategoriaItem(id: string, categoria: string | null): Promise<void> {
  await requisitar(`/api/custo/item/${id}/categoria`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ categoria }),
  })
}

// ---- Cadastro de veículos (frota) ----

export interface Veiculo {
  id: string
  placa: string
  renavam: string | null
  ano_modelo: number | null
  ano_fabricacao: number | null
  tipo: string | null
  tipo_carreta: string | null
  marca_modelo: string | null
  chassi: string | null
  cidade: string | null
  ativo: number
  criado_em: string
  atualizado_em: string | null
}

export interface ContadoresFrota {
  total: number
  ativos: number
  cavalos: number
  carretas: number
}

export interface DadosVeiculo {
  placa?: string
  renavam?: string | null
  ano_modelo?: number | null
  ano_fabricacao?: number | null
  tipo?: string | null
  tipo_carreta?: string | null
  marca_modelo?: string | null
  chassi?: string | null
  cidade?: string | null
}

// ---- Modelo canônico da frota (0058) — unificar grafias do mesmo modelo ----

export interface ModeloFrota {
  /** Nome EFETIVO do grupo (canônico quando unificado, senão o normalizado). */
  modelo: string
  veiculos: number
  tipos: string[]
  /** true = alguém já unificou/nomeou este grupo à mão. */
  unificado: boolean
  /** As grafias originais do cadastro dentro do grupo (mais comum primeiro). */
  grafias: { grafia: string; n: number }[]
}

export async function listarModelosFrota(): Promise<ModeloFrota[]> {
  const d = await requisitar<{ ok: true; modelos: ModeloFrota[] }>('/api/veiculos/modelos')
  return d.modelos
}

/** Junta as grafias escolhidas num nome canônico só (grava nos veículos). */
export async function unificarModelosFrota(
  de: string[],
  para: string
): Promise<{ para: string; veiculos: number }> {
  const d = await requisitar<{ ok: true; para: string; veiculos: number }>(
    '/api/veiculos/modelos/unificar',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ de, para }) }
  )
  return { para: d.para, veiculos: d.veiculos }
}

export async function listarVeiculos(params: {
  busca?: string
  ativo?: '1' | '0'
  pagina?: number
  por_pagina?: number
}): Promise<{ veiculos: Veiculo[]; contadores: ContadoresFrota; paginacao: Paginacao }> {
  const q = new URLSearchParams()
  if (params.busca) q.set('busca', params.busca)
  if (params.ativo) q.set('ativo', params.ativo)
  if (params.pagina) q.set('pagina', String(params.pagina))
  if (params.por_pagina) q.set('por_pagina', String(params.por_pagina))
  return requisitar(`/api/veiculos?${q.toString()}`)
}

export async function criarVeiculo(dados: DadosVeiculo): Promise<{ id: string }> {
  return requisitar('/api/veiculos', { method: 'POST', body: JSON.stringify(dados) })
}

export async function editarVeiculo(id: string, dados: DadosVeiculo): Promise<{ ok: true }> {
  return requisitar(`/api/veiculos/${id}`, { method: 'PUT', body: JSON.stringify(dados) })
}

export async function ativarVeiculo(id: string, ativo: boolean): Promise<{ ok: true }> {
  return requisitar(`/api/veiculos/${id}/ativo`, { method: 'POST', body: JSON.stringify({ ativo }) })
}

export async function excluirVeiculo(id: string): Promise<{ ok: true }> {
  return requisitar(`/api/veiculos/${id}`, { method: 'DELETE' })
}

// ---- Itens canônicos (Etapa 7 — "é a mesma peça?") ----

export interface Canonico {
  id: string
  nome: string
  unidade_canonica: string | null
  ncm: string | null
  n_itens: number
  n_fornecedores: number
}

export interface CanonicoItemFornecedor {
  emitente_cnpj: string | null
  codigo: string | null
  descricao: string | null
  unidade: string | null
  compras: number
  fornecedor_nome: string | null
  fornecedor_apelido: string | null
}

export async function listarCanonicos(params: {
  busca?: string
  comparavel?: boolean
  pagina: number
  por_pagina: number
}): Promise<{ canonicos: Canonico[]; paginacao: Paginacao }> {
  const q = new URLSearchParams()
  if (params.busca) q.set('busca', params.busca)
  if (params.comparavel) q.set('comparavel', '1')
  q.set('pagina', String(params.pagina))
  q.set('por_pagina', String(params.por_pagina))
  return requisitar(`/api/canonicos?${q.toString()}`)
}

export async function obterCanonico(
  id: string,
): Promise<{ canonico: Canonico; itens: CanonicoItemFornecedor[] }> {
  return requisitar(`/api/canonicos/${id}`)
}

export async function renomearCanonico(
  id: string,
  dados: { nome?: string; unidade_canonica?: string },
): Promise<{ ok: true }> {
  return requisitar(`/api/canonicos/${id}`, { method: 'PUT', body: JSON.stringify(dados) })
}

export async function juntarCanonicos(para: string, de: string[]): Promise<{ ok: true; juntados: number }> {
  return requisitar('/api/canonicos/merge', { method: 'POST', body: JSON.stringify({ para, de }) })
}

export async function separarProdutoCanonico(
  id: string,
  cnpj: string,
  codigo: string,
): Promise<{ ok: true; id: string }> {
  return requisitar(`/api/canonicos/${id}/separar`, {
    method: 'POST',
    body: JSON.stringify({ cnpj, codigo }),
  })
}

export async function reprocessarCanonicos(): Promise<{
  processados: number
  canonicos_novos: number
  restantes: number
}> {
  return requisitar('/api/canonicos/reprocessar', { method: 'POST' })
}

// ---- Onde o fornecedor cobra mais (munição de negociação) ----

export interface ItemCaroFornecedor {
  chave: string
  descricao: string
  unidade: string | null
  seu_preco: number
  menor_preco: number
  menor_fornecedor: string
  diferenca_pct: number
  sobrepreco_anual: number
}

export interface DetalheFornecedorCusto {
  itens: ItemCaroFornecedor[]
  total_sobrepreco: number
}

export async function fornecedorItensCusto(
  cnpj: string,
  filtros?: FiltrosCusto,
): Promise<DetalheFornecedorCusto> {
  const q = new URLSearchParams({ cnpj })
  if (filtros?.categoria) q.set('categoria', filtros.categoria)
  if (filtros?.dias != null) q.set('dias', String(filtros.dias))
  return requisitar(`/api/custo/fornecedor-itens?${q.toString()}`)
}

// ---- Sino da área de Custo (alertas ao vivo) ----

export interface AlertasCusto {
  total: number
  limiar_anual: number
  subiu: {
    chave: string
    descricao: string
    fornecedor: string | null
    variacao_pct: number
    valor_anual: number
    ultima_compra: string
  }[]
  economia: {
    chave: string
    descricao: string
    economia_pct: number
    valor_anual: number
    mais_barato: string | null
  }[]
}

export async function alertasCusto(): Promise<AlertasCusto> {
  return requisitar('/api/custo/alertas')
}

// ---- Gasto por categoria de peça ("onde meu dinheiro está indo") ----

export interface GastoCategoria {
  categoria: string
  total: number
  total_anterior: number
  variacao_pct: number | null
  itens: number
  pct: number
  /** % das linhas com categoria confirmada (o resto é palpite do sistema). */
  confirmada_pct: number
}

export interface GastoPorCategoria {
  dias: number | 'tudo'
  categorias: GastoCategoria[]
  total_pecas: number
  total_pecas_anterior: number
  variacao_pct: number | null
  /** Gasto com serviço (NFS-e) e NF-e sem itemização — fora da conta por peça. */
  servico: { total: number; notas: number }
  /** Aquisição de veículo (capex) — à parte, não é custo de operação. */
  capex: { total: number; itens: number; notas: number }
}

export async function gastoPorCategoria(dias: PeriodoVeiculo): Promise<GastoPorCategoria> {
  return requisitar(`/api/custo/gasto-categoria?dias=${dias}`)
}

// ---- Categorizar itens em lote (0/408 confirmados → confirmar de verdade) ----

export interface ItemParaCategorizar {
  id: string
  nome: string
  ncm: string | null
  unidade: string | null
  n_itens: number
  n_fornecedores: number
  /** Categoria já confirmada por uma pessoa (null = ainda não). */
  categoria_confirmada: string | null
  /** O que o sistema chuta pela palavra-chave (null quando nada casa). */
  categoria_sugerida: string | null
}

export interface ItensParaCategorizar {
  itens: ItemParaCategorizar[]
  paginacao: Paginacao
  contadores: { total: number; confirmados: number; sugeridos: number; sem_sugestao: number }
  modo: 'nao_confirmados' | 'todos'
}

export async function itensParaCategorizar(params: {
  modo?: 'nao_confirmados' | 'todos'
  busca?: string
  pagina?: number
  por_pagina?: number
}): Promise<ItensParaCategorizar> {
  const q = new URLSearchParams()
  if (params.modo) q.set('modo', params.modo)
  if (params.busca) q.set('busca', params.busca)
  if (params.pagina) q.set('pagina', String(params.pagina))
  if (params.por_pagina) q.set('por_pagina', String(params.por_pagina))
  const s = q.toString()
  return requisitar(`/api/custo/itens-categorizar${s ? `?${s}` : ''}`)
}

export async function confirmarCategoriasLote(
  itens: { id: string; categoria: string | null }[],
): Promise<{ ok: true; confirmados: number }> {
  return requisitar('/api/custo/itens-categoria-lote', {
    method: 'PUT',
    body: JSON.stringify({ itens }),
  })
}

/** A IA lê as descrições e propõe categoria (id → categoria). Só sugere, não grava. */
export async function sugerirCategoriasComIa(
  ids?: string[],
): Promise<{ sugestoes: Record<string, string>; analisados: number }> {
  return requisitar('/api/custo/sugerir-categorias-ia', {
    method: 'POST',
    body: JSON.stringify(ids ? { ids } : {}),
  })
}

// ---- Sugestões de junção (prováveis mesmas peças que ficaram separadas) ----

export type ConfiancaJuncao = 'alta' | 'media'

export interface SugestaoJuncao {
  confianca: ConfiancaJuncao
  motivo: string
  numero_peca: string | null
  empresas_apos: number
  itens: {
    id: string
    nome: string
    ncm: string | null
    unidade: string | null
    fornecedores: string[]
    compras: number
  }[]
}

export interface SugestoesJuncao {
  sugestoes: SugestaoJuncao[]
  paginacao: Paginacao
  contadores: { total: number; alta: number; media: number }
}

export async function sugestoesJuncao(params: {
  confianca?: 'alta'
  pagina?: number
  por_pagina?: number
}): Promise<SugestoesJuncao> {
  const q = new URLSearchParams()
  if (params.confianca) q.set('confianca', params.confianca)
  if (params.pagina) q.set('pagina', String(params.pagina))
  if (params.por_pagina) q.set('por_pagina', String(params.por_pagina))
  const s = q.toString()
  return requisitar(`/api/custo/sugestoes-juncao${s ? `?${s}` : ''}`)
}

// ---- Ficha do veículo (identidade + custo + notas) ----

export interface NotaDoVeiculo {
  id: string
  numero: string | null
  emitente_nome: string | null
  /** Valor da nota atribuído a ESTE veículo (líquido ÷ nº de placas). */
  valor_atribuido: number
  compartilhada: boolean
  n_placas: number
  data: string
  data_emissao: string | null
}

export interface FichaVeiculo {
  veiculo: Veiculo
  dias: number | null
  total: number
  total_anterior: number
  variacao_pct: number | null
  notas_no_periodo: number
  notas: NotaDoVeiculo[]
  top_itens: { descricao: string; total: number }[]
}

export async function fichaVeiculo(id: string, dias: PeriodoVeiculo): Promise<FichaVeiculo> {
  return requisitar<FichaVeiculo>(`/api/veiculos/${id}/ficha?dias=${dias}`)
}

export interface DadosAnalise {
  tipo: TipoNota
  // NF-e/CT-e sempre tem chave; NFS-e lida de PDF nunca tem
  chave_acesso: string | null
  // parse tolerante: campos não-essenciais podem vir null do backend
  numero: string | null
  serie: string | null
  // Vindo de PDF (melhor esforço) pode não ter sido reconhecido
  emitente_nome: string | null
  emitente_cnpj: string | null
  uf_emitente: string | null
  /** SEMPRE o valor LÍQUIDO (o que a empresa paga) — é o canônico do sistema */
  valor: number | null
  /** Valor BRUTO dos serviços — só vem preenchido na NFS-e COM retenção
   *  (bruto > líquido). null = sem retenção, ou NF-e/CT-e. */
  valor_bruto: number | null
  natureza_operacao: string | null
  data_emissao: string | null
}

/** Alerta de recusa anterior parecida (Etapa C3) */
export interface AlertaRecusa {
  data: string | null
  motivo: string | null
}

/** Nota já cadastrada — devolvida nos avisos/erros de duplicidade (Etapa 1) */
export interface NotaExistente {
  id: string
  numero: string | null
  serie: string | null
  emitente_nome: string | null
  status: StatusNota
  respondida_em: string | null
  criada_em: string
  gestor_nome: string | null
}

/** Unidade já conhecida do mesmo grupo (mesma raiz de CNPJ — Etapa 1.2) */
export interface PossivelFilial {
  fornecedor_id: string
  nome: string | null
  cnpj: string
  cnpj_raiz: string
  destinatario_id: string | null
}

export interface ResultadoAnalise {
  dados: DadosAnalise
  avisos: string[]
  duplicada: boolean
  /** Dados da nota já cadastrada quando duplicada=true (Etapa 1) */
  nota_existente: NotaExistente | null
  /** CNPJ novo cuja raiz já é conhecida — possível filial (Etapa 1.2) */
  possivel_filial: PossivelFilial | null
  gestor_sugerido_id: string | null
  /** De onde veio a sugestão: histórico do CNPJ, grupo, UF ou REGRA (Fase 4) */
  origem_sugestao: 'fornecedor' | 'filial' | 'uf' | 'regra' | null
  /** Placa achada por regex no documento (Etapa A) — só preview; quem manda é o cadastro */
  placa: string | null
  /** true = a placa achada NÃO está na frota cadastrada (confira) */
  placa_fora_frota?: boolean
  /** 0 = a nota NÃO entra no "Baixar organizado" (sem DANFE nem PDF próprio) */
  sai_no_pdf?: number
  /** Fase 3: 'nota' | 'fatura' (conta de consumo, sem aprovador) | 'guia' */
  classe?: string
  /** Recusa anterior parecida do mesmo fornecedor (Etapa C3) — null se não há */
  alerta_recusa: AlertaRecusa | null
  // ---- Política do fornecedor (Fase 1) ----
  /** Categoria padrão do fornecedor — pré-classifica a nota (editável) */
  categoria_sugerida: string | null
  /** Vencimento sugerido (AAAA-MM-DD): explícito do documento ou emissão+prazo */
  vencimento_sugerido: string | null
  /** De onde veio a sugestão de vencimento */
  vencimento_origem: 'documento' | 'fornecedor' | 'regra' | null
  /** Não-nulo quando o CNPJ pertence a um fornecedor BLOQUEADO */
  fornecedor_bloqueado: { nome: string | null; estado: 'bloqueado' } | null
  /** Regra do motor (Fase 4) que casou com esta nota — null se nenhuma */
  regra_aplicada: { id: string; nome: string; auto_aprovavel: boolean } | null
  /** true = fornecedor "placa não obrigatória" (item 3) — não avisa falta de placa */
  fornecedor_placa_dispensada: boolean
  /** true = aprovador padrão do fornecedor é o Estoque (0036) — a nota vai pra
   *  fila do estoque, não pro gestor regional */
  fornecedor_rota_estoque: boolean
}

export interface NotaResumo {
  id: string
  tipo: TipoNota
  numero: string | null
  serie: string | null
  emitente_nome: string
  emitente_cnpj: string | null
  uf_emitente: string | null
  valor: number | null
  status: StatusNota
  data_emissao: string | null
  criada_em: string
  gestor_id: string | null
  gestor_nome: string | null
  boleto_vencimento: string | null
  /** CNPJ da filial (tomadora) dona da nota — Trilha A (achado B6) */
  empresa_cnpj?: string | null
  /** Placa canônica (ABC1234/ABC1D23) — extraída, sugerida por IA ou manual */
  placa: string | null
  /** true = nota de gestor de manutenção sem placa (aviso, nunca bloqueia) */
  placa_ausente: boolean
  /** true = fornecedor marcado "placa não obrigatória" (item 3) — mostra selo
   *  neutro pro admin no lugar do "⚠ sem placa" */
  fornecedor_placa_dispensada: boolean
  /** true = esta nota pede códigos de estoque na aprovação (Etapa 5) */
  estoque: boolean
  /** true = esta nota vai pra fila do Estoque (destino = Estoque, sem gestor) */
  rota_estoque?: boolean
  /** true = o fornecedor tem o Estoque como aprovador padrão (0036) */
  fornecedor_rota_estoque?: boolean
  /** true = a placa da nota NÃO está na frota cadastrada (badge "confira") */
  placa_fora_frota?: boolean
  /** 0 = a nota NÃO entra no "Baixar organizado" (sem DANFE nem PDF próprio) */
  sai_no_pdf?: number
  /** Fase 3: 'nota' | 'fatura' (conta de consumo, sem aprovador) | 'guia' */
  classe?: string
  /** Quem decidiu (0042): 'gestor'|'pagina_aprovador'|'admin'|'auto'|'estoque' */
  decisao_origem?: string | null
  /** NOME de quem decidiu (0061, item 9.1) — pessoa, ou a regra na auto-aprovação */
  decidido_por?: string | null
  /** Item 3 — carimbo de proveniência: POR QUE a nota foi pra este aprovador
   *  (motivo cru: PADRAO_FORNECEDOR | REGRA | POR_UF | MANUAL | ...) */
  motivo_roteamento?: string | null
  /** A mesma coisa em frase pronta: 'é o aprovador padrão deste fornecedor' */
  porque_este_aprovador?: string | null
  /** Item 1 — janela de arrependimento: quando a nota vai sozinha pro
   *  aprovador (ISO). null = sem agendamento (fluxo manual). */
  enviar_em?: string | null
  // --- 9.2/9.3: os dois padrões do fornecedor deste CNPJ ---
  /** Ficha do fornecedor deste CNPJ (null = ainda sem cadastro) */
  fornecedor_id?: string | null
  /** Padrão FORMAL declarado (selo ✅ quando o aprovador da nota é este) */
  fornecedor_destinatario_id?: string | null
  fornecedor_destinatario_nome?: string | null
  /** Padrão OBSERVADO no histórico (selo 🔵) — só vem quando há maioria clara */
  historico_gestor_id?: string | null
  historico_gestor_nome?: string | null
  /** Quantas notas decididas sustentam o padrão observado (tooltip) */
  historico_notas?: number
  /** true = autorizada com ressalva (badge amarelo) */
  com_ressalva?: boolean
  /** true = natureza de GARANTIA (0071) — nunca se paga (fora da fila a
   *  pagar, da guia e do casamento de boleto) */
  garantia?: boolean
}

export interface EventoAuditoria {
  id: string
  tipo_evento: string
  /** O backend devolve o JSON já parseado (objeto) — ou o texto cru se não for JSON */
  detalhes: unknown
  criado_em: string
}

/** Situação do último magic link gerado pra nota */
export interface LinkInfo {
  status: 'ativo' | 'consumido' | 'invalidado' | 'expirado'
  expira_em: string
  criado_em: string
}

/** Guia de pagamento que inclui a nota (Etapa 2) */
export interface GuiaResumo {
  id: string
  numero: string
  status: 'ativa' | 'substituida'
  vencimento: string
  valor_total: number
  criado_em: string
}

/** Códigos de estoque preenchidos pelo gestor na aprovação (Etapa 5) */
export interface CodigosEstoque {
  /** Lista livre de códigos (novo formato — o estoque adiciona/remove com +/-) */
  lista?: string[] | null
  /** Alinhado com `itens` (null = item sem código); null se a nota não tem itens */
  itens: (string | null)[] | null
  /** Código único (nota sem itens) */
  geral: string | null
  por: string
  em: string
}

export interface NotaDetalhe extends NotaResumo {
  /** Valor BRUTO dos serviços — só != null na NFS-e COM retenção (bruto >
   *  líquido). O `valor` herdado do NotaResumo é o LÍQUIDO (o que se paga).
   *  Conferência do ADMIN: o gestor nunca recebe este campo. */
  valor_bruto: number | null
  /** Id do fornecedor cadastrado com o CNPJ do emitente (Fase 2) — null se não há cadastro */
  fornecedor_id: string | null
  /** Guias de pagamento que incluem esta nota (mais recente primeiro) */
  guias: GuiaResumo[]
  /** true = nota arquivada (fornecedor filtrado, 0037) — mostra "recuperar" */
  descartada?: boolean
  /** true = nota roteada pra fila COMPARTILHADA do estoque (0036), sem gestor */
  rota_estoque?: boolean
  /** Códigos digitados pelo gestor na aprovação — null se não preencheu */
  codigos_itens: CodigosEstoque | null
  /** Itens do documento (descrição/valor) — [] quando não há */
  itens: { descricao: string; valor: number | null }[]
  chave_acesso: string | null
  natureza_operacao: string | null
  arquivo_r2_key: string | null
  /** DANFE gerado do XML (documento auxiliar) — null se não é NF-e-XML ou não gerado */
  danfe_r2_key: string | null
  boleto_r2_key: string | null
  boleto_valor: number | null
  motivo_recusa: string | null
  /** Observação do gestor ao autorizar com ressalva (Etapa C1); null = normal */
  ressalva: string | null
  respondida_em: string | null
  recorrente: boolean
  recorrencia: Recorrencia | null
  categoria: CategoriaConta | null
  /** SHA-256 (hex) dos bytes originais — null em notas de antes da Etapa A */
  snapshot_hash: string | null
  snapshot_r2_key: string | null
  snapshot_criado_em: string | null
  /** Frase curta gerada por IA em background — null = ainda não gerou/falhou */
  resumo_ia: string | null
  /** De onde a placa veio: 'regex' | 'ia' | 'manual' (null = sem placa) */
  placa_origem: 'regex' | 'ia' | 'manual' | null
  atualizada_em: string | null
  link: LinkInfo | null
  eventos: EventoAuditoria[]
  /** Etiquetas livres da nota (Fase 3B) */
  tags: string[]
  /** Observações internas do time fiscal (Fase 3B), mais antiga primeiro */
  comentarios: { id: string; texto: string; criado_em: string }[]
  /** Todas as placas da nota (Fase 3C); `placa` (herdado) é a primeira */
  placas: string[]
  /** Rateio por veículo/centro de custo (Fase 3D); valores em centavos */
  rateio: { id: string; rotulo: string; valor_centavos: number }[]
  /** Anexos extras (Fase 3E) — Ordens de Serviço, comprovantes, fotos */
  anexos: AnexoNota[]
}

export interface AnexoNota {
  id: string
  /** 'os' = Ordem de Serviço (ganha resumo por IA); 'outro' = demais arquivos */
  tipo: 'os' | 'outro'
  nome: string
  content_type: string | null
  tamanho: number
  /** Resumo curto gerado pela IA (só OS; null enquanto não gerou/falhou) */
  resumo_ia: string | null
  criado_em: string
}

export interface Contadores {
  aguardando_gestor: number
  autorizadas: number
  a_pagar: number
}

/** Bloco de paginação devolvido pelas listas (Fase 1) */
export interface Paginacao {
  pagina: number
  por_pagina: number
  total: number
  total_paginas: number
}

export interface FiltrosNotas {
  status?: string
  tipo?: string
  gestor_id?: string
  /** CNPJ da empresa/filial dona da nota (tomadora) */
  empresa_cnpj?: string
  /** CNPJ do fornecedor (emitente) */
  fornecedor?: string
  /** Período por data de emissão (AAAA-MM-DD), dia inclusivo */
  data_de?: string
  data_ate?: string
  busca?: string
  /** ---- Filtros Detalhados (painel avançado) ---- */
  /** Categoria da nota (nome canônico em minúsculas) */
  categoria?: string
  /** Período por data de ENTRADA no sistema (criada_em) — AAAA-MM-DD */
  criada_de?: string
  criada_ate?: string
  /** Faixa de valor líquido, em CENTAVOS (inteiro) */
  valor_min?: number
  valor_max?: number
  /** Só notas de manutenção marcadas "sem placa" (badge ⚠) */
  sem_placa?: boolean
  /** Placa (trecho); casa n.placa e a lista JSON n.placas */
  placa?: string
  /** Marcadores */
  com_ressalva?: boolean
  /** Classe do documento: 'nota' | 'fatura' | 'guia', ou 'conta' pra pegar
   *  tudo que NÃO é nota fiscal de compra (fatura + guia juntas). */
  classe?: string
  recorrente?: boolean
  com_retencao?: boolean
  rota_estoque?: boolean
  pede_codigo?: boolean
  /** Despesas Gerais: sem placa OU placa que não está na frota (não é de um
   *  caminhão específico) */
  despesas_gerais?: boolean
  /** Paginação (Fase 1) — ausente = traz tudo (compat) */
  pagina?: number
  por_pagina?: number
  /** true = mostra SÓ as notas descartadas (área "Descartadas", 0037) */
  descartada?: boolean
  /** 'organizado' = a MESMA ordem e o MESMO recorte do PDF "Baixar organizado"
   *  (dia de emissão > fornecedor > filial; só notas COM PDF). Serve pra
   *  conferir a pilha impressa nota por nota, sem pesquisar uma a uma. */
  ordenar?: 'organizado'
}

export interface DadosNovaNota {
  tipo: TipoNota
  /** Gestor responsável. Opcional só quando rota_estoque=true (a nota vai pra
   *  fila do estoque em vez de um gestor). */
  gestor_id?: string
  /** true = esta nota vai pra fila do Estoque (não pro gestor) — 0036 */
  rota_estoque?: boolean
  boleto_vencimento?: string
  boleto_valor?: number
  emitente_nome?: string
  emitente_cnpj?: string
  numero?: string
  serie?: string
  /** LÍQUIDO em centavos (o que a empresa paga) — o canônico */
  valor?: number
  /** BRUTO em centavos (NFS-e com retenção). O servidor só guarda se for MAIOR
   *  que o líquido; igual/menor ele ignora (entende como "sem retenção"). */
  valor_bruto?: number
  data_emissao?: string
  /** UF do prestador (NFS-e) — a análise sugere via IA/CEP, editável no form */
  uf_emitente?: string
  /** Placa (NFS-e) — sugestão da análise (regex/IA); o servidor revalida e a
   *  regex do próprio servidor tem prioridade */
  placa?: string
  recorrente?: boolean
  recorrencia?: Recorrencia
  categoria?: CategoriaConta
}

// ---------- Erro amigável ----------

export class ApiError extends Error {
  status: number
  /** Nota já cadastrada (409 de duplicidade — Etapa 1), quando o backend informa */
  nota_existente?: NotaExistente | null
  /** Fornecedor já cadastrado (409 do "Adicionar fornecedor" — Etapa 1.2) */
  fornecedor_existente?: { id: string; cnpj: string; nome: string | null } | null
  /** Guia (Etapa 2): fornecedor sem Pix/conta — o modal abre o preenchimento manual */
  precisa_pagamento?: boolean

  constructor(mensagem: string, status: number) {
    super(mensagem)
    this.name = 'ApiError'
    this.status = status
  }
}

const ERRO_REDE =
  'Não foi possível falar com o servidor. Verifique sua conexão e tente de novo.'

async function processarResposta<T>(res: Response): Promise<T> {
  let corpo: unknown = null
  try {
    corpo = await res.json()
  } catch {
    // resposta sem JSON (erro de infraestrutura)
  }

  const objeto = corpo as { ok?: boolean; erro?: string } | null

  if (!res.ok || objeto?.ok === false) {
    const mensagem =
      objeto?.erro ??
      (res.status >= 500
        ? 'O servidor encontrou um problema. Tente novamente em instantes.'
        : 'Não foi possível concluir a operação.')
    const erro = new ApiError(mensagem, res.status)
    // Payloads estruturados dos 409 de duplicidade (Etapa 1) viajam no erro
    const extras = objeto as {
      nota_existente?: NotaExistente | null
      fornecedor_existente?: { id: string; cnpj: string; nome: string | null } | null
      precisa_pagamento?: boolean
    } | null
    if (extras?.nota_existente !== undefined) erro.nota_existente = extras.nota_existente
    if (extras?.fornecedor_existente !== undefined) {
      erro.fornecedor_existente = extras.fornecedor_existente
    }
    if (extras?.precisa_pagamento === true) erro.precisa_pagamento = true
    throw erro
  }

  return corpo as T
}

async function requisitar<T>(
  caminho: string,
  init?: RequestInit,
  timeoutMs?: number,
): Promise<T> {
  const chaveSessao = obterChaveSessao()
  const cabecalhos = new Headers(init?.headers)
  if (chaveSessao) cabecalhos.set('Authorization', `Bearer ${chaveSessao}`)

  // Aborta requisição pendurada (usado nas rotas públicas do gestor, que rodam
  // em rede móvel): sem isso, um fetch que nunca volta deixava "Enviando…"/
  // "Entendendo o áudio…" presos pra sempre — só recarregando a página. O
  // abort cai no catch abaixo e vira o mesmo erro de rede que os fluxos já
  // tratam (toast, fallback pra texto, tela de tentar de novo).
  const sinal =
    timeoutMs && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(timeoutMs)
      : init?.signal

  let res: Response
  try {
    res = await fetch(`${API_URL}${caminho}`, { ...init, headers: cabecalhos, signal: sinal })
  } catch {
    throw new ApiError(ERRO_REDE, 0)
  }

  if (res.status === 401 && !caminho.startsWith('/api/admin/')) {
    limparChaveSessao()
    window.dispatchEvent(new Event(EVENTO_NAO_AUTENTICADO))
  }

  return processarResposta<T>(res)
}

// ---------- Funções da API ----------

export async function listarGestores(): Promise<Gestor[]> {
  const dados = await requisitar<{ ok: true; gestores: Gestor[] }>(
    '/api/gestores',
  )
  return dados.gestores
}

/** Atualiza nome, WhatsApp e UFs de um gestor (tela de Configurações). */
export async function atualizarGestor(
  id: string,
  dados: { nome: string; whatsapp: string; ufs: string[] },
): Promise<Gestor> {
  const resposta = await requisitar<{ ok: true; gestor: Gestor }>(
    `/api/gestores/${id}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(dados),
    },
  )
  return resposta.gestor
}

/** Cria um destinatário avulso (aprovador sem região). */
export async function criarDestinatario(dados: {
  nome: string
  whatsapp: string
}): Promise<Gestor> {
  const resposta = await requisitar<{ ok: true; gestor: Gestor }>('/api/gestores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dados),
  })
  return resposta.gestor
}

/** Remove um destinatário avulso (bloqueado se for de manutenção ou tiver notas). */
export async function excluirDestinatario(id: string): Promise<void> {
  await requisitar(`/api/gestores/${id}`, { method: 'DELETE' })
}

// ---------- Delegações (Fase 2) ----------

export interface Delegacao {
  id: string
  gestor_id: string
  gestor_nome: string | null
  suplente_id: string
  suplente_nome: string | null
  /** AAAA-MM-DD, inclusivas */
  inicio: string
  fim: string
  /** true se hoje está dentro do período e o suplente está ativo */
  vigente: boolean
  criado_em: string
}

export async function listarDelegacoes(): Promise<Delegacao[]> {
  const dados = await requisitar<{ ok: true; delegacoes: Delegacao[] }>('/api/delegacoes')
  return dados.delegacoes
}

export async function criarDelegacao(dados: {
  gestor_id: string
  suplente_id: string
  inicio: string
  fim: string
}): Promise<void> {
  await requisitar('/api/delegacoes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dados),
  })
}

export async function excluirDelegacao(id: string): Promise<void> {
  await requisitar(`/api/delegacoes/${id}`, { method: 'DELETE' })
}

/** Define/redefine o PIN (4-6 dígitos) que o gestor usa pra aprovar as notas. */
export async function definirPinGestor(id: string, pin: string): Promise<void> {
  await requisitar(`/api/gestores/${id}/pin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  })
}

/** Remove o PIN do gestor (volta ao acesso só pelo link). */
export async function removerPinGestor(id: string): Promise<void> {
  await requisitar(`/api/gestores/${id}/pin`, { method: 'DELETE' })
}

/** Busca o link permanente da página do aprovador (/p/…) pra copiar. */
export async function obterLinkPaginaAprovador(id: string): Promise<string> {
  const dados = await requisitar<{ ok: true; link: string }>(
    `/api/gestores/${id}/link-pagina`,
  )
  return dados.link
}

/** Ativa/desativa um gestor (inativo some das sugestões e da lista de destino). */
export async function alternarAtivoGestor(id: string, ativo: boolean): Promise<void> {
  await requisitar(`/api/gestores/${id}/ativo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ativo }),
  })
}

// ---------- Fornecedores (Etapa 5) ----------

export async function listarFornecedores(): Promise<Fornecedor[]> {
  const dados = await requisitar<{ ok: true; fornecedores: Fornecedor[] }>('/api/fornecedores')
  return dados.fornecedores
}

/** Lista paginada por GRUPO (raiz de CNPJ) + busca server-side — usada pela
 *  tela Fornecedores. A `listarFornecedores` (sem paginação) segue existindo
 *  pra quem precisa da lista completa (ModalGuia, Regras). */
export async function listarFornecedoresPagina(params: {
  pagina: number
  por_pagina?: number
  busca?: string
}): Promise<{ fornecedores: Fornecedor[]; paginacao: Paginacao }> {
  const query = new URLSearchParams()
  query.set('pagina', String(params.pagina))
  if (params.por_pagina) query.set('por_pagina', String(params.por_pagina))
  if (params.busca?.trim()) query.set('busca', params.busca.trim())
  const dados = await requisitar<{
    ok: true
    fornecedores: Fornecedor[]
    paginacao: Paginacao
  }>(`/api/fornecedores?${query.toString()}`)
  return { fornecedores: dados.fornecedores, paginacao: dados.paginacao }
}

/** Cria/atualiza (upsert por CNPJ) o vínculo fornecedor -> destinatário.
 *  `somente_criar: true` (Adicionar fornecedor) bloqueia CNPJ repetido com
 *  409 + `fornecedor_existente` no ApiError, em vez de mesclar em silêncio.
 *  Os campos de pagamento (Etapa 2) são opcionais e, quando ausentes,
 *  PRESERVAM o que já está salvo (não apagam). */
export async function salvarFornecedor(dados: {
  cnpj: string
  nome?: string | null
  destinatario_id?: string | null
  somente_criar?: boolean
  /** Flag de estoque (Etapa 5) — ausente preserva o que está salvo */
  estoque?: boolean
  /** Aprovador padrão = Estoque (0036) — ausente preserva o que está salvo */
  rota_estoque?: boolean
} & Partial<PagamentoFornecedor>): Promise<Fornecedor> {
  const resposta = await requisitar<{ ok: true; fornecedor: Fornecedor }>('/api/fornecedores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dados),
  })
  return resposta.fornecedor
}

export async function excluirFornecedor(id: string): Promise<void> {
  await requisitar(`/api/fornecedores/${id}`, { method: 'DELETE' })
}

// ---------- 9.4: ações em lote com "plano consumível" ----------

export type AcaoLote = 'trocar_aprovador' | 'autorizar_admin'

export interface ItemPlanoLote {
  id: string
  numero: string | null
  emitente_nome: string | null
  valor: number | null
  status: string
  gestor_nome: string | null
  /** false = fora do lote; `bloqueio` diz por quê */
  ok: boolean
  bloqueio: string | null
  /** Alertas que NÃO impedem, mas o admin precisa ver antes (9.4) */
  avisos: string[]
}

export interface PlanoLote {
  acao: AcaoLote
  destino: string | null
  destino_nome: string | null
  itens: ItemPlanoLote[]
  resumo: { total: number; aplicaveis: number; bloqueadas: number; com_aviso: number }
}

/** Calcula o plano da ação em lote (não muda nada ainda). */
export async function planoLote(dados: {
  nota_ids: string[]
  acao: AcaoLote
  destino?: string
}): Promise<PlanoLote> {
  const r = await requisitar<{ ok: true } & PlanoLote>('/api/notas/plano-lote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dados),
  })
  return { acao: r.acao, destino: r.destino, destino_nome: r.destino_nome, itens: r.itens, resumo: r.resumo }
}

/** Executa o plano JÁ EXIBIDO: cada item vai com o status que apareceu na
 *  tela; nota que mudou nesse meio-tempo volta em `divergentes`. */
export async function aplicarLote(dados: {
  acao: AcaoLote
  destino?: string
  /** 'padrao' também grava o aprovador padrão dos fornecedores envolvidos */
  escopo?: 'nota' | 'padrao'
  observacao?: string
  itens: { id: string; status: string }[]
}): Promise<{ aplicadas: number; divergentes: { id: string; motivo: string }[]; padroes_definidos?: number }> {
  const r = await requisitar<{
    ok: true
    aplicadas: number
    divergentes: { id: string; motivo: string }[]
    padroes_definidos?: number
  }>('/api/notas/aplicar-lote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dados),
  })
  return { aplicadas: r.aplicadas, divergentes: r.divergentes, padroes_definidos: r.padroes_definidos }
}

/** Item 1 — controla a janela de arrependimento de UMA nota: cancelar (fica
 *  esperando você) ou reagendar pra daqui a N minutos. */
export async function ajustarAgendamento(
  notaId: string,
  dados: { minutos?: number; cancelar?: boolean },
): Promise<{ enviar_em: string | null }> {
  const r = await requisitar<{ ok: true; enviar_em: string | null }>(
    `/api/notas/${notaId}/agendamento`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(dados),
    },
  )
  return { enviar_em: r.enviar_em }
}

/** 9.2 — 2º seletor da tela de notas: define o aprovador PADRÃO do fornecedor
 *  pelo CNPJ (cria a ficha se ainda não existir) e repassa às notas dele que
 *  seguem em 'recebida'. `destino` = id de aprovador ativo ou 'estoque'. */
export async function definirPadraoPorCnpj(dados: {
  cnpj: string
  nome?: string | null
  destino: string
}): Promise<{ fornecedor_id: string; notas_atualizadas: number }> {
  const r = await requisitar<{ ok: true; fornecedor_id: string; notas_atualizadas: number }>(
    '/api/fornecedores/padrao-por-cnpj',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(dados),
    },
  )
  return { fornecedor_id: r.fornecedor_id, notas_atualizadas: r.notas_atualizadas }
}

// ---------- Perfil do fornecedor (Fase 1) ----------

/** Detalhe completo de um fornecedor (com o score detalhado). */
export async function obterFornecedor(id: string): Promise<Fornecedor> {
  const dados = await requisitar<{ ok: true; fornecedor: Fornecedor }>(
    `/api/fornecedores/${id}`,
  )
  return dados.fornecedor
}

/** Histórico de todas as notas do CNPJ deste fornecedor. */
export async function listarNotasFornecedor(id: string): Promise<NotaDoFornecedor[]> {
  const dados = await requisitar<{ ok: true; notas: NotaDoFornecedor[] }>(
    `/api/fornecedores/${id}/notas`,
  )
  return dados.notas
}

/** Edição PARCIAL do fornecedor — enviar um campo como null LIMPA (zera) ele.
 *  Campo ausente preserva o que está salvo. Auditado. */
export async function editarFornecedor(
  id: string,
  campos: CamposEditaveisFornecedor,
): Promise<Fornecedor & { notas_atualizadas?: number }> {
  const dados = await requisitar<{
    ok: true
    fornecedor: Fornecedor
    /** Quantas notas 'recebida' foram reatribuídas ao novo aprovador padrão */
    notas_atualizadas?: number
  }>(`/api/fornecedores/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(campos),
  })
  return { ...dados.fornecedor, notas_atualizadas: dados.notas_atualizadas }
}

/** Funde dois cadastros duplicados: o vencedor herda o que não tem e o
 *  perdedor é apagado (só mesmo CNPJ ou mesmo grupo/raiz). Auditado. */
export async function fundirFornecedores(
  vencedorId: string,
  perdedorId: string,
): Promise<Fornecedor> {
  const dados = await requisitar<{ ok: true; fornecedor: Fornecedor }>(
    '/api/fornecedores/merge',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vencedor_id: vencedorId, perdedor_id: perdedorId }),
    },
  )
  return dados.fornecedor
}

// ---------- Categorias (Fase 1 — lista editável) ----------

export async function listarCategorias(): Promise<Categoria[]> {
  const dados = await requisitar<{ ok: true; categorias: Categoria[] }>('/api/categorias')
  return dados.categorias
}

export async function criarCategoria(nome: string): Promise<Categoria> {
  const dados = await requisitar<{ ok: true; categoria: Categoria }>('/api/categorias', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nome }),
  })
  return dados.categoria
}

/** Excluir é bloqueado se alguma nota ou fornecedor usa a categoria. */
export async function excluirCategoria(id: string): Promise<void> {
  await requisitar(`/api/categorias/${id}`, { method: 'DELETE' })
}

// ---------- Contas recorrentes (Etapa 5) ----------

export async function listarRecorrentes(): Promise<ContaRecorrente[]> {
  const dados = await requisitar<{ ok: true; contas: ContaRecorrente[] }>(
    '/api/notas/recorrentes',
  )
  return dados.contas
}

/** Analisa XML (NF-e/CT-e) ou PDF (DANFE de NF-e/CT-e ou DANFSe de NFS-e). */
export async function analisarDocumento(arquivo: File): Promise<ResultadoAnalise> {
  const form = new FormData()
  form.append('arquivo', arquivo)
  const dados = await requisitar<{ ok: true } & ResultadoAnalise>(
    '/api/notas/analisar',
    { method: 'POST', body: form },
  )
  return {
    dados: dados.dados,
    avisos: dados.avisos,
    duplicada: dados.duplicada,
    nota_existente: dados.nota_existente ?? null,
    possivel_filial: dados.possivel_filial ?? null,
    gestor_sugerido_id: dados.gestor_sugerido_id,
    origem_sugestao: dados.origem_sugestao,
    placa: dados.placa,
    alerta_recusa: dados.alerta_recusa,
    categoria_sugerida: dados.categoria_sugerida ?? null,
    vencimento_sugerido: dados.vencimento_sugerido ?? null,
    vencimento_origem: dados.vencimento_origem ?? null,
    fornecedor_bloqueado: dados.fornecedor_bloqueado ?? null,
    regra_aplicada: dados.regra_aplicada ?? null,
    fornecedor_placa_dispensada: dados.fornecedor_placa_dispensada ?? false,
    fornecedor_rota_estoque: dados.fornecedor_rota_estoque ?? false,
  }
}

export async function criarNota(entrada: {
  arquivo: File
  boleto?: File | null
  dados: DadosNovaNota
}): Promise<{ nota: NotaDetalhe; auto_aprovada: boolean }> {
  const form = new FormData()
  form.append('arquivo', entrada.arquivo)
  if (entrada.boleto) form.append('boleto', entrada.boleto)
  form.append('dados', JSON.stringify(entrada.dados))
  const resposta = await requisitar<{ ok: true; nota: NotaDetalhe; auto_aprovada?: boolean }>(
    '/api/notas',
    { method: 'POST', body: form },
  )
  // auto_aprovada (Fase 4): a nota casou uma regra com auto-aprovação e já
  // entrou autorizada — o chamador AVISA o admin (nada de dinheiro em silêncio)
  return { nota: resposta.nota, auto_aprovada: resposta.auto_aprovada === true }
}

/** Monta a query string dos filtros de notas (compartilhada lista + lote PDF). */
function queryFiltrosNotas(filtros: FiltrosNotas): URLSearchParams {
  const params = new URLSearchParams()
  if (filtros.status) params.set('status', filtros.status)
  if (filtros.tipo) params.set('tipo', filtros.tipo)
  if (filtros.gestor_id) params.set('gestor_id', filtros.gestor_id)
  if (filtros.empresa_cnpj) params.set('empresa_cnpj', filtros.empresa_cnpj)
  if (filtros.fornecedor) params.set('fornecedor', filtros.fornecedor)
  if (filtros.data_de) params.set('data_de', filtros.data_de)
  if (filtros.data_ate) params.set('data_ate', filtros.data_ate)
  if (filtros.busca) params.set('busca', filtros.busca)
  // Filtros Detalhados
  if (filtros.categoria) params.set('categoria', filtros.categoria)
  if (filtros.criada_de) params.set('criada_de', filtros.criada_de)
  if (filtros.criada_ate) params.set('criada_ate', filtros.criada_ate)
  if (filtros.valor_min != null) params.set('valor_min', String(filtros.valor_min))
  if (filtros.valor_max != null) params.set('valor_max', String(filtros.valor_max))
  if (filtros.sem_placa) params.set('sem_placa', '1')
  if (filtros.placa) params.set('placa', filtros.placa)
  if (filtros.com_ressalva) params.set('com_ressalva', '1')
  // 'conta' = tudo que não é nota fiscal de compra (fatura + guia de tributo)
  if (filtros.classe) params.set('classe', filtros.classe)
  if (filtros.recorrente) params.set('recorrente', '1')
  if (filtros.com_retencao) params.set('com_retencao', '1')
  if (filtros.rota_estoque) params.set('rota_estoque', '1')
  if (filtros.pede_codigo) params.set('pede_codigo', '1')
  if (filtros.despesas_gerais) params.set('despesas_gerais', '1')
  if (filtros.descartada) params.set('descartada', '1')
  if (filtros.ordenar) params.set('ordenar', filtros.ordenar)
  return params
}

export async function listarNotas(
  filtros: FiltrosNotas = {},
): Promise<{ notas: NotaResumo[]; contadores: Contadores; paginacao: Paginacao }> {
  const params = queryFiltrosNotas(filtros)
  if (filtros.pagina) params.set('pagina', String(filtros.pagina))
  if (filtros.por_pagina) params.set('por_pagina', String(filtros.por_pagina))
  const query = params.toString()
  const dados = await requisitar<{
    ok: true
    notas: NotaResumo[]
    contadores: Contadores
    paginacao: Paginacao
  }>(`/api/notas${query ? `?${query}` : ''}`)
  return { notas: dados.notas, contadores: dados.contadores, paginacao: dados.paginacao }
}

export async function obterNota(id: string): Promise<NotaDetalhe> {
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    `/api/notas/${id}`,
  )
  return dados.nota
}

/** Corrige/preenche/remove a placa da nota (null ou '' remove). Auditado. */
export async function atualizarPlacaNota(
  id: string,
  placa: string | null,
): Promise<NotaDetalhe> {
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    `/api/notas/${id}/placa`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ placa }),
    },
  )
  return dados.nota
}

/** Envia UM ou VÁRIOS anexos (OS/comprovante/foto) pra nota (Fase 3E). */
export async function enviarAnexoNota(
  id: string,
  arquivos: File[],
  tipo: 'os' | 'outro',
  lerIa = false,
): Promise<NotaDetalhe> {
  const form = new FormData()
  for (const arquivo of arquivos) form.append('arquivos', arquivo)
  form.append('tipo', tipo)
  // Estágio 5: leitura por IA da OS é opt-in — só manda 'sim' quando pedida.
  if (lerIa) form.append('ler_ia', 'sim')
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    `/api/notas/${id}/anexos`,
    { method: 'POST', body: form },
  )
  return dados.nota
}

/** Remove um anexo da nota (linha + arquivo). */
export async function removerAnexoNota(id: string, anexoId: string): Promise<NotaDetalhe> {
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    `/api/notas/${id}/anexos/${anexoId}`,
    { method: 'DELETE' },
  )
  return dados.nota
}

/** Caminho do anexo pro admin (aberto via fetch autenticado + blob). */
export function caminhoAnexo(id: string, anexoId: string): string {
  return `/api/notas/${id}/anexos/${anexoId}/arquivo`
}

/** URL pública de um anexo pro GESTOR (mesmo esquema do documento: passe pós-PIN). */
export function urlAnexoPublico(
  token: string,
  notaId: string,
  anexoId: string,
  acesso?: string | null,
): string {
  const base = `${API_URL}/api/publico/${token}/anexo?nota=${encodeURIComponent(notaId)}&anexo=${encodeURIComponent(anexoId)}`
  return acesso ? `${base}&acesso=${encodeURIComponent(acesso)}` : base
}

/** Substitui o rateio da nota (Fase 3D). Lista vazia remove o rateio. */
export async function salvarRateioNota(
  id: string,
  rateio: { rotulo: string; valor_centavos: number }[],
): Promise<NotaDetalhe> {
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    `/api/notas/${id}/rateio`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rateio }),
    },
  )
  return dados.nota
}

/** Substitui a LISTA de placas da nota (Fase 3C). Lista vazia remove todas. */
export async function salvarPlacasNota(id: string, placas: string[]): Promise<NotaDetalhe> {
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    `/api/notas/${id}/placa`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ placas }),
    },
  )
  return dados.nota
}

/** Campos que o admin pode corrigir na nota (todos opcionais — só os enviados
 *  mudam). `valor` em centavos. Só antes de a nota ser autorizada. */
export interface CamposEditaveisNota {
  emitente_nome?: string
  emitente_cnpj?: string | null
  /** LÍQUIDO em centavos */
  valor?: number
  /** BRUTO em centavos; null limpa (= sem retenção). O servidor recusa bruto
   *  igual/menor que o líquido. */
  valor_bruto?: number | null
  numero?: string | null
  serie?: string | null
  data_emissao?: string | null
  natureza_operacao?: string | null
  uf_emitente?: string | null
  gestor_id?: string
  /** true = roteia a nota pra fila COMPARTILHADA do estoque (0036), sem gestor.
   *  Exclusivo com gestor_id — mande um OU outro. */
  rota_estoque?: boolean
  /** Flag "pedir códigos de estoque" desta nota (Etapa 5) */
  estoque?: boolean
  /** Vencimento do boleto (AAAA-MM-DD); null limpa. Trilha A (achado B1). */
  boleto_vencimento?: string | null
  /** Valor do boleto em centavos; null limpa. */
  boleto_valor?: number | null
  /** Categoria da nota (nome da tabela de categorias); null limpa. Trilha A (B7). */
  categoria?: string | null
}

/** Corrige dados extraídos e/ou troca o destinatário (PUT parcial). Auditado. */
export async function editarNota(
  id: string,
  campos: CamposEditaveisNota,
): Promise<NotaDetalhe> {
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(`/api/notas/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(campos),
  })
  return dados.nota
}

/** Exclui a nota (registro + arquivos do R2). Só antes de autorizar. */
export async function excluirNota(id: string): Promise<void> {
  await requisitar(`/api/notas/${id}`, { method: 'DELETE' })
}

// ---------- Filiais (Trilha A, achado B6) ----------
// As empresas (tomadoras) que EXISTEM nas notas — o filtro de filial deixa de
// ser uma lista fixa de 3 CNPJs no código (a operação tem 11 filiais).

export interface FilialNotas {
  empresa_cnpj: string
  notas: number
}

export async function listarFiliaisNotas(): Promise<FilialNotas[]> {
  const dados = await requisitar<{ ok: true; filiais: FilialNotas[] }>('/api/notas/filiais')
  return dados.filiais
}

/** Rótulo curto e humano da filial pelo CNPJ (matriz/filial NNNN/Blue). */
export function rotuloFilial(cnpjFilial: string | null | undefined): string {
  if (!cnpjFilial) return '—'
  const so = cnpjFilial.replace(/\D/g, '')
  const raiz = so.slice(0, 8)
  const sufixo = so.slice(8, 12)
  if (raiz === '07063949') return sufixo === '0001' ? 'Barbieri matriz' : `Barbieri ${sufixo}`
  if (raiz === '22043688') return 'Blue Transportes'
  return so.length === 14
    ? `${so.slice(0, 2)}.${so.slice(2, 5)}.${so.slice(5, 8)}/${so.slice(8, 12)}-${so.slice(12)}`
    : so
}

// ---------- Mesa de trabalho (Trilha B) ----------
// "O que precisa de mim AGORA?" em 4 blocos, numa chamada só.

export interface MesaNotaTriagem {
  id: string
  emitente_nome: string | null
  valor: number | null
  criada_em: string
  empresa_cnpj: string | null
  dias_esperando: number
}

export interface MesaAprovador {
  gestor_id: string | null
  gestor_nome: string | null
  gestor_tipo: string | null
  q: number
  soma: number
  esperando_desde: string | null
  dias_esperando: number
  /** true = passou do prazo configurado (linha vermelha + Cobrar em destaque) */
  estourou: boolean
}

export interface MesaNotaPagar {
  id: string
  emitente_nome: string | null
  valor: number | null
  boleto_valor: number | null
  boleto_vencimento: string | null
}

// Item 10 (28/07): recusa é trabalho — corrigir e reenviar, ou arquivar
export interface MesaNotaRecusada {
  id: string
  emitente_nome: string | null
  valor: number | null
  motivo_recusa: string | null
  dias_paradas: number
}

// Item 9 (28/07): aviso acionável vira tarefa — resolve direto da Mesa
export interface MesaAviso {
  id: string
  tipo: string
  severidade: string
  titulo: string
  criado_em: string
}

export interface Mesa {
  prazo_aprovador_horas: number
  /** Item 1 — janela de arrependimento em minutos (0 = desligada) */
  janela_envio_min: number
  triagem: { total: number; soma: number; notas: MesaNotaTriagem[] }
  aprovadores: MesaAprovador[]
  pagar: {
    total: number
    soma: number
    vencidas: number
    sem_vencimento: number
    notas: MesaNotaPagar[]
  }
  revisar: { lixeira: number; avisos: number; avisos_lista: MesaAviso[] }
  recusadas: { total: number; soma: number; notas: MesaNotaRecusada[] }
}

// ---------- Área Boletos (29/07): o que chegou no boletos@ ----------
export interface AnexoEmail {
  hash: string
  nome: string | null
  resultado: string | null
  nota_id: string | null
  criado_em: string
  r2_key: string | null
  cnpj_beneficiario: string | null
  valor_centavos: number | null
  vencimento: string | null
  assunto: string | null
  remetente: string | null
  nota_numero: string | null
  nota_emitente: string | null
  boleto_vencimento: string | null
  nota_tem_danfe: number | null
  nota_arquivo_r2_key: string | null
  /** nome do fornecedor no cadastro (pelo CNPJ do beneficiário) */
  beneficiario_nome: string | null
  /** Fase 2 — modo sombra: o que a IA ACHA que o documento é (ela não age) */
  classe_sugerida: string | null
  confianca: number | null
  /** JSON {cnpj, valor_centavos, vencimento, tributo, descricao} lido pela IA */
  campos_ia: string | null
  /** JSON [{id, numero}] quando o boleto casou com mais de uma nota */
  notas_json: string | null
}

/** Fase 2 fatia 2 — a fila de conferência do modo sombra. */
export interface AnexoTriagem {
  hash: string
  nome: string | null
  resultado: string | null
  criado_em: string
  r2_key: string | null
  cnpj_beneficiario: string | null
  valor_centavos: number | null
  vencimento: string | null
  classe_sugerida: string | null
  confianca: number | null
  campos_ia: string | null
  assunto: string | null
  remetente: string | null
}

export interface TriagemIa {
  pendentes: AnexoTriagem[]
  /** dos conferidos, quantos a IA acertou — o número que libera ligar ações */
  acuracia: { conferidos: number; acertos: number }
}

export async function obterTriagemIa(): Promise<TriagemIa> {
  return requisitar<{ ok: true } & TriagemIa>('/api/emails/triagem')
}

export async function confirmarClasseAnexo(
  hash: string,
  classe: string,
  aprender: boolean,
): Promise<{ ok: true; classe: string; aprendeu_cnpj: string | null }> {
  return requisitar(`/api/emails/anexo/${hash}/confirmar-classe`, {
    method: 'POST',
    body: JSON.stringify({ classe, aprender }),
  })
}

export interface BoletoBloqueio {
  cnpj: string
  nome: string | null
  criado_em: string
}

/** Caminho do arquivo do anexo (fetch autenticado + blob, padrão dos downloads). */
export function caminhoAnexoEmail(hash: string): string {
  return `/api/emails/anexo/${hash}`
}

export async function excluirAnexoEmail(hash: string): Promise<void> {
  await requisitar(`/api/emails/anexo/${hash}`, { method: 'DELETE' })
}

/** CASAMENTO MANUAL (30/07): aponta 1..6 notas pro boleto — decisão absoluta
 *  do humano; vale mesmo com valor diferente (juros/parcela/desconto). */
export async function casarAnexoEmail(
  hash: string,
  notaIds: string[],
): Promise<{ resultado: string; nota_id: string | null }> {
  return requisitar(`/api/emails/anexo/${hash}/casar`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nota_ids: notaIds }),
  })
}

export async function reprocessarAnexoEmail(
  hash: string,
): Promise<{ resultado: string; nota_id: string | null }> {
  return requisitar(`/api/emails/anexo/${hash}/reprocessar`, { method: 'POST' })
}

/** Botão "Ler com IA" (freio de custo 10/08): a IA olha ESTE documento agora
 *  — PDF tenta virar nota; foto/scan é classificada (+ auto-descarte/fatura). */
export async function lerAnexoComIa(hash: string): Promise<{
  resultado?: string | null
  nota_id?: string | null
  classe?: string
  confianca?: number
  descartado?: boolean
  detalhe?: string
}> {
  return requisitar(`/api/emails/anexo/${hash}/ler-ia`, { method: 'POST' })
}

export async function descartarAnexoEmail(
  hash: string,
  bloquearFornecedor: boolean,
): Promise<{ bloqueado: string | null }> {
  return requisitar(`/api/emails/anexo/${hash}/descartar`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bloquear_fornecedor: bloquearFornecedor }),
  })
}

export async function listarBloqueiosBoleto(): Promise<BoletoBloqueio[]> {
  const d = await requisitar<{ ok: true; bloqueios: BoletoBloqueio[] }>('/api/emails/bloqueios')
  return d.bloqueios
}

export async function desbloquearBoleto(cnpj: string): Promise<void> {
  await requisitar(`/api/emails/bloqueios/${cnpj}`, { method: 'DELETE' })
}

export interface BoletoBarrado {
  remetente: string | null
  total: number
  motivo: string | null
  ultimo: string
}

/**
 * O que `?secao=resumo` devolve DE VERDADE — só resumo/placar/contagens.
 * ⚠️ Este tipo já MENTIU uma vez: declarava as listas (casados[], avaliar[]…)
 * do formato antigo como obrigatórias, sendo que o resumo não as manda —
 * qualquer `data.casados.length` compilava e explodia em produção (a mesma
 * classe do incidente de tela branca de 30/07). Tipo = resposta real, sempre.
 */
export interface AreaBoletos {
  resumo: {
    emails: number
    emails_ignorados: number
  } | null
  /** Placar honesto: casados ÷ boletos DE VERDADE (lidos), não ÷ tudo. */
  placar: {
    boletos_lidos: number
    casados: number
    pendentes: number
    /** Quanto dinheiro está PARADO na fila esperando decisão (centavos). */
    parado_centavos: number
    /** Itens da fila com valor impossível (leitura falsa) — a tela declara. */
    valores_ilegiveis: number
  } | null
  /** Emails barrados por remetente (CT-e do multicte etc.) — só informativo. */
  barrados: BoletoBarrado[]
  /** Quantos anexos em cada seção (pros títulos, sem baixar as listas).
   *  São COUNT de verdade no servidor — não a contagem de uma fatia. */
  contagens: {
    total: number
    precisa: number
    casados: number
    guias: number
    links: number
    notas: number
    descartados: number
  } | null
}

/** Resumo + contagens (leve). As LISTAS vêm por seção, paginadas.
 *  `secao=resumo` de propósito: a URL SEM parâmetro mantém o formato antigo
 *  (4 listas) pra aba aberta com bundle velho não quebrar (lição de 30/07). */
export async function obterAreaBoletos(): Promise<AreaBoletos> {
  return requisitar<{ ok: true } & AreaBoletos>('/api/emails/boletos?secao=resumo')
}

/**
 * Seções da área de Boletos. `precisa` é a FILA DE TRABALHO (o que espera
 * decisão sua, ordenado por dinheiro); as outras são consulta.
 * `guias` = tributo (GNRE/DARF…), `links` = documento que veio só como link,
 * `notas` = XML/PDF que virou nota no sistema.
 */
export type SecaoBoletos =
  | 'precisa'
  | 'casados'
  | 'guias'
  | 'links'
  | 'notas'
  | 'descartados'

/** Uma seção da área de Boletos, paginada (25 por página no servidor). */
export async function obterSecaoBoletos(
  secao: SecaoBoletos,
  pagina: number,
): Promise<{ itens: AnexoEmail[]; paginacao: Paginacao }> {
  return requisitar<{ ok: true; itens: AnexoEmail[]; paginacao: Paginacao }>(
    `/api/emails/boletos?secao=${secao}&pagina=${pagina}`,
  )
}

/** Nota candidata pra VINCULAR um boleto pendente (item B). */
export interface NotaCandidataBoleto {
  id: string
  numero: string | null
  emitente_nome: string | null
  emitente_cnpj: string | null
  valor: number | null
  boleto_valor: number | null
  boleto_vencimento: string | null
  status: string
  data_emissao: string | null
}

export async function sugerirNotasParaAnexo(
  hash: string,
  q?: string,
): Promise<{
  anexo: { valor_centavos: number | null; vencimento: string | null; cnpj: string | null }
  candidatas: NotaCandidataBoleto[]
}> {
  const qs = q && q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''
  return requisitar(`/api/emails/anexo/${hash}/candidatas${qs}`)
}

export async function vincularAnexoANota(
  hash: string,
  notaId: string,
): Promise<{ nota_id: string; numero: string | null }> {
  return requisitar(`/api/emails/anexo/${hash}/vincular`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nota_id: notaId }),
  })
}

export async function obterMesa(): Promise<Mesa> {
  const dados = await requisitar<{ ok: true } & Mesa>('/api/mesa')
  return dados
}

// Item 6 (28/07): o boleto chega DEPOIS, por email/WhatsApp — este é o campo
// rápido da fila de pagamento (aceita nota já autorizada, ao contrário do PUT
// geral). null limpa.
export async function salvarVencimentoNota(id: string, vencimento: string | null): Promise<void> {
  await requisitar(`/api/notas/${id}/vencimento`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vencimento }),
  })
}

// ---------- Item 2: "estou esperando" (aging de APROVAÇÃO) ----------

export type FaixaEspera = 'em_dia' | 'atencao' | 'atrasado' | 'critico'

export interface NotaEsperando {
  id: string
  numero: string | null
  emitente_nome: string | null
  valor: number | null
  dias: number
  faixa: FaixaEspera
}

export interface GrupoEsperando {
  gestor_id: string | null
  gestor_nome: string | null
  gestor_tipo: string | null
  tem_whatsapp: boolean
  total: number
  soma: number
  dias_mais_antiga: number
  faixas: Record<FaixaEspera, number>
  notas: NotaEsperando[]
}

export interface Esperando {
  total: number
  soma: number
  faixas: Record<FaixaEspera, number>
  /** % das notas no bucket 0–2 dias (a régua do setor pede 70–80%) */
  pct_em_dia: number
  /** % com 8+ dias — acima de 20% é bandeira vermelha */
  pct_atrasado: number
  bandeira_vermelha: boolean
  grupos: GrupoEsperando[]
}

/** O que saiu da minha mão, pra quem, desde quando (bloco da Mesa). */
export async function obterEsperando(): Promise<Esperando> {
  const d = await requisitar<{ ok: true } & Esperando>('/api/mesa/esperando')
  return d
}

/** Cobra um aprovador: gera link novo + mensagem de lembrete (wa.me). */
export async function cobrarAprovador(
  gestorId: string,
): Promise<{ wa_url: string; quantidade: number; dias_esperando: number }> {
  return requisitar('/api/mesa/cobrar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ gestor_id: gestorId }),
  })
}

// ---------- Sugestões de aprovador padrão (C2 do plano Mesa) ----------
// O sistema APONTA (pelo histórico de roteamento), você confirma em massa.

export interface SugestaoPadrao {
  fornecedor_id: string
  nome: string
  apelido: string | null
  cnpj: string
  gestor_id: string
  gestor_nome: string | null
  notas: number
}

export async function listarSugestoesPadrao(): Promise<SugestaoPadrao[]> {
  const dados = await requisitar<{ ok: true; sugestoes: SugestaoPadrao[] }>(
    '/api/fornecedores/sugestoes-padrao',
  )
  return dados.sugestoes
}

export async function aplicarPadroesFornecedores(
  itens: { fornecedor_id: string; gestor_id: string }[],
): Promise<number> {
  const dados = await requisitar<{ ok: true; aplicados: number }>(
    '/api/fornecedores/aplicar-padroes',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itens }),
    },
  )
  return dados.aplicados
}

/** Retroage a categoria padrão do fornecedor às notas dele sem categoria. */
export async function aplicarCategoriaFornecedor(id: string): Promise<number> {
  const dados = await requisitar<{ ok: true; notas_atualizadas: number }>(
    `/api/fornecedores/${id}/aplicar-categoria`,
    { method: 'POST' },
  )
  return dados.notas_atualizadas
}

// ---------- Arquivos protegidos ----------
// As rotas /api/notas/:id/{arquivo,boleto,snapshot} exigem a sessão no header
// Authorization — um <a href> puro NÃO manda esse header (dava 401 desde que o
// login entrou na Etapa 4). Por isso o arquivo é buscado via fetch autenticado
// e aberto/baixado como blob.

export function caminhoArquivo(id: string): string {
  return `/api/notas/${id}/arquivo`
}

export function caminhoBoleto(id: string): string {
  return `/api/notas/${id}/boleto`
}

export function caminhoSnapshot(id: string): string {
  return `/api/notas/${id}/snapshot`
}

/** DANFE (documento auxiliar gerado do XML de NF-e) — abrir via blob protegido. */
export function caminhoDanfe(id: string): string {
  return `/api/notas/${id}/danfe`
}

/** Documento ORIGINAL da nota (o arquivo que entrou — PDF ou XML). */
export function caminhoArquivoNota(id: string): string {
  return `/api/notas/${id}/arquivo`
}

/** (Re)gera o DANFE de uma nota XML de NF-e já cadastrada (botão do detalhe). */
export async function gerarDanfeNota(id: string): Promise<NotaDetalhe> {
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    `/api/notas/${id}/gerar-danfe`,
    { method: 'POST' },
  )
  return dados.nota
}

/** Áudio da recusa/ressalva por voz (Etapa C2) — a chave vem do evento de
 *  auditoria (detalhes.audio_r2_key). */
export function caminhoAudio(id: string, chave: string): string {
  return `/api/notas/${id}/audio?key=${encodeURIComponent(chave)}`
}

/**
 * Busca um arquivo protegido e devolve um object URL pronto pra usar em
 * <audio>/<img> (que não mandam o header de sessão). Quem chama é dono da URL
 * e deve chamar URL.revokeObjectURL quando não precisar mais.
 */
export async function urlBlobProtegido(caminho: string): Promise<string> {
  const blob = await buscarBlobProtegido(caminho)
  return URL.createObjectURL(blob)
}

async function buscarBlobProtegido(caminho: string): Promise<Blob> {
  const chaveSessao = obterChaveSessao()
  const cabecalhos = new Headers()
  if (chaveSessao) cabecalhos.set('Authorization', `Bearer ${chaveSessao}`)

  let res: Response
  try {
    res = await fetch(`${API_URL}${caminho}`, { headers: cabecalhos })
  } catch {
    throw new ApiError(ERRO_REDE, 0)
  }
  if (res.status === 401) {
    limparChaveSessao()
    window.dispatchEvent(new Event(EVENTO_NAO_AUTENTICADO))
  }
  if (!res.ok) {
    throw new ApiError(
      res.status === 404
        ? 'Arquivo não encontrado.'
        : 'Não foi possível abrir o arquivo.',
      res.status,
    )
  }
  return res.blob()
}

/**
 * Abre o arquivo numa aba nova. Passe a janela criada NO clique
 * (`window.open('', '_blank')`) pra não cair no bloqueador de pop-up —
 * a navegação acontece quando o download termina.
 */
export async function abrirArquivoProtegido(
  caminho: string,
  janela?: Window | null,
): Promise<void> {
  let blob: Blob
  try {
    blob = await buscarBlobProtegido(caminho)
  } catch (e) {
    janela?.close()
    throw e
  }
  const url = URL.createObjectURL(blob)
  if (janela) janela.location.href = url
  else window.open(url, '_blank', 'noopener')
  // O viewer já carregou o conteúdo; depois disso a URL pode ser liberada
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Baixa o arquivo com nome amigável (downloads não passam pelo bloqueador). */
export async function baixarArquivoProtegido(
  caminho: string,
  nomeArquivo: string,
): Promise<void> {
  const blob = await buscarBlobProtegido(caminho)
  const url = URL.createObjectURL(blob)
  const ancora = document.createElement('a')
  ancora.href = url
  ancora.download = nomeArquivo
  document.body.appendChild(ancora)
  ancora.click()
  ancora.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/**
 * Baixa o LOTE em PDF único das notas que batem os filtros (Fatia 3). Junta os
 * DANFE/DANFSe numa ordem só. `opcoes.organizado` (não é o padrão) agrupa por
 * dia > fornecedor > filial e põe uma página separadora por grupo. Em erro
 * (nenhuma nota, ou lote grande demais), lê a mensagem do servidor.
 */
export async function baixarLotePdf(
  filtros: FiltrosNotas = {},
  opcoes: { organizado?: boolean } = {},
): Promise<void> {
  const params = queryFiltrosNotas(filtros)
  if (opcoes.organizado) params.set('ordenar', 'organizado')
  const query = params.toString()
  const chaveSessao = obterChaveSessao()
  const cabecalhos = new Headers()
  if (chaveSessao) cabecalhos.set('Authorization', `Bearer ${chaveSessao}`)

  let res: Response
  try {
    res = await fetch(`${API_URL}/api/notas/lote-pdf${query ? `?${query}` : ''}`, {
      headers: cabecalhos,
    })
  } catch {
    throw new ApiError(ERRO_REDE, 0)
  }
  if (res.status === 401) {
    limparChaveSessao()
    window.dispatchEvent(new Event(EVENTO_NAO_AUTENTICADO))
  }
  if (!res.ok) {
    let msg = 'Não foi possível gerar o lote.'
    try {
      const corpo = (await res.json()) as { erro?: string }
      if (corpo?.erro) msg = corpo.erro
    } catch {
      /* corpo não-JSON: mantém a mensagem genérica */
    }
    throw new ApiError(msg, res.status)
  }

  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const ancora = document.createElement('a')
  ancora.href = url
  ancora.download = `notas-lote-${opcoes.organizado ? 'organizado' : new Date().toISOString().slice(0, 10)}.pdf`
  document.body.appendChild(ancora)
  ancora.click()
  ancora.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

// ---------- Área do Estoque (papel 'estoque') ----------

export interface ItemEstoque {
  nota_id: string
  tipo: TipoNota
  numero: string | null
  serie: string | null
  emitente_nome: string | null
  emitente_cnpj: string | null
  uf_emitente: string | null
  valor: number | null
  natureza_operacao: string | null
  data_emissao: string | null
  tem_pdf: boolean
  placas: string[]
  pede_estoque: boolean
  itens: { indice: number; descricao: string; valor: number | null }[]
  codigos: {
    lista?: string[] | null
    itens: (string | null)[] | null
    geral: string | null
    por: string
    em: string
  } | null
  resumo_ia: string | null
}

export interface FilaEstoque {
  fila: ItemEstoque[]
  /** Item 7 (28/07): aprovadores ativos pro "não é minha" do estoque */
  aprovadores: { id: string; nome: string }[]
}

export async function buscarFilaEstoque(): Promise<FilaEstoque> {
  const dados = await requisitar<{ ok: true; fila: ItemEstoque[]; total: number; aprovadores?: { id: string; nome: string }[] }>(
    '/api/estoque/fila',
  )
  return { fila: dados.fila, aprovadores: dados.aprovadores ?? [] }
}

/** Item 7 (28/07): o "não é minha" do estoque — destino null = devolver pro
 *  escritório (triagem). */
export async function naoEMinhaEstoque(
  notaId: string,
  destino: string | null,
  observacao?: string,
): Promise<{ destino_nome: string | null; sem_conhecimento: boolean }> {
  return requisitar(`/api/estoque/${notaId}/nao-e-minha`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ destino, observacao: observacao || undefined }),
  })
}

export async function autorizarEstoque(
  notaId: string,
  observacao?: string,
): Promise<void> {
  await requisitar(`/api/estoque/${notaId}/autorizar`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(observacao ? { observacao } : {}),
  })
}

export async function recusarEstoque(notaId: string, motivo: string): Promise<void> {
  await requisitar(`/api/estoque/${notaId}/recusar`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ motivo }),
  })
}

/** Conferir o código de estoque (ação separada da decisão). Passe `lista`
 *  (lista livre de códigos, com +/-) — ou os formatos antigos `codigos`/`codigo_geral`. */
export async function codigoEstoque(
  notaId: string,
  corpo: { lista?: string[]; codigos?: { indice: number; codigo: string }[]; codigo_geral?: string },
): Promise<ItemEstoque['codigos']> {
  const dados = await requisitar<{ ok: true; codigos: ItemEstoque['codigos'] }>(
    `/api/estoque/${notaId}/codigo`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo),
    },
  )
  return dados.codigos
}

/** Registrar/ajustar a(s) placa(s) da nota pelo estoque (Frente 2). */
export async function placaEstoque(notaId: string, placas: string[]): Promise<string[]> {
  const dados = await requisitar<{ ok: true; placas: string[] }>(
    `/api/estoque/${notaId}/placa`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ placas }),
    },
  )
  return dados.placas
}

/** Anexar UM ou VÁRIOS arquivos (foto/PDF) pelo estoque — viram anexos da nota
 *  pro admin. Devolve a lista do que entrou. */
export async function anexarEstoque(
  notaId: string,
  arquivos: File[],
): Promise<{ id: string; nome: string }[]> {
  const form = new FormData()
  for (const arquivo of arquivos) form.append('arquivos', arquivo)
  const dados = await requisitar<{ ok: true; anexos: { id: string; nome: string }[] }>(
    `/api/estoque/${notaId}/anexo`,
    { method: 'POST', body: form },
  )
  return dados.anexos
}

/** Documento da nota de estoque (PDF/XML) — abrir via blob protegido. */
export function caminhoArquivoEstoque(notaId: string): string {
  return `/api/estoque/${notaId}/arquivo`
}

/** DANFE (gerado do XML) da nota de estoque — abrir via blob protegido. */
export function caminhoDanfeEstoque(notaId: string): string {
  return `/api/estoque/${notaId}/danfe`
}

// (A antiga fila "A pagar" — Etapa 3 — morreu no B4 do plano Mesa: nenhuma
// tela lia o endpoint desde que Autorizados a substituiu; a fila de vencimentos
// agora vive no bloco 3 da MESA. Achado B8 da análise crítica.)

// ---------- Autorizados (histórico de decisões) ----------

export type TipoDecisao = 'autorizada' | 'com_ressalva' | 'recusada'

export interface Autorizacao {
  nota_id: string
  numero: string | null
  emitente_nome: string | null
  valor: number | null
  tipo: TipoNota
  status: StatusNota
  decisao: TipoDecisao
  /** Quem decidiu (gestor, admin, estoque ou página do aprovador) */
  autorizador: string
  /** 'admin' | 'estoque' | 'pagina_aprovador' | null (gestor via magic link) */
  origem: string | null
  /** Data/hora ISO da decisão */
  quando: string
  observacao: string | null
  ressalva: string | null
  motivo: string | null
  placas: string[]
  /** Códigos de estoque conferidos (JSON já parseado) — formato variado */
  codigos: unknown
}

export interface FiltrosAutorizacoes {
  autorizador?: string
  de?: string
  ate?: string
  decisao?: TipoDecisao
  pagina?: number
  por_pagina?: number
}

export async function listarAutorizacoes(filtros: FiltrosAutorizacoes = {}): Promise<{
  decisoes: Autorizacao[]
  autorizadores: string[]
  paginacao: Paginacao
}> {
  const params = new URLSearchParams()
  if (filtros.autorizador) params.set('autorizador', filtros.autorizador)
  if (filtros.de) params.set('de', filtros.de)
  if (filtros.ate) params.set('ate', filtros.ate)
  if (filtros.decisao) params.set('decisao', filtros.decisao)
  if (filtros.pagina) params.set('pagina', String(filtros.pagina))
  if (filtros.por_pagina) params.set('por_pagina', String(filtros.por_pagina))
  const query = params.toString()
  const dados = await requisitar<{
    ok: true
    decisoes: Autorizacao[]
    autorizadores: string[]
    paginacao: Paginacao
  }>(`/api/notas/autorizacoes${query ? `?${query}` : ''}`)
  return { decisoes: dados.decisoes, autorizadores: dados.autorizadores, paginacao: dados.paginacao }
}

export interface EnvioLoteGestor {
  gestor_id: string
  gestor_nome: string
  quantidade: number
  magic_url: string
  wa_url: string
  /** true quando a mensagem foi a de AVISO (link da página permanente do aprovador) */
  modo_aviso?: boolean
}

/** Modo do envio em lote: 'link' = link de autorização (padrão);
 *  'aviso' = só avisa que há notas novas, com o link da página do aprovador. */
export type ModoEnvioLote = 'link' | 'aviso'

export interface ResultadoEnvioLote {
  enviados: EnvioLoteGestor[]
  ignorados: { nota_id: string; motivo: string }[]
}

/** Envia várias notas ao gestor de uma vez; devolve um link de WhatsApp por gestor.
 *  `overrideGestorId` (Etapa 4.3) manda TODAS pra esse aprovador só neste envio
 *  — não altera o aprovador padrão do fornecedor. */
export async function enviarLote(
  notaIds: string[],
  overrideGestorId?: string,
  pedirEstoque?: boolean,
  modo?: ModoEnvioLote,
): Promise<ResultadoEnvioLote> {
  const dados = await requisitar<{ ok: true } & ResultadoEnvioLote>('/api/notas/enviar-lote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      nota_ids: notaIds,
      ...(overrideGestorId ? { override_gestor_id: overrideGestorId } : {}),
      ...(pedirEstoque ? { estoque: true } : {}),
      ...(modo === 'aviso' ? { modo: 'aviso' } : {}),
    }),
  })
  return { enviados: dados.enviados, ignorados: dados.ignorados }
}

export async function marcarEnviadaFinanceiro(id: string): Promise<NotaDetalhe> {
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    `/api/notas/${id}/enviar-financeiro`,
    { method: 'POST' },
  )
  return dados.nota
}

export async function desfazerEnviadaFinanceiro(id: string): Promise<NotaDetalhe> {
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    `/api/notas/${id}/desfazer-financeiro`,
    { method: 'POST' },
  )
  return dados.nota
}

/** O admin autoriza a nota ele mesmo ("já estou ciente"), com observação opcional. */
export async function autorizarNotaAdmin(id: string, observacao?: string): Promise<NotaDetalhe> {
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    `/api/notas/${id}/autorizar-admin`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(observacao ? { observacao } : {}),
    },
  )
  return dados.nota
}

/**
 * CONFERE uma conta (fatura de concessionária ou guia de tributo) — o fluxo
 * delas não tem aprovador: chega, alguém confere o valor e vai pra pagar.
 * Recusado pelo servidor em nota fiscal de compra.
 */
export async function conferirConta(id: string, observacao?: string): Promise<NotaDetalhe> {
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    `/api/notas/${id}/conferir`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(observacao ? { observacao } : {}),
    },
  )
  return dados.nota
}

/** Reabre (estorna) uma nota autorizada/recusada, voltando pra "recebida". */
export async function reabrirNota(id: string): Promise<NotaDetalhe> {
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    `/api/notas/${id}/reabrir`,
    { method: 'POST' },
  )
  return dados.nota
}

/** Adiciona a nota à página fixa (/p/) do aprovador — sem gerar link/WhatsApp.
 *  Sem gestorId, usa o aprovador que a nota já tem. */
export async function adicionarNotaAoLink(
  id: string,
  gestorId?: string,
): Promise<{ gestor_nome: string; ja_estava: boolean; link_pagina: string | null; nota: NotaDetalhe }> {
  const dados = await requisitar<{
    ok: true
    gestor_nome: string
    ja_estava: boolean
    link_pagina: string | null
    nota: NotaDetalhe
  }>(`/api/notas/${id}/adicionar-ao-link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(gestorId ? { gestor_id: gestorId } : {}),
  })
  return {
    gestor_nome: dados.gestor_nome,
    ja_estava: dados.ja_estava,
    link_pagina: dados.link_pagina,
    nota: dados.nota,
  }
}

export type ResultadoLinkNota =
  | { ok: true; nota_id: string; gestor_id: string; gestor_nome: string; ja_estava: boolean }
  | { ok: false; nota_id: string; erro: string }

/** Adiciona várias notas à página fixa do aprovador de uma vez. */
export async function adicionarNotasAoLinkLote(
  notaIds: string[],
  gestorId?: string,
): Promise<{ resultados: ResultadoLinkNota[]; total_adicionadas: number }> {
  const dados = await requisitar<{
    ok: true
    resultados: ResultadoLinkNota[]
    total_adicionadas: number
  }>('/api/notas/adicionar-ao-link-lote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nota_ids: notaIds, ...(gestorId ? { gestor_id: gestorId } : {}) }),
  })
  return { resultados: dados.resultados, total_adicionadas: dados.total_adicionadas }
}

/** Descarta o FORNECEDOR desta nota: marca o CNPJ pra descartar as próximas e
 *  arquiva as pendentes do mesmo fornecedor (0037). Devolve quantas arquivou. */
export async function descartarFornecedorNota(id: string): Promise<number> {
  const dados = await requisitar<{ ok: true; arquivadas: number }>(
    `/api/notas/${id}/descartar-fornecedor`,
    { method: 'POST' },
  )
  return dados.arquivadas
}

/** Recupera uma nota descartada (volta pra fila como "recebida"). */
export async function recuperarNota(id: string): Promise<NotaDetalhe> {
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    `/api/notas/${id}/recuperar`,
    { method: 'POST' },
  )
  return dados.nota
}

/** Adiciona uma observação interna (thread do time fiscal, Fase 3B). */
export async function adicionarComentario(id: string, texto: string): Promise<NotaDetalhe> {
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    `/api/notas/${id}/comentarios`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texto }),
    },
  )
  return dados.nota
}

/** Remove uma observação interna. */
export async function removerComentario(id: string, comentarioId: string): Promise<NotaDetalhe> {
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    `/api/notas/${id}/comentarios/${comentarioId}`,
    { method: 'DELETE' },
  )
  return dados.nota
}

/** Substitui as etiquetas (tags) da nota (Fase 3B). */
export async function salvarTagsNota(id: string, tags: string[]): Promise<NotaDetalhe> {
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    `/api/notas/${id}/tags`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tags }),
    },
  )
  return dados.nota
}

/** Item 4: edita o resumo que o gestor vê no topo do card. `null`/vazio limpa. */
export async function editarResumoNota(
  id: string,
  resumo: string | null,
): Promise<NotaDetalhe> {
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    `/api/notas/${id}/resumo`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resumo }),
    },
  )
  return dados.nota
}

// ---------- Guias de pagamento (Etapa 2) ----------

export interface GuiaCriada {
  id: string
  numero: string
  fornecedor_cnpj: string
  fornecedor_nome: string
  vencimento: string
  valor_total: number
  status: 'ativa'
  criado_em: string
  notas: number
  /** Números das guias anteriores que esta substituiu (mesmas notas) */
  substituiu: string[]
}

/** Gera a Guia de Pagamento (PDF Blue) das notas selecionadas — todas do
 *  MESMO fornecedor e já autorizadas. `pagamento` só quando o cadastro do
 *  fornecedor não tem Pix/conta (o erro vem com `precisa_pagamento: true`). */
export async function gerarGuia(entrada: {
  nota_ids: string[]
  vencimento: string
  pagamento?: Partial<PagamentoFornecedor>
  salvar_no_fornecedor?: boolean
}): Promise<GuiaCriada> {
  const dados = await requisitar<{ ok: true; guia: GuiaCriada }>('/api/guias', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entrada),
  })
  return dados.guia
}

/** Caminho protegido do PDF da guia — baixar via baixarArquivoProtegido. */
export function caminhoGuiaPdf(id: string): string {
  return `/api/guias/${id}/pdf`
}

/** Guia AVULSA (sem NF): gerada a partir das opções do fornecedor. Reusa o
 *  mesmo PDF Blue. `anexo` opcional (PDF/JPG/PNG) vira página extra da guia. */
export async function gerarGuiaAvulsa(entrada: {
  fornecedor_cnpj: string
  vencimento: string
  valor_centavos: number
  referencia?: string
  pagamento?: Partial<PagamentoFornecedor>
  salvar_no_fornecedor?: boolean
  anexo?: File | null
}): Promise<GuiaCriada & { avulsa: true }> {
  const form = new FormData()
  form.append('fornecedor_cnpj', entrada.fornecedor_cnpj)
  form.append('vencimento', entrada.vencimento)
  form.append('valor_centavos', String(entrada.valor_centavos))
  if (entrada.referencia) form.append('referencia', entrada.referencia)
  if (entrada.pagamento) form.append('pagamento', JSON.stringify(entrada.pagamento))
  if (entrada.salvar_no_fornecedor) form.append('salvar_no_fornecedor', 'true')
  if (entrada.anexo) form.append('anexo', entrada.anexo)
  const dados = await requisitar<{ ok: true; guia: GuiaCriada & { avulsa: true } }>(
    '/api/guias/avulsa',
    { method: 'POST', body: form },
  )
  return dados.guia
}

export interface GuiaFornecedor {
  id: string
  numero: string
  vencimento: string
  valor_total: number
  status: 'ativa' | 'substituida'
  criado_em: string
  num_notas: number
  avulsa: boolean
}

/** Lista as guias de um fornecedor (avulsas e ligadas a notas). */
export async function listarGuiasFornecedor(cnpj: string): Promise<GuiaFornecedor[]> {
  const dados = await requisitar<{ ok: true; guias: GuiaFornecedor[] }>(
    `/api/guias/fornecedor/${encodeURIComponent(cnpj)}`,
  )
  return dados.guias
}

// ---------- Lotes de envio (Estágio 8) ----------

export type DecisaoLote = 'autorizada' | 'autorizada_com_ressalva' | 'recusada' | 'pendente'

export interface NotaDoLote {
  id: string
  numero: string | null
  emitente_nome: string | null
  valor: number | null
  decisao: DecisaoLote
  motivo_recusa: string | null
  ressalva: string | null
  respondida_em: string | null
}

export interface LoteDetalhe {
  id: string
  gestor_nome: string | null
  total_notas: number
  concluido: boolean
  concluido_em: string | null
  criado_em: string
  notas: NotaDoLote[]
}

/** Detalhamento de um lote conferido pelo gestor (o que autorizou/recusou). */
export async function obterLote(id: string): Promise<LoteDetalhe> {
  const dados = await requisitar<{ ok: true; lote: LoteDetalhe }>(`/api/lotes/${id}`)
  return dados.lote
}

// ---------- Central de Avisos (Etapa 3) ----------

export type TipoAviso =
  | 'duplicata'
  | 'filial'
  | 'nome_parecido'
  | 'divergencia'
  | 'fornecedor_bloqueado'
  | 'sla_parada'
  | 'conta_recorrente'
  | 'lote_concluido'
  | 'estoque_acao'
  | 'troca_precipitada'
  | 'preco_acima_padrao'
  | 'preco_acordado_furado'
  | 'fornecedor_novo'
  | 'robo_mudo'
  | 'ingestao_atrasada'
  | 'resumo_descartes'
  | 'recorrente_sem_nota'
  | 'itens_nao_gravados'
  | 'aplicacao_divergente'
  | 'nota_devolvida'
  | 'envio_agendado'
  | 'boleto_casado'
  | 'boleto_pendente'
export type SeveridadeAviso = 'info' | 'atencao'
export type StatusAviso = 'aberto' | 'resolvido' | 'ignorado'

/** Uma linha da comparação lado a lado (a = novo/tentativa, b = existente) */
export interface ComparacaoCampo {
  campo: string
  a: string | null
  b: string | null
}

export interface AvisoPayload {
  nota_id?: string
  nota_existente_id?: string
  fornecedor_id?: string
  fornecedor_existente_id?: string
  lote_id?: string
  rotulo_a?: string
  rotulo_b?: string
  comparacao?: ComparacaoCampo[]
}

export interface Aviso {
  id: string
  tipo: TipoAviso
  severidade: SeveridadeAviso
  titulo: string
  descricao: string | null
  payload: AvisoPayload | null
  lido: boolean
  status: StatusAviso
  criado_em: string
  atualizado_em: string
  /** Item 6: nível vindo do servidor (crítico primeiro, log fora da caixa) */
  nivel?: 'critico' | 'atencao' | 'log'
}

/** Item 6 (podar o sino): 'caixa' = o que pede ação (crítico + atenção);
 *  'log' = a aba Atividade (só histórico, não é pendência). */
export type NivelAviso = 'caixa' | 'log' | 'todos'

export async function listarAvisos(
  arquivados = false,
  paginacao?: { pagina: number; por_pagina?: number },
  nivel: NivelAviso = 'caixa',
): Promise<{ avisos: Aviso[]; nao_lidos: number; total_log: number; paginacao: Paginacao }> {
  const query = new URLSearchParams()
  if (arquivados) query.set('arquivados', '1')
  if (nivel !== 'caixa') query.set('nivel', nivel)
  if (paginacao) {
    query.set('pagina', String(paginacao.pagina))
    if (paginacao.por_pagina) query.set('por_pagina', String(paginacao.por_pagina))
  }
  const qs = query.toString()
  const dados = await requisitar<{
    ok: true
    avisos: Aviso[]
    nao_lidos: number
    total_log: number
    paginacao: Paginacao
  }>(`/api/avisos${qs ? `?${qs}` : ''}`)
  return {
    avisos: dados.avisos,
    nao_lidos: dados.nao_lidos,
    total_log: dados.total_log ?? 0,
    paginacao: dados.paginacao,
  }
}

/** Só o número do sininho (usado no polling do topo). */
export async function contadorAvisos(): Promise<number> {
  const dados = await requisitar<{ ok: true; nao_lidos: number }>('/api/avisos/contador')
  return dados.nao_lidos
}

// ---- Lixeira da importação (24/07/2026) ----
// Tudo que a porta automática (/api/importar) filtra deixa rastro; as
// categorias revisáveis aparecem na tela Lixeira e podem ser recuperadas.

export type CategoriaDescarte =
  | 'nao_reconhecido'
  | 'evento'
  | 'propria_empresa'
  | 'nota_de_entrada'
  | 'nao_destinatario'
  | 'combustivel_posto'

export interface DescarteImportacao {
  id: string
  categoria: CategoriaDescarte
  motivo: string | null
  revisavel: number
  tipo: string | null
  chave_acesso: string | null
  numero: string | null
  serie: string | null
  emitente_nome: string | null
  emitente_cnpj: string | null
  destinatario_cnpj: string | null
  valor: number | null
  data_emissao: string | null
  empresa_cnpj: string | null
  nome_arquivo: string | null
  status: 'descartado' | 'recuperado'
  nota_id: string | null
  visto_vezes: number
  criado_em: string
  atualizado_em: string
}

export type FiltroDescartes = 'revisaveis' | 'todos' | 'recuperados'

export async function listarDescartes(
  filtro: FiltroDescartes,
  paginacao: { pagina: number; por_pagina?: number },
): Promise<{ descartes: DescarteImportacao[]; revisaveis: number; paginacao: Paginacao }> {
  const query = new URLSearchParams({ filtro, pagina: String(paginacao.pagina) })
  if (paginacao.por_pagina) query.set('por_pagina', String(paginacao.por_pagina))
  const dados = await requisitar<{
    ok: true
    descartes: DescarteImportacao[]
    contadores: { revisaveis: number }
    paginacao: Paginacao
  }>(`/api/descartes?${query.toString()}`)
  return {
    descartes: dados.descartes,
    revisaveis: dados.contadores.revisaveis,
    paginacao: dados.paginacao,
  }
}

/** Recupera um descarte: o XML re-entra ignorando os filtros e vira nota. */
export async function recuperarDescarte(
  id: string,
): Promise<{ nota_id: string; ja_existia: boolean }> {
  return requisitar<{ ok: true; nota_id: string; ja_existia: boolean }>(
    `/api/descartes/${id}/recuperar`,
    { method: 'POST' },
  )
}

/** Caminho do XML original (baixar via fetch autenticado + blob). */
export function caminhoXmlDescarte(id: string): string {
  return `/api/descartes/${id}/xml`
}

export async function marcarAvisosLidos(): Promise<void> {
  await requisitar('/api/avisos/marcar-lidos', { method: 'POST' })
}

export async function resolverAviso(id: string): Promise<void> {
  await requisitar(`/api/avisos/${id}/resolver`, { method: 'POST' })
}

export async function ignorarAviso(id: string): Promise<void> {
  await requisitar(`/api/avisos/${id}/ignorar`, { method: 'POST' })
}

// ---------- Configurações gerais (Etapa 4) ----------

export interface Configuracoes {
  /** Prefixo do número da guia (GP-2026-0001) */
  guia_prefixo: string
  /** Vencimento sugerido no modal da guia = hoje + N dias */
  guia_vencimento_dias: number
  /** KILL SWITCH da auto-aprovação por regra (Fase 4) — default desligado */
  auto_aprovacao_ativa: boolean
  /** Item 1 — janela de arrependimento em MINUTOS (0 = desligada) */
  janela_envio_min: number
  /** Boletos por email: palavras de ASSUNTO que descartam direto */
  boletos_assuntos_descarte: string[]
  /** Liga/desliga cada tipo de aviso do sino */
  avisos_ativos: Record<TipoAviso, boolean>
  /** Entrada de emergência (senha mestre) ligada? (Fase de usuários) */
  login_mestre_ativo: boolean
  /** Fase 2 — auto-descarte de comprovante (descarga/chapa) pela IA. Default ON */
  auto_descarte_comprovante: boolean
  /** Fase 3 — fatura/guia lida pela IA vira nota sozinha. Default ON */
  fatura_automatica: boolean
  /** Freio de custo (10/08) — leitura automática de PDF por IA no email
   *  (só documento nosso, 1 chamada máx). false = só pelo botão "Ler com IA" */
  ia_email_automatica: boolean
  /** Teto DIÁRIO de leituras de documento por IA (chamadas pesadas) */
  ia_teto_diario: number
}

/** Gasto de IA de HOJE (painel de Configurações) */
export interface IaGastoHoje {
  /** Leituras de documento (arquivo em base64) — contam no teto */
  pesadas: number
  /** Chamadas só de texto (resumo, categoria) — não contam no teto */
  texto: number
}

/** Item 13 — LINTER DO ROTEAMENTO: configuração incoerente vira erro visível
 *  (regra apontando pra aprovador inativo, UF órfã, fornecedor com rota E
 *  destinatário, delegação com suplente inativo, nota sem link). Só leitura. */
export interface ProblemaRoteamento {
  tipo: string
  severidade: 'alta' | 'media'
  titulo: string
  detalhe: string
  onde: string
}

export async function linterRoteamento(): Promise<{
  total: number
  altas: number
  problemas: ProblemaRoteamento[]
}> {
  return requisitar<{ ok: true; total: number; altas: number; problemas: ProblemaRoteamento[] }>(
    '/api/configuracoes/linter-roteamento',
  )
}

export async function obterConfiguracoes(): Promise<Configuracoes> {
  const dados = await requisitar<{ ok: true; configuracoes: Configuracoes }>('/api/configuracoes')
  return dados.configuracoes
}

/** Painel "IA hoje" (freio de custo 10/08) — mesmo GET, só o gasto. */
export async function obterGastoIaHoje(): Promise<IaGastoHoje> {
  const dados = await requisitar<{ ok: true; ia_gasto_hoje?: IaGastoHoje }>('/api/configuracoes')
  return dados.ia_gasto_hoje ?? { pesadas: 0, texto: 0 }
}

/** Atualização parcial — só as chaves enviadas mudam. */
export async function salvarConfiguracoes(
  campos: Partial<Configuracoes>,
): Promise<Configuracoes> {
  const dados = await requisitar<{ ok: true; configuracoes: Configuracoes }>('/api/configuracoes', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(campos),
  })
  return dados.configuracoes
}

// ---------- Desempenho dos gestores / SLA (Etapa D1) ----------

export type PeriodoSla = 30 | 90 | 'tudo'

export interface SlaGestor {
  gestor_id: string
  gestor_nome: string | null
  gestor_tipo: string | null
  /** Decisões com tempo medível no período */
  total_decididas: number
  media_horas: number | null
  mediana_horas: number | null
  min_horas: number | null
  max_horas: number | null
  acima_48h: number
  pct_acima_48h: number | null
  /** Notas aguardando resposta agora (independe do período) */
  pendentes: number
  pendentes_atrasadas: number
  espera_max_horas: number | null
}

export interface RelatorioSla {
  dias: PeriodoSla
  gestores: SlaGestor[]
  geral: {
    total_decididas: number
    media_horas: number | null
    mediana_horas: number | null
    pendentes: number
    pendentes_atrasadas: number
  }
}

/** Tempo de resposta dos gestores no período (30/90 dias ou tudo). */
export async function listarSla(dias: PeriodoSla): Promise<RelatorioSla> {
  const dados = await requisitar<{ ok: true } & RelatorioSla>(
    `/api/notas/sla?dias=${dias}`,
  )
  return { dias: dados.dias, gestores: dados.gestores, geral: dados.geral }
}

// ---------- Magic link (Etapa 2) ----------

export interface RespostaEnvioWhatsApp {
  magic_url: string
  wa_url: string
  expira_em: string
  nota: NotaDetalhe
}

/** Gera o magic link (invalida os anteriores) e devolve a URL do wa.me pronta */
export async function enviarWhatsApp(id: string): Promise<RespostaEnvioWhatsApp> {
  return requisitar<{ ok: true } & RespostaEnvioWhatsApp>(
    `/api/notas/${id}/enviar-whatsapp`,
    { method: 'POST' },
  )
}

// ----- Página pública do gestor (fila + PIN) -----

export type SituacaoLink = 'ativa' | 'expirada' | 'invalidada'

export interface StatusLink {
  situacao: SituacaoLink
  gestor_nome: string | null
  precisa_pin: boolean
}

export interface NotaFila {
  nota_id: string
  tipo: TipoNota
  numero: string | null
  serie: string | null
  emitente_nome: string | null
  emitente_cnpj: string | null
  uf_emitente: string | null
  valor: number | null
  natureza_operacao: string | null
  data_emissao: string | null
  tem_pdf: boolean
  /** Placa canônica (ABC1234/ABC1D23) — a PRIMEIRA; null se não identificada */
  placa: string | null
  /** Todas as placas da nota (Fase 3C) — pode cobrir vários veículos */
  placas: string[]
  /** true = nota de gestor de manutenção sem placa (aviso, não bloqueio) */
  placa_ausente: boolean
  /** Itens/serviços da nota, já ordenados do mais caro pro mais barato */
  itens: ItemNota[]
  /** Frase curta da IA pro gestor decidir — null enquanto não gerou/falhou */
  resumo_ia: string | null
  /** true = esta nota pede códigos de estoque (flag da nota OU do fornecedor) */
  pede_estoque: boolean
  /** Recusa anterior parecida do mesmo fornecedor (Etapa C3) — null se não há */
  alerta_recusa: AlertaRecusa | null
  /** Anexos da nota (Fase 3E) — OS aparece com resumo pro gestor conferir */
  anexos: { id: string; tipo: 'os' | 'outro'; nome: string; resumo_ia: string | null }[]
}

export interface ItemNota {
  /** Posição ORIGINAL no documento — é por ela que o código de estoque volta */
  indice: number
  descricao: string
  /** Em centavos; null quando o documento não trouxe o valor do item */
  valor: number | null
}

export interface RespostaFila {
  gestor_nome: string | null
  nota_link_id: string
  /** Passe curto (assinado) pra abrir o documento — emitido só depois do PIN
   *  conferido. Vai na URL do "Ver a nota". Null quando não há gestor. */
  acesso_arquivos: string | null
  pendentes: NotaFila[]
  /** Item 5: aprovadores que ele pode indicar no "não é minha" */
  aprovadores?: { id: string; nome: string }[]
}

/** Passo 1: valida o link e diz se precisa de PIN (sem trazer dados da nota). */
export async function obterStatusLink(token: string): Promise<StatusLink> {
  return requisitar<{ ok: true } & StatusLink>(`/api/publico/${token}`, undefined, 20_000)
}

/** Passo 2: entra na fila (valida o PIN quando houver) e lista as pendentes. */
export async function entrarFila(token: string, pin?: string): Promise<RespostaFila> {
  return requisitar<{ ok: true } & RespostaFila>(
    `/api/publico/${token}/fila`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pin ? { pin } : {}),
    },
    20_000,
  )
}

/** Autoriza/recusa UMA nota da fila (o PIN viaja junto quando houver).
 *  `ressalva` (só na autorização) marca "autorizada com ressalva" (Etapa C1).
 *  `audio_key` referencia a gravação original quando o motivo/observação veio
 *  por voz (Etapa C2) — vira prova na auditoria. */
export async function responderNotaPublica(
  token: string,
  dados: {
    nota_id: string
    decisao: 'autorizar' | 'recusar'
    pin?: string
    motivo?: string
    ressalva?: string
    audio_key?: string
    /** Códigos de estoque por item (Etapa 5) — só na autorização, opcionais */
    codigos?: { indice: number; codigo: string }[]
    /** Código único quando a nota não tem itens */
    codigo_geral?: string
  },
): Promise<{
  resultado: 'autorizada' | 'recusada'
  nota_id: string
  /** D3: passe de arquivos RENOVADO a cada resposta (sessão longa não expira) */
  acesso_arquivos?: string | null
}> {
  return requisitar<{
    ok: true
    resultado: 'autorizada' | 'recusada'
    nota_id: string
    acesso_arquivos?: string | null
  }>(
    `/api/publico/${token}/responder`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(dados),
    },
    30_000,
  )
}

/** C2: sobe a gravação do gestor, guarda o original no R2 e devolve a
 *  transcrição do Whisper pra ele conferir antes de confirmar a decisão. */
export async function transcreverAudioPublico(
  token: string,
  dados: { nota_id: string; audio: Blob; pin?: string },
): Promise<{ transcricao: string; audio_key: string }> {
  const form = new FormData()
  form.append('audio', dados.audio, 'gravacao')
  form.append('nota_id', dados.nota_id)
  if (dados.pin) form.append('pin', dados.pin)
  // Timeout folgado: upload de até 5 MB em rede móvel + transcrição do Whisper
  return requisitar<{ ok: true; transcricao: string; audio_key: string }>(
    `/api/publico/${token}/audio`,
    { method: 'POST', body: form },
    90_000,
  )
}

/** Gestor (magic link) anexa UMA ou VÁRIAS fotos/PDFs à nota da fila dele. */
export async function anexarGestor(
  token: string,
  dados: { nota_id: string; arquivos: File[]; pin?: string },
): Promise<{ id: string; nome: string }[]> {
  const form = new FormData()
  form.append('nota_id', dados.nota_id)
  if (dados.pin) form.append('pin', dados.pin)
  for (const arquivo of dados.arquivos) form.append('arquivos', arquivo)
  const resp = await requisitar<{ ok: true; anexos: { id: string; nome: string }[] }>(
    `/api/publico/${token}/anexo`,
    { method: 'POST', body: form },
    90_000,
  )
  return resp.anexos
}

/** Preenche/corrige a placa de uma nota da fila (Etapa B, gestor sem sessão). */
export async function editarPlacaPublica(
  token: string,
  dados: { nota_id: string; placa: string; pin?: string },
): Promise<{ nota_id: string; placa: string }> {
  return requisitar<{ ok: true; nota_id: string; placa: string }>(
    `/api/publico/${token}/placa`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(dados),
    },
    20_000,
  )
}

// ---------- Motor de regras (Fase 4) ----------

export interface RegraApi {
  id: string
  nome: string
  /** 1 = ativa (avaliada); 0 = desligada */
  ativa: number
  /** Menor roda primeiro (1–999) */
  prioridade: number
  quando_cnpj: string | null
  /** Etapa 6: palavra-chave que precisa aparecer na descrição da nota */
  quando_descricao: string | null
  quando_categoria: string | null
  quando_valor_min: number | null
  quando_valor_max: number | null
  quando_valor_exato: number | null
  entao_gestor_id: string | null
  entao_categoria: string | null
  entao_vencimento_dias: number | null
  entao_estoque: number
  entao_auto_aprovar: number
  entao_auto_teto: number | null
  criado_em: string
  atualizado_em: string
}

/** Corpo de criação/edição — a regra inteira (o form manda tudo). */
export type RegraCorpo = Omit<RegraApi, 'id' | 'criado_em' | 'atualizado_em' | 'ativa'> & {
  ativa?: boolean
}

// F3-14 (29/07): sugestão de regra a partir do histórico real — fornecedor
// com 5+ decididas, 0 recusas/ressalvas e sem regra ativa. Só sugestão: o
// botão pré-preenche o formulário; salvar continua manual.
export interface SugestaoRegra {
  cnpj: string
  nome: string | null
  decididas: number
  valor_max: number
  soma: number
  ultima_em: string | null
  teto_sugerido: number
}

export async function listarSugestoesRegra(): Promise<SugestaoRegra[]> {
  const dados = await requisitar<{ ok: true; sugestoes: SugestaoRegra[] }>('/api/regras/sugestoes')
  return dados.sugestoes
}

export async function listarRegras(): Promise<RegraApi[]> {
  const dados = await requisitar<{ ok: true; regras: RegraApi[] }>('/api/regras')
  return dados.regras
}

/** Item 4 — BACKTEST: roda o rascunho da regra contra o histórico já decidido
 *  (não grava nada). Responde com quantas teria pegado, quanto em R$, quantas
 *  auto-aprovaria e — o freio — quantas dessas você RECUSOU na época. */
export interface ResultadoBacktest {
  dias: number
  analisadas: number
  casadas: number
  soma: number
  auto_aprovaria: number
  soma_auto: number
  recusadas_na_epoca: number
  auto_apesar_de_recusada: number
  exemplos_recusadas: {
    id: string
    numero: string | null
    emitente_nome: string | null
    valor: number | null
    motivo_recusa: string | null
    auto: boolean
  }[]
  exemplos: {
    id: string
    numero: string | null
    emitente_nome: string | null
    valor: number | null
    status: string
    auto: boolean
    auto_barrada: string | null
  }[]
}

export async function backtestRegra(corpo: RegraCorpo): Promise<ResultadoBacktest> {
  return requisitar<{ ok: true } & ResultadoBacktest>('/api/regras/backtest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  })
}

export async function criarRegra(corpo: RegraCorpo): Promise<void> {
  await requisitar('/api/regras', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  })
}

export async function editarRegra(id: string, corpo: RegraCorpo): Promise<void> {
  await requisitar(`/api/regras/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  })
}

export async function alternarAtivaRegra(id: string, ativa: boolean): Promise<void> {
  await requisitar(`/api/regras/${id}/ativa`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ativa }),
  })
}

export async function excluirRegra(id: string): Promise<void> {
  await requisitar(`/api/regras/${id}`, { method: 'DELETE' })
}

export interface AutoAprovadaItem {
  nota_id: string
  emitente_nome: string | null
  valor: number | null
  status: string
  autorizada_em: string
  regra_nome: string | null
}

/** Relatório do que foi AUTO-aprovado no período (freio 5). */
export async function relatorioAutoAprovadas(dias: number): Promise<AutoAprovadaItem[]> {
  const dados = await requisitar<{ ok: true; itens: AutoAprovadaItem[] }>(
    `/api/regras/relatorio?dias=${dias}`,
  )
  return dados.itens
}

export function urlArquivoPublico(
  token: string,
  notaId: string,
  acesso?: string | null,
): string {
  const base = `${API_URL}/api/publico/${token}/arquivo?nota=${encodeURIComponent(notaId)}`
  // O passe (emitido pela /fila após o PIN) é exigido pelo backend quando o
  // gestor tem PIN — sem ele o documento não abre.
  return acesso ? `${base}&acesso=${encodeURIComponent(acesso)}` : base
}

// ---------- Página permanente do aprovador (/p/:token) ----------
// Mesmo espírito do magic link do gestor, mas o link é FIXO por aprovador
// ("a aba dele"): valida o token → PIN (quando houver) → fila de pendentes.

/** Cada nota da fila do aprovador — mesmo shape da fila do estoque. */
export type ItemAprovador = ItemEstoque

export interface StatusAprovador {
  gestor_nome: string | null
  precisa_pin: boolean
}

/** Passo 1: valida o link permanente e diz se precisa de PIN. */
export async function statusAprovador(token: string): Promise<StatusAprovador> {
  return requisitar<{ ok: true } & StatusAprovador>(
    `/api/aprovador/${token}`,
    undefined,
    20_000,
  )
}

/** Item 5 — aprovador que pode ser indicado no "não é minha" (ativos, menos
 *  quem está devolvendo). Só id+nome: a página é pública. */
export interface AprovadorIndicavel {
  id: string
  nome: string
}

export interface RespostaFilaAprovador {
  gestor_nome: string | null
  /** Passe curto (assinado) pra abrir o documento — emitido só depois do PIN
   *  conferido. Vai na URL do "Ver documento". */
  acesso_arquivos: string | null
  pendentes: ItemAprovador[]
  /** Item 5: lista pro seletor do "não é minha" */
  aprovadores?: AprovadorIndicavel[]
}

/** Item 5 — "não é minha": devolve a nota mal roteada. `destino` = id do
 *  aprovador que ELE indicou (a nota vai direto pra fila da pessoa);
 *  sem destino = "sem conhecimento", volta pra triagem do admin.
 *  `superficie` escolhe a rota: página fixa (/p/) ou magic link (/a/). */
export async function naoEMinha(
  superficie: 'aprovador' | 'publico',
  token: string,
  dados: { nota_id: string; destino?: string | null; observacao?: string; pin?: string },
): Promise<{ destino_nome: string | null; sem_conhecimento: boolean }> {
  const r = await requisitar<{
    ok: true
    destino_nome: string | null
    sem_conhecimento: boolean
  }>(
    `/api/${superficie}/${token}/nao-e-minha`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(dados),
    },
    30_000,
  )
  return { destino_nome: r.destino_nome, sem_conhecimento: r.sem_conhecimento }
}

/** Passo 2: entra na fila (valida o PIN quando houver) e lista as pendentes. */
export async function filaAprovador(
  token: string,
  pin?: string,
): Promise<RespostaFilaAprovador> {
  return requisitar<{ ok: true } & RespostaFilaAprovador>(
    `/api/aprovador/${token}/fila`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pin ? { pin } : {}),
    },
    20_000,
  )
}

/** Autoriza/recusa UMA nota da fila do aprovador (o PIN viaja em cada ação).
 *  `ressalva` (só na autorização) = observação opcional; `codigos_lista` =
 *  lista livre de códigos de estoque (só na autorização, opcional). */
export async function responderAprovador(
  token: string,
  dados: {
    nota_id: string
    decisao: 'autorizar' | 'recusar'
    pin?: string
    motivo?: string
    ressalva?: string
    codigos_lista?: string[]
  },
): Promise<{
  resultado: 'autorizada' | 'recusada'
  nota_id: string
  /** D3: passe de arquivos RENOVADO a cada resposta */
  acesso_arquivos?: string | null
}> {
  return requisitar<{
    ok: true
    resultado: 'autorizada' | 'recusada'
    nota_id: string
    acesso_arquivos?: string | null
  }>(
    `/api/aprovador/${token}/responder`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(dados),
    },
    30_000,
  )
}

/** Aprovador (página /p/) anexa UMA ou VÁRIAS fotos/PDFs à nota da fila dele. */
export async function anexarAprovador(
  token: string,
  dados: { nota_id: string; arquivos: File[]; pin?: string },
): Promise<{ id: string; nome: string }[]> {
  const form = new FormData()
  form.append('nota_id', dados.nota_id)
  if (dados.pin) form.append('pin', dados.pin)
  for (const arquivo of dados.arquivos) form.append('arquivos', arquivo)
  const resp = await requisitar<{ ok: true; anexos: { id: string; nome: string }[] }>(
    `/api/aprovador/${token}/anexo`,
    { method: 'POST', body: form },
    90_000,
  )
  return resp.anexos
}

/** URL do documento (PDF/DANFE) de uma nota da fila do aprovador. */
export function urlArquivoAprovador(
  token: string,
  notaId: string,
  acesso?: string | null,
): string {
  const base = `${API_URL}/api/aprovador/${token}/arquivo?nota=${encodeURIComponent(notaId)}`
  return acesso ? `${base}&acesso=${encodeURIComponent(acesso)}` : base
}

// ---------- Login admin (Etapa 4) ----------

// ---------- Usuários e papéis (RBAC, migration 0026) ----------

export type Papel = 'visualizador' | 'operador' | 'administrador' | 'admin_principal' | 'estoque'

/** Usuário logado (o que o /sessao e o /login devolvem) */
export interface UsuarioSessao {
  id: string
  nome: string
  login: string
  papel: Papel
}

/** Usuário na tela de gestão (sem nada de senha) */
export interface Usuario {
  id: string
  nome: string
  login: string
  papel: Papel
  status: 'ativo' | 'inativo'
  ultimo_acesso_em: string | null
  criado_em: string
  /** true se já tem senha definida (false = só entra pela senha mestre, no caso do principal) */
  tem_senha: boolean
}

/** Entra com login + senha; guarda a sessão e devolve o usuário. */
export async function login(loginNome: string, senha: string): Promise<UsuarioSessao> {
  const dados = await requisitar<{ ok: true; sessao: string; usuario: UsuarioSessao }>(
    '/api/admin/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ login: loginNome, senha }),
    },
  )
  salvarChaveSessao(dados.sessao)
  return dados.usuario
}

export async function logout(): Promise<void> {
  try {
    await requisitar('/api/admin/logout', { method: 'POST' })
  } finally {
    limparChaveSessao()
  }
}

/** Devolve o usuário logado (com o papel) ou null. */
export async function verificarSessao(): Promise<UsuarioSessao | null> {
  if (!obterChaveSessao()) return null
  try {
    const dados = await requisitar<{ ok: true; autenticado: boolean; usuario: UsuarioSessao | null }>(
      '/api/admin/sessao',
    )
    return dados.autenticado ? dados.usuario : null
  } catch {
    return null
  }
}

/** Troca a PRÓPRIA senha. */
export async function trocarMinhaSenha(senhaAtual: string, senhaNova: string): Promise<void> {
  await requisitar('/api/admin/senha', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ senha_atual: senhaAtual, senha_nova: senhaNova }),
  })
}

// ---- Gestão de usuários (só admin principal) ----

export async function listarUsuarios(): Promise<Usuario[]> {
  const dados = await requisitar<{ ok: true; usuarios: Usuario[] }>('/api/usuarios')
  return dados.usuarios
}

export async function criarUsuario(dados: {
  nome: string
  login: string
  senha: string
  papel: Papel
}): Promise<Usuario> {
  const resp = await requisitar<{ ok: true; usuario: Usuario }>('/api/usuarios', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dados),
  })
  return resp.usuario
}

export async function editarUsuario(
  id: string,
  campos: { nome?: string; login?: string; papel?: Papel; status?: 'ativo' | 'inativo' },
): Promise<Usuario> {
  const resp = await requisitar<{ ok: true; usuario: Usuario }>(`/api/usuarios/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(campos),
  })
  return resp.usuario
}

export async function resetarSenhaUsuario(id: string, senhaNova: string): Promise<void> {
  await requisitar(`/api/usuarios/${id}/senha`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ senha_nova: senhaNova }),
  })
}

export async function excluirUsuario(id: string): Promise<void> {
  await requisitar(`/api/usuarios/${id}`, { method: 'DELETE' })
}

/** Liga/desliga a entrada de emergência (senha mestre). Só admin principal. */
export async function alternarLoginMestre(ativo: boolean): Promise<void> {
  await requisitar('/api/usuarios/login-mestre', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ativo }),
  })
}

// ---------- Lembretes (agenda pessoal, privada por usuário) ----------

export interface Lembrete {
  id: string
  texto: string
  /** false = data única | true = repete todo mês */
  repete_mensal: boolean
  /** AAAA-MM-DD (data única) — null quando é mensal ou sem prazo */
  data: string | null
  /** 1..31, dia do vencimento (quando é mensal) */
  dia_mes: number | null
  /** avisar N dias antes (0 = no dia). Usado a partir da Fatia 2. */
  dias_antes: number
  /** Etapa 4: repetir o aviso a cada N dias após a data, até o OK. null = não repete. */
  repetir_cada_dias: number | null
  /** derivado (Etapa 4): quando será o próximo aviso do recorrente. */
  proximo_aviso: string | null
  concluido: boolean
  concluido_em: string | null
  /** mensal: 'AAAA-MM' do último mês marcado como pago */
  pago_referencia: string | null
  /** só dígitos — fornecedor vinculado (Fatia 3). null = lembrete solto. */
  fornecedor_cnpj: string | null
  /** derivado (Fatia 3): a nota desse fornecedor que já chegou neste mês. */
  nota_do_mes: LembreteNotaDoMes | null
  /** derivado: já resolvido (feito, ou pago no mês corrente) */
  resolvido: boolean
  /** derivado: já entrou na janela de aviso (chegando ou vencido) */
  chegando: boolean
  criado_em: string
  atualizado_em: string
}

/** A nota do fornecedor vinculado que entrou no sistema neste mês — só aviso:
 *  nota chegou NÃO quer dizer que foi paga, então nada se resolve sozinho. */
export interface LembreteNotaDoMes {
  id: string
  numero: string | null
  emitente_nome: string | null
  /** centavos */
  valor: number | null
  criada_em: string
}

/** Campos que a tela envia pra criar/editar um lembrete. */
export interface DadosLembrete {
  texto: string
  repete_mensal: boolean
  data?: string | null
  dia_mes?: number | null
  dias_antes?: number
  /** Etapa 4: repetir o aviso a cada N dias após a data (1–365); null desliga. */
  repetir_cada_dias?: number | null
  /** CNPJ do fornecedor a vincular; null/'' desvincula. */
  fornecedor_cnpj?: string | null
}

// ---- Post-its fixáveis (Etapa 5 do batch) — privados por usuário ----

export interface Postit {
  id: string
  texto: string
  cor: 'amarelo' | 'verde' | 'azul' | 'rosa'
  /** posição em % da janela (0–100) */
  x: number
  y: number
  criado_em: string
  atualizado_em: string
}

export async function listarPostits(): Promise<Postit[]> {
  const d = await requisitar<{ ok: true; postits: Postit[] }>('/api/postits')
  return d.postits
}

export async function criarPostit(dados?: Partial<Pick<Postit, 'texto' | 'cor' | 'x' | 'y'>>): Promise<{ id: string }> {
  return requisitar('/api/postits', { method: 'POST', body: JSON.stringify(dados ?? {}) })
}

export async function editarPostit(
  id: string,
  dados: Partial<Pick<Postit, 'texto' | 'cor' | 'x' | 'y'>>,
): Promise<{ ok: true }> {
  return requisitar(`/api/postits/${id}`, { method: 'PUT', body: JSON.stringify(dados) })
}

export async function arquivarPostit(id: string): Promise<{ ok: true }> {
  return requisitar(`/api/postits/${id}/arquivar`, { method: 'POST' })
}

export async function listarLembretes(): Promise<Lembrete[]> {
  const dados = await requisitar<{ ok: true; lembretes: Lembrete[] }>('/api/lembretes')
  return dados.lembretes
}

/** Quantos lembretes meus estão chegando/vencidos (badge no menu). */
export async function contadorLembretes(): Promise<number> {
  const dados = await requisitar<{ ok: true; chegando: number }>('/api/lembretes/contador')
  return dados.chegando
}

export async function criarLembrete(dados: DadosLembrete): Promise<string> {
  const resposta = await requisitar<{ ok: true; id: string }>('/api/lembretes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dados),
  })
  return resposta.id
}

export async function editarLembrete(id: string, dados: DadosLembrete): Promise<void> {
  await requisitar(`/api/lembretes/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dados),
  })
}

export async function concluirLembrete(id: string): Promise<void> {
  await requisitar(`/api/lembretes/${id}/concluir`, { method: 'POST' })
}

export async function reabrirLembrete(id: string): Promise<void> {
  await requisitar(`/api/lembretes/${id}/reabrir`, { method: 'POST' })
}

export async function excluirLembrete(id: string): Promise<void> {
  await requisitar(`/api/lembretes/${id}`, { method: 'DELETE' })
}
