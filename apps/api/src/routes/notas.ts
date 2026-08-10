// Rotas de notas — análise (parse do XML), cadastro com upload pro R2,
// listagem com filtros/contadores, detalhe com eventos e download dos arquivos.
// Sempre com parâmetros vinculados (bind) — nunca interpolar valores em SQL.
import { Hono } from 'hono';
import { parseDocumentoFiscal, UFS_VALIDAS, type DadosDocumentoFiscal, type ItemNota } from '../lib/parser-fiscal';
import { analisarPdfFiscal, extrairTextoPdf, type DadosDocumentoAmplo } from '../lib/parser-pdf';
import { normalizarCnpj, normalizarCnpjValido } from '../lib/cnpj';
import {
  acharNomeParecido,
  criarAviso,
  gerarAvisoPrecoEntrada,
  gerarAvisoAcordadoFurado,
  gerarAvisoFornecedorNovo,
  type ComparacaoCampo,
} from '../lib/avisos';
import { anexarPaginaCodigos } from '../lib/estoque-pdf';
import { proximoVencimento } from '../lib/recorrencia';
import { extrairPlacaDeTextos, escolherPlacaComFrota, normalizarPlaca, normalizarPlacas, calcularPlacaAusente } from '../lib/placa';
import { carregarFrota, placaForaDaFrota } from '../lib/frota';
import { atribuirCanonicosDeNotas } from '../lib/canonico';
import { stmtInserirNotaItem } from '../lib/nota-itens.ts';
import { gerarResumoNota } from '../lib/ia-resumo';
import { gerarResumoOs } from '../lib/ia-os';
import { VALOR_MAXIMO_PLAUSIVEL } from '../lib/boleto';
import { emitenteEhPosto, naturezaEhCargaTransportada } from '../lib/filtro-nfe';
import { montarDanfeNFe } from '../lib/danfe-dados';
import { gerarPdfDanfe } from '../lib/danfe-pdf';
import { montarDanfseNfse } from '../lib/danfse-dados.ts';
import { gerarPdfDanfse } from '../lib/danfse-pdf.ts';
import { analisarPdfComCache } from '../lib/analise-cache';
import { registrarGastoIa } from '../lib/ia-orcamento';
import { PDFDocument } from 'pdf-lib';
import { extrairNfseTextoComIa, arrayBufferParaBase64 } from '../lib/ia-extracao';
import { buscarRecusaSemelhante } from '../lib/alertas';
import {
  compararProdutosEntreFornecedores,
  mudancasDePreco,
  custoPorVeiculo,
  medianaCentavos,
  ehAquisicaoVeiculo,
  limparNomeProduto,
  unidadeCanonica,
  type ItemHistorico,
  type NotaVeiculo,
  type ItemVeiculo,
} from '../lib/custo';
import {
  SQL_ITENS_HISTORICO,
  SQL_FROTA_MODELO,
  dataDaCompra,
  derivarItens,
  frotaParaModelo,
  avaliarCustoDaNota,
} from '../lib/custo-consulta';
import { calcularSla, type EntradaDecidida, type EntradaPendente } from '../lib/sla';
import {
  gerarToken,
  hashToken,
  VALIDADE_TOKEN_MS,
  normalizarBaseUrl,
  tokenPaginaAprovador,
  montarLinkPagina,
} from '../lib/tokens';
import { montarLinkWhatsApp, montarLinkWhatsAppLote, montarLinkWhatsAppAviso } from '../lib/notificacao';
import { resolverDelegacaoVigente, hojeYmd } from '../lib/delegacao';
import { escolherRegra, podeAutoAprovar, type Regra } from '../lib/regras';
import { lerConfiguracoes } from '../lib/configuracoes';
import { type MotivoRoteamento, frasePorque } from '../lib/roteamento';
import { agendarEnvioSeLigado, enviarAgendados } from '../lib/janela-envio';
import { lerPaginacao, respostaPaginacao, paginacaoTudoNumaPagina } from '../lib/paginacao';
import { coletarArquivos, primeiroTexto, salvarAnexos } from '../lib/anexos';
import type { Variables } from '../middleware/autenticacao';

type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
  TOKEN_SECRET: string;
  PUBLIC_BASE_URL: string;
  /** Chave da API da Anthropic p/ leitura de NFS-e por IA — opcional, ver lib/ia-extracao.ts */
  ANTHROPIC_API_KEY?: string;
};

// Variables: o middleware exigirAutenticacao põe o usuário logado no contexto
// (usado, por exemplo, pra registrar QUEM autorizou direto — item 9.1).
const notasRouter = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const TAMANHO_MAXIMO = 10 * 1024 * 1024; // 10 MB

// Raízes de CNPJ do grupo (tomadoras legítimas). NF-e com destinatário fora
// daqui = carga que só TRANSPORTAMOS, não conta a pagar (mesma lista do
// RAIZES_PROPRIAS de importar.ts — mantidas em sincronia).
const RAIZES_GRUPO = ['07063949'];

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
  empresa_cnpj: string | null;
  chave_acesso: string | null;
  numero: string | null;
  serie: string | null;
  emitente_nome: string | null;
  emitente_cnpj: string | null;
  uf_emitente: string | null;
  valor: number | null;
  /** Valor bruto em centavos — só NFS-e com retenção (migration 0032); null se não há */
  valor_bruto: number | null;
  natureza_operacao: string | null;
  data_emissao: string | null;
  arquivo_r2_key: string | null;
  /** DANFE (documento auxiliar) gerado do XML — migration 0028 */
  danfe_r2_key: string | null;
  boleto_r2_key: string | null;
  boleto_vencimento: string | null;
  boleto_valor: number | null;
  gestor_id: string | null;
  gestor_nome: string | null;
  status: string;
  motivo_recusa: string | null;
  ressalva: string | null;
  /** Quem decidiu (0042): 'gestor'|'pagina_aprovador'|'admin'|'auto'|'estoque'; null = sem decisão */
  decisao_origem: string | null;
  /** NOME de quem decidiu (0061, item 9.1) — congelado na hora da decisão */
  decidido_por: string | null;
  /** Janela de arrependimento (0064): quando o cron manda pro aprovador */
  enviar_em: string | null;
  /** Carimbo de proveniência do roteamento (0066) — POR QUE foi pra essa pessoa */
  motivo_roteamento: string | null;
  motivo_roteamento_ref: string | null;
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
  // 0036: rota de estoque (nota vai pra fila compartilhada do estoque, sem gestor)
  rota_estoque: number;
  codigos_itens: string | null;
  /** JSON [{descricao, valor}] dos itens (XML) — Etapa B/migration 0006 */
  itens_json: string | null;
  /** Etiquetas livres (JSON array de strings) — Fase 3B/migration 0020 */
  tags: string | null;
  /** Placas do(s) veículo(s) (JSON array) — Fase 3C/migration 0021. `placa`
   *  (acima) segue sendo a PRIMEIRA, mantida em sincronia. */
  placas: string | null;
  /** 1 = nota descartada (fornecedor filtrado) — fora da fila, recuperável (0037) */
  descartada: number;
  /** 1 = natureza de GARANTIA (0071, coluna gerada) — nunca se paga */
  garantia: number;
  criada_em: string;
  atualizada_em: string;
};

/** Etiquetas: array de strings limpas, dedupe case-insensitive, máx 20, ≤30
 *  chars cada, caracteres seguros. Devolve o array normalizado ou erro. */
function normalizarTags(valor: unknown): { ok: true; tags: string[] } | { ok: false; erro: string } {
  if (!Array.isArray(valor)) return { ok: false, erro: 'Envie as tags como uma lista.' };
  const vistas = new Set<string>();
  const tags: string[] = [];
  for (const bruto of valor) {
    if (typeof bruto !== 'string') continue;
    const t = bruto.trim().replace(/\s+/g, ' ');
    if (t === '') continue;
    if (t.length > 30) return { ok: false, erro: 'Cada tag pode ter no máximo 30 caracteres.' };
    if (!/^[\p{L}\p{N} ._/-]+$/u.test(t)) {
      return { ok: false, erro: `Tag inválida: "${t}". Use letras, números, espaço, . _ / -` };
    }
    const chave = t.toLowerCase();
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    tags.push(t);
  }
  if (tags.length > 20) return { ok: false, erro: 'No máximo 20 tags por nota.' };
  return { ok: true, tags };
}

