// Rotas de fornecedores — o "histórico" que liga um CNPJ ao destinatário
// padrão. Preenchido automaticamente ao salvar notas (aprende pelo CNPJ) e
// editável na tela Fornecedores. Sempre com bind — nunca interpolar valores.
import { Hono } from 'hono';
import { normalizarCnpj, normalizarCnpjValido } from '../lib/cnpj';
import { acharNomeParecido, criarAviso } from '../lib/avisos';
import { validarPagamento } from '../lib/pagamento';
import { aprenderPadroesDeFornecedor } from '../lib/aprendiz';
import { classificarFornecedoresSemCategoria } from '../lib/ia-categoria-fornecedor';

// CNPJ canônico -> formatado, pros textos de aviso (o front formata o resto)
function fmtCnpj(cnpj: string): string {
  return cnpj.length === 14 ? cnpj.replace(/^(..)(...)(...)(....)(..)$/, '$1.$2.$3/$4-$5') : cnpj;
}
import {
  calcularScoreFornecedor,
  type NotaDecidida,
  type ScoreFornecedor,
} from '../lib/score-fornecedor';
import { lerPaginacao, respostaPaginacao, paginacaoTudoNumaPagina } from '../lib/paginacao';

type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
};

const fornecedoresRouter = new Hono<{ Bindings: Bindings }>();

// Forma canônica do CNPJ (14 chars, sem pontuação) — leitura tolerante, sem
// exigir DV (dado antigo do banco pode ter DV errado e ainda precisa casar)
function limparCnpj(valor: unknown): string | null {
  return typeof valor === 'string' ? normalizarCnpj(valor) : null;
}

// Mapa CNPJ(14 díg) -> score de confiabilidade (D2). Puxa todas as notas já
// decididas com CNPJ numa consulta só e agrupa em memória, normalizando os
// dois lados (NFS-e digitada à mão pode gravar o CNPJ pontuado). Reusado pelo
// GET (lista toda) e pelo POST (pega o do CNPJ salvo) pra o contrato ficar
// consistente — todo fornecedor devolvido carrega o score.
async function scoresPorCnpj(db: D1Database): Promise<Map<string, ScoreFornecedor | null>> {
  const { results } = await db
    .prepare(
      `SELECT emitente_cnpj, status, valor, numero, ressalva, criada_em
       FROM notas
       WHERE emitente_cnpj IS NOT NULL AND emitente_cnpj != ''
         AND status IN ('autorizada', 'recusada', 'enviada_financeiro')`
    )
    .all<{
      emitente_cnpj: string;
      status: string;
      valor: number | null;
      numero: string | null;
      ressalva: string | null;
      criada_em: string;
    }>();

  const porCnpj = new Map<string, NotaDecidida[]>();
  for (const n of results) {
    const cnpj14 = limparCnpj(n.emitente_cnpj);
    if (!cnpj14) continue;
    const lista = porCnpj.get(cnpj14) ?? [];
    lista.push({
      status: n.status,
      valor: n.valor,
      numero: n.numero,
      ressalva: n.ressalva,
      criada_em: n.criada_em,
    });
    porCnpj.set(cnpj14, lista);
  }

  const scores = new Map<string, ScoreFornecedor | null>();
  for (const [cnpj14, notas] of porCnpj) {
    scores.set(cnpj14, calcularScoreFornecedor(notas));
  }
  return scores;
}

// GET /api/fornecedores — lista com o nome do destinatário (JOIN) e o score de
// confiabilidade (D2), calculado a partir das notas já decididas por CNPJ.
// Campos de pagamento (Etapa 2) + flag de estoque (Etapa 5) + perfil/política
// (Fase 1, migration 0016) devolvidos em toda leitura de fornecedor
const CAMPOS_PAGAMENTO = `f.pix_tipo, f.pix_chave, f.banco_nome, f.banco_agencia,
            f.banco_conta, f.banco_tipo_conta, f.banco_favorecido_nome, f.banco_favorecido_doc,
            f.estoque, f.apelido, f.observacoes, f.estado, f.categoria_padrao, f.classe_padrao,
            f.prazo_pagamento_dias, f.forma_pagamento, f.placa_obrigatoria,
            f.placa_dispensada, f.resumo_padrao, f.rota_estoque, f.descartar_importacao`;

type LinhaFornecedorLista = {
  id: string;
  cnpj: string;
  cnpj_raiz: string;
  nome: string | null;
  destinatario_id: string | null;
  destinatario_nome: string | null;
  destinatario_tipo: string | null;
  atualizado_em: string;
};

// Filtro de busca (server-side, Fase 1): casa o GRUPO inteiro — uma raiz de
// CNPJ entra se QUALQUER unidade dela casar nome/apelido/CNPJ (mesmo
// comportamento que antes era feito no cliente). Devolve o pedaço de SQL
// `cnpj_raiz IN (...)` + os binds, ou null quando não há busca.
function filtroBuscaRaiz(busca: string | undefined): { sql: string; binds: string[] } | null {
  const termo = busca?.trim();
  if (!termo) return null;
  const like = `%${termo.toLowerCase()}%`;
  const condicoes = ['LOWER(nome) LIKE ?', 'LOWER(apelido) LIKE ?'];
  const binds = [like, like];
  // CNPJ digitado (aceita pontuação e o alfanumérico novo) — só casa com 3+ chars
  const cnpjTermo = termo.toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (cnpjTermo.length >= 3) {
    condicoes.push('cnpj LIKE ?');
    binds.push(`%${cnpjTermo}%`);
  }
  return {
    sql: `cnpj_raiz IN (SELECT cnpj_raiz FROM fornecedores WHERE ${condicoes.join(' OR ')})`,
    binds,
  };
}

