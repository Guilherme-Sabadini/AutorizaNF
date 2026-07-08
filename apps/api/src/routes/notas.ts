// Rotas de notas — análise (parse do XML), cadastro com upload pro R2,
// listagem com filtros/contadores, detalhe com eventos e download dos arquivos.
// Sempre com parâmetros vinculados (bind) — nunca interpolar valores em SQL.
import { Hono } from 'hono';
import { parseDocumentoFiscal, UFS_VALIDAS, type DadosDocumentoFiscal, type ItemNota } from '../lib/parser-fiscal';
import { analisarPdfFiscal, extrairTextoPdf, type DadosDocumentoAmplo } from '../lib/parser-pdf';
import { normalizarCnpj, normalizarCnpjValido } from '../lib/cnpj';
import { acharNomeParecido, criarAviso, type ComparacaoCampo } from '../lib/avisos';
import { anexarPaginaCodigos } from '../lib/estoque-pdf';
import { extrairPlacaDeTextos, normalizarPlaca } from '../lib/placa';
import { gerarResumoNota } from '../lib/ia-resumo';
import { extrairNfseTextoComIa } from '../lib/ia-extracao';
import { buscarRecusaSemelhante } from '../lib/alertas';
import { calcularSla, type EntradaDecidida, type EntradaPendente } from '../lib/sla';
import { gerarToken, hashToken, VALIDADE_TOKEN_MS } from '../lib/tokens';
import { montarLinkWhatsApp, montarLinkWhatsAppLote } from '../lib/notificacao';

type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
  TOKEN_SECRET: string;
  PUBLIC_BASE_URL: string;
  /** Chave da API da Anthropic p/ leitura de NFS-e por IA — opcional, ver lib/ia-extracao.ts */
  ANTHROPIC_API_KEY?: string;
};

const notasRouter = new Hono<{ Bindings: Bindings }>();

const TAMANHO_MAXIMO = 10 * 1024 * 1024; // 10 MB

// ---- Helpers de arquivo ----

function temExtensao(nome: string, extensao: string): boolean {
  return nome.toLowerCase().endsWith(`.${extensao}`);
}

// Aceita por content-type OU pela extensão do nome do arquivo
function ehXml(arquivo: File): boolean {
  const tipo = (arquivo.type || '').toLowerCase();
  return tipo.includes('xml') || temExtensao(arquivo.name, 'xml');
}

function ehPdf(arquivo: File): boolean {
  const tipo = (arquivo.type || '').toLowerCase();
  return tipo.includes('pdf') || temExtensao(arquivo.name, 'pdf');
}

function textoOuNull(valor: unknown): string | null {
  return typeof valor === 'string' && valor.trim() !== '' ? valor.trim() : null;
}

// ---- Helpers de banco ----

// Linha de nota como vem do D1 (snake_case, já no formato do contrato)
type LinhaNota = {
  id: string;
  tipo: string;
  chave_acesso: string | null;
  numero: string | null;
  serie: string | null;
  emitente_nome: string | null;
  emitente_cnpj: string | null;
  uf_emitente: string | null;
  valor: number | null;
  natureza_operacao: string | null;
  data_emissao: string | null;
  arquivo_r2_key: string | null;
  boleto_r2_key: string | null;
  boleto_vencimento: string | null;
  boleto_valor: number | null;
  gestor_id: string | null;
  gestor_nome: string | null;
  status: string;
  motivo_recusa: string | null;
  ressalva: string | null;
  respondida_em: string | null;
  recorrente: number;
  recorrencia: string | null;
  categoria: string | null;
  // Etapa A: snapshot imutável + resumo de IA + placa
  snapshot_hash: string | null;
  snapshot_r2_key: string | null;
  snapshot_criado_em: string | null;
  resumo_ia: string | null;
  placa: string | null;
  placa_origem: string | null;
  placa_ausente: number;
  // Etapa 5: flag "pede código de estoque" + códigos digitados na aprovação
  estoque: number;
  codigos_itens: string | null;
  /** JSON [{descricao, valor}] dos itens (XML) — Etapa B/migration 0006 */
  itens_json: string | null;
  criada_em: string;
  atualizada_em: string;
};

// NotaResumo do contrato — campos na ordem e com os nomes combinados
function paraResumo(nota: LinhaNota) {
  return {
    id: nota.id,
    tipo: nota.tipo,
    numero: nota.numero,
    serie: nota.serie,
    emitente_nome: nota.emitente_nome,
    emitente_cnpj: nota.emitente_cnpj,
    uf_emitente: nota.uf_emitente,
    valor: nota.valor,
    status: nota.status,
    data_emissao: nota.data_emissao,
    criada_em: nota.criada_em,
    gestor_id: nota.gestor_id,
    gestor_nome: nota.gestor_nome,
    boleto_vencimento: nota.boleto_vencimento,
    placa: nota.placa,
    placa_ausente: nota.placa_ausente === 1,
    estoque: nota.estoque === 1,
  };
}

// detalhes é gravado como JSON string; devolve o objeto (ou o texto cru se não for JSON)
function parseDetalhes(detalhes: string | null): unknown {
  if (detalhes === null) return null;
  try {
    return JSON.parse(detalhes);
  } catch {
    return detalhes;
  }
}

// NotaDetalhe do contrato = NotaResumo + campos extras + eventos (mais recente primeiro)
async function montarNotaDetalhe(db: D1Database, id: string) {
  const nota = await db
    .prepare(
      `SELECT n.*, g.nome AS gestor_nome
       FROM notas n
       LEFT JOIN gestores g ON g.id = n.gestor_id
       WHERE n.id = ?`
    )
    .bind(id)
    .first<LinhaNota>();
  if (!nota) return null;

  const { results: eventos } = await db
    .prepare(
      `SELECT id, tipo_evento, detalhes, criado_em
       FROM eventos_auditoria
       WHERE nota_id = ?
       ORDER BY criado_em DESC, rowid DESC`
    )
    .bind(id)
    .all<{ id: string; tipo_evento: string; detalhes: string | null; criado_em: string }>();

  // Último token da nota — pro painel mostrar se o link está ativo/expirado.
  // Expiração preguiçosa: se o prazo passou e ainda consta 'ativo', corrige aqui.
  const ultimoToken = await db
    .prepare(
      `SELECT id, status, expira_em, criado_em
       FROM tokens WHERE nota_id = ?
       ORDER BY criado_em DESC, rowid DESC LIMIT 1`
    )
    .bind(id)
    .first<{ id: string; status: string; expira_em: string; criado_em: string }>();

  let link: { status: string; expira_em: string; criado_em: string } | null = null;
  if (ultimoToken) {
    let statusLink = ultimoToken.status;
    if (statusLink === 'ativo' && ultimoToken.expira_em < new Date().toISOString()) {
      await db
        .prepare(`UPDATE tokens SET status = 'expirado' WHERE id = ? AND status = 'ativo'`)
        .bind(ultimoToken.id)
        .run();
      statusLink = 'expirado';
    }
    link = {
      status: statusLink,
      expira_em: ultimoToken.expira_em,
      criado_em: ultimoToken.criado_em,
    };
  }

  // Guias de pagamento que incluem esta nota (Etapa 2) — mais recente primeiro
  const { results: guias } = await db
    .prepare(
      `SELECT g.id, g.numero, g.status, g.vencimento, g.valor_total, g.criado_em
       FROM guia_notas gn
       JOIN guias_pagamento g ON g.id = gn.guia_id
       WHERE gn.nota_id = ?
       ORDER BY g.criado_em DESC`
    )
    .bind(id)
    .all<{
      id: string;
      numero: string;
      status: string;
      vencimento: string;
      valor_total: number;
      criado_em: string;
    }>();

  return {
    link,
    guias,
    ...paraResumo(nota),
    chave_acesso: nota.chave_acesso,
    natureza_operacao: nota.natureza_operacao,
    arquivo_r2_key: nota.arquivo_r2_key,
    boleto_r2_key: nota.boleto_r2_key,
    boleto_valor: nota.boleto_valor,
    motivo_recusa: nota.motivo_recusa,
    ressalva: nota.ressalva,
    respondida_em: nota.respondida_em,
    recorrente: nota.recorrente === 1,
    recorrencia: nota.recorrencia,
    categoria: nota.categoria,
    snapshot_hash: nota.snapshot_hash,
    snapshot_r2_key: nota.snapshot_r2_key,
    snapshot_criado_em: nota.snapshot_criado_em,
    resumo_ia: nota.resumo_ia,
    placa_origem: nota.placa_origem,
    // Etapa 5: flag de estoque + códigos preenchidos pelo gestor (JSON parseado)
    estoque: nota.estoque === 1,
    codigos_itens: parseDetalhes(nota.codigos_itens),
    // Itens da nota (pro admin ver os códigos lado a lado com as descrições)
    itens: parseDetalhes(nota.itens_json) ?? [],
    atualizada_em: nota.atualizada_em,
    eventos: eventos.map((evento) => ({
      id: evento.id,
      tipo_evento: evento.tipo_evento,
      detalhes: parseDetalhes(evento.detalhes),
      criado_em: evento.criado_em,
    })),
  };
}

// Sugere o gestor ativo cujo array de UFs contém a UF do emitente
async function sugerirGestor(db: D1Database, uf: string | null): Promise<string | null> {
  if (!uf) return null;
  const { results } = await db
    .prepare('SELECT id, ufs FROM gestores WHERE ativo = 1')
    .all<{ id: string; ufs: string }>();
  for (const gestor of results) {
    try {
      const ufs = JSON.parse(gestor.ufs);
      if (Array.isArray(ufs) && ufs.includes(uf)) return gestor.id;
    } catch {
      // ufs mal formatado: ignora este gestor
    }
  }
  return null;
}

// Sugere o destinatário aprendido no histórico de fornecedores (por CNPJ).
// Tem prioridade sobre a regra de UF. Só devolve se o destinatário está ativo.
async function sugerirPorFornecedor(db: D1Database, cnpj: string | null): Promise<string | null> {
  const limpo = normalizarCnpj(cnpj);
  if (!limpo) return null;
  const linha = await db
    .prepare(
      `SELECT f.destinatario_id
       FROM fornecedores f
       JOIN gestores g ON g.id = f.destinatario_id AND g.ativo = 1
       WHERE f.cnpj = ?`
    )
    .bind(limpo)
    .first<{ destinatario_id: string | null }>();
  return linha?.destinatario_id ?? null;
}