/** Lê a coluna tags (JSON) com segurança — array de strings ou []. */
function lerTags(tagsJson: string | null): string[] {
  if (!tagsJson) return [];
  try {
    const v = JSON.parse(tagsJson);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Regras ativas (Fase 4), na ordem de avaliação. Nunca lança — se a tabela
 *  ainda não existir (migration pendente) devolve [] e o fluxo segue sem regra. */
export async function carregarRegrasAtivas(db: D1Database): Promise<Regra[]> {
  try {
    const { results } = await db
      .prepare(
        `SELECT id, nome, ativa, prioridade,
                quando_cnpj, quando_descricao, quando_categoria, quando_valor_min, quando_valor_max, quando_valor_exato,
                entao_gestor_id, entao_categoria, entao_vencimento_dias, entao_estoque,
                entao_auto_aprovar, entao_auto_teto
         FROM regras WHERE ativa = 1`
      )
      .all<Regra>();
    return results;
  } catch (erro) {
    console.error('Falha ao carregar regras (seguindo sem):', erro);
    return [];
  }
}

/** Valida o rateio (Fase 3D): lista de {rotulo, valor_centavos}. Rótulo 1–60
 *  chars; valor inteiro ≥ 0 (centavos); máx 30 linhas. Devolve normalizado. */
function normalizarRateio(
  valor: unknown
): { ok: true; itens: { rotulo: string; valor_centavos: number }[] } | { ok: false; erro: string } {
  if (!Array.isArray(valor)) return { ok: false, erro: 'Envie o rateio como uma lista.' };
  const itens: { rotulo: string; valor_centavos: number }[] = [];
  for (const bruto of valor) {
    if (!bruto || typeof bruto !== 'object') continue;
    const r = bruto as { rotulo?: unknown; valor_centavos?: unknown };
    const rotulo = typeof r.rotulo === 'string' ? r.rotulo.trim().replace(/\s+/g, ' ') : '';
    if (rotulo === '') {
      return { ok: false, erro: 'Cada linha do rateio precisa de um rótulo (veículo/setor).' };
    }
    if (rotulo.length > 60) {
      return { ok: false, erro: 'O rótulo do rateio pode ter até 60 caracteres.' };
    }
    const v = r.valor_centavos;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
      return { ok: false, erro: 'Valor do rateio inválido (use centavos, inteiro).' };
    }
    itens.push({ rotulo, valor_centavos: v });
  }
  if (itens.length > 30) return { ok: false, erro: 'No máximo 30 linhas de rateio.' };
  return { ok: true, itens };
}

/** Lê a lista de placas (Fase 3C) da coluna JSON, com fallback pra placa única
 *  (notas antigas antes do backfill / defensivo). Sempre canônica e sem vazio. */
function lerPlacas(placasJson: string | null, placaFallback: string | null): string[] {
  if (placasJson) {
    try {
      const v = JSON.parse(placasJson);
      if (Array.isArray(v)) return normalizarPlacas(v as unknown[] as string[]);
    } catch {
      // JSON corrompido: cai no fallback
    }
  }
  return placaFallback ? normalizarPlacas([placaFallback]) : [];
}

/** Escrita dupla: a lista canônica vira {placa: primeira|null, placasJson}.
 *  Mantém notas.placa em sincronia com notas.placas (a 1ª). */
function valoresPlacas(placas: string[]): { placa: string | null; placasJson: string | null } {
  return {
    placa: placas[0] ?? null,
    placasJson: placas.length > 0 ? JSON.stringify(placas) : null,
  };
}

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
    // 0036: nota roteada pra fila do Estoque (destino = Estoque, sem gestor)
    rota_estoque: nota.rota_estoque === 1,
    // Etapa 2 (0042): quem decidiu (badge ciano pro 'admin') + ressalva na lista
    decisao_origem: nota.decisao_origem ?? null,
    // 9.1: o NOME de quem decidiu (aprovador, usuário do estoque/admin, ou a
    // regra que auto-aprovou) — pra tela dizer "aprovada pelo Sassa", não só
    // o canal técnico. null em nota sem decisão ou decidida antes da 0061.
    decidido_por: nota.decidido_por ?? null,
    // Item 1 — janela de arrependimento: quando esta nota vai sozinha pro
    // aprovador (null = sem agendamento, fluxo manual)
    enviar_em: nota.enviar_em ?? null,
    // Item 3 — carimbo de proveniência: o motivo cru + a frase pronta
    motivo_roteamento: nota.motivo_roteamento ?? null,
    porque_este_aprovador: frasePorque(nota.motivo_roteamento, nota.motivo_roteamento_ref),
    com_ressalva: nota.ressalva != null,
    // 0071: natureza de GARANTIA — nunca se paga (fora da fila a pagar/guia/boleto)
    garantia: nota.garantia === 1,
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
  // PERFORMANCE: o banco D1 fica nos EUA e CADA consulta é uma viagem de rede
  // (~120ms pra quem está no Brasil). Estas 7 leituras são independentes (só
  // precisam do id da nota), então vão TODAS numa viagem só via db.batch(), em
  // vez de 7 idas em fila (que somavam ~1s só pra abrir uma nota). A consulta do
  // fornecedor depende do CNPJ da nota, então vem logo depois (2ª e última viagem).
  const [notaRes, eventosRes, tokenRes, guiasRes, comentariosRes, rateioRes, anexosRes] =
    await db.batch([
      db
        .prepare(
          `SELECT n.*, g.nome AS gestor_nome,
                  (SELECT COUNT(*) FROM veiculos) AS frota_total,
                  (SELECT COUNT(*) FROM veiculos v WHERE v.placa = n.placa) AS placa_na_frota
           FROM notas n
           LEFT JOIN gestores g ON g.id = n.gestor_id
           WHERE n.id = ?`
        )
        .bind(id),
      db
        .prepare(
          `SELECT id, tipo_evento, detalhes, criado_em
           FROM eventos_auditoria
           WHERE nota_id = ?
           ORDER BY criado_em DESC, rowid DESC`
        )
        .bind(id),
      db
        .prepare(
          `SELECT id, status, expira_em, criado_em
           FROM tokens WHERE nota_id = ?
           ORDER BY criado_em DESC, rowid DESC LIMIT 1`
        )
        .bind(id),
      db
        .prepare(
          `SELECT g.id, g.numero, g.status, g.vencimento, g.valor_total, g.criado_em
           FROM guia_notas gn
           JOIN guias_pagamento g ON g.id = gn.guia_id
           WHERE gn.nota_id = ?
           ORDER BY g.criado_em DESC`
        )
        .bind(id),
      db
        .prepare(
          `SELECT id, texto, criado_em FROM nota_comentarios WHERE nota_id = ? ORDER BY criado_em, rowid`
        )
        .bind(id),
      db
        .prepare(
          `SELECT id, rotulo, valor_centavos FROM nota_rateio WHERE nota_id = ? ORDER BY criado_em, rowid`
        )
        .bind(id),
      db
        .prepare(
          `SELECT id, tipo, nome, content_type, tamanho, resumo_ia, criado_em
           FROM nota_anexos WHERE nota_id = ? ORDER BY criado_em, rowid`
        )
        .bind(id),
    ]);

  const nota = (notaRes.results[0] as LinhaNota | undefined) ?? null;
  if (!nota) return null;

  // "Placa fora da frota" (calculado, sem coluna nova): a nota tem placa mas ela
  // NÃO está no cadastro de veículos — aviso discreto pro admin conferir (pode
  // ser digitação errada na nota, ou caminhão novo ainda fora do cadastro). Só
  // quando existe frota cadastrada (senão nunca avisa).
  const linhaFrota = notaRes.results[0] as { frota_total?: number; placa_na_frota?: number };
  const placaForaFrota =
    !!nota.placa &&
    Number(linhaFrota.frota_total ?? 0) > 0 &&
    Number(linhaFrota.placa_na_frota ?? 0) === 0;

  const eventos = eventosRes.results as {
    id: string;
    tipo_evento: string;
    detalhes: string | null;
    criado_em: string;
  }[];
  const ultimoToken =
    (tokenRes.results[0] as
      | { id: string; status: string; expira_em: string; criado_em: string }
      | undefined) ?? null;
  const guias = guiasRes.results as {
    id: string;
    numero: string;
    status: string;
    vencimento: string;
    valor_total: number;
    criado_em: string;
  }[];
  const comentarios = comentariosRes.results as {
    id: string;
    texto: string;
    criado_em: string;
  }[];
  const rateio = rateioRes.results as {
    id: string;
    rotulo: string;
    valor_centavos: number;
  }[];
  const anexos = anexosRes.results as {
    id: string;
    tipo: string;
    nome: string;
    content_type: string | null;
    tamanho: number;
    resumo_ia: string | null;
    criado_em: string;
  }[];

  // Expiração preguiçosa do link: se o prazo passou e ainda consta 'ativo',
  // corrige aqui (raro — só quando um link acabou de vencer).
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

  // Fornecedor cadastrado com este CNPJ (Fase 2) — pro nome do emitente virar
  // link pro detalhe do fornecedor. Null quando o CNPJ não tem cadastro.
  const cnpjEmit = normalizarCnpj(nota.emitente_cnpj);
  const fornecedor = cnpjEmit
    ? await db
        .prepare('SELECT id, placa_dispensada FROM fornecedores WHERE cnpj = ?')
        .bind(cnpjEmit)
        .first<{ id: string; placa_dispensada: number }>()
    : null;

  return {
    fornecedor_id: fornecedor?.id ?? null,
    // Item 3: o fornecedor dispensa placa? (pro admin ver "placa não obrigatória"
    // no lugar de "⚠ sem placa"). null quando o CNPJ não tem cadastro.
    fornecedor_placa_dispensada: fornecedor ? fornecedor.placa_dispensada === 1 : false,
    link,
    guias,
    comentarios,
    rateio,
    anexos,
    tags: lerTags(nota.tags),
    placas: lerPlacas(nota.placas, nota.placa),
    // Aviso "confira": placa achada mas fora da frota cadastrada (nunca cadastra
    // sozinho — placa fora da frota não é nossa).
    placa_fora_frota: placaForaFrota,
    ...paraResumo(nota),
    // Valor bruto (só quando há retenção) — conferência do admin. O gestor NÃO
    // recebe isto; a fila pública só expõe o `valor` (líquido).
    valor_bruto: nota.valor_bruto,
    chave_acesso: nota.chave_acesso,
    natureza_operacao: nota.natureza_operacao,
    arquivo_r2_key: nota.arquivo_r2_key,
    danfe_r2_key: nota.danfe_r2_key,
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
    // Trilha A (achado B6): a filial (tomadora) dona da nota, agora visível
    empresa_cnpj: nota.empresa_cnpj,
    resumo_ia: nota.resumo_ia,
    placa_origem: nota.placa_origem,
    // Etapa 5: flag de estoque + códigos preenchidos pelo gestor (JSON parseado)
    estoque: nota.estoque === 1,
    // 0036: rota de estoque (nota vai pra fila compartilhada do estoque)
    rota_estoque: nota.rota_estoque === 1,
    // Descarte (0037): true = arquivada (fornecedor filtrado) — mostra "recuperar"
    descartada: nota.descartada === 1,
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

/**
 * AUTO-aprovação com os 5 freios (Fase 4) — código ÚNICO, compartilhado entre o
 * cadastro manual (POST /api/notas) e a importação automática (C1 do plano
 * Mesa). Freios: (1) teto duro da regra sobre o VALOR (podeAutoAprovar) e
 * (1b) sobre o BOLETO; (2) opt-in da regra; (3) auditoria condicionada no
 * mesmo batch; (4) kill switch global; (5) relatório via decisao_origem='auto'.
 * Exceções de negócio: fornecedor bloqueado/inativo e nota parecida com uma
 * já RECUSADA nunca auto-aprovam. NÃO grava respondida_em/ressalva (SLA e
 * score medem GESTOR, não robô). NUNCA lança — falha = fica pro humano.
 * O DUPLO-CHECK anti-cascata (regra reavaliada com a categoria da POLÍTICA)
 * é responsabilidade de quem chama.
 */
export async function autoAprovarSePermitido(
  env: { DB: D1Database },
  params: {
    notaId: string;
    regra: Regra;
    valor: number | null;
    boletoValor: number | null;
    emitenteCnpj: string | null;
    numero: string | null;
    politica: { estado?: string | null } | null;
    ip: string | null;
    userAgent: string | null;
  }
): Promise<boolean> {
  const { notaId, regra, valor, boletoValor, emitenteCnpj, numero, politica } = params;
  const boletoDentroDoTeto =
    boletoValor === null || (regra.entao_auto_teto !== null && boletoValor <= regra.entao_auto_teto);
  if (!podeAutoAprovar(regra, valor) || !boletoDentroDoTeto) return false;
  try {
    const cfg = await lerConfiguracoes(env.DB);
    if (!cfg.auto_aprovacao_ativa) return false;
    const fornecedorOk = politica?.estado !== 'bloqueado' && politica?.estado !== 'inativo';
    if (!fornecedorOk) return false;
    const recusaParecida = await buscarRecusaSemelhante(env.DB, {
      emitenteCnpj,
      valor,
      numero,
      excluirNotaId: notaId,
    });
    if (recusaParecida) return false;

    // Transição atômica: só de 'recebida' pra 'autorizada'. O INSERT do evento
    // é CONDICIONADO (WHERE EXISTS) — se o UPDATE guardado casar 0 linhas, o
    // evento também não entra.
    const agoraAuto = new Date().toISOString();
    const [t] = await env.DB.batch([
      env.DB.prepare(
        `UPDATE notas SET status = 'autorizada', decisao_origem = 'auto', decidido_por = ?, atualizada_em = ?
          WHERE id = ? AND status = 'recebida'`
      ).bind(regra.nome, agoraAuto, notaId),
      env.DB.prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         SELECT ?, ?, 'autorizada', ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM notas WHERE id = ? AND status = 'autorizada')`
      ).bind(
        crypto.randomUUID(),
        notaId,
        JSON.stringify({
          origem: 'auto',
          regra_id: regra.id,
          regra_nome: regra.nome,
          teto: regra.entao_auto_teto,
        }),
        params.ip,
        params.userAgent,
        agoraAuto,
        notaId
      ),
    ]);
    return t.meta.changes === 1;
  } catch (erro) {
    // Auto-aprovação NUNCA derruba o cadastro — na dúvida, fica pro humano
    console.error('Auto-aprovação falhou (nota segue recebida):', erro);
    return false;
  }
}

// Sugere o gestor ativo cujo array de UFs contém a UF do emitente
export async function sugerirGestor(db: D1Database, uf: string | null): Promise<string | null> {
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
export async function sugerirPorFornecedor(db: D1Database, cnpj: string | null): Promise<string | null> {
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

// ---- Política do fornecedor (Fase 1, migration 0016) ----
// O perfil do fornecedor guia a análise/cadastro: categoria padrão classifica
// a nota sozinha, o prazo pré-preenche o vencimento, placa_dispensada tira a
// nota da regra do placa_ausente (padrão é exigir) e estado 'bloqueado' avisa.

type PoliticaFornecedor = {
  nome: string | null;
  apelido: string | null;
  estado: 'ativo' | 'inativo' | 'bloqueado';
  categoria_padrao: string | null;
  prazo_pagamento_dias: number | null;
  forma_pagamento: string | null;
  placa_dispensada: number;
  resumo_padrao: string | null;
  rota_estoque: number;
  descartar_importacao: number;
  /**
   * Fase 3 (06/08): o que este fornecedor emite — 'fatura' (conta de consumo:
   * energia, telefone, água, pedágio) ou 'guia' (tributo). NULL = nota normal.
   * É assim que o sistema APRENDE sem IA: você marca a CPFL uma vez e toda
   * nota dela nasce como fatura, sem aprovador.
   */
  classe_padrao: string | null;
  /**
   * 10/08 — o padrão DECLARADO cru (mesmo que o gestor esteja inativo). O
   * `sugerirPorFornecedor` só devolve gestor ATIVO; este campo existe pra
   * cadeia automática saber que EXISTE um padrão e NÃO substituí-lo por
   * filial/regra/UF quando ele não puder ser honrado (decisão do Guilherme:
   * "o aprovador padrão nunca é passado por cima pela opinião do sistema").
   */
  destinatario_id: string | null;
};

/** Classes de documento válidas (validação na aplicação — a coluna não tem
 *  CHECK de propósito, pra classe nova não exigir migration). */
/**
 * 'carga' (07/08/2026) — agenciamento de carga e despachante.
 *
 * Decisão do Guilherme, textual: "essas são tudo agenciamento de carga ou
 * despachante, eu quem trato" e **"eles não devem ficar na fila mas ainda sim
 * constar ali"**. Ou seja: a nota CONTINUA visível no sistema (não é lixo, ele
 * precisa vê-la), mas nunca vai pra fila de um aprovador — quem trata é ele.
 *
 * É por isso que isto virou CLASSE e não descarte: descartar sumia com o
 * documento; deixar como nota comum enchia a fila de alguém que não decide
 * sobre ela.
 */
export const CLASSES_NOTA = ['nota', 'fatura', 'guia', 'carga'] as const;
export type ClasseNota = (typeof CLASSES_NOTA)[number];

/** Normaliza a classe vinda de fora; qualquer coisa estranha vira 'nota'. */
export function classeValida(valor: unknown): ClasseNota {
  return typeof valor === 'string' && (CLASSES_NOTA as readonly string[]).includes(valor)
    ? (valor as ClasseNota)
    : 'nota';
}

export async function politicaDoFornecedor(
  db: D1Database,
  cnpj: string | null
): Promise<PoliticaFornecedor | null> {
  const limpo = normalizarCnpj(cnpj);
  if (!limpo) return null;
  return db
    .prepare(
      `SELECT nome, apelido, estado, categoria_padrao, prazo_pagamento_dias,
              forma_pagamento, placa_dispensada, resumo_padrao, rota_estoque,
              descartar_importacao, classe_padrao, destinatario_id
       FROM fornecedores WHERE cnpj = ?`
    )
    .bind(limpo)
    .first<PoliticaFornecedor>();
}

/** "2026-06-15" + 28 dias -> "2026-07-13" (UTC puro, sem fuso). */
function somarDias(dataIso: string, dias: number): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataIso)) return null;
  const base = Date.parse(`${dataIso}T00:00:00Z`);
  if (Number.isNaN(base)) return null;
  return new Date(base + dias * 86_400_000).toISOString().slice(0, 10);
}

// "Aprende": memoriza (upsert por CNPJ) qual destinatário foi escolhido pra
// aquele fornecedor, pra sugerir sozinho nas próximas notas dele.
export async function memorizarFornecedor(
  db: D1Database,
  cnpj: string | null,
  nome: string | null,
  destinatarioId: string | null,
  // Mapa de fornecedores (Fase 1): localização derivada da nota — a MAIS
  // RECENTE vence (fornecedor que muda de endereço atualiza sozinho).
  localizacao?: { cmun: string | null; municipio: string | null }
): Promise<void> {
  const limpo = normalizarCnpj(cnpj);
  if (!limpo) return;
  const agora = new Date().toISOString();
  // O destinatário padrão só é APRENDIDO na primeira vez (fornecedor sem
  // padrão). Antes, todo cadastro sobrescrevia — aí mandar UMA nota pontual
  // pra outro aprovador reprogramava o padrão do fornecedor sem querer
  // (pedido do Guilherme 09/07: nota periódica de outro gestor não pode
  // bagunçar o padrão). Mudar o padrão de verdade é explícito: tela do
  // fornecedor (aba Padrões) ou a coluna Destinatário na lista.
  await db
    .prepare(
      `INSERT INTO fornecedores (id, cnpj, nome, destinatario_id, cmun, municipio, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(cnpj) DO UPDATE SET
         nome = COALESCE(fornecedores.nome, excluded.nome),
         destinatario_id = COALESCE(fornecedores.destinatario_id, excluded.destinatario_id),
         cmun = COALESCE(excluded.cmun, fornecedores.cmun),
         municipio = COALESCE(excluded.municipio, fornecedores.municipio),
         atualizado_em = excluded.atualizado_em`
    )
    .bind(
      crypto.randomUUID(),
      limpo,
      nome,
      destinatarioId,
      localizacao?.cmun ?? null,
      localizacao?.municipio ?? null,
      agora,
      agora
    )
    .run();
}

// ---- Enriquecimento em background (Etapa A: resumo de IA + placa) ----

/** SHA-256 dos bytes em hex minúsculo — sempre calculado NO SERVIDOR. */
export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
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

// (10/08) `analisarPdfComCache` mudou pra lib/analise-cache.ts — o ingestor
// do email passou a usar o mesmo cache. As 2 chamadas abaixo continuam com o
// comportamento cheio (sem `economico`): preview/cadastro é o admin olhando.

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
export type ContextoEnriquecimento = {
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
 * Gera o documento auxiliar a partir do XML e guarda no R2, gravando a chave em
 * notas.danfe_r2_key (a mesma coluna serve pro "PDF que dá pra ver e imprimir",
 * seja DANFE de NF-e ou DANFSe de NFS-e).
 *
 * - XML de NF-e  → DANFE  em danfe/{ano}/{id}.pdf
 * - XML de NFS-e → DANFSe em danfse/{ano}/{id}.pdf  (o robô baixa o XML pela
 *   distribuição do ADN, mas o PDF oficial vem de outro endpoint que limita as
 *   consultas — sem desenhar aqui, a nota não abriria nem imprimiria)
 * - CT-e → null (DACTE fica pra depois)
 *
 * Reusado pelo cadastro (background), pelo botão das notas antigas e pelo
 * backfill. Nunca lança pro chamador tratar em background sem quebrar nada.
 */
export async function gerarEGuardarDanfe(
  env: Bindings,
  notaId: string,
  xmlTexto: string
): Promise<string | null> {
  let bytes: Uint8Array;
  let chave: string;

  const dadosNfe = montarDanfeNFe(xmlTexto);
  if (dadosNfe) {
    bytes = await gerarPdfDanfe(dadosNfe, { geradoEm: new Date().toISOString() });
    const ano = (dadosNfe.dataEmissao ?? new Date().toISOString()).slice(0, 4);
    chave = `danfe/${ano}/${notaId}.pdf`;
  } else {
    const dadosNfse = montarDanfseNfse(xmlTexto);
    if (!dadosNfse) return null;
    bytes = await gerarPdfDanfse(dadosNfse);
    const ano = (dadosNfse.emissaoNfse ?? new Date().toISOString()).slice(0, 4);
    chave = `danfse/${ano}/${notaId}.pdf`;
  }

  await env.STORAGE.put(chave, bytes, { httpMetadata: { contentType: 'application/pdf' } });
  await env.DB.prepare('UPDATE notas SET danfe_r2_key = ?, atualizada_em = ? WHERE id = ?')
    .bind(chave, new Date().toISOString(), notaId)
    .run();
  return chave;
}

/**
 * Roda em background via ctx.waitUntil DEPOIS da resposta do cadastro:
 * 1) NFS-e: extrai o texto do PDF e tenta a placa por regex;
 * 2) gera o resumo de IA (com mediana histórica quando há 3+ notas decididas)
 *    e, se a regex não achou placa, pede à IA que procure na MESMA chamada;
 * 3) grava resumo_ia e placa com UPDATEs condicionais (IS NULL) pra nunca
 *    sobrescrever uma edição manual feita nesse meio-tempo.
 * Falha aqui NUNCA afeta a nota — só loga.
 */
export async function enriquecerNotaEmBackground(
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
      // Freio de custo (10/08): chamada de TEXTO — conta no painel, não no teto.
      await registrarGastoIa(env.DB, 'resumo', false);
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
        `UPDATE notas SET placa = ?, placas = ?, placa_origem = ?, placa_ausente = 0, atualizada_em = ?
         WHERE id = ? AND placa IS NULL`
      )
        .bind(placa, JSON.stringify([placa]), placaOrigem, new Date().toISOString(), notaId)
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

export async function buscarDuplicata(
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

export async function buscarPossivelFilial(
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
    /** Nome/apelido do fornecedor quando o estado é 'bloqueado' (Fase 1) */
    fornecedorBloqueado: string | null;
  }
): Promise<void> {
  const { emitenteCnpj, emitenteNome, possivelFilial } = info;
  if (!emitenteCnpj) return;

  // 0) Fornecedor BLOQUEADO (Fase 1): nota cadastrada mesmo assim (não é
  // bloqueio de fluxo — é aviso alto), mas a Central registra na hora.
  if (info.fornecedorBloqueado !== null) {
    await criarAviso(env.DB, {
      tipo: 'fornecedor_bloqueado',
      severidade: 'atencao',
      titulo: `Nota de fornecedor BLOQUEADO — ${info.fornecedorBloqueado}`,
      descricao: `Uma nota de ${emitenteNome} (${fmtCnpjAviso(emitenteCnpj)}) foi cadastrada, mas este fornecedor está marcado como BLOQUEADO no cadastro. Confira antes de enviar pra aprovação.`,
      chave: `fornecedor_bloqueado:${info.notaId}`,
      payload: {
        nota_id: info.notaId,
        rotulo_a: 'Nota cadastrada',
        rotulo_b: 'Cadastro do fornecedor',
        comparacao: [
          { campo: 'Emitente', a: emitenteNome, b: info.fornecedorBloqueado },
          { campo: 'CNPJ', a: fmtCnpjAviso(emitenteCnpj), b: fmtCnpjAviso(emitenteCnpj) },
          { campo: 'Estado do cadastro', a: null, b: 'bloqueado' },
        ],
      },
    });
  }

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

  // Frota cadastrada: a placa achada no texto prefere a que está na frota, e o
  // preview avisa quando a placa não é da frota (confira).
  const frota = await carregarFrota(c.env.DB);

  if (ehXml(arquivo)) {
    const textoXml = await arquivo.text();
    const resultado = parseDocumentoFiscal(textoXml);
    if (resultado.ok) {
      // Nota de CARGA no preview: o cadastro vai RECUSAR (ver POST /notas) —
      // aqui o aviso aparece antes, pra pessoa entender o porquê.
      const destPreview =
        'destinatario_cnpj' in resultado.dados ? resultado.dados.destinatario_cnpj : null;
      if (destPreview && !RAIZES_GRUPO.some((raiz) => destPreview.startsWith(raiz))) {
        return c.json(
          {
            ok: false,
            erro: `Esta nota é de CARGA TRANSPORTADA (destinatário ${destPreview}, não a Barbieri) — não é conta a pagar e não entra no sistema.`,
          },
          400
        );
      }
      dados = resultado.dados;
      avisos = [...resultado.avisos];
      placa = escolherPlacaComFrota(
        [...resultado.dados.itens_descricoes, resultado.dados.info_complementar],
        frota,
      );
    } else if (c.env.ANTHROPIC_API_KEY) {
      // Não é NF-e/CT-e (estrutura infNFe/infCte não reconhecida) — tenta
      // como NFS-e: cada prefeitura tem um schema de XML diferente, então em
      // vez de tentar cobrir layouts por regra (não escala), a IA lê pelo
      // significado. Se nem a IA achar um valor, cai no erro original
      // (provavelmente não é XML fiscal nenhum) e o formulário manual assume.
      await registrarGastoIa(c.env.DB, 'extracao_xml', false);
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
        valor_bruto: viaIa.valor_bruto !== null ? Math.round(viaIa.valor_bruto * 100) : null,
        natureza_operacao: null,
        data_emissao: viaIa.data_emissao,
        vencimento: viaIa.vencimento,
      };
      avisos = avisosIa;
      placa = extrairPlacaDeTextos([textoXml]) ?? viaIa.placa;
    } else {
      return c.json({ ok: false, erro: resultado.erro }, 400);
    }
  } else if (ehPdf(arquivo)) {
    // Com cache por SHA-256: o POST /notas reaproveita ESTA análise sem
    // chamar a IA de novo (e sem confiar em dados vindos do navegador).
    const resultado = await analisarPdfComCache(c.env.DB, c.env.ANTHROPIC_API_KEY, await arquivo.arrayBuffer());
    if (c.env.ANTHROPIC_API_KEY && (!resultado.ok || !resultado.do_cache)) {
      await registrarGastoIa(c.env.DB, 'manual', true);
    }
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

  // Política do fornecedor lida ANTES da sugestão: a cadeia precisa saber se
  // existe padrão DECLARADO (mesmo com o gestor desativado).
  const politica = await politicaDoFornecedor(c.env.DB, dados.emitente_cnpj);

  // Sugestão de destinatário: 1º o padrão do fornecedor (por CNPJ); depois
  // o de outra unidade do mesmo grupo (mesma raiz de CNPJ); por fim a regra
  // de UF (gestores de manutenção).
  let gestorSugeridoId = await sugerirPorFornecedor(c.env.DB, dados.emitente_cnpj);
  let origemSugestao: 'fornecedor' | 'filial' | 'uf' | 'regra' | null = gestorSugeridoId
    ? 'fornecedor'
    : null;
  // O PADRÃO É ABSOLUTO (10/08): padrão declarado com gestor DESATIVADO não é
  // substituído por filial/regra/UF — o sistema avisa e você decide.
  const padraoDeclaradoInativo = !gestorSugeridoId && !!politica?.destinatario_id;
  if (padraoDeclaradoInativo) {
    avisos.push(
      'O aprovador padrão deste fornecedor está DESATIVADO — o sistema não escolhe outro no lugar do seu padrão: reative o aprovador ou troque o padrão no cadastro do fornecedor'
    );
  }
  if (!gestorSugeridoId && !padraoDeclaradoInativo && possivelFilial?.destinatario_id) {
    const ativo = await c.env.DB.prepare('SELECT id FROM gestores WHERE id = ? AND ativo = 1')
      .bind(possivelFilial.destinatario_id)
      .first();
    if (ativo) {
      gestorSugeridoId = possivelFilial.destinatario_id;
      origemSugestao = 'filial';
    }
  }
  if (!gestorSugeridoId && !padraoDeclaradoInativo) {
    gestorSugeridoId = await sugerirGestor(c.env.DB, dados.uf_emitente);
    if (gestorSugeridoId) origemSugestao = 'uf';
  }
  if (!gestorSugeridoId && !padraoDeclaradoInativo && dados.tipo !== 'nfse') {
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

  // Política do fornecedor (Fase 1, já lida lá em cima): categoria padrão
  // pré-classifica; o vencimento sugerido vem (1) EXPLÍCITO do documento (dup
  // da NF-e ou vencimento escrito na NFS-e), senão (2) da condição de
  // pagamento do fornecedor (emissão + prazo). Sem nada, fica manual.
  let categoriaSugerida = politica?.categoria_padrao ?? null;
  let vencimentoSugerido: string | null = dados.vencimento ?? null;
  let vencimentoOrigem: 'documento' | 'fornecedor' | 'regra' | null = vencimentoSugerido
    ? 'documento'
    : null;
  if (!vencimentoSugerido && politica?.prazo_pagamento_dias && dados.data_emissao) {
    vencimentoSugerido = somarDias(
      dados.data_emissao.slice(0, 10),
      politica.prazo_pagamento_dias
    );
    if (vencimentoSugerido) vencimentoOrigem = 'fornecedor';
  }
  const fornecedorBloqueado =
    politica?.estado === 'bloqueado'
      ? { nome: politica.apelido ?? politica.nome, estado: 'bloqueado' as const }
      : null;
  // A placa só é "esperada" em nota de manutenção (veículo/oficina). Avisa que
  // faltou SÓ quando o destinatário sugerido é de manutenção E o fornecedor
  // não está dispensado (item 3 — "placa não obrigatória"). Fornecedor sem
  // veículo (energia, aluguel) e fornecedor dispensado NÃO geram esse aviso.
  if (!placa && politica?.placa_dispensada !== 1 && gestorSugeridoId) {
    const g = await c.env.DB.prepare('SELECT tipo FROM gestores WHERE id = ?')
      .bind(gestorSugeridoId)
      .first<{ tipo: string }>();
    if (g?.tipo === 'manutencao') {
      avisos.push('Falta a placa do veículo — nenhuma foi encontrada no documento');
    }
  }

  // Motor de regras (Fase 4): a primeira regra ativa que casa vira SUGESTÃO no
  // preview. PRECEDÊNCIA DE APROVADOR unificada em 25/07/2026 (achado B4 do
  // plano Mesa — decisão do Guilherme, D-1): fornecedor > filial > REGRA > UF,
  // a MESMA da importação automática (importar.ts). A regra só preenche o
  // vazio ou vence o fallback de UF — nunca atropela escolha humana registrada
  // (padrão do fornecedor/grupo). Categoria da regra segue vencendo a padrão;
  // vencimento: documento > regra > prazo do fornecedor.
  // Etapa 6: a descrição da nota (itens + info complementar + natureza) entra
  // no motor pra regra por palavra-chave. PDF/NFS-e sem itens = só a natureza.
  const dDesc = dados as {
    itens_descricoes?: string[];
    info_complementar?: string | null;
    natureza_operacao?: string | null;
  };
  const descricaoParaRegra = [
    ...(dDesc.itens_descricoes ?? []),
    dDesc.info_complementar ?? '',
    dDesc.natureza_operacao ?? '',
  ].join(' ');
  const regraCasada = escolherRegra(await carregarRegrasAtivas(c.env.DB), {
    cnpj14: normalizarCnpj(dados.emitente_cnpj),
    categoria: categoriaSugerida,
    valor: dados.valor,
    descricao: descricaoParaRegra,
  });
  let regraAplicada: { id: string; nome: string; auto_aprovavel: boolean } | null = null;
  if (regraCasada) {
    // Só sugere o aprovador da regra quando NÃO há escolha humana registrada
    // (fornecedor/filial — inclusive padrão declarado com gestor inativo, que
    // NUNCA é substituído). O fallback de UF perde pra regra — igual ao importar.ts.
    if (
      regraCasada.entao_gestor_id &&
      !padraoDeclaradoInativo &&
      (!gestorSugeridoId || origemSugestao === 'uf')
    ) {
      // Gestor pode ter sido desativado DEPOIS da criação da regra — só sugere ativo
      const gestorRegraAtivo = await c.env.DB.prepare(
        'SELECT id FROM gestores WHERE id = ? AND ativo = 1'
      )
        .bind(regraCasada.entao_gestor_id)
        .first();
      if (gestorRegraAtivo) {
        gestorSugeridoId = regraCasada.entao_gestor_id;
        origemSugestao = 'regra';
      }
    }
    if (regraCasada.entao_categoria) {
      categoriaSugerida = regraCasada.entao_categoria;
    }
    if (
      vencimentoOrigem !== 'documento' &&
      regraCasada.entao_vencimento_dias !== null &&
      dados.data_emissao
    ) {
      const v = somarDias(dados.data_emissao.slice(0, 10), regraCasada.entao_vencimento_dias);
      if (v) {
        vencimentoSugerido = v;
        vencimentoOrigem = 'regra';
      }
    }
    // "auto_aprovavel" mostra o que VAI acontecer no cadastro: exige o teto da
    // regra E o kill switch global ligado E nenhuma exceção de negócio
    // (bloqueado/inativo/recusa parecida — mesmos freios do POST)
    const cfg = await lerConfiguracoes(c.env.DB);
    regraAplicada = {
      id: regraCasada.id,
      nome: regraCasada.nome,
      auto_aprovavel:
        cfg.auto_aprovacao_ativa &&
        podeAutoAprovar(regraCasada, dados.valor) &&
        !fornecedorBloqueado &&
        politica?.estado !== 'inativo' &&
        !alertaRecusa,
    };
  }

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
    // Placa achada mas fora da frota cadastrada → o preview mostra "confira".
    placa_fora_frota: placaForaDaFrota(placa, frota),
    origem,
    alerta_recusa: alertaRecusa,
    categoria_sugerida: categoriaSugerida,
    vencimento_sugerido: vencimentoSugerido,
    vencimento_origem: vencimentoOrigem,
    fornecedor_bloqueado: fornecedorBloqueado,
    regra_aplicada: regraAplicada,
    // Item 3: fornecedor marcado "placa não obrigatória" — o preview/lote não
    // mostra "⚠ sem placa" mesmo em destino de manutenção.
    fornecedor_placa_dispensada: politica?.placa_dispensada === 1,
    // Rota de estoque (0036): fornecedor cujo aprovador padrão é o Estoque — a
    // nota vai pra fila do estoque (não pro gestor). O preview/lote avisa.
    fornecedor_rota_estoque: politica?.rota_estoque === 1,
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

  // Rota de estoque por NOTA (0036): quando marcada, a nota vai pra fila do
  // estoque (não pro gestor) — aí o gestor_id é OPCIONAL. Fora disso, gestor é
  // obrigatório, como sempre foi.
  const querRotaEstoque = dadosJson.rota_estoque === true;

  const gestorIdBruto = dadosJson.gestor_id;
  let gestorId: string | null = null;
  let gestor: { id: string; tipo: string } | null = null;
  if (typeof gestorIdBruto === 'string' && gestorIdBruto.trim() !== '') {
    gestorId = gestorIdBruto.trim();
    gestor = await c.env.DB.prepare('SELECT id, tipo FROM gestores WHERE id = ?')
      .bind(gestorId)
      .first<{ id: string; tipo: string }>();
    if (!gestor) {
      return c.json({ ok: false, erro: 'Gestor não encontrado.' }, 400);
    }
  } else if (!querRotaEstoque) {
    return c.json({ ok: false, erro: 'Informe o gestor responsável (gestor_id).' }, 400);
  }
  // Nota de manutenção (Norte/Sul) sem placa ganha o aviso "falta a placa".
  // `let` porque a exclusividade da rota de estoque (mais abaixo, quando a
  // política do fornecedor é lida) pode zerar o gestor desta nota.
  let gestorEhManutencao = gestor?.tipo === 'manutencao';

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

  // --- categoria (opcional): validada contra a lista EDITÁVEL da tabela
  // `categorias` (Fase 1 — antes era uma lista fixa no código). Grava o nome
  // canônico da tabela. Se não vier e o fornecedor tiver categoria padrão,
  // ela entra sozinha mais abaixo (depois de resolver o CNPJ do emitente). ---
  let categoria: string | null = null;
  const catBruta = dadosJson.categoria;
  if (typeof catBruta === 'string' && catBruta.trim() !== '') {
    const cat = await c.env.DB.prepare('SELECT nome FROM categorias WHERE nome = ? COLLATE NOCASE')
      .bind(catBruta.trim().toLowerCase())
      .first<{ nome: string }>();
    if (!cat) {
      return c.json(
        { ok: false, erro: `Categoria "${catBruta.trim()}" não está cadastrada — crie em Configurações ou escolha uma da lista.` },
        400
      );
    }
    categoria = cat.nome;
  } else if (catBruta !== undefined && catBruta !== null && catBruta !== '') {
    return c.json({ ok: false, erro: 'Categoria inválida — envie o nome da categoria.' }, 400);
  }

  // --- conta recorrente (opcional): recorrente + periodicidade ---
  const RECORRENCIAS = ['mensal', 'bimestral', 'trimestral', 'semestral', 'anual'];
  const recorrente = dadosJson.recorrente === true ? 1 : 0;
  let recorrencia: string | null = null;
  if (recorrente === 1) {
    const rec = dadosJson.recorrencia;
    if (typeof rec !== 'string' || !RECORRENCIAS.includes(rec)) {
      return c.json(
        { ok: false, erro: 'Para conta recorrente, informe a periodicidade (mensal, bimestral, trimestral, semestral ou anual).' },
        400
      );
    }
    recorrencia = rec;
    if (!boletoVencimento) {
      return c.json(
        { ok: false, erro: 'Conta recorrente precisa do vencimento do boleto pra gerar os lembretes.' },
        400
      );
    }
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
  // Filial (empresa tomadora) dona da nota: no upload manual não vem o header do
  // robô. Pra XML de NF-e tiramos do DESTINATÁRIO (abaixo); pra PDF (DANFE/
  // DANFSe) e NFS-e, do CNPJ da própria empresa no TEXTO do documento (mais
  // abaixo, depois da ramificação por tipo). Sem isso a nota entrava sem filial
  // e SUMIA quando o admin filtrava a lista por filial.
  let empresaCnpjNota: string | null = null;
  /** 'carga' quando a natureza do documento diz agenciamento/despachante —
   *  vence a classe padrão do fornecedor (é o documento se declarando). */
  let classeForcada: ClasseNota | null = null;
  // Mapa de fornecedores (Fase 1): localização do emitente vinda do XML
  // (cMun validado pela SEFAZ). NFS-e fica null por ora.
  let emitenteCmun: string | null = null;
  let emitenteMunicipio: string | null = null;
  let emitenteCep: string | null = null;
  let valor: number;
  // Valor BRUTO (só NFS-e com retenção): fica != null quando é MAIOR que o
  // líquido (`valor`). NULL = sem retenção / NF-e/CT-e. O gestor nunca vê isto.
  let valorBrutoNota: number | null = null;
  let naturezaOperacao: string | null = null;
  let dataEmissao: string | null = null;
  // Matéria-prima da placa e do resumo de IA (Etapa A), conforme a origem
  let itensDescricoes: string[] = [];
  // Itens/serviços com valor (Etapa B) — só disponível quando o arquivo é
  // XML (o parse do PDF é melhor esforço e não quebra por item)
  let itens: ItemNota[] = [];
  let infoComplementar: string | null = null;
  let textoDocumento: string | null = null;
  // XML cru da NF-e (só quando o arquivo é XML) — pra gerar o DANFE em background
  let xmlParaDanfe: string | null = null;
  // Como o documento foi lido (vai pra auditoria no evento de upload)
  let origemLeitura: 'xml' | 'texto' | 'ocr_ia' | 'manual' = 'manual';
  // Placa já resolvida pela análise em cache (PDF) — regex > IA
  let placaCacheada: string | null = null;
  let placaOrigemCacheada: 'regex' | 'ia' | null = null;
  // Vencimento EXPLÍCITO do documento (Fase 1): dup da NF-e (XML) ou escrito
  // na NFS-e (via cache da análise) — preenche o boleto_vencimento se o admin
  // não informou um. Nunca calculado aqui.
  let vencimentoDocumento: string | null = null;

  if (tipoInformado === 'nfe' || tipoInformado === 'cte') {
    // NF-e/CT-e: o servidor RE-PARSEIA o arquivo (XML ou PDF/DANFE) e usa os
    // dados extraídos dele — do JSON só aproveitamos gestor_id, boleto_* e,
    // quando o arquivo é PDF, um possível ajuste manual do nome do emitente
    // (o PDF é melhor esforço; o XML nunca precisa desse ajuste).
    let dados: DadosDocumentoFiscal | DadosDocumentoAmplo;
    if (ehXml(arquivo)) {
      const xmlTexto = new TextDecoder().decode(bytesArquivo);
      const resultado = parseDocumentoFiscal(xmlTexto);
      if (!resultado.ok) {
        return c.json({ ok: false, erro: resultado.erro }, 400);
      }
      // NOTA DE CARGA (29/07, relato do Guilherme: "notas em que a Barbieri é
      // transportadora entrando e indo pros gestores"): o robô e o email já
      // barravam destinatário de fora do grupo — o upload MANUAL/lote era o
      // único caminho sem a trava. NF-e cujo dest não é da raiz 07063949 =
      // só transportamos a carga; não é conta a pagar. Erro claro, sem gravar.
      const destCnpj =
        'destinatario_cnpj' in resultado.dados ? resultado.dados.destinatario_cnpj : null;
      if (destCnpj && !RAIZES_GRUPO.some((raiz) => destCnpj.startsWith(raiz))) {
        return c.json(
          {
            ok: false,
            erro: `Esta nota é de CARGA TRANSPORTADA — o destinatário é ${destCnpj}, não a Barbieri. Não é conta a pagar, então não entra no sistema.`,
          },
          400
        );
      }
      // 07/08/2026 — as MESMAS travas da importação valem aqui. O cadastro
      // pela tela era o último caminho sem elas, e por ele entraram nota de
      // posto ("POSTO 4 IRMAOS", R$ 161) e nota de carga. Filtro é decisão de
      // negócio: tem que valer em TODA porta de entrada, não só na do robô.
      if (emitenteEhPosto(resultado.dados.emitente_nome)) {
        return c.json(
          {
            ok: false,
            erro: `${resultado.dados.emitente_nome} é posto de combustível — abastecimento não entra como conta a pagar.`,
          },
          400
        );
      }
      // Carga/agenciamento NÃO é bloqueada aqui: ela entra e fica visível,
      // só nasce com classe 'carga' (mais abaixo) pra nunca ir pra fila de um
      // aprovador. "Não devem ficar na fila mas ainda sim constar ali."
      classeForcada = naturezaEhCargaTransportada(resultado.dados.natureza_operacao)
        ? 'carga'
        : null;
      dados = resultado.dados;
      // destCnpj aqui é null (sem dest no XML) OU uma raiz nossa (a checagem de
      // carga acima já barrou destinatário de fora do grupo).
      empresaCnpjNota = destCnpj ?? null;
      itensDescricoes = resultado.dados.itens_descricoes;
      itens = resultado.dados.itens;
      infoComplementar = resultado.dados.info_complementar;
      vencimentoDocumento = resultado.dados.vencimento;
      origemLeitura = 'xml';
      xmlParaDanfe = xmlTexto; // NF-e: vira DANFE em background (CT-e é ignorado pelo montarDanfeNFe)
    } else if (ehPdf(arquivo)) {
      // Reaproveita a análise do preview via cache por SHA-256 (mesma função
      // do /analisar) — sem 2ª chamada de IA e sem confiar no navegador.
      const resultado = await analisarPdfComCache(c.env.DB, c.env.ANTHROPIC_API_KEY, bytesArquivo);
      if (c.env.ANTHROPIC_API_KEY && (!resultado.ok || !resultado.do_cache)) {
        await registrarGastoIa(c.env.DB, 'manual', true);
      }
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
    // PDF/IA (DadosDocumentoAmplo) não traz endereço — só o XML estruturado.
    emitenteCmun = 'emitente_cmun' in dados ? (dados.emitente_cmun ?? null) : null;
    emitenteMunicipio = 'emitente_municipio' in dados ? (dados.emitente_municipio ?? null) : null;
    emitenteCep = 'emitente_cep' in dados ? (dados.emitente_cep ?? null) : null;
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

    const valorLiquidoInformado = dadosJson.valor;
    if (typeof valorLiquidoInformado !== 'number' || !Number.isInteger(valorLiquidoInformado) || valorLiquidoInformado <= 0) {
      return c.json(
        { ok: false, erro: 'Para NFS-e, informe o valor (líquido) em centavos (número inteiro).' },
        400
      );
    }
    valor = valorLiquidoInformado;

    // Valor BRUTO (opcional): só vale se for inteiro em centavos e MAIOR que o
    // líquido (aí há retenção). Igual ou menor → ignora (sem retenção). O admin
    // confere/edita na tela; nunca é calculado nem confia cegamente.
    const brutoInformado = dadosJson.valor_bruto;
    if (brutoInformado !== undefined && brutoInformado !== null) {
      if (typeof brutoInformado !== 'number' || !Number.isInteger(brutoInformado) || brutoInformado <= 0) {
        return c.json(
          { ok: false, erro: 'Valor bruto inválido — informe em centavos (número inteiro).' },
          400
        );
      }
      valorBrutoNota = brutoInformado > valor ? brutoInformado : null;
    }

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

  // Filial pra documento SEM destinatário estruturado (PDF DANFE/DANFSe e
  // NFS-e): o XML de NF-e já resolveu pelo `dest` acima. Aqui, se a filial ainda
  // falta, procuramos o CNPJ da PRÓPRIA empresa (tomador/destinatário) no TEXTO
  // do documento — 14 dígitos começando pela raiz do grupo. Só vale com
  // EXATAMENTE um CNPJ nosso (0 ou 2+ = fica NULL, o admin filtra sem filial).
  // Mesma lógica do backfill de 31/07 que recuperou as ~220 notas sem filial.
  if (!empresaCnpjNota && textoDocumento) {
    const digitos = textoDocumento.replace(/\D/g, '');
    const reFilial = new RegExp(`(?:${RAIZES_GRUPO.join('|')})\\d{6}`, 'g');
    const nossos = [...new Set([...digitos.matchAll(reFilial)].map((m) => m[0]))];
    if (nossos.length === 1) empresaCnpjNota = nossos[0];
  }

  // --- política do fornecedor (Fase 1): categoria padrão classifica sozinha,
  // vencimento explícito do documento preenche o boleto, placa obrigatória
  // entra na regra do placa_ausente e estado bloqueado vira aviso na Central ---
  // Categoria explícita = o admin escolheu no formulário (a regra não sobrepõe)
  const categoriaExplicita = categoria !== null;
  // F3-12 (29/07): política, regras e frota são leituras INDEPENDENTES que
  // rodavam em série (3 idas ao banco viram 1 tempo de ida, em paralelo).
  // As regras ainda são reusadas mais abaixo no duplo-check anti-cascata —
  // antes eram CARREGADAS DUAS VEZES do banco.
  const [politica, regrasAtivas, frotaCadastrada] = await Promise.all([
    politicaDoFornecedor(c.env.DB, emitenteCnpj),
    carregarRegrasAtivas(c.env.DB),
    carregarFrota(c.env.DB),
  ]);
  if (!categoria && politica?.categoria_padrao) {
    categoria = politica.categoria_padrao;
  }
  if (!boletoVencimento && vencimentoDocumento) {
    boletoVencimento = vencimentoDocumento;
  }

  // --- EXCLUSIVIDADE rota de estoque × aprovador (0036) ---
  // Se o FORNECEDOR está marcado como "Estoque (fila compartilhada)" — ou o
  // admin marcou nesta nota —, a nota vai pra fila do estoque e NÃO leva
  // gestor. Sem isso a nota nascia com os DOIS (rota_estoque=1 + o gestor
  // sugerido pela UF): o estoque autorizava e a coluna Aprovador continuava
  // exibindo o gestor, como se ele tivesse decidido (bug relatado 28/07/2026 —
  // "parece que o Sassa está passando por cima do aprovador padrão").
  // O servidor decide pela política, não pelo que o navegador mandou.
  const rotaEstoqueFinal = querRotaEstoque || politica?.rota_estoque === 1;
  if (rotaEstoqueFinal) {
    gestorId = null;
    gestor = null;
    gestorEhManutencao = false;
  }

  // --- motor de regras (Fase 4): reavaliado AQUI no servidor (não confia no
  // preview do navegador). A primeira regra ativa que casa aplica as ações
  // não-conflitantes: categoria (se o admin não escolheu), vencimento
  // (documento > regra > prazo do fornecedor — o dVenc já entrou acima),
  // estoque (só LIGA) e, mais adiante, a AUTO-aprovação com os freios. O
  // aprovador da regra NÃO sobrepõe aqui: o gestor_id do corpo já veio do
  // preview (que reflete a regra) ou de escolha explícita do admin. ---
  const regraNota = escolherRegra(regrasAtivas, {
    cnpj14: normalizarCnpj(emitenteCnpj),
    categoria,
    valor,
    // Etapa 6: regra por palavra-chave lê a descrição (itens + info compl.)
    descricao: [...itensDescricoes, infoComplementar ?? ''].join(' '),
  });
  const acoesRegra: string[] = [];
  let estoquePorRegra = 0;
  if (regraNota) {
    if (regraNota.entao_categoria && !categoriaExplicita) {
      categoria = regraNota.entao_categoria;
      acoesRegra.push('categoria');
    }
    if (!boletoVencimento && regraNota.entao_vencimento_dias !== null && dataEmissao) {
      const v = somarDias(dataEmissao.slice(0, 10), regraNota.entao_vencimento_dias);
      if (v) {
        boletoVencimento = v;
        acoesRegra.push('vencimento');
      }
    }
    if (regraNota.entao_estoque === 1) {
      estoquePorRegra = 1;
      acoesRegra.push('estoque');
    }
  }

  // --- placa (Etapa A3): regex sobre itens + infCpl do XML ou texto do PDF,
  // PREFERINDO a que está na frota cadastrada (fonte da verdade); pra NFS-e, a
  // sugestão da IA (vinda da análise, validada de novo aqui) cobre grafias que a
  // regex não pega ---
  let placa = escolherPlacaComFrota([...itensDescricoes, infoComplementar, textoDocumento], frotaCadastrada);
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
  // "⚠ falta a placa": só em nota de MANUTENÇÃO (veículo) sem placa, e nunca
  // quando o fornecedor está dispensado (item 3 — "placa não obrigatória").
  // Nunca trava o cadastro nem a autorização — é só um aviso.
  const placaAusente = calcularPlacaAusente({
    temPlaca: placa !== null,
    gestorEhManutencao,
    placaDispensada: politica?.placa_dispensada === 1,
  });

  // Item 6 — resumo padrão do fornecedor: quando o cadastro tem um resumo
  // padrão, a nota nova já nasce com ele (o gestor vê esse texto). A IA em
  // background não sobrescreve (UPDATE ... WHERE resumo_ia IS NULL); o admin
  // ainda pode ajustar por nota (item 4). null = deixa a IA gerar.
  const resumoInicial = politica?.resumo_padrao?.trim() || null;

  // Itens/serviços com valor (Etapa B) — null quando não há (PDF, NFS-e manual)
  const itensJson = itens.length > 0 ? JSON.stringify(itens) : null;

  // Item 3 — CARIMBO DE PROVENIÊNCIA: por que a nota vai pra ESTA pessoa. O
  // servidor RECALCULA quem seria o sugerido e compara com o que o admin
  // mandou — em vez de confiar num campo do navegador. Bateu com alguma fonte
  // conhecida = aquele é o motivo; não bateu = escolha manual dele.
  let motivoRoteamento: MotivoRoteamento | null = null;
  let motivoRef: string | null = null;
  if (rotaEstoqueFinal) {
    motivoRoteamento = 'ROTA_ESTOQUE';
  } else if (gestorId) {
    const doFornecedor = await sugerirPorFornecedor(c.env.DB, emitenteCnpj);
    if (doFornecedor && doFornecedor === gestorId) {
      motivoRoteamento = 'PADRAO_FORNECEDOR';
    } else if (regraNota?.entao_gestor_id && regraNota.entao_gestor_id === gestorId) {
      motivoRoteamento = 'REGRA';
      motivoRef = regraNota.nome;
    } else if (!doFornecedor) {
      const filial = await buscarPossivelFilial(c.env.DB, emitenteCnpj);
      if (filial?.destinatario_id === gestorId) {
        motivoRoteamento = 'FILIAL';
        motivoRef = filial.cnpj ?? null;
      } else if ((await sugerirGestor(c.env.DB, ufEmitente)) === gestorId) {
        motivoRoteamento = 'POR_UF';
        motivoRef = ufEmitente ?? null;
      }
    }
    if (!motivoRoteamento) motivoRoteamento = 'MANUAL';
  }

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
         emitente_cmun, emitente_municipio, emitente_cep,
         valor, valor_bruto, natureza_operacao, data_emissao, arquivo_r2_key, boleto_r2_key,
         boleto_vencimento, boleto_valor, gestor_id, recorrente, recorrencia, categoria,
         snapshot_hash, snapshot_r2_key, snapshot_criado_em, placa, placas, placa_origem, placa_ausente,
         estoque, rota_estoque, itens_json, resumo_ia, empresa_cnpj,
         motivo_roteamento, motivo_roteamento_ref, classe, status, criada_em, atualizada_em
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'recebida', ?, ?)`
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
        emitenteCmun,
        emitenteMunicipio,
        emitenteCep,
        valor,
        valorBrutoNota,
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
        placa ? JSON.stringify([placa]) : null,
        placaOrigem,
        placaAusente,
        estoquePorRegra,
        rotaEstoqueFinal ? 1 : 0,
        itensJson,
        resumoInicial,
        empresaCnpjNota,
        motivoRoteamento,
        motivoRef,
        // Fase 3: classe vinda da política do fornecedor (fatura/guia), a menos
        // que o próprio documento se declare carga/agenciamento.
        classeForcada ?? classeValida(politica?.classe_padrao),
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

  // --- nota_itens (fundação do "O Olho" — controle de custo por item) ---
  // Só NF-e vinda de XML tem quantidade/preço unitário reais. Grava em tabela
  // paralela (o itens_json segue intacto). Falha aqui NÃO derruba o cadastro —
  // a nota já existe e a nota_itens pode ser reconstruída do snapshot depois.
  if (tipo === 'nfe' && itens.length > 0) {
    try {
      const inserirItens = itens.map((it, idx) =>
        stmtInserirNotaItem(c.env.DB, { notaId: id, emitenteCnpj, criadaEm: agora }, it, idx)
      );
      await c.env.DB.batch(inserirItens);
      // Etapa 7: atribui o item CANÔNICO (a mesma peça entre fornecedores) aos
      // itens recém-gravados. Determinístico; nunca derruba o cadastro.
      await atribuirCanonicosDeNotas(c.env.DB, [id]);
    } catch (erro) {
      console.error('nota_itens: falha ao gravar itens (nota já criada):', erro);
      // Monitor de gravação (0056): sem isto a nota ficava SEM itens em
      // silêncio e o custo por item furava até alguém desconfiar. criarAviso
      // nunca lança (try/catch interno) — a nota já existe, nada trava.
      await criarAviso(c.env.DB, {
        tipo: 'itens_nao_gravados',
        severidade: 'atencao',
        titulo: 'Itens da nota não entraram no histórico de custo',
        descricao:
          'A nota foi cadastrada normalmente, mas os itens não foram gravados no controle de custo. Rode "Reconstruir histórico" (área Custo → Itens) pra completar.',
        chave: `itens_nao_gravados:${id}`,
        payload: { nota_id: id },
      });
    }

    // Custo 2.0 (Fatia 2): defesa na entrada — aviso no sino quando um item veio
    // acima do preço padrão do próprio histórico. Background, nunca trava; só APONTA.
    const avisoPreco = Promise.all([
      gerarAvisoPrecoEntrada(c.env.DB, id).catch(() => false),
      gerarAvisoAcordadoFurado(c.env.DB, id).catch(() => false),
    ]);
    try {
      c.executionCtx.waitUntil(avisoPreco);
    } catch {
      void avisoPreco;
    }
  }

  // --- regra aplicada (Fase 4): auditoria + AUTO-aprovação com os freios ---
  let autoAprovada = false;
  if (regraNota) {
    // Freio 3: fica registrado QUAL regra agiu nesta nota (mesmo sem auto)
    await c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, ?, 'regra_aplicada', ?, ?, ?, ?)`
    )
      .bind(
        crypto.randomUUID(),
        id,
        JSON.stringify({ regra_id: regraNota.id, regra_nome: regraNota.nome, acoes: acoesRegra }),
        c.req.header('cf-connecting-ip') ?? null,
        c.req.header('user-agent') ?? null,
        agora
      )
      .run();

    // AUTO-aprovação: todos os freios precisam passar —
    //  1 teto duro da regra (podeAutoAprovar) · 2 opt-in da regra ·
    //  4 kill switch global LIGADO · e exceções de negócio: fornecedor
    //  bloqueado/inativo NUNCA auto-aprova; nota parecida com uma já RECUSADA
    //  (C3) também não (exceção é pra humano decidir).
    //
    //  Freios extras (revisão adversarial 09/07):
    //  a) O teto vale também pro BOLETO — a fila a pagar soma boleto_valor ??
    //     valor; sem isso, nota de R$500 com boleto digitado R$50.000 entraria
    //     na fila sem nenhum olho humano.
    //  b) DUPLO-CHECK anti-cascata: a mesma regra precisa casar TAMBÉM
    //     avaliando com a categoria da POLÍTICA do fornecedor (ignorando a do
    //     corpo). Sem isso, a regra A (reclassifica) no preview alimentava o
    //     form, e no cadastro a regra B (auto) casava com a categoria nova —
    //     auto-aprovação que o preview nunca mostrou. Conservador: se as duas
    //     avaliações divergem, NÃO auto-aprova (a nota fica pro humano).
    // F3-12: reusa as regras já carregadas (era uma 2ª ida idêntica ao banco)
    const regraCheck = escolherRegra(regrasAtivas, {
      cnpj14: normalizarCnpj(emitenteCnpj),
      categoria: politica?.categoria_padrao ?? null,
      valor,
      descricao: [...itensDescricoes, infoComplementar ?? ''].join(' '),
    });
    if (regraCheck?.id === regraNota.id) {
      autoAprovada = await autoAprovarSePermitido(c.env, {
        notaId: id,
        regra: regraNota,
        valor,
        boletoValor,
        emitenteCnpj,
        numero,
        politica,
        ip: c.req.header('cf-connecting-ip') ?? null,
        userAgent: c.req.header('user-agent') ?? null,
      });
    }
  }

  // Item 1 — JANELA DE ARREPENDIMENTO: se a janela estiver ligada e a nota
  // tiver destino claro, ela já entra AGENDADA (o cron manda quando vencer).
  // Nota auto-aprovada por regra não entra (já foi decidida).
  let enviarEm: string | null = null;
  if (!autoAprovada) {
    enviarEm = await agendarEnvioSeLigado(c.env.DB, {
      notaId: id,
      gestorId: rotaEstoqueFinal ? null : gestorId,
      rotaEstoque: rotaEstoqueFinal,
      emitenteCnpj,
    });
  }

  // Estado do fornecedor ANTES de memorizar (que cria o cadastro deste CNPJ) —
  // os avisos de filial/nome-parecido/divergência precisam saber se o CNPJ já
  // existia. Feito aqui, não no background, porque memorizarFornecedor logo
  // abaixo cria o fornecedor e apagaria esse sinal.
  let cnpjJaExistia = true;
  let possivelFilialCadastro: PossivelFilial | null = null;
  if (emitenteCnpj) {
    try {
      // F3-12: duas leituras independentes em paralelo (era em série)
      const [jaTem, filialCad] = await Promise.all([
        c.env.DB.prepare('SELECT id FROM fornecedores WHERE cnpj = ?').bind(emitenteCnpj).first(),
        buscarPossivelFilial(c.env.DB, emitenteCnpj),
      ]);
      cnpjJaExistia = jaTem !== null;
      possivelFilialCadastro = filialCad;
    } catch (erro) {
      console.error('Falha ao checar fornecedor pros avisos (ignorada):', erro);
    }
  }

  // "Aprende pelo CNPJ": memoriza o destinatário escolhido pra este fornecedor,
  // pra sugerir sozinho nas próximas notas dele. Não bloqueia o cadastro se falhar.
  try {
    await memorizarFornecedor(c.env.DB, emitenteCnpj, emitenteNome, gestorId, {
      cmun: emitenteCmun,
      municipio: emitenteMunicipio,
    });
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
    fornecedorBloqueado:
      politica?.estado === 'bloqueado' ? politica.apelido ?? politica.nome ?? '(sem nome)' : null,
  });
  try {
    c.executionCtx.waitUntil(avisosCadastro);
  } catch {
    void avisosCadastro;
  }

  // Custo 2.0 (Fatia 6): primeira nota deste CNPJ → aviso "fornecedor novo".
  const avisoNovoForn = gerarAvisoFornecedorNovo(c.env.DB, id).catch(() => false);
  try {
    c.executionCtx.waitUntil(avisoNovoForn);
  } catch {
    void avisoNovoForn;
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

  // DANFE (documento auxiliar) a partir do XML de NF-e — em background, não
  // trava a resposta nem a importação em lote. montarDanfeNFe devolve null
  // pra CT-e (o DACTE fica pra depois), então isso só age em NF-e.
  if (tipo === 'nfe' && xmlParaDanfe) {
    const gerarDanfe = gerarEGuardarDanfe(c.env, id, xmlParaDanfe).catch((erro) => {
      console.error('Geração do DANFE falhou (não bloqueia a nota):', erro);
      return null;
    });
    try {
      c.executionCtx.waitUntil(gerarDanfe);
    } catch {
      void gerarDanfe;
    }
  }

  const nota = await montarNotaDetalhe(c.env.DB, id);
  return c.json({ ok: true, nota, auto_aprovada: autoAprovada, enviar_em: enviarEm }, 201);
});

/**
 * Ordem "ORGANIZADA": dia de emissão (sem data no fim) > fornecedor (A-Z,
 * case-insensitive) > filial > entrada no sistema. É a ordem em que as notas
 * entram no PDF do "Baixar organizado" — o Guilherme IMPRIME nessa ordem e
 * confere a pilha nota por nota, então a TELA precisa seguir exatamente a mesma
 * sequência. Por isso esta constante é ÚNICA e usada pelos dois lugares
 * (listagem e lote-pdf): se divergirem, a conferência quebra em silêncio.
 *
 * O `n.id` no fim é desempate final: sem ele, duas notas com o mesmo
 * criada_em teriam ordem arbitrária — o que na listagem PAGINADA (LIMIT/OFFSET)
 * pode repetir ou pular uma linha entre páginas.
 */
/**
 * O que dá pra IMPRIMIR de uma nota (06/08/2026 — conserto do "sumiço" das
 * NFS-e). Era só `danfe_r2_key`, que existe apenas pra NF-e vinda de XML —
 * então TODA NFS-e ficava de fora do lote impresso E sumia da lista no modo
 * "ordem do PDF" (o Guilherme viu 13 de 27 notas do dia e achou que o robô
 * tinha perdido as outras 14). Agora vale também o documento PRÓPRIO em PDF
 * (o DANFSe que o robô baixa da Receita, ou o PDF que o admin subiu).
 */
const PDF_IMPRIMIVEL = `COALESCE(n.danfe_r2_key, CASE WHEN n.arquivo_r2_key LIKE '%.pdf' THEN n.arquivo_r2_key END)`;

const ORDEM_ORGANIZADA = `ORDER BY (substr(n.data_emissao, 1, 10) IS NULL), substr(n.data_emissao, 1, 10) ASC,
               n.emitente_nome COLLATE NOCASE ASC, n.empresa_cnpj ASC, n.criada_em ASC, n.id ASC`;

/**
 * Monta as condições de WHERE (com binds) a partir dos filtros da query, sobre
 * o alias `n` de notas. Compartilhado pela listagem (GET /) e pelo lote de PDF
 * (GET /lote-pdf) — assim os dois filtram EXATAMENTE igual. Valores sempre por
 * bind (nunca concatenados). Filtros: descartada, status, tipo, gestor_id,
 * empresa_cnpj (filial), fornecedor (CNPJ do emitente), data_de/data_ate
 * (por data de emissão, dia inclusivo) e busca (nome/número/chave).
 */
function montarFiltrosNotas(req: { query(nome: string): string | undefined }): {
  condicoes: string[];
  parametros: (string | number)[];
} {
  const condicoes: string[] = [];
  const parametros: (string | number)[] = [];

  // Descarte (0037): por padrão NÃO mostra descartadas; ?descartada=1 mostra só elas.
  condicoes.push('n.descartada = ?');
  parametros.push(req.query('descartada') === '1' ? 1 : 0);

  const status = req.query('status');
  if (status) { condicoes.push('n.status = ?'); parametros.push(status); }
  const tipo = req.query('tipo');
  if (tipo) { condicoes.push('n.tipo = ?'); parametros.push(tipo); }
  const gestorId = req.query('gestor_id');
  if (gestorId) { condicoes.push('n.gestor_id = ?'); parametros.push(gestorId); }

  // Filial (empresa tomadora) e fornecedor (emitente) — só dígitos do CNPJ.
  const empresa = req.query('empresa_cnpj');
  if (empresa) { condicoes.push('n.empresa_cnpj = ?'); parametros.push(empresa.replace(/\D/g, '')); }
  const fornecedor = req.query('fornecedor');
  if (fornecedor) { condicoes.push('n.emitente_cnpj = ?'); parametros.push(fornecedor.replace(/\D/g, '')); }

  // Período por data de emissão (AAAA-MM-DD), dia inclusivo nas duas pontas.
  const dataDe = req.query('data_de');
  if (dataDe) { condicoes.push('substr(n.data_emissao, 1, 10) >= ?'); parametros.push(dataDe); }
  const dataAte = req.query('data_ate');
  if (dataAte) { condicoes.push('substr(n.data_emissao, 1, 10) <= ?'); parametros.push(dataAte); }

  const busca = req.query('busca');
  if (busca) {
    const termo = `%${busca.toLowerCase()}%`;
    condicoes.push('(LOWER(n.emitente_nome) LIKE ? OR LOWER(n.numero) LIKE ? OR LOWER(n.chave_acesso) LIKE ?)');
    parametros.push(termo, termo, termo);
  }

  // ---- Filtros Detalhados (painel avançado da tela Notas) ----

  // Categoria da nota (manutenção, aluguel, estoque, ...). Nome canônico em
  // minúsculas, igual ao gravado; comparação NOCASE por garantia.
  const categoria = req.query('categoria');
  if (categoria) { condicoes.push('n.categoria = ? COLLATE NOCASE'); parametros.push(categoria); }

  // Período por data de ENTRADA no sistema (criada_em, UTC — dia inclusivo).
  const criadaDe = req.query('criada_de');
  if (criadaDe) { condicoes.push('substr(n.criada_em, 1, 10) >= ?'); parametros.push(criadaDe); }
  const criadaAte = req.query('criada_ate');
  if (criadaAte) { condicoes.push('substr(n.criada_em, 1, 10) <= ?'); parametros.push(criadaAte); }

  // Faixa de valor LÍQUIDO (n.valor está em centavos, inteiro).
  const valorMin = req.query('valor_min');
  if (valorMin && /^\d+$/.test(valorMin)) { condicoes.push('n.valor >= ?'); parametros.push(Number(valorMin)); }
  const valorMax = req.query('valor_max');
  if (valorMax && /^\d+$/.test(valorMax)) { condicoes.push('n.valor <= ?'); parametros.push(Number(valorMax)); }

  // "Sem placa": nota de manutenção sem placa (o mesmo flag do badge ⚠).
  if (req.query('sem_placa') === '1') { condicoes.push('n.placa_ausente = 1'); }

  // Placa específica: casa tanto a coluna antiga (n.placa) quanto a lista
  // canônica JSON (n.placas). Entrada normalizada (MAIÚSCULA, só letra/número).
  const placa = req.query('placa');
  if (placa) {
    const canon = placa.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (canon) {
      const termo = `%${canon}%`;
      condicoes.push('(UPPER(n.placa) LIKE ? OR UPPER(n.placas) LIKE ?)');
      parametros.push(termo, termo);
    }
  }

  // Marcadores (sim/não) — cada um só entra quando pedido explicitamente.
  // Classe do documento (Fase 3): nota fiscal, fatura de concessionária ou
  // guia de tributo. `classe` é NULL nas notas anteriores à 0074 — por isso o
  // COALESCE: sem ele, filtrar por 'nota' perderia todo o histórico.
  const classe = req.query('classe');
  if (classe) {
    if (classe === 'conta') {
      // atalho das CONTAS: tudo que não é nota fiscal de compra
      condicoes.push("COALESCE(n.classe, 'nota') <> 'nota'");
    } else {
      condicoes.push("COALESCE(n.classe, 'nota') = ?");
      parametros.push(classe);
    }
  }
  if (req.query('com_ressalva') === '1') { condicoes.push('n.ressalva IS NOT NULL'); }
  if (req.query('recorrente') === '1') { condicoes.push('n.recorrente = 1'); }
  if (req.query('com_retencao') === '1') { condicoes.push('n.valor_bruto IS NOT NULL'); }
  if (req.query('rota_estoque') === '1') { condicoes.push('n.rota_estoque = 1'); }
  if (req.query('pede_codigo') === '1') { condicoes.push('n.estoque = 1'); }

  // "Despesas Gerais": tudo que NÃO é de um caminhão específico da frota — nota
  // sem placa OU com placa que não está no cadastro de veículos. (NOT EXISTS já
  // cobre os dois: placa NULL nunca casa a subconsulta.) Roda sobre `notas n`
  // só, sem depender do JOIN da lista — vale no COUNT e na lista.
  if (req.query('despesas_gerais') === '1') {
    condicoes.push('NOT EXISTS (SELECT 1 FROM veiculos v WHERE v.placa = n.placa)');
  }

  return { condicoes, parametros };
}

/**
 * 9.3 — PADRÃO OBSERVADO (selo 🔵): quem, no histórico, decidiu a maioria das
 * notas de cada CNPJ. É o contraponto do padrão FORMAL
 * (`fornecedores.destinatario_id`, selo ✅): o sistema notou, mas ninguém
 * declarou — e é justamente o convite pra promover a padrão com um clique.
 *
 * Regra (conservadora, pra não fabricar selo em cima de coincidência): só
 * conta nota DECIDIDA (autorizada/recusada/paga), não descartada, com gestor;
 * o líder precisa de 2+ notas e mais que o segundo colocado (empate não vira
 * padrão observado). Uma consulta por bloco de 50 CNPJs (teto de parâmetros
 * do D1) — a página tem no máximo 100 linhas.
 */
export async function padroesObservados(
  db: D1Database,
  cnpjs: string[]
): Promise<Map<string, { gestor_id: string; gestor_nome: string | null; notas: number }>> {
  const mapa = new Map<string, { gestor_id: string; gestor_nome: string | null; notas: number }>();
  const unicos = [...new Set(cnpjs.filter((c): c is string => !!c))];
  if (unicos.length === 0) return mapa;

  const porCnpj = new Map<string, { gestor_id: string; gestor_nome: string | null; notas: number }[]>();
  for (let i = 0; i < unicos.length; i += 50) {
    const bloco = unicos.slice(i, i + 50);
    const { results } = await db
      .prepare(
        `SELECT n.emitente_cnpj AS cnpj, n.gestor_id, MAX(g.nome) AS gestor_nome, COUNT(*) AS notas
           FROM notas n LEFT JOIN gestores g ON g.id = n.gestor_id
          WHERE n.emitente_cnpj IN (${bloco.map(() => '?').join(',')})
            AND n.gestor_id IS NOT NULL AND n.descartada = 0
            AND n.status IN ('autorizada', 'recusada', 'enviada_financeiro')
          GROUP BY n.emitente_cnpj, n.gestor_id`
      )
      .bind(...bloco)
      .all<{ cnpj: string; gestor_id: string; gestor_nome: string | null; notas: number }>();
    for (const r of results ?? []) {
      const lista = porCnpj.get(r.cnpj) ?? [];
      lista.push({ gestor_id: r.gestor_id, gestor_nome: r.gestor_nome, notas: Number(r.notas) });
      porCnpj.set(r.cnpj, lista);
    }
  }

  for (const [cnpj, lista] of porCnpj) {
    const ordenada = [...lista].sort((a, b) => b.notas - a.notas);
    const lider = ordenada[0];
    const segundo = ordenada[1];
    if (!lider || lider.notas < 2) continue; // histórico curto demais
    if (segundo && segundo.notas >= lider.notas) continue; // empate não é padrão
    mapa.set(cnpj, lider);
  }
  return mapa;
}

// GET /api/notas — listagem com filtros; contadores ignoram os filtros
notasRouter.get('/', async (c) => {
  const { condicoes, parametros } = montarFiltrosNotas(c.req);

  // ?ordenar=organizado — a tela segue a MESMA sequência do PDF "Baixar
  // organizado" (dia > fornecedor > filial), pra conferir a pilha impressa
  // nota por nota.
  //
  // ⚠️ CONSERTO 06/08/2026: aqui havia `n.danfe_r2_key IS NOT NULL` pra a tela
  // bater 1:1 com o PDF. O efeito colateral foi grave — NFS-e não tem DANFE,
  // então TODA nota de serviço SUMIA da tela neste modo (04/08: apareciam 13
  // de 27, e parecia que o robô tinha perdido 14 notas). Nota que some é pior
  // que lista fora de compasso: agora NADA some, e a linha que não entra no
  // PDF vem marcada (`sai_no_pdf = 0`) pra conferência continuar honesta.
  const organizado = c.req.query('ordenar') === 'organizado';

  const where = condicoes.length > 0 ? `WHERE ${condicoes.join(' AND ')}` : '';

  // Paginação (Fase 1): parâmetros opcionais. Sem eles, comportamento antigo
  // (traz tudo) — preserva quem consome a rota sem paginar.
  const pag = lerPaginacao(c.req.query('pagina'), c.req.query('por_pagina'));

  // COUNT sem o JOIN de gestores — o WHERE só usa colunas de `n`, mais barato.
  const stmtTotal = c.env.DB.prepare(`SELECT COUNT(*) AS total FROM notas n ${where}`).bind(
    ...parametros
  );

  // A ordem sai da constante ORDEM_ORGANIZADA (linha 2414), COMPARTILHADA com o
  // "Baixar organizado". Escrever a cláusula uma segunda vez aqui — como a
  // união das duas versões chegou a fazer — colocaria a tela fora do compasso
  // do PDF sem ninguém perceber.
  const sqlLista = `SELECT n.id, n.tipo, n.numero, n.serie, n.emitente_nome, n.emitente_cnpj,
            n.uf_emitente, n.valor, n.status, n.data_emissao, n.criada_em,
            n.gestor_id, g.nome AS gestor_nome, n.boleto_vencimento,
            n.placa, n.placa_ausente, n.estoque, n.rota_estoque, n.garantia,
            n.decisao_origem, n.decidido_por, n.ressalva, n.empresa_cnpj, n.enviar_em,
            n.motivo_roteamento, n.motivo_roteamento_ref, n.classe,
            COALESCE(f.placa_dispensada, 0) AS fornecedor_placa_dispensada,
            COALESCE(f.rota_estoque, 0) AS fornecedor_rota_estoque,
            -- 9.2/9.3: o PADRÃO FORMAL do fornecedor (pro selo ✅ e pro 2º
            -- seletor da linha). fornecedor_id null = CNPJ ainda sem cadastro.
            f.id AS fornecedor_id,
            f.destinatario_id AS fornecedor_destinatario_id,
            gp.nome AS fornecedor_destinatario_nome,
            CASE WHEN n.placa IS NOT NULL AND n.placa != '' AND vv.placa IS NULL
                      AND EXISTS (SELECT 1 FROM veiculos)
                 THEN 1 ELSE 0 END AS placa_fora_frota,
            -- 06/08: a nota entra no "Baixar organizado"? (DANFE ou PDF próprio)
            CASE WHEN ${PDF_IMPRIMIVEL} IS NOT NULL THEN 1 ELSE 0 END AS sai_no_pdf
     FROM notas n
     LEFT JOIN gestores g ON g.id = n.gestor_id
     LEFT JOIN fornecedores f ON f.cnpj = n.emitente_cnpj
     LEFT JOIN gestores gp ON gp.id = f.destinatario_id
     LEFT JOIN veiculos vv ON vv.placa = n.placa
     ${where}
     ${organizado ? ORDEM_ORGANIZADA : 'ORDER BY n.criada_em DESC'}`;

  const stmtLista = pag.paginado
    ? c.env.DB.prepare(`${sqlLista} LIMIT ? OFFSET ?`).bind(...parametros, pag.porPagina, pag.offset)
    : c.env.DB.prepare(sqlLista).bind(...parametros);

  // Contadores sobre TODAS as notas (ignoram os filtros da listagem E a página)
  const stmtContadores = c.env.DB.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN status = 'enviada_gestor' THEN 1 ELSE 0 END), 0) AS aguardando_gestor,
       COALESCE(SUM(CASE WHEN status IN ('autorizada', 'enviada_financeiro') THEN 1 ELSE 0 END), 0) AS autorizadas,
       COALESCE(SUM(CASE WHEN status = 'autorizada' AND garantia = 0 THEN 1 ELSE 0 END), 0) AS a_pagar
     FROM notas WHERE descartada = 0`
  );

  // PERFORMANCE: total + lista + contadores numa viagem só ao banco (D1 nos EUA).
  const [totalRes, listaRes, contadoresRes] = await c.env.DB.batch([
    stmtTotal,
    stmtLista,
    stmtContadores,
  ]);
  const total = (totalRes.results[0] as { total: number } | undefined)?.total ?? 0;
  const results = listaRes.results as (LinhaNota & {
    fornecedor_placa_dispensada: number;
    fornecedor_rota_estoque: number;
    placa_fora_frota: number;
    sai_no_pdf: number;
    fornecedor_id: string | null;
    fornecedor_destinatario_id: string | null;
    fornecedor_destinatario_nome: string | null;
  })[];
  // 9.3: padrão OBSERVADO (selo 🔵) dos CNPJs desta página — uma consulta só,
  // depois da lista (precisa dos CNPJs que vieram).
  const observados = await padroesObservados(
    c.env.DB,
    results.map((n) => n.emitente_cnpj ?? '').filter(Boolean)
  );
  const contadores =
    (contadoresRes.results[0] as
      | { aguardando_gestor: number; autorizadas: number; a_pagar: number }
      | undefined) ?? null;

  return c.json({
    ok: true,
    notas: results.map((n) => ({
      ...paraResumo(n),
      // Item 3: pro admin ver "placa não obrigatória" no lugar de "⚠ sem placa"
      fornecedor_placa_dispensada: n.fornecedor_placa_dispensada === 1,
      // Frente 1: destino = Estoque quando a nota OU o fornecedor roteia pro estoque
      fornecedor_rota_estoque: n.fornecedor_rota_estoque === 1,
      // Placa achada mas fora da frota cadastrada (badge "confira" na lista)
      placa_fora_frota: n.placa_fora_frota === 1,
      // 06/08: a nota entra no "Baixar organizado"? (0 = aparece na lista com
      // "—" no lugar do número; antes ela sumia da tela, o que assustava)
      sai_no_pdf: n.sai_no_pdf,
      // Fase 3: 'nota' | 'fatura' (conta de consumo, sem aprovador) | 'guia'
      classe: (n as { classe?: string }).classe ?? 'nota',
      // Trilha A (achado B6): a filial dona da nota, visível na lista
      empresa_cnpj: (n as { empresa_cnpj?: string | null }).empresa_cnpj ?? null,
      // 9.2/9.3 — os dois padrões do fornecedor deste CNPJ:
      //   FORMAL (declarado, selo ✅) e OBSERVADO (histórico, selo 🔵).
      // fornecedor_id null = CNPJ sem cadastro (o 2º seletor cria na hora).
      fornecedor_id: n.fornecedor_id ?? null,
      fornecedor_destinatario_id: n.fornecedor_destinatario_id ?? null,
      fornecedor_destinatario_nome: n.fornecedor_destinatario_nome ?? null,
      historico_gestor_id: observados.get(n.emitente_cnpj ?? '')?.gestor_id ?? null,
      historico_gestor_nome: observados.get(n.emitente_cnpj ?? '')?.gestor_nome ?? null,
      historico_notas: observados.get(n.emitente_cnpj ?? '')?.notas ?? 0,
    })),
    contadores: contadores ?? { aguardando_gestor: 0, autorizadas: 0, a_pagar: 0 },
    paginacao: pag.paginado
      ? respostaPaginacao(pag.pagina, pag.porPagina, total)
      : paginacaoTudoNumaPagina(total),
  });
});

// GET /api/notas/filiais — as empresas (tomadoras) que EXISTEM nas notas, pro
// filtro de filial da tela Notas (Trilha A, achado B6: antes eram 3 CNPJs
// fixos no código e a operação tem 11 filiais — 8 eram infiltráveis).
notasRouter.get('/filiais', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT empresa_cnpj, COUNT(*) AS notas FROM notas
      WHERE empresa_cnpj IS NOT NULL
      GROUP BY empresa_cnpj ORDER BY notas DESC`
  ).all<{ empresa_cnpj: string; notas: number }>();
  return c.json({ ok: true, filiais: results ?? [] });
});

// Backfill do vencimento (Trilha A, achado B1): preenche boleto_vencimento das
// notas que entraram SEM ele (a importação automática jogava fora o dVenc do
// XML até 25/07/2026). Relê o snapshot XML do R2 e usa o vencimento declarado
// no documento. Idempotente (só toca quem está NULL); processa 40 por chamada
// com cursor — quem chama repete até terminar=true. Exposto em DUAS portas:
// POST /api/notas/backfill-vencimentos (sessão admin) e
// POST /api/importar/backfill-vencimentos (X-API-Key — reparo dos dados que a
// própria importação deixou de gravar, mesmo domínio de confiança).
export async function backfillVencimentos(
  env: { DB: D1Database; STORAGE: R2Bucket },
  cursor: string | null,
  ip: string | null
): Promise<{ processadas: number; preenchidas: number; terminar: boolean; cursor: string | null }> {
  const candidatas = await env.DB.prepare(
    `SELECT id, criada_em, snapshot_r2_key FROM notas
      WHERE boleto_vencimento IS NULL AND snapshot_r2_key IS NOT NULL
        AND tipo = 'nfe' AND (? IS NULL OR criada_em < ?)
      ORDER BY criada_em DESC LIMIT 40`
  )
    .bind(cursor, cursor)
    .all<{ id: string; criada_em: string; snapshot_r2_key: string }>();

  const linhas = candidatas.results ?? [];
  let preenchidas = 0;
  const agora = new Date().toISOString();
  for (const n of linhas) {
    try {
      const obj = await env.STORAGE.get(n.snapshot_r2_key);
      if (!obj) continue;
      const resultado = parseDocumentoFiscal(await obj.text());
      const venc = resultado.ok ? resultado.dados.vencimento : null;
      if (!venc) continue; // NF-e sem duplicata no XML — nada a preencher
      await env.DB.batch([
        env.DB.prepare(
          `UPDATE notas SET boleto_vencimento = ?, atualizada_em = ? WHERE id = ? AND boleto_vencimento IS NULL`
        ).bind(venc, agora, n.id),
        env.DB.prepare(
          `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
           VALUES (?, ?, 'nota_editada', ?, ?, ?, ?)`
        ).bind(
          crypto.randomUUID(),
          n.id,
          JSON.stringify({
            antes: { boleto_vencimento: null },
            depois: { boleto_vencimento: venc },
            origem: 'backfill-xml',
          }),
          ip,
          'backfill-vencimentos',
          agora
        ),
      ]);
      preenchidas++;
    } catch (erro) {
      console.error('backfill-vencimentos: falha numa nota (segue nas outras):', erro);
    }
  }

  return {
    processadas: linhas.length,
    preenchidas,
    terminar: linhas.length < 40,
    cursor: linhas.length > 0 ? linhas[linhas.length - 1].criada_em : null,
  };
}

notasRouter.post('/backfill-vencimentos', async (c) => {
  const r = await backfillVencimentos(
    c.env,
    c.req.query('cursor') ?? null,
    c.req.header('cf-connecting-ip') ?? null
  );
  return c.json({ ok: true, ...r });
});

// GET /api/notas/lote-pdf — junta os PDF (DANFE/DANFSe) das notas filtradas num
// PDF ÚNICO. Ordem padrão: a MESMA da lista (criada_em DESC). Com
// ?ordenar=organizado: agrupa por DIA (emissão) > FORNECEDOR > FILIAL (só muda a
// ORDEM em que as notas entram no arquivo — SEM página separadora) e o BOLETO
// da nota (quando existe em PDF) entra LOGO ATRÁS dela (30/07, pedido do
// Guilherme — imprimir a conferência já com nota + boleto juntos). Usa os
// MESMOS filtros da listagem. Só entram notas com PDF — que desde 06/08/2026
// inclui o documento PRÓPRIO em PDF (DANFSe da NFS-e), não só o DANFE gerado
// de XML: antes, nenhuma nota de serviço saía impressa.
notasRouter.get('/lote-pdf', async (c) => {
  const { condicoes, parametros } = montarFiltrosNotas(c.req);
  condicoes.push(`${PDF_IMPRIMIVEL} IS NOT NULL`);
  const where = `WHERE ${condicoes.join(' AND ')}`;
  // Teto de segurança (memória do Worker). Era 80; subiu pra 200 em 24/07/2026
  // (pedido do Guilherme) — comprovado em teste de carga local com 200 DANFEs.
  const MAX = 200;

  // Opção (NÃO é padrão): organizar por dia > fornecedor > filial.
  const organizado = c.req.query('ordenar') === 'organizado';
  const ordem = organizado ? ORDEM_ORGANIZADA : `ORDER BY n.criada_em DESC`;

  const { results } = await c.env.DB.prepare(
    `SELECT n.id, ${PDF_IMPRIMIVEL} AS pdf_key, n.boleto_r2_key, n.emitente_cnpj
     FROM notas n ${where} ${ordem} LIMIT ${MAX + 1}`
  )
    .bind(...parametros)
    .all<{
      id: string;
      pdf_key: string;
      boleto_r2_key: string | null;
      emitente_cnpj: string | null;
    }>();

  if (results.length === 0) {
    return c.json({ ok: false, erro: 'Nenhuma nota com PDF no filtro escolhido.' }, 404);
  }
  if (results.length > MAX) {
    return c.json(
      { ok: false, erro: `O lote passou de ${MAX} notas. Estreite o filtro (período menor, um fornecedor ou uma filial).` },
      400
    );
  }

  // Junta os PDF: carrega um por vez e copia as páginas pro documento de saída.
  const saida = await PDFDocument.create();
  let incluidas = 0;

  /** Copia as páginas de um PDF do R2 pro documento de saída (tolerante:
   *  arquivo ausente/corrompido só é pulado, nunca derruba o lote). */
  async function anexarPdfDoR2(chave: string): Promise<boolean> {
    const obj = await c.env.STORAGE.get(chave);
    if (!obj) return false;
    try {
      const src = await PDFDocument.load(await obj.arrayBuffer());
      const paginas = await saida.copyPages(src, src.getPageIndices());
      paginas.forEach((p) => saida.addPage(p));
      return true;
    } catch {
      return false; // corrompido/não-PDF (ex.: boleto em imagem): pula
    }
  }

  // ------------------------------------------------------------------
  // O QUE MAIS ENTRA NA PILHA (07/08/2026, pedido do Guilherme)
  //
  // A pilha impressa tem que sair com TUDO daquele fornecedor junto, na ordem
  // em que se confere: a nota, a ordem de serviço dela, o boleto dela — e, no
  // fim do bloco do fornecedor, o boleto que o sistema NÃO conseguiu casar com
  // nota nenhuma ("se não conseguir, paciência"), mas que é dele.
  //
  // ⚠️ A TRAVA: só boleto com a Barbieri como PAGADORA. O boletos@ é ~90%
  // recibo operacional — vale, comprovante de descarga, acerto de motorista.
  // Nada disso pode ir parar na pilha de contas a pagar. Por isso o boleto
  // solto só entra se (a) foi LIDO como boleto (tem valor e CNPJ), (b) está
  // esperando nota — não descartado —, e (c) a IA não o classificou como
  // comprovante/OS/outro. Guia de tributo também fica fora: ela não é do
  // fornecedor, é do fisco.
  // ------------------------------------------------------------------
  const osPorNota = new Map<string, string[]>();
  const soltosPorCnpj = new Map<string, string[]>();

  if (organizado) {
    const ids = results.map((n) => n.id);
    // Blocos de 50 pelo teto de parâmetros do D1 (a lição dos 100+ itens).
    for (let i = 0; i < ids.length; i += 50) {
      const bloco = ids.slice(i, i + 50);
      const { results: anexos } = await c.env.DB.prepare(
        `SELECT nota_id, r2_key FROM nota_anexos
          WHERE tipo = 'os' AND r2_key IS NOT NULL
            AND nota_id IN (${bloco.map(() => '?').join(',')})
          ORDER BY criado_em`
      )
        .bind(...bloco)
        .all<{ nota_id: string; r2_key: string }>();
      for (const a of anexos ?? []) {
        const lista = osPorNota.get(a.nota_id) ?? [];
        lista.push(a.r2_key);
        osPorNota.set(a.nota_id, lista);
      }
    }

    const cnpjs = [...new Set(results.map((n) => n.emitente_cnpj).filter((x): x is string => !!x))];
    for (let i = 0; i < cnpjs.length; i += 50) {
      const bloco = cnpjs.slice(i, i + 50);
      const { results: soltos } = await c.env.DB.prepare(
        `SELECT cnpj_beneficiario AS cnpj, r2_key
           FROM email_anexos
          WHERE resultado LIKE 'pendente%'
            AND r2_key IS NOT NULL
            AND LOWER(nome) LIKE '%.pdf'
            AND valor_centavos IS NOT NULL
            AND valor_centavos BETWEEN 1 AND ?
            AND NOT (COALESCE(classe_sugerida, '') IN ('comprovante','os','outro') AND COALESCE(confianca, 0) >= 85)
            AND cnpj_beneficiario IN (${bloco.map(() => '?').join(',')})
          ORDER BY criado_em`
      )
        .bind(VALOR_MAXIMO_PLAUSIVEL, ...bloco)
        .all<{ cnpj: string; r2_key: string }>();
      for (const s of soltos ?? []) {
        const lista = soltosPorCnpj.get(s.cnpj) ?? [];
        lista.push(s.r2_key);
        soltosPorCnpj.set(s.cnpj, lista);
      }
    }
  }

  for (let i = 0; i < results.length; i++) {
    const n = results[i];
    // pdf_key = DANFE gerado do XML OU o documento próprio em PDF (DANFSe).
    if (await anexarPdfDoR2(n.pdf_key)) incluidas++;

    if (organizado) {
      // ordem de serviço da nota, logo atrás dela
      for (const chave of osPorNota.get(n.id) ?? []) await anexarPdfDoR2(chave);
      // e o boleto dela
      if (n.boleto_r2_key) await anexarPdfDoR2(n.boleto_r2_key);

      // Última nota DESTE fornecedor no arquivo? Então fecha o bloco dele com
      // os boletos que sobraram sem casar. (Fecha no fim de tudo, não a cada
      // dia: o mesmo fornecedor pode aparecer em vários dias, e o boleto solto
      // não tem data de nota pra seguir.)
      const cnpj = n.emitente_cnpj;
      if (cnpj && soltosPorCnpj.has(cnpj)) {
        const ehUltimaDele = !results.slice(i + 1).some((o) => o.emitente_cnpj === cnpj);
        if (ehUltimaDele) {
          for (const chave of soltosPorCnpj.get(cnpj) ?? []) await anexarPdfDoR2(chave);
          soltosPorCnpj.delete(cnpj);
        }
      }
    }
  }
  if (incluidas === 0) {
    return c.json({ ok: false, erro: 'Não consegui ler nenhum PDF do lote.' }, 500);
  }

  const bytes = await saida.save();
  const sufixo = organizado ? 'organizado' : new Date().toISOString().slice(0, 10);
  const nomeArquivo = `notas-lote-${sufixo}.pdf`;
  return new Response(bytes, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${nomeArquivo}"`,
    },
  });
});

