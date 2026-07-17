// Rotas de categorias (Fase 1) — a lista EDITÁVEL que alimenta os selects de
// categoria da nota e a "categoria padrão" do fornecedor. A nota/fornecedor
// guarda o NOME (texto) da categoria, não o id — excluir uma categoria em uso
// é bloqueado pra lista nunca ficar mentindo pro histórico.
import { Hono } from 'hono';

type Bindings = {
  DB: D1Database;
};

const categoriasRouter = new Hono<{ Bindings: Bindings }>();

export type CategoriaLinha = { id: string; nome: string; criado_em: string };

/** Nome canônico: minúsculo, sem espaços nas pontas, 2–40 caracteres. */
export function normalizarNomeCategoria(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const limpo = valor.trim().toLowerCase().replace(/\s+/g, ' ');
  if (limpo.length < 2 || limpo.length > 40) return null;
  return limpo;
}

// GET /api/categorias — lista completa, em ordem alfabética
categoriasRouter.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, nome, criado_em FROM categorias ORDER BY nome'
  ).all<CategoriaLinha>();
  return c.json({ ok: true, categorias: results });
});

// POST /api/categorias — cria uma categoria nova ({ nome })
categoriasRouter.post('/', async (c) => {
  let corpo: { nome?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const nome = normalizarNomeCategoria(corpo.nome);
  if (!nome) {
    return c.json(
      { ok: false, erro: 'Nome de categoria inválido — use de 2 a 40 caracteres.' },
      400
    );
  }

  const id = crypto.randomUUID();
  const agora = new Date().toISOString();
  try {
    await c.env.DB.batch([
      c.env.DB.prepare('INSERT INTO categorias (id, nome, criado_em) VALUES (?, ?, ?)').bind(
        id,
        nome,
        agora
      ),
      c.env.DB.prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         VALUES (?, NULL, 'categoria_criada', ?, ?, ?, ?)`
      ).bind(
        crypto.randomUUID(),
        JSON.stringify({ categoria_id: id, nome }),
        c.req.header('cf-connecting-ip') ?? null,
        c.req.header('user-agent') ?? null,
        agora
      ),
    ]);
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : String(erro);
    if (mensagem.includes('UNIQUE')) {
      return c.json({ ok: false, erro: 'Esta categoria já existe.' }, 409);
    }
    throw erro;
  }

  return c.json({ ok: true, categoria: { id, nome, criado_em: agora } }, 201);
});

// DELETE /api/categorias/:id — só quando a categoria não está em uso
categoriasRouter.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const alvo = await c.env.DB.prepare('SELECT id, nome FROM categorias WHERE id = ?')
    .bind(id)
    .first<{ id: string; nome: string }>();
  if (!alvo) return c.json({ ok: false, erro: 'Categoria não encontrada.' }, 404);

  // Em uso? Nota classificada com ela, fornecedor com ela como padrão OU
  // regra (Fase 4) que a usa na condição/ação. `regras` pode não existir antes
  // da migration 0024 — o COALESCE via try não dá; usa subselect defensivo.
  let usoRegras = 0;
  try {
    const r = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM regras
       WHERE quando_categoria = ? COLLATE NOCASE OR entao_categoria = ? COLLATE NOCASE`
    )
      .bind(alvo.nome, alvo.nome)
      .first<{ n: number }>();
    usoRegras = r?.n ?? 0;
  } catch {
    // tabela regras ainda não existe: segue sem esse check
  }
  const uso = await c.env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM notas WHERE categoria = ? COLLATE NOCASE) AS notas,
       (SELECT COUNT(*) FROM fornecedores WHERE categoria_padrao = ? COLLATE NOCASE) AS fornecedores`
  )
    .bind(alvo.nome, alvo.nome)
    .first<{ notas: number; fornecedores: number }>();
  if ((uso && (uso.notas > 0 || uso.fornecedores > 0)) || usoRegras > 0) {
    const partes: string[] = [];
    if (uso && uso.notas > 0) partes.push(`${uso.notas} nota${uso.notas > 1 ? 's' : ''}`);
    if (uso && uso.fornecedores > 0) {
      partes.push(`${uso.fornecedores} fornecedor${uso.fornecedores > 1 ? 'es' : ''}`);
    }
    if (usoRegras > 0) partes.push(`${usoRegras} regra${usoRegras > 1 ? 's' : ''}`);
    return c.json(
      {
        ok: false,
        erro: `A categoria "${alvo.nome}" está em uso por ${partes.join(' e ')} — troque lá antes de excluir.`,
      },
      400
    );
  }

  const agora = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM categorias WHERE id = ?').bind(id),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, NULL, 'categoria_excluida', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      JSON.stringify({ categoria_id: id, nome: alvo.nome }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);

  return c.json({ ok: true });
});

export default categoriasRouter;