// "Aprende": memoriza (upsert por CNPJ) qual destinatário foi escolhido pra
// aquele fornecedor, pra sugerir sozinho nas próximas notas dele.
async function memorizarFornecedor(
  db: D1Database,
  cnpj: string | null,
  nome: string | null,
  destinatarioId: string
): Promise<void> {
  const limpo = normalizarCnpj(cnpj);
  if (!limpo) return;
  const agora = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO fornecedores (id, cnpj, nome, destinatario_id, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(cnpj) DO UPDATE SET
         nome = COALESCE(fornecedores.nome, excluded.nome),
         destinatario_id = excluded.destinatario_id,
         atualizado_em = excluded.atualizado_em`
    )
    .bind(crypto.randomUUID(), limpo, nome, destinatarioId, agora, agora)
    .run();
}

// ---- Enriquecimento em background (Etapa A: resumo de IA + placa) ----

/** SHA-256 dos bytes em hex minúsculo — sempre calculado NO SERVIDOR. */
async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---- Cache da análise de PDF (corta a 2ª chamada de IA por documento) ----
// O DANFE em PDF chamava a IA no /analisar (preview) E no re-parse do
// POST /notas. O re-parse existe porque o servidor NÃO confia em dados vindos
// do navegador — então em vez de aceitar o JSON do preview, o resultado da
// análise fica guardado NO SERVIDOR (tabela analises_cache) por SHA-256 do
// arquivo: mesmo arquivo, mesma análise, uma chamada de IA só. Erro de parse
// não entra no cache (a próxima tentativa re-analisa). Limpeza no cron diário.

type AnaliseCacheada = {
  dados: DadosDocumentoAmplo;
  avisos: string[];
  /** Placa FINAL (regex sobre o texto > sugestão da IA), já resolvida */
  placa: string | null;
  placa_origem: 'regex' | 'ia' | null;
  origem: 'texto' | 'ocr_ia';
};

const VALIDADE_CACHE_ANALISE_MS = 24 * 60 * 60 * 1000;

async function analisarPdfComCache(
  env: Bindings,
  bytes: ArrayBuffer
): Promise<({ ok: true } & AnaliseCacheada) | { ok: false; erro: string }> {
  const hash = await sha256Hex(bytes);
  const corte = new Date(Date.now() - VALIDADE_CACHE_ANALISE_MS).toISOString();
  const linha = await env.DB.prepare(
    'SELECT resultado_json FROM analises_cache WHERE hash = ? AND criado_em >= ?'
  )
    .bind(hash, corte)
    .first<{ resultado_json: string }>();
  if (linha) {
    try {
      const cacheado = JSON.parse(linha.resultado_json) as AnaliseCacheada;
      if (cacheado && cacheado.dados && typeof cacheado.dados.tipo === 'string') {
        return { ok: true, ...cacheado };
      }
    } catch {
      // cache ilegível: re-analisa e regrava
    }
  }

  const resultado = await analisarPdfFiscal(bytes, env.ANTHROPIC_API_KEY);
  if (!resultado.ok) return resultado;

  // Resolve a placa aqui pra valer igual no preview e no cadastro:
  // regex sobre o texto tem prioridade; a sugestão da IA cobre o resto.
  const placaRegex = extrairPlacaDeTextos([resultado.texto ?? null]);
  const analise: AnaliseCacheada = {
    dados: resultado.dados,
    avisos: resultado.avisos,
    placa: placaRegex ?? resultado.placa ?? null,
    placa_origem: placaRegex ? 'regex' : resultado.placa ? 'ia' : null,
    origem: resultado.origem,
  };
  try {
    await env.DB.prepare(
      'INSERT OR REPLACE INTO analises_cache (hash, resultado_json, criado_em) VALUES (?, ?, ?)'
    )
      .bind(hash, JSON.stringify(analise), new Date().toISOString())
      .run();
  } catch (erro) {
    console.error('Falha ao gravar cache de análise (ignorada):', erro);
  }
  return { ok: true, ...analise };
}

/**
 * Mediana do valor das notas já DECIDIDAS deste fornecedor (autorizada,
 * recusada ou enviada ao financeiro). Só vale com 3+ notas — abaixo disso o
 * resumo de IA não compara com o padrão.
 */
async function medianaDoFornecedor(
  db: D1Database,
  cnpj: string | null,
  excluirNotaId: string
): Promise<{ mediana: number | null; quantidade: number }> {
  const limpo = normalizarCnpj(cnpj);
  if (!limpo) return { mediana: null, quantidade: 0 };
  const { results } = await db
    .prepare(
      `SELECT valor FROM notas
       WHERE emitente_cnpj = ? AND id != ? AND valor IS NOT NULL
         AND status IN ('autorizada', 'recusada', 'enviada_financeiro')
       ORDER BY valor ASC`
    )
    .bind(limpo, excluirNotaId)
    .all<{ valor: number }>();
  const quantidade = results.length;
  if (quantidade < 3) return { mediana: null, quantidade };
  const meio = Math.floor(quantidade / 2);
  const mediana =
    quantidade % 2 === 1
      ? results[meio].valor
      : Math.round((results[meio - 1].valor + results[meio].valor) / 2);
  return { mediana, quantidade };
}

// Contexto que o cadastro entrega pro enriquecimento (roda DEPOIS da resposta)
type ContextoEnriquecimento = {
  tipo: 'nfe' | 'cte' | 'nfse';
  emitenteNome: string;
  emitenteCnpj: string | null;
  valor: number;
  naturezaOperacao: string | null;
  dataEmissao: string | null;
  gestorEhManutencao: boolean;
  /** true = o cadastro já achou a placa por regex (não procurar de novo) */
  placaJaEncontrada: boolean;
  itensDescricoes: string[];
  infoComplementar: string | null;
  /** Texto do documento já extraído no cadastro (PDF ou XML de NFS-e) */
  textoDocumento: string | null;
};

/**
 * Roda em background via ctx.waitUntil DEPOIS da resposta do cadastro:
 * 1) NFS-e: extrai o texto do PDF e tenta a placa por regex;
 * 2) gera o resumo de IA (com mediana histórica quando há 3+ notas decididas)
 *    e, se a regex não achou placa, pede à IA que procure na MESMA chamada;
 * 3) grava resumo_ia e placa com UPDATEs condicionais (IS NULL) pra nunca
 *    sobrescrever uma edição manual feita nesse meio-tempo.
 * Falha aqui NUNCA afeta a nota — só loga.
 */
async function enriquecerNotaEmBackground(
  env: Bindings,
  notaId: string,
  ctx: ContextoEnriquecimento
): Promise<void> {
  try {
    const textoDocumento = ctx.textoDocumento;

    // Placa: o cadastro já tentou regex + sugestão da IA; aqui só sobra a
    // busca da IA do resumo (abaixo) como último reforço.
    let placa: string | null = null;
    let placaOrigem: 'regex' | 'ia' | null = null;

    const { mediana, quantidade } = await medianaDoFornecedor(env.DB, ctx.emitenteCnpj, notaId);

    if (env.ANTHROPIC_API_KEY) {
      const resultado = await gerarResumoNota(
        {
          tipo: ctx.tipo,
          emitente_nome: ctx.emitenteNome,
          valor: ctx.valor,
          natureza_operacao: ctx.naturezaOperacao,
          data_emissao: ctx.dataEmissao,
          itens_descricoes: ctx.itensDescricoes,
          info_complementar: ctx.infoComplementar,
          texto_documento: textoDocumento,
          mediana_centavos: mediana,
          notas_no_historico: quantidade,
          buscar_placa: !ctx.placaJaEncontrada && placa === null,
        },
        env.ANTHROPIC_API_KEY
      );
      if (resultado?.resumo) {
        await env.DB.prepare(`UPDATE notas SET resumo_ia = ? WHERE id = ? AND resumo_ia IS NULL`)
          .bind(resultado.resumo, notaId)
          .run();
      }
      if (!placa && resultado?.placa) {
        placa = resultado.placa;
        placaOrigem = 'ia';
      }
    }

    if (placa && placaOrigem) {
      await env.DB.prepare(
        `UPDATE notas SET placa = ?, placa_origem = ?, placa_ausente = 0, atualizada_em = ?
         WHERE id = ? AND placa IS NULL`
      )
        .bind(placa, placaOrigem, new Date().toISOString(), notaId)
        .run();
    }
  } catch (erro) {
    console.error('Enriquecimento em background falhou (ignorado):', erro);
  }
}

// ---- Duplicidade (Etapa 1.1) ----
// Identidade da nota: chave de acesso quando existe (NF-e/CT-e — UNIQUE desde
// a migration 0001); sem chave (NFS-e/manual), CNPJ do emitente + número +
// série (migration 0011). A resposta de duplicata é ESTRUTURADA — devolve a
// nota existente pro frontend mostrar o status e o botão "Abrir nota".

type NotaExistenteResumo = {
  id: string;
  numero: string | null;
  serie: string | null;
  emitente_nome: string | null;
  valor: number | null;
  status: string;
  respondida_em: string | null;
  criada_em: string;
  gestor_nome: string | null;
};

const CAMPOS_NOTA_EXISTENTE = `n.id, n.numero, n.serie, n.emitente_nome, n.valor, n.status,
       n.respondida_em, n.criada_em, g.nome AS gestor_nome`;

async function buscarDuplicata(
  db: D1Database,
  params: {
    chaveAcesso?: string | null;
    cnpj?: string | null;
    numero?: string | null;
    serie?: string | null;
  }
): Promise<NotaExistenteResumo | null> {
  if (params.chaveAcesso) {
    return db
      .prepare(
        `SELECT ${CAMPOS_NOTA_EXISTENTE}
         FROM notas n LEFT JOIN gestores g ON g.id = n.gestor_id
         WHERE n.chave_acesso = ?`
      )
      .bind(params.chaveAcesso)
      .first<NotaExistenteResumo>();
  }
  const cnpj = normalizarCnpj(params.cnpj ?? null);
  if (!cnpj || !params.numero) return null; // sem CNPJ+número não dá pra afirmar duplicata
  return db
    .prepare(
      `SELECT ${CAMPOS_NOTA_EXISTENTE}
       FROM notas n LEFT JOIN gestores g ON g.id = n.gestor_id
       WHERE n.chave_acesso IS NULL AND n.emitente_cnpj = ? AND n.numero = ?
         AND COALESCE(n.serie, '') = ?`
    )
    .bind(cnpj, params.numero, params.serie ?? '')
    .first<NotaExistenteResumo>();
}

/** Resposta 409 padrão de nota duplicada, com os dados da existente. */
function respostaDuplicata(c: { json: (obj: unknown, status: 409) => Response }, existente: NotaExistenteResumo | null): Response {
  return c.json(
    { ok: false, erro: 'Esta nota já foi cadastrada', nota_existente: existente },
    409
  );
}

// ---- Possível filial (Etapa 1.2) ----
// CNPJ completo desconhecido, mas a RAIZ (8 primeiros caracteres) já existe em
// fornecedores → provavelmente é uma filial/matriz do mesmo grupo. Devolve a
// unidade já conhecida pro frontend avisar (e pra sugerir o destinatário dela).

type PossivelFilial = {
  fornecedor_id: string;
  nome: string | null;
  cnpj: string;
  cnpj_raiz: string;
  destinatario_id: string | null;
};

async function buscarPossivelFilial(
  db: D1Database,
  cnpjCompleto: string | null
): Promise<PossivelFilial | null> {
  const cnpj = normalizarCnpj(cnpjCompleto);
  if (!cnpj) return null;
  const jaConhecido = await db
    .prepare('SELECT id FROM fornecedores WHERE cnpj = ?')
    .bind(cnpj)
    .first();
  if (jaConhecido) return null; // CNPJ completo já tem cadastro — não é "possível filial"
  return db
    .prepare(
      `SELECT id AS fornecedor_id, nome, cnpj, cnpj_raiz, destinatario_id
       FROM fornecedores
       WHERE cnpj_raiz = substr(?, 1, 8)
       ORDER BY nome IS NULL, atualizado_em DESC
       LIMIT 1`
    )
    .bind(cnpj)
    .first<PossivelFilial>();
}

// ---- Avisos da Central (Etapa 3) ----
// Geram os avisos do sininho no momento do EVENTO. Nunca travam o fluxo
// (criarAviso engole o próprio erro). Formatadores locais sem Intl (saída
// idêntica em qualquer runtime, igual ao guia-pdf).

function fmtCnpjAviso(cnpj: string | null): string | null {
  if (!cnpj) return null;
  return cnpj.length === 14 ? cnpj.replace(/^(..)(...)(...)(....)(..)$/, '$1.$2.$3/$4-$5') : cnpj;
}

function fmtReaisAviso(centavos: number | null): string | null {
  if (centavos === null || centavos === undefined) return null;
  const neg = centavos < 0;
  const abs = Math.abs(centavos);
  const reais = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${neg ? '-' : ''}R$ ${reais},${(abs % 100).toString().padStart(2, '0')}`;
}

/** Aviso de duplicata barrada (chamado nos 409 do cadastro). */
async function gerarAvisoDuplicata(
  env: Bindings,
  existente: NotaExistenteResumo | null,
  tentativa: { emitenteNome: string; numero: string | null; serie: string | null; valor: number | null }
): Promise<void> {
  if (!existente) return;
  const comparacao: ComparacaoCampo[] = [
    { campo: 'Emitente', a: tentativa.emitenteNome, b: existente.emitente_nome },
    { campo: 'Número', a: tentativa.numero, b: existente.numero },
    { campo: 'Série', a: tentativa.serie, b: existente.serie },
    { campo: 'Valor', a: fmtReaisAviso(tentativa.valor), b: fmtReaisAviso(existente.valor) },
    { campo: 'Status da existente', a: null, b: existente.status },
  ];
  await criarAviso(env.DB, {
    tipo: 'duplicata',
    severidade: 'atencao',
    titulo: `Nota duplicada barrada — NF ${existente.numero ?? '?'}`,
    descricao: `Alguém tentou cadastrar uma nota que já existe (${existente.emitente_nome ?? 'emitente'} · ${existente.status}).`,
    chave: `duplicata:${existente.id}`,
    payload: {
      nota_existente_id: existente.id,
      rotulo_a: 'Tentativa barrada',
      rotulo_b: 'Nota já cadastrada',
      comparacao,
    },
  });
}

/**
 * Avisos gerados no cadastro (rodam em background): possível filial, nomes
 * parecidos e divergência de fornecedor manual. Recebe o estado de ANTES do
 * memorizarFornecedor (que cria o fornecedor deste CNPJ).
 */
async function gerarAvisosCadastro(
  env: Bindings,
  info: {
    notaId: string;
    tipo: 'nfe' | 'cte' | 'nfse';
    emitenteCnpj: string | null;
    emitenteNome: string;
    cnpjJaExistia: boolean;
    possivelFilial: PossivelFilial | null;
  }
): Promise<void> {
  const { emitenteCnpj, emitenteNome, possivelFilial } = info;
  if (!emitenteCnpj) return;

  // 1) Possível filial: CNPJ novo, raiz já conhecida (vale pra XML e manual)
  if (possivelFilial) {
    await criarAviso(env.DB, {
      tipo: 'filial',
      severidade: 'info',
      titulo: `Possível filial de ${possivelFilial.nome ?? 'um fornecedor'}`,
      descricao: `A nota de ${emitenteNome} tem um CNPJ novo com a mesma raiz de ${possivelFilial.nome ?? possivelFilial.cnpj}.`,
      chave: `filial:${emitenteCnpj}`,
      payload: {
        nota_id: info.notaId,
        fornecedor_existente_id: possivelFilial.fornecedor_id,
        rotulo_a: 'Nota nova',
        rotulo_b: 'Unidade já conhecida',
        comparacao: [
          { campo: 'Nome', a: emitenteNome, b: possivelFilial.nome },
          { campo: 'CNPJ', a: fmtCnpjAviso(emitenteCnpj), b: fmtCnpjAviso(possivelFilial.cnpj) },
          { campo: 'Raiz do CNPJ', a: emitenteCnpj.slice(0, 8), b: possivelFilial.cnpj_raiz },
        ],
      },
    });
    return; // filial já cobre o caso — não gera divergência junto
  }

  // 2) Só quando o CNPJ é REALMENTE novo (não existia): nome parecido / divergência
  if (info.cnpjJaExistia) return;

  const parecido = await acharNomeParecido(env.DB, emitenteNome, emitenteCnpj.slice(0, 8));
  if (parecido) {
    await criarAviso(env.DB, {
      tipo: 'nome_parecido',
      severidade: 'atencao',
      titulo: 'Fornecedores com nomes parecidos',
      descricao: `"${emitenteNome}" parece "${parecido.nome}", mas os CNPJs são de grupos diferentes — confira se não é cadastro errado.`,
      chave: `nome_parecido:${emitenteCnpj}:${parecido.cnpj}`,
      payload: {
        nota_id: info.notaId,
        fornecedor_existente_id: parecido.id,
        rotulo_a: 'Novo',
        rotulo_b: 'Já cadastrado',
        comparacao: [
          { campo: 'Nome', a: emitenteNome, b: parecido.nome },
          { campo: 'CNPJ', a: fmtCnpjAviso(emitenteCnpj), b: fmtCnpjAviso(parecido.cnpj) },
          { campo: 'Raiz do CNPJ', a: emitenteCnpj.slice(0, 8), b: parecido.cnpj_raiz },
        ],
      },
    });
    return;
  }

  // 3) Divergência: NFS-e digitada à mão com CNPJ novo que não bate com nada
  if (info.tipo === 'nfse') {
    await criarAviso(env.DB, {
      tipo: 'divergencia',
      severidade: 'info',
      titulo: 'Fornecedor novo por nota manual',
      descricao: `A NFS-e de ${emitenteNome} (${fmtCnpjAviso(emitenteCnpj)}) foi digitada à mão e o CNPJ não bate com nenhum fornecedor. Confira o CNPJ.`,
      chave: `divergencia:${emitenteCnpj}`,
      payload: {
        nota_id: info.notaId,
        rotulo_a: 'Digitado na nota',
        rotulo_b: 'Cadastro',
        comparacao: [
          { campo: 'Emitente', a: emitenteNome, b: '(não cadastrado)' },
          { campo: 'CNPJ digitado', a: fmtCnpjAviso(emitenteCnpj), b: null },
        ],
      },
    });
  }
}

// ---- Rotas ----

// POST /api/notas/analisar — parse do XML (NF-e/CT-e) ou leitura automática
// do PDF (DANFE de NF-e/CT-e ou DANFSe de NFS-e) sem gravar nada (preview)
notasRouter.post('/analisar', async (c) => {
  let corpo: Record<string, string | File>;
  try {
    corpo = await c.req.parseBody();
  } catch {
    return c.json(
      { ok: false, erro: "Envie o arquivo como multipart/form-data no campo 'arquivo'." },
      400
    );
  }

  const arquivo = corpo['arquivo'];
  if (!(arquivo instanceof File)) {
    return c.json({ ok: false, erro: "Envie o arquivo da nota no campo 'arquivo'." }, 400);
  }
  if (arquivo.size > TAMANHO_MAXIMO) {
    return c.json({ ok: false, erro: 'Arquivo muito grande — o limite é 10 MB.' }, 400);
  }

  let dados: DadosDocumentoFiscal | DadosDocumentoAmplo;
  let avisos: string[];
  // Placa achada por regex (Etapa A3) — só um adiantamento pro admin ver na
  // revisão; quem manda é o re-parse do cadastro (o cliente não é confiável).
  let placa: string | null = null;
  // Como o documento foi lido (auditoria/depuração): 'xml' = estrutura fixa,
  // 'texto' = PDF com camada de texto, 'ocr_ia' = PDF escaneado lido por IA.
  let origem: 'xml' | 'texto' | 'ocr_ia' = 'xml';

  if (ehXml(arquivo)) {
    const textoXml = await arquivo.text();
    const resultado = parseDocumentoFiscal(textoXml);
    if (resultado.ok) {
      dados = resultado.dados;
      avisos = [...resultado.avisos];
      placa = extrairPlacaDeTextos([
        ...resultado.dados.itens_descricoes,
        resultado.dados.info_complementar,
      ]);
    } else if (c.env.ANTHROPIC_API_KEY) {
      // Não é NF-e/CT-e (estrutura infNFe/infCte não reconhecida) — tenta
      // como NFS-e: cada prefeitura tem um schema de XML diferente, então em
      // vez de tentar cobrir layouts por regra (não escala), a IA lê pelo
      // significado. Se nem a IA achar um valor, cai no erro original
      // (provavelmente não é XML fiscal nenhum) e o formulário manual assume.
      const viaIa = await extrairNfseTextoComIa(textoXml, c.env.ANTHROPIC_API_KEY);
      if (!viaIa || viaIa.valor === null) {
        return c.json({ ok: false, erro: resultado.erro }, 400);
      }
      const avisosIa = ['Dados lidos automaticamente por IA (XML de NFS-e) — confira antes de salvar.'];
      if (!viaIa.emitente_nome) avisosIa.push('Nome do prestador não identificado — confira manualmente');
      if (!viaIa.numero) avisosIa.push('Número da nota não identificado — confira manualmente');
      if (!viaIa.data_emissao) avisosIa.push('Data de emissão não identificada — confira manualmente');
      dados = {
        tipo: 'nfse',
        chave_acesso: null,
        numero: viaIa.numero,
        serie: null,
        emitente_nome: viaIa.emitente_nome,
        emitente_cnpj: viaIa.emitente_cnpj,
        uf_emitente: viaIa.uf_emitente,
        valor: Math.round(viaIa.valor * 100),
        natureza_operacao: null,
        data_emissao: viaIa.data_emissao,
      };
      avisos = avisosIa;
      placa = extrairPlacaDeTextos([textoXml]) ?? viaIa.placa;
    } else {
      return c.json({ ok: false, erro: resultado.erro }, 400);
    }
  } else if (ehPdf(arquivo)) {
    // Com cache por SHA-256: o POST /notas reaproveita ESTA análise sem
    // chamar a IA de novo (e sem confiar em dados vindos do navegador).
    const resultado = await analisarPdfComCache(c.env, await arquivo.arrayBuffer());
    if (!resultado.ok) {
      return c.json({ ok: false, erro: resultado.erro }, 400);
    }
    dados = resultado.dados;
    avisos = [...resultado.avisos];
    placa = resultado.placa;
    origem = resultado.origem;
  } else {
    return c.json(
      { ok: false, erro: 'Para análise automática, envie o XML ou o PDF da nota.' },
      400
    );
  }

  // Duplicidade (Etapa 1.1): pela chave quando existe (NF-e/CT-e); sem chave
  // (NFS-e), por CNPJ + número + série. Devolve a nota existente pro aviso
  // antecipado no preview — a garantia de verdade é a constraint no cadastro.
  const notaExistente = await buscarDuplicata(c.env.DB, {
    chaveAcesso: dados.chave_acesso,
    cnpj: dados.emitente_cnpj,
    numero: dados.numero,
    serie: dados.serie,
  });
  const duplicada = notaExistente !== null;
  if (duplicada) avisos.push('Esta nota já foi cadastrada');

  // Possível filial (Etapa 1.2): raiz do CNPJ conhecida, CNPJ completo novo
  const possivelFilial = await buscarPossivelFilial(c.env.DB, dados.emitente_cnpj);

  // Sugestão de destinatário: 1º o histórico do fornecedor (por CNPJ); depois
  // o de outra unidade do mesmo grupo (mesma raiz de CNPJ); por fim a regra
  // de UF (gestores de manutenção).
  let gestorSugeridoId = await sugerirPorFornecedor(c.env.DB, dados.emitente_cnpj);
  let origemSugestao: 'fornecedor' | 'filial' | 'uf' | null = gestorSugeridoId
    ? 'fornecedor'
    : null;
  if (!gestorSugeridoId && possivelFilial?.destinatario_id) {
    const ativo = await c.env.DB.prepare('SELECT id FROM gestores WHERE id = ? AND ativo = 1')
      .bind(possivelFilial.destinatario_id)
      .first();
    if (ativo) {
      gestorSugeridoId = possivelFilial.destinatario_id;
      origemSugestao = 'filial';
    }
  }
  if (!gestorSugeridoId) {
    gestorSugeridoId = await sugerirGestor(c.env.DB, dados.uf_emitente);
    if (gestorSugeridoId) origemSugestao = 'uf';
  }
  if (!gestorSugeridoId && dados.tipo !== 'nfse') {
    avisos.push(
      dados.uf_emitente
        ? `Nenhum gestor atende a UF ${dados.uf_emitente} — escolha o destinatário manualmente`
        : 'UF do emitente não identificada — escolha o destinatário manualmente'
    );
  }

  // C3: já avisa na revisão se este fornecedor tem uma recusa parecida antes
  const alertaRecusa = await buscarRecusaSemelhante(c.env.DB, {
    emitenteCnpj: dados.emitente_cnpj,
    valor: dados.valor,
    numero: dados.numero,
  });

  return c.json({
    ok: true,
    dados,
    avisos,
    duplicada,
    nota_existente: notaExistente,
    possivel_filial: possivelFilial,
    gestor_sugerido_id: gestorSugeridoId,
    origem_sugestao: origemSugestao,
    placa,
    origem,
    alerta_recusa: alertaRecusa,
  });
});

// POST /api/notas — cadastra a nota: grava arquivos no R2 e a linha no D1
notasRouter.post('/', async (c) => {
  let corpo: Record<string, string | File>;
  try {
    corpo = await c.req.parseBody();
  } catch {
    return c.json(
      { ok: false, erro: "Envie os dados como multipart/form-data com os campos 'arquivo' e 'dados'." },
      400
    );
  }

  // --- arquivo (obrigatório: XML ou PDF, até 10 MB) ---
  const arquivo = corpo['arquivo'];
  if (!(arquivo instanceof File)) {
    return c.json({ ok: false, erro: "Envie o documento no campo 'arquivo'." }, 400);
  }
  if (arquivo.size > TAMANHO_MAXIMO) {
    return c.json({ ok: false, erro: 'Arquivo muito grande — o limite é 10 MB.' }, 400);
  }
  if (!ehXml(arquivo) && !ehPdf(arquivo)) {
    return c.json({ ok: false, erro: 'O arquivo da nota deve ser XML ou PDF.' }, 400);
  }

  // --- boleto (opcional: só PDF, até 10 MB) ---
  const boletoBruto = corpo['boleto'];
  let boleto: File | null = null;
  if (boletoBruto !== undefined) {
    if (!(boletoBruto instanceof File)) {
      return c.json({ ok: false, erro: "O campo 'boleto' deve ser um arquivo PDF." }, 400);
    }
    if (boletoBruto.size > TAMANHO_MAXIMO) {
      return c.json({ ok: false, erro: 'Boleto muito grande — o limite é 10 MB.' }, 400);
    }
    if (!ehPdf(boletoBruto)) {
      return c.json({ ok: false, erro: 'O boleto deve ser um arquivo PDF.' }, 400);
    }
    boleto = boletoBruto;
  }

  // --- dados (string JSON) ---
  const dadosBruto = corpo['dados'];
  if (typeof dadosBruto !== 'string' || dadosBruto.trim() === '') {
    return c.json({ ok: false, erro: "Envie o campo 'dados' com o JSON da nota." }, 400);
  }
  let dadosJson: Record<string, unknown>;
  try {
    const lido = JSON.parse(dadosBruto);
    if (!lido || typeof lido !== 'object' || Array.isArray(lido)) throw new Error('não é objeto');
    dadosJson = lido as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, erro: "O campo 'dados' não é um JSON válido." }, 400);
  }

  const tipoInformado = dadosJson.tipo;
  if (tipoInformado !== 'nfe' && tipoInformado !== 'cte' && tipoInformado !== 'nfse') {
    return c.json({ ok: false, erro: "Tipo de nota inválido — use 'nfe', 'cte' ou 'nfse'." }, 400);
  }

  const gestorIdBruto = dadosJson.gestor_id;
  if (typeof gestorIdBruto !== 'string' || gestorIdBruto.trim() === '') {
    return c.json({ ok: false, erro: 'Informe o gestor responsável (gestor_id).' }, 400);
  }
  const gestorId = gestorIdBruto.trim();
  const gestor = await c.env.DB.prepare('SELECT id, tipo FROM gestores WHERE id = ?')
    .bind(gestorId)
    .first<{ id: string; tipo: string }>();
  if (!gestor) {
    return c.json({ ok: false, erro: 'Gestor não encontrado.' }, 400);
  }
  // Nota de manutenção (Norte/Sul) sem placa ganha o aviso "falta a placa"
  const gestorEhManutencao = gestor.tipo === 'manutencao';

  // --- metadados do boleto (opcionais) ---
  let boletoVencimento: string | null = null;
  const vencimentoBruto = dadosJson.boleto_vencimento;
  if (vencimentoBruto !== undefined && vencimentoBruto !== null) {
    if (typeof vencimentoBruto !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(vencimentoBruto)) {
      return c.json(
        { ok: false, erro: 'Vencimento do boleto inválido — use o formato AAAA-MM-DD.' },
        400
      );
    }
    boletoVencimento = vencimentoBruto;
  }

  let boletoValor: number | null = null;
  const boletoValorBruto = dadosJson.boleto_valor;
  if (boletoValorBruto !== undefined && boletoValorBruto !== null) {
    if (
      typeof boletoValorBruto !== 'number' ||
      !Number.isInteger(boletoValorBruto) ||
      boletoValorBruto < 0
    ) {
      return c.json(
        { ok: false, erro: 'Valor do boleto inválido — envie em centavos (número inteiro).' },
        400
      );
    }
    boletoValor = boletoValorBruto;
  }

  // --- conta recorrente (opcional): recorrente + periodicidade + categoria ---
  const RECORRENCIAS = ['mensal', 'bimestral', 'trimestral', 'semestral', 'anual'];
  const CATEGORIAS = ['energia', 'aluguel', 'seguro', 'gnre', 'outros'];
  const recorrente = dadosJson.recorrente === true ? 1 : 0;
  let recorrencia: string | null = null;
  let categoria: string | null = null;
  if (recorrente === 1) {
    const rec = dadosJson.recorrencia;
    if (typeof rec !== 'string' || !RECORRENCIAS.includes(rec)) {
      return c.json(
        { ok: false, erro: 'Para conta recorrente, informe a periodicidade (mensal, bimestral, trimestral, semestral ou anual).' },
        400
      );
    }
    recorrencia = rec;
    const cat = dadosJson.categoria;
    if (typeof cat === 'string' && CATEGORIAS.includes(cat)) {
      categoria = cat;
    } else if (cat !== undefined && cat !== null && cat !== '') {
      return c.json(
        { ok: false, erro: 'Categoria inválida — use energia, aluguel, seguro, gnre ou outros.' },
        400
      );
    }
    if (!boletoVencimento) {
      return c.json(
        { ok: false, erro: 'Conta recorrente precisa do vencimento do boleto pra gerar os lembretes.' },
        400
      );
    }
  } else {
    // categoria pode ser informada mesmo sem recorrência (só pra classificar)
    const cat = dadosJson.categoria;
    if (typeof cat === 'string' && CATEGORIAS.includes(cat)) categoria = cat;
  }

  // --- bytes originais: lidos UMA vez e reusados em parse, hash, R2 e IA ---
  const bytesArquivo = await arquivo.arrayBuffer();

  // --- monta os campos da nota conforme o tipo ---
  let tipo: 'nfe' | 'cte' | 'nfse';
  let chaveAcesso: string | null = null;
  let numero: string | null = null;
  let serie: string | null = null;
  let emitenteNome: string;
  let emitenteCnpj: string | null = null;
  let ufEmitente: string | null = null;
  let valor: number;
  let naturezaOperacao: string | null = null;
  let dataEmissao: string | null = null;
  // Matéria-prima da placa e do resumo de IA (Etapa A), conforme a origem
  let itensDescricoes: string[] = [];
  // Itens/serviços com valor (Etapa B) — só disponível quando o arquivo é
  // XML (o parse do PDF é melhor esforço e não quebra por item)
  let itens: ItemNota[] = [];
  let infoComplementar: string | null = null;
  let textoDocumento: string | null = null;
  // Como o documento foi lido (vai pra auditoria no evento de upload)
  let origemLeitura: 'xml' | 'texto' | 'ocr_ia' | 'manual' = 'manual';
  // Placa já resolvida pela análise em cache (PDF) — regex > IA
  let placaCacheada: string | null = null;
  let placaOrigemCacheada: 'regex' | 'ia' | null = null;

  if (tipoInformado === 'nfe' || tipoInformado === 'cte') {
    // NF-e/CT-e: o servidor RE-PARSEIA o arquivo (XML ou PDF/DANFE) e usa os
    // dados extraídos dele — do JSON só aproveitamos gestor_id, boleto_* e,
    // quando o arquivo é PDF, um possível ajuste manual do nome do emitente
    // (o PDF é melhor esforço; o XML nunca precisa desse ajuste).
    let dados: DadosDocumentoFiscal | DadosDocumentoAmplo;
    if (ehXml(arquivo)) {
      const resultado = parseDocumentoFiscal(new TextDecoder().decode(bytesArquivo));
      if (!resultado.ok) {
        return c.json({ ok: false, erro: resultado.erro }, 400);
      }
      dados = resultado.dados;
      itensDescricoes = resultado.dados.itens_descricoes;
      itens = resultado.dados.itens;
      infoComplementar = resultado.dados.info_complementar;
      origemLeitura = 'xml';
    } else if (ehPdf(arquivo)) {
      // Reaproveita a análise do preview via cache por SHA-256 (mesma função
      // do /analisar) — sem 2ª chamada de IA e sem confiar no navegador.
      const resultado = await analisarPdfComCache(c.env, bytesArquivo);
      if (!resultado.ok) {
        return c.json({ ok: false, erro: resultado.erro }, 400);
      }
      if (resultado.dados.tipo === 'nfse') {
        return c.json(
          { ok: false, erro: 'O PDF enviado parece ser uma NFS-e — refaça o upload selecionando o tipo correto.' },
          400
        );
      }
      dados = resultado.dados;
      origemLeitura = resultado.origem;
      placaCacheada = resultado.placa;
      placaOrigemCacheada = resultado.placa_origem;
      // Texto pro enriquecimento (resumo de IA): extração local, sem IA;
      // null em PDF escaneado — o resumo segue só com os campos estruturados.
      textoDocumento = await extrairTextoPdf(bytesArquivo);
    } else {
      return c.json({ ok: false, erro: 'Para NF-e/CT-e, envie o XML ou o PDF (DANFE) do documento.' }, 400);
    }

    tipo = dados.tipo as 'nfe' | 'cte';
    chaveAcesso = dados.chave_acesso;
    numero = dados.numero;
    serie = dados.serie;

    // O nome do emitente do XML é sempre confiável (dado assinado) e nunca é
    // sobrescrito. Já o PDF é melhor esforço — o cliente pode corrigir o nome
    // reconhecido (ou informar um, se não foi possível reconhecer nenhum)
    // antes de salvar, e essa correção prevalece.
    const emitenteNomeResolvido = ehPdf(arquivo)
      ? textoOuNull(dadosJson.emitente_nome) ?? dados.emitente_nome
      : dados.emitente_nome;
    if (!emitenteNomeResolvido) {
      return c.json(
        { ok: false, erro: 'Não foi possível identificar o emitente automaticamente — informe o nome do emitente.' },
        400
      );
    }
    emitenteNome = emitenteNomeResolvido;
    emitenteCnpj = dados.emitente_cnpj;
    ufEmitente = dados.uf_emitente;
    valor = dados.valor;
    naturezaOperacao = dados.natureza_operacao;
    dataEmissao = dados.data_emissao;

    if (chaveAcesso) {
      const existente = await buscarDuplicata(c.env.DB, { chaveAcesso });
      if (existente) {
        await gerarAvisoDuplicata(c.env, existente, { emitenteNome, numero, serie, valor });
        return respostaDuplicata(c, existente);
      }
    }
  } else {
    // NFS-e: sem parse — usa os campos manuais do JSON; chave_acesso fica null
    tipo = 'nfse';
    const nomeBruto = dadosJson.emitente_nome;
    if (typeof nomeBruto !== 'string' || nomeBruto.trim() === '') {
      return c.json({ ok: false, erro: 'Para NFS-e, informe o nome do emitente.' }, 400);
    }
    emitenteNome = nomeBruto.trim();

    const valorBruto = dadosJson.valor;
    if (typeof valorBruto !== 'number' || !Number.isInteger(valorBruto) || valorBruto <= 0) {
      return c.json(
        { ok: false, erro: 'Para NFS-e, informe o valor em centavos (número inteiro).' },
        400
      );
    }
    valor = valorBruto;

    // CNPJ do prestador: normaliza (sem pontuação) e valida o dígito
    // verificador — era aqui que entrava CNPJ pontuado no banco, quebrando o
    // score de fornecedor e a mediana histórica (que comparam por igualdade).
    const cnpjBruto = textoOuNull(dadosJson.emitente_cnpj);
    if (cnpjBruto) {
      const cnpjCanonico = normalizarCnpjValido(cnpjBruto);
      if (!cnpjCanonico) {
        return c.json({ ok: false, erro: 'CNPJ do emitente inválido — confira os dígitos.' }, 400);
      }
      emitenteCnpj = cnpjCanonico;
    }
    numero = textoOuNull(dadosJson.numero);
    serie = textoOuNull(dadosJson.serie);
    dataEmissao = textoOuNull(dadosJson.data_emissao);

    // UF do prestador (a análise extrai por IA/CEP e o formulário repassa)
    const ufBruta = textoOuNull(dadosJson.uf_emitente);
    if (ufBruta) {
      const uf = ufBruta.toUpperCase();
      if (!UFS_VALIDAS.has(uf)) {
        return c.json({ ok: false, erro: 'UF do emitente inválida — use a sigla (ex.: SC).' }, 400);
      }
      ufEmitente = uf;
    }

    // Duplicidade sem chave (Etapa 1.1): mesmo CNPJ + número + série. O aviso
    // já saiu no preview; aqui é a barreira do cadastro (e a constraint da
    // migration 0011 é a garantia final contra corrida).
    const duplicata = await buscarDuplicata(c.env.DB, {
      cnpj: emitenteCnpj,
      numero,
      serie,
    });
    if (duplicata) {
      await gerarAvisoDuplicata(c.env, duplicata, { emitenteNome, numero, serie, valor });
      return respostaDuplicata(c, duplicata);
    }

    // NFS-e: extrai o texto AGORA (síncrono e rápido) — a placa precisa
    // aparecer já no cadastro, não segundos depois em background.
    if (ehXml(arquivo)) {
      textoDocumento = new TextDecoder().decode(bytesArquivo);
    } else if (ehPdf(arquivo)) {
      textoDocumento = await extrairTextoPdf(bytesArquivo);
    }
  }

  // --- placa (Etapa A3): regex sobre itens + infCpl do XML ou texto do PDF;
  // pra NFS-e, a sugestão da IA (vinda da análise, validada de novo aqui)
  // cobre grafias que a regex não pega ---
  let placa = extrairPlacaDeTextos([...itensDescricoes, infoComplementar, textoDocumento]);
  let placaOrigem: 'regex' | 'ia' | null = placa ? 'regex' : null;
  if (!placa && placaCacheada) {
    // PDF (NF-e/CT-e): a análise em cache já resolveu a placa (inclusive a
    // sugestão da IA em PDF escaneado, que não tem texto pra regex ler).
    placa = placaCacheada;
    placaOrigem = placaOrigemCacheada;
  }
  if (!placa && tipo === 'nfse') {
    const sugerida = normalizarPlaca(textoOuNull(dadosJson.placa));
    if (sugerida) {
      placa = sugerida;
      placaOrigem = 'ia';
    }
  }
  const placaAusente = placa === null && gestorEhManutencao ? 1 : 0;

  // Itens/serviços com valor (Etapa B) — null quando não há (PDF, NFS-e manual)
  const itensJson = itens.length > 0 ? JSON.stringify(itens) : null;

  // --- grava arquivos no R2 ---
  const id = crypto.randomUUID();
  const agora = new Date().toISOString();

  const extensaoArquivo = ehXml(arquivo) ? 'xml' : 'pdf';
  const contentTypeArquivo = extensaoArquivo === 'xml' ? 'application/xml' : 'application/pdf';
  const arquivoKey = `notas/${id}/documento.${extensaoArquivo}`;
  await c.env.STORAGE.put(arquivoKey, bytesArquivo, {
    httpMetadata: { contentType: contentTypeArquivo },
  });

  // --- snapshot imutável (Etapa A1): SHA-256 no servidor + cópia write-once ---
  // Chave por ano/nota; se já existir (impossível com UUID novo, mas é a regra
  // do prefixo), NÃO regrava. Nenhuma rota apaga ou sobrescreve snapshots/*.
  const snapshotHash = await sha256Hex(bytesArquivo);
  const snapshotKey = `snapshots/${agora.slice(0, 4)}/${id}/original.${extensaoArquivo}`;
  const snapshotExistente = await c.env.STORAGE.head(snapshotKey);
  if (!snapshotExistente) {
    await c.env.STORAGE.put(snapshotKey, bytesArquivo, {
      httpMetadata: { contentType: contentTypeArquivo },
    });
  }

  let boletoKey: string | null = null;
  if (boleto) {
    boletoKey = `notas/${id}/boleto.pdf`;
    await c.env.STORAGE.put(boletoKey, await boleto.arrayBuffer(), {
      httpMetadata: { contentType: 'application/pdf' },
    });
  }

  // --- insere a nota (nasce sempre com status "recebida") ---
  try {
    await c.env.DB.prepare(
      `INSERT INTO notas (
         id, tipo, chave_acesso, numero, serie, emitente_nome, emitente_cnpj, uf_emitente,
         valor, natureza_operacao, data_emissao, arquivo_r2_key, boleto_r2_key,
         boleto_vencimento, boleto_valor, gestor_id, recorrente, recorrencia, categoria,
         snapshot_hash, snapshot_r2_key, snapshot_criado_em, placa, placa_origem, placa_ausente,
         itens_json, status, criada_em, atualizada_em
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'recebida', ?, ?)`
    )
      .bind(
        id,
        tipo,
        chaveAcesso,
        numero,
        serie,
        emitenteNome,
        emitenteCnpj,
        ufEmitente,
        valor,
        naturezaOperacao,
        dataEmissao,
        arquivoKey,
        boletoKey,
        boletoVencimento,
        boletoValor,
        gestorId,
        recorrente,
        recorrencia,
        categoria,
        snapshotHash,
        snapshotKey,
        agora,
        placa,
        placaOrigem,
        placaAusente,
        itensJson,
        agora,
        agora
      )
      .run();
  } catch (erro) {
    // Corrida rara: outra requisição cadastrou a mesma nota (chave de acesso
    // ou CNPJ+número+série da 0011) entre o SELECT e o INSERT. Limpa os
    // arquivos órfãos do R2 e responde como duplicada (com a existente).
    // O snapshot também sai: write-once vale pra snapshot de nota que EXISTE —
    // aqui a nota nunca chegou a ser criada (e a duplicata tem o snapshot dela).
    const mensagem = erro instanceof Error ? erro.message : String(erro);
    if (mensagem.includes('UNIQUE')) {
      await c.env.STORAGE.delete(arquivoKey);
      await c.env.STORAGE.delete(snapshotKey);
      if (boletoKey) await c.env.STORAGE.delete(boletoKey);
      const existente = await buscarDuplicata(c.env.DB, {
        chaveAcesso,
        cnpj: emitenteCnpj,
        numero,
        serie,
      });
      await gerarAvisoDuplicata(c.env, existente, { emitenteNome, numero, serie, valor });
      return respostaDuplicata(c, existente);
    }
    throw erro;
  }

  // --- evento de auditoria "upload" ---
  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, ?, 'upload', ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      id,
      JSON.stringify({ nome_arquivo: arquivo.name, tipo, tem_boleto: boleto !== null, origem: origemLeitura }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    )
    .run();

  // Estado do fornecedor ANTES de memorizar (que cria o cadastro deste CNPJ) —
  // os avisos de filial/nome-parecido/divergência precisam saber se o CNPJ já
  // existia. Feito aqui, não no background, porque memorizarFornecedor logo
  // abaixo cria o fornecedor e apagaria esse sinal.
  let cnpjJaExistia = true;
  let possivelFilialCadastro: PossivelFilial | null = null;
  if (emitenteCnpj) {
    try {
      const jaTem = await c.env.DB.prepare('SELECT id FROM fornecedores WHERE cnpj = ?')
        .bind(emitenteCnpj)
        .first();
      cnpjJaExistia = jaTem !== null;
      possivelFilialCadastro = await buscarPossivelFilial(c.env.DB, emitenteCnpj);
    } catch (erro) {
      console.error('Falha ao checar fornecedor pros avisos (ignorada):', erro);
    }
  }

  // "Aprende pelo CNPJ": memoriza o destinatário escolhido pra este fornecedor,
  // pra sugerir sozinho nas próximas notas dele. Não bloqueia o cadastro se falhar.
  try {
    await memorizarFornecedor(c.env.DB, emitenteCnpj, emitenteNome, gestorId);
  } catch (erro) {
    console.error('Falha ao memorizar fornecedor (ignorada):', erro);
  }

  // Avisos da Central (Etapa 3) em background — nunca travam a resposta
  const avisosCadastro = gerarAvisosCadastro(c.env, {
    notaId: id,
    tipo,
    emitenteCnpj,
    emitenteNome,
    cnpjJaExistia,
    possivelFilial: possivelFilialCadastro,
  });
  try {
    c.executionCtx.waitUntil(avisosCadastro);
  } catch {
    void avisosCadastro;
  }

  // Resumo de IA + placa (Etapa A): em background, DEPOIS da resposta — a
  // importação em lote não espera a IA. Enquanto não existe, o frontend usa
  // o fallback "{Emitente} — R$ {valor}".
  const enriquecimento = enriquecerNotaEmBackground(c.env, id, {
    tipo,
    emitenteNome,
    emitenteCnpj,
    valor,
    naturezaOperacao,
    dataEmissao,
    gestorEhManutencao,
    placaJaEncontrada: placa !== null,
    itensDescricoes,
    infoComplementar,
    textoDocumento,
  });
  try {
    c.executionCtx.waitUntil(enriquecimento);
  } catch {
    // Ambiente sem waitUntil (teste local fora do Workers): roda solto mesmo
    void enriquecimento;
  }

  const nota = await montarNotaDetalhe(c.env.DB, id);
  return c.json({ ok: true, nota }, 201);
});