// (A rota GET /api/notas/a-pagar — Etapa 3 — foi REMOVIDA no B4 do plano Mesa,
// achado B8 da análise crítica de 25/07/2026: nenhuma tela a consumia desde que
// Autorizados substituiu a antiga "A pagar", e a fila de vencimentos agora vive
// no bloco 3 do GET /api/mesa.)

// GET /api/notas/autorizacoes — histórico de DECISÕES (tela "Autorizados").
// Lista a decisão MAIS RECENTE de cada nota (autorizada/recusada), com quem
// decidiu, quando, o que (ressalva/observação/motivo/código/placa). Filtros:
// ?autorizador= &de= &ate= (data BR) &decisao=autorizada|com_ressalva|recusada.
// Registrada ANTES de /:id pra rota estática ter prioridade.
notasRouter.get('/autorizacoes', async (c) => {
  // Autorizador derivado: o nome gravado no evento (admin/estoque/página do
  // aprovador gravam `por`) OU, quando foi o gestor pelo magic link (evento sem
  // `por`), o nome do gestor da nota.
  const autorizadorExpr = `COALESCE(json_extract(e.detalhes, '$.por'), g.nome)`;
  // Só a decisão mais recente de cada nota (ignora reaberturas antigas).
  const ehUltima = `e.criado_em = (
      SELECT MAX(e2.criado_em) FROM eventos_auditoria e2
      WHERE e2.nota_id = e.nota_id AND e2.tipo_evento IN ('autorizada','recusada'))`;

  const cond: string[] = [`e.tipo_evento IN ('autorizada','recusada')`, ehUltima];
  const params: (string | number)[] = [];

  const autorizadorFiltro = c.req.query('autorizador');
  if (autorizadorFiltro) {
    cond.push(`${autorizadorExpr} = ?`);
    params.push(autorizadorFiltro);
  }
  // Data no fuso do Brasil (criado_em é UTC — sem o -3h a decisão das 22h
  // cairia no dia seguinte).
  const dataExpr = `strftime('%Y-%m-%d', e.criado_em, '-3 hours')`;
  const de = c.req.query('de');
  if (de) {
    cond.push(`${dataExpr} >= ?`);
    params.push(de);
  }
  const ate = c.req.query('ate');
  if (ate) {
    cond.push(`${dataExpr} <= ?`);
    params.push(ate);
  }
  const decisao = c.req.query('decisao');
  if (decisao === 'recusada') cond.push(`e.tipo_evento = 'recusada'`);
  else if (decisao === 'autorizada') cond.push(`e.tipo_evento = 'autorizada' AND n.ressalva IS NULL`);
  else if (decisao === 'com_ressalva')
    cond.push(`e.tipo_evento = 'autorizada' AND n.ressalva IS NOT NULL`);

  const where = `WHERE ${cond.join(' AND ')}`;
  const base = `FROM eventos_auditoria e
     JOIN notas n ON n.id = e.nota_id
     LEFT JOIN gestores g ON g.id = n.gestor_id
     ${where}`;

  const pag = lerPaginacao(c.req.query('pagina'), c.req.query('por_pagina'));

  const stmtTotal = c.env.DB.prepare(`SELECT COUNT(*) AS total ${base}`).bind(...params);

  const sqlLista = `SELECT e.nota_id, e.tipo_evento, e.criado_em, e.detalhes,
            n.numero, n.emitente_nome, n.valor, n.tipo, n.status, n.ressalva,
            n.motivo_recusa, n.codigos_itens, n.placa, n.placas,
            ${autorizadorExpr} AS autorizador
     ${base}
     ORDER BY e.criado_em DESC`;
  const stmtLista = pag.paginado
    ? c.env.DB.prepare(`${sqlLista} LIMIT ? OFFSET ?`).bind(...params, pag.porPagina, pag.offset)
    : c.env.DB.prepare(sqlLista).bind(...params);

  // Lista de autorizadores DISTINTOS (pro filtro), sem os filtros aplicados.
  const stmtAutorizadores = c.env.DB.prepare(
    `SELECT DISTINCT ${autorizadorExpr} AS autorizador
     FROM eventos_auditoria e
     JOIN notas n ON n.id = e.nota_id
     LEFT JOIN gestores g ON g.id = n.gestor_id
     WHERE e.tipo_evento IN ('autorizada','recusada') AND ${ehUltima}
     ORDER BY autorizador`
  );

  const [totalRes, listaRes, autoresRes] = await c.env.DB.batch([
    stmtTotal,
    stmtLista,
    stmtAutorizadores,
  ]);
  const total = (totalRes.results[0] as { total: number } | undefined)?.total ?? 0;
  const linhas = listaRes.results as {
    nota_id: string;
    tipo_evento: string;
    criado_em: string;
    detalhes: string | null;
    numero: string | null;
    emitente_nome: string | null;
    valor: number | null;
    tipo: string;
    status: string;
    ressalva: string | null;
    motivo_recusa: string | null;
    codigos_itens: string | null;
    placa: string | null;
    placas: string | null;
    autorizador: string | null;
  }[];

  const decisoes = linhas.map((l) => {
    const det = (parseDetalhes(l.detalhes) ?? {}) as Record<string, unknown>;
    const tipoDecisao =
      l.tipo_evento === 'recusada' ? 'recusada' : l.ressalva ? 'com_ressalva' : 'autorizada';
    return {
      nota_id: l.nota_id,
      numero: l.numero,
      emitente_nome: l.emitente_nome,
      valor: l.valor,
      tipo: l.tipo,
      status: l.status,
      decisao: tipoDecisao,
      autorizador: l.autorizador ?? '—',
      origem: typeof det.origem === 'string' ? det.origem : null,
      quando: l.criado_em,
      observacao: typeof det.observacao === 'string' ? det.observacao : null,
      ressalva: l.ressalva,
      motivo: l.motivo_recusa ?? (typeof det.motivo === 'string' ? det.motivo : null),
      placas: lerPlacas(l.placas, l.placa),
      codigos: parseDetalhes(l.codigos_itens),
    };
  });

  const autorizadores = (autoresRes.results as { autorizador: string | null }[])
    .map((a) => a.autorizador)
    .filter((a): a is string => !!a);

  return c.json({
    ok: true,
    decisoes,
    autorizadores,
    paginacao: pag.paginado
      ? respostaPaginacao(pag.pagina, pag.porPagina, total)
      : paginacaoTudoNumaPagina(total),
  });
});

