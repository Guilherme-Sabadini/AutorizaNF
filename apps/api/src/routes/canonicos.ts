// Itens CANÔNICOS (Etapa 7 do batch) — a tela "é a mesma peça? sim/não".
// Lista os canônicos (com nº de fornecedores/itens), renomeia, JUNTA dois que
// são a mesma peça e SEPARA um produto-de-fornecedor pra fora. Também o backfill
// que atribui canônico aos itens que ainda não têm. Protegida como operacional
// (leitura pra autenticado; escrita bloqueada pro visualizador — via index.ts).
import { Hono } from 'hono';
import { lerPaginacao, respostaPaginacao } from '../lib/paginacao';
import { atribuirCanonicosDeNotas } from '../lib/canonico';
import { unidadeCanonica } from '../lib/custo';

type Bindings = { DB: D1Database };
const canonicosRouter = new Hono<{ Bindings: Bindings }>();

// GET /api/canonicos — lista com contadores; ?busca &comparavel=1 &pagina &por_pagina
canonicosRouter.get('/', async (c) => {
  const busca = (c.req.query('busca') ?? '').trim();
  const soComparaveis = c.req.query('comparavel') === '1';
  const pag = lerPaginacao(c.req.query('pagina'), c.req.query('por_pagina'));

  const cond: string[] = [];
  const binds: unknown[] = [];
  if (busca) {
    cond.push('(UPPER(c.nome) LIKE ? OR c.ncm LIKE ?)');
    const b = `%${busca.toUpperCase()}%`;
    binds.push(b, `%${busca}%`);
  }
  const nForn = `(SELECT COUNT(DISTINCT i.emitente_cnpj) FROM nota_itens i WHERE i.item_canonico_id = c.id)`;
  if (soComparaveis) cond.push(`${nForn} >= 2`);
  const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';

  const totalRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM itens_canonicos c ${where}`,
  )
    .bind(...binds)
    .first<{ n: number }>();
  const total = totalRow?.n ?? 0;

  const { results } = await c.env.DB.prepare(
    `SELECT c.id, c.nome, c.unidade_canonica, c.ncm,
            (SELECT COUNT(*) FROM nota_itens i WHERE i.item_canonico_id = c.id) AS n_itens,
            ${nForn} AS n_fornecedores
       FROM itens_canonicos c
       ${where}
      ORDER BY n_fornecedores DESC, n_itens DESC, c.nome
      LIMIT ? OFFSET ?`,
  )
    .bind(...binds, pag.porPagina, pag.offset)
    .all();

  return c.json({
    ok: true,
    canonicos: results,
    paginacao: respostaPaginacao(pag.pagina, pag.porPagina, total),
  });
});

// GET /api/canonicos/:id — o canônico + seus itens agrupados por fornecedor
// (pra você conferir "é a mesma peça?" e decidir juntar/separar).
canonicosRouter.get('/:id', async (c) => {
  const id = c.req.param('id');
  const canonico = await c.env.DB.prepare(
    'SELECT id, nome, unidade_canonica, ncm FROM itens_canonicos WHERE id = ?',
  )
    .bind(id)
    .first();
  if (!canonico) return c.json({ ok: false, erro: 'Item canônico não encontrado.' }, 404);

  const { results: itens } = await c.env.DB.prepare(
    `SELECT i.emitente_cnpj, i.codigo,
            MAX(COALESCE(i.descricao_base, i.descricao)) AS descricao,
            i.unidade, COUNT(*) AS compras,
            f.nome AS fornecedor_nome, f.apelido AS fornecedor_apelido
       FROM nota_itens i
       LEFT JOIN fornecedores f ON f.cnpj = i.emitente_cnpj
      WHERE i.item_canonico_id = ?
      GROUP BY i.emitente_cnpj, i.codigo
      ORDER BY compras DESC`,
  )
    .bind(id)
    .all();

  return c.json({ ok: true, canonico, itens });
});

// PUT /api/canonicos/:id — renomeia (e opcional: corrige a unidade canônica)
canonicosRouter.put('/:id', async (c) => {
  const id = c.req.param('id');
  let corpo: Record<string, unknown>;
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const sets: string[] = [];
  const binds: unknown[] = [];
  if (typeof corpo.nome === 'string') {
    const nome = corpo.nome.trim().replace(/\s+/g, ' ');
    if (nome.length < 1 || nome.length > 120) {
      return c.json({ ok: false, erro: 'Nome: de 1 a 120 caracteres.' }, 400);
    }
    sets.push('nome = ?');
    binds.push(nome);
  }
  if (typeof corpo.unidade_canonica === 'string') {
    sets.push('unidade_canonica = ?');
    binds.push(unidadeCanonica(corpo.unidade_canonica));
  }
  if (sets.length === 0) return c.json({ ok: true });
  sets.push('atualizado_em = ?');
  binds.push(new Date().toISOString(), id);
  const r = await c.env.DB.prepare(
    `UPDATE itens_canonicos SET ${sets.join(', ')} WHERE id = ?`,
  )
    .bind(...binds)
    .run();
  if ((r.meta.changes ?? 0) === 0) return c.json({ ok: false, erro: 'Item canônico não encontrado.' }, 404);
  return c.json({ ok: true });
});

// POST /api/canonicos/merge — junta B(s) em A (mesma peça). As chaves de B
// passam a apontar pra A (o agrupamento futuro cai em A) e os itens migram.
canonicosRouter.post('/merge', async (c) => {
  let corpo: { para?: unknown; de?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const para = typeof corpo.para === 'string' ? corpo.para : '';
  const de = Array.isArray(corpo.de) ? corpo.de.filter((x): x is string => typeof x === 'string' && x !== para) : [];
  if (!para || de.length === 0) {
    return c.json({ ok: false, erro: 'Escolha o item que FICA (para) e ao menos um pra juntar (de).' }, 400);
  }
  const alvo = await c.env.DB.prepare('SELECT id FROM itens_canonicos WHERE id = ?').bind(para).first();
  if (!alvo) return c.json({ ok: false, erro: 'Item canônico de destino não encontrado.' }, 404);

  const agora = new Date().toISOString();
  const stmts = [];
  for (const b of de) {
    stmts.push(
      c.env.DB.prepare('UPDATE nota_itens SET item_canonico_id = ? WHERE item_canonico_id = ?').bind(para, b),
      c.env.DB.prepare('UPDATE item_canonico_chave SET item_canonico_id = ? WHERE item_canonico_id = ?').bind(para, b),
      c.env.DB.prepare('DELETE FROM itens_canonicos WHERE id = ?').bind(b),
    );
  }
  stmts.push(
    c.env.DB.prepare('UPDATE itens_canonicos SET atualizado_em = ? WHERE id = ?').bind(agora, para),
  );
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, juntados: de.length });
});

// POST /api/canonicos/:id/separar — tira um produto-de-fornecedor (CNPJ+código)
// pra um canônico NOVO (quando o agrupamento juntou coisas diferentes).
canonicosRouter.post('/:id/separar', async (c) => {
  const id = c.req.param('id');
  let corpo: { cnpj?: unknown; codigo?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const cnpj = typeof corpo.cnpj === 'string' ? corpo.cnpj : '';
  const codigo = typeof corpo.codigo === 'string' ? corpo.codigo : '';
  if (!cnpj || !codigo) return c.json({ ok: false, erro: 'Informe o fornecedor e o código a separar.' }, 400);

  // Pega um item representativo do grupo pra nomear o canônico novo.
  const rep = await c.env.DB.prepare(
    `SELECT COALESCE(descricao_base, descricao) AS nome, unidade, ncm
       FROM nota_itens
      WHERE item_canonico_id = ? AND emitente_cnpj = ? AND codigo = ? LIMIT 1`,
  )
    .bind(id, cnpj, codigo)
    .first<{ nome: string; unidade: string | null; ncm: string | null }>();
  if (!rep) return c.json({ ok: false, erro: 'Esse produto não está neste item canônico.' }, 404);

  const novoId = crypto.randomUUID();
  const agora = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO itens_canonicos (id, nome, unidade_canonica, ncm, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(novoId, rep.nome, unidadeCanonica(rep.unidade), rep.ncm, agora, agora),
    c.env.DB.prepare(
      'UPDATE nota_itens SET item_canonico_id = ? WHERE item_canonico_id = ? AND emitente_cnpj = ? AND codigo = ?',
    ).bind(novoId, id, cnpj, codigo),
  ]);
  return c.json({ ok: true, id: novoId });
});

// POST /api/canonicos/reprocessar — BACKFILL: atribui canônico aos itens que
// ainda não têm (?limite notas por bloco; re-rodar até restantes = 0).
canonicosRouter.post('/reprocessar', async (c) => {
  const limite = Math.min(Math.max(Number(c.req.query('limite')) || 200, 1), 500);
  const { results: notas } = await c.env.DB.prepare(
    `SELECT DISTINCT nota_id FROM nota_itens WHERE item_canonico_id IS NULL LIMIT ?`,
  )
    .bind(limite)
    .all<{ nota_id: string }>();
  const ids = (notas ?? []).map((n) => n.nota_id);
  const r = await atribuirCanonicosDeNotas(c.env.DB, ids);
  const restante = await c.env.DB.prepare(
    'SELECT COUNT(DISTINCT nota_id) AS n FROM nota_itens WHERE item_canonico_id IS NULL',
  ).first<{ n: number }>();
  return c.json({ ok: true, ...r, restantes: restante?.n ?? 0 });
});

export default canonicosRouter;
