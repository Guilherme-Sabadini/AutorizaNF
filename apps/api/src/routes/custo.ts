// Módulo de RELATÓRIOS DE CUSTO (Etapa 8 do batch) — as lentes que só existem
// porque o sistema lê item a item no momento em que a nota chega:
//   GET  /api/custo/serie          — gasto mês a mês (o gráfico) + top fornecedores
//   GET  /api/custo/fornecedores   — ranking (quem cobra caro no que dá pra comparar)
//   GET  /api/custo/comparar       — dois fornecedores lado a lado, item a item
//   GET  /api/custo/modelos        — gasto por MODELO de veículo (nome higienizado)
//   GET  /api/custo/produto        — drill-down: as compras de um produto
//   CRUD /api/custo/categorias-peca — a tabela EDITÁVEL de categorias/compatibilidade
//   PUT  /api/custo/item/:id/categoria — confirma a categoria de um item canônico
//
// Nada aqui decide nada: só enxerga e aponta. Protegida como grupo operacional
// (leitura pra autenticado, escrita bloqueada pro visualizador — via index.ts).
import { Hono, type Context } from 'hono';
import {
  compararDoisFornecedores,
  comprasDoProduto,
  custoPorModelo,
  classificarPeca,
  rankingFornecedores,
  trocasPrecipitadas,
  serieMensal,
  analisarSeriePreco,
  type ItemHistorico,
  type NotaVeiculo,
  type ItemVeiculo,
  type VeiculoFrota,
} from '../lib/custo';
import {
  carregarComprasDePeca,
  carregarItensHistorico,
  regraDaCategoria,
  type CategoriaPeca,
} from '../lib/custo-consulta';
import { limparNomeProduto } from '../lib/custo';
import { normalizarPlacas } from '../lib/placa';
import type { Variables } from '../middleware/autenticacao';

type Bindings = { DB: D1Database };
const custoRouter = new Hono<{ Bindings: Bindings; Variables: Variables }>();

/** Lista canônica de placas da nota (mesma leitura tolerante do notas.ts). */
function lerPlacas(placasJson: string | null, placaFallback: string | null): string[] {
  if (placasJson) {
    try {
      const v = JSON.parse(placasJson);
      if (Array.isArray(v)) return normalizarPlacas(v as string[]);
    } catch {
      // JSON corrompido: cai no fallback
    }
  }
  return placaFallback ? normalizarPlacas([placaFallback]) : [];
}

/** Nome de quem está agindo (pra auditoria) — igual ao resto do projeto. */
function quem(c: Context<{ Bindings: Bindings; Variables: Variables }>): string {
  const u = c.get('usuario') as { nome?: string } | undefined;
  return u?.nome ?? 'admin';
}

/** Auditoria sem nota vinculada (mesmo padrão do routes/veiculos.ts). */
async function auditar(
  c: Context<{ Bindings: Bindings; Variables: Variables }>,
  tipo: string,
  detalhes: unknown
): Promise<void> {
  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, NULL, ?, ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      tipo,
      JSON.stringify(detalhes),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      new Date().toISOString()
    )
    .run();
}

