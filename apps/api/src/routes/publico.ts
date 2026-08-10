// Rotas PÚBLICAS do link do gestor. O link (token de 256 bits) identifica o
// gestor dono da nota; se esse gestor tem PIN definido, o PIN é a 2ª camada
// (só a pessoa certa aprova). Autenticado o acesso, o gestor vê a FILA dele —
// todas as notas pendentes — e aprova/recusa uma a uma. O boleto e o
// vencimento NUNCA saem por aqui (seção 7.2). O PIN viaja em cada ação (não há
// sessão) e nunca é logado; no banco só existe o HMAC do PIN.
import { Hono, type Context } from 'hono';
import { hashToken } from '../lib/tokens';
import { compararEmTempoConstante } from '../lib/senha';
import {
  estaBloqueado,
  registrarErro,
  zerarErros,
  BLOQUEIO_MINUTOS,
  MENSAGEM_BLOQUEIO,
} from '../lib/bloqueio';
import { normalizarPlaca, normalizarPlacas } from '../lib/placa';
import { buscarRecusaSemelhante } from '../lib/alertas';
import { verificarLotesConcluidos } from '../lib/lote';
import { arrayBufferParaBase64 } from '../lib/ia-extracao';
import { coletarArquivos, primeiroTexto, salvarAnexos } from '../lib/anexos';
import { devolverNota, aprovadoresParaIndicar } from '../lib/devolucao';

type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
  TOKEN_SECRET: string;
  SESSION_SECRET: string;
  /** Workers AI (binding [ai] no wrangler.toml) — Whisper da recusa por voz.
   *  Tipado à mão pra não depender da versão do @cloudflare/workers-types. */
  AI: { run: (modelo: string, entradas: Record<string, unknown>) => Promise<unknown> };
};

const publicoRouter = new Hono<{ Bindings: Bindings }>();

// ---- Rate limiting básico (por IP, janela de 1 minuto) ----
const LIMITE_POR_MINUTO = 30;
const janelas = new Map<string, { contagem: number; zeraEm: number }>();

function estourouLimite(ip: string): boolean {
  const agora = Date.now();
  const janela = janelas.get(ip);
  if (!janela || agora > janela.zeraEm) {
    if (janelas.size > 5000) janelas.clear();
    janelas.set(ip, { contagem: 1, zeraEm: agora + 60_000 });
    return false;
  }
  janela.contagem += 1;
  return janela.contagem > LIMITE_POR_MINUTO;
}

publicoRouter.use('*', async (c, next) => {
  const ip = c.req.header('cf-connecting-ip') ?? 'desconhecido';
  if (estourouLimite(ip)) {
    return c.json({ ok: false, erro: 'Muitas tentativas. Aguarde um minuto e tente de novo.' }, 429);
  }
  await next();
});

// ---- Resolução do token ----

type TokenResolvido = {
  token_id: string;
  token_status: string;
  expira_em: string;
  nota_id: string;
  gestor_id: string | null;
  gestor_nome: string | null;
  pin_hash: string | null;
  /** 1 = aprovador ATIVO. Desativar alguém em Configurações precisa cortar o
   * acesso pelos links JÁ enviados (26/07/2026) — antes, quem saía da empresa
   * seguia abrindo a fila por até 7 dias. ⚠️ Não dá pra filtrar `ativo = 1` no
   * LEFT JOIN: o pin_hash viria nulo e o inativo entraria SEM PIN. Por isso o
   * campo é lido e o token tratado como INVALIDADO em `situacaoDoToken`. */
  gestor_ativo: number | null;
};

async function resolverToken(env: Bindings, tokenApresentado: string): Promise<TokenResolvido | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(tokenApresentado)) return null;

  const hash = await hashToken(tokenApresentado, env.TOKEN_SECRET);
  const linha = await env.DB.prepare(
    `SELECT t.id AS token_id, t.status AS token_status, t.expira_em,
            n.id AS nota_id, n.gestor_id,
            g.nome AS gestor_nome, g.pin_hash, g.ativo AS gestor_ativo
     FROM tokens t
     JOIN notas n ON n.id = t.nota_id
     LEFT JOIN gestores g ON g.id = n.gestor_id
     WHERE t.token_hash = ?`
  )
    .bind(hash)
    .first<TokenResolvido>();
  if (!linha) return null;

  if (linha.token_status === 'ativo' && linha.expira_em < new Date().toISOString()) {
    await env.DB.prepare(`UPDATE tokens SET status = 'expirado' WHERE id = ? AND status = 'ativo'`)
      .bind(linha.token_id)
      .run();
    linha.token_status = 'expirado';
  }
  return linha;
}

type Situacao = 'ativa' | 'expirada' | 'invalidada';

function situacaoDoToken(linha: { token_status: string; gestor_ativo: number | null }): Situacao {
  const statusToken = linha.token_status;
  // Aprovador DESATIVADO (ou nota sem gestor resolvido) → o link morre na hora,
  // mesmo dentro dos 7 dias (26/07/2026). A assinatura recebe a LINHA de
  // propósito: obriga todos os pontos de entrada a passarem pela checagem.
  if (linha.gestor_ativo !== 1) return 'invalidada';
  if (statusToken === 'ativo') return 'ativa';
  if (statusToken === 'invalidado') return 'invalidada';
  // Só 'ativo' abre a fila. 'expirado', 'consumido' (tokens ANTIGOS já usados,
  // da era pré-fila) e qualquer status inesperado NÃO dão acesso. Antes
  // 'consumido' caía em 'ativa', então um link velho já usado E vencido
  // continuava abrindo a fila do gestor (furava uso único + expiração de 7
  // dias). Ver análise 08/07/2026.
  return 'expirada';
}

/** Valida o PIN apresentado contra o hash do gestor (tempo constante). Se o
 *  gestor não tem PIN, o acesso é liberado sem PIN. */