// GET /api/notas/recorrentes — contas marcadas como recorrentes, com o
// PRÓXIMO vencimento projetado a partir do vencimento base + periodicidade.
// Registrada ANTES de /:id pra rota estática ter prioridade.
notasRouter.get('/recorrentes', async (c) => {
  const hoje = new Date().toISOString().slice(0, 10);

  const { results } = await c.env.DB.prepare(
    `SELECT n.id, n.tipo, n.emitente_nome, n.categoria, n.recorrencia,
            n.valor, n.boleto_valor, n.boleto_vencimento, n.boleto_r2_key,
            g.nome AS gestor_nome,
            a.dias_antes, a.repeticoes, a.proximo_vencimento AS venc_manual, a.programado
     FROM notas n
     LEFT JOIN gestores g ON g.id = n.gestor_id
     LEFT JOIN conta_recorrente_alerta a ON a.nota_id = n.id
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
    dias_antes: number | null;
    repeticoes: number | null;
    venc_manual: string | null;
    programado: number | null;
  }>();

  const contas = results.map((n) => {
    // vencimento do próximo mês escolhido à mão tem prioridade; senão projeta
    const proximo =
      n.venc_manual ??
      (n.boleto_vencimento ? proximoVencimento(n.boleto_vencimento, n.recorrencia, hoje) : null);
    return {
      ...n,
      proximo_vencimento: proximo,
      // config de alerta (null quando nunca configurada)
      alerta: n.dias_antes != null
        ? {
            dias_antes: n.dias_antes,
            repeticoes: n.repeticoes ?? 1,
            proximo_vencimento_manual: n.venc_manual,
            programado: n.programado === 1,
          }
        : null,
    };
  });
  // Ordena pelos vencimentos mais próximos (sem vencimento no fim)
  contas.sort((x, y) => {
    if (!x.proximo_vencimento) return 1;
    if (!y.proximo_vencimento) return -1;
    return x.proximo_vencimento < y.proximo_vencimento ? -1 : 1;
  });

  return c.json({ ok: true, contas });
});

// PUT /api/notas/:id/alerta-recorrente — configura o lembrete no sino de uma
// conta recorrente. { dias_antes, repeticoes, proximo_vencimento?, programado? }.
// Registrada ANTES de /:id.
notasRouter.put('/:id/alerta-recorrente', async (c) => {
  const id = c.req.param('id');
  let corpo: {
    dias_antes?: unknown;
    repeticoes?: unknown;
    proximo_vencimento?: unknown;
    programado?: unknown;
  };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  const nota = await c.env.DB.prepare('SELECT id, recorrente FROM notas WHERE id = ?')
    .bind(id)
    .first<{ id: string; recorrente: number }>();
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada.' }, 404);
  if (nota.recorrente !== 1) {
    return c.json({ ok: false, erro: 'Só conta recorrente tem alerta de vencimento.' }, 400);
  }

  const diasAntes = Number(corpo.dias_antes);
  if (!Number.isInteger(diasAntes) || diasAntes < 0 || diasAntes > 60) {
    return c.json({ ok: false, erro: 'Dias antes deve ser um número de 0 a 60.' }, 400);
  }
  const repeticoes = Number(corpo.repeticoes);
  if (!Number.isInteger(repeticoes) || repeticoes < 1 || repeticoes > 30) {
    return c.json({ ok: false, erro: 'Repetições deve ser um número de 1 a 30.' }, 400);
  }
  let vencManual: string | null = null;
  if (corpo.proximo_vencimento != null && corpo.proximo_vencimento !== '') {
    if (typeof corpo.proximo_vencimento !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(corpo.proximo_vencimento)) {
      return c.json({ ok: false, erro: 'Vencimento do próximo mês inválido (AAAA-MM-DD).' }, 400);
    }
    vencManual = corpo.proximo_vencimento;
  }
  const programado = corpo.programado === true ? 1 : 0;

  const agora = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO conta_recorrente_alerta (nota_id, dias_antes, repeticoes, proximo_vencimento, programado, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(nota_id) DO UPDATE SET
       dias_antes = excluded.dias_antes,
       repeticoes = excluded.repeticoes,
       proximo_vencimento = excluded.proximo_vencimento,
       programado = excluded.programado,
       atualizado_em = excluded.atualizado_em`
  )
    .bind(id, diasAntes, repeticoes, vencManual, programado, agora, agora)
    .run();

  // Quando marca "programado", tira da frente qualquer aviso ainda aberto dela
  if (programado === 1) {
    await c.env.DB.prepare(
      `UPDATE avisos SET status = 'ignorado', lido = 1, atualizado_em = ?
       WHERE tipo = 'conta_recorrente' AND status = 'aberto'
         AND chave LIKE ?`
    )
      .bind(agora, `conta_recorrente:${id}:%`)
      .run();
  }

  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, ?, 'alerta_recorrente_config', ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      id,
      JSON.stringify({ dias_antes: diasAntes, repeticoes, proximo_vencimento: vencManual, programado: programado === 1 }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    )
    .run();

  return c.json({ ok: true });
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
      { ok: false, erro: 'Só notas autorizadas podem ser marcadas como pagas.' },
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
      { ok: false, erro: 'Esta nota não está marcada como paga.' },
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

// POST /api/notas/:id/autorizar-admin — { observacao? } — o ADMIN autoriza a
// nota ele mesmo, quando já tem ciência do serviço (Fase 3). Vale de recebida/
// enviada_gestor/recusada; a nota entra na fila a pagar como qualquer
// autorizada. Fica registrado como origem 'admin' (distinto da aprovação do
// gestor pelo link). Invalida tokens ativos — a decisão já foi tomada, o link
// não deve mais permitir que o gestor responda também.
notasRouter.post('/:id/autorizar-admin', async (c) => {
  const id = c.req.param('id');
  const usuario = c.get('usuario');
  let corpo: { observacao?: unknown } = {};
  try {
    corpo = await c.req.json();
  } catch {
    // corpo vazio é aceito — a observação é opcional
  }
  const observacao =
    typeof corpo.observacao === 'string' && corpo.observacao.trim() !== ''
      ? corpo.observacao.trim().slice(0, 500)
      : null;
  const agora = new Date().toISOString();

  // Transição atômica: só autoriza se ainda não foi decidida/paga.
  // DE PROPÓSITO NÃO mexe em respondida_em nem ressalva:
  //  - respondida_em ficaria atribuído ao GESTOR na tela Desempenho/SLA (o
  //    tempo do link até agora), fingindo que o gestor demorou — mas quem
  //    decidiu foi o admin. Deixando null, o SLA (que filtra
  //    respondida_em IS NOT NULL) simplesmente ignora esta nota (correto).
  //  - ressalva é "observação DO GESTOR" (aciona selo + penaliza o score do
  //    fornecedor). A observação do admin vai só pra AUDITORIA abaixo.
  const resultado = await c.env.DB.prepare(
    `UPDATE notas SET status = 'autorizada', motivo_recusa = NULL, decisao_origem = 'admin',
            decidido_por = ?, atualizada_em = ?
      WHERE id = ? AND status IN ('recebida', 'enviada_gestor', 'recusada')`
  )
    .bind(usuario.nome, agora, id)
    .run();
  if (resultado.meta.changes !== 1) {
    const existe = await c.env.DB.prepare('SELECT status FROM notas WHERE id = ?')
      .bind(id)
      .first<{ status: string }>();
    if (!existe) return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);
    return c.json(
      { ok: false, erro: 'Esta nota já foi autorizada ou paga.' },
      409
    );
  }

  const detalhes: Record<string, unknown> = { origem: 'admin', por: usuario.nome };
  if (observacao) detalhes.observacao = observacao;
  await c.env.DB.batch([
    // A decisão foi tomada — mata qualquer link ativo do gestor
    c.env.DB.prepare(`UPDATE tokens SET status = 'invalidado' WHERE nota_id = ? AND status = 'ativo'`).bind(id),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, ?, 'autorizada', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      id,
      JSON.stringify(detalhes),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);

  return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
});

// POST /api/notas/:id/conferir — { observacao? } — o fluxo das CONTAS (Fase 3).
//
// Conta de luz/telefone/água e guia de tributo NÃO têm aprovador: ninguém
// "autoriza" a conta de energia — ela chega, alguém CONFERE o valor e paga. Por
// isso esta rota só vale pra classe fatura/guia; nota fiscal de compra continua
// no fluxo de aprovação (use autorizar-admin se quiser assumir a decisão).
//
// Mecanicamente é a mesma transição atômica do autorizar-admin (e pela mesma
// razão NÃO grava respondida_em/ressalva: SLA e score medem o gestor, não
// quem conferiu). O que muda é o REGISTRO: origem 'conferida', pra a trilha
// dizer a verdade sobre o que aconteceu.
notasRouter.post('/:id/conferir', async (c) => {
  const id = c.req.param('id');
  const usuario = c.get('usuario');
  let corpo: { observacao?: unknown } = {};
  try {
    corpo = await c.req.json();
  } catch {
    // corpo vazio é aceito — a observação é opcional
  }
  const observacao =
    typeof corpo.observacao === 'string' && corpo.observacao.trim() !== ''
      ? corpo.observacao.trim().slice(0, 500)
      : null;
  const agora = new Date().toISOString();

  const nota = await c.env.DB.prepare('SELECT status, classe FROM notas WHERE id = ?')
    .bind(id)
    .first<{ status: string; classe: string | null }>();
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);
  if ((nota.classe ?? 'nota') === 'nota') {
    return c.json(
      {
        ok: false,
        erro: 'Conferir vale só para fatura e guia de tributo. Esta é uma nota fiscal — ela passa pelo aprovador.',
      },
      400
    );
  }

  const resultado = await c.env.DB.prepare(
    `UPDATE notas SET status = 'autorizada', motivo_recusa = NULL, decisao_origem = 'conferida',
            decidido_por = ?, atualizada_em = ?
      WHERE id = ? AND status IN ('recebida', 'enviada_gestor', 'recusada')`
  )
    .bind(usuario.nome, agora, id)
    .run();
  if (resultado.meta.changes !== 1) {
    return c.json({ ok: false, erro: 'Esta conta já foi conferida ou paga.' }, 409);
  }

  const detalhes: Record<string, unknown> = { origem: 'conferida', por: usuario.nome };
  if (observacao) detalhes.observacao = observacao;
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE tokens SET status = 'invalidado' WHERE nota_id = ? AND status = 'ativo'`).bind(id),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, ?, 'autorizada', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      id,
      JSON.stringify(detalhes),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);

  return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
});

// POST /api/notas/:id/reabrir — desfaz uma DECISÃO (autorizada/recusada) e volta
// a nota pra 'recebida', pra corrigir/reenviar (Fase 3). Reversível e auditado.
// Bloqueado se já foi ao financeiro (desfaça isso antes) ou se está numa guia de
// pagamento ATIVA (a guia congelou o valor — reabrir e editar deixaria a guia
// mentindo; mesma proteção da exclusão). Invalida tokens ativos.
notasRouter.post('/:id/reabrir', async (c) => {
  const id = c.req.param('id');
  const nota = await c.env.DB.prepare('SELECT id, status FROM notas WHERE id = ?')
    .bind(id)
    .first<{ id: string; status: string }>();
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);
  if (nota.status === 'enviada_financeiro') {
    return c.json(
      { ok: false, erro: 'Esta nota já está marcada como paga — desfaça o pagamento antes de reabrir.' },
      400
    );
  }
  if (nota.status !== 'autorizada') {
    return c.json(
      { ok: false, erro: 'Só dá pra reabrir uma nota já autorizada. (Recusada já dá pra editar e reenviar direto.)' },
      400
    );
  }
  const guiaAtiva = await c.env.DB.prepare(
    `SELECT g.numero FROM guia_notas gn JOIN guias_pagamento g ON g.id = gn.guia_id
      WHERE gn.nota_id = ? AND g.status = 'ativa' LIMIT 1`
  )
    .bind(id)
    .first<{ numero: string }>();
  if (guiaAtiva) {
    return c.json(
      { ok: false, erro: `Esta nota está na guia de pagamento ${guiaAtiva.numero}. Gere a guia de novo sem ela antes de reabrir.` },
      400
    );
  }

  const agora = new Date().toISOString();
  // Transição atômica: o WHERE status='autorizada' fecha a corrida (ex.: alguém
  // envia ao financeiro no mesmo instante). Limpa a decisão anterior.
  const resultado = await c.env.DB.prepare(
    `UPDATE notas SET status = 'recebida', motivo_recusa = NULL, ressalva = NULL, respondida_em = NULL,
            decisao_origem = NULL, decidido_por = NULL, atualizada_em = ?
      WHERE id = ? AND status = 'autorizada'`
  )
    .bind(agora, id)
    .run();
  if (resultado.meta.changes !== 1) {
    return c.json(
      { ok: false, erro: 'A nota mudou de situação enquanto você reabria. Recarregue a página.' },
      409
    );
  }

  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE tokens SET status = 'invalidado' WHERE nota_id = ? AND status = 'ativo'`).bind(id),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, ?, 'nota_reaberta', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      id,
      JSON.stringify({ status_anterior: nota.status }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);

  return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
});

