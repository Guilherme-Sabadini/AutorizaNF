// Rotas da área admin — login por senha e gestão da sessão (Etapa 4).
// Frontend e API vivem em domínios diferentes (pages.dev / workers.dev), então
// em vez de cookie cross-site (que Safari/Firefox bloqueiam por padrão) a
// sessão é uma chave opaca devolvida no login e reenviada no cabeçalho
// Authorization em cada pedido — mesmo modelo de segurança do magic link
// (chave aleatória de 256 bits, só o hash fica no banco).
import { Hono } from 'hono';
import { gerarToken, hashToken } from '../lib/tokens';
import { compararEmTempoConstante } from '../lib/senha';
import {
  estaBloqueado,
  registrarErro,
  zerarErros,
  BLOQUEIO_MINUTOS,
  MENSAGEM_BLOQUEIO,
} from '../lib/bloqueio';

type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
  ADMIN_PASSWORD: string;
  SESSION_SECRET: string;
};

const adminRouter = new Hono<{ Bindings: Bindings }>();

// Sessão válida por 30 dias — reduz o incômodo de logar de novo toda hora
// num sistema de uso interno com um único usuário.
const VALIDADE_SESSAO_MS = 30 * 24 * 60 * 60 * 1000;

// ---- Rate limiting básico no login (por IP, janela de 1 minuto) ----
// Mesmo padrão do publico.ts: em memória do isolate, suficiente como
// proteção básica contra força bruta na senha.
const LIMITE_POR_MINUTO = 10;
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

// POST /api/admin/login — { senha } -> cria sessão e devolve a chave
adminRouter.post('/login', async (c) => {
  const ip = c.req.header('cf-connecting-ip') ?? 'desconhecido';
  if (estourouLimite(ip)) {
    return c.json({ ok: false, erro: 'Muitas tentativas. Aguarde um minuto e tente de novo.' }, 429);
  }

  if (!c.env.ADMIN_PASSWORD || !c.env.SESSION_SECRET) {
    console.error('ADMIN_PASSWORD ou SESSION_SECRET não configurados no Worker');
    return c.json({ ok: false, erro: 'Erro interno do servidor.' }, 500);
  }

  let corpo: { senha?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie a senha em JSON.' }, 400);
  }

  // Bloqueio PERSISTIDO no D1 (lib/bloqueio.ts): 5 senhas erradas seguidas
  // bloqueiam por 15 min. O login não tem usuário/e-mail (senha única), então
  // a chave é o IP — o rate limit em memória acima é só a 1ª barreira (cada
  // isolate do Cloudflare tem a própria memória e vive pouco).
  const chaveBloqueio = `admin:${ip}`;
  if (await estaBloqueado(c.env.DB, chaveBloqueio)) {
    return c.json({ ok: false, erro: MENSAGEM_BLOQUEIO }, 429);
  }

  const senha = typeof corpo.senha === 'string' ? corpo.senha : '';
  if (!compararEmTempoConstante(senha, c.env.ADMIN_PASSWORD)) {
    const { bloqueou } = await registrarErro(c.env.DB, chaveBloqueio);
    if (bloqueou) {
      // Auditoria do bloqueio (breadcrumb sem nota — nota_id NULL)
      await c.env.DB.prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         VALUES (?, NULL, 'admin_bloqueado', ?, ?, ?, ?)`
      )
        .bind(
          crypto.randomUUID(),
          JSON.stringify({ minutos: BLOQUEIO_MINUTOS }),
          ip,
          c.req.header('user-agent') ?? null,
          new Date().toISOString()
        )
        .run();
      return c.json({ ok: false, erro: MENSAGEM_BLOQUEIO }, 429);
    }
    return c.json({ ok: false, erro: 'Senha incorreta.' }, 401);
  }
  await zerarErros(c.env.DB, chaveBloqueio);

  const chaveSessao = gerarToken();
  const hash = await hashToken(chaveSessao, c.env.SESSION_SECRET);
  const agora = new Date().toISOString();
  const expiraEm = new Date(Date.now() + VALIDADE_SESSAO_MS).toISOString();

  await c.env.DB.prepare(
    `INSERT INTO admin_sessoes (id, sessao_hash, criado_em, expira_em, ip, user_agent)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      hash,
      agora,
      expiraEm,
      ip,
      c.req.header('user-agent') ?? null
    )
    .run();

  return c.json({ ok: true, sessao: chaveSessao, expira_em: expiraEm });
});

// POST /api/admin/logout — invalida a sessão atual (apaga o registro no banco)
adminRouter.post('/logout', async (c) => {
  const chave = extrairChaveSessao(c.req.header('authorization'));
  if (chave && c.env.SESSION_SECRET) {
    const hash = await hashToken(chave, c.env.SESSION_SECRET);
    await c.env.DB.prepare('DELETE FROM admin_sessoes WHERE sessao_hash = ?').bind(hash).run();
  }
  return c.json({ ok: true });
});

// GET /api/admin/sessao — o frontend usa isso pra saber se ainda está logado
adminRouter.get('/sessao', async (c) => {
  const autenticado = await sessaoValida(c.env, c.req.header('authorization'));
  return c.json({ ok: true, autenticado });
});

// ---- Helpers reaproveitados pelo middleware de autenticação ----

export function extrairChaveSessao(cabecalhoAuthorization: string | undefined): string | null {
  if (!cabecalhoAuthorization) return null;
  const [tipo, valor] = cabecalhoAuthorization.split(' ');
  if (tipo !== 'Bearer' || !valor) return null;
  return valor.trim() || null;
}

export async function sessaoValida(
  env: { DB: D1Database; SESSION_SECRET: string },
  cabecalhoAuthorization: string | undefined
): Promise<boolean> {
  const chave = extrairChaveSessao(cabecalhoAuthorization);
  if (!chave || !env.SESSION_SECRET) return false;

  const hash = await hashToken(chave, env.SESSION_SECRET);
  const linha = await env.DB.prepare(
    'SELECT expira_em FROM admin_sessoes WHERE sessao_hash = ?'
  )
    .bind(hash)
    .first<{ expira_em: string }>();

  if (!linha) return false;
  return linha.expira_em > new Date().toISOString();
}

export default adminRouter;