// GET /api/notas — listagem com filtros; contadores ignoram os filtros
notasRouter.get('/', async (c) => {
  const status = c.req.query('status');
  const tipo = c.req.query('tipo');
  const gestorId = c.req.query('gestor_id');
  const busca = c.req.query('busca');

  // Condições fixas (whitelist) — os VALORES sempre vão por bind
  const condicoes: string[] = [];
  const parametros: string[] = [];
  if (status) {
    condicoes.push('n.status = ?');
    parametros.push(status);
  }
  if (tipo) {
    condicoes.push('n.tipo = ?');
    parametros.push(tipo);
  }
  if (gestorId) {
    condicoes.push('n.gestor_id = ?');
    parametros.push(gestorId);
  }
  if (busca) {
    const termo = `%${busca.toLowerCase()}%`;
    condicoes.push(
      '(LOWER(n.emitente_nome) LIKE ? OR LOWER(n.numero) LIKE ? OR LOWER(n.chave_acesso) LIKE ?)'
    );
    parametros.push(termo, termo, termo);
  }
  const where = condicoes.length > 0 ? `WHERE ${condicoes.join(' AND ')}` : '';

  const { results } = await c.env.DB.prepare(
    `SELECT n.id, n.tipo, n.numero, n.serie, n.emitente_nome, n.emitente_cnpj,
            n.uf_emitente, n.valor, n.status, n.data_emissao, n.criada_em,
            n.gestor_id, g.nome AS gestor_nome, n.boleto_vencimento,
            n.placa, n.placa_ausente, n.estoque
     FROM notas n
     LEFT JOIN gestores g ON g.id = n.gestor_id
     ${where}
     ORDER BY n.criada_em DESC`
  )
    .bind(...parametros)
    .all<LinhaNota>();

  // Contadores sobre TODAS as notas (ignoram os filtros da listagem)
  const contadores = await c.env.DB.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN status = 'enviada_gestor' THEN 1 ELSE 0 END), 0) AS aguardando_gestor,
       COALESCE(SUM(CASE WHEN status IN ('autorizada', 'enviada_financeiro') THEN 1 ELSE 0 END), 0) AS autorizadas,
       COALESCE(SUM(CASE WHEN status = 'autorizada' THEN 1 ELSE 0 END), 0) AS a_pagar
     FROM notas`
  ).first<{ aguardando_gestor: number; autorizadas: number; a_pagar: number }>();

  return c.json({
    ok: true,
    notas: results.map(paraResumo),
    contadores: contadores ?? { aguardando_gestor: 0, autorizadas: 0, a_pagar: 0 },
  });
});

// GET /api/notas/a-pagar — fila de notas AUTORIZADAS ainda não repassadas ao
// financeiro, ordenadas por vencimento do boleto (sem vencimento no fim).
// Registrada ANTES de /:id pra rota estática ter prioridade.
notasRouter.get('/a-pagar', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT n.id, n.tipo, n.numero, n.serie, n.emitente_nome, n.uf_emitente,
            n.valor, n.boleto_valor, n.boleto_vencimento, n.boleto_r2_key,
            n.respondida_em, g.nome AS gestor_nome
     FROM notas n
     LEFT JOIN gestores g ON g.id = n.gestor_id
     WHERE n.status = 'autorizada'
     ORDER BY (n.boleto_vencimento IS NULL), n.boleto_vencimento ASC, n.criada_em ASC`
  ).all<{
    id: string;
    tipo: string;
    numero: string | null;
    serie: string | null;
    emitente_nome: string | null;
    uf_emitente: string | null;
    valor: number | null;
    boleto_valor: number | null;
    boleto_vencimento: string | null;
    boleto_r2_key: string | null;
    respondida_em: string | null;
    gestor_nome: string | null;
  }>();

  // Total a pagar: usa o valor do boleto quando informado, senão o da nota
  const totalCentavos = results.reduce(
    (soma, nota) => soma + (nota.boleto_valor ?? nota.valor ?? 0),
    0
  );

  return c.json({ ok: true, notas: results, total_centavos: totalCentavos });
});

