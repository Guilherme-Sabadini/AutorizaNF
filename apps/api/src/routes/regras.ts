// Rotas do motor de regras (Fase 4) — CRUD da tabela `regras` + relatório das
// notas auto-aprovadas (freio 5). Protegidas por sessão admin (index.ts).
// A APLICAÇÃO das regras acontece em routes/notas.ts (análise/cadastro); a
// decisão pura (qual regra casa) vive em lib/regras.ts, testada à parte.
import { Hono } from 'hono';
import { normalizarCnpj } from '../lib/cnpj';
import { regraCasa, podeAutoAprovar, type Regra } from '../lib/regras';

type Bindings = { DB: D1Database };

const regrasRouter = new Hono<{ Bindings: Bindings }>();

const COLUNAS =
  `id, nome, ativa, prioridade,
   quando_cnpj, quando_descricao, quando_categoria, quando_valor_min, quando_valor_max, quando_valor_exato,
   entao_gestor_id, entao_categoria, entao_vencimento_dias, entao_estoque,
   entao_auto_aprovar, entao_auto_teto, criado_em, atualizado_em`;

type Validada = Omit<Regra, 'id'>;

/** Centavos: inteiro ≥ 0 ou null. undefined/null/'' viram null. */
function centavosOuNull(v: unknown, rotulo: string): { ok: true; valor: number | null } | { ok: false; erro: string } {
  if (v === undefined || v === null || v === '') return { ok: true, valor: null };
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
    return { ok: false, erro: `${rotulo} inválido — use centavos (número inteiro ≥ 0).` };
  }
  return { ok: true, valor: v };
}