// ---------------------------------------------------------------------------
// GET /api/custo/serie?meses=12 — a curva de gasto (gráfico da visão geral).
// Usa o valor LÍQUIDO da nota (o canônico do projeto), não a soma dos itens:
// assim o total bate com a tela de Notas, inclusive pra nota sem itemização.
// ---------------------------------------------------------------------------
custoRouter.get('/serie', async (c) => {
  const meses = Math.min(Math.max(Number(c.req.query('meses')) || 12, 1), 36);

  const [notasRes, itensRes] = await c.env.DB.batch<Record<string, unknown>>([
    c.env.DB.prepare(
      // Descartada não conta no gasto (saiu da fila, não é despesa nossa).
      `SELECT valor, criada_em, emitente_cnpj, emitente_nome, categoria
         FROM notas WHERE status != 'recusada' AND descartada = 0`
    ),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS itens,
              COUNT(DISTINCT item_canonico_id) AS canonicos,
              COUNT(DISTINCT emitente_cnpj) AS fornecedores
         FROM nota_itens`
    ),
  ]);

  const notas = (notasRes.results ?? []) as Array<{
    valor: number | null;
    criada_em: string;
    emitente_cnpj: string | null;
    emitente_nome: string | null;
    categoria: string | null;
  }>;

  const agora = Date.now();
  const serie = serieMensal(
    notas.map((n) => ({ data: n.criada_em, valor: n.valor ?? 0 })),
    { agora, meses }
  );

  // Janela do gráfico (do 1º dia do 1º mês da série) pros recortes de apoio.
  const inicio = `${serie[0]?.mes ?? '0000-00'}-01`;
  const noPeriodo = notas.filter((n) => n.criada_em.slice(0, 7) >= (serie[0]?.mes ?? ''));

  const somaPor = (chave: (n: (typeof notas)[number]) => string | null) => {
    const acc = new Map<string, { total: number; notas: number }>();
    for (const n of noPeriodo) {
      const k = chave(n);
      if (!k || !(n.valor && n.valor > 0)) continue;
      const a = acc.get(k) ?? { total: 0, notas: 0 };
      a.total += n.valor;
      a.notas += 1;
      acc.set(k, a);
    }
    return [...acc.entries()]
      .map(([nome, a]) => ({ nome, total: a.total, notas: a.notas }))
      .sort((x, y) => y.total - x.total);
  };

  const analise = analisarSeriePreco(
    serie.filter((p) => p.total > 0).map((p) => ({ data: `${p.mes}-01`, preco: p.total }))
  );

  const estatisticas = (itensRes.results?.[0] ?? {}) as Record<string, number>;

  return c.json({
    ok: true,
    inicio,
    serie,
    total_periodo: serie.reduce((s, p) => s + p.total, 0),
    // Direção do gasto mês a mês (o motor de série reaproveitado no agregado).
    tendencia: analise?.tendencia ?? null,
    variacao_pct: analise?.variacao_pct ?? null,
    top_fornecedores: somaPor((n) => n.emitente_nome ?? n.emitente_cnpj).slice(0, 8),
    por_categoria: somaPor((n) => n.categoria).slice(0, 10),
    itens: estatisticas.itens ?? 0,
    canonicos: estatisticas.canonicos ?? 0,
    fornecedores_com_item: estatisticas.fornecedores ?? 0,
  });
});

// ---------------------------------------------------------------------------
// GET /api/custo/fornecedores — ranking pelos produtos que repetem entre eles.
// ---------------------------------------------------------------------------
custoRouter.get('/fornecedores', async (c) => {
  const itens = await carregarItensHistorico(c.env.DB);
  const ranking = rankingFornecedores(itens);
  return c.json({
    ok: true,
    ranking,
    total_sobrepreco_anual: ranking.reduce((s, f) => s + f.sobrepreco_anual, 0),
    fornecedores: ranking.length,
    comparaveis: ranking.filter((f) => f.produtos_comparados > 0).length,
  });
});

// ---------------------------------------------------------------------------
// GET /api/custo/comparar?a=<cnpj>&b=<cnpj> — comparador escolhido a dedo.
// Sem os dois parâmetros devolve só a LISTA de fornecedores (pros seletores).
// ---------------------------------------------------------------------------
custoRouter.get('/comparar', async (c) => {
  const a = (c.req.query('a') ?? '').replace(/\D/g, '');
  const b = (c.req.query('b') ?? '').replace(/\D/g, '');
  const itens = await carregarItensHistorico(c.env.DB);

  // Fornecedores disponíveis (quem tem item com preço) — pro seletor da tela.
  const nomes = new Map<string, { nome: string; itens: number }>();
  for (const it of itens) {
    if (!it.cnpj) continue;
    const atual = nomes.get(it.cnpj) ?? { nome: it.fornecedor ?? it.cnpj, itens: 0 };
    if (it.fornecedor) atual.nome = it.fornecedor;
    atual.itens += 1;
    nomes.set(it.cnpj, atual);
  }
  const disponiveis = [...nomes.entries()]
    .map(([cnpj, v]) => ({ cnpj, nome: v.nome, itens: v.itens }))
    .sort((x, y) => y.itens - x.itens);

  if (!a || !b) return c.json({ ok: true, disponiveis, comparacao: null });

  const comparacao = compararDoisFornecedores(itens, a, b);
  return c.json({
    ok: true,
    disponiveis,
    a: { cnpj: a, nome: nomes.get(a)?.nome ?? a },
    b: { cnpj: b, nome: nomes.get(b)?.nome ?? b },
    comparacao,
  });
});

// ---------------------------------------------------------------------------
// GET /api/custo/modelos?dias=90|365|tudo — gasto por MODELO de veículo.
// Junta as grafias do cadastro (normalizarModelo) e sugere, por categoria de
// peça, o que costuma servir entre anos do mesmo modelo (tabela editável).
// ---------------------------------------------------------------------------
custoRouter.get('/modelos', async (c) => {
  const diasParam = c.req.query('dias');
  const dias = diasParam === 'tudo' ? null : Math.min(Math.max(Number(diasParam) || 365, 1), 3650);

  // Nota DESCARTADA não conta no gasto do veículo/modelo. Duas versões do mesmo
  // filtro: sem prefixo (consulta só em `notas`) e com `n.` (consulta com JOIN).
  const filtroPlaca = `descartada = 0 AND ((placa IS NOT NULL AND placa != '') OR (placas IS NOT NULL AND placas != '' AND placas != '[]'))`;
  const filtroPlacaN = `n.descartada = 0 AND ((n.placa IS NOT NULL AND n.placa != '') OR (n.placas IS NOT NULL AND n.placas != '' AND n.placas != '[]'))`;
  const [notasRes, itensRes, frotaRes, categoriasRes] = await c.env.DB.batch<Record<string, unknown>>([
    c.env.DB.prepare(`SELECT id, valor, criada_em, placa, placas FROM notas WHERE ${filtroPlaca}`),
    c.env.DB.prepare(
      `SELECT i.nota_id, i.descricao, i.descricao_base, i.valor_total
         FROM nota_itens i JOIN notas n ON n.id = i.nota_id
        WHERE ${filtroPlacaN}`
    ),
    c.env.DB.prepare('SELECT placa, marca_modelo, ano_modelo, tipo FROM veiculos'),
    c.env.DB.prepare(
      'SELECT id, categoria, palavras_chave, compativel_entre_anos, essencial, intervalo_dias, observacao FROM categorias_peca'
    ),
  ]);

  const notas: NotaVeiculo[] = ((notasRes.results ?? []) as Array<{
    id: string;
    valor: number | null;
    criada_em: string;
    placa: string | null;
    placas: string | null;
  }>).map((n) => ({
    id: n.id,
    valor: n.valor ?? 0,
    data: n.criada_em,
    placas: lerPlacas(n.placas, n.placa),
  }));

  const itens: ItemVeiculo[] = ((itensRes.results ?? []) as Array<{
    nota_id: string;
    descricao: string;
    descricao_base: string | null;
    valor_total: number | null;
  }>)
    .filter((i) => i.valor_total != null && i.valor_total > 0)
    .map((i) => ({
      nota_id: i.nota_id,
      descricao: limparNomeProduto(i.descricao_base ?? i.descricao),
      valor: i.valor_total as number,
    }));

  const frota = (frotaRes.results ?? []) as unknown as VeiculoFrota[];
  const categorias = (categoriasRes.results ?? []) as unknown as CategoriaPeca[];
  const regras = categorias.map(regraDaCategoria);

  const modelos = custoPorModelo(notas, itens, frota, { agora: Date.now(), dias });

  // Pra cada modelo, classifica os itens que mais pesaram e diz o que a tabela
  // (editável) sugere sobre servir entre anos. SUGERE — quem confirma é você.
  const comCategoria = modelos.map((m) => ({
    ...m,
    top_itens: m.top_itens.map((it) => {
      const categoria = classificarPeca(it.descricao, regras);
      const regra = categoria ? regras.find((r) => r.categoria === categoria) : undefined;
      return {
        ...it,
        categoria,
        compativel_entre_anos: regra ? regra.compativel_entre_anos : null,
      };
    }),
  }));

  return c.json({
    ok: true,
    dias: dias ?? 'tudo',
    modelos: comCategoria,
    total: comCategoria.reduce((s, m) => s + m.total, 0),
    veiculos_na_frota: frota.length,
  });
});

// ---------------------------------------------------------------------------
// GET /api/custo/produto?chave=... — DRILL-DOWN: as compras de um produto, com
// a série de preço pro gráfico. Aceita as duas chaves que a tela exibe.
// ---------------------------------------------------------------------------
custoRouter.get('/produto', async (c) => {
  const chave = (c.req.query('chave') ?? '').trim();
  if (!chave) return c.json({ ok: false, erro: 'Informe a chave do produto.' }, 400);

  const itens = await carregarItensHistorico(c.env.DB);
  const compras = comprasDoProduto(itens, chave);
  if (compras.length === 0) {
    return c.json({ ok: false, erro: 'Nenhuma compra encontrada pra esse produto.' }, 404);
  }

  // Nome/número das notas envolvidas (pro link "abrir a nota").
  const ids = [...new Set(compras.map((x) => x.nota_id).filter((v): v is string => !!v))];
  const mapaNotas = new Map<string, { numero: string | null; data_emissao: string | null }>();
  for (let i = 0; i < ids.length; i += 50) {
    const bloco = ids.slice(i, i + 50);
    const { results } = await c.env.DB.prepare(
      `SELECT id, numero, data_emissao FROM notas WHERE id IN (${bloco.map(() => '?').join(',')})`
    )
      .bind(...bloco)
      .all<{ id: string; numero: string | null; data_emissao: string | null }>();
    for (const r of results ?? []) mapaNotas.set(r.id, { numero: r.numero, data_emissao: r.data_emissao });
  }

  const serie = [...compras]
    .filter((x) => !x.suspeito)
    .sort((x, y) => (x.data < y.data ? -1 : 1))
    .map((x) => ({ data: x.data, preco: x.preco }));
  const analise = analisarSeriePreco(serie);

  return c.json({
    ok: true,
    chave,
    descricao: compras[0].descricao,
    unidade: compras[0].unidade,
    compras: compras.map((x) => ({
      ...x,
      numero: x.nota_id ? (mapaNotas.get(x.nota_id)?.numero ?? null) : null,
      data_emissao: x.nota_id ? (mapaNotas.get(x.nota_id)?.data_emissao ?? null) : null,
    })),
    serie,
    analise,
  });
});

// ---------------------------------------------------------------------------
// GET /api/custo/trocas?dias=365|tudo — Etapa 9: peça ESSENCIAL comprada de
// novo pra mesma placa antes do intervalo esperado. Só aponta e explica.
// ---------------------------------------------------------------------------
custoRouter.get('/trocas', async (c) => {
  const diasParam = c.req.query('dias');
  const dentroDeDias =
    diasParam === 'tudo' ? null : Math.min(Math.max(Number(diasParam) || 365, 1), 3650);

  const compras = await carregarComprasDePeca(c.env.DB);
  const achados = trocasPrecipitadas(compras, { agora: Date.now(), dentroDeDias });

  // Quantas peças o sistema consegue vigiar hoje (dá contexto pro "nada aqui").
  const placasVigiadas = new Set(compras.map((x) => x.placa)).size;
  const pecasVigiadas = new Set(compras.map((x) => x.produto)).size;

  return c.json({
    ok: true,
    dias: dentroDeDias ?? 'tudo',
    trocas: achados.slice(0, 100),
    total: achados.length,
    compras_vigiadas: compras.length,
    placas_vigiadas: placasVigiadas,
    pecas_vigiadas: pecasVigiadas,
    /** Quanto custaram as repetições apontadas (soma da nota mais nova do par). */
    custo_repeticoes: achados.reduce((s, t) => s + t.atual.valor, 0),
  });
});

// ---------------------------------------------------------------------------
// CRUD da tabela EDITÁVEL de categorias de peça (migration 0047).
// ---------------------------------------------------------------------------
custoRouter.get('/categorias-peca', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, categoria, palavras_chave, compativel_entre_anos, essencial, intervalo_dias, observacao
       FROM categorias_peca ORDER BY categoria`
  ).all<CategoriaPeca>();
  return c.json({ ok: true, categorias: results ?? [] });
});

/** Valida o corpo de criar/editar categoria. Devolve a mensagem de erro ou null. */
function validarCategoria(corpo: Record<string, unknown>): string | null {
  const nome = String(corpo.categoria ?? '').trim();
  if (nome.length < 2 || nome.length > 40) return 'O nome da categoria precisa ter de 2 a 40 letras.';
  const dias = corpo.intervalo_dias;
  if (dias != null && dias !== '' && (!Number.isFinite(Number(dias)) || Number(dias) < 1 || Number(dias) > 3650)) {
    return 'O intervalo precisa ser um número de dias entre 1 e 3650.';
  }
  const palavras = String(corpo.palavras_chave ?? '');
  if (palavras.length > 500) return 'A lista de palavras-chave está longa demais (máx. 500 letras).';
  return null;
}

custoRouter.post('/categorias-peca', async (c) => {
  const corpo = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const erro = validarCategoria(corpo);
  if (erro) return c.json({ ok: false, erro }, 400);

  const nome = String(corpo.categoria).trim().toLowerCase();
  const existe = await c.env.DB.prepare(
    'SELECT id FROM categorias_peca WHERE categoria = ? COLLATE NOCASE'
  )
    .bind(nome)
    .first();
  if (existe) return c.json({ ok: false, erro: 'Já existe uma categoria com esse nome.' }, 409);

  const id = crypto.randomUUID();
  const agora = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO categorias_peca
       (id, categoria, palavras_chave, compativel_entre_anos, essencial, intervalo_dias, observacao, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      nome,
      String(corpo.palavras_chave ?? '').trim(),
      corpo.compativel_entre_anos ? 1 : 0,
      corpo.essencial ? 1 : 0,
      corpo.intervalo_dias ? Number(corpo.intervalo_dias) : null,
      String(corpo.observacao ?? '').trim() || null,
      agora,
      agora
    )
    .run();

  await auditar(c, 'categoria_peca_criada', { id, categoria: nome, por: quem(c) });
  return c.json({ ok: true, id }, 201);
});

custoRouter.put('/categorias-peca/:id', async (c) => {
  const id = c.req.param('id');
  const corpo = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const erro = validarCategoria(corpo);
  if (erro) return c.json({ ok: false, erro }, 400);

  const atual = await c.env.DB.prepare('SELECT * FROM categorias_peca WHERE id = ?')
    .bind(id)
    .first<CategoriaPeca>();
  if (!atual) return c.json({ ok: false, erro: 'Categoria não encontrada.' }, 404);

  const nome = String(corpo.categoria).trim().toLowerCase();
  const conflito = await c.env.DB.prepare(
    'SELECT id FROM categorias_peca WHERE categoria = ? COLLATE NOCASE AND id != ?'
  )
    .bind(nome, id)
    .first();
  if (conflito) return c.json({ ok: false, erro: 'Já existe outra categoria com esse nome.' }, 409);

  await c.env.DB.prepare(
    `UPDATE categorias_peca
        SET categoria = ?, palavras_chave = ?, compativel_entre_anos = ?, essencial = ?,
            intervalo_dias = ?, observacao = ?, atualizado_em = ?
      WHERE id = ?`
  )
    .bind(
      nome,
      String(corpo.palavras_chave ?? '').trim(),
      corpo.compativel_entre_anos ? 1 : 0,
      corpo.essencial ? 1 : 0,
      corpo.intervalo_dias ? Number(corpo.intervalo_dias) : null,
      String(corpo.observacao ?? '').trim() || null,
      new Date().toISOString(),
      id
    )
    .run();

  await auditar(c, 'categoria_peca_editada', {
    id,
    antes: atual.categoria,
    depois: nome,
    por: quem(c),
  });
  return c.json({ ok: true });
});

custoRouter.delete('/categorias-peca/:id', async (c) => {
  const id = c.req.param('id');
  const atual = await c.env.DB.prepare('SELECT categoria FROM categorias_peca WHERE id = ?')
    .bind(id)
    .first<{ categoria: string }>();
  if (!atual) return c.json({ ok: false, erro: 'Categoria não encontrada.' }, 404);

  // Item que já foi CONFIRMADO nessa categoria volta pra "não confirmado" (a
  // sugestão automática continua funcionando pelas outras regras).
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE itens_canonicos SET categoria_peca = NULL WHERE categoria_peca = ?').bind(
      atual.categoria
    ),
    c.env.DB.prepare('DELETE FROM categorias_peca WHERE id = ?').bind(id),
  ]);

  await auditar(c, 'categoria_peca_excluida', { id, categoria: atual.categoria, por: quem(c) });
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// GET /api/custo/itens-categoria — itens canônicos com a SUGESTÃO da tabela e a
// categoria CONFIRMADA (o "sistema sugere, eu confirmo").
// ---------------------------------------------------------------------------
custoRouter.get('/itens-categoria', async (c) => {
  const [canonicosRes, categoriasRes] = await c.env.DB.batch<Record<string, unknown>>([
    c.env.DB.prepare(
      `SELECT c.id, c.nome, c.unidade_canonica, c.ncm, c.categoria_peca,
              (SELECT COUNT(*) FROM nota_itens i WHERE i.item_canonico_id = c.id) AS compras
         FROM itens_canonicos c
        ORDER BY compras DESC, c.nome
        LIMIT 400`
    ),
    c.env.DB.prepare(
      'SELECT id, categoria, palavras_chave, compativel_entre_anos, essencial, intervalo_dias, observacao FROM categorias_peca'
    ),
  ]);

  const categorias = (categoriasRes.results ?? []) as unknown as CategoriaPeca[];
  const regras = categorias.map(regraDaCategoria);
  const itens = ((canonicosRes.results ?? []) as unknown as Array<{
    id: string;
    nome: string;
    unidade_canonica: string | null;
    ncm: string | null;
    categoria_peca: string | null;
    compras: number;
  }>).map((i) => ({
    ...i,
    sugestao: classificarPeca(i.nome, regras),
  }));

  return c.json({
    ok: true,
    itens,
    categorias: categorias.map((x) => x.categoria),
    sem_confirmacao: itens.filter((i) => !i.categoria_peca).length,
  });
});