async function pinConfere(
  env: Bindings,
  pinHash: string | null,
  pinApresentado: unknown
): Promise<boolean> {
  if (!pinHash) return true; // gestor sem PIN definido
  if (typeof pinApresentado !== 'string' || !/^\d{4,6}$/.test(pinApresentado)) return false;
  const hash = await hashToken(pinApresentado, env.SESSION_SECRET);
  return compararEmTempoConstante(hash, pinHash);
}

/**
 * pinConfere + bloqueio PERSISTIDO no D1 (lib/bloqueio.ts): 5 erros seguidos
 * bloqueiam o PIN do GESTOR por 15 min (o rate limit em memória lá de cima é
 * por isolate e não segura força bruta sozinho no Cloudflare). Devolve uma
 * Response de erro pronta pra retornar, ou null quando o acesso está liberado.
 * Bloquear por gestor (e não por IP/token) impede tentativa paralela por
 * vários links; o bloqueio entra na auditoria da nota do link.
 */
async function validarPinComBloqueio(
  c: Context<{ Bindings: Bindings }>,
  linha: TokenResolvido,
  pinApresentado: unknown
): Promise<Response | null> {
  if (!linha.pin_hash || !linha.gestor_id) return null; // gestor sem PIN: fluxo antigo

  const chave = `pin:${linha.gestor_id}`;
  if (await estaBloqueado(c.env.DB, chave)) {
    return c.json({ ok: false, erro: MENSAGEM_BLOQUEIO }, 429);
  }

  if (await pinConfere(c.env, linha.pin_hash, pinApresentado)) {
    await zerarErros(c.env.DB, chave); // acerto zera o contador
    return null;
  }

  const { bloqueou } = await registrarErro(c.env.DB, chave);
  if (bloqueou) {
    await registrarEvento(
      c.env,
      linha.nota_id,
      'pin_bloqueado',
      { gestor_id: linha.gestor_id, minutos: BLOQUEIO_MINUTOS },
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null
    );
    return c.json({ ok: false, erro: MENSAGEM_BLOQUEIO }, 429);
  }
  // Sem contagem regressiva na mensagem — não dar régua pro atacante
  return c.json({ ok: false, erro: 'PIN incorreto.' }, 401);
}

// ---- Passe de acesso ao documento ----
// O documento da nota é aberto por um <a href> (que não manda PIN nem header
// de sessão). Pra não deixar o documento sair só com o link — driblando a 2ª
// camada, que é o PIN — a /fila emite, DEPOIS de conferir o PIN, um "passe"
// curto assinado (HMAC com SESSION_SECRET) preso ao gestor. O /arquivo exige
// esse passe quando o gestor tem PIN. Quem tem o link mas não o PIN nunca
// consegue um passe válido. Ver análise 08/07/2026 (documento vazava sem PIN).
// Validade de 2h: o passe só é emitido na /fila (não se renova sozinho), então
// precisa cobrir a sessão inteira de um gestor revisando um lote grande com
// calma — com menos (30 min), o "Ver a nota" morria no meio da revisão e o
// gestor teria que recarregar e redigitar o PIN. O custo é que uma URL de
// /arquivo vazada (com o passe na query) vale por até 2h; aceitável, porque
// ela só existe pra quem já passou pelo PIN.
const VALIDADE_PASSE_ARQUIVO_MS = 2 * 60 * 60 * 1000; // 2 horas

// Exportados: a página permanente do aprovador (routes/aprovador.ts) usa o
// MESMO passe (assinado com SESSION_SECRET, preso ao gestor) pros arquivos.
export async function emitirPasseArquivo(env: { SESSION_SECRET: string }, gestorId: string): Promise<string> {
  const expira = Date.now() + VALIDADE_PASSE_ARQUIVO_MS;
  const assinatura = await hashToken(`${gestorId}.${expira}`, env.SESSION_SECRET);
  return `${expira}.${assinatura}`;
}

/** Página amigável pro passe vencido (D3 do plano Mesa): o "Ver a nota" abre
 *  numa aba nova — devolver JSON cru parecia "sistema quebrado" pro gestor.
 *  Exportada: a página do aprovador (routes/aprovador.ts) usa a mesma. */
export function paginaPasseVencido(): Response {
  const html =
    '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Acesso vencido</title></head>' +
    '<body style="font-family:system-ui,-apple-system,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;background:#f4f6f8;margin:0">' +
    '<div style="max-width:420px;padding:32px;text-align:center">' +
    '<div style="font-size:44px" aria-hidden>&#9200;</div>' +
    '<h1 style="font-size:20px;color:#1e293b;margin:12px 0 8px">Este acesso venceu</h1>' +
    '<p style="color:#475569;font-size:15px;line-height:1.6;margin:0">Por seguran&ccedil;a, a visualiza&ccedil;&atilde;o de documentos expira depois de um tempo.<br><br>' +
    '<b>Volte pra aba anterior, recarregue a p&aacute;gina e digite seu PIN de novo</b> &mdash; o bot&atilde;o &ldquo;Ver a nota&rdquo; volta a funcionar.</p>' +
    '</div></body></html>';
  return new Response(html, {
    status: 410,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff' },
  });
}

export async function passeArquivoValido(
  env: { SESSION_SECRET: string },
  gestorId: string,
  passe: unknown
): Promise<boolean> {
  if (typeof passe !== 'string') return false;
  const ponto = passe.indexOf('.');
  if (ponto <= 0) return false;
  const expira = Number(passe.slice(0, ponto));
  const assinatura = passe.slice(ponto + 1);
  if (!Number.isFinite(expira) || expira < Date.now()) return false;
  const esperado = await hashToken(`${gestorId}.${expira}`, env.SESSION_SECRET);
  return compararEmTempoConstante(assinatura, esperado);
}

// Resumo público de uma nota da fila — SEM boleto, SEM dados internos
type LinhaFila = {
  id: string;
  tipo: string;
  numero: string | null;
  serie: string | null;
  emitente_nome: string | null;
  emitente_cnpj: string | null;
  uf_emitente: string | null;
  valor: number | null;
  natureza_operacao: string | null;
  data_emissao: string | null;
  placa: string | null;
  placas: string | null;
  placa_ausente: number;
  itens_json: string | null;
  resumo_ia: string | null;
  /** Resumo padrão do fornecedor (item 6) — fallback quando a nota não tem resumo */
  forn_resumo_padrao: string | null;
  /** 1 = esta nota pede códigos de estoque (flag da nota OU do fornecedor) */
  pede_estoque: number;
  arquivo_r2_key: string | null;
  /** DANFE gerado do XML (documento auxiliar) — pro "Ver a nota" do XML */
  danfe_r2_key: string | null;
};

