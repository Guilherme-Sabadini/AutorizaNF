// Lixeira da importação (24/07/2026) — a tela que acaba com o descarte
// silencioso da porta automática. Toda nota filtrada pelo /api/importar deixa
// rastro em `descartes_importacao` (migration 0052) + XML no R2; aqui o admin
// LISTA o que foi descartado (por padrão só as categorias revisáveis), BAIXA o
// XML original e RECUPERA um descarte — o XML re-entra pelo MESMO processamento
// da importação, só que ignorando os filtros (processarXmlImportado com
// ignorarFiltros=true).
//
// Montada em /api/descartes no index.ts, no grupo OPERACIONAL (sessão admin;
// leitura pra qualquer autenticado, escrita bloqueada pro visualizador).
import { Hono } from 'hono';
import { lerPaginacao, respostaPaginacao } from '../lib/paginacao';
import { processarXmlImportado } from './importar';

type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
  TOKEN_SECRET: string;
  PUBLIC_BASE_URL: string;
  INGEST_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
};

const descartesRouter = new Hono<{ Bindings: Bindings }>();

type LinhaDescarte = {
  id: string;
  categoria: string;
  motivo: string | null;
  revisavel: number;
  tipo: string | null;
  chave_acesso: string | null;
  numero: string | null;
  serie: string | null;
  emitente_nome: string | null;
  emitente_cnpj: string | null;
  destinatario_cnpj: string | null;
  valor: number | null;
  data_emissao: string | null;
  empresa_cnpj: string | null;
  nome_arquivo: string | null;
  status: string;
  nota_id: string | null;
  visto_vezes: number;
  criado_em: string;
  atualizado_em: string;
};

// GET /api/descartes?filtro=revisaveis|todos|recuperados&pagina=&por_pagina=
// Default: só o que vale olho humano (revisável e ainda descartado). O bloco
// `contadores` alimenta o aviso da tela ("N aguardando revisão").
descartesRouter.get('/', async (c) => {
  const filtro = c.req.query('filtro') ?? 'revisaveis';
  const pag = lerPaginacao(c.req.query('pagina'), c.req.query('por_pagina'));

  let where = "status = 'descartado' AND revisavel = 1";
  if (filtro === 'todos') where = '1 = 1';
  else if (filtro === 'recuperados') where = "status = 'recuperado'";

  const [contagemRes, linhasRes, revisaveisRes] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT COUNT(*) AS total FROM descartes_importacao WHERE ${where}`),
    c.env.DB.prepare(
      `SELECT id, categoria, motivo, revisavel, tipo, chave_acesso, numero, serie,
              emitente_nome, emitente_cnpj, destinatario_cnpj, valor, data_emissao,
              empresa_cnpj, nome_arquivo, status, nota_id, visto_vezes, criado_em, atualizado_em
         FROM descartes_importacao
        WHERE ${where}
        ORDER BY criado_em DESC
        LIMIT ? OFFSET ?`
    ).bind(pag.porPagina, pag.offset),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS total FROM descartes_importacao WHERE status = 'descartado' AND revisavel = 1`
    ),
  ]);

  const total = Number((contagemRes.results?.[0] as { total: number } | undefined)?.total ?? 0);
  const revisaveis = Number(
    (revisaveisRes.results?.[0] as { total: number } | undefined)?.total ?? 0
  );

  return c.json({
    ok: true,
    descartes: (linhasRes.results ?? []) as LinhaDescarte[],
    contadores: { revisaveis },
    paginacao: respostaPaginacao(pag.pagina, pag.porPagina, total),
  });
});

// GET /api/descartes/:id/xml — baixa o XML original guardado no R2.
descartesRouter.get('/:id/xml', async (c) => {
  const d = await c.env.DB.prepare(
    'SELECT xml_r2_key, nome_arquivo FROM descartes_importacao WHERE id = ?'
  )
    .bind(c.req.param('id'))
    .first<{ xml_r2_key: string; nome_arquivo: string | null }>();
  if (!d) return c.json({ ok: false, erro: 'Descarte não encontrado.' }, 404);

  const objeto = await c.env.STORAGE.get(d.xml_r2_key);
  if (!objeto) return c.json({ ok: false, erro: 'O XML não está mais guardado.' }, 404);

  const nome = (d.nome_arquivo || 'descarte.xml').replace(/[^\w.\-]/g, '_');
  return new Response(objeto.body, {
    headers: {
      'Content-Type': 'application/xml',
      'Content-Disposition': `attachment; filename="${nome}"`,
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

// POST /api/descartes/:id/recuperar — o XML re-entra IGNORANDO os filtros e
// vira nota normal (status recebida). Se a nota já existir (alguém cadastrou à
// mão nesse meio-tempo), aponta pra ela. A linha vira 'recuperado' + nota_id.
descartesRouter.post('/:id/recuperar', async (c) => {
  const id = c.req.param('id');
  const d = await c.env.DB.prepare(
    'SELECT id, status, nota_id, xml_r2_key, nome_arquivo, empresa_cnpj FROM descartes_importacao WHERE id = ?'
  )
    .bind(id)
    .first<{
      id: string;
      status: string;
      nota_id: string | null;
      xml_r2_key: string;
      nome_arquivo: string | null;
      empresa_cnpj: string | null;
    }>();
  if (!d) return c.json({ ok: false, erro: 'Descarte não encontrado.' }, 404);
  if (d.status === 'recuperado') {
    return c.json({ ok: false, erro: 'Já foi recuperado.', nota_id: d.nota_id }, 409);
  }

  const objeto = await c.env.STORAGE.get(d.xml_r2_key);
  if (!objeto) {
    return c.json({ ok: false, erro: 'O XML original não está mais guardado — não dá pra recuperar.' }, 410);
  }
  const bytes = await objeto.arrayBuffer();

  const r = await processarXmlImportado(c.env, bytes, {
    nomeArquivo: d.nome_arquivo ?? 'recuperado.xml',
    empresaCnpjHeader: d.empresa_cnpj,
    ip: c.req.header('cf-connecting-ip') ?? null,
    userAgent: 'recuperacao-lixeira',
    ignorarFiltros: true,
    waitUntil: (p) => {
      try {
        c.executionCtx.waitUntil(p);
      } catch {
        void p;
      }
    },
  });

  const agora = new Date().toISOString();

  if (r.resultado === 'criada' || (r.resultado === 'duplicada' && r.nota_id)) {
    const notaId = r.resultado === 'criada' ? r.nota_id : r.nota_id!;
    await c.env.DB.prepare(
      `UPDATE descartes_importacao SET status = 'recuperado', nota_id = ?, atualizado_em = ? WHERE id = ?`
    )
      .bind(notaId, agora, id)
      .run();
    return c.json({
      ok: true,
      nota_id: notaId,
      ja_existia: r.resultado === 'duplicada',
    });
  }

  // Não virou nota nem achou duplicata: devolve o motivo (ex.: evento não é
  // nota; XML que nem a IA lê continua precisando de cadastro manual).
  const motivo =
    r.resultado === 'erro'
      ? r.erro
      : r.resultado === 'ignorada' || r.resultado === 'guardado_lixeira'
        ? `Não dá pra virar nota (${r.motivo}).`
        : 'Não foi possível recuperar.';
  return c.json({ ok: false, erro: motivo }, 422);
});

export default descartesRouter;
