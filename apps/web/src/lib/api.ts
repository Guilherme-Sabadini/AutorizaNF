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

export interface Fornecedor {
  id: string
  cnpj: string
  nome: string | null
  destinatario_id: string | null
  destinatario_nome: string | null
  destinatario_tipo: string | null
  atualizado_em: string
}

export type Recorrencia = 'mensal' | 'bimestral' | 'trimestral' | 'semestral' | 'anual'
export type CategoriaConta = 'energia' | 'aluguel' | 'seguro' | 'gnre' | 'outros'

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
  valor: number | null
  natureza_operacao: string | null
  data_emissao: string | null
}

/** Alerta de recusa anterior parecida (Etapa C3) */
export interface AlertaRecusa {
  data: string | null
  motivo: string | null
}

export interface ResultadoAnalise {
  dados: DadosAnalise
  avisos: string[]
  duplicada: boolean
  gestor_sugerido_id: string | null
  /** De onde veio a sugestão: 'fornecedor' (histórico por CNPJ) ou 'uf' */
  origem_sugestao: 'fornecedor' | 'uf' | null
  /** Placa achada por regex no documento (Etapa A) — só preview; quem manda é o cadastro */
  placa: string | null
  /** Recusa anterior parecida do mesmo fornecedor (Etapa C3) — null se não há */
  alerta_recusa: AlertaRecusa | null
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
  /** true = nota de gestor de manutenção sem placa (aviso, não bloqueio) */
  placa_ausente: boolean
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

export interface NotaDetalhe extends NotaResumo {
  chave_acesso: string | null
  natureza_operacao: string | null
  arquivo_r2_key: string | null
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
}

export interface Contadores {
  aguardando_gestor: number
  autorizadas: number
  a_pagar: number
}

export interface FiltrosNotas {
  status?: string
  tipo?: string
  gestor_id?: string
  busca?: string
}

export interface DadosNovaNota {
  tipo: TipoNota
  gestor_id: string
  boleto_vencimento?: string
  boleto_valor?: number
  emitente_nome?: string
  emitente_cnpj?: string
  numero?: string
  serie?: string
  valor?: number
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
    throw new ApiError(mensagem, res.status)
  }

  return corpo as T
}