/** Itens/serviços da nota, do mais caro pro mais barato (os sem valor ficam
 *  por último, na ordem em que vieram). Cada item leva o `indice` ORIGINAL no
 *  itens_json — é por ele que o código de estoque digitado pelo gestor volta
 *  alinhado (Etapa 5), independente da ordem de exibição. JSON quebrado
 *  ou ausente vira []. */
function itensOrdenados(
  itensJson: string | null
): { indice: number; descricao: string; valor: number | null }[] {
  if (!itensJson) return [];
  let itens: unknown;
  try {
    itens = JSON.parse(itensJson);
  } catch {
    return [];
  }
  if (!Array.isArray(itens)) return [];
  return itens
    .map((item, indice) => ({ item, indice }))
    .filter(
      (x): x is { item: { descricao: string; valor: number | null }; indice: number } =>
        !!x.item && typeof (x.item as { descricao?: unknown }).descricao === 'string'
    )
    .map((x) => ({
      indice: x.indice,
      descricao: x.item.descricao,
      valor: typeof x.item.valor === 'number' ? x.item.valor : null,
    }))
    .sort((a, b) => (b.valor ?? -1) - (a.valor ?? -1));
}

/** Lista canônica de placas da nota (Fase 3C), com fallback pra placa única. */
function lerPlacasFila(placasJson: string | null, placa: string | null): string[] {
  if (placasJson) {
    try {
      const v = JSON.parse(placasJson);
      if (Array.isArray(v)) return normalizarPlacas(v as unknown[] as string[]);
    } catch {
      // JSON corrompido: cai no fallback
    }
  }
  return placa ? normalizarPlacas([placa]) : [];
}

function itemFila(n: LinhaFila) {
  return {
    nota_id: n.id,
    tipo: n.tipo,
    numero: n.numero,
    serie: n.serie,
    emitente_nome: n.emitente_nome,
    emitente_cnpj: n.emitente_cnpj,
    uf_emitente: n.uf_emitente,
    valor: n.valor,
    natureza_operacao: n.natureza_operacao,
    data_emissao: n.data_emissao,
    // "Ver a nota" aparece sempre que o documento guardado é PDF (NFS-e ou
    // DANFE de NF-e/CT-e) — o gestor de estoque também quer conferir a nota.
    // Documento XML não abre (mostrar XML cru no celular não ajuda; os itens
    // já aparecem estruturados no card).
    // "Ver a nota" aparece quando há PDF do documento OU o DANFE gerado do XML
    tem_pdf: (n.arquivo_r2_key?.endsWith('.pdf') || !!n.danfe_r2_key) ?? false,
    placa: n.placa,
    placas: lerPlacasFila(n.placas, n.placa),
    placa_ausente: n.placa_ausente === 1,
    // Etapa 5: habilita os campos de código de estoque no card do gestor
    pede_estoque: n.pede_estoque === 1,
    itens: itensOrdenados(n.itens_json),
    // Frase pro gestor bater o olho e decidir (Etapa A2). Prioridade: o resumo
    // da própria nota (gerado pela IA ou editado pelo admin, item 4); se a nota
    // não tiver, cai no resumo padrão do fornecedor (item 6). null nos dois →
    // o card mostra só emitente/valor, que já são grandes.
    resumo_ia: n.resumo_ia ?? (n.forn_resumo_padrao?.trim() || null),
  };
}

async function registrarEvento(
  env: Bindings,
  notaId: string,
  tipoEvento: string,
  detalhes: Record<string, unknown>,
  ip: string | null,
  userAgent: string | null
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(crypto.randomUUID(), notaId, tipoEvento, JSON.stringify(detalhes), ip, userAgent, new Date().toISOString())
    .run();
}

// ---- Rotas ----

// GET /api/publico/:token — valida o link e diz se precisa de PIN. NÃO devolve
// dados da nota aqui: eles só saem na /fila, depois do PIN (quando houver).
publicoRouter.get('/:token', async (c) => {
  const linha = await resolverToken(c.env, c.req.param('token'));
  if (!linha) {
    return c.json({ ok: false, erro: 'Este link não é válido.' }, 404);
  }

  const situacao = situacaoDoToken(linha);
  await registrarEvento(
    c.env,
    linha.nota_id,
    'link_aberto',
    { situacao },
    c.req.header('cf-connecting-ip') ?? null,
    c.req.header('user-agent') ?? null
  );

  return c.json({
    ok: true,
    situacao,
    gestor_nome: linha.gestor_nome,
    precisa_pin: situacao === 'ativa' && linha.pin_hash !== null,
  });
});