fornecedoresRouter.get('/', async (c) => {
  const pag = lerPaginacao(c.req.query('pagina'), c.req.query('por_pagina'));
  const busca = c.req.query('busca');

  // Score (D2): um mapa CNPJ -> score, calculado a partir das notas decididas.
  const scores = await scoresPorCnpj(c.env.DB);
  const comScore = (f: LinhaFornecedorLista) => {
    const cnpj14 = limparCnpj(f.cnpj);
    return { ...f, score: cnpj14 ? scores.get(cnpj14) ?? null : null };
  };

  // Modo compat (sem paginação): traz TUDO como antes — usado pelo ModalGuia e
  // pela tela de Regras, que precisam da lista completa por CNPJ.
  if (!pag.paginado) {
    const { results } = await c.env.DB.prepare(
      `SELECT f.id, f.cnpj, f.cnpj_raiz, f.nome, f.destinatario_id, g.nome AS destinatario_nome,
              g.tipo AS destinatario_tipo, f.atualizado_em, ${CAMPOS_PAGAMENTO}
       FROM fornecedores f
       LEFT JOIN gestores g ON g.id = f.destinatario_id
       ORDER BY f.nome IS NULL, f.nome, f.cnpj`
    ).all<LinhaFornecedorLista>();
    return c.json({
      ok: true,
      fornecedores: results.map(comScore),
      paginacao: paginacaoTudoNumaPagina(results.length),
    });
  }

  // Modo paginado: pagina por GRUPO (raiz de CNPJ) pra nunca "rachar" um grupo
  // de matriz/filial entre duas páginas. Conta grupos distintos, escolhe as
  // raízes da página (ordenadas pelo nome do grupo) e traz TODAS as unidades
  // dessas raízes.
  const filtro = filtroBuscaRaiz(busca);
  const whereRaiz = filtro ? `WHERE ${filtro.sql}` : '';
  const bindsFiltro = filtro ? filtro.binds : [];

  const totalRow = await c.env.DB.prepare(
    `SELECT COUNT(DISTINCT cnpj_raiz) AS total FROM fornecedores ${whereRaiz}`
  )
    .bind(...bindsFiltro)
    .first<{ total: number }>();
  const total = totalRow?.total ?? 0;

  const { results } = await c.env.DB.prepare(
    `WITH raizes AS (
       SELECT cnpj_raiz, MIN(nome) AS nome_grupo
       FROM fornecedores
       ${whereRaiz}
       GROUP BY cnpj_raiz
       ORDER BY (MIN(nome) IS NULL), MIN(nome), cnpj_raiz
       LIMIT ? OFFSET ?
     )
     SELECT f.id, f.cnpj, f.cnpj_raiz, f.nome, f.destinatario_id, g.nome AS destinatario_nome,
            g.tipo AS destinatario_tipo, f.atualizado_em, ${CAMPOS_PAGAMENTO}
     FROM fornecedores f
     JOIN raizes r ON r.cnpj_raiz = f.cnpj_raiz
     LEFT JOIN gestores g ON g.id = f.destinatario_id
     ORDER BY (r.nome_grupo IS NULL), r.nome_grupo, r.cnpj_raiz, (f.nome IS NULL), f.nome, f.cnpj`
  )
    .bind(...bindsFiltro, pag.porPagina, pag.offset)
    .all<LinhaFornecedorLista>();

  return c.json({
    ok: true,
    fornecedores: results.map(comScore),
    paginacao: respostaPaginacao(pag.pagina, pag.porPagina, total),
  });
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
  const { cnpj, nome, destinatario_id, somente_criar, estoque, rota_estoque } = (corpo ?? {}) as {
    cnpj?: unknown;
    nome?: unknown;
    destinatario_id?: unknown;
    somente_criar?: unknown;
    estoque?: unknown;
    rota_estoque?: unknown;
  };

  // Flag de estoque (Etapa 5): TODAS as notas deste fornecedor pedem código.
  // Ausente = preserva o que está salvo (null no COALESCE do upsert).
  let estoqueValor: number | null = null;
  if (estoque !== undefined) {
    if (typeof estoque !== 'boolean') {
      return c.json({ ok: false, erro: 'estoque deve ser true ou false.' }, 400);
    }
    estoqueValor = estoque ? 1 : 0;
  }

  // Rota de estoque (0036): o "aprovador padrão" é o Estoque (fila compartilhada);
  // as notas do fornecedor caem lá em vez de ir pro gestor regional. Ausente =
  // preserva. Quando ligada, não faz sentido ter destinatário de gestor.
  let rotaEstoqueValor: number | null = null;
  if (rota_estoque !== undefined) {
    if (typeof rota_estoque !== 'boolean') {
      return c.json({ ok: false, erro: 'rota_estoque deve ser true ou false.' }, 400);
    }
    rotaEstoqueValor = rota_estoque ? 1 : 0;
  }

  // Entrada manual: além de normalizar, confere o dígito verificador
  const cnpjLimpo = typeof cnpj === 'string' ? normalizarCnpjValido(cnpj) : null;
  if (!cnpjLimpo) {
    return c.json({ ok: false, erro: 'CNPJ inválido — confira os dígitos.' }, 400);
  }

  // Etapa 1.2: no "Adicionar fornecedor" da tela (somente_criar), CNPJ completo
  // repetido é DUPLICATA — bloqueia e devolve o cadastro existente pro aviso.
  // (Sem a flag continua sendo upsert: é assim que a edição da lista e o
  // "aprende pelo CNPJ" do cadastro de notas funcionam.)
  if (somente_criar === true) {
    const existente = await c.env.DB.prepare(
      'SELECT id, cnpj, nome FROM fornecedores WHERE cnpj = ?'
    )
      .bind(cnpjLimpo)
      .first<{ id: string; cnpj: string; nome: string | null }>();
    if (existente) {
      return c.json(
        {
          ok: false,
          erro: 'Este CNPJ já está cadastrado.',
          fornecedor_existente: existente,
        },
        409
      );
    }
  }

  const nomeLimpo =
    typeof nome === 'string' && nome.trim() !== '' ? nome.trim().slice(0, 160) : null;

  let destinatarioId: string | null = null;
  // Rota do estoque e destinatário de gestor são mutuamente exclusivos.
  if (rotaEstoqueValor !== 1 && destinatario_id !== undefined && destinatario_id !== null && destinatario_id !== '') {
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

  // Dados de pagamento (Etapa 2, opcionais). No upsert eles PRESERVAM o que
  // já existe quando não vêm no pedido (COALESCE) — trocar o destinatário na
  // lista não pode apagar a chave Pix. Pra trocar, é só mandar o campo novo.
  const pagamentoValidado = validarPagamento(corpo as Record<string, unknown>);
  if (!pagamentoValidado.ok) {
    return c.json({ ok: false, erro: pagamentoValidado.erro }, 400);
  }
  const pg = pagamentoValidado.dados;

  const agora = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO fornecedores (id, cnpj, nome, destinatario_id, pix_tipo, pix_chave,
                               banco_nome, banco_agencia, banco_conta, banco_tipo_conta,
                               banco_favorecido_nome, banco_favorecido_doc, estoque,
                               rota_estoque, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, 0), COALESCE(?, 0), ?, ?)
     ON CONFLICT(cnpj) DO UPDATE SET
       nome = COALESCE(excluded.nome, fornecedores.nome),
       destinatario_id = excluded.destinatario_id,
       pix_tipo = COALESCE(excluded.pix_tipo, fornecedores.pix_tipo),
       pix_chave = COALESCE(excluded.pix_chave, fornecedores.pix_chave),
       banco_nome = COALESCE(excluded.banco_nome, fornecedores.banco_nome),
       banco_agencia = COALESCE(excluded.banco_agencia, fornecedores.banco_agencia),
       banco_conta = COALESCE(excluded.banco_conta, fornecedores.banco_conta),
       banco_tipo_conta = COALESCE(excluded.banco_tipo_conta, fornecedores.banco_tipo_conta),
       banco_favorecido_nome = COALESCE(excluded.banco_favorecido_nome, fornecedores.banco_favorecido_nome),
       banco_favorecido_doc = COALESCE(excluded.banco_favorecido_doc, fornecedores.banco_favorecido_doc),
       estoque = COALESCE(?, fornecedores.estoque),
       rota_estoque = COALESCE(?, fornecedores.rota_estoque),
       atualizado_em = excluded.atualizado_em`
  )
    .bind(
      crypto.randomUUID(),
      cnpjLimpo,
      nomeLimpo,
      destinatarioId,
      pg.pix_tipo,
      pg.pix_chave,
      pg.banco_nome,
      pg.banco_agencia,
      pg.banco_conta,
      pg.banco_tipo_conta,
      pg.banco_favorecido_nome,
      pg.banco_favorecido_doc,
      estoqueValor,
      rotaEstoqueValor,
      agora,
      agora,
      estoqueValor,
      rotaEstoqueValor
    )
    .run();

  const salvo = await c.env.DB.prepare(
    `SELECT f.id, f.cnpj, f.cnpj_raiz, f.nome, f.destinatario_id, g.nome AS destinatario_nome,
            g.tipo AS destinatario_tipo, f.atualizado_em, ${CAMPOS_PAGAMENTO}
     FROM fornecedores f
     LEFT JOIN gestores g ON g.id = f.destinatario_id
     WHERE f.cnpj = ?`
  )
    .bind(cnpjLimpo)
    .first();

  // Aviso da Central (Etapa 3): nome MUITO parecido com outro grupo (CNPJ raiz
  // diferente) — possível cadastro errado. Não trava (criarAviso engole erro).
  if (nomeLimpo) {
    const parecido = await acharNomeParecido(c.env.DB, nomeLimpo, cnpjLimpo.slice(0, 8));
    if (parecido) {
      await criarAviso(c.env.DB, {
        tipo: 'nome_parecido',
        severidade: 'atencao',
        titulo: 'Fornecedores com nomes parecidos',
        descricao: `"${nomeLimpo}" parece "${parecido.nome}", mas os CNPJs são de grupos diferentes — confira se não é cadastro errado.`,
        chave: `nome_parecido:${cnpjLimpo}:${parecido.cnpj}`,
        payload: {
          fornecedor_existente_id: parecido.id,
          rotulo_a: 'Recém-salvo',
          rotulo_b: 'Já cadastrado',
          comparacao: [
            { campo: 'Nome', a: nomeLimpo, b: parecido.nome },
            { campo: 'CNPJ', a: fmtCnpj(cnpjLimpo), b: fmtCnpj(parecido.cnpj) },
            { campo: 'Raiz do CNPJ', a: cnpjLimpo.slice(0, 8), b: parecido.cnpj_raiz },
          ],
        },
      });
    }
  }

  // Devolve com o score (mesmo cálculo do GET) pra o contrato ficar consistente
  const scores = await scoresPorCnpj(c.env.DB);
  const score = scores.get(cnpjLimpo) ?? null;

  return c.json({ ok: true, fornecedor: { ...salvo, score } });
});

// ---- Fase 1: detalhe, edição com "limpar campo", histórico e merge ----

// Linha completa do fornecedor (com o nome do destinatário), pro detalhe/PUT
async function buscarFornecedorCompleto(db: D1Database, id: string) {
  return db
    .prepare(
      `SELECT f.id, f.cnpj, f.cnpj_raiz, f.nome, f.destinatario_id, g.nome AS destinatario_nome,
              g.tipo AS destinatario_tipo, f.atualizado_em, ${CAMPOS_PAGAMENTO}
       FROM fornecedores f
       LEFT JOIN gestores g ON g.id = f.destinatario_id
       WHERE f.id = ?`
    )
    .bind(id)
    .first<Record<string, unknown> & { id: string; cnpj: string }>();
}

const ESTADOS_FORNECEDOR = ['ativo', 'inativo', 'bloqueado'] as const;
const FORMAS_PAGAMENTO = ['boleto', 'pix', 'transferencia'] as const;

// Colunas de pagamento — editadas em bloco no PUT (validação em lib/pagamento)
const COLUNAS_PAGAMENTO = [
  'pix_tipo',
  'pix_chave',
  'banco_nome',
  'banco_agencia',
  'banco_conta',
  'banco_tipo_conta',
  'banco_favorecido_nome',
  'banco_favorecido_doc',
] as const;

// GET /api/fornecedores/sugestoes-padrao (C2 do plano Mesa) — o sistema APONTA,
// você decide: fornecedores SEM aprovador padrão cujas notas foram TODAS
// roteadas pro mesmo gestor (2+ notas, gestor ativo). Confirmar o padrão em
// massa mata a triagem repetida — 213/247 fornecedores estavam sem padrão e
// cada nota deles exigia decisão humana de roteamento de novo e de novo.
// Registrada ANTES de /:id (rota estática tem prioridade).
/**
 * Pedido do Guilherme (20/07/2026): ao DEFINIR/TROCAR o aprovador padrão do
 * fornecedor, as notas dele que ainda estão 'recebida' (nem enviadas ao
 * aprovador) passam pro novo padrão AUTOMATICAMENTE. Só 'recebida' — nota já
 * enviada/decidida fica como está.
 *
 * Extraído em 27/07/2026 (item 9.2) pra ser o ÚNICO lugar dessa regra: o
 * `PUT /:id` (ficha do fornecedor) e o `POST /padrao-por-cnpj` (2º seletor da
 * tela de notas) chamam este helper — não podem divergir.
 * Devolve quantas notas mudaram de destino.
 */
export async function propagarPadraoParaNotas(
  db: D1Database,
  opts: {
    fornecedorId: string;
    cnpj: string;
    paraEstoque: boolean;
    novoGestor: string | null;
    dispensada: boolean;
    ip: string | null;
    userAgent: string | null;
  }
): Promise<number> {
  const { fornecedorId, cnpj, paraEstoque, novoGestor } = opts;
  const dispensada = opts.dispensada ? 1 : 0;
  const agora = new Date().toISOString();
  let notasAtualizadas = 0;

  if (paraEstoque) {
    const r = await db
      .prepare(
        `UPDATE notas SET rota_estoque = 1, gestor_id = NULL, placa_ausente = 0,
                motivo_roteamento = 'ROTA_ESTOQUE', motivo_roteamento_ref = NULL, atualizada_em = ?
         WHERE emitente_cnpj = ? AND status = 'recebida' AND rota_estoque = 0`
      )
      .bind(agora, cnpj)
      .run();
    notasAtualizadas = r.meta.changes ?? 0;
  } else if (novoGestor) {
    const g = await db
      .prepare('SELECT tipo FROM gestores WHERE id = ?')
      .bind(novoGestor)
      .first<{ tipo: string }>();
    const ehManutencao = g?.tipo === 'manutencao' ? 1 : 0;
    const r = await db
      .prepare(
        `UPDATE notas
           SET gestor_id = ?, rota_estoque = 0,
               placa_ausente = CASE WHEN placa IS NULL AND ? = 1 AND ? = 0 THEN 1 ELSE 0 END,
               motivo_roteamento = 'PADRAO_FORNECEDOR', motivo_roteamento_ref = NULL,
               atualizada_em = ?
         WHERE emitente_cnpj = ? AND status = 'recebida'
           AND (gestor_id IS NOT ? OR rota_estoque = 1)`
      )
      .bind(novoGestor, ehManutencao, dispensada, agora, cnpj, novoGestor)
      .run();
    notasAtualizadas = r.meta.changes ?? 0;
  }

  if (notasAtualizadas > 0) {
    await db
      .prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         VALUES (?, NULL, 'notas_reatribuidas_padrao', ?, ?, ?, ?)`
      )
      .bind(
        crypto.randomUUID(),
        JSON.stringify({
          fornecedor_id: fornecedorId,
          cnpj,
          para: paraEstoque ? 'estoque' : novoGestor,
          quantidade: notasAtualizadas,
        }),
        opts.ip,
        opts.userAgent,
        agora
      )
      .run();
  }
  return notasAtualizadas;
}