/** Valida o corpo inteiro de criação/edição de regra. */
async function validarRegra(
  db: D1Database,
  corpo: Record<string, unknown>
): Promise<{ ok: true; regra: Validada } | { ok: false; erro: string }> {
  const nome = typeof corpo.nome === 'string' ? corpo.nome.trim().replace(/\s+/g, ' ') : '';
  if (nome.length < 2 || nome.length > 80) {
    return { ok: false, erro: 'Dê um nome pra regra (2 a 80 caracteres).' };
  }
  const prioridade =
    corpo.prioridade === undefined || corpo.prioridade === null
      ? 100
      : typeof corpo.prioridade === 'number' && Number.isInteger(corpo.prioridade) &&
          corpo.prioridade >= 1 && corpo.prioridade <= 999
        ? corpo.prioridade
        : null;
  if (prioridade === null) {
    return { ok: false, erro: 'Prioridade inválida — use um número de 1 a 999 (menor roda primeiro).' };
  }

  // ---- QUANDO ----
  let quandoCnpj: string | null = null;
  if (corpo.quando_cnpj !== undefined && corpo.quando_cnpj !== null && corpo.quando_cnpj !== '') {
    quandoCnpj = normalizarCnpj(corpo.quando_cnpj as string);
    if (!quandoCnpj) return { ok: false, erro: 'CNPJ do fornecedor inválido na condição.' };
  }
  // Etapa 6 (0045): palavra-chave na descrição da nota. Guarda como digitado;
  // a comparação sem acento/caixa é do motor (normalizarTextoBusca).
  let quandoDescricao: string | null = null;
  if (corpo.quando_descricao !== undefined && corpo.quando_descricao !== null && corpo.quando_descricao !== '') {
    if (typeof corpo.quando_descricao !== 'string') {
      return { ok: false, erro: 'Palavra-chave da descrição inválida.' };
    }
    const kw = corpo.quando_descricao.trim().replace(/\s+/g, ' ');
    if (kw.length < 3 || kw.length > 60) {
      return { ok: false, erro: 'Palavra-chave da descrição: use de 3 a 60 caracteres.' };
    }
    quandoDescricao = kw;
  }
  let quandoCategoria: string | null = null;
  if (corpo.quando_categoria !== undefined && corpo.quando_categoria !== null && corpo.quando_categoria !== '') {
    if (typeof corpo.quando_categoria !== 'string') {
      return { ok: false, erro: 'Categoria da condição inválida.' };
    }
    quandoCategoria = corpo.quando_categoria.trim().toLowerCase();
  }
  const vMin = centavosOuNull(corpo.quando_valor_min, 'Valor mínimo');
  if (!vMin.ok) return vMin;
  const vMax = centavosOuNull(corpo.quando_valor_max, 'Valor máximo');
  if (!vMax.ok) return vMax;
  const vExato = centavosOuNull(corpo.quando_valor_exato, 'Valor exato');
  if (!vExato.ok) return vExato;
  if (vExato.valor !== null && (vMin.valor !== null || vMax.valor !== null)) {
    return { ok: false, erro: 'Use OU o valor exato OU a faixa (mínimo/máximo) — não os dois.' };
  }
  if (vMin.valor !== null && vMax.valor !== null && vMin.valor > vMax.valor) {
    return { ok: false, erro: 'O valor mínimo não pode ser maior que o máximo.' };
  }
  const temCondicao =
    quandoCnpj !== null || quandoDescricao !== null || quandoCategoria !== null ||
    vMin.valor !== null || vMax.valor !== null || vExato.valor !== null;
  if (!temCondicao) {
    return { ok: false, erro: 'A regra precisa de ao menos UMA condição (fornecedor, descrição, categoria ou valor).' };
  }

  // ---- ENTÃO ----
  let entaoGestorId: string | null = null;
  if (corpo.entao_gestor_id !== undefined && corpo.entao_gestor_id !== null && corpo.entao_gestor_id !== '') {
    if (typeof corpo.entao_gestor_id !== 'string') {
      return { ok: false, erro: 'Aprovador da ação inválido.' };
    }
    const g = await db
      .prepare('SELECT id FROM gestores WHERE id = ? AND ativo = 1')
      .bind(corpo.entao_gestor_id)
      .first();
    if (!g) return { ok: false, erro: 'Aprovador da ação não encontrado ou inativo.' };
    entaoGestorId = corpo.entao_gestor_id;
  }
  let entaoCategoria: string | null = null;
  if (corpo.entao_categoria !== undefined && corpo.entao_categoria !== null && corpo.entao_categoria !== '') {
    if (typeof corpo.entao_categoria !== 'string') {
      return { ok: false, erro: 'Categoria da ação inválida.' };
    }
    entaoCategoria = corpo.entao_categoria.trim().toLowerCase();
  }
  // Categorias (QUANDO e ENTÃO) precisam existir na lista editável — compara
  // em JS minúsculo (o NOCASE do SQLite não iguala Ç/ç acentuado)
  for (const [rotulo, cat] of [['condição', quandoCategoria], ['ação', entaoCategoria]] as const) {
    if (cat !== null) {
      const { results } = await db.prepare('SELECT nome FROM categorias').all<{ nome: string }>();
      const achou = results.find((r) => r.nome.trim().toLowerCase() === cat);
      if (!achou) return { ok: false, erro: `Categoria da ${rotulo} não existe — cadastre em Configurações.` };
    }
  }
  let entaoVencimentoDias: number | null = null;
  if (corpo.entao_vencimento_dias !== undefined && corpo.entao_vencimento_dias !== null && corpo.entao_vencimento_dias !== '') {
    const v = corpo.entao_vencimento_dias;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 365) {
      return { ok: false, erro: 'Vencimento da ação inválido — informe de 0 a 365 dias.' };
    }
    entaoVencimentoDias = v;
  }
  const entaoEstoque = corpo.entao_estoque === true || corpo.entao_estoque === 1 ? 1 : 0;
  const entaoAutoAprovar = corpo.entao_auto_aprovar === true || corpo.entao_auto_aprovar === 1 ? 1 : 0;
  let entaoAutoTeto: number | null = null;
  if (entaoAutoAprovar === 1) {
    // Freio 1: teto duro obrigatório na auto-aprovação
    const teto = centavosOuNull(corpo.entao_auto_teto, 'Teto da auto-aprovação');
    if (!teto.ok) return teto;
    if (teto.valor === null || teto.valor <= 0) {
      return { ok: false, erro: 'A auto-aprovação exige um TETO em R$ maior que zero (freio de segurança).' };
    }
    entaoAutoTeto = teto.valor;
  }
  const temAcao =
    entaoGestorId !== null || entaoCategoria !== null || entaoVencimentoDias !== null ||
    entaoEstoque === 1 || entaoAutoAprovar === 1;
  if (!temAcao) {
    return { ok: false, erro: 'A regra precisa de ao menos UMA ação (aprovador, categoria, vencimento, estoque ou auto-aprovação).' };
  }

  return {
    ok: true,
    regra: {
      nome,
      ativa: corpo.ativa === false || corpo.ativa === 0 ? 0 : 1,
      prioridade,
      quando_cnpj: quandoCnpj,
      quando_descricao: quandoDescricao,
      quando_categoria: quandoCategoria,
      quando_valor_min: vMin.valor,
      quando_valor_max: vMax.valor,
      quando_valor_exato: vExato.valor,
      entao_gestor_id: entaoGestorId,
      entao_categoria: entaoCategoria,
      entao_vencimento_dias: entaoVencimentoDias,
      entao_estoque: entaoEstoque,
      entao_auto_aprovar: entaoAutoAprovar,
      entao_auto_teto: entaoAutoTeto,
    },
  };
}

