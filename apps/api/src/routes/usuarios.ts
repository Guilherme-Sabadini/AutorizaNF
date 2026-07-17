// Gestão de usuários (área "só eu vejo" — admin principal). Todo o router é
// protegido por exigirPapel('admin_principal') no index.ts, então aqui só há a
// lógica de negócio + proteções contra travar o acesso (nunca deixar o sistema
// sem admin principal) e contra login duplicado. Senhas nunca saem daqui.
import { Hono } from 'hono';
import {
  gerarHashSenha,
  SENHA_MINIMO,
  SENHA_MAXIMO,
} from '../lib/senha';
import {
  normalizarLogin,
  ehPapelValido,
  ID_ADMIN_PRINCIPAL,
} from '../lib/usuarios';
import { lerConfiguracoes } from '../lib/configuracoes';
import type { Variables } from '../middleware/autenticacao';

type Bindings = {
  DB: D1Database;
  SESSION_SECRET: string;
};

const usuariosRouter = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const CAMPOS_LISTA = `id, nome, login, papel, status, ultimo_acesso_em, criado_em,
  (senha_hash IS NOT NULL) AS tem_senha`;

function nomeLimpo(valor: unknown): string | null {
  return typeof valor === 'string' && valor.trim() !== '' ? valor.trim().slice(0, 120) : null;
}

/** Quantos admins principais ATIVOS conseguem de fato ENTRAR (ignorando um id):
 *  têm senha própria OU são a âncora com a entrada de emergência ligada. É essa
 *  contagem que a proteção anti-lockout precisa — um principal que não consegue
 *  logar (âncora sem senha + break-glass desligado) não conta como acesso. */
async function contarPrincipaisComAcesso(
  db: D1Database,
  excetoId: string,
  loginMestreAtivo: boolean
): Promise<number> {
  const linha = await db
    .prepare(
      `SELECT COUNT(*) AS total FROM usuarios
       WHERE papel = 'admin_principal' AND status = 'ativo' AND id != ?
         AND (senha_hash IS NOT NULL OR (id = ? AND ? = 1))`
    )
    .bind(excetoId, ID_ADMIN_PRINCIPAL, loginMestreAtivo ? 1 : 0)
    .first<{ total: number }>();
  return linha?.total ?? 0;
}

async function auditar(
  db: D1Database,
  c: { req: { header: (n: string) => string | undefined } },
  tipo: string,
  detalhes: unknown
): Promise<D1PreparedStatement> {
  return db
    .prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, NULL, ?, ?, ?, ?, ?)`
    )
    .bind(
      crypto.randomUUID(),
      tipo,
      JSON.stringify(detalhes),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      new Date().toISOString()
    );
}

// POST /api/usuarios/login-mestre — liga/desliga a entrada de emergência (senha
// mestre). Registrado ANTES de /:id* pra não ser capturado por rota dinâmica.
usuariosRouter.post('/login-mestre', async (c) => {
  let corpo: { ativo?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  if (typeof corpo.ativo !== 'boolean') {
    return c.json({ ok: false, erro: 'ativo deve ser true ou false.' }, 400);
  }

  // Só dá pra DESLIGAR se sobrar um admin principal ATIVO que consiga entrar SEM
  // a senha mestre (ou seja, com senha própria) — senão ninguém mais entraria.
  if (corpo.ativo === false) {
    if ((await contarPrincipaisComAcesso(c.env.DB, '', false)) === 0) {
      return c.json(
        {
          ok: false,
          erro: 'Defina uma senha pro admin principal antes de desligar a entrada de emergência.',
        },
        400
      );
    }
  }

  const agora = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO configuracoes (chave, valor, atualizado_em) VALUES ('login_mestre_ativo', ?, ?)
       ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = excluded.atualizado_em`
    ).bind(JSON.stringify(corpo.ativo), agora),
    await auditar(c.env.DB, c, 'login_mestre_alterado', { ativo: corpo.ativo }),
  ]);
  return c.json({ ok: true, login_mestre_ativo: corpo.ativo });
});