// POST /api/notas/:id/descartar-fornecedor — marca o FORNECEDOR desta nota pra
// "descartar na importação" (as próximas dele entram arquivadas) e arquiva esta
// nota + as outras pendentes (status recebida, não descartadas) do mesmo CNPJ.
// Nada é apagado — dá pra recuperar depois. (Descarte por fornecedor, 0037.)
notasRouter.post('/:id/descartar-fornecedor', async (c) => {
  const id = c.req.param('id');
  const nota = await c.env.DB.prepare('SELECT id, emitente_cnpj FROM notas WHERE id = ?')
    .bind(id)
    .first<{ id: string; emitente_cnpj: string | null }>();
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);

  const cnpj = normalizarCnpj(nota.emitente_cnpj);
  const agora = new Date().toISOString();

  // Marca o fornecedor (quando há cadastro por CNPJ) pra descartar os próximos.
  if (cnpj) {
    await c.env.DB.prepare(
      'UPDATE fornecedores SET descartar_importacao = 1, atualizado_em = ? WHERE cnpj = ?'
    )
      .bind(agora, cnpj)
      .run();
  }

  // Arquiva as pendentes do mesmo CNPJ (só status 'recebida' e ainda não
  // descartadas — não mexe no que já foi enviado/decidido). Sem CNPJ, só esta.
  const filtro = cnpj
    ? { sql: 'emitente_cnpj = ?', bind: cnpj }
    : { sql: 'id = ?', bind: id };
  const r = await c.env.DB.prepare(
    `UPDATE notas SET descartada = 1, descartada_em = ?, atualizada_em = ?
     WHERE ${filtro.sql} AND descartada = 0 AND status = 'recebida'`
  )
    .bind(agora, agora, filtro.bind)
    .run();
  const arquivadas = r.meta.changes ?? 0;

  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, ?, 'fornecedor_descartado', ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      id,
      JSON.stringify({ cnpj, arquivadas }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    )
    .run();

  return c.json({ ok: true, arquivadas });
});

// POST /api/notas/:id/recuperar — tira a nota do arquivo (descartada -> volta
// pra fila como 'recebida'). Não mexe no flag do fornecedor (isso é na tela
// Fornecedores) — recuperar uma nota não "desliga" o descarte do fornecedor.
notasRouter.post('/:id/recuperar', async (c) => {
  const id = c.req.param('id');
  const agora = new Date().toISOString();
  const r = await c.env.DB.prepare(
    'UPDATE notas SET descartada = 0, descartada_em = NULL, atualizada_em = ? WHERE id = ? AND descartada = 1'
  )
    .bind(agora, id)
    .run();
  if ((r.meta.changes ?? 0) === 0) {
    return c.json({ ok: false, erro: 'Nota não encontrada ou não está descartada.' }, 400);
  }
  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, ?, 'nota_recuperada', '{}', ?, ?, ?)`
  )
    .bind(crypto.randomUUID(), id, c.req.header('cf-connecting-ip') ?? null, c.req.header('user-agent') ?? null, agora)
    .run();
  return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
});

// POST /api/notas/:id/comentarios — { texto } — adiciona uma observação
// interna do time fiscal (Fase 3B). Thread separada da ressalva/motivo do
// gestor; não muda status nem métricas. Vale em qualquer status.
notasRouter.post('/:id/comentarios', async (c) => {
  const id = c.req.param('id');
  let corpo: { texto?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const texto = typeof corpo.texto === 'string' ? corpo.texto.trim() : '';
  if (texto === '') return c.json({ ok: false, erro: 'Escreva a observação.' }, 400);
  if (texto.length > 1000) return c.json({ ok: false, erro: 'A observação pode ter até 1000 caracteres.' }, 400);

  const nota = await c.env.DB.prepare('SELECT id FROM notas WHERE id = ?').bind(id).first();
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);

  await c.env.DB.prepare(
    'INSERT INTO nota_comentarios (id, nota_id, texto, criado_em) VALUES (?, ?, ?, ?)'
  )
    .bind(crypto.randomUUID(), id, texto, new Date().toISOString())
    .run();

  return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
});

// DELETE /api/notas/:id/comentarios/:comentarioId — remove uma observação interna
notasRouter.delete('/:id/comentarios/:comentarioId', async (c) => {
  const id = c.req.param('id');
  const comentarioId = c.req.param('comentarioId');
  const resultado = await c.env.DB.prepare(
    'DELETE FROM nota_comentarios WHERE id = ? AND nota_id = ?'
  )
    .bind(comentarioId, id)
    .run();
  if (resultado.meta.changes !== 1) {
    return c.json({ ok: false, erro: 'Observação não encontrada.' }, 404);
  }
  return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
});

// PUT /api/notas/:id/tags — { tags: string[] } — substitui as etiquetas da nota
notasRouter.put('/:id/tags', async (c) => {
  const id = c.req.param('id');
  let corpo: { tags?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const norm = normalizarTags(corpo.tags);
  if (!norm.ok) return c.json({ ok: false, erro: norm.erro }, 400);

  const resultado = await c.env.DB.prepare(
    'UPDATE notas SET tags = ?, atualizada_em = ? WHERE id = ?'
  )
    .bind(norm.tags.length > 0 ? JSON.stringify(norm.tags) : null, new Date().toISOString(), id)
    .run();
  if (resultado.meta.changes !== 1) {
    return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);
  }
  return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
});

// PUT /api/notas/:id/resumo — { resumo: string | null } — edita a frase que o
// gestor vê no topo do card (item 4). A frase é gerada por IA em background
// (Etapa A2), mas o admin pode revisar/corrigir/limpar ANTES de mandar pro
// gestor (ou até enquanto a nota está na fila — a fila lê resumo_ia ao vivo).
// Vazio = null = sem resumo próprio (a fila cai no resumo padrão do
// fornecedor, item 6, se ele tiver um). Auditado.
notasRouter.put('/:id/resumo', async (c) => {
  const id = c.req.param('id');
  let corpo: { resumo?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const bruto = corpo.resumo;
  if (bruto !== null && bruto !== undefined && typeof bruto !== 'string') {
    return c.json({ ok: false, erro: 'O resumo deve ser texto (ou vazio pra limpar).' }, 400);
  }
  const texto = typeof bruto === 'string' ? bruto.trim().slice(0, 500) : '';
  const novo = texto === '' ? null : texto;

  const nota = await c.env.DB.prepare('SELECT resumo_ia FROM notas WHERE id = ?')
    .bind(id)
    .first<{ resumo_ia: string | null }>();
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);
  if (novo === nota.resumo_ia) {
    // Nada mudou: não audita à toa, só devolve o detalhe atual.
    return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
  }

  const agora = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE notas SET resumo_ia = ?, atualizada_em = ? WHERE id = ?').bind(
      novo,
      agora,
      id
    ),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, ?, 'resumo_editado', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      id,
      JSON.stringify({ antes: nota.resumo_ia, depois: novo }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);
  return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
});

// PUT /api/notas/:id/rateio — { rateio: [{rotulo, valor_centavos}] } — substitui
// TODO o rateio da nota (Fase 3D). O rateio é informativo/contábil (dividir o
// custo entre veículos/setores) e não precisa somar exatamente o valor da nota
// — o front avisa quando não bate, mas o servidor aceita rateio parcial.
notasRouter.put('/:id/rateio', async (c) => {
  const id = c.req.param('id');
  let corpo: { rateio?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const norm = normalizarRateio(corpo.rateio);
  if (!norm.ok) return c.json({ ok: false, erro: norm.erro }, 400);

  const nota = await c.env.DB.prepare('SELECT id FROM notas WHERE id = ?').bind(id).first();
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);

  const agora = new Date().toISOString();
  // Substitui tudo: apaga o rateio atual e insere o novo, num batch só.
  const comandos = [c.env.DB.prepare('DELETE FROM nota_rateio WHERE nota_id = ?').bind(id)];
  for (const item of norm.itens) {
    comandos.push(
      c.env.DB.prepare(
        'INSERT INTO nota_rateio (id, nota_id, rotulo, valor_centavos, criado_em) VALUES (?, ?, ?, ?, ?)'
      ).bind(crypto.randomUUID(), id, item.rotulo, item.valor_centavos, agora)
    );
  }
  comandos.push(
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, ?, 'rateio_alterado', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      id,
      JSON.stringify({ linhas: norm.itens.length, total: norm.itens.reduce((s, i) => s + i.valor_centavos, 0) }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    )
  );
  await c.env.DB.batch(comandos);

  return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
});

// ---- Anexos da nota (Fase 3E): Ordens de Serviço e outros arquivos ----
// (validação/gravação no R2/auditoria ficam no lib/anexos.ts, compartilhado
//  com estoque e as páginas públicas do aprovador/gestor.)

// POST /api/notas/:id/anexos — multipart { arquivos[] (ou arquivo), tipo?
// ('os'|'outro'), ler_ia? }. Aceita VÁRIOS arquivos de uma vez. Salva no R2
// (anexos/{nota_id}/...), grava as linhas e audita. Se for OS (e houver
// ANTHROPIC_API_KEY e ler_ia='sim'), um RESUMO por IA roda em background pra
// CADA arquivo — texto do PDF quando há camada de texto; senão o próprio
// arquivo (escaneado/foto) vai como imagem pro modelo. Falha da IA nunca afeta
// o upload.
notasRouter.post('/:id/anexos', async (c) => {
  const id = c.req.param('id');

  let corpo: Record<string, unknown>;
  try {
    // all:true — arquivos mandados sob a MESMA chave 'arquivos' viram array.
    corpo = (await c.req.parseBody({ all: true })) as Record<string, unknown>;
  } catch {
    return c.json(
      { ok: false, erro: "Envie o(s) arquivo(s) como multipart/form-data no campo 'arquivos'." },
      400
    );
  }
  const arquivos = coletarArquivos(corpo);
  if (arquivos.length === 0) {
    return c.json({ ok: false, erro: "Envie ao menos um anexo no campo 'arquivos'." }, 400);
  }
  const tipo = primeiroTexto(corpo['tipo']) === 'os' ? 'os' : 'outro';
  // Estágio 5: a leitura por IA da OS é OPT-IN — só roda com ler_ia='sim'.
  const lerIa = primeiroTexto(corpo['ler_ia']) === 'sim';

  const nota = await c.env.DB.prepare('SELECT id, placas, placa FROM notas WHERE id = ?')
    .bind(id)
    .first<{ id: string; placas: string | null; placa: string | null }>();
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);

  const r = await salvarAnexos(c.env, {
    notaId: id,
    arquivos,
    tipo,
    origem: 'admin',
    ip: c.req.header('cf-connecting-ip') ?? null,
    userAgent: c.req.header('user-agent') ?? null,
  });
  if (!r.ok) return c.json({ ok: false, erro: r.erro }, r.status);

  // Resumo por IA (só pra OS E quando pedido): em background, nunca trava a
  // resposta. Roda pra CADA arquivo salvo (os `salvos` saem na mesma ordem dos
  // `arquivos`, então dá pra casar 1-a-1). Sem ler_ia='sim' nenhuma chamada
  // de IA acontece.
  const apiKey = c.env.ANTHROPIC_API_KEY;
  if (tipo === 'os' && lerIa && apiKey) {
    const placasDaNota = lerPlacas(nota.placas, nota.placa);
    r.salvos.forEach((salvo, i) => {
      const arquivo = arquivos[i];
      const contentType = salvo.contentType;
      const resumoEmSegundoPlano = (async () => {
        try {
          const bytes = await arquivo.arrayBuffer();
          let texto: string | null = null;
          if (contentType === 'application/pdf') {
            // extrairTextoPdf DETACHA o buffer que recebe — passa uma CÓPIA
            texto = await extrairTextoPdf(bytes.slice(0));
          }
          await registrarGastoIa(c.env.DB, 'manual', true);
          const resultado = await gerarResumoOs(
            {
              nome: salvo.nome,
              texto,
              base64: texto ? null : arrayBufferParaBase64(bytes),
              contentType,
              placasDaNota,
            },
            apiKey
          );
          if (resultado?.resumo) {
            let resumo = resultado.resumo;
            // Placa achada na OS e ainda não vinculada à nota → aparece no resumo
            // (só informativo — vincular de verdade é decisão do admin)
            if (resultado.placa && !placasDaNota.includes(resultado.placa)) {
              resumo = `${resumo} (placa ${resultado.placa})`;
            }
            await c.env.DB.prepare(
              `UPDATE nota_anexos SET resumo_ia = ? WHERE id = ? AND resumo_ia IS NULL`
            )
              .bind(resumo.slice(0, 220), salvo.id)
              .run();
          }
        } catch (erro) {
          console.error('Resumo da OS falhou (ignorado — anexo já está salvo):', erro);
        }
      })();
      try {
        c.executionCtx.waitUntil(resumoEmSegundoPlano);
      } catch {
        // Ambiente sem waitUntil (teste local fora do Workers): roda solto mesmo
        void resumoEmSegundoPlano;
      }
    });
  }

  return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) }, 201);
});

// DELETE /api/notas/:id/anexos/:anexoId — remove um anexo (linha + objeto R2)
notasRouter.delete('/:id/anexos/:anexoId', async (c) => {
  const id = c.req.param('id');
  const anexoId = c.req.param('anexoId');
  const anexo = await c.env.DB.prepare(
    'SELECT id, r2_key, nome, tipo FROM nota_anexos WHERE id = ? AND nota_id = ?'
  )
    .bind(anexoId, id)
    .first<{ id: string; r2_key: string; nome: string; tipo: string }>();
  if (!anexo) return c.json({ ok: false, erro: 'Anexo não encontrado.' }, 404);

  const agora = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM nota_anexos WHERE id = ? AND nota_id = ?').bind(anexoId, id),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, ?, 'anexo_removido', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      id,
      JSON.stringify({ anexo_id: anexoId, tipo: anexo.tipo, nome: anexo.nome }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);
  // R2 depois do banco — falha aqui não desfaz a remoção (objeto órfão só custa)
  try {
    await c.env.STORAGE.delete(anexo.r2_key);
  } catch (erro) {
    console.error('Falha ao apagar anexo do R2 (ignorada):', anexo.r2_key, erro);
  }

  return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
});

// GET /api/notas/:id/anexos/:anexoId/arquivo — serve o anexo pro admin
// (fetch autenticado + blob no front, como os outros downloads). A chave é
// validada por prefixo — não dá pra pedir arquivo arbitrário do bucket.
notasRouter.get('/:id/anexos/:anexoId/arquivo', async (c) => {
  const id = c.req.param('id');
  const anexoId = c.req.param('anexoId');
  const anexo = await c.env.DB.prepare(
    'SELECT r2_key, nome, content_type FROM nota_anexos WHERE id = ? AND nota_id = ?'
  )
    .bind(anexoId, id)
    .first<{ r2_key: string; nome: string; content_type: string | null }>();
  if (!anexo || !anexo.r2_key.startsWith(`anexos/${id}/`)) {
    return c.json({ ok: false, erro: 'Anexo não encontrado.' }, 404);
  }
  const objeto = await c.env.STORAGE.get(anexo.r2_key);
  if (!objeto) return c.json({ ok: false, erro: 'Anexo não encontrado.' }, 404);
  return new Response(objeto.body, {
    status: 200,
    headers: {
      'Content-Type': anexo.content_type ?? 'application/octet-stream',
      'Content-Disposition': `inline; filename="${anexo.nome}"`,
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

// POST /api/notas/reprocessar-itens — BACKFILL do controle de custo.
// Lê os snapshots imutáveis (XML original) das NF-e e (re)constrói a itemização
// na nota_itens — quantidade/preço unitário/código E, desde o Passo 1 da
// comparação, o NCM + o nome-base limpo que o parser agora captura.
//
// Modo "substituir por nota": pega quem ainda NÃO tem item MIGRADO (nenhuma
// linha com `descricao_base` preenchida) — isso cobre os dois casos numa
// varredura só: nota que nunca teve item E nota com item ANTIGO (sem NCM/nome).
// Pra essas, apaga os itens atuais e regrava do zero já com os campos novos.
// Idempotente (depois de migrada, a nota não é reselecionada), em blocos
// (?limite, default 100) pra não estourar subrequests/tempo, e só toca a tabela
// de custo — nenhuma nota é alterada. Re-rodar até `restantes` chegar a 0.
//
// Só XML: DANFE em PDF não tem quantidade/preço unitário, então nunca rende
// itens — o `LIKE '%.xml'` os exclui de vez (senão ficariam "pendentes" pra
// sempre e o `restantes` não zerava).
notasRouter.post('/reprocessar-itens', async (c) => {
  const limite = Math.min(Math.max(Number(c.req.query('limite')) || 100, 1), 200);

  // "Não migrada" = não existe NENHUM item dela com descricao_base preenchida.
  // (Todo item tem xProd, então após migrar a descricao_base fica != NULL — é o
  // marcador confiável de "já passou pelo parser novo".)
  // Descartada não entra: ela não conta no custo, então reprocessar é à toa
  // (e deixaria o `restantes` nunca zerar, igual ao caso dos PDFs).
  const PENDENTE = `tipo = 'nfe'
        AND descartada = 0
        AND COALESCE(snapshot_r2_key, arquivo_r2_key) LIKE '%.xml'
        AND NOT EXISTS (
          SELECT 1 FROM nota_itens i
           WHERE i.nota_id = notas.id AND i.descricao_base IS NOT NULL
        )`;

  const { results: pendentes } = await c.env.DB.prepare(
    `SELECT id, emitente_cnpj, snapshot_r2_key, arquivo_r2_key, criada_em
       FROM notas
      WHERE ${PENDENTE}
      ORDER BY criada_em
      LIMIT ?`
  )
    .bind(limite)
    .all<{
      id: string;
      emitente_cnpj: string | null;
      snapshot_r2_key: string | null;
      arquivo_r2_key: string | null;
      criada_em: string;
    }>();

  let processadas = 0;
  let com_itens = 0;
  let itens_gravados = 0;
  const erros: string[] = [];

  for (const nota of pendentes) {
    processadas += 1;
    const chave = nota.snapshot_r2_key ?? nota.arquivo_r2_key;
    if (!chave) continue;
    try {
      const objeto = await c.env.STORAGE.get(chave);
      if (!objeto) {
        erros.push(`${nota.id}: arquivo não encontrado no R2`);
        continue;
      }
      const xml = await objeto.text();
      const r = parseDocumentoFiscal(xml);
      // Só apaga+regrava quando o XML realmente rende itens — assim uma falha de
      // parse nunca destrói os itens antigos que já estavam lá.
      if (!r.ok || r.dados.tipo !== 'nfe' || r.dados.itens.length === 0) continue;

      // Substitui por nota (limpa os antigos + insere os novos, num batch só).
      await c.env.DB.batch([
        c.env.DB.prepare('DELETE FROM nota_itens WHERE nota_id = ?').bind(nota.id),
        ...r.dados.itens.map((it, idx) =>
          stmtInserirNotaItem(
            c.env.DB,
            { notaId: nota.id, emitenteCnpj: nota.emitente_cnpj, criadaEm: nota.criada_em },
            it,
            idx
          )
        ),
      ]);
      com_itens += 1;
      itens_gravados += r.dados.itens.length;
    } catch (erro) {
      erros.push(`${nota.id}: ${erro instanceof Error ? erro.message : String(erro)}`);
    }
  }

  // Etapa 7: atribui o item canônico aos itens recém-(re)construídos. Só as
  // notas que renderam itens neste bloco (as outras não têm item novo).
  try {
    const idsComItens = pendentes.map((n) => n.id);
    await atribuirCanonicosDeNotas(c.env.DB, idsComItens);
  } catch (erro) {
    console.error('reprocessar-itens: falha ao atribuir canônicos (ignorada):', erro);
  }

  // Quantas NF-e em XML ainda faltam migrar depois deste bloco. Assim o
  // `restantes` realmente zera e o botão termina.
  const restante = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM notas WHERE ${PENDENTE}`
  ).first<{ n: number }>();

  return c.json({
    ok: true,
    processadas,
    com_itens,
    itens_gravados,
    restantes: restante?.n ?? 0,
    erros: erros.slice(0, 20),
  });
});