// GET /api/notas/recorrentes — contas marcadas como recorrentes, com o
// PRÓXIMO vencimento projetado a partir do vencimento base + periodicidade.
// Registrada ANTES de /:id pra rota estática ter prioridade.
notasRouter.get('/recorrentes', async (c) => {
  const MESES: Record<string, number> = {
    mensal: 1, bimestral: 2, trimestral: 3, semestral: 6, anual: 12,
  };
  const pad = (n: number) => String(n).padStart(2, '0');
  const hoje = new Date().toISOString().slice(0, 10);

  // Projeta o próximo vencimento >= hoje, respeitando fim de mês (dia 31 -> 30/28)
  function proximoVencimento(base: string, periodoMeses: number): string {
    const [a, m, d] = base.split('-').map(Number);
    if (!a || !m || !d) return base;
    const montar = (ano: number, mes: number, diaAlvo: number) => {
      const ultimoDia = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
      return `${ano}-${pad(mes)}-${pad(Math.min(diaAlvo, ultimoDia))}`;
    };
    let ano = a, mes = m;
    let cand = montar(ano, mes, d);
    let guarda = 0;
    while (cand < hoje && guarda < 600) {
      mes += periodoMeses;
      while (mes > 12) { mes -= 12; ano++; }
      cand = montar(ano, mes, d);
      guarda++;
    }
    return cand;
  }

  const { results } = await c.env.DB.prepare(
    `SELECT n.id, n.tipo, n.emitente_nome, n.categoria, n.recorrencia,
            n.valor, n.boleto_valor, n.boleto_vencimento, n.boleto_r2_key,
            g.nome AS gestor_nome
     FROM notas n
     LEFT JOIN gestores g ON g.id = n.gestor_id
     WHERE n.recorrente = 1
     ORDER BY n.emitente_nome`
  ).all<{
    id: string;
    tipo: string;
    emitente_nome: string | null;
    categoria: string | null;
    recorrencia: string | null;
    valor: number | null;
    boleto_valor: number | null;
    boleto_vencimento: string | null;
    boleto_r2_key: string | null;
    gestor_nome: string | null;
  }>();

  const contas = results.map((n) => {
    const periodo = n.recorrencia ? MESES[n.recorrencia] ?? 1 : 1;
    const proximo =
      n.boleto_vencimento ? proximoVencimento(n.boleto_vencimento, periodo) : null;
    return { ...n, proximo_vencimento: proximo };
  });
  // Ordena pelos vencimentos mais próximos (sem vencimento no fim)
  contas.sort((x, y) => {
    if (!x.proximo_vencimento) return 1;
    if (!y.proximo_vencimento) return -1;
    return x.proximo_vencimento < y.proximo_vencimento ? -1 : 1;
  });

  return c.json({ ok: true, contas });
});

