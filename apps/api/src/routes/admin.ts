// Rotas de autenticação — login por USUÁRIO + senha e gestão da sessão.
// Frontend e API vivem em domínios diferentes (pages.dev / workers.dev), então
// em vez de cookie cross-site (que Safari/Firefox bloqueiam) a sessão é uma
// chave opaca de 256 bits devolvida no login e reenviada no cabeçalho
// Authorization em cada pedido — no banco fica só o HMAC dela.
//
// Multi-usuário (migration 0026): cada sessão aponta pra um usuario_id; o papel
// vem do usuário. A senha mestre (ADMIN_PASSWORD) continua como ENTRADA DE
// EMERGÊNCIA do admin principal (break-glass) — pra você nunca ficar trancado
// fora — e pode ser desligada nas configurações depois que você tiver senha.
import { Hono } from 'hono';
import { gerarToken, hashToken } from '../lib/tokens';
import {
  compararEmTempoConstante,
  verificarSenha,
  gerarHashSenha,
  queimarTempoSenha,
  SENHA_MINIMO,
  SENHA_MAXIMO,
} from '../lib/senha';
import { normalizarLogin, ehPapelValido, ID_ADMIN_PRINCIPAL, type Papel } from '../lib/usuarios';
import { lerConfiguracoes } from '../lib/configuracoes';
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

// Sessão válida por 30 dias — uso interno, reduz o incômodo de relogar toda hora
const VALIDADE_SESSAO_MS = 30 * 24 * 60 * 60 * 1000;

// ---- Rate limiting básico no login (por IP, janela de 1 minuto) ----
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

type LinhaUsuarioLogin = {
  id: string;
  nome: string;
  login: string;
  senha_hash: string | null;
  senha_salt: string | null;
  senha_iteracoes: number | null;
  papel: string;
  status: string;
};