// GET /api/usuarios — lista (sem hashes de senha)
usuariosRouter.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT ${CAMPOS_LISTA} FROM usuarios ORDER BY nome COLLATE NOCASE`
  ).all<Record<string, unknown>>();
  const usuarios = results.map((u) => ({ ...u, tem_senha: u.tem_senha === 1 }));
  return c.json({ ok: true, usuarios });
});

// POST /api/usuarios — cria um usuário { nome, login, senha, papel }
usuariosRouter.post('/', async (c) => {
  let corpo: { nome?: unknown; login?: unknown; senha?: unknown; papel?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  const nome = nomeLimpo(corpo.nome);
  if (!nome) return c.json({ ok: false, erro: 'Informe o nome.' }, 400);

  const login = normalizarLogin(corpo.login);
  if (!login) {
    return c.json(
      { ok: false, erro: 'Login inválido — use de 3 a 40 caracteres (letras, números, . _ -).' },
      400
    );
  }

  if (!ehPapelValido(corpo.papel)) {
    return c.json({ ok: false, erro: 'Papel inválido.' }, 400);
  }
  const papel = corpo.papel;

  const senha = typeof corpo.senha === 'string' ? corpo.senha : '';
  if (senha.length < SENHA_MINIMO || senha.length > SENHA_MAXIMO) {
    return c.json(
      { ok: false, erro: `A senha precisa ter de ${SENHA_MINIMO} a ${SENHA_MAXIMO} caracteres.` },
      400
    );
  }

  const jaExiste = await c.env.DB.prepare('SELECT id FROM usuarios WHERE login = ?')
    .bind(login)
    .first();
  if (jaExiste) return c.json({ ok: false, erro: 'Já existe um usuário com esse login.' }, 409);

  const { hash, salt, iteracoes } = await gerarHashSenha(senha);
  const id = crypto.randomUUID();
  const agora = new Date().toISOString();
  const ator = c.get('usuario');

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO usuarios (id, nome, login, senha_hash, senha_salt, senha_iteracoes, papel, status, criado_por, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'ativo', ?, ?, ?)`
    ).bind(id, nome, login, hash, salt, iteracoes, papel, ator.id, agora, agora),
    await auditar(c.env.DB, c, 'usuario_criado', { usuario_id: id, nome, login, papel, por: ator.id }),
  ]);

  const salvo = await c.env.DB.prepare(`SELECT ${CAMPOS_LISTA} FROM usuarios WHERE id = ?`)
    .bind(id)
    .first<Record<string, unknown>>();
  return c.json({ ok: true, usuario: { ...salvo, tem_senha: salvo?.tem_senha === 1 } });
});