/**
 * 9.2 — o 2º seletor da tela de notas ("aprovador PADRÃO"): define o padrão do
 * fornecedor a partir do CNPJ da nota, CRIANDO o cadastro se ele ainda não
 * existir (na tela de notas o admin não deveria precisar saber se o CNPJ já
 * tem ficha). Aceita `destino` = id de gestor ATIVO ou 'estoque'.
 * Propaga pras notas 'recebida' pelo helper acima (a nota da tela, se ainda
 * não foi enviada, muda junto — é o efeito esperado de "vira o padrão").
 */
fornecedoresRouter.post('/padrao-por-cnpj', async (c) => {
  let corpo: { cnpj?: unknown; nome?: unknown; destino?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const cnpj = normalizarCnpj(typeof corpo.cnpj === 'string' ? corpo.cnpj : '');
  if (!cnpj || cnpj.length !== 14) {
    return c.json({ ok: false, erro: 'CNPJ do fornecedor inválido.' }, 400);
  }
  const destino = typeof corpo.destino === 'string' ? corpo.destino.trim() : '';
  if (destino === '') {
    return c.json({ ok: false, erro: 'Informe o aprovador padrão (destino).' }, 400);
  }
  const paraEstoque = destino === 'estoque';
  if (!paraEstoque) {
    const g = await c.env.DB.prepare('SELECT id FROM gestores WHERE id = ? AND ativo = 1')
      .bind(destino)
      .first<{ id: string }>();
    if (!g) return c.json({ ok: false, erro: 'Aprovador não encontrado ou inativo.' }, 400);
  }

  const agora = new Date().toISOString();
  let fornecedor = await c.env.DB.prepare(
    'SELECT id, nome, placa_dispensada FROM fornecedores WHERE cnpj = ?'
  )
    .bind(cnpj)
    .first<{ id: string; nome: string; placa_dispensada: number }>();

  if (!fornecedor) {
    // CNPJ sem ficha: cria agora, com o nome que veio da nota.
    const nome =
      typeof corpo.nome === 'string' && corpo.nome.trim() !== ''
        ? corpo.nome.trim().slice(0, 160)
        : `Fornecedor ${cnpj}`;
    const novoId = crypto.randomUUID();
    await c.env.DB.prepare(
      `INSERT INTO fornecedores (id, cnpj, nome, destinatario_id, rota_estoque, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(cnpj) DO NOTHING`
    )
      .bind(novoId, cnpj, nome, paraEstoque ? null : destino, paraEstoque ? 1 : 0, agora, agora)
      .run();
    fornecedor = await c.env.DB.prepare(
      'SELECT id, nome, placa_dispensada FROM fornecedores WHERE cnpj = ?'
    )
      .bind(cnpj)
      .first<{ id: string; nome: string; placa_dispensada: number }>();
    if (!fornecedor) return c.json({ ok: false, erro: 'Não consegui criar o cadastro do fornecedor.' }, 500);
  } else {
    await c.env.DB.prepare(
      `UPDATE fornecedores SET destinatario_id = ?, rota_estoque = ?, atualizado_em = ? WHERE id = ?`
    )
      .bind(paraEstoque ? null : destino, paraEstoque ? 1 : 0, agora, fornecedor.id)
      .run();
  }

  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, NULL, 'fornecedor_editado', ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      JSON.stringify({
        acao: 'padrao_definido_na_tela_de_notas',
        fornecedor_id: fornecedor.id,
        cnpj,
        para: paraEstoque ? 'estoque' : destino,
      }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    )
    .run();

  const notasAtualizadas = await propagarPadraoParaNotas(c.env.DB, {
    fornecedorId: fornecedor.id,
    cnpj,
    paraEstoque,
    novoGestor: paraEstoque ? null : destino,
    dispensada: fornecedor.placa_dispensada === 1,
    ip: c.req.header('cf-connecting-ip') ?? null,
    userAgent: c.req.header('user-agent') ?? null,
  });

  return c.json({
    ok: true,
    fornecedor_id: fornecedor.id,
    notas_atualizadas: notasAtualizadas,
  });
});

fornecedoresRouter.get('/sugestoes-padrao', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT f.id AS fornecedor_id, f.nome, f.apelido, f.cnpj,
            n.gestor_id, MAX(g.nome) AS gestor_nome, COUNT(*) AS notas
       FROM fornecedores f
       JOIN notas n ON n.emitente_cnpj = f.cnpj AND n.gestor_id IS NOT NULL AND n.descartada = 0
       LEFT JOIN gestores g ON g.id = n.gestor_id
      WHERE f.destinatario_id IS NULL
        AND COALESCE(f.rota_estoque, 0) = 0
        AND COALESCE(f.descartar_importacao, 0) = 0
        AND f.estado != 'bloqueado'
      GROUP BY f.id
     HAVING COUNT(DISTINCT n.gestor_id) = 1 AND COUNT(*) >= 2
        AND MAX(COALESCE(g.ativo, 0)) = 1
      ORDER BY notas DESC`
  ).all<{
    fornecedor_id: string;
    nome: string;
    apelido: string | null;
    cnpj: string;
    gestor_id: string;
    gestor_nome: string | null;
    notas: number;
  }>();
  return c.json({ ok: true, sugestoes: results ?? [] });
});

// POST /api/fornecedores/aplicar-padroes (C2) — confirma em massa as sugestões
// que o admin REVISOU e marcou. Só grava onde o padrão ainda está vazio
// (guarda no WHERE — se alguém definiu nesse meio-tempo, não sobrescreve).
fornecedoresRouter.post('/aplicar-padroes', async (c) => {
  let corpo: { itens?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const itens = Array.isArray(corpo.itens) ? corpo.itens : [];
  if (itens.length === 0 || itens.length > 200) {
    return c.json({ ok: false, erro: 'Envie de 1 a 200 itens.' }, 400);
  }
  const pares: { fornecedor_id: string; gestor_id: string }[] = [];
  for (const it of itens) {
    const o = it as { fornecedor_id?: unknown; gestor_id?: unknown };
    if (typeof o?.fornecedor_id !== 'string' || typeof o?.gestor_id !== 'string') {
      return c.json({ ok: false, erro: 'Cada item precisa de fornecedor_id e gestor_id.' }, 400);
    }
    pares.push({ fornecedor_id: o.fornecedor_id, gestor_id: o.gestor_id });
  }

  // Todos os gestores citados precisam existir e estar ativos.
  const gestorIds = [...new Set(pares.map((p) => p.gestor_id))];
  const { results: ativos } = await c.env.DB.prepare(
    `SELECT id FROM gestores WHERE ativo = 1 AND id IN (${gestorIds.map(() => '?').join(',')})`
  )
    .bind(...gestorIds)
    .all<{ id: string }>();
  const setAtivos = new Set((ativos ?? []).map((g) => g.id));
  if (gestorIds.some((g) => !setAtivos.has(g))) {
    return c.json({ ok: false, erro: 'Algum aprovador da lista não existe ou está inativo.' }, 400);
  }

  const agora = new Date().toISOString();
  let aplicados = 0;
  // Blocos de 50 (limite de parâmetros do D1)
  for (let i = 0; i < pares.length; i += 50) {
    const bloco = pares.slice(i, i + 50);
    const resultados = await c.env.DB.batch(
      bloco.map((p) =>
        c.env.DB.prepare(
          `UPDATE fornecedores SET destinatario_id = ?, atualizado_em = ?
            WHERE id = ? AND destinatario_id IS NULL`
        ).bind(p.gestor_id, agora, p.fornecedor_id)
      )
    );
    for (const r of resultados) aplicados += r.meta.changes;
  }

  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, NULL, 'fornecedor_editado', ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      JSON.stringify({
        acao: 'padroes_confirmados_em_massa',
        origem: 'sugestao_historico',
        solicitados: pares.length,
        aplicados,
      }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    )
    .run();

  return c.json({ ok: true, aplicados });
});

// GET /api/fornecedores/:id — detalhe completo com o score (mesmo cálculo do
// chip da lista, com as penalidades abertas pra aba Desempenho)
fornecedoresRouter.get('/:id', async (c) => {
  const fornecedor = await buscarFornecedorCompleto(c.env.DB, c.req.param('id'));
  if (!fornecedor) return c.json({ ok: false, erro: 'Fornecedor não encontrado.' }, 404);
  const scores = await scoresPorCnpj(c.env.DB);
  const cnpj14 = limparCnpj(fornecedor.cnpj);
  return c.json({
    ok: true,
    fornecedor: { ...fornecedor, score: cnpj14 ? scores.get(cnpj14) ?? null : null },
  });
});

// GET /api/fornecedores/:id/notas — histórico de todas as notas do CNPJ deste
// fornecedor (quem autorizou = o gestor da nota; ressalvas e recusas junto).
// Alimenta as abas Notas e Desempenho e o mini-gráfico de gasto no tempo.
fornecedoresRouter.get('/:id/notas', async (c) => {
  const fornecedor = await c.env.DB.prepare('SELECT cnpj FROM fornecedores WHERE id = ?')
    .bind(c.req.param('id'))
    .first<{ cnpj: string }>();
  if (!fornecedor) return c.json({ ok: false, erro: 'Fornecedor não encontrado.' }, 404);

  const { results } = await c.env.DB.prepare(
    `SELECT n.id, n.tipo, n.numero, n.serie, n.valor, n.status, n.data_emissao,
            n.criada_em, n.respondida_em, n.ressalva, n.motivo_recusa,
            n.boleto_vencimento, n.categoria, n.placa,
            (n.arquivo_r2_key IS NOT NULL) AS tem_arquivo,
            g.nome AS gestor_nome
     FROM notas n
     LEFT JOIN gestores g ON g.id = n.gestor_id
     WHERE n.emitente_cnpj = ?
     ORDER BY COALESCE(n.data_emissao, n.criada_em) DESC, n.criada_em DESC`
  )
    .bind(fornecedor.cnpj)
    .all();

  return c.json({ ok: true, notas: results });
});

// PUT /api/fornecedores/:id — edição PARCIAL com semântica de LIMPAR: campo
// enviado como null zera; campo ausente preserva (corrige a limitação antiga
// de só dar pra sobrescrever dado de pagamento). Audita fornecedor_editado
// com antes/depois só do que mudou.
fornecedoresRouter.put('/:id', async (c) => {
  const id = c.req.param('id');
  let corpo: Record<string, unknown>;
  try {
    const lido = await c.req.json();
    if (!lido || typeof lido !== 'object' || Array.isArray(lido)) throw new Error('não é objeto');
    corpo = lido as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  const atual = await buscarFornecedorCompleto(c.env.DB, id);
  if (!atual) return c.json({ ok: false, erro: 'Fornecedor não encontrado.' }, 404);

  const sets: string[] = [];
  const binds: unknown[] = [];
  const antes: Record<string, unknown> = {};
  const depois: Record<string, unknown> = {};
  // "coluna" vem sempre de literais fixos abaixo, nunca do usuário
  const mudou = (coluna: string, valorNovo: unknown) => {
    if (valorNovo === atual[coluna]) return;
    sets.push(`${coluna} = ?`);
    binds.push(valorNovo);
    antes[coluna] = atual[coluna] ?? null;
    depois[coluna] = valorNovo;
  };
  const textoOuNull = (v: unknown, max: number): string | null =>
    typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : null;

  if ('nome' in corpo) {
    const novo = textoOuNull(corpo.nome, 160);
    if (!novo) return c.json({ ok: false, erro: 'O nome não pode ficar vazio.' }, 400);
    mudou('nome', novo);
  }
  if ('apelido' in corpo) mudou('apelido', textoOuNull(corpo.apelido, 80));
  if ('observacoes' in corpo) mudou('observacoes', textoOuNull(corpo.observacoes, 2000));

  if ('estado' in corpo) {
    const v = corpo.estado;
    if (typeof v !== 'string' || !(ESTADOS_FORNECEDOR as readonly string[]).includes(v)) {
      return c.json({ ok: false, erro: 'Estado inválido — use ativo, inativo ou bloqueado.' }, 400);
    }
    mudou('estado', v);
  }

  if ('categoria_padrao' in corpo) {
    const bruto = textoOuNull(corpo.categoria_padrao, 40);
    let nova: string | null = null;
    if (bruto) {
      // Só categorias cadastradas — e grava o nome canônico da tabela.
      // toLowerCase() no JS (o NOCASE do SQLite não iguala Ç/ç acentuado).
      const cat = await c.env.DB.prepare(
        'SELECT nome FROM categorias WHERE nome = ? COLLATE NOCASE'
      )
        .bind(bruto.toLowerCase())
        .first<{ nome: string }>();
      if (!cat) {
        return c.json(
          { ok: false, erro: `Categoria "${bruto}" não está cadastrada — crie em Configurações.` },
          400
        );
      }
      nova = cat.nome;
    }
    mudou('categoria_padrao', nova);
  }

  // Fase 3 (06/08) — o que este fornecedor emite. Marcar a CPFL como 'fatura'
  // UMA vez faz toda nota dela nascer fatura (conferir e pagar, sem aprovador).
  // null/'nota' = documento normal, fluxo de aprovação de sempre.
  if ('classe_padrao' in corpo) {
    const bruto = textoOuNull(corpo.classe_padrao, 10);
    if (bruto !== null && bruto !== 'fatura' && bruto !== 'guia' && bruto !== 'nota') {
      return c.json({ ok: false, erro: 'classe_padrao deve ser fatura, guia, nota ou vazio.' }, 400);
    }
    mudou('classe_padrao', bruto === 'nota' ? null : bruto);
  }

  if ('prazo_pagamento_dias' in corpo) {
    const v = corpo.prazo_pagamento_dias;
    let novo: number | null = null;
    if (v !== null && v !== undefined && v !== '') {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 365) {
        return c.json(
          { ok: false, erro: 'Prazo de pagamento inválido — informe de 1 a 365 dias.' },
          400
        );
      }
      novo = v;
    }
    mudou('prazo_pagamento_dias', novo);
  }

  if ('forma_pagamento' in corpo) {
    const v = corpo.forma_pagamento;
    let nova: string | null = null;
    if (v !== null && v !== undefined && v !== '') {
      if (typeof v !== 'string' || !(FORMAS_PAGAMENTO as readonly string[]).includes(v)) {
        return c.json(
          { ok: false, erro: 'Forma de pagamento inválida — use boleto, pix ou transferencia.' },
          400
        );
      }
      nova = v;
    }
    mudou('forma_pagamento', nova);
  }

  // Item 3 (migration 0027): placa exigida por padrão; este flag DISPENSA o
  // fornecedor do aviso "falta a placa". (placa_obrigatoria virou legado.)
  if ('placa_dispensada' in corpo) {
    const v = corpo.placa_dispensada;
    if (typeof v !== 'boolean') {
      return c.json({ ok: false, erro: 'placa_dispensada deve ser true ou false.' }, 400);
    }
    mudou('placa_dispensada', v ? 1 : 0);
  }

  // Item 6: resumo padrão que vira o resumo de toda nota nova deste fornecedor
  if ('resumo_padrao' in corpo) mudou('resumo_padrao', textoOuNull(corpo.resumo_padrao, 500));

  if ('estoque' in corpo) {
    const v = corpo.estoque;
    if (typeof v !== 'boolean') {
      return c.json({ ok: false, erro: 'estoque deve ser true ou false.' }, 400);
    }
    mudou('estoque', v ? 1 : 0);
  }

  if ('destinatario_id' in corpo) {
    const v = corpo.destinatario_id;
    let novo: string | null = null;
    if (v !== null && v !== undefined && v !== '') {
      if (typeof v !== 'string') return c.json({ ok: false, erro: 'Destinatário inválido.' }, 400);
      const existe = await c.env.DB.prepare('SELECT id FROM gestores WHERE id = ? AND ativo = 1')
        .bind(v)
        .first();
      if (!existe) return c.json({ ok: false, erro: 'Destinatário não encontrado.' }, 400);
      novo = v;
    }
    mudou('destinatario_id', novo);
  }

  // Rota de estoque (0036): "aprovador padrão = Estoque". Exclusiva com gestor —
  // ligar a rota zera o destinatário de gestor (a nota vai pra fila do estoque).
  if ('rota_estoque' in corpo) {
    const v = corpo.rota_estoque;
    if (typeof v !== 'boolean') {
      return c.json({ ok: false, erro: 'rota_estoque deve ser true ou false.' }, 400);
    }
    mudou('rota_estoque', v ? 1 : 0);
    if (v) mudou('destinatario_id', null);
  }

  // Descarte na importacao (0037): quando ligado, as NFS-e novas deste
  // fornecedor entram JA ARQUIVADAS (fora da fila principal, recuperaveis).
  if ('descartar_importacao' in corpo) {
    const v = corpo.descartar_importacao;
    if (typeof v !== 'boolean') {
      return c.json({ ok: false, erro: 'descartar_importacao deve ser true ou false.' }, 400);
    }
    mudou('descartar_importacao', v ? 1 : 0);
  }

  // Dados de pagamento: se QUALQUER campo do bloco veio no pedido, mescla o
  // que veio com o que está salvo e valida o CONJUNTO (Pix exige tipo+chave
  // compatíveis; banco exige o mínimo). Campo enviado como null LIMPA.
  if (COLUNAS_PAGAMENTO.some((col) => col in corpo)) {
    const mesclado: Record<string, unknown> = {};
    for (const col of COLUNAS_PAGAMENTO) {
      mesclado[col] = col in corpo ? corpo[col] : atual[col];
    }
    const validado = validarPagamento(mesclado);
    if (!validado.ok) return c.json({ ok: false, erro: validado.erro }, 400);
    for (const col of COLUNAS_PAGAMENTO) {
      mudou(col, validado.dados[col]);
    }
  }

  if (sets.length === 0) {
    const scores = await scoresPorCnpj(c.env.DB);
    const cnpj14 = limparCnpj(atual.cnpj);
    return c.json({
      ok: true,
      fornecedor: { ...atual, score: cnpj14 ? scores.get(cnpj14) ?? null : null },
    });
  }

  const agora = new Date().toISOString();
  sets.push('atualizado_em = ?');
  binds.push(agora, id);

  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE fornecedores SET ${sets.join(', ')} WHERE id = ?`).bind(...binds),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, NULL, 'fornecedor_editado', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      JSON.stringify({ fornecedor_id: id, cnpj: atual.cnpj, antes, depois }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);

  // Pedido do Guilherme (20/07/2026): ao DEFINIR/TROCAR o aprovador padrão do
  // fornecedor, as notas dele que ainda estão 'recebida' (nem enviadas ao
  // aprovador) passam pro novo padrão AUTOMATICAMENTE. Só 'recebida' — nota já
  // enviada/decidida fica como está. Roda depois do UPDATE do fornecedor.
  let notasAtualizadas = 0;
  const mudouDestino = 'destinatario_id' in depois || 'rota_estoque' in depois;
  if (mudouDestino) {
    notasAtualizadas = await propagarPadraoParaNotas(c.env.DB, {
      fornecedorId: id,
      cnpj: atual.cnpj,
      paraEstoque: depois.rota_estoque === 1,
      novoGestor: depois.rota_estoque === 1 ? null : ((depois.destinatario_id as string | null) ?? null),
      dispensada:
        ('placa_dispensada' in depois ? depois.placa_dispensada : atual.placa_dispensada) === 1,
      ip: c.req.header('cf-connecting-ip') ?? null,
      userAgent: c.req.header('user-agent') ?? null,
    });
  }

  const salvo = await buscarFornecedorCompleto(c.env.DB, id);
  const scores = await scoresPorCnpj(c.env.DB);
  const cnpj14 = limparCnpj(atual.cnpj);
  return c.json({
    ok: true,
    notas_atualizadas: notasAtualizadas,
    fornecedor: { ...salvo, score: cnpj14 ? scores.get(cnpj14) ?? null : null },
  });
});