// POST /api/publico/:token/fila — { pin? } — valida o PIN e devolve a fila de
// notas pendentes do gestor (a do link + as demais aguardando resposta).
publicoRouter.post('/:token/fila', async (c) => {
  const linha = await resolverToken(c.env, c.req.param('token'));
  if (!linha) return c.json({ ok: false, erro: 'Este link não é válido.' }, 404);

  const situacao = situacaoDoToken(linha);
  if (situacao !== 'ativa') {
    return c.json({ ok: false, erro: 'Este link não está mais ativo.', situacao }, 409);
  }

  let corpo: { pin?: unknown } = {};
  try {
    corpo = await c.req.json();
  } catch {
    // sem corpo: só vale se o gestor não tiver PIN
  }
  const erroPin = await validarPinComBloqueio(c, linha, corpo.pin);
  if (erroPin) return erroPin;

  // pede_estoque: flag da própria nota OU do cadastro do fornecedor (Etapa 5)
  const { results } = await c.env.DB.prepare(
    `SELECT n.id, n.tipo, n.numero, n.serie, n.emitente_nome, n.emitente_cnpj,
            n.uf_emitente, n.valor, n.natureza_operacao, n.data_emissao, n.placa, n.placas,
            n.placa_ausente, n.itens_json, n.resumo_ia, n.arquivo_r2_key, n.danfe_r2_key,
            f.resumo_padrao AS forn_resumo_padrao,
            (n.estoque = 1 OR COALESCE(f.estoque, 0) = 1) AS pede_estoque
     FROM notas n
     LEFT JOIN fornecedores f ON f.cnpj = n.emitente_cnpj
     WHERE n.gestor_id = ? AND n.status = 'enviada_gestor'
       -- Carga/guia fora da fila do gestor (10/08 — mesma regra da página
       -- fixa /p/: classe de documento que não é decisão de aprovador).
       AND COALESCE(n.classe, 'nota') NOT IN ('carga', 'guia')
     ORDER BY n.criada_em ASC`
  )
    .bind(linha.gestor_id)
    .all<LinhaFila>();

  // Anexos (Fase 3E) das notas da fila, numa consulta só — o gestor vê as
  // Ordens de Serviço (com o resumo da IA quando houver) e abre cada uma pelo
  // mesmo esquema seguro do documento (token + passe pós-PIN).
  const anexosPorNota = new Map<
    string,
    { id: string; tipo: string; nome: string; resumo_ia: string | null }[]
  >();
  // Em blocos de 50: o D1 limita 100 parâmetros por query — uma fila com
  // 100+ notas estouraria o IN e derrubaria a fila inteira (500).
  for (let i = 0; i < results.length; i += 50) {
    const bloco = results.slice(i, i + 50);
    const ph = bloco.map(() => '?').join(',');
    const { results: anexos } = await c.env.DB.prepare(
      `SELECT id, nota_id, tipo, nome, resumo_ia FROM nota_anexos
       WHERE nota_id IN (${ph}) ORDER BY criado_em, rowid`
    )
      .bind(...bloco.map((n) => n.id))
      .all<{ id: string; nota_id: string; tipo: string; nome: string; resumo_ia: string | null }>();
    for (const a of anexos) {
      const lista = anexosPorNota.get(a.nota_id) ?? [];
      lista.push({ id: a.id, tipo: a.tipo, nome: a.nome, resumo_ia: a.resumo_ia });
      anexosPorNota.set(a.nota_id, lista);
    }
  }

  // C3: por nota, procura uma recusa anterior parecida (mesmo CNPJ + número
  // ou valor ±5%). Volume da fila é baixo, então uma consulta por nota é ok.
  const pendentes = await Promise.all(
    results.map(async (n) => ({
      ...itemFila(n),
      anexos: anexosPorNota.get(n.id) ?? [],
      alerta_recusa: await buscarRecusaSemelhante(c.env.DB, {
        emitenteCnpj: n.emitente_cnpj,
        valor: n.valor,
        numero: n.numero,
        excluirNotaId: n.id,
      }),
    }))
  );

  // Passe curto pra abrir o documento (o <a href> não manda PIN) — só depois
  // do PIN conferido acima. Sem gestor definido não há fila, mas por garantia
  // devolve null.
  const acessoArquivos = linha.gestor_id
    ? await emitirPasseArquivo(c.env, linha.gestor_id)
    : null;

  return c.json({
    ok: true,
    gestor_nome: linha.gestor_nome,
    nota_link_id: linha.nota_id,
    acesso_arquivos: acessoArquivos,
    pendentes,
    // Item 5: pra quem ele pode redirecionar uma nota que não é dele.
    aprovadores: linha.gestor_id ? await aprovadoresParaIndicar(c.env.DB, linha.gestor_id) : [],
  });
});

// POST /api/publico/:token/nao-e-minha — { pin?, nota_id, destino?, observacao? }
// Item 5: o aprovador devolve a nota mal roteada DENTRO do sistema. Com
// `destino` (id de aprovador ativo) a nota vai direto pra fila dele; sem
// destino ("Sem conhecimento"), volta pra triagem do admin. A regra toda mora
// em lib/devolucao.ts — a página fixa /p/ usa a mesma.
publicoRouter.post('/:token/nao-e-minha', async (c) => {
  const linha = await resolverToken(c.env, c.req.param('token'));
  if (!linha) return c.json({ ok: false, erro: 'Este link não é válido.' }, 404);

  const situacao = situacaoDoToken(linha);
  if (situacao !== 'ativa') {
    return c.json({ ok: false, erro: 'Este link não está mais ativo.', situacao }, 409);
  }

  let corpo: { pin?: unknown; nota_id?: unknown; destino?: unknown; observacao?: unknown } = {};
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const erroPin = await validarPinComBloqueio(c, linha, corpo.pin);
  if (erroPin) return erroPin;

  const notaId = typeof corpo.nota_id === 'string' ? corpo.nota_id : '';
  if (!notaId) return c.json({ ok: false, erro: 'Informe a nota.' }, 400);
  if (!linha.gestor_id) return c.json({ ok: false, erro: 'Link sem aprovador.' }, 400);

  const r = await devolverNota(c.env.DB, {
    notaId,
    gestorId: linha.gestor_id,
    gestorNome: linha.gestor_nome ?? 'aprovador',
    destinoGestorId: typeof corpo.destino === 'string' && corpo.destino.trim() !== ''
      ? corpo.destino.trim()
      : null,
    observacao: typeof corpo.observacao === 'string' ? corpo.observacao : null,
    origem: 'magic_link',
    ip: c.req.header('cf-connecting-ip') ?? null,
    userAgent: c.req.header('user-agent') ?? null,
  });
  if (!r.ok) return c.json({ ok: false, erro: r.erro }, r.http);
  return c.json({ ok: true, nota_id: notaId, destino_nome: r.destino_nome, sem_conhecimento: r.sem_conhecimento });
});

