// Rotas PÚBLICAS do magic link — sem nenhuma proteção além do próprio token
// (seções 7.2 e 11 da especificação). O gestor abre no celular, vê o resumo
// da nota e responde. O boleto e o vencimento NUNCA saem por aqui.
import { Hono } from 'hono';
import { hashToken } from '../lib/tokens';

type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
  TOKEN_SECRET: string;
};

const publicoRouter = new Hono<{ Bindings: Bindings }>();

// ---- Rate limiting básico (por IP, janela de 1 minuto) ----
// Em memória do isolate do Worker: zera em novo deploy e não é compartilhado
// entre datacenters — suficiente como proteção básica contra força bruta,
// já que o token tem 256 bits de aleatoriedade.
const LIMITE_POR_MINUTO = 30;
const janelas = new Map<string, { contagem: number; zeraEm: number }>();

function estourouLimite(ip: string): boolean {
  const agora = Date.now();
  const janela = janelas.get(ip);
  if (!janela || agora > janela.zeraEm) {
    if (janelas.size > 5000) janelas.clear(); // não deixa o Map crescer sem fim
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

type TokenComNota = {
  token_id: string;
  token_status: string;
  expira_em: string;
  nota_id: string;
  tipo: string;
  numero: string | null;
  serie: string | null;
  emitente_nome: string | null;
  emitente_cnpj: string | null;
  uf_emitente: string | null;
  valor: number | null;
  natureza_operacao: string | null;
  data_emissao: string | null;
  arquivo_r2_key: string | null;
  nota_status: string;
  motivo_recusa: string | null;
  respondida_em: string | null;
  gestor_nome: string | null;
};

// Busca token + nota pelo HMAC do token apresentado; expira preguiçosamente
// quando o prazo já passou.
async function resolverToken(env: Bindings, tokenApresentado: string): Promise<TokenComNota | null> {
  // Formato do token que geramos: 43 chars base64url. Qualquer outra coisa
  // nem chega no banco.
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(tokenApresentado)) return null;

  const hash = await hashToken(tokenApresentado, env.TOKEN_SECRET);
  const linha = await env.DB.prepare(
    `SELECT t.id AS token_id, t.status AS token_status, t.expira_em,
            n.id AS nota_id, n.tipo, n.numero, n.serie, n.emitente_nome, n.emitente_cnpj,
            n.uf_emitente, n.valor, n.natureza_operacao, n.data_emissao, n.arquivo_r2_key,
            n.status AS nota_status, n.motivo_recusa, n.respondida_em,
            g.nome AS gestor_nome
     FROM tokens t
     JOIN notas n ON n.id = t.nota_id
     LEFT JOIN gestores g ON g.id = n.gestor_id
     WHERE t.token_hash = ?`
  )
    .bind(hash)
    .first<TokenComNota>();
  if (!linha) return null;

  if (linha.token_status === 'ativo' && linha.expira_em < new Date().toISOString()) {
    await env.DB.prepare(`UPDATE tokens SET status = 'expirado' WHERE id = ? AND status = 'ativo'`)
      .bind(linha.token_id)
      .run();
    linha.token_status = 'expirado';
  }
  return linha;
}

type Situacao = 'ativa' | 'respondida' | 'expirada' | 'invalidada';

function situacaoDoToken(statusToken: string): Situacao {
  if (statusToken === 'consumido') return 'respondida';
  if (statusToken === 'expirado') return 'expirada';
  if (statusToken === 'invalidado') return 'invalidada';
  return 'ativa';
}

// Resumo público da nota — SEM boleto, SEM ids internos além do necessário
function notaPublica(linha: TokenComNota) {
  return {
    tipo: linha.tipo,
    numero: linha.numero,
    serie: linha.serie,
    emitente_nome: linha.emitente_nome,
    emitente_cnpj: linha.emitente_cnpj,
    uf_emitente: linha.uf_emitente,
    valor: linha.valor,
    natureza_operacao: linha.natureza_operacao,
    data_emissao: linha.data_emissao,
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
    .bind(
      crypto.randomUUID(),
      notaId,
      tipoEvento,
      JSON.stringify(detalhes),
      ip,
      userAgent,
      new Date().toISOString()
    )
    .run();
}

// ---- Rotas ----

// GET /api/publico/:token — valida o link e devolve o resumo pro gestor
publicoRouter.get('/:token', async (c) => {
  const linha = await resolverToken(c.env, c.req.param('token'));
  if (!linha) {
    return c.json({ ok: false, erro: 'Este link não é válido.' }, 404);
  }

  const situacao = situacaoDoToken(linha.token_status);

  // Auditoria: toda abertura de link válido fica registrada, com IP e navegador
  await registrarEvento(
    c.env,
    linha.nota_id,
    'link_aberto',
    { situacao },
    c.req.header('cf-connecting-ip') ?? null,
    c.req.header('user-agent') ?? null
  );

  const jaRespondida = linha.nota_status === 'autorizada' ||
    linha.nota_status === 'recusada' ||
    linha.nota_status === 'enviada_financeiro';

  return c.json({
    ok: true,
    situacao,
    nota: notaPublica(linha),
    gestor_nome: linha.gestor_nome,
    // NFS-e não tem resumo estruturado — o gestor vê o PDF (seção 7.2)
    tem_pdf: linha.tipo === 'nfse',
    expira_em: linha.expira_em,
    resultado: jaRespondida
      ? {
          status: linha.nota_status === 'enviada_financeiro' ? 'autorizada' : linha.nota_status,
          respondida_em: linha.respondida_em,
          motivo_recusa: linha.motivo_recusa,
        }
      : null,
  });
});

// POST /api/publico/:token/responder — consome o token (uso único)
publicoRouter.post('/:token/responder', async (c) => {
  const linha = await resolverToken(c.env, c.req.param('token'));
  if (!linha) {
    return c.json({ ok: false, erro: 'Este link não é válido.' }, 404);
  }

  const situacao = situacaoDoToken(linha.token_status);
  if (situacao !== 'ativa') {
    const mensagem =
      situacao === 'respondida'
        ? 'Esta autorização já foi respondida.'
        : situacao === 'expirada'
          ? 'Este link expirou. Peça um novo ao setor fiscal.'
          : 'Este link foi substituído por um mais novo. Use o link mais recente.';
    return c.json({ ok: false, erro: mensagem, situacao }, 409);
  }

  let corpo: { decisao?: unknown; motivo?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie a decisão em JSON.' }, 400);
  }

  const decisao = corpo.decisao;
  if (decisao !== 'autorizar' && decisao !== 'recusar') {
    return c.json({ ok: false, erro: "Decisão inválida — use 'autorizar' ou 'recusar'." }, 400);
  }

  let motivo: string | null = null;
  if (decisao === 'recusar') {
    motivo = typeof corpo.motivo === 'string' ? corpo.motivo.trim() : '';
    if (motivo.length < 10) {
      return c.json(
        { ok: false, erro: 'Explique o motivo da recusa (pelo menos 10 caracteres).' },
        400
      );
    }
  }

  // Uso único de verdade: só consome se AINDA estiver ativo. Se outra
  // requisição chegou primeiro, changes = 0 e respondemos "já respondida".
  const agora = new Date().toISOString();
  const consumo = await c.env.DB.prepare(
    `UPDATE tokens SET status = 'consumido', consumido_em = ? WHERE id = ? AND status = 'ativo'`
  )
    .bind(agora, linha.token_id)
    .run();
  if (consumo.meta.changes !== 1) {
    return c.json(
      { ok: false, erro: 'Esta autorização já foi respondida.', situacao: 'respondida' },
      409
    );
  }

  const novoStatus = decisao === 'autorizar' ? 'autorizada' : 'recusada';
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE notas SET status = ?, motivo_recusa = ?, respondida_em = ?, atualizada_em = ? WHERE id = ?`
    ).bind(novoStatus, motivo, agora, agora, linha.nota_id),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      linha.nota_id,
      novoStatus,
      JSON.stringify(motivo ? { motivo } : {}),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);

  return c.json({ ok: true, resultado: novoStatus, respondida_em: agora });
});

// GET /api/publico/:token/arquivo — o documento da nota (PDF da NFS-e) pro
// gestor visualizar. Só enquanto o link estiver ativo.
publicoRouter.get('/:token/arquivo', async (c) => {
  const linha = await resolverToken(c.env, c.req.param('token'));
  if (!linha || situacaoDoToken(linha.token_status) !== 'ativa' || !linha.arquivo_r2_key) {
    return c.json({ ok: false, erro: 'Arquivo não disponível.' }, 404);
  }

  const objeto = await c.env.STORAGE.get(linha.arquivo_r2_key);
  if (!objeto) {
    return c.json({ ok: false, erro: 'Arquivo não disponível.' }, 404);
  }

  const nomeArquivo = linha.arquivo_r2_key.split('/').pop() ?? 'documento';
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

export default publicoRouter;