// POST /api/fornecedores/:id/aplicar-categoria — retroage a categoria PADRÃO
// do fornecedor às notas dele que estão SEM categoria (Trilha A do plano Mesa,
// achado B7: 500/502 notas NULL porque a importação só preenche quando o
// padrão já existia no dia). Só toca categoria NULL — nunca sobrescreve
// escolha já feita. Auditado no fornecedor com a contagem.
fornecedoresRouter.post('/:id/aplicar-categoria', async (c) => {
  const id = c.req.param('id');
  const fornecedor = await c.env.DB.prepare(
    'SELECT id, cnpj, nome, categoria_padrao FROM fornecedores WHERE id = ?'
  )
    .bind(id)
    .first<{ id: string; cnpj: string; nome: string; categoria_padrao: string | null }>();
  if (!fornecedor) return c.json({ ok: false, erro: 'Fornecedor não encontrado.' }, 404);
  if (!fornecedor.categoria_padrao) {
    return c.json({ ok: false, erro: 'Este fornecedor não tem categoria padrão definida.' }, 400);
  }

  const cnpj14 = limparCnpj(fornecedor.cnpj);
  const agora = new Date().toISOString();
  const r = await c.env.DB.prepare(
    `UPDATE notas SET categoria = ?, atualizada_em = ?
      WHERE emitente_cnpj = ? AND categoria IS NULL`
  )
    .bind(fornecedor.categoria_padrao, agora, cnpj14)
    .run();

  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, NULL, 'fornecedor_editado', ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      JSON.stringify({
        fornecedor_id: fornecedor.id,
        fornecedor_nome: fornecedor.nome,
        acao: 'categoria_retroativa',
        categoria: fornecedor.categoria_padrao,
        notas_atualizadas: r.meta.changes,
      }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    )
    .run();

  return c.json({ ok: true, notas_atualizadas: r.meta.changes });
});