// GET /api/notas/custo-painel — a ÁREA "Custo" (Passo 2). Numa consulta só lê
// TODA a nota_itens e devolve: (1) ESTADO (contadores + quantas notas ainda
// faltam reprocessar pra entrar na comparação), (2) ONDE DÁ PRA ECONOMIZAR
// (mesmo NCM em 2+ fornecedores, com as travas anti-mentira), (3) O QUE MUDOU
// DE PREÇO (subiu — pico×degrau) e (4) PLACAR. Registrada ANTES de /:id.
notasRouter.get('/custo-painel', async (c) => {
  const [estadoRes, itensRes, frotaRes] = await c.env.DB.batch<Record<string, number>>([
    c.env.DB.prepare(
      // Todos os contadores ignoram nota DESCARTADA — o painel tem que bater
      // com o que as lentes mostram (e reprocessar nota descartada é à toa).
      `SELECT
         (SELECT COUNT(*) FROM notas WHERE descartada = 0) AS notas_total,
         (SELECT COUNT(*) FROM notas
            WHERE descartada = 0 AND tipo='nfe'
              AND COALESCE(snapshot_r2_key, arquivo_r2_key) LIKE '%.xml') AS nfe_xml,
         (SELECT COUNT(DISTINCT i.nota_id) FROM nota_itens i
            JOIN notas n ON n.id = i.nota_id WHERE n.descartada = 0) AS notas_com_itens,
         (SELECT COUNT(*) FROM nota_itens i
            JOIN notas n ON n.id = i.nota_id WHERE n.descartada = 0) AS itens_total,
         (SELECT COUNT(*) FROM notas n
            WHERE n.descartada = 0 AND n.tipo='nfe'
              AND COALESCE(n.snapshot_r2_key, n.arquivo_r2_key) LIKE '%.xml'
              AND NOT EXISTS (
                SELECT 1 FROM nota_itens i WHERE i.nota_id = n.id AND i.descricao_base IS NOT NULL
              )) AS pendentes_backfill`
    ),
    c.env.DB.prepare(SQL_ITENS_HISTORICO),
    c.env.DB.prepare(SQL_FROTA_MODELO),
  ]);

  const estado = (estadoRes.results?.[0] ?? {}) as Record<string, number>;
  // Deriva cada linha uma vez (preço unitário, nome limpo, unidade canônica) —
  // o mesmo derivador que o módulo de relatórios usa (lib/custo-consulta.ts).
  const frota = frotaParaModelo((frotaRes.results ?? []) as never);
  const itens = derivarItens((itensRes.results ?? []) as never, frota);

  const economias = compararProdutosEntreFornecedores(itens);
  const mudancas = mudancasDePreco(itens);

  // Estado derivado dos itens (produtos por NCM, fornecedores, comparáveis).
  const ncmPorFornecedores = new Map<string, Set<string>>();
  const fornecedores = new Set<string>();
  const produtosNcm = new Set<string>();
  for (const it of itens) {
    if (it.cnpj) fornecedores.add(it.cnpj);
    if (it.ncm) {
      produtosNcm.add(it.ncm);
      const set = ncmPorFornecedores.get(it.ncm) ?? new Set<string>();
      if (it.cnpj) set.add(it.cnpj);
      ncmPorFornecedores.set(it.ncm, set);
    }
  }
  let comparaveis = 0;
  for (const set of ncmPorFornecedores.values()) if (set.size >= 2) comparaveis += 1;

  return c.json({
    ok: true,
    estado: {
      notas_total: estado.notas_total ?? 0,
      notas_com_itens: estado.notas_com_itens ?? 0,
      itens_total: estado.itens_total ?? 0,
      pendentes_backfill: estado.pendentes_backfill ?? 0,
      fornecedores: fornecedores.size,
      produtos: produtosNcm.size,
      produtos_comparaveis: comparaveis,
    },
    placar: {
      economia_anual: economias.reduce((s, o) => s + o.economia_anual, 0),
      impacto_anual: mudancas.reduce((s, m) => s + m.impacto_anual, 0),
      oportunidades: economias.length,
      produtos_subindo: mudancas.length,
    },
    economias: economias.slice(0, 60),
    mudancas: mudancas.slice(0, 60),
  });
});

// GET /api/notas/custo-veiculos?dias=90|365|tudo — custo por veículo (placa).
// Atribui o valor líquido de cada nota à(s) placa(s) e compara com o período
// anterior de mesmo tamanho (quem está SUBINDO). Registrada ANTES de /:id.
notasRouter.get('/custo-veiculos', async (c) => {
  const diasParam = c.req.query('dias');
  const dias = diasParam === 'tudo' ? null : Math.min(Math.max(Number(diasParam) || 90, 1), 3650);

  // Nota DESCARTADA ou RECUSADA não conta no gasto do veículo (recusada não é
  // despesa — mesma regra da fonte SQL_ITENS_HISTORICO, pra os totais baterem).
  const filtroPlaca = `descartada = 0 AND status != 'recusada' AND ((placa IS NOT NULL AND placa != '') OR (placas IS NOT NULL AND placas != '' AND placas != '[]'))`;
  const filtroPlacaN = `n.descartada = 0 AND n.status != 'recusada' AND ((n.placa IS NOT NULL AND n.placa != '') OR (n.placas IS NOT NULL AND n.placas != '' AND n.placas != '[]'))`;
  const [notasRes, itensRes] = await c.env.DB.batch<Record<string, unknown>>([
    c.env.DB.prepare(
      `SELECT id, valor, criada_em, data_emissao, placa, placas FROM notas WHERE ${filtroPlaca}`
    ),
    c.env.DB.prepare(
      `SELECT i.nota_id, i.descricao, i.descricao_base, i.valor_total, i.ncm
         FROM nota_itens i JOIN notas n ON n.id = i.nota_id
        WHERE ${filtroPlacaN}`
    ),
  ]);

  const notas: NotaVeiculo[] = ((notasRes.results ?? []) as Array<{
    id: string;
    valor: number | null;
    criada_em: string;
    data_emissao: string | null;
    placa: string | null;
    placas: string | null;
  }>).map((n) => ({
    id: n.id,
    valor: n.valor ?? 0,
    // Período do gasto pela EMISSÃO da nota (ver dataDaCompra) — com a data de
    // cadastro, a comparação "período atual × anterior" media importação.
    data: dataDaCompra(n.data_emissao, n.criada_em),
    placas: lerPlacas(n.placas, n.placa),
  }));

  const itensCru = ((itensRes.results ?? []) as Array<{
    nota_id: string;
    descricao: string;
    descricao_base: string | null;
    valor_total: number | null;
    ncm: string | null;
  }>).filter((i) => i.valor_total != null && i.valor_total > 0);

  // Notas que são AQUISIÇÃO de veículo (capex, NCM 8701–8706) — saem do custo de
  // operação por veículo (senão 1 caminhão de R$900 mil vira "gasto" da placa).
  const capexNotaIds = new Set(
    itensCru.filter((i) => ehAquisicaoVeiculo(i.ncm)).map((i) => i.nota_id)
  );
  let capexTotal = 0;
  for (const n of notas) if (capexNotaIds.has(n.id)) capexTotal += n.valor;

  const itens: ItemVeiculo[] = itensCru.map((i) => ({
    nota_id: i.nota_id,
    descricao: limparNomeProduto(i.descricao_base ?? i.descricao),
    valor: i.valor_total as number,
  }));

  const veiculos = custoPorVeiculo(notas, itens, { agora: Date.now(), dias, capexNotaIds });

  // Enriquece com o CADASTRO da frota (renavam/tipo/marca/ano) e marca quem NÃO
  // está cadastrado (placa numa nota mas fora da frota → erro de digitação ou
  // veículo faltando no cadastro).
  const { results: reg } = await c.env.DB.prepare(
    'SELECT placa, renavam, tipo, marca_modelo, ano_modelo FROM veiculos'
  ).all<{
    placa: string;
    renavam: string | null;
    tipo: string | null;
    marca_modelo: string | null;
    ano_modelo: number | null;
  }>();
  const mapa = new Map(reg.map((r) => [r.placa, r]));

  const enriquecidos = veiculos.map((v) => {
    const r = mapa.get(v.placa);
    return {
      ...v,
      cadastrado: !!r,
      renavam: r?.renavam ?? null,
      tipo: r?.tipo ?? null,
      marca_modelo: r?.marca_modelo ?? null,
      ano_modelo: r?.ano_modelo ?? null,
    };
  });

  return c.json({
    ok: true,
    dias,
    veiculos: enriquecidos.slice(0, 200),
    total_gasto: veiculos.reduce((s, v) => s + v.total, 0),
    com_custo: enriquecidos.length,
    nao_cadastrados: enriquecidos.filter((v) => !v.cadastrado).length,
    frota_total: reg.length,
    // "Gasto alto" agora vem no campo `alto` de cada veículo (outlier de Tukey,
    // calculado no motor). A mediana segue só como referência/exibição.
    mediana: medianaCentavos(veiculos.map((v) => v.total)),
    // Aquisição de veículo (capex) mostrada à parte — fora do custo por veículo.
    capex: { total: Math.round(capexTotal), notas: capexNotaIds.size },
  });
});

// GET /api/notas/:id/custo — "O Olho" do custo: roda a tríade (preço justo,
// excesso, custo futuro, contestação) em cada item da nota contra o histórico do
// MESMO produto (emitente_cnpj + código) na nota_itens. Só itens com código e
// com 3+ compras anteriores acusam (nunca no escuro). Uma consulta de histórico
// pra todos os itens (regra de ouro: menos viagens ao D1).
notasRouter.get('/:id/custo', async (c) => {
  const id = c.req.param('id');
  const nota = await c.env.DB.prepare('SELECT id FROM notas WHERE id = ?')
    .bind(id)
    .first<{ id: string }>();
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada.' }, 404);

  const { fornecedor, total_itens, com_codigo, achados } = await avaliarCustoDaNota(c.env.DB, id);

  return c.json({
    ok: true,
    fornecedor,
    total_itens,
    com_codigo,
    achados,
    total_nesta_nota: achados.reduce((s, a) => s + a.excesso_nesta_nota, 0),
    total_futuro_12m: achados.reduce((s, a) => s + a.custo_futuro_12m, 0),
  });
});

// GET /api/notas/:id — detalhe completo com a trilha de eventos
notasRouter.get('/:id', async (c) => {
  const nota = await montarNotaDetalhe(c.env.DB, c.req.param('id'));
  if (!nota) {
    return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);
  }
  return c.json({ ok: true, nota });
});