function eventoAuditoria(
  c: { env: Bindings; req: { header(nome: string): string | undefined } },
  tipo: string,
  detalhes: Record<string, unknown>,
  agora: string
) {
  return c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, NULL, ?, ?, ?, ?, ?)`
  ).bind(
    crypto.randomUUID(),
    tipo,
    JSON.stringify(detalhes),
    c.req.header('cf-connecting-ip') ?? null,
    c.req.header('user-agent') ?? null,
    agora
  );
}

// GET /api/regras — todas, na ordem de avaliação (prioridade, nome)
regrasRouter.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT ${COLUNAS} FROM regras ORDER BY prioridade, nome`
  ).all<Regra & { criado_em: string; atualizado_em: string }>();
  return c.json({ ok: true, regras: results });
});

// POST /api/regras — cria
regrasRouter.post('/', async (c) => {
  let corpo: Record<string, unknown>;
  try {
    corpo = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const v = await validarRegra(c.env.DB, corpo);
  if (!v.ok) return c.json({ ok: false, erro: v.erro }, 400);

  const id = crypto.randomUUID();
  const agora = new Date().toISOString();
  const r = v.regra;
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO regras (id, nome, ativa, prioridade,
         quando_cnpj, quando_descricao, quando_categoria, quando_valor_min, quando_valor_max, quando_valor_exato,
         entao_gestor_id, entao_categoria, entao_vencimento_dias, entao_estoque,
         entao_auto_aprovar, entao_auto_teto, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      id, r.nome, r.ativa, r.prioridade,
      r.quando_cnpj, r.quando_descricao, r.quando_categoria, r.quando_valor_min, r.quando_valor_max, r.quando_valor_exato,
      r.entao_gestor_id, r.entao_categoria, r.entao_vencimento_dias, r.entao_estoque,
      r.entao_auto_aprovar, r.entao_auto_teto, agora, agora
    ),
    eventoAuditoria(c, 'regra_criada', { regra_id: id, ...r }, agora),
  ]);
  return c.json({ ok: true, id }, 201);
});