// POST /api/publico/:token/responder — { pin?, nota_id, decisao, motivo? }
// Autoriza/recusa UMA nota da fila. O token NÃO é consumido (dá pra responder
// várias); o uso único é por NOTA (transição atômica pelo status).
publicoRouter.post('/:token/responder', async (c) => {
  const linha = await resolverToken(c.env, c.req.param('token'));
  if (!linha) return c.json({ ok: false, erro: 'Este link não é válido.' }, 404);

  const situacao = situacaoDoToken(linha);
  if (situacao !== 'ativa') {
    return c.json({ ok: false, erro: 'Este link não está mais ativo.', situacao }, 409);
  }

  let corpo: {
    pin?: unknown;
    nota_id?: unknown;
    decisao?: unknown;
    motivo?: unknown;
    ressalva?: unknown;
    audio_key?: unknown;
    codigos?: unknown;
    codigo_geral?: unknown;
  };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  const erroPin = await validarPinComBloqueio(c, linha, corpo.pin);
  if (erroPin) return erroPin;

  const notaId = corpo.nota_id;
  if (typeof notaId !== 'string' || notaId === '') {
    return c.json({ ok: false, erro: 'Nota não informada.' }, 400);
  }

  const decisao = corpo.decisao;
  if (decisao !== 'autorizar' && decisao !== 'recusar') {
    return c.json({ ok: false, erro: "Decisão inválida — use 'autorizar' ou 'recusar'." }, 400);
  }

  let motivo: string | null = null;
  if (decisao === 'recusar') {
    motivo = typeof corpo.motivo === 'string' ? corpo.motivo.trim() : '';
    if (motivo.length < 10) {
      return c.json({ ok: false, erro: 'Explique o motivo da recusa (pelo menos 10 caracteres).' }, 400);
    }
  }

  // C1: "autorizar com ressalva" — observação opcional só na autorização.
  // Não muda o status (segue 'autorizada'); ressalva != null é o que marca.
  let ressalva: string | null = null;
  if (decisao === 'autorizar' && typeof corpo.ressalva === 'string' && corpo.ressalva.trim() !== '') {
    ressalva = corpo.ressalva.trim();
  }

  // C2: referência do áudio original (quando o motivo/observação veio por voz).
  // Só aceita chave que a rota /audio gerou PRA ESTA nota — impede apontar
  // áudio de outra nota. Vai pra auditoria como prova.
  let audioKey: string | null = null;
  if (typeof corpo.audio_key === 'string' && corpo.audio_key !== '') {
    if (!corpo.audio_key.startsWith(`recusas/${notaId}/`)) {
      return c.json({ ok: false, erro: 'Referência de áudio inválida.' }, 400);
    }
    audioKey = corpo.audio_key;
  }

  // A nota tem que ser DO MESMO gestor do link e estar pendente. A transição
  // é atômica (WHERE status='enviada_gestor'): se já foi respondida, changes=0.
  const nota = await c.env.DB.prepare(
    'SELECT id, gestor_id, status, itens_json, classe FROM notas WHERE id = ?'
  )
    .bind(notaId)
    .first<{ id: string; gestor_id: string | null; status: string; itens_json: string | null; classe: string | null }>();
  if (!nota || !linha.gestor_id || nota.gestor_id !== linha.gestor_id) {
    return c.json({ ok: false, erro: 'Esta nota não faz parte da sua fila.' }, 404);
  }
  // Carga/guia nunca é decisão de aprovador (10/08) — mesmo que uma página
  // aberta antes do conserto ainda mostre a nota, responder é recusado.
  if (['carga', 'guia'].includes(nota.classe ?? 'nota')) {
    return c.json({ ok: false, erro: 'Esta nota não é de aprovação (carga/tributo) — o escritório trata.' }, 404);
  }
  if (nota.status !== 'enviada_gestor') {
    return c.json({ ok: false, erro: 'Esta nota já foi respondida.', situacao: 'respondida' }, 409);
  }

  // Etapa 5: códigos de estoque digitados na autorização — todos OPCIONAIS.
  // `codigos` = [{ indice, codigo }] alinhado ao itens_json pelo índice
  // ORIGINAL; `codigo_geral` = código único quando a nota não tem itens.
  const REGEX_CODIGO = /^[A-Za-z0-9 ._/-]{1,40}$/;
  let codigosJson: string | null = null;
  if (decisao === 'autorizar' && (corpo.codigos !== undefined || corpo.codigo_geral !== undefined)) {
    let quantosItens = 0;
    try {
      const itens = nota.itens_json ? JSON.parse(nota.itens_json) : [];
      quantosItens = Array.isArray(itens) ? itens.length : 0;
    } catch {
      quantosItens = 0;
    }

    const porItem: (string | null)[] = Array.from({ length: quantosItens }, () => null);
    if (corpo.codigos !== undefined) {
      if (!Array.isArray(corpo.codigos)) {
        return c.json({ ok: false, erro: 'Códigos de estoque inválidos.' }, 400);
      }
      for (const entrada of corpo.codigos) {
        const e = entrada as { indice?: unknown; codigo?: unknown };
        if (
          !e ||
          typeof e.indice !== 'number' ||
          !Number.isInteger(e.indice) ||
          e.indice < 0 ||
          e.indice >= quantosItens
        ) {
          return c.json({ ok: false, erro: 'Item inválido nos códigos de estoque.' }, 400);
        }
        const codigo = typeof e.codigo === 'string' ? e.codigo.trim() : '';
        if (codigo === '') continue; // campo deixado em branco: ok
        if (!REGEX_CODIGO.test(codigo)) {
          return c.json(
            { ok: false, erro: 'Código de estoque inválido — use letras, números, ponto, hífen ou barra (até 40).' },
            400
          );
        }
        porItem[e.indice] = codigo;
      }
    }

    let geral: string | null = null;
    if (typeof corpo.codigo_geral === 'string' && corpo.codigo_geral.trim() !== '') {
      const codigo = corpo.codigo_geral.trim();
      if (!REGEX_CODIGO.test(codigo)) {
        return c.json(
          { ok: false, erro: 'Código de estoque inválido — use letras, números, ponto, hífen ou barra (até 40).' },
          400
        );
      }
      geral = codigo;
    }

    // Só grava se o gestor preencheu ALGUMA coisa
    if (geral !== null || porItem.some((x) => x !== null)) {
      codigosJson = JSON.stringify({
        itens: quantosItens > 0 ? porItem : null,
        geral,
        por: linha.gestor_nome ?? 'gestor',
        em: new Date().toISOString(),
      });
    }
  }

  const agora = new Date().toISOString();
  const novoStatus = decisao === 'autorizar' ? 'autorizada' : 'recusada';
  const atualizacao = await c.env.DB.prepare(
    `UPDATE notas SET status = ?, motivo_recusa = ?, ressalva = ?, codigos_itens = COALESCE(?, codigos_itens), respondida_em = ?, decisao_origem = 'gestor', decidido_por = ?, atualizada_em = ?
     WHERE id = ? AND status = 'enviada_gestor'`
  )
    .bind(novoStatus, motivo, ressalva, codigosJson, agora, linha.gestor_nome ?? null, agora, notaId)
    .run();
  if (atualizacao.meta.changes !== 1) {
    return c.json({ ok: false, erro: 'Esta nota já foi respondida.', situacao: 'respondida' }, 409);
  }

  // 9.1: o nome de quem decidiu tambem na trilha (a coluna decidido_por e o
  // atalho de leitura; o evento continua sendo a prova).
  const detalhes: Record<string, unknown> = { origem: 'gestor', por: linha.gestor_nome ?? null };
  if (motivo) detalhes.motivo = motivo;
  if (ressalva) detalhes.ressalva = ressalva;
  if (audioKey) detalhes.audio_r2_key = audioKey; // prova: gravação original no R2
  if (codigosJson) detalhes.codigos_estoque = JSON.parse(codigosJson); // trilha completa
  await registrarEvento(
    c.env,
    notaId,
    novoStatus,
    detalhes,
    c.req.header('cf-connecting-ip') ?? null,
    c.req.header('user-agent') ?? null
  );

  // Estágio 8: se esta decisão fechou algum lote enviado por link, o sino avisa.
  // Roda em background — nunca atrasa nem quebra a resposta ao gestor.
  const verificacaoLote = verificarLotesConcluidos(c.env.DB, notaId, agora);
  try {
    c.executionCtx.waitUntil(verificacaoLote);
  } catch {
    void verificacaoLote; // ambiente sem waitUntil (teste local)
  }

  // D3 do plano Mesa: cada resposta RENOVA o passe de arquivos — a sessão de
  // revisão longa não morre mais no meio (o front atualiza o acesso).
  const novoAcesso =
    linha.pin_hash && linha.gestor_id ? await emitirPasseArquivo(c.env, linha.gestor_id) : null;
  return c.json({ ok: true, resultado: novoStatus, respondida_em: agora, nota_id: notaId, acesso_arquivos: novoAcesso });
});

