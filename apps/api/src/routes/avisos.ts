// Rotas da Central de Avisos (Etapa 3) — protegidas por sessão admin (ver
// index.ts). Resolver/ignorar só muda o status (arquiva) — nunca apaga.
import { Hono, type Context } from 'hono';
import { lerPaginacao, respostaPaginacao, paginacaoTudoNumaPagina } from '../lib/paginacao';
import { NIVEL_POR_TIPO, nivelDoAviso, type TipoAviso } from '../lib/avisos';

// Listas derivadas do mapa de níveis (lib/avisos.ts é a única fonte).
const TIPOS_LOG = (Object.keys(NIVEL_POR_TIPO) as TipoAviso[]).filter(
  (t) => NIVEL_POR_TIPO[t] === 'log'
);
const TIPOS_CRITICOS = (Object.keys(NIVEL_POR_TIPO) as TipoAviso[]).filter(
  (t) => NIVEL_POR_TIPO[t] === 'critico'
);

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
  // Item 6: o NÍVEL (critico/atencao/log) vem do servidor pro front não
  // reimplementar a tabela — e pra mudar de nível em um lugar só.
  // 0068: severidade 'critico' do CASO (ex.: sla_parada aos 7 dias) promove o
  // nível na tela — borda vermelha e topo, sem o front saber da regra.
  const nivel = a.severidade === 'critico' ? 'critico' : nivelDoAviso(a.tipo);
  return { ...a, payload, lido: a.lido === 1, nivel };
}

/** Filtro SQL por nível pedido (?nivel=caixa|log|todos). "caixa" = o que pede
 *  ação (critico + atencao); "log" = a aba Atividade. */
function filtroNivel(nivel: string | undefined): string {
  const lista = (tipos: string[]) => tipos.map((t) => `'${t}'`).join(',');
  if (nivel === 'log') return `tipo IN (${lista(TIPOS_LOG)})`;
  if (nivel === 'todos') return '';
  return `tipo NOT IN (${lista(TIPOS_LOG)})`; // caixa (padrão)
}

// GET /api/avisos — abertos por padrão; ?arquivados=1 traz tudo.
// Paginação (Fase 1) opcional: sem ?pagina/?por_pagina, mantém o LIMIT 200 antigo.
avisosRouter.get('/', async (c) => {
  const comArquivados = c.req.query('arquivados') === '1';
  // Item 6: a lista passou a ser filtrada por NÍVEL. Sem ?nivel, vem a CAIXA
  // (o que pede ação) — o log some daqui e vive na aba Atividade.
  const condicoes = [
    comArquivados ? '' : `status = 'aberto'`,
    filtroNivel(c.req.query('nivel')),
  ].filter(Boolean);
  const filtro = condicoes.length > 0 ? `WHERE ${condicoes.join(' AND ')}` : '';
  const pag = lerPaginacao(c.req.query('pagina'), c.req.query('por_pagina'));

  const totalRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total FROM avisos ${filtro}`
  ).first<{ total: number }>();
  const total = totalRow?.total ?? 0;

  // Crítico SEMPRE no topo (é a regra do "nunca some, sempre visível"), depois
  // aberto antes de arquivado, depois o mais novo primeiro.
  const ordemCritico = `CASE WHEN severidade = 'critico' OR tipo IN (${TIPOS_CRITICOS.map((t) => `'${t}'`).join(',')}) THEN 0 ELSE 1 END`;
  const sqlLista = `SELECT id, tipo, severidade, titulo, descricao, payload, lido, status, criado_em, atualizado_em
     FROM avisos ${filtro}
     ORDER BY ${ordemCritico}, (status = 'aberto') DESC, criado_em DESC`;

  const { results } = pag.paginado
    ? await c.env.DB.prepare(`${sqlLista} LIMIT ? OFFSET ?`)
        .bind(pag.porPagina, pag.offset)
        .all<LinhaAviso>()
    : await c.env.DB.prepare(`${sqlLista} LIMIT 200`).all<LinhaAviso>();

  // Contadores: "nao_lidos" só do que PEDE AÇÃO (o log não é pendência) e o
  // total do log, pro rótulo da aba Atividade.
  const naoLidos = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total FROM avisos WHERE status = 'aberto' AND lido = 0
       AND ${filtroNivel('caixa')}`
  ).first<{ total: number }>();
  const totalLog = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total FROM avisos WHERE status = 'aberto' AND ${filtroNivel('log')}`
  ).first<{ total: number }>();

  return c.json({
    ok: true,
    avisos: results.map(paraContrato),
    nao_lidos: naoLidos?.total ?? 0,
    total_log: totalLog?.total ?? 0,
    paginacao: pag.paginado
      ? respostaPaginacao(pag.pagina, pag.porPagina, total)
      : paginacaoTudoNumaPagina(total),
  });
});

// GET /api/avisos/contador — o número do sininho (barato pro polling).
// Item 6: conta SÓ o que pede ação. O sino parou de gritar por log —
// era 71% do volume ("o estoque autorizou", "lote conferido").
// Item 9 (28/07, decisão do Guilherme): o badge conta o que está ABERTO, não
// o que "não foi lido" — em produção 100% dos avisos estavam lidos e 0
// resolvidos, ou seja, "marcar lido" tinha virado a saída fácil e o sino
// mentia "tudo em dia". Pendência agora só sai RESOLVENDO (ou ignorando).
avisosRouter.get('/contador', async (c) => {
  const linha = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total FROM avisos
      WHERE status = 'aberto' AND ${filtroNivel('caixa')}`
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