// GET /api/notas/sla?dias=30|90|tudo — desempenho dos gestores (D1): tempo de
// resposta (média/mediana/min/max, % acima de 48h) das notas já decididas no
// período + as que estão aguardando AGORA. Deriva os tempos de
// notas.respondida_em e do token que estava valendo (tokens.criado_em) — sem
// coluna nova. Registrada ANTES de /:id pra rota estática ter prioridade.
notasRouter.get('/sla', async (c) => {
  const diasParam = c.req.query('dias');
  const dias: 30 | 90 | 'tudo' = diasParam === 'tudo' ? 'tudo' : diasParam === '90' ? 90 : 30;
  const corteIso = dias === 'tudo' ? null : new Date(Date.now() - dias * 86_400_000).toISOString();

  // Decididas no período: cada nota com a hora da decisão e a hora do último
  // envio ANTES dela (o link que estava valendo quando o gestor respondeu).
  const condData = corteIso ? 'AND n.respondida_em >= ?' : '';
  const { results: decididas } = await c.env.DB.prepare(
    `SELECT n.gestor_id, g.nome AS gestor_nome, g.tipo AS gestor_tipo,
            n.respondida_em,
            (SELECT MAX(t.criado_em) FROM tokens t
              WHERE t.nota_id = n.id AND t.criado_em <= n.respondida_em) AS enviada_em
     FROM notas n
     JOIN gestores g ON g.id = n.gestor_id
     WHERE n.status IN ('autorizada', 'recusada', 'enviada_financeiro')
       AND n.respondida_em IS NOT NULL
       ${condData}`
  )
    .bind(...(corteIso ? [corteIso] : []))
    .all<EntradaDecidida>();

  // Aguardando resposta AGORA (estado atual, não filtra por período)
  const { results: pendentes } = await c.env.DB.prepare(
    `SELECT n.gestor_id, g.nome AS gestor_nome, g.tipo AS gestor_tipo,
            (SELECT MAX(t.criado_em) FROM tokens t WHERE t.nota_id = n.id) AS enviada_em
     FROM notas n
     JOIN gestores g ON g.id = n.gestor_id
     WHERE n.status = 'enviada_gestor'`
  ).all<EntradaPendente>();

  const relatorio = calcularSla(decididas, pendentes, Date.now());
  return c.json({ ok: true, dias, ...relatorio });
});