// POST /api/admin/login — { login, senha } -> cria sessão e devolve a chave
adminRouter.post('/login', async (c) => {
  const ip = c.req.header('cf-connecting-ip') ?? 'desconhecido';
  if (estourouLimite(ip)) {
    return c.json({ ok: false, erro: 'Muitas tentativas. Aguarde um minuto e tente de novo.' }, 429);
  }

  if (!c.env.SESSION_SECRET) {
    console.error('SESSION_SECRET não configurado no Worker');
    return c.json({ ok: false, erro: 'Erro interno do servidor.' }, 500);
  }

  let corpo: { login?: unknown; senha?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie login e senha em JSON.' }, 400);
  }

  // Bloqueio PERSISTIDO no D1 por IP (o login em si não é chave de bloqueio pra
  // não deixar um atacante trancar a conta de um usuário legítimo).
  const chaveBloqueio = `admin:${ip}`;
  if (await estaBloqueado(c.env.DB, chaveBloqueio)) {
    return c.json({ ok: false, erro: MENSAGEM_BLOQUEIO }, 429);
  }

  const loginCanon = normalizarLogin(corpo.login);
  const senha = typeof corpo.senha === 'string' ? corpo.senha : '';

  let usuario: LinhaUsuarioLogin | null = null;
  let viaBreakGlass = false;

  // 1) Entrada de emergência (break-glass): senha mestre entra SEMPRE como admin
  // principal, se estiver ligada nas configurações. Sempre compara em tempo
  // constante pra não vazar a senha por tempo de resposta.
  const cfg = await lerConfiguracoes(c.env.DB);
  const mestreOk =
    !!c.env.ADMIN_PASSWORD &&
    cfg.login_mestre_ativo &&
    senha.length > 0 &&
    compararEmTempoConstante(senha, c.env.ADMIN_PASSWORD);

  if (mestreOk) {
    const principal = await c.env.DB.prepare(
      `SELECT id, nome, login, senha_hash, senha_salt, senha_iteracoes, papel, status
       FROM usuarios WHERE id = ?`
    )
      .bind(ID_ADMIN_PRINCIPAL)
      .first<LinhaUsuarioLogin>();
    if (principal && principal.status === 'ativo') {
      // A entrada de emergência SEMPRE concede admin principal, mesmo se a linha
      // da âncora tiver sido alterada (defesa em profundidade — o PUT já impede
      // rebaixá-la, mas aqui garantimos o papel de qualquer forma).
      usuario = { ...principal, papel: 'admin_principal' };
      viaBreakGlass = true;
    }
  } else if (loginCanon) {
    // 2) Login nomeado: busca por login e confere a senha (PBKDF2, tempo const.).
    const u = await c.env.DB.prepare(
      `SELECT id, nome, login, senha_hash, senha_salt, senha_iteracoes, papel, status
       FROM usuarios WHERE login = ?`
    )
      .bind(loginCanon)
      .first<LinhaUsuarioLogin>();
    // Só entra com senha CERTA e conta ATIVA. Senha errada, usuário inexistente
    // OU conta desativada caem todos no mesmo 401 genérico + contador de bloqueio
    // — não revela quais logins existem nem deixa a conta desativada escapar do
    // rate-limit.
    if (
      u &&
      (await verificarSenha(senha, u.senha_hash, u.senha_salt, u.senha_iteracoes)) &&
      u.status === 'ativo'
    ) {
      usuario = u;
    } else if (!u) {
      // usuário inexistente: queima o mesmo tempo pra não revelar logins válidos
      await queimarTempoSenha(senha);
    }
  } else {
    await queimarTempoSenha(senha);
  }

  if (!usuario) {
    const { bloqueou } = await registrarErro(c.env.DB, chaveBloqueio);
    if (bloqueou) {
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
    return c.json({ ok: false, erro: 'Usuário ou senha incorretos.' }, 401);
  }

  await zerarErros(c.env.DB, chaveBloqueio);

  const chaveSessao = gerarToken();
  const hash = await hashToken(chaveSessao, c.env.SESSION_SECRET);
  const agora = new Date().toISOString();
  const expiraEm = new Date(Date.now() + VALIDADE_SESSAO_MS).toISOString();

  const comandosLogin: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO admin_sessoes (id, sessao_hash, usuario_id, criado_em, expira_em, ip, user_agent)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      hash,
      usuario.id,
      agora,
      expiraEm,
      ip,
      c.req.header('user-agent') ?? null
    ),
    c.env.DB.prepare('UPDATE usuarios SET ultimo_acesso_em = ? WHERE id = ?').bind(agora, usuario.id),
  ];
  // Auditoria: o uso da entrada de emergência (senha mestre) é o vetor mais
  // poderoso — registra sempre, pra ser detectável depois.
  if (viaBreakGlass) {
    comandosLogin.push(
      c.env.DB.prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         VALUES (?, NULL, 'login_mestre_usado', ?, ?, ?, ?)`
      ).bind(
        crypto.randomUUID(),
        JSON.stringify({ usuario_id: usuario.id }),
        ip,
        c.req.header('user-agent') ?? null,
        agora
      )
    );
  }
  await c.env.DB.batch(comandosLogin);

  return c.json({
    ok: true,
    sessao: chaveSessao,
    expira_em: expiraEm,
    usuario: { id: usuario.id, nome: usuario.nome, login: usuario.login, papel: usuario.papel },
  });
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

// GET /api/admin/sessao — o frontend usa pra saber se está logado E quem é (papel)
adminRouter.get('/sessao', async (c) => {
  const usuario = await usuarioDaSessao(c.env, c.req.header('authorization'));
  return c.json({ ok: true, autenticado: !!usuario, usuario });
});

// POST /api/admin/senha — o próprio usuário troca a senha { senha_atual, senha_nova }
adminRouter.post('/senha', async (c) => {
  const sessao = await usuarioDaSessao(c.env, c.req.header('authorization'));
  if (!sessao) return c.json({ ok: false, erro: 'Não autenticado.' }, 401);

  let corpo: { senha_atual?: unknown; senha_nova?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const senhaNova = typeof corpo.senha_nova === 'string' ? corpo.senha_nova : '';
  if (senhaNova.length < SENHA_MINIMO || senhaNova.length > SENHA_MAXIMO) {
    return c.json(
      { ok: false, erro: `A nova senha precisa ter de ${SENHA_MINIMO} a ${SENHA_MAXIMO} caracteres.` },
      400
    );
  }

  const row = await c.env.DB.prepare(
    'SELECT senha_hash, senha_salt, senha_iteracoes FROM usuarios WHERE id = ?'
  )
    .bind(sessao.id)
    .first<{ senha_hash: string | null; senha_salt: string | null; senha_iteracoes: number | null }>();
  if (!row) return c.json({ ok: false, erro: 'Usuário não encontrado.' }, 404);

  // Se já existe senha, exige a atual. Se ainda não há (1ª definição, ex.: admin
  // principal que entrou pela senha mestre), permite definir sem a atual.
  if (row.senha_hash) {
    const senhaAtual = typeof corpo.senha_atual === 'string' ? corpo.senha_atual : '';
    const ok = await verificarSenha(senhaAtual, row.senha_hash, row.senha_salt, row.senha_iteracoes);
    if (!ok) return c.json({ ok: false, erro: 'Senha atual incorreta.' }, 401);
  }

  const { hash, salt, iteracoes } = await gerarHashSenha(senhaNova);
  const agora = new Date().toISOString();
  const chaveAtual = extrairChaveSessao(c.req.header('authorization'));
  const hashAtual = chaveAtual ? await hashToken(chaveAtual, c.env.SESSION_SECRET) : '';

  // Troca de senha invalida as OUTRAS sessões do usuário (mantém a atual).
  // Pro admin principal, limpa também sessões legadas (usuario_id NULL).
  const ehPrincipal = sessao.id === ID_ADMIN_PRINCIPAL;
  await c.env.DB.batch([
    c.env.DB.prepare(
      'UPDATE usuarios SET senha_hash = ?, senha_salt = ?, senha_iteracoes = ?, atualizado_em = ? WHERE id = ?'
    ).bind(hash, salt, iteracoes, agora, sessao.id),
    c.env.DB.prepare(
      ehPrincipal
        ? `DELETE FROM admin_sessoes WHERE (usuario_id = ? OR usuario_id IS NULL) AND sessao_hash != ?`
        : `DELETE FROM admin_sessoes WHERE usuario_id = ? AND sessao_hash != ?`
    ).bind(sessao.id, hashAtual),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, NULL, 'usuario_senha_alterada', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      JSON.stringify({ usuario_id: sessao.id, por: 'proprio' }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);

  return c.json({ ok: true });
});

// ---- Helpers reaproveitados pelo middleware de autenticação ----

export function extrairChaveSessao(cabecalhoAuthorization: string | undefined): string | null {
  if (!cabecalhoAuthorization) return null;
  const [tipo, valor] = cabecalhoAuthorization.split(' ');
  if (tipo !== 'Bearer' || !valor) return null;
  return valor.trim() || null;
}

export type UsuarioSessao = {
  id: string;
  nome: string;
  login: string;
  papel: Papel;
  status: string;
};

/**
 * Resolve o usuário de uma sessão válida (ou null). Confere: o hash existe, a
 * sessão não expirou E o usuário está ATIVO — desativar um usuário derruba a
 * sessão dele na hora. Sessões legadas (usuario_id NULL, de antes da 0026)
 * mapeiam pro admin principal (na época só o admin logava).
 */
export async function usuarioDaSessao(
  env: { DB: D1Database; SESSION_SECRET: string },
  cabecalhoAuthorization: string | undefined
): Promise<UsuarioSessao | null> {
  const chave = extrairChaveSessao(cabecalhoAuthorization);
  if (!chave || !env.SESSION_SECRET) return null;

  const hash = await hashToken(chave, env.SESSION_SECRET);
  const linha = await env.DB.prepare(
    `SELECT s.expira_em, u.id AS uid, u.nome, u.login, u.papel, u.status
     FROM admin_sessoes s
     LEFT JOIN usuarios u ON u.id = COALESCE(s.usuario_id, ?)
     WHERE s.sessao_hash = ?`
  )
    .bind(ID_ADMIN_PRINCIPAL, hash)
    .first<{
      expira_em: string;
      uid: string | null;
      nome: string | null;
      login: string | null;
      papel: string | null;
      status: string | null;
    }>();

  if (!linha) return null;
  if (linha.expira_em <= new Date().toISOString()) return null;
  if (!linha.uid || linha.status !== 'ativo') return null;
  if (!ehPapelValido(linha.papel)) return null;

  return {
    id: linha.uid,
    nome: linha.nome ?? '',
    login: linha.login ?? '',
    papel: linha.papel,
    status: linha.status,
  };
}

export default adminRouter;
