// Rotas de fornecedores — o "histórico" que liga um CNPJ ao destinatário
// padrão. Preenchido automaticamente ao salvar notas (aprende pelo CNPJ) e
// editável na tela Fornecedores. Sempre com bind — nunca interpolar valores.
import { Hono } from 'hono';

type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
};

const fornecedoresRouter = new Hono<{ Bindings: Bindings }>();

// Só os 14 dígitos do CNPJ (sem pontuação)
function limparCnpj(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const digitos = valor.replace(/\D/g, '');
  return digitos.length === 14 ? digitos : null;
}

// GET /api/fornecedores — lista com o nome do destinatário (JOIN)
fornecedoresRouter.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT f.id, f.cnpj, f.nome, f.destinatario_id, g.nome AS destinatario_nome,
            g.tipo AS destinatario_tipo, f.atualizado_em
     FROM fornecedores f
     LEFT JOIN gestores g ON g.id = f.destinatario_id
     ORDER BY f.nome IS NULL, f.nome, f.cnpj`
  ).all<{
    id: string;
    cnpj: string;
    nome: string | null;
    destinatario_id: string | null;
    destinatario_nome: string | null;
    destinatario_tipo: string | null;
    atualizado_em: string;
  }>();

  return c.json({ ok: true, fornecedores: results });
});

// POST /api/fornecedores — cria/atualiza (upsert por CNPJ) o vínculo
// CNPJ -> destinatário. destinatario_id null limpa o vínculo.
fornecedoresRouter.post('/', async (c) => {
  let corpo: unknown;
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em formato JSON válido.' }, 400);
  }
  const { cnpj, nome, destinatario_id } = (corpo ?? {}) as {
    cnpj?: unknown;
    nome?: unknown;
    destinatario_id?: unknown;
  };

  const cnpjLimpo = limparCnpj(cnpj);
  if (!cnpjLimpo) {
    return c.json({ ok: false, erro: 'CNPJ inválido — informe os 14 dígitos.' }, 400);
  }

  const nomeLimpo =
    typeof nome === 'string' && nome.trim() !== '' ? nome.trim().slice(0, 160) : null;

  let destinatarioId: string | null = null;
  if (destinatario_id !== undefined && destinatario_id !== null && destinatario_id !== '') {
    if (typeof destinatario_id !== 'string') {
      return c.json({ ok: false, erro: 'Destinatário inválido.' }, 400);
    }
    const existe = await c.env.DB.prepare('SELECT id FROM gestores WHERE id = ? AND ativo = 1')
      .bind(destinatario_id)
      .first();
    if (!existe) {
      return c.json({ ok: false, erro: 'Destinatário não encontrado.' }, 400);
    }
    destinatarioId = destinatario_id;
  }

  const agora = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO fornecedores (id, cnpj, nome, destinatario_id, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(cnpj) DO UPDATE SET
       nome = COALESCE(excluded.nome, fornecedores.nome),
       destinatario_id = excluded.destinatario_id,
       atualizado_em = excluded.atualizado_em`
  )
    .bind(crypto.randomUUID(), cnpjLimpo, nomeLimpo, destinatarioId, agora, agora)
    .run();

  const salvo = await c.env.DB.prepare(
    `SELECT f.id, f.cnpj, f.nome, f.destinatario_id, g.nome AS destinatario_nome,
            g.tipo AS destinatario_tipo, f.atualizado_em
     FROM fornecedores f
     LEFT JOIN gestores g ON g.id = f.destinatario_id
     WHERE f.cnpj = ?`
  )
    .bind(cnpjLimpo)
    .first();

  return c.json({ ok: true, fornecedor: salvo });
});

// DELETE /api/fornecedores/:id — remove um fornecedor do histórico
fornecedoresRouter.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const alvo = await c.env.DB.prepare('SELECT id FROM fornecedores WHERE id = ?').bind(id).first();
  if (!alvo) return c.json({ ok: false, erro: 'Fornecedor não encontrado.' }, 404);
  await c.env.DB.prepare('DELETE FROM fornecedores WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

export default fornecedoresRouter;