// POST /api/notas/:id/enviar-financeiro — autorizada -> enviada_financeiro.
// O WHERE pelo status garante a transição atômica (não repassa duas vezes).
notasRouter.post('/:id/enviar-financeiro', async (c) => {
  const id = c.req.param('id');
  const agora = new Date().toISOString();

  const resultado = await c.env.DB.prepare(
    `UPDATE notas SET status = 'enviada_financeiro', atualizada_em = ? WHERE id = ? AND status = 'autorizada'`
  )
    .bind(agora, id)
    .run();

  if (resultado.meta.changes !== 1) {
    const existe = await c.env.DB.prepare('SELECT status FROM notas WHERE id = ?')
      .bind(id)
      .first<{ status: string }>();
    if (!existe) return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);
    return c.json(
      { ok: false, erro: 'Só notas autorizadas podem ser enviadas ao financeiro.' },
      400
    );
  }

  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, ?, 'enviada_financeiro', '{}', ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      id,
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    )
    .run();

  return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
});

// POST /api/notas/:id/desfazer-financeiro — enviada_financeiro -> autorizada
notasRouter.post('/:id/desfazer-financeiro', async (c) => {
  const id = c.req.param('id');
  const agora = new Date().toISOString();

  const resultado = await c.env.DB.prepare(
    `UPDATE notas SET status = 'autorizada', atualizada_em = ? WHERE id = ? AND status = 'enviada_financeiro'`
  )
    .bind(agora, id)
    .run();

  if (resultado.meta.changes !== 1) {
    const existe = await c.env.DB.prepare('SELECT status FROM notas WHERE id = ?')
      .bind(id)
      .first<{ status: string }>();
    if (!existe) return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);
    return c.json(
      { ok: false, erro: 'Esta nota não está marcada como enviada ao financeiro.' },
      400
    );
  }

  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, ?, 'desfazer_financeiro', '{}', ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      id,
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    )
    .run();

  return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
});

// GET /api/notas/:id — detalhe completo com a trilha de eventos
notasRouter.get('/:id', async (c) => {
  const nota = await montarNotaDetalhe(c.env.DB, c.req.param('id'));
  if (!nota) {
    return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);
  }
  return c.json({ ok: true, nota });
});

// PUT /api/notas/:id/placa — o admin corrige/preenche/remove a placa.
// { placa: "ABC1D23" } grava; { placa: null } (ou "") remove. Tudo auditado.
notasRouter.put('/:id/placa', async (c) => {
  const id = c.req.param('id');

  let corpo: { placa?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  const bruto = corpo.placa;
  let placa: string | null = null;
  if (bruto !== null && bruto !== undefined && bruto !== '') {
    if (typeof bruto !== 'string') {
      return c.json({ ok: false, erro: 'Placa inválida — envie um texto.' }, 400);
    }
    placa = normalizarPlaca(bruto);
    if (!placa) {
      return c.json(
        { ok: false, erro: 'Placa inválida — use o formato ABC1234 ou ABC1D23.' },
        400
      );
    }
  }

  const nota = await c.env.DB.prepare(
    `SELECT n.placa, g.tipo AS gestor_tipo
     FROM notas n
     LEFT JOIN gestores g ON g.id = n.gestor_id
     WHERE n.id = ?`
  )
    .bind(id)
    .first<{ placa: string | null; gestor_tipo: string | null }>();
  if (!nota) {
    return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);
  }

  const agora = new Date().toISOString();
  // Removeu a placa de nota de manutenção → volta o aviso "falta a placa"
  const placaAusente = placa === null && nota.gestor_tipo === 'manutencao' ? 1 : 0;

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE notas SET placa = ?, placa_origem = ?, placa_ausente = ?, atualizada_em = ? WHERE id = ?`
    ).bind(placa, placa ? 'manual' : null, placaAusente, agora, id),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, ?, 'placa_editada', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      id,
      JSON.stringify({ antes: nota.placa, depois: placa, origem: 'admin' }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);

  return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
});

// PUT /api/notas/:id — o admin corrige os dados extraídos (a leitura de PDF/IA
// é melhor esforço) e/ou troca o destinatário, ENQUANTO a nota não foi
// autorizada. Atualização PARCIAL: só os campos enviados mudam. Auditado com
// antes/depois de cada campo alterado. A chave de acesso não é editável (é a
// identidade da nota / dedup).
notasRouter.put('/:id', async (c) => {
  const id = c.req.param('id');

  let corpo: Record<string, unknown>;
  try {
    const lido = await c.req.json();
    if (!lido || typeof lido !== 'object' || Array.isArray(lido)) throw new Error('não é objeto');
    corpo = lido as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  const nota = await c.env.DB.prepare(
    `SELECT n.*, g.tipo AS gestor_tipo
     FROM notas n
     LEFT JOIN gestores g ON g.id = n.gestor_id
     WHERE n.id = ?`
  )
    .bind(id)
    .first<LinhaNota & { gestor_tipo: string | null }>();
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);
  if (nota.status === 'autorizada' || nota.status === 'enviada_financeiro') {
    return c.json(
      { ok: false, erro: 'Nota já autorizada não pode ser editada.' },
      400
    );
  }

  const sets: string[] = [];
  const binds: unknown[] = [];
  const antes: Record<string, unknown> = {};
  const depois: Record<string, unknown> = {};
  // "coluna" vem sempre de literais fixos do código abaixo, nunca do usuário
  const mudou = (coluna: string, valorNovo: unknown, valorAntigo: unknown) => {
    sets.push(`${coluna} = ?`);
    binds.push(valorNovo);
    antes[coluna] = valorAntigo;
    depois[coluna] = valorNovo;
  };

  if ('emitente_nome' in corpo) {
    const v = corpo.emitente_nome;
    if (typeof v !== 'string' || v.trim() === '') {
      return c.json({ ok: false, erro: 'Informe o nome do emitente.' }, 400);
    }
    if (v.trim() !== nota.emitente_nome) mudou('emitente_nome', v.trim(), nota.emitente_nome);
  }

  if ('emitente_cnpj' in corpo) {
    const v = corpo.emitente_cnpj;
    let novo: string | null = null;
    if (v !== null && v !== undefined && v !== '') {
      if (typeof v !== 'string') return c.json({ ok: false, erro: 'CNPJ inválido.' }, 400);
      novo = normalizarCnpjValido(v);
      if (!novo) {
        return c.json({ ok: false, erro: 'CNPJ inválido — confira os dígitos.' }, 400);
      }
    }
    if (novo !== nota.emitente_cnpj) mudou('emitente_cnpj', novo, nota.emitente_cnpj);
  }

  if ('valor' in corpo) {
    const v = corpo.valor;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
      return c.json({ ok: false, erro: 'Valor inválido — envie em centavos (número inteiro).' }, 400);
    }
    if (v !== nota.valor) mudou('valor', v, nota.valor);
  }

  if ('numero' in corpo) {
    const novo = textoOuNull(corpo.numero);
    if (novo !== nota.numero) mudou('numero', novo, nota.numero);
  }
  if ('serie' in corpo) {
    const novo = textoOuNull(corpo.serie);
    if (novo !== nota.serie) mudou('serie', novo, nota.serie);
  }
  if ('natureza_operacao' in corpo) {
    const novo = textoOuNull(corpo.natureza_operacao);
    if (novo !== nota.natureza_operacao) mudou('natureza_operacao', novo, nota.natureza_operacao);
  }

  if ('data_emissao' in corpo) {
    const v = corpo.data_emissao;
    let nova: string | null = null;
    if (v !== null && v !== undefined && v !== '') {
      if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) {
        return c.json({ ok: false, erro: 'Data de emissão inválida — use AAAA-MM-DD.' }, 400);
      }
      nova = v;
    }
    if (nova !== nota.data_emissao) mudou('data_emissao', nova, nota.data_emissao);
  }

  // UF do emitente: editável porque a leitura de NFS-e (IA/CEP) é melhor
  // esforço; em NF-e/CT-e ela vem da chave, mas corrigir não quebra nada.
  if ('uf_emitente' in corpo) {
    const v = corpo.uf_emitente;
    let nova: string | null = null;
    if (v !== null && v !== undefined && v !== '') {
      if (typeof v !== 'string' || !UFS_VALIDAS.has(v.toUpperCase())) {
        return c.json({ ok: false, erro: 'UF inválida — use a sigla (ex.: SC).' }, 400);
      }
      nova = v.toUpperCase();
    }
    if (nova !== nota.uf_emitente) mudou('uf_emitente', nova, nota.uf_emitente);
  }

  // Flag de estoque por nota (Etapa 5): habilita os campos de código na tela
  // do gestor (o fornecedor também pode ter a flag — aí vale pra todas dele)
  if ('estoque' in corpo) {
    const v = corpo.estoque;
    if (typeof v !== 'boolean') {
      return c.json({ ok: false, erro: 'estoque deve ser true ou false.' }, 400);
    }
    const novo = v ? 1 : 0;
    if (novo !== nota.estoque) mudou('estoque', novo, nota.estoque);
  }

  // Troca de destinatário: valida que existe e está ativo; guarda o tipo pra
  // recalcular placa_ausente logo abaixo.
  let gestorTipo = nota.gestor_tipo;
  if ('gestor_id' in corpo) {
    const v = corpo.gestor_id;
    if (typeof v !== 'string' || v.trim() === '') {
      return c.json({ ok: false, erro: 'Destinatário inválido.' }, 400);
    }
    const g = await c.env.DB.prepare('SELECT id, tipo FROM gestores WHERE id = ? AND ativo = 1')
      .bind(v.trim())
      .first<{ id: string; tipo: string }>();
    if (!g) return c.json({ ok: false, erro: 'Destinatário não encontrado ou inativo.' }, 400);
    gestorTipo = g.tipo;
    if (v.trim() !== nota.gestor_id) mudou('gestor_id', v.trim(), nota.gestor_id);
  }

  // placa_ausente é derivado (placa vazia + gestor de manutenção). Recalcula
  // sem auditar (é flag interno, não um campo que o admin editou "à mão").
  const placaAusenteNovo = nota.placa === null && gestorTipo === 'manutencao' ? 1 : 0;
  if (placaAusenteNovo !== nota.placa_ausente) {
    sets.push('placa_ausente = ?');
    binds.push(placaAusenteNovo);
  }

  if (sets.length === 0) {
    // Nada mudou de fato — devolve a nota como está
    return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
  }

  const agora = new Date().toISOString();
  sets.push('atualizada_em = ?');
  binds.push(agora);
  binds.push(id);

  const comandos = [
    c.env.DB.prepare(`UPDATE notas SET ${sets.join(', ')} WHERE id = ?`).bind(...binds),
  ];
  // Só registra evento se um campo VISÍVEL mudou (não polui a trilha quando só
  // o flag interno placa_ausente foi recalculado)
  if (Object.keys(depois).length > 0) {
    comandos.push(
      c.env.DB.prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         VALUES (?, ?, 'nota_editada', ?, ?, ?, ?)`
      ).bind(
        crypto.randomUUID(),
        id,
        JSON.stringify({ antes, depois }),
        c.req.header('cf-connecting-ip') ?? null,
        c.req.header('user-agent') ?? null,
        agora
      )
    );
  }
  try {
    await c.env.DB.batch(comandos);
  } catch (erro) {
    // Edição que faria a nota colidir com outra (constraint da 0011:
    // CNPJ + número + série de nota sem chave)
    const mensagem = erro instanceof Error ? erro.message : String(erro);
    if (mensagem.includes('UNIQUE')) {
      const existente = await buscarDuplicata(c.env.DB, {
        cnpj: ('emitente_cnpj' in depois ? depois.emitente_cnpj : nota.emitente_cnpj) as string | null,
        numero: ('numero' in depois ? depois.numero : nota.numero) as string | null,
        serie: ('serie' in depois ? depois.serie : nota.serie) as string | null,
      });
      return c.json(
        {
          ok: false,
          erro: 'Já existe outra nota com este CNPJ + número + série.',
          nota_existente: existente,
        },
        409
      );
    }
    throw erro;
  }

  return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
});

