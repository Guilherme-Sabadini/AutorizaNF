// Lotes de envio (Estágio 8) — detalhamento de um lote conferido pelo gestor:
// cada nota com a decisão (autorizada / recusada / autorizada com ressalva) e o
// motivo/observação. Rota admin (protegida no index.ts).
import { Hono } from 'hono';

type Bindings = {
  DB: D1Database;
};

const lotesRouter = new Hono<{ Bindings: Bindings }>();

// GET /api/lotes/:id — cabeçalho do lote + as notas com a decisão de cada uma.
lotesRouter.get('/:id', async (c) => {
  const id = c.req.param('id');
  const lote = await c.env.DB.prepare(
    `SELECT id, gestor_id, gestor_nome, total_notas, concluido, concluido_em, criado_em
       FROM lotes WHERE id = ?`
  )
    .bind(id)
    .first<{
      id: string;
      gestor_id: string | null;
      gestor_nome: string | null;
      total_notas: number;
      concluido: number;
      concluido_em: string | null;
      criado_em: string;
    }>();
  if (!lote) return c.json({ ok: false, erro: 'Lote não encontrado.' }, 404);

  const { results } = await c.env.DB.prepare(
    `SELECT n.id, n.numero, n.emitente_nome, n.valor, n.status,
            n.motivo_recusa, n.ressalva, n.respondida_em
       FROM lote_notas ln
       JOIN notas n ON n.id = ln.nota_id
      WHERE ln.lote_id = ?
      ORDER BY n.respondida_em, n.emitente_nome`
  )
    .bind(id)
    .all<{
      id: string;
      numero: string | null;
      emitente_nome: string | null;
      valor: number | null;
      status: string;
      motivo_recusa: string | null;
      ressalva: string | null;
      respondida_em: string | null;
    }>();

  const notas = results.map((n) => {
    // decisão derivada do status (+ ressalva)
    let decisao: 'autorizada' | 'autorizada_com_ressalva' | 'recusada' | 'pendente';
    if (n.status === 'recusada') decisao = 'recusada';
    else if (n.status === 'autorizada' || n.status === 'enviada_financeiro')
      decisao = n.ressalva ? 'autorizada_com_ressalva' : 'autorizada';
    else decisao = 'pendente'; // ainda enviada_gestor / recebida
    return {
      id: n.id,
      numero: n.numero,
      emitente_nome: n.emitente_nome,
      valor: n.valor,
      decisao,
      motivo_recusa: n.motivo_recusa,
      ressalva: n.ressalva,
      respondida_em: n.respondida_em,
    };
  });

  return c.json({
    ok: true,
    lote: {
      id: lote.id,
      gestor_nome: lote.gestor_nome,
      total_notas: lote.total_notas,
      concluido: lote.concluido === 1,
      concluido_em: lote.concluido_em,
      criado_em: lote.criado_em,
      notas,
    },
  });
});

export default lotesRouter;
