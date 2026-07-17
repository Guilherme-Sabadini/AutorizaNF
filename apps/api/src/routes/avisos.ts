// Rotas da Central de Avisos (Etapa 3) — protegidas por sessão admin (ver
// index.ts). Resolver/ignorar só muda o status (arquiva) — nunca apaga.
import { Hono, type Context } from 'hono';
import { lerPaginacao, respostaPaginacao, paginacaoTudoNumaPagina } from '../lib/paginacao';

type Bindings = {
  DB: D1Database;
};

const avisosRouter = new Hono<{ Bindings: Bindings }>();

type LinhaAviso = {
  id: string;
  tipo: string;
  severidade: string;
  titulo: string;
  descricao: string | null;
  payload: string | null;
  lido: number;
  status: string;
  criado_em: string;
  atualizado_em: string;
};

function paraContrato(a: LinhaAviso) {
  let payload: unknown = null;
  if (a.payload) {
    try {
      payload = JSON.parse(a.payload);
    } catch {
      payload = null;
    }
  }
  return { ...a, payload, lido: a.lido === 1 };
}

// GET /api/avisos — abertos por padrão; ?arquivados=1 traz tudo.
// Paginação (Fase 1) opcional: sem ?pagina/?por_pagina, mantém o LIMIT 200 antigo.
avisosRouter.get('/', async (c) => {
  const comArquivados = c.req.query('arquivados') === '1';
  const filtro = comArquivados ? '' : `WHERE status = 'aberto'`;
  const pag = lerPaginacao(c.req.query('pagina'), c.req.query('por_pagina'));

  const totalRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total FROM avisos ${filtro}`
  ).first<{ total: number }>();
  const total = totalRow?.total ?? 0;

  const sqlLista = `SELECT id, tipo, severidade, titulo, descricao, payload, lido, status, criado_em, atualizado_em
     FROM avisos ${filtro}
     ORDER BY (status = 'aberto') DESC, criado_em DESC`;

  const { results } = pag.paginado
    ? await c.env.DB.prepare(`${sqlLista} LIMIT ? OFFSET ?`)
        .bind(pag.porPagina, pag.offset)
        .all<LinhaAviso>()
    : await c.env.DB.prepare(`${sqlLista} LIMIT 200`).all<LinhaAviso>();

  const naoLidos = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total FROM avisos WHERE status = 'aberto' AND lido = 0`
  ).first<{ total: number }>();

  return c.json({
    ok: true,
    avisos: results.map(paraContrato),
    nao_lidos: naoLidos?.total ?? 0,
    paginacao: pag.paginado
      ? respostaPaginacao(pag.pagina, pag.porPagina, total)
      : paginacaoTudoNumaPagina(total),
  });
});

// GET /api/avisos/contador — só o número do sininho (barato pro polling)
avisosRouter.get('/contador', async (c) => {
  const linha = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total FROM avisos WHERE status = 'aberto' AND lido = 0`
  ).first<{ total: number }>();
  return c.json({ ok: true, nao_lidos: linha?.total ?? 0 });
});

// POST /api/avisos/marcar-lidos — abrir a central zera o contador
avisosRouter.post('/marcar-lidos', async (c) => {
  await c.env.DB.prepare(
    `UPDATE avisos SET lido = 1, atualizado_em = ? WHERE status = 'aberto' AND lido = 0`
  )
    .bind(new Date().toISOString())
    .run();
  return c.json({ ok: true });
});

// POST /api/avisos/:id/resolver | /:id/ignorar — arquiva (não apaga)
async function arquivar(c: Context<{ Bindings: Bindings }>, status: 'resolvido' | 'ignorado') {
  const id = c.req.param('id');
  const resultado = await c.env.DB.prepare(
    `UPDATE avisos SET status = ?, lido = 1, atualizado_em = ? WHERE id = ? AND status = 'aberto'`
  )
    .bind(status, new Date().toISOString(), id)
    .run();
  if (resultado.meta.changes !== 1) {
    const existe = await c.env.DB.prepare('SELECT id FROM avisos WHERE id = ?').bind(id).first();
    if (!existe) return c.json({ ok: false, erro: 'Aviso não encontrado' }, 404);
    return c.json({ ok: false, erro: 'Este aviso já foi arquivado.' }, 409);
  }
  return c.json({ ok: true });
}

avisosRouter.post('/:id/resolver', (c) => arquivar(c, 'resolvido'));
avisosRouter.post('/:id/ignorar', (c) => arquivar(c, 'ignorado'));

export default avisosRouter;