// DELETE /api/notas/:id — exclui uma nota cadastrada por engano (ex.: PDF
// trocado). Só ANTES de autorizar/pagar. Remove o registro, a trilha de
// eventos e os tokens, e apaga os arquivos do R2 (documento, boleto e o
// snapshot — a nota deixou de existir, não há prova a preservar). Deixa um
// breadcrumb de auditoria com nota_id NULL pra registrar que houve exclusão.
notasRouter.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const nota = await c.env.DB.prepare(
    `SELECT id, status, emitente_nome, valor, arquivo_r2_key, boleto_r2_key, snapshot_r2_key
     FROM notas WHERE id = ?`
  )
    .bind(id)
    .first<{
      id: string;
      status: string;
      emitente_nome: string | null;
      valor: number | null;
      arquivo_r2_key: string | null;
      boleto_r2_key: string | null;
      snapshot_r2_key: string | null;
    }>();
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);
  if (nota.status === 'autorizada' || nota.status === 'enviada_financeiro') {
    return c.json({ ok: false, erro: 'Nota já autorizada não pode ser excluída.' }, 400);
  }

  const agora = new Date().toISOString();
  // Ordem importa: o D1 confere as FKs no fim do lote, então apagamos os
  // filhos (eventos, tokens) antes da nota. O breadcrumb tem nota_id NULL, então
  // sobrevive ao DELETE de eventos_auditoria WHERE nota_id = id.
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, NULL, 'nota_excluida', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      JSON.stringify({
        nota_id: id,
        emitente: nota.emitente_nome,
        valor: nota.valor,
        status: nota.status,
      }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
    c.env.DB.prepare('DELETE FROM eventos_auditoria WHERE nota_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM tokens WHERE nota_id = ?').bind(id),
    // Cinto de segurança da FK: nota em guia é sempre autorizada (bloqueada
    // acima), mas se a regra mudar um dia o vínculo não pode sobrar órfão
    c.env.DB.prepare('DELETE FROM guia_notas WHERE nota_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM notas WHERE id = ?').bind(id),
  ]);

  // Arquivos do R2 (fora do lote do D1) — falha aqui não desfaz a exclusão
  for (const chave of [nota.arquivo_r2_key, nota.boleto_r2_key, nota.snapshot_r2_key]) {
    if (chave) {
      try {
        await c.env.STORAGE.delete(chave);
      } catch (erro) {
        console.error('Falha ao apagar objeto do R2 (ignorada):', chave, erro);
      }
    }
  }

  return c.json({ ok: true });
});

// POST /api/notas/:id/enviar-whatsapp — gera o magic link (invalidando os
// anteriores), marca a nota como enviada_gestor e devolve a URL do wa.me
// pronta pro admin só apertar enviar (seção 7 da especificação).
notasRouter.post('/:id/enviar-whatsapp', async (c) => {
  if (!c.env.TOKEN_SECRET) {
    console.error('TOKEN_SECRET não configurado no Worker');
    return c.json({ ok: false, erro: 'Erro interno do servidor.' }, 500);
  }

  const id = c.req.param('id');
  const nota = await c.env.DB.prepare(
    `SELECT n.id, n.status, n.numero, n.emitente_nome, n.valor, n.data_emissao,
            g.id AS gestor_id, g.nome AS gestor_nome, g.whatsapp AS gestor_whatsapp
     FROM notas n
     LEFT JOIN gestores g ON g.id = n.gestor_id
     WHERE n.id = ?`
  )
    .bind(id)
    .first<{
      id: string;
      status: string;
      numero: string | null;
      emitente_nome: string | null;
      valor: number | null;
      data_emissao: string | null;
      gestor_id: string | null;
      gestor_nome: string | null;
      gestor_whatsapp: string | null;
    }>();

  if (!nota) {
    return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);
  }
  if (!nota.gestor_id || !nota.gestor_whatsapp || !nota.gestor_nome) {
    return c.json({ ok: false, erro: 'A nota não tem gestor definido.' }, 400);
  }
  // Reenviar é permitido enquanto não houver decisão final aproveitada:
  // recebida (1º envio), enviada_gestor (link perdido/expirado), recusada (reenvio).
  if (nota.status !== 'recebida' && nota.status !== 'enviada_gestor' && nota.status !== 'recusada') {
    return c.json(
      { ok: false, erro: 'Esta nota já foi autorizada — não faz sentido reenviar o link.' },
      400
    );
  }

  const ehReenvio =
    (await c.env.DB.prepare('SELECT id FROM tokens WHERE nota_id = ? LIMIT 1').bind(id).first()) !==
    null;

  const token = gerarToken();
  const tokenHash = await hashToken(token, c.env.TOKEN_SECRET);
  const agora = new Date().toISOString();
  const expiraEm = new Date(Date.now() + VALIDADE_TOKEN_MS).toISOString();
  const ip = c.req.header('cf-connecting-ip') ?? null;
  const userAgent = c.req.header('user-agent') ?? null;

  const eventoAuditoria = (tipoEvento: string, detalhes: Record<string, unknown>) =>
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(crypto.randomUUID(), id, tipoEvento, JSON.stringify(detalhes), ip, userAgent, agora);

  const comandos = [
    // Reenvio invalida QUALQUER token anterior ainda ativo (seção 7.1)
    c.env.DB.prepare(`UPDATE tokens SET status = 'invalidado' WHERE nota_id = ? AND status = 'ativo'`).bind(
      id
    ),
    c.env.DB.prepare(
      `INSERT INTO tokens (id, nota_id, token_hash, status, expira_em, criado_em)
       VALUES (?, ?, ?, 'ativo', ?, ?)`
    ).bind(crypto.randomUUID(), id, tokenHash, expiraEm, agora),
    c.env.DB.prepare(`UPDATE notas SET status = 'enviada_gestor', atualizada_em = ? WHERE id = ?`).bind(
      agora,
      id
    ),
    eventoAuditoria('link_gerado', { expira_em: expiraEm }),
  ];
  if (ehReenvio) {
    comandos.push(eventoAuditoria('reenvio', { status_anterior: nota.status }));
  }
  comandos.push(eventoAuditoria('link_enviado', { gestor: nota.gestor_nome }));
  await c.env.DB.batch(comandos);

  const magicLink = `${c.env.PUBLIC_BASE_URL}/a/${token}`;
  const waUrl = montarLinkWhatsApp({
    gestorNome: nota.gestor_nome,
    gestorWhatsapp: nota.gestor_whatsapp,
    emitenteNome: nota.emitente_nome ?? '(emitente não informado)',
    valorCentavos: nota.valor,
    numero: nota.numero,
    dataEmissao: nota.data_emissao,
    magicLink,
  });

  const notaAtualizada = await montarNotaDetalhe(c.env.DB, id);
  return c.json({
    ok: true,
    magic_url: magicLink,
    wa_url: waUrl,
    expira_em: expiraEm,
    nota: notaAtualizada,
  });
});