// PUT /api/usuarios/:id — edita { nome?, login?, papel?, status? }
usuariosRouter.put('/:id', async (c) => {
  const id = c.req.param('id');
  let corpo: Record<string, unknown>;
  try {
    const lido = await c.req.json();
    if (!lido || typeof lido !== 'object' || Array.isArray(lido)) throw new Error('não é objeto');
    corpo = lido as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  const atual = await c.env.DB.prepare(
    'SELECT id, nome, login, papel, status FROM usuarios WHERE id = ?'
  )
    .bind(id)
    .first<{ id: string; nome: string; login: string; papel: string; status: string }>();
  if (!atual) return c.json({ ok: false, erro: 'Usuário não encontrado.' }, 404);

  // A âncora do break-glass (admin principal padrão) não pode ser rebaixada nem
  // desativada — é o que garante que a entrada de emergência sempre funcione.
  // (Renomear / trocar login / definir senha continua permitido.)
  if (id === ID_ADMIN_PRINCIPAL) {
    if ('papel' in corpo && corpo.papel !== 'admin_principal') {
      return c.json({ ok: false, erro: 'O admin principal padrão não pode mudar de papel.' }, 400);
    }
    if ('status' in corpo && corpo.status !== 'ativo') {
      return c.json({ ok: false, erro: 'O admin principal padrão não pode ser desativado.' }, 400);
    }
  }

  const sets: string[] = [];
  const binds: unknown[] = [];
  const antes: Record<string, unknown> = {};
  const depois: Record<string, unknown> = {};
  const mudou = (coluna: string, valorNovo: unknown, valorAtual: unknown) => {
    if (valorNovo === valorAtual) return;
    sets.push(`${coluna} = ?`);
    binds.push(valorNovo);
    antes[coluna] = valorAtual;
    depois[coluna] = valorNovo;
  };

  if ('nome' in corpo) {
    const n = nomeLimpo(corpo.nome);
    if (!n) return c.json({ ok: false, erro: 'O nome não pode ficar vazio.' }, 400);
    mudou('nome', n, atual.nome);
  }

  if ('login' in corpo) {
    const l = normalizarLogin(corpo.login);
    if (!l) {
      return c.json(
        { ok: false, erro: 'Login inválido — use de 3 a 40 caracteres (letras, números, . _ -).' },
        400
      );
    }
    if (l !== atual.login) {
      const outro = await c.env.DB.prepare('SELECT id FROM usuarios WHERE login = ? AND id != ?')
        .bind(l, id)
        .first();
      if (outro) return c.json({ ok: false, erro: 'Já existe um usuário com esse login.' }, 409);
      mudou('login', l, atual.login);
    }
  }

  // Papel e status podem "rebaixar" o admin principal — proteja o último.
  let novoPapel = atual.papel;
  let novoStatus = atual.status;
  if ('papel' in corpo) {
    if (!ehPapelValido(corpo.papel)) return c.json({ ok: false, erro: 'Papel inválido.' }, 400);
    novoPapel = corpo.papel;
  }
  if ('status' in corpo) {
    if (corpo.status !== 'ativo' && corpo.status !== 'inativo') {
      return c.json({ ok: false, erro: 'Status inválido — use ativo ou inativo.' }, 400);
    }
    novoStatus = corpo.status;
  }

  const deixariaDeSerPrincipalAtivo =
    atual.papel === 'admin_principal' &&
    atual.status === 'ativo' &&
    (novoPapel !== 'admin_principal' || novoStatus !== 'ativo');
  if (deixariaDeSerPrincipalAtivo) {
    const loginMestre = (await lerConfiguracoes(c.env.DB)).login_mestre_ativo;
    if ((await contarPrincipaisComAcesso(c.env.DB, id, loginMestre)) === 0) {
      return c.json(
        { ok: false, erro: 'Precisa haver ao menos um administrador principal com acesso.' },
        400
      );
    }
  }

  if ('papel' in corpo) mudou('papel', novoPapel, atual.papel);
  if ('status' in corpo) mudou('status', novoStatus, atual.status);

  if (sets.length === 0) {
    return c.json({ ok: false, erro: 'Nada pra alterar.' }, 400);
  }

  const agora = new Date().toISOString();
  sets.push('atualizado_em = ?');
  binds.push(agora, id);
  const ator = c.get('usuario');

  const comandos: D1PreparedStatement[] = [
    c.env.DB.prepare(`UPDATE usuarios SET ${sets.join(', ')} WHERE id = ?`).bind(...binds),
    await auditar(c.env.DB, c, 'usuario_editado', { usuario_id: id, antes, depois, por: ator.id }),
  ];
  // Desativou o usuário? Derruba as sessões dele imediatamente.
  if (depois.status === 'inativo') {
    comandos.push(c.env.DB.prepare('DELETE FROM admin_sessoes WHERE usuario_id = ?').bind(id));
  }
  await c.env.DB.batch(comandos);

  const salvo = await c.env.DB.prepare(`SELECT ${CAMPOS_LISTA} FROM usuarios WHERE id = ?`)
    .bind(id)
    .first<Record<string, unknown>>();
  return c.json({ ok: true, usuario: { ...salvo, tem_senha: salvo?.tem_senha === 1 } });
});

// POST /api/usuarios/:id/senha — o admin reseta a senha de alguém { senha_nova }
usuariosRouter.post('/:id/senha', async (c) => {
  const id = c.req.param('id');
  let corpo: { senha_nova?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const senhaNova = typeof corpo.senha_nova === 'string' ? corpo.senha_nova : '';
  if (senhaNova.length < SENHA_MINIMO || senhaNova.length > SENHA_MAXIMO) {
    return c.json(
      { ok: false, erro: `A senha precisa ter de ${SENHA_MINIMO} a ${SENHA_MAXIMO} caracteres.` },
      400
    );
  }

  const alvo = await c.env.DB.prepare('SELECT id FROM usuarios WHERE id = ?').bind(id).first();
  if (!alvo) return c.json({ ok: false, erro: 'Usuário não encontrado.' }, 404);

  const { hash, salt, iteracoes } = await gerarHashSenha(senhaNova);
  const agora = new Date().toISOString();
  const ator = c.get('usuario');
  // Resetar a senha derruba TODAS as sessões daquele usuário (inclui as legadas
  // do admin principal, usuario_id NULL).
  const filtroSessoes =
    id === ID_ADMIN_PRINCIPAL
      ? `DELETE FROM admin_sessoes WHERE usuario_id = ? OR usuario_id IS NULL`
      : `DELETE FROM admin_sessoes WHERE usuario_id = ?`;

  await c.env.DB.batch([
    c.env.DB.prepare(
      'UPDATE usuarios SET senha_hash = ?, senha_salt = ?, senha_iteracoes = ?, atualizado_em = ? WHERE id = ?'
    ).bind(hash, salt, iteracoes, agora, id),
    c.env.DB.prepare(filtroSessoes).bind(id),
    await auditar(c.env.DB, c, 'usuario_senha_alterada', { usuario_id: id, por: ator.id }),
  ]);
  return c.json({ ok: true });
});

// DELETE /api/usuarios/:id — remove um usuário
usuariosRouter.delete('/:id', async (c) => {
  const id = c.req.param('id');

  // O admin principal PADRÃO (semeado) é a âncora da entrada de emergência —
  // não pode ser apagado (renomear/editar sim).
  if (id === ID_ADMIN_PRINCIPAL) {
    return c.json({ ok: false, erro: 'O admin principal padrão não pode ser excluído.' }, 400);
  }

  const atual = await c.env.DB.prepare('SELECT id, nome, login, papel, status FROM usuarios WHERE id = ?')
    .bind(id)
    .first<{ id: string; nome: string; login: string; papel: string; status: string }>();
  if (!atual) return c.json({ ok: false, erro: 'Usuário não encontrado.' }, 404);

  if (atual.papel === 'admin_principal' && atual.status === 'ativo') {
    const loginMestre = (await lerConfiguracoes(c.env.DB)).login_mestre_ativo;
    if ((await contarPrincipaisComAcesso(c.env.DB, id, loginMestre)) === 0) {
      return c.json(
        { ok: false, erro: 'Precisa haver ao menos um administrador principal com acesso.' },
        400
      );
    }
  }

  const ator = c.get('usuario');
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM admin_sessoes WHERE usuario_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM usuarios WHERE id = ?').bind(id),
    await auditar(c.env.DB, c, 'usuario_removido', {
      usuario_id: id,
      nome: atual.nome,
      login: atual.login,
      papel: atual.papel,
      por: ator.id,
    }),
  ]);
  return c.json({ ok: true });
});

export default usuariosRouter;