// PUT /api/custo/item/:id/categoria — confirma (ou limpa) a categoria do item.
custoRouter.put('/item/:id/categoria', async (c) => {
  const id = c.req.param('id');
  const corpo = (await c.req.json().catch(() => ({}))) as { categoria?: string | null };
  const categoria = corpo.categoria == null ? null : String(corpo.categoria).trim().toLowerCase();

  const item = await c.env.DB.prepare('SELECT id, nome, categoria_peca FROM itens_canonicos WHERE id = ?')
    .bind(id)
    .first<{ id: string; nome: string; categoria_peca: string | null }>();
  if (!item) return c.json({ ok: false, erro: 'Item não encontrado.' }, 404);

  if (categoria) {
    const existe = await c.env.DB.prepare(
      'SELECT id FROM categorias_peca WHERE categoria = ? COLLATE NOCASE'
    )
      .bind(categoria)
      .first();
    if (!existe) return c.json({ ok: false, erro: 'Essa categoria não existe na tabela.' }, 400);
  }

  await c.env.DB.prepare('UPDATE itens_canonicos SET categoria_peca = ?, atualizado_em = ? WHERE id = ?')
    .bind(categoria, new Date().toISOString(), id)
    .run();

  await auditar(c, 'item_categoria_confirmada', {
    id,
    item: item.nome,
    antes: item.categoria_peca,
    depois: categoria,
    por: quem(c),
  });
  return c.json({ ok: true });
});

export default custoRouter;
