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
  /** Placa canônica (ABC1234/ABC1D23) — extraída, sugerida por IA ou manual */
  placa: string | null
  /** true = nota de gestor de manutenção sem placa (aviso, nunca bloqueia) */
  placa_ausente: boolean
  /** true = fornecedor marcado "placa não obrigatória" (item 3) — mostra selo
   *  neutro pro admin no lugar do "⚠ sem placa" */
  fornecedor_placa_dispensada: boolean
  /** true = esta nota pede códigos de estoque na aprovação (Etapa 5) */
  estoque: boolean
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
  /** Paginação (Fase 1) — ausente = traz tudo (compat) */
  pagina?: number
  por_pagina?: number
  /** true = mostra SÓ as notas descartadas (área "Descartadas", 0037) */
  descartada?: boolean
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
): Promise<Fornecedor> {
  const dados = await requisitar<{ ok: true; fornecedor: Fornecedor }>(
    `/api/fornecedores/${id}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(campos),
    },
  )
  return dados.fornecedor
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
  if (filtros.descartada) params.set('descartada', '1')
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

/** Envia um anexo (OS/comprovante/foto) pra nota (Fase 3E). */
export async function enviarAnexoNota(
  id: string,
  arquivo: File,
  tipo: 'os' | 'outro',
  lerIa = false,
): Promise<NotaDetalhe> {
  const form = new FormData()
  form.append('arquivo', arquivo)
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
  /** Flag "pedir códigos de estoque" desta nota (Etapa 5) */
  estoque?: boolean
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
 * DANFE/DANFSe numa ordem só. Em erro (nenhuma nota, ou lote grande demais),
 * lê a mensagem do servidor pra explicar pro usuário.
 */
export async function baixarLotePdf(filtros: FiltrosNotas = {}): Promise<void> {
  const query = queryFiltrosNotas(filtros).toString()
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
  ancora.download = `notas-lote-${new Date().toISOString().slice(0, 10)}.pdf`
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

export async function buscarFilaEstoque(): Promise<ItemEstoque[]> {
  const dados = await requisitar<{ ok: true; fila: ItemEstoque[]; total: number }>(
    '/api/estoque/fila',
  )
  return dados.fila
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

/** Documento da nota de estoque (PDF/XML) — abrir via blob protegido. */
export function caminhoArquivoEstoque(notaId: string): string {
  return `/api/estoque/${notaId}/arquivo`
}

/** DANFE (gerado do XML) da nota de estoque — abrir via blob protegido. */
export function caminhoDanfeEstoque(notaId: string): string {
  return `/api/estoque/${notaId}/danfe`
}

// ---------- Fila "A pagar" (Etapa 3) ----------

export interface ItemFilaPagar {
  id: string
  tipo: TipoNota
  numero: string | null
  serie: string | null
  emitente_nome: string | null
  uf_emitente: string | null
  valor: number | null
  boleto_valor: number | null
  boleto_vencimento: string | null
  boleto_r2_key: string | null
  respondida_em: string | null
  gestor_nome: string | null
}

export async function listarFilaPagar(): Promise<{
  notas: ItemFilaPagar[]
  total_centavos: number
}> {
  const dados = await requisitar<{
    ok: true
    notas: ItemFilaPagar[]
    total_centavos: number
  }>('/api/notas/a-pagar')
  return { notas: dados.notas, total_centavos: dados.total_centavos }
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

/** Reabre (estorna) uma nota autorizada/recusada, voltando pra "recebida". */
export async function reabrirNota(id: string): Promise<NotaDetalhe> {
  const dados = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    `/api/notas/${id}/reabrir`,
    { method: 'POST' },
  )
  return dados.nota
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
}

export async function listarAvisos(
  arquivados = false,
  paginacao?: { pagina: number; por_pagina?: number },
): Promise<{ avisos: Aviso[]; nao_lidos: number; paginacao: Paginacao }> {
  const query = new URLSearchParams()
  if (arquivados) query.set('arquivados', '1')
  if (paginacao) {
    query.set('pagina', String(paginacao.pagina))
    if (paginacao.por_pagina) query.set('por_pagina', String(paginacao.por_pagina))
  }
  const qs = query.toString()
  const dados = await requisitar<{
    ok: true
    avisos: Aviso[]
    nao_lidos: number
    paginacao: Paginacao
  }>(`/api/avisos${qs ? `?${qs}` : ''}`)
  return { avisos: dados.avisos, nao_lidos: dados.nao_lidos, paginacao: dados.paginacao }
}

/** Só o número do sininho (usado no polling do topo). */
export async function contadorAvisos(): Promise<number> {
  const dados = await requisitar<{ ok: true; nao_lidos: number }>('/api/avisos/contador')
  return dados.nao_lidos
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
  /** Liga/desliga cada tipo de aviso do sino */
  avisos_ativos: Record<TipoAviso, boolean>
  /** Entrada de emergência (senha mestre) ligada? (Fase de usuários) */
  login_mestre_ativo: boolean
}

export async function obterConfiguracoes(): Promise<Configuracoes> {
  const dados = await requisitar<{ ok: true; configuracoes: Configuracoes }>('/api/configuracoes')
  return dados.configuracoes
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
): Promise<{ resultado: 'autorizada' | 'recusada'; nota_id: string }> {
  return requisitar<{ ok: true; resultado: 'autorizada' | 'recusada'; nota_id: string }>(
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

export async function listarRegras(): Promise<RegraApi[]> {
  const dados = await requisitar<{ ok: true; regras: RegraApi[] }>('/api/regras')
  return dados.regras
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

export interface RespostaFilaAprovador {
  gestor_nome: string | null
  /** Passe curto (assinado) pra abrir o documento — emitido só depois do PIN
   *  conferido. Vai na URL do "Ver documento". */
  acesso_arquivos: string | null
  pendentes: ItemAprovador[]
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
): Promise<{ resultado: 'autorizada' | 'recusada'; nota_id: string }> {
  return requisitar<{ ok: true; resultado: 'autorizada' | 'recusada'; nota_id: string }>(
    `/api/aprovador/${token}/responder`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(dados),
    },
    30_000,
  )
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
  /** CNPJ do fornecedor a vincular; null/'' desvincula. */
  fornecedor_cnpj?: string | null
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