// PUT /api/regras/:id — edição COMPLETA (o form manda a regra inteira)
regrasRouter.put('/:id', async (c) => {
  const id = c.req.param('id');
  const atual = await c.env.DB.prepare(`SELECT ${COLUNAS} FROM regras WHERE id = ?`)
    .bind(id)
    .first<Regra>();
  if (!atual) return c.json({ ok: false, erro: 'Regra não encontrada.' }, 404);

  let corpo: Record<string, unknown>;
  try {
    corpo = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const v = await validarRegra(c.env.DB, corpo);
  if (!v.ok) return c.json({ ok: false, erro: v.erro }, 400);

  const agora = new Date().toISOString();
  const r = v.regra;
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE regras SET nome = ?, ativa = ?, prioridade = ?,
         quando_cnpj = ?, quando_descricao = ?, quando_categoria = ?, quando_valor_min = ?, quando_valor_max = ?, quando_valor_exato = ?,
         entao_gestor_id = ?, entao_categoria = ?, entao_vencimento_dias = ?, entao_estoque = ?,
         entao_auto_aprovar = ?, entao_auto_teto = ?, atualizado_em = ?
       WHERE id = ?`
    ).bind(
      r.nome, r.ativa, r.prioridade,
      r.quando_cnpj, r.quando_descricao, r.quando_categoria, r.quando_valor_min, r.quando_valor_max, r.quando_valor_exato,
      r.entao_gestor_id, r.entao_categoria, r.entao_vencimento_dias, r.entao_estoque,
      r.entao_auto_aprovar, r.entao_auto_teto, agora, id
    ),
    eventoAuditoria(c, 'regra_editada', { regra_id: id, antes: atual, depois: r }, agora),
  ]);
  return c.json({ ok: true });
});

// POST /api/regras/:id/ativa — { ativa: bool } — liga/desliga sem editar o resto
regrasRouter.post('/:id/ativa', async (c) => {
  const id = c.req.param('id');
  let corpo: { ativa?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  if (typeof corpo.ativa !== 'boolean') {
    return c.json({ ok: false, erro: 'Informe ativa: true ou false.' }, 400);
  }
  const agora = new Date().toISOString();
  const resultado = await c.env.DB.prepare(
    'UPDATE regras SET ativa = ?, atualizado_em = ? WHERE id = ?'
  )
    .bind(corpo.ativa ? 1 : 0, agora, id)
    .run();
  if (resultado.meta.changes !== 1) return c.json({ ok: false, erro: 'Regra não encontrada.' }, 404);
  await eventoAuditoria(c, 'regra_ativada', { regra_id: id, ativa: corpo.ativa }, agora).run();
  return c.json({ ok: true });
});

// DELETE /api/regras/:id
regrasRouter.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const atual = await c.env.DB.prepare(`SELECT ${COLUNAS} FROM regras WHERE id = ?`)
    .bind(id)
    .first<Regra>();
  if (!atual) return c.json({ ok: false, erro: 'Regra não encontrada.' }, 404);
  const agora = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM regras WHERE id = ?').bind(id),
    eventoAuditoria(c, 'regra_excluida', { regra_id: id, regra: atual }, agora),
  ]);
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// BACKTEST DA REGRA (item 4 do plano de automação) — inspiração: Stripe Radar,
// que roda a regra contra meses de cobranças REAIS antes de você ativar.
//
// Hoje a regra nasce CEGA: você escreve, salva e descobre o efeito na próxima
// nota — e se ela auto-aprova, descobre no dinheiro. Aqui o rascunho roda
// contra o histórico JÁ DECIDIDO e responde antes: com quantas teria casado,
// quanto em R$, quantas teria auto-aprovado — e, o freio que faltava ao lado
// do kill switch: **quantas dessas você RECUSOU na época**.
//
// É simulação pura: não grava nada, não muda nota nenhuma.
// ---------------------------------------------------------------------------

// POST /api/regras/backtest — mesmo corpo do POST /regras (rascunho, sem id).
regrasRouter.post('/backtest', async (c) => {
  let corpo: Record<string, unknown>;
  try {
    corpo = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const v = await validarRegra(c.env.DB, corpo);
  if (!v.ok) return c.json({ ok: false, erro: v.erro }, 400);

  // Janela: 180 dias por padrão (o Radar usa 6 meses), teto de 2000 notas.
  const diasBruto = Number(c.req.query('dias') ?? '180');
  const dias = Number.isInteger(diasBruto) && diasBruto >= 7 && diasBruto <= 730 ? diasBruto : 180;
  const corte = new Date(Date.now() - dias * 24 * 60 * 60 * 1000).toISOString();

  const { results } = await c.env.DB.prepare(
    `SELECT n.id, n.numero, n.emitente_nome, n.emitente_cnpj, n.categoria, n.valor,
            n.boleto_valor, n.natureza_operacao, n.itens_json, n.status, n.motivo_recusa,
            n.criada_em, f.estado AS fornecedor_estado
       FROM notas n LEFT JOIN fornecedores f ON f.cnpj = n.emitente_cnpj
      WHERE n.descartada = 0 AND n.criada_em >= ?
        AND n.status IN ('autorizada', 'recusada', 'enviada_financeiro')
      ORDER BY n.criada_em DESC LIMIT 2000`
  )
    .bind(corte)
    .all<{
      id: string;
      numero: string | null;
      emitente_nome: string | null;
      emitente_cnpj: string | null;
      categoria: string | null;
      valor: number | null;
      boleto_valor: number | null;
      natureza_operacao: string | null;
      itens_json: string | null;
      status: string;
      motivo_recusa: string | null;
      criada_em: string;
      fornecedor_estado: string | null;
    }>();

  // A regra do backtest é um rascunho: id/ativa fictícios só pra rodar o motor
  // PURO (o mesmo `regraCasa` da produção — sem reimplementar a regra aqui).
  const rascunho: Regra = { ...v.regra, id: 'rascunho', ativa: 1 };

  const casadas: {
    id: string;
    numero: string | null;
    emitente_nome: string | null;
    valor: number | null;
    status: string;
    motivo_recusa: string | null;
    auto: boolean;
    /** por que a auto-aprovação NÃO teria acontecido nesta nota */
    auto_barrada: string | null;
  }[] = [];

  for (const n of results ?? []) {
    const descricao = [
      n.natureza_operacao ?? '',
      ...(() => {
        try {
          const itens = JSON.parse(n.itens_json ?? '[]');
          return Array.isArray(itens)
            ? itens.map((i: { descricao?: unknown }) => String(i?.descricao ?? ''))
            : [];
        } catch {
          return [];
        }
      })(),
    ].join(' ');

    if (
      !regraCasa(rascunho, {
        cnpj14: normalizarCnpj(n.emitente_cnpj),
        categoria: n.categoria,
        valor: n.valor,
        descricao,
      })
    ) {
      continue;
    }

    // Teria auto-aprovado? Aplica os MESMOS freios da produção que dá pra
    // simular sem estado (teto sobre valor E boleto; fornecedor bloqueado/
    // inativo). O kill switch global e a recusa parecida ficam de fora e são
    // declarados na resposta — o número aqui é o TETO do que aconteceria.
    let autoBarrada: string | null = null;
    if (v.regra.entao_auto_aprovar !== 1) {
      autoBarrada = 'a regra não liga a auto-aprovação';
    } else if (!podeAutoAprovar(rascunho, n.valor)) {
      autoBarrada = 'valor acima do teto (ou nota sem valor)';
    } else if (
      n.boleto_valor !== null &&
      v.regra.entao_auto_teto !== null &&
      n.boleto_valor > v.regra.entao_auto_teto
    ) {
      autoBarrada = 'boleto acima do teto';
    } else if (n.fornecedor_estado === 'bloqueado' || n.fornecedor_estado === 'inativo') {
      autoBarrada = `fornecedor ${n.fornecedor_estado}`;
    }

    casadas.push({
      id: n.id,
      numero: n.numero,
      emitente_nome: n.emitente_nome,
      valor: n.valor,
      status: n.status,
      motivo_recusa: n.motivo_recusa,
      auto: autoBarrada === null,
      auto_barrada: autoBarrada,
    });
  }

  const recusadas = casadas.filter((x) => x.status === 'recusada');
  const autoRecusadas = recusadas.filter((x) => x.auto);

  return c.json({
    ok: true,
    dias,
    analisadas: (results ?? []).length,
    casadas: casadas.length,
    soma: casadas.reduce((s, x) => s + (x.valor ?? 0), 0),
    auto_aprovaria: casadas.filter((x) => x.auto).length,
    soma_auto: casadas.filter((x) => x.auto).reduce((s, x) => s + (x.valor ?? 0), 0),
    // O FREIO: dessas, quantas você recusou na época (e quantas a regra teria
    // auto-aprovado apesar da sua recusa — o caso que mais dói).
    recusadas_na_epoca: recusadas.length,
    auto_apesar_de_recusada: autoRecusadas.length,
    exemplos_recusadas: recusadas.slice(0, 5),
    exemplos: casadas.slice(0, 8),
  });
});

// GET /api/regras/sugestoes — Faixa 3 do diagnóstico 28/07 (item 14): o motor
// de regras estava parado (1 regra, 0 auto) porque escrever regra do zero é
// trabalho. Aqui o HISTÓRICO propõe: fornecedor com 5+ notas decididas, ZERO
// recusas e ZERO ressalvas vira uma sugestão pronta ("você aprovou 100% das N
// notas dele — regra com teto de R$ X?"). SÓ SUGESTÃO: o botão pré-preenche o
// formulário; revisar, rodar o backtest e salvar continua manual, e a
// auto-aprovação continua atrás do kill switch global.
// Salvaguardas: fornecedor bloqueado/inativo fora; rota de estoque fora (a
// fila do estoque é o aprovador — regra não deve atropelar); CNPJ que já tem
// regra ativa fora; teto sugerido = MAIOR valor histórico (boleto incluso —
// mesma régua do freio (a) da auto-aprovação).
regrasRouter.get('/sugestoes', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT n.emitente_cnpj AS cnpj,
            COALESCE(f.apelido, f.nome, MAX(n.emitente_nome)) AS nome,
            COUNT(*) AS decididas,
            MAX(COALESCE(n.boleto_valor, n.valor)) AS valor_max,
            SUM(COALESCE(n.boleto_valor, n.valor)) AS soma,
            MAX(COALESCE(n.respondida_em, n.atualizada_em)) AS ultima_em
       FROM notas n
       LEFT JOIN fornecedores f ON f.cnpj = n.emitente_cnpj
      WHERE n.descartada = 0
        AND n.emitente_cnpj IS NOT NULL
        AND n.status IN ('autorizada', 'enviada_financeiro', 'recusada')
        AND COALESCE(f.estado, 'ativo') = 'ativo'
        AND COALESCE(f.rota_estoque, 0) = 0
        AND NOT EXISTS (SELECT 1 FROM regras r WHERE r.ativa = 1 AND r.quando_cnpj = n.emitente_cnpj)
      GROUP BY n.emitente_cnpj
     HAVING COUNT(*) >= 5
        AND SUM(CASE WHEN n.status = 'recusada' THEN 1 ELSE 0 END) = 0
        AND SUM(CASE WHEN n.ressalva IS NOT NULL THEN 1 ELSE 0 END) = 0
        AND MAX(COALESCE(n.boleto_valor, n.valor)) IS NOT NULL
      ORDER BY COUNT(*) DESC
      LIMIT 10`
  ).all<{
    cnpj: string;
    nome: string | null;
    decididas: number;
    valor_max: number;
    soma: number;
    ultima_em: string | null;
  }>();

  return c.json({
    ok: true,
    sugestoes: (results ?? []).map((s) => ({
      ...s,
      // Teto = teto histórico: nota acima do que ele SEMPRE cobrou não passa
      // sem olho humano. Quem quiser folga ajusta no formulário.
      teto_sugerido: s.valor_max,
    })),
  });
});