// POST /api/publico/:token/placa — { pin?, nota_id, placa } — o gestor
// preenche a placa quando a nota veio sem ela (Etapa B). Só vale enquanto a
// nota ainda está pendente (status='enviada_gestor') — evita editar placa de
// nota já respondida via replay do link. Auditado igual à rota admin
// (PUT /api/notas/:id/placa), só trocando a origem pra 'gestor'.
publicoRouter.post('/:token/placa', async (c) => {
  const linha = await resolverToken(c.env, c.req.param('token'));
  if (!linha) return c.json({ ok: false, erro: 'Este link não é válido.' }, 404);

  const situacao = situacaoDoToken(linha);
  if (situacao !== 'ativa') {
    return c.json({ ok: false, erro: 'Este link não está mais ativo.', situacao }, 409);
  }

  let corpo: { pin?: unknown; nota_id?: unknown; placa?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  const erroPin = await validarPinComBloqueio(c, linha, corpo.pin);
  if (erroPin) return erroPin;

  const notaId = corpo.nota_id;
  if (typeof notaId !== 'string' || notaId === '') {
    return c.json({ ok: false, erro: 'Nota não informada.' }, 400);
  }

  if (typeof corpo.placa !== 'string' || corpo.placa.trim() === '') {
    return c.json({ ok: false, erro: 'Informe a placa.' }, 400);
  }
  const placa = normalizarPlaca(corpo.placa);
  if (!placa) {
    return c.json({ ok: false, erro: 'Placa inválida — use o formato ABC1234 ou ABC1D23.' }, 400);
  }

  const nota = await c.env.DB.prepare('SELECT id, gestor_id, status, placa FROM notas WHERE id = ?')
    .bind(notaId)
    .first<{ id: string; gestor_id: string | null; status: string; placa: string | null }>();
  if (!nota || !linha.gestor_id || nota.gestor_id !== linha.gestor_id) {
    return c.json({ ok: false, erro: 'Esta nota não faz parte da sua fila.' }, 404);
  }
  if (nota.status !== 'enviada_gestor') {
    return c.json({ ok: false, erro: 'Esta nota já foi respondida.', situacao: 'respondida' }, 409);
  }

  const agora = new Date().toISOString();
  await c.env.DB.batch([
    // A faixa "falta a placa" só aparece quando a nota está sem placa, então
    // aqui a lista canônica (Fase 3C) passa a ser [placa] — placa (1ª) em sincronia.
    c.env.DB.prepare(
      `UPDATE notas SET placa = ?, placas = ?, placa_origem = 'manual', placa_ausente = 0, atualizada_em = ?
       WHERE id = ? AND status = 'enviada_gestor'`
    ).bind(placa, JSON.stringify([placa]), agora, notaId),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, ?, 'placa_editada', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      notaId,
      JSON.stringify({ antes: nota.placa, depois: placa, origem: 'gestor' }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);

  return c.json({ ok: true, nota_id: notaId, placa });
});

// POST /api/publico/:token/audio — multipart { audio, nota_id, pin? } (C2).
// Recebe a gravação do gestor (motivo de recusa ou observação por voz), salva
// o áudio ORIGINAL no R2 (prova) e transcreve com Whisper (Workers AI). A
// decisão em si NÃO é gravada aqui — o gestor confere a transcrição na tela e
// só então o /responder recebe o texto confirmado + a referência do áudio.
const TAMANHO_MAX_AUDIO = 5 * 1024 * 1024; // 5 MB (~90s até nos formatos pesados)

publicoRouter.post('/:token/audio', async (c) => {
  const linha = await resolverToken(c.env, c.req.param('token'));
  if (!linha) return c.json({ ok: false, erro: 'Este link não é válido.' }, 404);

  const situacao = situacaoDoToken(linha);
  if (situacao !== 'ativa') {
    return c.json({ ok: false, erro: 'Este link não está mais ativo.', situacao }, 409);
  }

  let corpo: Record<string, string | File>;
  try {
    corpo = await c.req.parseBody();
  } catch {
    return c.json({ ok: false, erro: "Envie o áudio como multipart/form-data no campo 'audio'." }, 400);
  }

  const pin = typeof corpo['pin'] === 'string' ? corpo['pin'] : undefined;
  const erroPin = await validarPinComBloqueio(c, linha, pin);
  if (erroPin) return erroPin;

  const notaId = corpo['nota_id'];
  if (typeof notaId !== 'string' || notaId === '') {
    return c.json({ ok: false, erro: 'Nota não informada.' }, 400);
  }

  const audio = corpo['audio'];
  if (!(audio instanceof File)) {
    return c.json({ ok: false, erro: "Envie a gravação no campo 'audio'." }, 400);
  }
  if (audio.size === 0) {
    return c.json({ ok: false, erro: 'A gravação veio vazia — tente de novo.' }, 400);
  }
  if (audio.size > TAMANHO_MAX_AUDIO) {
    return c.json({ ok: false, erro: 'Gravação muito longa — o limite é 90 segundos.' }, 400);
  }

  // A nota tem que ser do gestor do link e ainda estar pendente
  const nota = await c.env.DB.prepare('SELECT id, gestor_id, status FROM notas WHERE id = ?')
    .bind(notaId)
    .first<{ id: string; gestor_id: string | null; status: string }>();
  if (!nota || !linha.gestor_id || nota.gestor_id !== linha.gestor_id) {
    return c.json({ ok: false, erro: 'Esta nota não faz parte da sua fila.' }, 404);
  }
  if (nota.status !== 'enviada_gestor') {
    return c.json({ ok: false, erro: 'Esta nota já foi respondida.', situacao: 'respondida' }, 409);
  }

  // Guarda o áudio original no R2 (sufixo aleatório: regravar não sobrescreve)
  const tipoAudio = (audio.type || '').toLowerCase();
  const extensao = tipoAudio.includes('webm')
    ? 'webm'
    : tipoAudio.includes('mp4') || tipoAudio.includes('m4a') || tipoAudio.includes('aac')
      ? 'mp4'
      : tipoAudio.includes('ogg')
        ? 'ogg'
        : tipoAudio.includes('mpeg') || tipoAudio.includes('mp3')
          ? 'mp3'
          : 'bin';
  const audioKey = `recusas/${notaId}/audio-${crypto.randomUUID().slice(0, 8)}.${extensao}`;
  const bytesAudio = await audio.arrayBuffer();
  await c.env.STORAGE.put(audioKey, bytesAudio, {
    httpMetadata: { contentType: tipoAudio || 'application/octet-stream' },
  });

  // Transcrição com Whisper (Workers AI). Falha aqui não é fatal pro fluxo —
  // o frontend cai pro campo de texto.
  let transcricao: string | null = null;
  try {
    const resultado = (await c.env.AI.run('@cf/openai/whisper-large-v3-turbo', {
      audio: arrayBufferParaBase64(bytesAudio),
      language: 'pt',
    })) as { text?: unknown };
    if (typeof resultado?.text === 'string' && resultado.text.trim() !== '') {
      transcricao = resultado.text.trim();
    }
  } catch (erro) {
    console.error('Whisper falhou (o gestor cai pro texto):', erro);
  }
  if (!transcricao) {
    return c.json(
      { ok: false, erro: 'Não deu pra entender o áudio — grave de novo ou escreva o motivo.' },
      422
    );
  }

  return c.json({ ok: true, transcricao, audio_key: audioKey });
});

// POST /api/publico/:token/anexo — multipart { pin?, nota_id, arquivos[] } — o
// gestor anexa UMA ou VÁRIAS fotos/PDFs à nota do link (ex.: foto do serviço,
// comprovante). Guardas: token ativo + PIN + a nota tem que ser DELE e ainda
// estar 'enviada_gestor'. Salva no R2 (anexos/{nota_id}/...) e vira anexo da
// nota pro admin ver no detalhe. Mesmo molde do /audio (multipart + PIN).
publicoRouter.post('/:token/anexo', async (c) => {
  const linha = await resolverToken(c.env, c.req.param('token'));
  if (!linha) return c.json({ ok: false, erro: 'Este link não é válido.' }, 404);

  const situacao = situacaoDoToken(linha);
  if (situacao !== 'ativa') {
    return c.json({ ok: false, erro: 'Este link não está mais ativo.', situacao }, 409);
  }

  let corpo: Record<string, unknown>;
  try {
    corpo = (await c.req.parseBody({ all: true })) as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, erro: "Envie o(s) arquivo(s) no campo 'arquivos'." }, 400);
  }

  const erroPin = await validarPinComBloqueio(c, linha, primeiroTexto(corpo['pin']));
  if (erroPin) return erroPin;

  const notaId = primeiroTexto(corpo['nota_id']);
  if (!notaId) return c.json({ ok: false, erro: 'Nota não informada.' }, 400);

  const arquivos = coletarArquivos(corpo);
  if (arquivos.length === 0) {
    return c.json({ ok: false, erro: "Envie ao menos um anexo no campo 'arquivos'." }, 400);
  }

  const nota = await c.env.DB.prepare('SELECT id, gestor_id, status FROM notas WHERE id = ?')
    .bind(notaId)
    .first<{ id: string; gestor_id: string | null; status: string }>();
  if (!nota || !linha.gestor_id || nota.gestor_id !== linha.gestor_id) {
    return c.json({ ok: false, erro: 'Esta nota não faz parte da sua fila.' }, 404);
  }
  if (nota.status !== 'enviada_gestor') {
    return c.json({ ok: false, erro: 'Esta nota já foi respondida.', situacao: 'respondida' }, 409);
  }

  const r = await salvarAnexos(c.env, {
    notaId,
    arquivos,
    tipo: 'outro',
    origem: 'gestor',
    por: linha.gestor_nome,
    ip: c.req.header('cf-connecting-ip') ?? null,
    userAgent: c.req.header('user-agent') ?? null,
  });
  if (!r.ok) return c.json({ ok: false, erro: r.erro }, r.status);

  return c.json({ ok: true, nota_id: notaId, anexos: r.salvos.map((a) => ({ id: a.id, nome: a.nome })) });
});

// GET /api/publico/:token/arquivo?nota=<id> — documento (PDF da NFS-e) de uma
// nota da fila do gestor, pro gestor conferir antes de decidir. Exige o notaId
// (que só sai da /fila, depois do PIN) e que a nota seja do gestor do token.
publicoRouter.get('/:token/arquivo', async (c) => {
  const linha = await resolverToken(c.env, c.req.param('token'));
  if (!linha || situacaoDoToken(linha) !== 'ativa') {
    return c.json({ ok: false, erro: 'Arquivo não disponível.' }, 404);
  }

  // 2ª camada: se o gestor tem PIN, o documento só sai com um passe válido
  // (emitido pela /fila DEPOIS do PIN conferido). Sem isso, quem tivesse só o
  // link baixava o documento sem passar pelo PIN. Ver análise 08/07/2026.
  if (linha.pin_hash) {
    const passe = c.req.query('acesso');
    if (!linha.gestor_id || !(await passeArquivoValido(c.env, linha.gestor_id, passe))) {
      // D3 do plano Mesa: o gestor abre isto numa ABA — JSON cru parecia
      // "sistema quebrado". Página amigável explicando como recuperar.
      return paginaPasseVencido();
    }
  }

  const notaId = c.req.query('nota') ?? linha.nota_id;
  const nota = await c.env.DB.prepare(
    'SELECT gestor_id, arquivo_r2_key, danfe_r2_key FROM notas WHERE id = ?'
  )
    .bind(notaId)
    .first<{ gestor_id: string | null; arquivo_r2_key: string | null; danfe_r2_key: string | null }>();
  if (!nota || !linha.gestor_id || nota.gestor_id !== linha.gestor_id) {
    return c.json({ ok: false, erro: 'Arquivo não disponível.' }, 404);
  }

  // Documento em PDF → serve o próprio; XML → serve o DANFE gerado (o XML cru
  // não ajuda no celular). Sem PDF e sem DANFE → 404 (nem aparece o botão).
  const chave = nota.arquivo_r2_key?.endsWith('.pdf') ? nota.arquivo_r2_key : nota.danfe_r2_key;
  if (!chave) {
    return c.json({ ok: false, erro: 'Arquivo não disponível.' }, 404);
  }

  const objeto = await c.env.STORAGE.get(chave);
  if (!objeto) {
    return c.json({ ok: false, erro: 'Arquivo não disponível.' }, 404);
  }

  const nomeArquivo = chave.split('/').pop() ?? 'documento';
  return new Response(objeto.body, {
    status: 200,
    headers: {
      'Content-Type':
        objeto.httpMetadata?.contentType ??
        (nomeArquivo.endsWith('.xml') ? 'application/xml' : 'application/pdf'),
      'Content-Disposition': `inline; filename="${nomeArquivo}"`,
    },
  });
});

// GET /api/publico/:token/anexo?nota=<id>&anexo=<id> — um ANEXO da nota (Fase
// 3E: Ordem de Serviço, comprovante) pro gestor conferir antes de decidir.
// MESMAS guardas do /arquivo: token ativo + passe pós-PIN quando o gestor tem
// PIN + a nota precisa ser do gestor do token; e o anexo, da nota.
publicoRouter.get('/:token/anexo', async (c) => {
  const linha = await resolverToken(c.env, c.req.param('token'));
  if (!linha || situacaoDoToken(linha) !== 'ativa') {
    return c.json({ ok: false, erro: 'Arquivo não disponível.' }, 404);
  }
  if (linha.pin_hash) {
    const passe = c.req.query('acesso');
    if (!linha.gestor_id || !(await passeArquivoValido(c.env, linha.gestor_id, passe))) {
      return paginaPasseVencido(); // D3: aba do gestor, não JSON cru
    }
  }

  const notaId = c.req.query('nota');
  const anexoId = c.req.query('anexo');
  if (!notaId || !anexoId) {
    return c.json({ ok: false, erro: 'Arquivo não disponível.' }, 404);
  }
  const nota = await c.env.DB.prepare('SELECT gestor_id FROM notas WHERE id = ?')
    .bind(notaId)
    .first<{ gestor_id: string | null }>();
  if (!nota || !linha.gestor_id || nota.gestor_id !== linha.gestor_id) {
    return c.json({ ok: false, erro: 'Arquivo não disponível.' }, 404);
  }
  const anexo = await c.env.DB.prepare(
    'SELECT r2_key, nome, content_type FROM nota_anexos WHERE id = ? AND nota_id = ?'
  )
    .bind(anexoId, notaId)
    .first<{ r2_key: string; nome: string; content_type: string | null }>();
  if (!anexo || !anexo.r2_key.startsWith(`anexos/${notaId}/`)) {
    return c.json({ ok: false, erro: 'Arquivo não disponível.' }, 404);
  }

  const objeto = await c.env.STORAGE.get(anexo.r2_key);
  if (!objeto) return c.json({ ok: false, erro: 'Arquivo não disponível.' }, 404);
  return new Response(objeto.body, {
    status: 200,
    headers: {
      'Content-Type': anexo.content_type ?? 'application/octet-stream',
      'Content-Disposition': `inline; filename="${anexo.nome}"`,
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

export default publicoRouter;