// POST /api/notas/enviar-lote — { nota_ids: string[] } — envia VÁRIAS notas ao
// gestor de uma vez. Marca cada uma como enviada_gestor (gerando token novo e
// invalidando os anteriores) e devolve UM link de wa.me por gestor: o gestor
// abre esse link, digita o PIN e vê todas as pendentes dele na fila.
notasRouter.post('/enviar-lote', async (c) => {
  if (!c.env.TOKEN_SECRET) {
    console.error('TOKEN_SECRET não configurado no Worker');
    return c.json({ ok: false, erro: 'Erro interno do servidor.' }, 500);
  }

  let corpo: { nota_ids?: unknown; override_gestor_id?: unknown; estoque?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  // Etapa 5: "pedir códigos de estoque" marcado no envio vale pro lote inteiro
  const marcarEstoque = corpo.estoque === true;
  const idsBrutos = corpo.nota_ids;
  if (!Array.isArray(idsBrutos) || idsBrutos.length === 0) {
    return c.json({ ok: false, erro: 'Selecione ao menos uma nota.' }, 400);
  }
  if (idsBrutos.length > 200) {
    return c.json({ ok: false, erro: 'Envie no máximo 200 notas por vez.' }, 400);
  }
  const ids = [...new Set(idsBrutos.filter((x): x is string => typeof x === 'string' && x !== ''))];
  if (ids.length === 0) {
    return c.json({ ok: false, erro: 'Nenhuma nota válida na seleção.' }, 400);
  }

  // Override de aprovador (Etapa 4.3): manda TODAS as notas selecionadas pra
  // ESTE aprovador só neste envio. Muda o gestor DA NOTA (é pra ele que vai a
  // fila), mas NÃO mexe no aprovador padrão do fornecedor (fornecedores nem é
  // tocado aqui). Fica registrado na auditoria de cada nota.
  let override:
    | { id: string; nome: string; whatsapp: string; tem_pin: boolean; tipo: string }
    | null = null;
  const ovr = corpo.override_gestor_id;
  if (ovr !== undefined && ovr !== null && ovr !== '') {
    if (typeof ovr !== 'string') {
      return c.json({ ok: false, erro: 'Aprovador de override inválido.' }, 400);
    }
    const g = await c.env.DB.prepare(
      `SELECT id, nome, whatsapp, tipo, (pin_hash IS NOT NULL) AS tem_pin
       FROM gestores WHERE id = ? AND ativo = 1`
    )
      .bind(ovr)
      .first<{ id: string; nome: string; whatsapp: string; tipo: string; tem_pin: number }>();
    if (!g || !g.whatsapp) {
      return c.json({ ok: false, erro: 'Aprovador escolhido não encontrado ou inativo.' }, 400);
    }
    override = { id: g.id, nome: g.nome, whatsapp: g.whatsapp, tipo: g.tipo, tem_pin: g.tem_pin === 1 };
  }

  const placeholders = ids.map(() => '?').join(',');
  const { results: notas } = await c.env.DB.prepare(
    `SELECT n.id, n.status, n.numero, n.emitente_nome, n.valor, n.data_emissao, n.placa,
            g.id AS gestor_id, g.nome AS gestor_nome, g.whatsapp AS gestor_whatsapp,
            (g.pin_hash IS NOT NULL) AS gestor_tem_pin
     FROM notas n
     LEFT JOIN gestores g ON g.id = n.gestor_id
     WHERE n.id IN (${placeholders})`
  )
    .bind(...ids)
    .all<{
      id: string;
      status: string;
      numero: string | null;
      emitente_nome: string | null;
      valor: number | null;
      data_emissao: string | null;
      placa: string | null;
      gestor_id: string | null;
      gestor_nome: string | null;
      gestor_whatsapp: string | null;
      gestor_tem_pin: number;
    }>();

  const agora = new Date().toISOString();
  const expiraEm = new Date(Date.now() + VALIDADE_TOKEN_MS).toISOString();
  const ip = c.req.header('cf-connecting-ip') ?? null;
  const userAgent = c.req.header('user-agent') ?? null;
  const ENVIAVEIS = new Set(['recebida', 'enviada_gestor', 'recusada']);

  const ignorados: { nota_id: string; motivo: string }[] = [];
  const comandos: D1PreparedStatement[] = [];
  // agrupa por gestor pra montar um link por gestor no fim
  const porGestor = new Map<
    string,
    {
      gestor_nome: string;
      gestor_whatsapp: string;
      tem_pin: boolean;
      quantidade: number;
      magic_url: string;
    }
  >();

  for (const nota of notas) {
    if (!ENVIAVEIS.has(nota.status)) {
      ignorados.push({ nota_id: nota.id, motivo: 'já autorizada ou finalizada' });
      continue;
    }
    // Destino do envio: o aprovador do override (se houver) ou o gestor da nota
    const destinoId = override ? override.id : nota.gestor_id;
    const destinoNome = override ? override.nome : nota.gestor_nome;
    const destinoWhatsapp = override ? override.whatsapp : nota.gestor_whatsapp;
    const destinoTemPin = override ? override.tem_pin : nota.gestor_tem_pin === 1;
    if (!destinoId || !destinoWhatsapp || !destinoNome) {
      ignorados.push({ nota_id: nota.id, motivo: 'sem gestor definido' });
      continue;
    }
    const trocouGestor = override !== null && nota.gestor_id !== override.id;

    const token = gerarToken();
    const tokenHash = await hashToken(token, c.env.TOKEN_SECRET);
    const magicLink = `${c.env.PUBLIC_BASE_URL}/a/${token}`;
    const ehReenvio = nota.status !== 'recebida'; // já tinha sido enviada antes

    // No override, a nota passa a ser DAQUELE aprovador (é a fila dele que
    // vai mostrá-la) e o placa_ausente é recalculado pelo tipo dele. O
    // "pedir códigos de estoque" (Etapa 5) só LIGA a flag — nunca desliga.
    const setEstoque = marcarEstoque ? ', estoque = 1' : '';
    if (override) {
      const placaAusente = nota.placa === null && override.tipo === 'manutencao' ? 1 : 0;
      comandos.push(
        c.env.DB.prepare(
          `UPDATE notas SET status = 'enviada_gestor', gestor_id = ?, placa_ausente = ?${setEstoque}, atualizada_em = ? WHERE id = ?`
        ).bind(destinoId, placaAusente, agora, nota.id)
      );
    } else {
      comandos.push(
        c.env.DB.prepare(
          `UPDATE notas SET status = 'enviada_gestor'${setEstoque}, atualizada_em = ? WHERE id = ?`
        ).bind(agora, nota.id)
      );
    }

    // Detalhes do link_enviado — registra o override quando trocou o destino
    const detalhesEnvio: Record<string, unknown> = { gestor: destinoNome, lote: true };
    if (trocouGestor) {
      detalhesEnvio.override = true;
      detalhesEnvio.gestor_padrao = nota.gestor_nome;
      detalhesEnvio.gestor_padrao_id = nota.gestor_id;
    }

    comandos.push(
      c.env.DB.prepare(`UPDATE tokens SET status = 'invalidado' WHERE nota_id = ? AND status = 'ativo'`).bind(nota.id),
      c.env.DB.prepare(
        `INSERT INTO tokens (id, nota_id, token_hash, status, expira_em, criado_em)
         VALUES (?, ?, ?, 'ativo', ?, ?)`
      ).bind(crypto.randomUUID(), nota.id, tokenHash, expiraEm, agora),
      c.env.DB.prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         VALUES (?, ?, 'link_gerado', ?, ?, ?, ?)`
      ).bind(crypto.randomUUID(), nota.id, JSON.stringify({ expira_em: expiraEm, lote: true }), ip, userAgent, agora),
      c.env.DB.prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         VALUES (?, ?, 'link_enviado', ?, ?, ?, ?)`
      ).bind(crypto.randomUUID(), nota.id, JSON.stringify(detalhesEnvio), ip, userAgent, agora)
    );
    if (ehReenvio) {
      comandos.push(
        c.env.DB.prepare(
          `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
           VALUES (?, ?, 'reenvio', ?, ?, ?, ?)`
        ).bind(crypto.randomUUID(), nota.id, JSON.stringify({ status_anterior: nota.status, lote: true }), ip, userAgent, agora)
      );
    }

    const g = porGestor.get(destinoId) ?? {
      gestor_nome: destinoNome,
      gestor_whatsapp: destinoWhatsapp,
      tem_pin: destinoTemPin,
      quantidade: 0,
      magic_url: '',
    };
    g.quantidade += 1;
    g.magic_url = magicLink; // qualquer token do gestor abre a mesma fila
    porGestor.set(destinoId, g);
  }

  // Notas que estavam na seleção mas nem apareceram (id inexistente)
  const encontrados = new Set(notas.map((n) => n.id));
  for (const id of ids) {
    if (!encontrados.has(id)) ignorados.push({ nota_id: id, motivo: 'nota não encontrada' });
  }

  // Executa em blocos (o D1 limita o tamanho do lote)
  for (let i = 0; i < comandos.length; i += 100) {
    await c.env.DB.batch(comandos.slice(i, i + 100));
  }

  const enviados = [...porGestor.entries()].map(([gestor_id, g]) => ({
    gestor_id,
    gestor_nome: g.gestor_nome,
    quantidade: g.quantidade,
    magic_url: g.magic_url,
    wa_url: montarLinkWhatsAppLote(g.gestor_whatsapp, g.gestor_nome, g.quantidade, g.magic_url, g.tem_pin),
  }));

  return c.json({ ok: true, enviados, ignorados });
});

// Serve um objeto do R2 (documento, boleto ou snapshot da nota)
async function responderArquivoR2(
  env: Bindings,
  notaId: string,
  coluna: 'arquivo_r2_key' | 'boleto_r2_key' | 'snapshot_r2_key',
  disposicao: 'inline' | 'attachment' = 'inline'
): Promise<Response | null> {
  // "coluna" vem de um union literal fixo do código, nunca do usuário
  const linha = await env.DB.prepare(`SELECT ${coluna} AS chave FROM notas WHERE id = ?`)
    .bind(notaId)
    .first<{ chave: string | null }>();
  if (!linha || !linha.chave) return null;

  const objeto = await env.STORAGE.get(linha.chave);
  if (!objeto) return null;

  const nomeArquivo = linha.chave.split('/').pop() ?? 'arquivo';
  const contentType =
    objeto.httpMetadata?.contentType ??
    (nomeArquivo.endsWith('.xml') ? 'application/xml' : 'application/pdf');

  return new Response(objeto.body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Disposition': `${disposicao}; filename="${nomeArquivo}"`,
    },
  });
}

// GET /api/notas/:id/arquivo — stream do documento (XML ou PDF). Quando o
// gestor preencheu códigos de estoque (Etapa 5) e o documento é PDF, sai com
// uma PÁGINA EXTRA anexada no final (o original não é alterado — nem no R2,
// nem nas páginas existentes). Falha no anexo → serve o original.
notasRouter.get('/:id/arquivo', async (c) => {
  const id = c.req.param('id');
  const nota = await c.env.DB.prepare(
    `SELECT arquivo_r2_key, codigos_itens, itens_json, numero, emitente_nome
     FROM notas WHERE id = ?`
  )
    .bind(id)
    .first<{
      arquivo_r2_key: string | null;
      codigos_itens: string | null;
      itens_json: string | null;
      numero: string | null;
      emitente_nome: string | null;
    }>();

  if (nota?.arquivo_r2_key?.endsWith('.pdf') && nota.codigos_itens) {
    try {
      const codigos = JSON.parse(nota.codigos_itens) as {
        itens: (string | null)[] | null;
        geral: string | null;
        por: string;
        em: string;
      };
      const itens: { descricao: string }[] = nota.itens_json ? JSON.parse(nota.itens_json) : [];

      // Linhas da tabela: itens (com ou sem código) ou o código geral da nota
      const linhas =
        codigos.itens && itens.length > 0
          ? itens.map((item, i) => ({
              descricao: item?.descricao ?? `Item ${i + 1}`,
              codigo: codigos.itens?.[i] ?? null,
            }))
          : [{ descricao: 'Nota (código geral)', codigo: codigos.geral }];

      const objeto = await c.env.STORAGE.get(nota.arquivo_r2_key);
      if (objeto) {
        const bytes = await objeto.arrayBuffer();
        const comAnexo = await anexarPaginaCodigos(bytes, {
          numero: nota.numero,
          fornecedorNome: nota.emitente_nome ?? '(fornecedor)',
          linhas,
          preenchidoPor: codigos.por,
          preenchidoEm: codigos.em,
        });
        const nomeArquivo = nota.arquivo_r2_key.split('/').pop() ?? 'documento.pdf';
        return new Response(comAnexo.buffer as ArrayBuffer, {
          status: 200,
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `inline; filename="${nomeArquivo}"`,
          },
        });
      }
    } catch (erro) {
      console.error('Anexo de códigos falhou — servindo o original:', erro);
    }
  }

  const resposta = await responderArquivoR2(c.env, id, 'arquivo_r2_key');
  return resposta ?? c.json({ ok: false, erro: 'Arquivo não encontrado' }, 404);
});

// GET /api/notas/:id/boleto — stream do boleto (PDF)
notasRouter.get('/:id/boleto', async (c) => {
  const resposta = await responderArquivoR2(c.env, c.req.param('id'), 'boleto_r2_key');
  return resposta ?? c.json({ ok: false, erro: 'Boleto não encontrado' }, 404);
});

// GET /api/notas/:id/snapshot — baixa o SNAPSHOT original (prova de auditoria,
// Etapa A1). Só leitura — não existe rota de deleção/sobrescrita de snapshots.
notasRouter.get('/:id/snapshot', async (c) => {
  const resposta = await responderArquivoR2(
    c.env,
    c.req.param('id'),
    'snapshot_r2_key',
    'attachment'
  );
  return resposta ?? c.json({ ok: false, erro: 'Snapshot não encontrado' }, 404);
});

// GET /api/notas/:id/audio?key=<chave> — serve a gravação de voz da recusa/
// ressalva (Etapa C2) pro admin OUVIR na trilha de auditoria. A chave vem do
// evento de auditoria (detalhes.audio_r2_key). Só serve chaves do prefixo
// recusas/{id}/ — impede pedir arquivo arbitrário do R2 (snapshot de outra
// nota, etc.); é a mesma amarração de prefixo que a rota pública /responder faz.
notasRouter.get('/:id/audio', async (c) => {
  const id = c.req.param('id');
  const chave = c.req.query('key');
  // Só áudios DESTA nota, no prefixo esperado, sem "escapar" o caminho
  if (!chave || !chave.startsWith(`recusas/${id}/`) || chave.includes('..')) {
    return c.json({ ok: false, erro: 'Áudio não encontrado' }, 404);
  }

  const objeto = await c.env.STORAGE.get(chave);
  if (!objeto) {
    return c.json({ ok: false, erro: 'Áudio não encontrado' }, 404);
  }

  const nomeArquivo = chave.split('/').pop() ?? 'audio';
  return new Response(objeto.body, {
    status: 200,
    headers: {
      'Content-Type': objeto.httpMetadata?.contentType ?? 'audio/webm',
      'Content-Disposition': `inline; filename="${nomeArquivo}"`,
    },
  });
});

export default notasRouter;