// GET /api/regras/relatorio?dias=30 — o que foi AUTO-aprovado no período
// (freio 5). Sai do evento de auditoria 'autorizada' com origem 'auto'.
regrasRouter.get('/relatorio', async (c) => {
  const diasBruto = Number(c.req.query('dias') ?? '30');
  const dias = Number.isInteger(diasBruto) && diasBruto >= 1 && diasBruto <= 365 ? diasBruto : 30;
  const corte = new Date(Date.now() - dias * 24 * 60 * 60 * 1000).toISOString();
  const { results } = await c.env.DB.prepare(
    `SELECT e.criado_em, e.detalhes, n.id AS nota_id, n.emitente_nome, n.valor, n.status
     FROM eventos_auditoria e
     JOIN notas n ON n.id = e.nota_id
     WHERE e.tipo_evento = 'autorizada'
       AND e.criado_em >= ?
       AND json_extract(e.detalhes, '$.origem') = 'auto'
     ORDER BY e.criado_em DESC
     LIMIT 200`
  )
    .bind(corte)
    .all<{
      criado_em: string;
      detalhes: string | null;
      nota_id: string;
      emitente_nome: string | null;
      valor: number | null;
      status: string;
    }>();

  const itens = results.map((r) => {
    let regraNome: string | null = null;
    try {
      const d = r.detalhes ? (JSON.parse(r.detalhes) as { regra_nome?: unknown }) : null;
      if (d && typeof d.regra_nome === 'string') regraNome = d.regra_nome;
    } catch {
      // detalhes ilegível: segue sem o nome da regra
    }
    return {
      nota_id: r.nota_id,
      emitente_nome: r.emitente_nome,
      valor: r.valor,
      status: r.status,
      autorizada_em: r.criado_em,
      regra_nome: regraNome,
    };
  });
  return c.json({ ok: true, dias, itens });
});

export default regrasRouter;