async function requisitar<T>(caminho: string, init?: RequestInit): Promise<T> {
  const chaveSessao = obterChaveSessao()
  const cabecalhos = new Headers(init?.headers)
  if (chaveSessao) cabecalhos.set('Authorization', `Bearer ${chaveSessao}`)

  let res: Response
  try {
    res = await fetch(`${API_URL}${caminho}`, { ...init, headers: cabecalhos })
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

// ---------- Fornecedores (Etapa 5) ----------

export async function listarFornecedores(): Promise<Fornecedor[]> {
  const dados = await requisitar<{ ok: true; fornecedores: Fornecedor[] }>('/api/fornecedores')
  return dados.fornecedores
}

/** Cria/atualiza (upsert por CNPJ) o vínculo fornecedor -> destinatário. */
export async function salvarFornecedor(dados: {
  cnpj: string
  nome?: string | null
  destinatario_id?: string | null
}): Promise<Fornecedor> {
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
    gestor_sugerido_id: dados.gestor_sugerido_id,
    origem_sugestao: dados.origem_sugestao,
    placa: dados.placa,
    alerta_recusa: dados.alerta_recusa,
  }
}

export async function criarNota(entrada: {
  arquivo: File
  boleto?: File | null
  dados: DadosNovaNota
}): Promise<NotaDetalhe> {
  const form = new FormData()
  form.append('arquivo', entrada.arquivo)
  if (entrada.boleto) form.append('boleto', entrada.boleto)
  form.append('dados', JSON.stringify(entrada.dados))
  const resposta = await requisitar<{ ok: true; nota: NotaDetalhe }>(
    '/api/notas',
    { method: 'POST', body: form },
  )
  return resposta.nota
}

export async function listarNotas(
  filtros: FiltrosNotas = {},
): Promise<{ notas: NotaResumo[]; contadores: Contadores }> {
  const params = new URLSearchParams()
  if (filtros.status) params.set('status', filtros.status)
  if (filtros.tipo) params.set('tipo', filtros.tipo)
  if (filtros.gestor_id) params.set('gestor_id', filtros.gestor_id)
  if (filtros.busca) params.set('busca', filtros.busca)
  const query = params.toString()
  const dados = await requisitar<{
    ok: true
    notas: NotaResumo[]
    contadores: Contadores
  }>(`/api/notas${query ? `?${query}` : ''}`)
  return { notas: dados.notas, contadores: dados.contadores }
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

/** Campos que o admin pode corrigir na nota (todos opcionais — só os enviados
 *  mudam). `valor` em centavos. Só antes de a nota ser autorizada. */
export interface CamposEditaveisNota {
  emitente_nome?: string
  emitente_cnpj?: string | null
  valor?: number
  numero?: string | null
  serie?: string | null
  data_emissao?: string | null
  natureza_operacao?: string | null
  uf_emitente?: string | null
  gestor_id?: string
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
}

export interface ResultadoEnvioLote {
  enviados: EnvioLoteGestor[]
  ignorados: { nota_id: string; motivo: string }[]
}

/** Envia várias notas ao gestor de uma vez; devolve um link de WhatsApp por gestor. */
export async function enviarLote(notaIds: string[]): Promise<ResultadoEnvioLote> {
  const dados = await requisitar<{ ok: true } & ResultadoEnvioLote>('/api/notas/enviar-lote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nota_ids: notaIds }),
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
  /** Placa canônica (ABC1234/ABC1D23) — null se ainda não identificada */
  placa: string | null
  /** true = nota de gestor de manutenção sem placa (aviso, não bloqueio) */
  placa_ausente: boolean
  /** Itens/serviços da nota, já ordenados do mais caro pro mais barato */
  itens: ItemNota[]
  /** Frase curta da IA pro gestor decidir — null enquanto não gerou/falhou */
  resumo_ia: string | null
  /** Recusa anterior parecida do mesmo fornecedor (Etapa C3) — null se não há */
  alerta_recusa: AlertaRecusa | null
}

export interface ItemNota {
  descricao: string
  /** Em centavos; null quando o documento não trouxe o valor do item */
  valor: number | null
}

export interface RespostaFila {
  gestor_nome: string | null
  nota_link_id: string
  pendentes: NotaFila[]
}

/** Passo 1: valida o link e diz se precisa de PIN (sem trazer dados da nota). */
export async function obterStatusLink(token: string): Promise<StatusLink> {
  return requisitar<{ ok: true } & StatusLink>(`/api/publico/${token}`)
}

/** Passo 2: entra na fila (valida o PIN quando houver) e lista as pendentes. */
export async function entrarFila(token: string, pin?: string): Promise<RespostaFila> {
  return requisitar<{ ok: true } & RespostaFila>(`/api/publico/${token}/fila`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(pin ? { pin } : {}),
  })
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
  },
): Promise<{ resultado: 'autorizada' | 'recusada'; nota_id: string }> {
  return requisitar<{ ok: true; resultado: 'autorizada' | 'recusada'; nota_id: string }>(
    `/api/publico/${token}/responder`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(dados),
    },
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
  return requisitar<{ ok: true; transcricao: string; audio_key: string }>(
    `/api/publico/${token}/audio`,
    { method: 'POST', body: form },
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
  )
}

export function urlArquivoPublico(token: string, notaId: string): string {
  return `${API_URL}/api/publico/${token}/arquivo?nota=${encodeURIComponent(notaId)}`
}

// ---------- Login admin (Etapa 4) ----------

export async function login(senha: string): Promise<void> {
  const dados = await requisitar<{ ok: true; sessao: string }>('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ senha }),
  })
  salvarChaveSessao(dados.sessao)
}

export async function logout(): Promise<void> {
  try {
    await requisitar('/api/admin/logout', { method: 'POST' })
  } finally {
    limparChaveSessao()
  }
}

export async function verificarSessao(): Promise<boolean> {
  if (!obterChaveSessao()) return false
  try {
    const dados = await requisitar<{ ok: true; autenticado: boolean }>('/api/admin/sessao')
    return dados.autenticado
  } catch {
    return false
  }
}
