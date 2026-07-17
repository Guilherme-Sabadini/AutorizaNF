// Rotas de delegação (Fase 2) — o admin cadastra "o gestor X está ausente de
// A até B; o suplente Y cobre". No envio ao gestor (routes/notas.ts), uma
// delegação vigente reatribui a nota ao suplente. Tudo auditado. Datas em
// AAAA-MM-DD (inclusivas). Protegida por sessão admin (registrada no index.ts).
import { Hono } from 'hono';
import { hojeYmd } from '../lib/delegacao';

type Bindings = { DB: D1Database };

const delegacoesRouter = new Hono<{ Bindings: Bindings }>();

const RE_DATA = /^\d{4}-\d{2}-\d{2}$/;

/** Valida uma data AAAA-MM-DD que existe de verdade (ex.: rejeita 2026-02-30). */
function dataValida(valor: unknown): valor is string {
  if (typeof valor !== 'string' || !RE_DATA.test(valor)) return false;
  const d = new Date(`${valor}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === valor;
}

type LinhaDelegacao = {
  id: string;
  gestor_id: string;
  gestor_nome: string | null;
  suplente_id: string;
  suplente_nome: string | null;
  suplente_ativo: number | null;
  inicio: string;
  fim: string;
  criado_em: string;
};

// GET /api/delegacoes — lista com nomes e se está vigente hoje
delegacoesRouter.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT d.id, d.gestor_id, d.suplente_id, d.inicio, d.fim, d.criado_em,
            gg.nome AS gestor_nome,
            gs.nome AS suplente_nome, gs.ativo AS suplente_ativo
       FROM delegacoes d
       LEFT JOIN gestores gg ON gg.id = d.gestor_id
       LEFT JOIN gestores gs ON gs.id = d.suplente_id
      ORDER BY d.fim DESC, d.criado_em DESC`
  ).all<LinhaDelegacao>();

  const hoje = hojeYmd(new Date());
  const delegacoes = results.map((d) => ({
    id: d.id,
    gestor_id: d.gestor_id,
    gestor_nome: d.gestor_nome,
    suplente_id: d.suplente_id,
    suplente_nome: d.suplente_nome,
    inicio: d.inicio,
    fim: d.fim,
    vigente: d.inicio <= hoje && d.fim >= hoje && d.suplente_ativo === 1,
    criado_em: d.criado_em,
  }));
  return c.json({ ok: true, delegacoes });
});

// POST /api/delegacoes — { gestor_id, suplente_id, inicio, fim }
delegacoesRouter.post('/', async (c) => {
  let corpo: { gestor_id?: unknown; suplente_id?: unknown; inicio?: unknown; fim?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const gestorId = typeof corpo.gestor_id === 'string' ? corpo.gestor_id : '';
  const suplenteId = typeof corpo.suplente_id === 'string' ? corpo.suplente_id : '';
  if (!gestorId || !suplenteId) {
    return c.json({ ok: false, erro: 'Informe o gestor ausente e o suplente.' }, 400);
  }
  if (gestorId === suplenteId) {
    return c.json({ ok: false, erro: 'O suplente precisa ser um destinatário diferente do gestor.' }, 400);
  }
  if (!dataValida(corpo.inicio) || !dataValida(corpo.fim)) {
    return c.json({ ok: false, erro: 'Datas inválidas — use o formato AAAA-MM-DD.' }, 400);
  }
  if (corpo.fim < corpo.inicio) {
    return c.json({ ok: false, erro: 'O fim da delegação não pode ser antes do início.' }, 400);
  }

  // Os dois precisam existir; o suplente precisa estar ativo (senão a
  // delegação nunca funcionaria — o resolver exige suplente ativo)
  const gestor = await c.env.DB.prepare('SELECT id FROM gestores WHERE id = ?').bind(gestorId).first();
  if (!gestor) return c.json({ ok: false, erro: 'Gestor não encontrado.' }, 404);
  const suplente = await c.env.DB.prepare('SELECT id, ativo FROM gestores WHERE id = ?')
    .bind(suplenteId)
    .first<{ id: string; ativo: number }>();
  if (!suplente) return c.json({ ok: false, erro: 'Suplente não encontrado.' }, 404);
  if (suplente.ativo !== 1) {
    return c.json({ ok: false, erro: 'O suplente está desativado — ative-o antes de delegar.' }, 400);
  }

  const id = crypto.randomUUID();
  const agora = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO delegacoes (id, gestor_id, suplente_id, inicio, fim, criado_em) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(id, gestorId, suplenteId, corpo.inicio, corpo.fim, agora),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, NULL, 'delegacao_criada', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      JSON.stringify({ delegacao_id: id, gestor_id: gestorId, suplente_id: suplenteId, inicio: corpo.inicio, fim: corpo.fim }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);

  return c.json({ ok: true, id }, 201);
});

// DELETE /api/delegacoes/:id — cancela uma delegação
delegacoesRouter.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const alvo = await c.env.DB.prepare('SELECT id, gestor_id, suplente_id FROM delegacoes WHERE id = ?')
    .bind(id)
    .first<{ id: string; gestor_id: string; suplente_id: string }>();
  if (!alvo) return c.json({ ok: false, erro: 'Delegação não encontrada.' }, 404);

  const agora = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM delegacoes WHERE id = ?').bind(id),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, NULL, 'delegacao_removida', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      JSON.stringify({ delegacao_id: id, gestor_id: alvo.gestor_id, suplente_id: alvo.suplente_id }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);

  return c.json({ ok: true });
});

export default delegacoesRouter;