// PUT /api/notas/:id/vencimento — SÓ o vencimento do boleto, aceito também em
// nota já AUTORIZADA (o PUT geral bloqueia autorizada de propósito). Motivo
// (diagnóstico 28/07, item 6 + decisão do Guilherme): o boleto chega DEPOIS,
// por email/WhatsApp — 61% das autorizadas estavam sem vencimento e a fila de
// pagamento ficava cega. O campo aparece na própria fila (Mesa), na hora em
// que o boleto chega. null/vazio limpa. Auditado (antes/depois).
notasRouter.put('/:id/vencimento', async (c) => {
  const id = c.req.param('id');
  const usuario = c.get('usuario');
  let corpo: { vencimento?: unknown } = {};
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  let novo: string | null = null;
  const v = corpo.vencimento;
  if (v !== null && v !== undefined && v !== '') {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) {
      return c.json({ ok: false, erro: 'Vencimento inválido — use AAAA-MM-DD.' }, 400);
    }
    novo = v;
  }

  const nota = await c.env.DB.prepare(
    'SELECT boleto_vencimento FROM notas WHERE id = ? AND descartada = 0'
  )
    .bind(id)
    .first<{ boleto_vencimento: string | null }>();
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);

  const agora = new Date().toISOString();
  if (novo !== nota.boleto_vencimento) {
    await c.env.DB.batch([
      c.env.DB.prepare('UPDATE notas SET boleto_vencimento = ?, atualizada_em = ? WHERE id = ?').bind(
        novo,
        agora,
        id
      ),
      c.env.DB.prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         VALUES (?, ?, 'nota_editada', ?, ?, ?, ?)`
      ).bind(
        crypto.randomUUID(),
        id,
        JSON.stringify({
          por: usuario.nome,
          antes: { boleto_vencimento: nota.boleto_vencimento },
          depois: { boleto_vencimento: novo },
          origem: 'fila_pagamento',
        }),
        c.req.header('cf-connecting-ip') ?? null,
        c.req.header('user-agent') ?? null,
        agora
      ),
    ]);
  }

  return c.json({ ok: true, boleto_vencimento: novo });
});

// PUT /api/notas/:id/placa — o admin corrige/preenche/remove a(s) placa(s).
// Fase 3C: aceita { placas: ["ABC1D23","XYZ4E56"] } (lista) OU, retrocompat,
// { placa: "ABC1D23" } / { placa: null } (uma só / remover). Escrita dupla:
// grava a lista canônica em notas.placas e a 1ª em notas.placa. Tudo auditado.
notasRouter.put('/:id/placa', async (c) => {
  const id = c.req.param('id');

  let corpo: { placa?: unknown; placas?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  // Resolve a lista de placas a partir de `placas` (preferido) ou `placa`.
  let placas: string[];
  if (Array.isArray(corpo.placas)) {
    const brutas = corpo.placas.filter(
      (x): x is string => typeof x === 'string' && x.trim() !== ''
    );
    placas = normalizarPlacas(brutas);
    if (brutas.length > 0 && placas.length === 0) {
      return c.json(
        { ok: false, erro: 'Placa(s) inválida(s) — use o formato ABC1234 ou ABC1D23.' },
        400
      );
    }
    if (placas.length > 10) {
      return c.json({ ok: false, erro: 'No máximo 10 placas por nota.' }, 400);
    }
  } else {
    const bruto = corpo.placa;
    if (bruto === null || bruto === undefined || bruto === '') {
      placas = [];
    } else if (typeof bruto !== 'string') {
      return c.json({ ok: false, erro: 'Placa inválida — envie um texto.' }, 400);
    } else {
      const p = normalizarPlaca(bruto);
      if (!p) {
        return c.json(
          { ok: false, erro: 'Placa inválida — use o formato ABC1234 ou ABC1D23.' },
          400
        );
      }
      placas = [p];
    }
  }

  const nota = await c.env.DB.prepare(
    `SELECT n.placa, n.emitente_cnpj, g.tipo AS gestor_tipo
     FROM notas n
     LEFT JOIN gestores g ON g.id = n.gestor_id
     WHERE n.id = ?`
  )
    .bind(id)
    .first<{ placa: string | null; emitente_cnpj: string | null; gestor_tipo: string | null }>();
  if (!nota) {
    return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);
  }

  const agora = new Date().toISOString();
  const { placa, placasJson } = valoresPlacas(placas);
  // Sem nenhuma placa → aviso "falta a placa" SÓ em nota de manutenção e se o
  // fornecedor não estiver dispensado (item 3 — "placa não obrigatória").
  const politicaPlaca = await politicaDoFornecedor(c.env.DB, nota.emitente_cnpj);
  const placaAusente = calcularPlacaAusente({
    temPlaca: placas.length > 0,
    gestorEhManutencao: nota.gestor_tipo === 'manutencao',
    placaDispensada: politicaPlaca?.placa_dispensada === 1,
  });

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE notas SET placa = ?, placas = ?, placa_origem = ?, placa_ausente = ?, atualizada_em = ? WHERE id = ?`
    ).bind(placa, placasJson, placas.length > 0 ? 'manual' : null, placaAusente, agora, id),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, ?, 'placa_editada', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      id,
      JSON.stringify({ antes: nota.placa, depois: placa, placas, origem: 'admin' }),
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

  // Valor BRUTO (NFS-e com retenção). A invariante do sistema é `bruto >
  // líquido` — é ela que SIGNIFICA "há retenção". Duas coisas acontecem aqui:
  //  1. bruto enviado explicitamente igual/menor que o líquido = engano do
  //     admin → 400 (melhor avisar que descartar calado);
  //  2. o admin baixa só o LÍQUIDO e o bruto antigo deixa de fazer sentido →
  //     zeramos o bruto (senão a tela mostraria retenção negativa). Vai pro
  //     antes/depois da auditoria como qualquer outra mudança.
  const valorFinal = 'valor' in corpo && typeof corpo.valor === 'number' ? corpo.valor : nota.valor;
  if ('valor_bruto' in corpo) {
    const v = corpo.valor_bruto;
    let novo: number | null = null;
    if (v !== null && v !== undefined) {
      if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) {
        return c.json(
          { ok: false, erro: 'Valor bruto inválido — envie em centavos (número inteiro).' },
          400
        );
      }
      if (valorFinal !== null && v <= valorFinal) {
        return c.json(
          {
            ok: false,
            erro: 'O valor bruto precisa ser MAIOR que o líquido. Se não houve retenção, envie o bruto como nulo.',
          },
          400
        );
      }
      novo = v;
    }
    if (novo !== nota.valor_bruto) mudou('valor_bruto', novo, nota.valor_bruto);
  } else if (
    nota.valor_bruto !== null &&
    valorFinal !== null &&
    nota.valor_bruto <= valorFinal
  ) {
    mudou('valor_bruto', null, nota.valor_bruto);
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

  // Vencimento e valor do boleto (Trilha A do plano Mesa, achado B1): até
  // 25/07/2026 NENHUMA rota permitia corrigir esses campos depois do cadastro
  // — nota importada sem vencimento ficava cega pra sempre na fila a pagar.
  // null/vazio LIMPA o campo (mesma semântica dos demais).
  if ('boleto_vencimento' in corpo) {
    const v = corpo.boleto_vencimento;
    let novo: string | null = null;
    if (v !== null && v !== undefined && v !== '') {
      if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) {
        return c.json({ ok: false, erro: 'Vencimento inválido — use AAAA-MM-DD.' }, 400);
      }
      novo = v;
    }
    if (novo !== nota.boleto_vencimento) mudou('boleto_vencimento', novo, nota.boleto_vencimento);
  }
  if ('boleto_valor' in corpo) {
    const v = corpo.boleto_valor;
    let novo: number | null = null;
    if (v !== null && v !== undefined) {
      if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) {
        return c.json({ ok: false, erro: 'Valor do boleto inválido — envie em centavos (número inteiro).' }, 400);
      }
      novo = v;
    }
    if (novo !== nota.boleto_valor) mudou('boleto_valor', novo, nota.boleto_valor);
  }

  // Categoria (Trilha A, achado B7): editável por nota — antes só nascia no
  // cadastro e 99% ficava NULL pra sempre. Valida contra a tabela `categorias`
  // (mesma regra do POST); null/vazio limpa.
  if ('categoria' in corpo) {
    const v = corpo.categoria;
    let nova: string | null = null;
    if (v !== null && v !== undefined && v !== '') {
      if (typeof v !== 'string') return c.json({ ok: false, erro: 'Categoria inválida.' }, 400);
      const cat = await c.env.DB.prepare('SELECT nome FROM categorias WHERE nome = ? COLLATE NOCASE')
        .bind(v.trim().toLowerCase())
        .first<{ nome: string }>();
      if (!cat) {
        return c.json(
          { ok: false, erro: `Categoria "${v.trim()}" não está cadastrada — crie em Configurações ou escolha uma da lista.` },
          400
        );
      }
      nova = cat.nome;
    }
    if (nova !== nota.categoria) mudou('categoria', nova, nota.categoria);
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
  // Rota de estoque por nota (0036): manda pra fila COMPARTILHADA do estoque, sem
  // gestor. Exclusiva com o destinatário de gestor — ligar a rota zera o gestor.
  if (corpo.rota_estoque === true) {
    if (nota.rota_estoque !== 1) mudou('rota_estoque', 1, nota.rota_estoque);
    if (nota.gestor_id !== null) mudou('gestor_id', null, nota.gestor_id);
    gestorTipo = null;
  } else if ('gestor_id' in corpo) {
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
    // Escolher um gestor tira a nota da rota de estoque (são exclusivos).
    if (nota.rota_estoque === 1) mudou('rota_estoque', 0, nota.rota_estoque);
  }

  // placa_ausente é derivado (placa vazia + nota de MANUTENÇÃO + fornecedor NÃO
  // dispensado — item 3). Recalcula sem auditar (é flag interno). Usa o CNPJ
  // FINAL e o gestor FINAL (ambos podem ter sido editados).
  const cnpjFinal = ('emitente_cnpj' in depois ? depois.emitente_cnpj : nota.emitente_cnpj) as
    | string
    | null;
  const politicaEdicao = await politicaDoFornecedor(c.env.DB, cnpjFinal);
  const placaAusenteNovo = calcularPlacaAusente({
    temPlaca: nota.placa !== null,
    gestorEhManutencao: gestorTipo === 'manutencao',
    placaDispensada: politicaEdicao?.placa_dispensada === 1,
  });
  if (placaAusenteNovo !== nota.placa_ausente) {
    sets.push('placa_ausente = ?');
    binds.push(placaAusenteNovo);
  }

  // Trocar o destinatário faz o link (token) da nota resolver pro NOVO gestor —
  // e o token dá acesso à FILA INTEIRA dele. Um token ativo emitido pro gestor
  // ANTIGO passaria a abrir a fila do novo (e, sem PIN, aprovar as notas dele).
  // Então, ao trocar, invalida os tokens ativos da nota (abaixo, no batch); se
  // ela estava aguardando aprovação, volta pra 'recebida' — o admin reenvia pro
  // novo destinatário, gerando um link novo. Ver análise 08/07/2026.
  const trocouDestinatario = 'gestor_id' in depois || 'rota_estoque' in depois;
  // Item 3 — carimbo de proveniência: trocar pela tela é escolha MANUAL (ou
  // roteamento pro estoque). Sem isso, a nota ficaria com o motivo antigo,
  // que passou a ser mentira no instante em que o admin mudou o destino.
  if (trocouDestinatario) {
    sets.push('motivo_roteamento = ?', 'motivo_roteamento_ref = ?');
    binds.push(depois.rota_estoque === 1 ? 'ROTA_ESTOQUE' : 'MANUAL', null);
  }
  const reverterParaRecebida = trocouDestinatario && nota.status === 'enviada_gestor';
  if (reverterParaRecebida) {
    sets.push(`status = 'recebida'`);
  }

  if (sets.length === 0) {
    // Nada mudou de fato — devolve a nota como está
    return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
  }

  const agora = new Date().toISOString();
  sets.push('atualizada_em = ?');
  binds.push(agora);
  binds.push(id);
  // Guarda de status: o UPDATE só aplica se a nota ainda está no status lido
  // lá em cima. Fecha a corrida com a aprovação pelo link (o gestor autoriza
  // enquanto o admin edita) — sem isso, o revert pra 'recebida' da troca de
  // destinatário podia DESCARTAR uma autorização. Ver análise 08/07/2026.
  binds.push(nota.status);

  let atualizacao: D1Result;
  try {
    atualizacao = await c.env.DB.prepare(
      `UPDATE notas SET ${sets.join(', ')} WHERE id = ? AND status = ?`
    )
      .bind(...binds)
      .run();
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
  if (atualizacao.meta.changes !== 1) {
    return c.json(
      {
        ok: false,
        erro: 'A nota mudou de situação enquanto você editava (provavelmente foi respondida pelo gestor). Recarregue a página e confira.',
      },
      409
    );
  }

  // Auditoria + invalidação de link só DEPOIS da edição confirmada (senão a
  // trilha registraria uma edição que a guarda de status rejeitou).
  const comandos: D1PreparedStatement[] = [];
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
  // Mata o link antigo quando o destinatário muda (ver comentário acima).
  if (trocouDestinatario) {
    comandos.push(
      c.env.DB.prepare(
        `UPDATE tokens SET status = 'invalidado' WHERE nota_id = ? AND status = 'ativo'`
      ).bind(id),
      c.env.DB.prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         VALUES (?, ?, 'link_invalidado', ?, ?, ?, ?)`
      ).bind(
        crypto.randomUUID(),
        id,
        JSON.stringify({
          motivo: 'troca de destinatário na edição',
          gestor_anterior: nota.gestor_id,
          gestor_novo: depois.gestor_id,
          voltou_para_recebida: reverterParaRecebida,
        }),
        c.req.header('cf-connecting-ip') ?? null,
        c.req.header('user-agent') ?? null,
        agora
      )
    );
  }
  if (comandos.length > 0) {
    await c.env.DB.batch(comandos);
  }

  return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
});

// ---- "Adicionar ao link" (página fixa do aprovador) ----
// Diferente do "enviar ao aprovador" (que gera token e mensagem de WhatsApp),
// aqui a nota só é COLOCADA na página permanente /p/ do aprovador — sem token,
// sem mensagem. A página fixa já lista todas as notas 'recebida'/'enviada_gestor'
// no nome do aprovador; então "adicionar ao link" = garantir que a nota está no
// nome do aprovador certo (avulso, com página fixa) e visível (fora da rota de
// estoque). O "enviar ao aprovador" continua existindo do lado.

type NotaParaLink = {
  id: string;
  gestor_id: string | null;
  gestor_tipo: string | null;
  status: string;
  rota_estoque: number;
  /** 1 = está na lixeira. Nota descartada não pode entrar em fila de decisão. */
  descartada: number;
  placa: string | null;
  emitente_cnpj: string | null;
};

type ResultadoLink =
  | { ok: true; nota_id: string; gestor_id: string; gestor_nome: string; ja_estava: boolean }
  | { ok: false; nota_id: string; erro: string };

/** Lê os campos da nota necessários pro "adicionar ao link". */
async function lerNotaParaLink(db: D1Database, id: string): Promise<NotaParaLink | null> {
  return db
    .prepare(
      `SELECT n.id, n.gestor_id, n.status, n.rota_estoque, n.descartada, n.placa, n.emitente_cnpj,
              g.tipo AS gestor_tipo
       FROM notas n
       LEFT JOIN gestores g ON g.id = n.gestor_id
       WHERE n.id = ?`
    )
    .bind(id)
    .first<NotaParaLink>();
}

/** Valida um aprovador ALVO da página fixa: existe, está ativo e NÃO é de
 *  manutenção (esses usam o magic link do WhatsApp, não a página /p/). */
async function resolverAprovadorPagina(
  db: D1Database,
  gestorId: string
): Promise<{ id: string; nome: string; tipo: string } | { erro: string }> {
  const g = await db
    .prepare('SELECT id, nome, tipo, ativo FROM gestores WHERE id = ?')
    .bind(gestorId)
    .first<{ id: string; nome: string; tipo: string; ativo: number }>();
  if (!g) return { erro: 'Aprovador não encontrado.' };
  if (g.ativo !== 1) return { erro: 'Este aprovador está inativo.' };
  if (g.tipo === 'manutencao') {
    return { erro: 'Aprovador de manutenção (Norte/Sul) usa o link do WhatsApp, não a página fixa.' };
  }
  return { id: g.id, nome: g.nome, tipo: g.tipo };
}

/** Coloca UMA nota na página fixa do aprovador alvo. Não gera token nem
 *  mensagem. Se a nota já estava no nome dele e visível, é no-op (ja_estava). */
async function colocarNotaNoLink(
  db: D1Database,
  nota: NotaParaLink,
  alvo: { id: string; nome: string },
  ip: string | null,
  userAgent: string | null
): Promise<ResultadoLink> {
  if (nota.status !== 'recebida' && nota.status !== 'enviada_gestor') {
    return { ok: false, nota_id: nota.id, erro: 'Esta nota já foi decidida — não dá pra adicionar ao link.' };
  }
  // Descartada NÃO entra na página do aprovador (26/07/2026): antes ela era
  // aceita aqui sem ser recuperada, e o aprovador podia autorizar nota
  // arquivada. Mesmo espírito do enviar-whatsapp ("recupere-a antes").
  if (nota.descartada === 1) {
    return {
      ok: false,
      nota_id: nota.id,
      erro: 'Esta nota está na lixeira — recupere-a antes de mandar pro aprovador.',
    };
  }

  const trocou = alvo.id !== nota.gestor_id || nota.rota_estoque === 1;

  // Já está no nome desse aprovador e visível: nada a fazer.
  if (!trocou) {
    return { ok: true, nota_id: nota.id, gestor_id: alvo.id, gestor_nome: alvo.nome, ja_estava: true };
  }

  const agora = new Date().toISOString();
  // Alvo é sempre avulso (não-manutenção), então a placa nunca é obrigatória
  // aqui → placa_ausente = 0. Tira da rota de estoque (pra aparecer na /p/).
  // Se estava aguardando aprovação por link antigo, volta pra 'recebida' e o
  // token velho é invalidado (mesma proteção da troca de destinatário no PUT).
  const reverter = nota.status === 'enviada_gestor';
  const statusSet = reverter ? `, status = 'recebida'` : '';
  const atualizacao = await db
    .prepare(
      `UPDATE notas SET gestor_id = ?, rota_estoque = 0, placa_ausente = 0${statusSet}, atualizada_em = ?
       WHERE id = ? AND status = ?`
    )
    .bind(alvo.id, agora, nota.id, nota.status)
    .run();
  if (atualizacao.meta.changes !== 1) {
    return {
      ok: false,
      nota_id: nota.id,
      erro: 'A nota mudou de situação (provavelmente foi respondida). Recarregue e confira.',
    };
  }

  const comandos: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         VALUES (?, ?, 'adicionada_ao_link', ?, ?, ?, ?)`
      )
      .bind(
        crypto.randomUUID(),
        nota.id,
        JSON.stringify({ gestor_id: alvo.id, gestor_nome: alvo.nome, gestor_anterior: nota.gestor_id }),
        ip,
        userAgent,
        agora
      ),
  ];
  // Trocou de destinatário → mata qualquer link (token) antigo ainda ativo.
  comandos.push(
    db.prepare(`UPDATE tokens SET status = 'invalidado' WHERE nota_id = ? AND status = 'ativo'`).bind(nota.id)
  );
  await db.batch(comandos);

  return { ok: true, nota_id: nota.id, gestor_id: alvo.id, gestor_nome: alvo.nome, ja_estava: false };
}

/** Monta o link /p/ permanente do aprovador (pra devolver na resposta). Se a
 *  PUBLIC_BASE_URL estiver torta, devolve null em vez de quebrar. */
async function linkPaginaAprovador(env: Bindings, gestorId: string): Promise<string | null> {
  try {
    const base = normalizarBaseUrl(env.PUBLIC_BASE_URL);
    const token = await tokenPaginaAprovador(gestorId, env.TOKEN_SECRET);
    return montarLinkPagina(base, token);
  } catch {
    return null;
  }
}

// POST /api/notas/adicionar-ao-link-lote — { nota_ids: string[], gestor_id? } —
// adiciona VÁRIAS notas de uma vez à página fixa. Sem gestor_id, cada nota usa
// o aprovador que ela já tem. Registrada ANTES de /:id (path sem :id).
notasRouter.post('/adicionar-ao-link-lote', async (c) => {
  let corpo: { nota_ids?: unknown; gestor_id?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const ids = corpo.nota_ids;
  if (!Array.isArray(ids) || ids.length === 0) {
    return c.json({ ok: false, erro: 'Nenhuma nota selecionada.' }, 400);
  }
  if (ids.length > 200) {
    return c.json({ ok: false, erro: 'Muitas notas de uma vez (máximo 200).' }, 400);
  }

  const ip = c.req.header('cf-connecting-ip') ?? null;
  const userAgent = c.req.header('user-agent') ?? null;
  const gestorEscolhido = typeof corpo.gestor_id === 'string' && corpo.gestor_id.trim() !== '' ? corpo.gestor_id.trim() : null;

  // Cache de aprovadores já validados (evita revalidar o mesmo gestor por nota).
  const cacheAprovador = new Map<string, { id: string; nome: string } | { erro: string }>();
  async function aprovadorValidado(gestorId: string) {
    const emCache = cacheAprovador.get(gestorId);
    if (emCache) return emCache;
    const r = await resolverAprovadorPagina(c.env.DB, gestorId);
    cacheAprovador.set(gestorId, r);
    return r;
  }

  const resultados: ResultadoLink[] = [];
  for (const idBruto of ids) {
    const id = typeof idBruto === 'string' ? idBruto : '';
    if (id === '') {
      resultados.push({ ok: false, nota_id: String(idBruto), erro: 'Nota inválida.' });
      continue;
    }
    const nota = await lerNotaParaLink(c.env.DB, id);
    if (!nota) {
      resultados.push({ ok: false, nota_id: id, erro: 'Nota não encontrada.' });
      continue;
    }
    const alvoId = gestorEscolhido ?? nota.gestor_id;
    if (!alvoId) {
      resultados.push({ ok: false, nota_id: id, erro: 'Esta nota não tem aprovador — escolha um.' });
      continue;
    }
    const aprovador = await aprovadorValidado(alvoId);
    if ('erro' in aprovador) {
      resultados.push({ ok: false, nota_id: id, erro: aprovador.erro });
      continue;
    }
    resultados.push(await colocarNotaNoLink(c.env.DB, nota, aprovador, ip, userAgent));
  }

  const adicionadas = resultados.filter((r) => r.ok);
  return c.json({ ok: true, resultados, total_adicionadas: adicionadas.length });
});

// POST /api/notas/:id/adicionar-ao-link — { gestor_id? } — adiciona UMA nota à
// página fixa do aprovador. Sem gestor_id, usa o aprovador que a nota já tem.
notasRouter.post('/:id/adicionar-ao-link', async (c) => {
  const id = c.req.param('id');
  let corpo: { gestor_id?: unknown } = {};
  try {
    corpo = await c.req.json();
  } catch {
    // corpo opcional: sem gestor_id usa o aprovador atual da nota
  }

  const nota = await lerNotaParaLink(c.env.DB, id);
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada.' }, 404);

  const gestorEscolhido =
    typeof corpo.gestor_id === 'string' && corpo.gestor_id.trim() !== '' ? corpo.gestor_id.trim() : null;
  const alvoId = gestorEscolhido ?? nota.gestor_id;
  if (!alvoId) {
    return c.json(
      { ok: false, erro: 'Esta nota não tem aprovador — escolha para qual aprovador adicionar.', precisa_escolher: true },
      400
    );
  }

  const aprovador = await resolverAprovadorPagina(c.env.DB, alvoId);
  if ('erro' in aprovador) return c.json({ ok: false, erro: aprovador.erro }, 400);

  const resultado = await colocarNotaNoLink(
    c.env.DB,
    nota,
    aprovador,
    c.req.header('cf-connecting-ip') ?? null,
    c.req.header('user-agent') ?? null
  );
  if (!resultado.ok) return c.json({ ok: false, erro: resultado.erro }, 409);

  const linkPagina = await linkPaginaAprovador(c.env, aprovador.id);
  return c.json({
    ok: true,
    gestor_id: aprovador.id,
    gestor_nome: aprovador.nome,
    ja_estava: resultado.ja_estava,
    link_pagina: linkPagina,
    nota: await montarNotaDetalhe(c.env.DB, id),
  });
});

// DELETE /api/notas/:id — exclui uma nota cadastrada por engano (ex.: PDF
// trocado). Só ANTES de autorizar/pagar. Remove o registro, a trilha de
// eventos e os tokens, e apaga os arquivos do R2 (documento, boleto e o
// snapshot — a nota deixou de existir, não há prova a preservar). Deixa um
// breadcrumb de auditoria com nota_id NULL pra registrar que houve exclusão.
notasRouter.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const nota = await c.env.DB.prepare(
    `SELECT id, status, emitente_nome, valor, arquivo_r2_key, boleto_r2_key, snapshot_r2_key, danfe_r2_key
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
      danfe_r2_key: string | null;
    }>();
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);
  if (nota.status === 'autorizada' || nota.status === 'enviada_financeiro') {
    return c.json({ ok: false, erro: 'Nota já autorizada não pode ser excluída.' }, 400);
  }

  // Nota dentro de uma guia de pagamento ATIVA não pode sair: a guia congelou
  // o valor_total e o PDF no R2 lista a nota — excluir deixaria os dois
  // mentindo (total maior que a soma real, nota fantasma no PDF). E a guia
  // PODE conter nota ainda não autorizada (decisão de 08/07: gerar guia antes
  // da aprovação é permitido), então o bloqueio de status acima não cobre.
  // Caminho: gerar a guia de novo sem esta nota (a atual vira 'substituida',
  // que não bloqueia) e aí excluir. Ver análise 08/07/2026.
  const guiaAtiva = await c.env.DB.prepare(
    `SELECT g.numero FROM guia_notas gn
      JOIN guias_pagamento g ON g.id = gn.guia_id
     WHERE gn.nota_id = ? AND g.status = 'ativa'
     LIMIT 1`
  )
    .bind(id)
    .first<{ numero: string }>();
  if (guiaAtiva) {
    return c.json(
      {
        ok: false,
        erro: `Esta nota está na guia de pagamento ${guiaAtiva.numero}. Gere a guia de novo sem esta nota (a atual vira "substituída") e depois exclua.`,
      },
      400
    );
  }

  const agora = new Date().toISOString();
  // Chaves dos anexos (Fase 3E) ANTES do batch — depois as linhas já eram
  const { results: anexosParaApagar } = await c.env.DB.prepare(
    'SELECT r2_key FROM nota_anexos WHERE nota_id = ?'
  )
    .bind(id)
    .all<{ r2_key: string }>();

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
    // Observações (3B), rateio (3D), anexos (3E) e itens (0039) — sem FK, limpam junto
    c.env.DB.prepare('DELETE FROM nota_comentarios WHERE nota_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM nota_rateio WHERE nota_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM nota_anexos WHERE nota_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM nota_itens WHERE nota_id = ?').bind(id),
    // Só sobram vínculos de guia SUBSTITUÍDA (guia ativa bloqueia a exclusão
    // acima) — limpa pra FK não sobrar órfã
    c.env.DB.prepare('DELETE FROM guia_notas WHERE nota_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM notas WHERE id = ?').bind(id),
  ]);

  // Avisos órfãos: qualquer aviso ABERTO da Central que apontava pra esta nota
  // (nota_id OU nota_existente_id no payload) vira 'ignorado' — senão sobra um
  // aviso com botão "Abrir nota" quebrado. Não pode travar a exclusão (mesma
  // regra de ouro do lib/avisos.ts): erro aqui só é logado, a nota já saiu.
  try {
    await c.env.DB.prepare(
      `UPDATE avisos
          SET status = 'ignorado', lido = 1, atualizado_em = ?
        WHERE status = 'aberto'
          AND (json_extract(payload, '$.nota_id') = ?
            OR json_extract(payload, '$.nota_existente_id') = ?)`
    )
      .bind(agora, id, id)
      .run();
  } catch (erro) {
    console.error('Falha ao arquivar avisos da nota excluída (ignorada):', erro);
  }

  // Arquivos do R2 (fora do lote do D1) — falha aqui não desfaz a exclusão
  for (const chave of [
    nota.arquivo_r2_key,
    nota.boleto_r2_key,
    nota.snapshot_r2_key,
    nota.danfe_r2_key,
    ...anexosParaApagar.map((a) => a.r2_key),
  ]) {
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

  // Trava do "link sempre válido": valida a base do magic link ANTES de mexer
  // em qualquer nota. Base torta = envio barrado, nunca um link quebrado no zap.
  let baseUrl: string;
  try {
    baseUrl = normalizarBaseUrl(c.env.PUBLIC_BASE_URL);
  } catch (erro) {
    console.error('PUBLIC_BASE_URL inválida — envio barrado:', erro);
    return c.json(
      { ok: false, erro: 'Configuração do link do sistema está inválida — nada foi enviado. Avise o suporte.' },
      500
    );
  }

  const id = c.req.param('id');
  const nota = await c.env.DB.prepare(
    `SELECT n.id, n.status, n.numero, n.emitente_nome, n.valor, n.data_emissao, n.descartada, n.classe,
            (n.rota_estoque = 1 OR COALESCE(f.rota_estoque, 0) = 1) AS eh_estoque,
            g.id AS gestor_id, g.nome AS gestor_nome, g.whatsapp AS gestor_whatsapp
     FROM notas n
     LEFT JOIN gestores g ON g.id = n.gestor_id
     LEFT JOIN fornecedores f ON f.cnpj = n.emitente_cnpj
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
      descartada: number;
      classe: string | null;
      eh_estoque: number;
      gestor_id: string | null;
      gestor_nome: string | null;
      gestor_whatsapp: string | null;
    }>();

  if (!nota) {
    return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);
  }
  // Nota descartada (fornecedor filtrado) não vai pro gestor — recupere antes.
  if (nota.descartada === 1) {
    return c.json({ ok: false, erro: 'Esta nota está descartada — recupere-a antes de enviar.' }, 400);
  }
  // Nota de estoque não vai pro gestor regional — quem decide é o pessoal do
  // estoque, na área deles. Ela fica na fila do estoque até ser autorizada.
  if (nota.eh_estoque === 1) {
    return c.json(
      { ok: false, erro: 'Esta é uma nota de estoque — ela é conferida pelo pessoal do estoque, não vai pro gestor.' },
      400
    );
  }
  // Agenciamento de carga / despachante: fica no sistema pra consulta, mas não
  // entra na fila de aprovador nenhum — quem trata é o próprio Guilherme.
  if (nota.classe === 'carga') {
    return c.json(
      {
        ok: false,
        erro: 'Esta é uma nota de agenciamento de carga/despachante — ela não vai pra aprovador, você mesmo trata.',
      },
      400
    );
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

  // Delegação (Fase 2): se o gestor da nota está em delegação vigente, a nota é
  // REATRIBUÍDA ao suplente neste envio — o link vai pro WhatsApp dele, o PIN e
  // a fila passam a ser dele. gestor_id muda de verdade (auditado), como no
  // override do lote. Uma hop só; suplente inativo é ignorado (resolver exige
  // ativo).
  const delegacao = await resolverDelegacaoVigente(c.env.DB, nota.gestor_id, hojeYmd(new Date()));
  const destinoNome = delegacao ? delegacao.suplente_nome : nota.gestor_nome;
  const destinoWhatsapp = delegacao ? delegacao.suplente_whatsapp : nota.gestor_whatsapp;

  const eventoAuditoria = (tipoEvento: string, detalhes: Record<string, unknown>) =>
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(crypto.randomUUID(), id, tipoEvento, JSON.stringify(detalhes), ip, userAgent, agora);

  // Transição atômica: só (re)envia se a nota ainda não foi decidida. Fecha a
  // corrida entre o SELECT lá em cima e este UPDATE (ex.: o gestor autoriza
  // pelo link no mesmo instante em que o admin reenvia). Sem a guarda de
  // status, o reenvio REVERTIA uma nota já autorizada de volta pra fila e
  // podia perder o pagamento. Reenvio de recusada zera motivo/respondida
  // antigos (senão a nota fica "aguardando" carregando o motivo velho). Ver
  // análise 08/07/2026. Quando há delegação, o mesmo UPDATE reatribui gestor_id.
  const transicao = await c.env.DB.prepare(
    delegacao
      ? `UPDATE notas
            SET status = 'enviada_gestor', gestor_id = ?, motivo_recusa = NULL, respondida_em = NULL,
                motivo_roteamento = 'DELEGACAO', motivo_roteamento_ref = ?, atualizada_em = ?
          WHERE id = ? AND status IN ('recebida', 'enviada_gestor', 'recusada')`
      : `UPDATE notas
            SET status = 'enviada_gestor', motivo_recusa = NULL, respondida_em = NULL, atualizada_em = ?
          WHERE id = ? AND status IN ('recebida', 'enviada_gestor', 'recusada')`
  )
    .bind(
      ...(delegacao
        ? [delegacao.suplente_id, delegacao.suplente_nome, agora, id]
        : [agora, id])
    )
    .run();
  if (transicao.meta.changes !== 1) {
    return c.json(
      { ok: false, erro: 'Esta nota já foi autorizada — não faz sentido reenviar o link.' },
      409
    );
  }

  const comandos = [
    // Reenvio invalida QUALQUER token anterior ainda ativo (seção 7.1)
    c.env.DB.prepare(`UPDATE tokens SET status = 'invalidado' WHERE nota_id = ? AND status = 'ativo'`).bind(
      id
    ),
    c.env.DB.prepare(
      `INSERT INTO tokens (id, nota_id, token_hash, status, expira_em, criado_em)
       VALUES (?, ?, ?, 'ativo', ?, ?)`
    ).bind(crypto.randomUUID(), id, tokenHash, expiraEm, agora),
    eventoAuditoria('link_gerado', { expira_em: expiraEm }),
  ];
  if (delegacao) {
    comandos.push(
      eventoAuditoria('delegacao_aplicada', {
        de: nota.gestor_id,
        para: delegacao.suplente_id,
        delegacao_id: delegacao.delegacao_id,
      })
    );
  }
  if (ehReenvio) {
    comandos.push(eventoAuditoria('reenvio', { status_anterior: nota.status }));
  }
  comandos.push(eventoAuditoria('link_enviado', { gestor: destinoNome, delegado: !!delegacao }));
  await c.env.DB.batch(comandos);

  const magicLink = `${baseUrl}/a/${token}`;
  const waUrl = montarLinkWhatsApp({
    gestorNome: destinoNome,
    gestorWhatsapp: destinoWhatsapp,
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
// ---------------------------------------------------------------------------
// 9.4 — AÇÕES EM LOTE com "plano consumível" (inspiração: `terraform plan`).
// O requisito do Guilherme é explícito: ação em lote NÃO pode esconder alerta.
// São DUAS rotas:
//   1. POST /plano-lote   — calcula e MOSTRA o que vai acontecer, linha a
//      linha, com bloqueios e avisos (fornecedor bloqueado, recusa parecida…);
//   2. POST /aplicar-lote — executa EXATAMENTE o plano exibido: o cliente
//      devolve cada id COM o status que apareceu na tela, e cada UPDATE é
//      guardado por esse status. Se a nota mudou nesse meio-tempo (o gestor
//      respondeu, alguém editou), ela sai como "mudou desde o plano" em vez de
//      ser alterada em silêncio. Sem isso, o que você confirma e o que
//      acontece podem divergir.
// ---------------------------------------------------------------------------

const ACOES_LOTE = ['trocar_aprovador', 'autorizar_admin'] as const;
type AcaoLote = (typeof ACOES_LOTE)[number];
const MAX_LOTE = 100;

/** Status em que cada ação pode mexer. */
const STATUS_PERMITIDOS: Record<AcaoLote, string[]> = {
  trocar_aprovador: ['recebida', 'enviada_gestor', 'recusada'],
  autorizar_admin: ['recebida', 'enviada_gestor', 'recusada'],
};

type LinhaPlano = {
  id: string;
  numero: string | null;
  emitente_nome: string | null;
  emitente_cnpj: string | null;
  valor: number | null;
  status: string;
  descartada: number;
  gestor_id: string | null;
  gestor_nome: string | null;
  rota_estoque: number;
  fornecedor_estado: string | null;
  guia_ativa: string | null;
};

/** Lê as notas do lote + o contexto que os avisos precisam, numa viagem. */
async function carregarLinhasDoLote(db: D1Database, ids: string[]): Promise<LinhaPlano[]> {
  const linhas: LinhaPlano[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const bloco = ids.slice(i, i + 50);
    const { results } = await db
      .prepare(
        `SELECT n.id, n.numero, n.emitente_nome, n.emitente_cnpj, n.valor, n.status,
                n.descartada, n.gestor_id, g.nome AS gestor_nome, n.rota_estoque,
                f.estado AS fornecedor_estado,
                (SELECT gp.numero FROM guia_notas gn JOIN guias_pagamento gp ON gp.id = gn.guia_id
                  WHERE gn.nota_id = n.id AND gp.status = 'ativa' LIMIT 1) AS guia_ativa
           FROM notas n
           LEFT JOIN gestores g ON g.id = n.gestor_id
           LEFT JOIN fornecedores f ON f.cnpj = n.emitente_cnpj
          WHERE n.id IN (${bloco.map(() => '?').join(',')})`
      )
      .bind(...bloco)
      .all<LinhaPlano>();
    linhas.push(...(results ?? []));
  }
  return linhas;
}

/** Recusa parecida (mesma regra do C3: mesmo CNPJ E (mesmo número OU valor
 *  ±5%)) pro lote INTEIRO numa consulta só — em vez de uma por nota. */
async function recusasParecidasDoLote(
  db: D1Database,
  ids: string[]
): Promise<Map<string, { numero: string | null; motivo: string | null }>> {
  const mapa = new Map<string, { numero: string | null; motivo: string | null }>();
  for (let i = 0; i < ids.length; i += 50) {
    const bloco = ids.slice(i, i + 50);
    const { results } = await db
      .prepare(
        `SELECT n.id, r.numero AS recusa_numero, r.motivo_recusa
           FROM notas n
           JOIN notas r ON r.emitente_cnpj = n.emitente_cnpj AND r.status = 'recusada' AND r.id != n.id
                       AND r.descartada = 0
                       AND (r.numero = n.numero
                            OR (n.valor IS NOT NULL AND r.valor IS NOT NULL AND n.valor > 0
                                AND ABS(r.valor - n.valor) * 100 <= 5 * n.valor))
          WHERE n.id IN (${bloco.map(() => '?').join(',')}) AND n.emitente_cnpj IS NOT NULL`
      )
      .bind(...bloco)
      .all<{ id: string; recusa_numero: string | null; motivo_recusa: string | null }>();
    for (const r of results ?? []) {
      if (!mapa.has(r.id)) mapa.set(r.id, { numero: r.recusa_numero, motivo: r.motivo_recusa });
    }
  }
  return mapa;
}

function lerIdsDoLote(v: unknown): { ok: true; ids: string[] } | { ok: false; erro: string } {
  if (!Array.isArray(v) || v.length === 0) return { ok: false, erro: 'Selecione ao menos uma nota.' };
  if (v.length > MAX_LOTE) return { ok: false, erro: `No máximo ${MAX_LOTE} notas por vez.` };
  const ids = [...new Set(v.filter((x): x is string => typeof x === 'string' && x.trim() !== ''))];
  if (ids.length === 0) return { ok: false, erro: 'Nenhuma nota válida na seleção.' };
  return { ok: true, ids };
}

// POST /api/notas/:id/agendamento — { minutos } | { cancelar: true } — controle
// da JANELA DE ARREPENDIMENTO (item 1) na linha da nota:
//   cancelar  -> a nota fica parada esperando você (fluxo manual de sempre);
//   minutos   -> (re)agenda pra daqui a N minutos ("me dá mais tempo").
// "Enviar agora" não passa por aqui: é o enviar-whatsapp de sempre, que já
// limpa o agendamento na transição.
notasRouter.post('/:id/agendamento', async (c) => {
  const id = c.req.param('id');
  const usuario = c.get('usuario');
  let corpo: { minutos?: unknown; cancelar?: unknown } = {};
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  const cancelar = corpo.cancelar === true;
  let enviarEm: string | null = null;
  if (!cancelar) {
    const m = corpo.minutos;
    if (typeof m !== 'number' || !Number.isInteger(m) || m < 1 || m > 1440) {
      return c.json({ ok: false, erro: 'Informe os minutos (1 a 1440) ou cancelar: true.' }, 400);
    }
    enviarEm = new Date(Date.now() + m * 60 * 1000).toISOString();
  }

  // Só mexe em nota que ainda está esperando (o cron só olha 'recebida').
  // envio_cancelado (0067): o "✕" fica registrado pra varredura de resgate do
  // cron NÃO reagendar por cima do cancelamento; reagendar na mão limpa a flag.
  const r = await c.env.DB.prepare(
    `UPDATE notas SET enviar_em = ?, envio_cancelado = ?, atualizada_em = ?
      WHERE id = ? AND status = 'recebida' AND descartada = 0`
  )
    .bind(enviarEm, cancelar ? 1 : 0, new Date().toISOString(), id)
    .run();
  if (r.meta.changes !== 1) {
    return c.json(
      { ok: false, erro: 'Esta nota não está mais aguardando envio (já saiu, foi decidida ou está na lixeira).' },
      409
    );
  }

  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, ?, 'agendamento_alterado', ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      id,
      JSON.stringify({ por: usuario.nome, cancelado: cancelar, enviar_em: enviarEm }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      new Date().toISOString()
    )
    .run();

  return c.json({ ok: true, enviar_em: enviarEm });
});

// POST /api/notas/plano-lote — { nota_ids, acao, destino? } → o PLANO.
notasRouter.post('/plano-lote', async (c) => {
  let corpo: { nota_ids?: unknown; acao?: unknown; destino?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const lidos = lerIdsDoLote(corpo.nota_ids);
  if (!lidos.ok) return c.json({ ok: false, erro: lidos.erro }, 400);
  const acao = corpo.acao as AcaoLote;
  if (!ACOES_LOTE.includes(acao)) return c.json({ ok: false, erro: 'Ação de lote desconhecida.' }, 400);

  // Destino só importa na troca de aprovador; validado aqui pra o plano já
  // dizer o nome certo (e não descobrir o erro só no aplicar).
  let destinoNome: string | null = null;
  const destino = typeof corpo.destino === 'string' ? corpo.destino.trim() : '';
  if (acao === 'trocar_aprovador') {
    if (destino === '') return c.json({ ok: false, erro: 'Escolha o aprovador de destino.' }, 400);
    if (destino === 'estoque') {
      destinoNome = 'Estoque (fila compartilhada)';
    } else {
      const g = await c.env.DB.prepare('SELECT nome FROM gestores WHERE id = ? AND ativo = 1')
        .bind(destino)
        .first<{ nome: string }>();
      if (!g) return c.json({ ok: false, erro: 'Aprovador não encontrado ou inativo.' }, 400);
      destinoNome = g.nome;
    }
  }

  const linhas = await carregarLinhasDoLote(c.env.DB, lidos.ids);
  const recusas =
    acao === 'autorizar_admin' ? await recusasParecidasDoLote(c.env.DB, lidos.ids) : new Map();

  const itens = linhas.map((n) => {
    const avisos: string[] = [];
    let bloqueio: string | null = null;

    if (n.descartada === 1) bloqueio = 'Está na lixeira — recupere antes.';
    else if (!STATUS_PERMITIDOS[acao].includes(n.status)) {
      bloqueio =
        n.status === 'enviada_financeiro'
          ? 'Já está paga.'
          : n.status === 'autorizada'
            ? 'Já está autorizada.'
            : `Situação "${n.status}" não permite esta ação.`;
    } else if (acao === 'trocar_aprovador' && n.guia_ativa) {
      // Trocar destino de nota já em guia ativa não é bloqueio de integridade,
      // mas merece aviso alto (a guia congelou valor e fornecedor).
      avisos.push(`Está na guia de pagamento ${n.guia_ativa}.`);
    }

    if (n.fornecedor_estado === 'bloqueado') avisos.push('Fornecedor BLOQUEADO no cadastro.');
    else if (n.fornecedor_estado === 'inativo') avisos.push('Fornecedor marcado como inativo.');

    if (acao === 'autorizar_admin') {
      if (n.guia_ativa) avisos.push(`Já está na guia ${n.guia_ativa}.`);
      const r = recusas.get(n.id);
      if (r) {
        avisos.push(
          `Parecida com a nota ${r.numero ?? 's/nº'} que JÁ FOI RECUSADA${r.motivo ? ` — "${r.motivo}"` : ''}.`
        );
      }
      if (n.status === 'recusada') avisos.push('Esta nota foi recusada pelo aprovador.');
    }

    if (acao === 'trocar_aprovador') {
      const jaEstaLa =
        destino === 'estoque' ? n.rota_estoque === 1 : n.gestor_id === destino;
      if (jaEstaLa && !bloqueio) bloqueio = 'Já está com este destino.';
      if (n.status === 'enviada_gestor' && !bloqueio) {
        avisos.push('Já enviada — o link atual será invalidado e ela volta pra "Recebida".');
      }
    }

    return {
      id: n.id,
      numero: n.numero,
      emitente_nome: n.emitente_nome,
      valor: n.valor,
      status: n.status,
      gestor_nome: n.gestor_nome ?? (n.rota_estoque === 1 ? 'Estoque' : null),
      ok: bloqueio === null,
      bloqueio,
      avisos,
    };
  });

  // Id pedido que não existe mais no banco entra como bloqueado (honestidade:
  // o plano tem que ter uma linha por nota selecionada).
  const vistos = new Set(linhas.map((l) => l.id));
  for (const id of lidos.ids) {
    if (!vistos.has(id)) {
      itens.push({
        id,
        numero: null,
        emitente_nome: null,
        valor: null,
        status: 'inexistente',
        gestor_nome: null,
        ok: false,
        bloqueio: 'Nota não encontrada (excluída?).',
        avisos: [],
      });
    }
  }

  return c.json({
    ok: true,
    acao,
    destino: destino || null,
    destino_nome: destinoNome,
    itens,
    resumo: {
      total: itens.length,
      aplicaveis: itens.filter((i) => i.ok).length,
      bloqueadas: itens.filter((i) => !i.ok).length,
      com_aviso: itens.filter((i) => i.ok && i.avisos.length > 0).length,
    },
  });
});

// POST /api/notas/aplicar-lote — { acao, destino?, escopo?, observacao?,
// itens: [{id, status}] } — executa o plano JÁ MOSTRADO. Cada item traz o
// status que apareceu na tela; o UPDATE é guardado por ele.
notasRouter.post('/aplicar-lote', async (c) => {
  const usuario = c.get('usuario');
  let corpo: {
    acao?: unknown;
    destino?: unknown;
    escopo?: unknown;
    observacao?: unknown;
    itens?: unknown;
  };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const acao = corpo.acao as AcaoLote;
  if (!ACOES_LOTE.includes(acao)) return c.json({ ok: false, erro: 'Ação de lote desconhecida.' }, 400);

  const brutos = Array.isArray(corpo.itens) ? corpo.itens : [];
  if (brutos.length === 0) return c.json({ ok: false, erro: 'Nada pra aplicar.' }, 400);
  if (brutos.length > MAX_LOTE) return c.json({ ok: false, erro: `No máximo ${MAX_LOTE} notas por vez.` }, 400);
  const itens: { id: string; status: string }[] = [];
  for (const b of brutos) {
    const o = b as { id?: unknown; status?: unknown };
    if (typeof o?.id !== 'string' || typeof o?.status !== 'string') {
      return c.json({ ok: false, erro: 'Item inválido no plano (id/status).' }, 400);
    }
    itens.push({ id: o.id, status: o.status });
  }

  const agora = new Date().toISOString();
  const aplicadas: string[] = [];
  const divergentes: { id: string; motivo: string }[] = [];

  if (acao === 'trocar_aprovador') {
    const destino = typeof corpo.destino === 'string' ? corpo.destino.trim() : '';
    if (destino === '') return c.json({ ok: false, erro: 'Escolha o aprovador de destino.' }, 400);
    const paraEstoque = destino === 'estoque';
    let ehManutencao = 0;
    if (!paraEstoque) {
      const g = await c.env.DB.prepare('SELECT tipo FROM gestores WHERE id = ? AND ativo = 1')
        .bind(destino)
        .first<{ tipo: string }>();
      if (!g) return c.json({ ok: false, erro: 'Aprovador não encontrado ou inativo.' }, 400);
      ehManutencao = g.tipo === 'manutencao' ? 1 : 0;
    }

    for (const item of itens) {
      // Guardado pelo status DO PLANO: mudou no meio → não aplica.
      const r = paraEstoque
        ? await c.env.DB.prepare(
            `UPDATE notas SET rota_estoque = 1, gestor_id = NULL, placa_ausente = 0,
                    status = CASE WHEN status = 'enviada_gestor' THEN 'recebida' ELSE status END,
                    motivo_roteamento = 'ROTA_ESTOQUE', motivo_roteamento_ref = NULL,
                    atualizada_em = ?
              WHERE id = ? AND status = ? AND descartada = 0`
          )
            .bind(agora, item.id, item.status)
            .run()
        : await c.env.DB.prepare(
            `UPDATE notas
                SET gestor_id = ?, rota_estoque = 0,
                    placa_ausente = CASE WHEN placa IS NULL AND ? = 1
                                          AND COALESCE((SELECT placa_dispensada FROM fornecedores WHERE cnpj = notas.emitente_cnpj), 0) = 0
                                         THEN 1 ELSE 0 END,
                    status = CASE WHEN status = 'enviada_gestor' THEN 'recebida' ELSE status END,
                    motivo_roteamento = 'OVERRIDE_LOTE', motivo_roteamento_ref = NULL,
                    atualizada_em = ?
              WHERE id = ? AND status = ? AND descartada = 0`
          )
            .bind(destino, ehManutencao, agora, item.id, item.status)
            .run();

      if (r.meta.changes !== 1) {
        divergentes.push({ id: item.id, motivo: 'mudou desde o plano — não foi alterada' });
        continue;
      }
      aplicadas.push(item.id);
      // Trocar destino mata o link antigo (ele dá acesso à FILA do gestor).
      await c.env.DB.batch([
        c.env.DB.prepare(
          `UPDATE tokens SET status = 'invalidado' WHERE nota_id = ? AND status = 'ativo'`
        ).bind(item.id),
        c.env.DB.prepare(
          `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
           VALUES (?, ?, 'nota_editada', ?, ?, ?, ?)`
        ).bind(
          crypto.randomUUID(),
          item.id,
          JSON.stringify({
            origem: 'lote',
            por: usuario.nome,
            campo: paraEstoque ? 'rota_estoque' : 'gestor_id',
            depois: paraEstoque ? 'estoque' : destino,
          }),
          c.req.header('cf-connecting-ip') ?? null,
          c.req.header('user-agent') ?? null,
          agora
        ),
      ]);
    }

    // Escopo "padrão": além das notas, grava o padrão dos fornecedores
    // envolvidos (mesma distinção do 9.2, agora em massa).
    let padroesDefinidos = 0;
    if (corpo.escopo === 'padrao' && aplicadas.length > 0) {
      const linhas = await carregarLinhasDoLote(c.env.DB, aplicadas);
      const cnpjs = [...new Set(linhas.map((l) => l.emitente_cnpj).filter((x): x is string => !!x))];
      for (const cnpj of cnpjs) {
        const r = await c.env.DB.prepare(
          `UPDATE fornecedores SET destinatario_id = ?, rota_estoque = ?, atualizado_em = ? WHERE cnpj = ?`
        )
          .bind(paraEstoque ? null : destino, paraEstoque ? 1 : 0, agora, cnpj)
          .run();
        padroesDefinidos += r.meta.changes ?? 0;
      }
      if (padroesDefinidos > 0) {
        await c.env.DB.prepare(
          `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
           VALUES (?, NULL, 'fornecedor_editado', ?, ?, ?, ?)`
        ).bind(
          crypto.randomUUID(),
          JSON.stringify({
            acao: 'padrao_definido_em_lote',
            por: usuario.nome,
            para: paraEstoque ? 'estoque' : destino,
            fornecedores: padroesDefinidos,
          }),
          c.req.header('cf-connecting-ip') ?? null,
          c.req.header('user-agent') ?? null,
          agora
        ).run();
      }
    }

    return c.json({
      ok: true,
      acao,
      aplicadas: aplicadas.length,
      divergentes,
      padroes_definidos: padroesDefinidos,
    });
  }

  // --- autorizar_admin em lote ---
  const observacao =
    typeof corpo.observacao === 'string' && corpo.observacao.trim() !== ''
      ? corpo.observacao.trim().slice(0, 500)
      : null;

  for (const item of itens) {
    // Mesma transição da rota de nota única (inclusive o cuidado de NÃO gravar
    // respondida_em/ressalva: SLA e score medem o GESTOR, não o admin), só que
    // guardada TAMBÉM pelo status do plano.
    const r = await c.env.DB.prepare(
      `UPDATE notas SET status = 'autorizada', motivo_recusa = NULL, decisao_origem = 'admin',
              decidido_por = ?, atualizada_em = ?
        WHERE id = ? AND status = ? AND descartada = 0`
    )
      .bind(usuario.nome, agora, item.id, item.status)
      .run();
    if (r.meta.changes !== 1) {
      divergentes.push({ id: item.id, motivo: 'mudou desde o plano — não foi autorizada' });
      continue;
    }
    aplicadas.push(item.id);
    const detalhes: Record<string, unknown> = { origem: 'admin', por: usuario.nome, lote: true };
    if (observacao) detalhes.observacao = observacao;
    await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE tokens SET status = 'invalidado' WHERE nota_id = ? AND status = 'ativo'`
      ).bind(item.id),
      c.env.DB.prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         VALUES (?, ?, 'autorizada', ?, ?, ?, ?)`
      ).bind(
        crypto.randomUUID(),
        item.id,
        JSON.stringify(detalhes),
        c.req.header('cf-connecting-ip') ?? null,
        c.req.header('user-agent') ?? null,
        agora
      ),
    ]);
  }

  return c.json({ ok: true, acao, aplicadas: aplicadas.length, divergentes });
});

notasRouter.post('/enviar-lote', async (c) => {
  if (!c.env.TOKEN_SECRET) {
    console.error('TOKEN_SECRET não configurado no Worker');
    return c.json({ ok: false, erro: 'Erro interno do servidor.' }, 500);
  }

  // Trava do "link sempre válido" (igual à rota de nota única): base torta =
  // lote inteiro barrado antes de tocar em qualquer nota.
  let baseUrl: string;
  try {
    baseUrl = normalizarBaseUrl(c.env.PUBLIC_BASE_URL);
  } catch (erro) {
    console.error('PUBLIC_BASE_URL inválida — envio em lote barrado:', erro);
    return c.json(
      { ok: false, erro: 'Configuração do link do sistema está inválida — nada foi enviado. Avise o suporte.' },
      500
    );
  }

  let corpo: { nota_ids?: unknown; override_gestor_id?: unknown; estoque?: unknown; modo?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  // Etapa 5: "pedir códigos de estoque" marcado no envio vale pro lote inteiro
  const marcarEstoque = corpo.estoque === true;
  // Modo do envio: 'link' (padrão — mensagem com o link de autorização) ou
  // 'aviso' (mensagem com o link da PÁGINA PERMANENTE do aprovador, /p/…).
  // Qualquer valor estranho cai no padrão. O modo só muda a MENSAGEM final:
  // toda a mecânica (transições, token novo por nota, eventos, lotes) fica
  // idêntica — o SLA continua medindo e o magic link segue como fallback.
  const modoAviso = corpo.modo === 'aviso';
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
    `SELECT n.id, n.status, n.numero, n.emitente_nome, n.valor, n.data_emissao, n.placa, n.classe,
            (n.rota_estoque = 1 OR COALESCE(f.rota_estoque, 0) = 1) AS eh_estoque,
            g.id AS gestor_id, g.nome AS gestor_nome, g.whatsapp AS gestor_whatsapp,
            g.tipo AS gestor_tipo,
            (g.pin_hash IS NOT NULL) AS gestor_tem_pin,
            COALESCE(f.placa_dispensada, 0) AS fornecedor_dispensa_placa
     FROM notas n
     LEFT JOIN gestores g ON g.id = n.gestor_id
     LEFT JOIN fornecedores f ON f.cnpj = n.emitente_cnpj
     WHERE n.id IN (${placeholders}) AND n.descartada = 0`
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
      classe: string | null;
      eh_estoque: number;
      gestor_id: string | null;
      gestor_nome: string | null;
      gestor_whatsapp: string | null;
      gestor_tipo: string | null;
      gestor_tem_pin: number;
      fornecedor_dispensa_placa: number;
    }>();

  const agora = new Date().toISOString();
  const expiraEm = new Date(Date.now() + VALIDADE_TOKEN_MS).toISOString();
  const ip = c.req.header('cf-connecting-ip') ?? null;
  const userAgent = c.req.header('user-agent') ?? null;
  const ENVIAVEIS = new Set(['recebida', 'enviada_gestor', 'recusada']);

  const ignorados: { nota_id: string; motivo: string }[] = [];
  // Estágio 8: agrupa as notas efetivamente enviadas por gestor pra criar UM
  // lote por gestor (o sino avisa quando ele conclui todas).
  const lotesPorGestor = new Map<string, { gestor_nome: string; nota_ids: string[] }>();
  // agrupa por gestor pra montar um link por gestor no fim. `tipo` é o tipo do
  // DESTINO (manutencao/avulso) — o modo 'aviso' só vale pra quem NÃO é
  // manutenção; null (delegação, que não carrega o tipo do suplente) também
  // cai na mensagem normal de lote.
  const porGestor = new Map<
    string,
    {
      gestor_nome: string;
      gestor_whatsapp: string;
      tem_pin: boolean;
      tipo: string | null;
      quantidade: number;
      magic_url: string;
    }
  >();

  // O envio roda em DUAS fases pra fechar a corrida com a aprovação pelo link
  // (análise 08/07/2026): a FASE 1 executa só os UPDATEs de status, guardados
  // por `WHERE status IN (...)` — se a nota virou 'autorizada' entre o SELECT
  // e o UPDATE, ele casa 0 linhas e não reverte a aprovação. A FASE 2 gera
  // token/eventos APENAS pras notas cuja transição casou (senão a nota
  // decidida ganharia token novo órfão, auditoria falsa de link_enviado e
  // entraria na contagem devolvida ao admin).
  type Candidata = {
    nota: (typeof notas)[number];
    destinoId: string;
    destinoNome: string;
    destinoWhatsapp: string;
    destinoTemPin: boolean;
    /** tipo do destino (manutencao/avulso); null quando veio de delegação */
    destinoTipo: string | null;
    trocouGestor: boolean;
    /** id da delegação, quando o destino veio de delegação (não de override) */
    delegacaoId: string | null;
    cmdStatus: D1PreparedStatement;
  };
  const candidatas: Candidata[] = [];
  const hoje = hojeYmd(new Date());

  for (const nota of notas) {
    if (!ENVIAVEIS.has(nota.status)) {
      ignorados.push({ nota_id: nota.id, motivo: 'já autorizada ou finalizada' });
      continue;
    }
    // Agenciamento de carga / despachante: consta no sistema, mas não vai pra
    // fila de aprovador — quem trata é o próprio Guilherme.
    if (nota.classe === 'carga') {
      ignorados.push({ nota_id: nota.id, motivo: 'agenciamento de carga/despachante (você trata)' });
      continue;
    }
    // Nota de estoque não vai pro gestor — é conferida na área do estoque.
    if (nota.eh_estoque === 1) {
      ignorados.push({ nota_id: nota.id, motivo: 'nota de estoque (conferida pelo estoque)' });
      continue;
    }
    // Destino do envio, em ordem de prioridade:
    //   1) override do lote (escolha explícita do admin — sempre vence);
    //   2) delegação vigente do gestor da nota (Fase 2 — vai pro suplente);
    //   3) o próprio gestor da nota.
    // A delegação só é consultada quando NÃO há override. É uma query por nota
    // (teto de 200/lote) — aceitável pra um envio manual e esporádico; se um
    // dia virar gargalo, dá pra pré-carregar as delegações vigentes num Map.
    const delegacao =
      !override && nota.gestor_id
        ? await resolverDelegacaoVigente(c.env.DB, nota.gestor_id, hoje)
        : null;
    const destinoId = override ? override.id : delegacao ? delegacao.suplente_id : nota.gestor_id;
    const destinoNome = override ? override.nome : delegacao ? delegacao.suplente_nome : nota.gestor_nome;
    const destinoWhatsapp = override
      ? override.whatsapp
      : delegacao
        ? delegacao.suplente_whatsapp
        : nota.gestor_whatsapp;
    const destinoTemPin = override
      ? override.tem_pin
      : delegacao
        ? delegacao.suplente_tem_pin
        : nota.gestor_tem_pin === 1;
    const destinoTipo = override ? override.tipo : delegacao ? null : nota.gestor_tipo;
    if (!destinoId || !destinoWhatsapp || !destinoNome) {
      ignorados.push({ nota_id: nota.id, motivo: 'sem gestor definido' });
      continue;
    }
    const trocouGestor = override !== null && nota.gestor_id !== override.id;

    // No override, a nota passa a ser DAQUELE aprovador (é a fila dele que
    // vai mostrá-la) e o placa_ausente é recalculado pelo tipo dele. O
    // "pedir códigos de estoque" (Etapa 5) só LIGA a flag — nunca desliga.
    // Zera motivo/respondida ao reenviar recusada. A delegação também reatribui
    // gestor_id (sem recalcular placa_ausente — a exigência de placa segue o
    // fornecedor/nota, não a região do suplente).
    const setEstoque = marcarEstoque ? ', estoque = 1' : '';
    // Item 3 — carimbo de proveniência: quando o destino MUDA aqui, o motivo
    // antigo deixa de valer. Override do lote e delegação carimbam o seu.
    const cmdStatus = override
      ? c.env.DB.prepare(
          `UPDATE notas SET status = 'enviada_gestor', gestor_id = ?, placa_ausente = ?, motivo_recusa = NULL, respondida_em = NULL${setEstoque},
                  motivo_roteamento = 'OVERRIDE_LOTE', motivo_roteamento_ref = NULL, atualizada_em = ?
            WHERE id = ? AND status IN ('recebida', 'enviada_gestor', 'recusada')`
        ).bind(
          destinoId,
          calcularPlacaAusente({
            temPlaca: nota.placa !== null,
            gestorEhManutencao: override.tipo === 'manutencao',
            placaDispensada: nota.fornecedor_dispensa_placa === 1,
          }),
          agora,
          nota.id
        )
      : delegacao
        ? c.env.DB.prepare(
            `UPDATE notas SET status = 'enviada_gestor', gestor_id = ?, motivo_recusa = NULL, respondida_em = NULL${setEstoque},
                    motivo_roteamento = 'DELEGACAO', motivo_roteamento_ref = ?, atualizada_em = ?
              WHERE id = ? AND status IN ('recebida', 'enviada_gestor', 'recusada')`
          ).bind(destinoId, delegacao.suplente_nome, agora, nota.id)
        : c.env.DB.prepare(
            `UPDATE notas SET status = 'enviada_gestor', motivo_recusa = NULL, respondida_em = NULL${setEstoque}, atualizada_em = ?
              WHERE id = ? AND status IN ('recebida', 'enviada_gestor', 'recusada')`
          ).bind(agora, nota.id);

    candidatas.push({
      nota,
      destinoId,
      destinoNome,
      destinoWhatsapp,
      destinoTemPin,
      destinoTipo,
      trocouGestor,
      delegacaoId: delegacao ? delegacao.delegacao_id : null,
      cmdStatus,
    });
  }

  // Notas que estavam na seleção mas nem apareceram (id inexistente)
  const encontrados = new Set(notas.map((n) => n.id));
  for (const id of ids) {
    if (!encontrados.has(id)) ignorados.push({ nota_id: id, motivo: 'nota não encontrada' });
  }

  // FASE 1 — transições de status, em blocos (o D1 limita o tamanho do lote).
  // O batch devolve um resultado por statement, na mesma ordem.
  const transicionou: boolean[] = [];
  for (let i = 0; i < candidatas.length; i += 100) {
    const bloco = candidatas.slice(i, i + 100);
    const resultados = await c.env.DB.batch(bloco.map((cand) => cand.cmdStatus));
    for (const resultado of resultados) transicionou.push(resultado.meta.changes === 1);
  }

  // FASE 2 — token novo + auditoria só pra quem transicionou de verdade
  const comandos: D1PreparedStatement[] = [];
  for (let i = 0; i < candidatas.length; i++) {
    const {
      nota,
      destinoId,
      destinoNome,
      destinoWhatsapp,
      destinoTemPin,
      destinoTipo,
      trocouGestor,
      delegacaoId,
    } = candidatas[i];
    if (!transicionou[i]) {
      // A nota foi decidida entre o SELECT e o UPDATE (ex.: o gestor autorizou
      // pelo link enquanto o admin montava o lote)
      ignorados.push({ nota_id: nota.id, motivo: 'já autorizada ou finalizada' });
      continue;
    }

    const token = gerarToken();
    const tokenHash = await hashToken(token, c.env.TOKEN_SECRET);
    const magicLink = `${baseUrl}/a/${token}`;
    const ehReenvio = nota.status !== 'recebida'; // já tinha sido enviada antes

    // Detalhes do link_enviado — registra o override ou a delegação
    const detalhesEnvio: Record<string, unknown> = {
      gestor: destinoNome,
      lote: true,
      delegado: delegacaoId !== null,
    };
    if (modoAviso) detalhesEnvio.modo = 'aviso';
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
    if (delegacaoId) {
      comandos.push(
        c.env.DB.prepare(
          `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
           VALUES (?, ?, 'delegacao_aplicada', ?, ?, ?, ?)`
        ).bind(
          crypto.randomUUID(),
          nota.id,
          JSON.stringify({ de: nota.gestor_id, para: destinoId, delegacao_id: delegacaoId, lote: true }),
          ip,
          userAgent,
          agora
        )
      );
    }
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
      tipo: destinoTipo,
      quantidade: 0,
      magic_url: '',
    };
    g.quantidade += 1;
    g.magic_url = magicLink; // qualquer token do gestor abre a mesma fila
    porGestor.set(destinoId, g);

    const lote = lotesPorGestor.get(destinoId) ?? { gestor_nome: destinoNome, nota_ids: [] };
    lote.nota_ids.push(nota.id);
    lotesPorGestor.set(destinoId, lote);
  }

  // Estágio 8: um lote por gestor com as notas efetivamente enviadas agora.
  for (const [gestorId, lote] of lotesPorGestor) {
    const loteId = crypto.randomUUID();
    comandos.push(
      c.env.DB.prepare(
        `INSERT INTO lotes (id, gestor_id, gestor_nome, total_notas, concluido, criado_em)
         VALUES (?, ?, ?, ?, 0, ?)`
      ).bind(loteId, gestorId, lote.gestor_nome, lote.nota_ids.length, agora)
    );
    for (const notaId of lote.nota_ids) {
      comandos.push(
        c.env.DB.prepare(`INSERT INTO lote_notas (lote_id, nota_id) VALUES (?, ?)`).bind(loteId, notaId)
      );
    }
  }

  for (let i = 0; i < comandos.length; i += 100) {
    await c.env.DB.batch(comandos.slice(i, i + 100));
  }

  const enviados = await Promise.all(
    [...porGestor.entries()].map(async ([gestor_id, g]) => {
      // Modo 'aviso': a mensagem leva o link da página permanente do aprovador
      // (/p/…) em vez do link de autorização. SÓ pra quem não é de manutenção
      // (o Guilherme decidiu que manutenção fica no fluxo atual); destino de
      // delegação (tipo desconhecido, null) também fica na mensagem normal.
      const usaAviso = modoAviso && g.tipo !== null && g.tipo !== 'manutencao';
      let wa_url: string;
      if (usaAviso) {
        const linkPagina = montarLinkPagina(
          baseUrl,
          await tokenPaginaAprovador(gestor_id, c.env.TOKEN_SECRET)
        );
        wa_url = montarLinkWhatsAppAviso(
          g.gestor_whatsapp,
          g.gestor_nome,
          g.quantidade,
          linkPagina,
          g.tem_pin
        );
      } else {
        wa_url = montarLinkWhatsAppLote(
          g.gestor_whatsapp,
          g.gestor_nome,
          g.quantidade,
          g.magic_url,
          g.tem_pin
        );
      }
      return {
        gestor_id,
        gestor_nome: g.gestor_nome,
        quantidade: g.quantidade,
        magic_url: g.magic_url,
        wa_url,
        modo_aviso: usaAviso,
      };
    })
  );

  return c.json({ ok: true, enviados, ignorados });
});

// Serve um objeto do R2 (documento, boleto ou snapshot da nota)
async function responderArquivoR2(
  env: Bindings,
  notaId: string,
  coluna: 'arquivo_r2_key' | 'boleto_r2_key' | 'snapshot_r2_key' | 'danfe_r2_key',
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
        lista?: string[] | null;
        itens: (string | null)[] | null;
        geral: string | null;
        por: string;
        em: string;
      };
      const itens: { descricao: string }[] = nota.itens_json ? JSON.parse(nota.itens_json) : [];

      // Linhas da tabela: lista livre de códigos (novo) OU itens (com/sem
      // código) OU o código geral da nota (formatos antigos).
      const linhas =
        codigos.lista && codigos.lista.length > 0
          ? codigos.lista.map((codigo, i) => ({ descricao: `Código ${i + 1}`, codigo }))
          : codigos.itens && itens.length > 0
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

// GET /api/notas/:id/danfe — stream do DANFE (PDF gerado do XML de NF-e)
notasRouter.get('/:id/danfe', async (c) => {
  const resposta = await responderArquivoR2(c.env, c.req.param('id'), 'danfe_r2_key');
  return resposta ?? c.json({ ok: false, erro: 'DANFE não disponível para esta nota' }, 404);
});

// POST /api/notas/:id/gerar-danfe — (re)gera o documento auxiliar de uma nota
// que entrou por XML (botão pras notas antigas): DANFE pra NF-e, DANFSe pra
// NFS-e. Lê o XML do R2 (arquivo_r2_key .xml), desenha e guarda. 400 quando a
// nota não tem XML pra desenhar.
notasRouter.post('/:id/gerar-danfe', async (c) => {
  const id = c.req.param('id');
  const nota = await c.env.DB.prepare('SELECT arquivo_r2_key FROM notas WHERE id = ?')
    .bind(id)
    .first<{ arquivo_r2_key: string | null }>();
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada' }, 404);
  if (!nota.arquivo_r2_key?.endsWith('.xml')) {
    return c.json(
      { ok: false, erro: 'O documento auxiliar só é gerado a partir do XML — esta nota não tem XML.' },
      400
    );
  }
  const objeto = await c.env.STORAGE.get(nota.arquivo_r2_key);
  if (!objeto) return c.json({ ok: false, erro: 'XML da nota não encontrado no armazenamento.' }, 404);
  const xmlTexto = await objeto.text();
  const chave = await gerarEGuardarDanfe(c.env, id, xmlTexto);
  if (!chave) {
    return c.json(
      { ok: false, erro: 'O XML não é de NF-e nem de NFS-e nacional — documento auxiliar indisponível.' },
      400
    );
  }
  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, ?, 'danfe_gerado', ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      id,
      JSON.stringify({ r2_key: chave }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      new Date().toISOString()
    )
    .run();
  return c.json({ ok: true, nota: await montarNotaDetalhe(c.env.DB, id) });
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