// POST /api/fornecedores/merge — funde dois cadastros duplicados (Opção A,
// combinada com o usuário em 09/07/2026): o VENCEDOR herda os campos que não
// tem; o PERDEDOR é apagado. Só entre o MESMO CNPJ (variação de formatação) ou
// o MESMO GRUPO (mesma raiz — matriz/filial mal agrupada). O CNPJ das notas SÓ
// é reescrito quando os dois cadastros são o MESMO CNPJ — entre matriz e
// filial as notas mantêm o CNPJ original do documento (dado fiscal).
fornecedoresRouter.post('/merge', async (c) => {
  let corpo: { vencedor_id?: unknown; perdedor_id?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const vencedorId = typeof corpo.vencedor_id === 'string' ? corpo.vencedor_id : null;
  const perdedorId = typeof corpo.perdedor_id === 'string' ? corpo.perdedor_id : null;
  if (!vencedorId || !perdedorId || vencedorId === perdedorId) {
    return c.json({ ok: false, erro: 'Informe dois fornecedores diferentes pra fundir.' }, 400);
  }

  const vencedor = await buscarFornecedorCompleto(c.env.DB, vencedorId);
  const perdedor = await buscarFornecedorCompleto(c.env.DB, perdedorId);
  if (!vencedor || !perdedor) {
    return c.json({ ok: false, erro: 'Fornecedor não encontrado.' }, 404);
  }

  const cnpjVencedor = limparCnpj(vencedor.cnpj);
  const cnpjPerdedor = limparCnpj(perdedor.cnpj);
  const mesmoCnpj = cnpjVencedor !== null && cnpjVencedor === cnpjPerdedor;
  const mesmaRaiz =
    typeof vencedor.cnpj_raiz === 'string' &&
    typeof perdedor.cnpj_raiz === 'string' &&
    vencedor.cnpj_raiz === perdedor.cnpj_raiz;
  if (!mesmoCnpj && !mesmaRaiz) {
    return c.json(
      {
        ok: false,
        erro: 'Só dá pra fundir cadastros do mesmo CNPJ ou do mesmo grupo (mesma raiz de CNPJ).',
      },
      400
    );
  }

  // O vencedor herda o que não tem (campo a campo); flags 0/1 viram OU lógico
  const HERDAVEIS = [
    'nome',
    'apelido',
    'observacoes',
    'destinatario_id',
    'categoria_padrao',
    'prazo_pagamento_dias',
    'forma_pagamento',
    'resumo_padrao',
    ...COLUNAS_PAGAMENTO,
  ] as const;
  const sets: string[] = [];
  const binds: unknown[] = [];
  for (const col of HERDAVEIS) {
    if ((vencedor[col] === null || vencedor[col] === undefined) && perdedor[col] != null) {
      sets.push(`${col} = ?`);
      binds.push(perdedor[col]);
    }
  }
  for (const flag of ['estoque', 'placa_dispensada', 'rota_estoque'] as const) {
    if (vencedor[flag] !== 1 && perdedor[flag] === 1) {
      sets.push(`${flag} = 1`);
    }
  }

  const agora = new Date().toISOString();
  sets.push('atualizado_em = ?');
  binds.push(agora, vencedorId);

  const comandos: D1PreparedStatement[] = [
    c.env.DB.prepare(`UPDATE fornecedores SET ${sets.join(', ')} WHERE id = ?`).bind(...binds),
  ];
  // Mesmo CNPJ com grafia diferente: as notas do lado perdedor passam pra
  // grafia canônica do vencedor (é o MESMO CNPJ — nada de fiscal muda).
  if (mesmoCnpj && vencedor.cnpj !== perdedor.cnpj) {
    comandos.push(
      c.env.DB.prepare('UPDATE notas SET emitente_cnpj = ? WHERE emitente_cnpj = ?').bind(
        vencedor.cnpj,
        perdedor.cnpj
      )
    );
  }
  comandos.push(
    c.env.DB.prepare('DELETE FROM fornecedores WHERE id = ?').bind(perdedorId),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, NULL, 'fornecedores_fundidos', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      JSON.stringify({
        vencedor_id: vencedorId,
        perdedor_id: perdedorId,
        mesmo_cnpj: mesmoCnpj,
        vencedor_antes: vencedor,
        perdedor: perdedor,
        campos_herdados: sets.filter((s) => !s.startsWith('atualizado_em')),
      }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    )
  );
  await c.env.DB.batch(comandos);

  const salvo = await buscarFornecedorCompleto(c.env.DB, vencedorId);
  const scores = await scoresPorCnpj(c.env.DB);
  return c.json({
    ok: true,
    fornecedor: {
      ...salvo,
      score: cnpjVencedor ? scores.get(cnpjVencedor) ?? null : null,
    },
  });
});

// DELETE /api/fornecedores/:id — remove um fornecedor do histórico
fornecedoresRouter.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const alvo = await c.env.DB.prepare('SELECT id FROM fornecedores WHERE id = ?').bind(id).first();
  if (!alvo) return c.json({ ok: false, erro: 'Fornecedor não encontrado.' }, 404);
  await c.env.DB.prepare('DELETE FROM fornecedores WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

// POST /api/fornecedores/aprender — roda o APRENDIZ na hora (ele também roda
// sozinho no cron das 03:00). Devolve o que aprendeu, com o motivo de cada
// coisa — nada acontece em silêncio.
fornecedoresRouter.post('/aprender', async (c) => {
  const r = await aprenderPadroesDeFornecedor(c.env);
  return c.json({ ok: true, ...r });
});

// POST /api/fornecedores/classificar-categoria?teto=15 — a IA diz a categoria
// de despesa dos fornecedores que estão sem, e aplica (no cadastro e
// retroativamente nas notas SEM categoria). Também roda no cron das 03:00.
// Devolve TODAS as sugestões, inclusive as que não foram aplicadas por
// confiança baixa — dá pra ver o que a IA pensou sem ela ter mexido em nada.
fornecedoresRouter.post('/classificar-categoria', async (c) => {
  const teto = Math.max(1, Math.min(60, parseInt(c.req.query('teto') ?? '15', 10) || 15));
  const r = await classificarFornecedoresSemCategoria(c.env, teto);
  return c.json({ ok: true, ...r });
});

export default fornecedoresRouter;
