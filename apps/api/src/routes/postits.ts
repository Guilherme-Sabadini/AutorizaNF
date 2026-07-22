// Post-its fixáveis na tela (Etapa 5 do batch 22/07/2026). PRIVADOS por
// usuário — mesma regra dos lembretes: toda consulta filtra por
// c.get('usuario').id e ninguém vê o post-it do outro. Registrado no index.ts
// só com exigirAutenticacao (agenda pessoal; até o visualizador usa a própria).
import { Hono, type Context } from 'hono';
import type { Variables } from '../middleware/autenticacao';

type Bindings = { DB: D1Database };
type Env = { Bindings: Bindings; Variables: Variables };

const postitsRouter = new Hono<Env>();

const CORES = ['amarelo', 'verde', 'azul', 'rosa'];

/** Limita a posição a 0–100 (% da janela). */
function pct(v: unknown, padrao: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return padrao;
  return Math.min(100, Math.max(0, n));
}

function agoraIso(): string {
  return new Date().toISOString();
}

async function meuPostit(c: Context<Env>, id: string) {
  return c.env.DB.prepare('SELECT id FROM postits WHERE id = ? AND usuario_id = ?')
    .bind(id, c.get('usuario').id)
    .first<{ id: string }>();
}

// GET /api/postits — só os MEUS, não arquivados (o overlay desenha esses)
postitsRouter.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, texto, cor, x, y, criado_em, atualizado_em
       FROM postits WHERE usuario_id = ? AND arquivado = 0
      ORDER BY criado_em`
  )
    .bind(c.get('usuario').id)
    .all();
  return c.json({ ok: true, postits: results });
});

// POST /api/postits — cria um post-it (nasce no canto inferior direito)
postitsRouter.post('/', async (c) => {
  let corpo: Record<string, unknown> = {};
  try {
    corpo = await c.req.json();
  } catch {
    // corpo vazio ok — cria em branco
  }
  const texto = typeof corpo.texto === 'string' ? corpo.texto.slice(0, 2000) : '';
  const cor = CORES.includes(corpo.cor as string) ? (corpo.cor as string) : 'amarelo';
  const id = crypto.randomUUID();
  const agora = agoraIso();
  await c.env.DB.prepare(
    `INSERT INTO postits (id, usuario_id, texto, cor, x, y, arquivado, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
  )
    .bind(id, c.get('usuario').id, texto, cor, pct(corpo.x, 70), pct(corpo.y, 70), agora, agora)
    .run();
  return c.json({ ok: true, id }, 201);
});

// PUT /api/postits/:id — edita texto/cor/posição (parcial: só o que veio)
postitsRouter.put('/:id', async (c) => {
  const id = c.req.param('id');
  if (!(await meuPostit(c, id))) return c.json({ ok: false, erro: 'Post-it não encontrado.' }, 404);
  let corpo: Record<string, unknown>;
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  const sets: string[] = [];
  const binds: unknown[] = [];
  if (typeof corpo.texto === 'string') {
    sets.push('texto = ?');
    binds.push(corpo.texto.slice(0, 2000));
  }
  if (typeof corpo.cor === 'string' && CORES.includes(corpo.cor)) {
    sets.push('cor = ?');
    binds.push(corpo.cor);
  }
  if (corpo.x !== undefined) {
    sets.push('x = ?');
    binds.push(pct(corpo.x, 70));
  }
  if (corpo.y !== undefined) {
    sets.push('y = ?');
    binds.push(pct(corpo.y, 70));
  }
  if (sets.length === 0) return c.json({ ok: true });

  sets.push('atualizado_em = ?');
  binds.push(agoraIso(), id, c.get('usuario').id);
  await c.env.DB.prepare(
    `UPDATE postits SET ${sets.join(', ')} WHERE id = ? AND usuario_id = ?`
  )
    .bind(...binds)
    .run();
  return c.json({ ok: true });
});

// POST /api/postits/:id/arquivar — fecha (some da tela; fica no banco)
postitsRouter.post('/:id/arquivar', async (c) => {
  const id = c.req.param('id');
  const r = await c.env.DB.prepare(
    'UPDATE postits SET arquivado = 1, atualizado_em = ? WHERE id = ? AND usuario_id = ?'
  )
    .bind(agoraIso(), id, c.get('usuario').id)
    .run();
  if ((r.meta.changes ?? 0) === 0) return c.json({ ok: false, erro: 'Post-it não encontrado.' }, 404);
  return c.json({ ok: true });
});

// DELETE /api/postits/:id — remove de vez
postitsRouter.delete('/:id', async (c) => {
  const r = await c.env.DB.prepare('DELETE FROM postits WHERE id = ? AND usuario_id = ?')
    .bind(c.req.param('id'), c.get('usuario').id)
    .run();
  if ((r.meta.changes ?? 0) === 0) return c.json({ ok: false, erro: 'Post-it não encontrado.' }, 404);
  return c.json({ ok: true });
});

export default postitsRouter;
