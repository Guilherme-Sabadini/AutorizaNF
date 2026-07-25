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
  panoramaProdutos,
  panoramaMovimento,
  chaveProduto,
  custoPorModelo,
  ehAquisicaoVeiculo,
  classificarPeca,
  rankingFornecedores,
  melhorFornecedorPorCategoria,
  compararPecasPorFornecedorNoModelo,
  trocasPrecipitadas,
  serieMensal,
  analisarSeriePreco,
  medianaCentavos,
  aplicarFiltros,
  sugerirJuncoes,
  gastoPorCategoria,
  itensCarosDoFornecedor,
  calcularPpv,
  detectarMaverick,
  curvaAbc,
  indiceCestaCpi,
  spendCube,
  consolidacaoFornecedor,
  type EixoCubo,
  normalizarNomeProduto,
  extrairNumeroPeca,
  unidadeCanonica,
  raizCnpj,
  type CanonicoParaJuntar,
  type FiltrosCusto,
  type ItemHistorico,
  type NotaVeiculo,
  type ItemVeiculo,
  type RegraCategoriaPeca,
  type VeiculoFrota,
} from '../lib/custo';
import {
  carregarComprasDePeca,
  carregarItensHistorico,
  dataDaCompra,
  regraDaCategoria,
  type CategoriaPeca,
} from '../lib/custo-consulta';
import { limparNomeProduto } from '../lib/custo';
import { analisarBenford, MIN_AMOSTRA_BENFORD, type ResultadoBenford } from '../lib/benford';
import { normalizarCnpj } from '../lib/cnpj';
import { normalizarPlacas } from '../lib/placa';
import { sugerirCategoriasComIa } from '../lib/ia-categoria';
import { lerPaginacao } from '../lib/paginacao';
import type { Variables } from '../middleware/autenticacao';

type Bindings = { DB: D1Database; ANTHROPIC_API_KEY?: string };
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

/**
 * Rótulo do grupo que junta as placas que aparecem em nota mas NÃO estão no
 * cadastro de veículos. Sem acento e já normalizado (normalizarModelo não muda),
 * pra a comparação com `m.modelo` ser direta.
 */
const MODELO_SEM_CADASTRO = 'VEICULO NAO CADASTRADO';

/** Só letras/números de um CNPJ (aceita o alfanumérico de 2026), maiúsculo. */
function chaveCnpj(v: string | null | undefined): string {
  return (v ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}

/** Lê os filtros da querystring (F2/F3). Campo vazio = não filtra. */
function lerFiltrosCusto(
  c: Context<{ Bindings: Bindings; Variables: Variables }>
): FiltrosCusto {
  const texto = (k: string) => {
    const v = c.req.query(k);
    return v && v.trim() ? v.trim() : undefined;
  };
  const diasParam = c.req.query('dias');
  const dias =
    diasParam == null || diasParam === '' || diasParam === 'tudo'
      ? undefined
      : Math.min(Math.max(Number(diasParam) || 0, 0), 3650) || undefined;
  return {
    cnpj: texto('fornecedor'),
    categoria: texto('categoria'),
    modelo: texto('modelo'),
    placa: texto('placa'),
    dias,
  };
}

/** Carrega as regras de categoria (só quando o filtro de categoria é usado). */
async function regrasPeca(db: D1Database): Promise<RegraCategoriaPeca[]> {
  const { results } = await db
    .prepare(
      'SELECT id, categoria, palavras_chave, compativel_entre_anos, essencial, intervalo_dias, observacao FROM categorias_peca'
    )
    .all<CategoriaPeca>();
  return (results ?? []).map(regraDaCategoria);
}

/**
 * Histórico de itens já FILTRADO (F3). Recusada sai por padrão (decisão do dono:
 * nota recusada não conta na comparação de preço). Regras só são carregadas se o
 * filtro de categoria for usado — evita uma viagem à toa.
 */
async function itensFiltrados(
  c: Context<{ Bindings: Bindings; Variables: Variables }>,
  filtros: FiltrosCusto
): Promise<ItemHistorico[]> {
  const itens = await carregarItensHistorico(c.env.DB);
  const regras = filtros.categoria ? await regrasPeca(c.env.DB) : [];
  return aplicarFiltros(itens, filtros, regras, Date.now());
}

/**
 * Busca livre em memória: casa qualquer PEDAÇO do texto, sem acento e sem
 * ligar pra maiúscula. Vale pra nome do produto, código, nº de peça, NCM e
 * nome do fornecedor — é o campo único de busca das lentes.
 */
function casaBusca(termo: string, ...campos: (string | null | undefined)[]): boolean {
  const alvo = normalizarTexto(termo);
  if (!alvo) return true;
  return campos.some((campo) => campo && normalizarTexto(String(campo)).includes(alvo));
}

function normalizarTexto(v: string): string {
  return v
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

/**
 * Fatia uma lista já pronta e monta o bloco `paginacao` do contrato. As lentes
 * calculam tudo em memória (o histórico inteiro é pequeno e vem numa consulta
 * só), então paginar aqui é o que evita mandar lista gigante pro navegador.
 */
function paginarLista<T>(lista: T[], paginaQ?: string, porPaginaQ?: string) {
  const pag = lerPaginacao(paginaQ, porPaginaQ, 30);
  if (!pag.paginado) {
    return {
      pagina: lista,
      paginacao: { pagina: 1, por_pagina: lista.length, total: lista.length, total_paginas: 1 },
    };
  }
  const total = lista.length;
  const total_paginas = Math.max(1, Math.ceil(total / pag.porPagina));
  const paginaSegura = Math.min(pag.pagina, total_paginas);
  const inicio = (paginaSegura - 1) * pag.porPagina;
  return {
    pagina: lista.slice(inicio, inicio + pag.porPagina),
    paginacao: { pagina: paginaSegura, por_pagina: pag.porPagina, total, total_paginas },
  };
}

// ---------------------------------------------------------------------------
// GET /api/custo/comparacao — a lente "mesmo item, fornecedor diferente", mas
// SEM esconder nada. `modo=tudo` traz também o que empatou e o que só tem um
// fornecedor, cada um com o motivo escrito; `modo=importa` (padrão) traz só
// onde dá pra economizar. Aceita busca, filtros e paginação.
// ---------------------------------------------------------------------------
custoRouter.get('/comparacao', async (c) => {
  const filtros = lerFiltrosCusto(c);
  const itens = await itensFiltrados(c, filtros);
  const todas = panoramaProdutos(itens);

  const contadores = {
    oportunidade: todas.filter((l) => l.estado === 'oportunidade').length,
    empate: todas.filter((l) => l.estado === 'empate').length,
    sem_comparacao: todas.filter((l) => l.estado === 'sem_comparacao').length,
    total: todas.length,
  };

  const modo = c.req.query('modo') === 'tudo' ? 'tudo' : 'importa';
  const busca = (c.req.query('busca') ?? '').trim();
  const filtradas = todas
    .filter((l) => (modo === 'tudo' ? true : l.estado === 'oportunidade'))
    .filter((l) =>
      casaBusca(
        busca,
        l.descricao,
        l.ncm,
        l.numero_peca,
        ...l.fornecedores.map((f) => f.fornecedor),
        ...l.fornecedores.map((f) => f.descricao)
      )
    );

  const { pagina, paginacao } = paginarLista(
    filtradas,
    c.req.query('pagina'),
    c.req.query('por_pagina')
  );
  return c.json({ ok: true, linhas: pagina, paginacao, contadores, modo });
});

// ---------------------------------------------------------------------------
// GET /api/custo/movimento — o que aconteceu com o preço de cada produto no
// MESMO fornecedor. `lente=subiu` (padrão) | `melhorou` (as quedas) | `tudo`.
// Nada some: neutro e histórico curto aparecem quando `modo=tudo`.
// ---------------------------------------------------------------------------
custoRouter.get('/movimento', async (c) => {
  const filtros = lerFiltrosCusto(c);
  const itens = await itensFiltrados(c, filtros);

  const limiarQ = Number(c.req.query('limiar'));
  const limiar = Number.isFinite(limiarQ) && limiarQ > 0 ? Math.min(limiarQ, 100) : undefined;
  const todas = panoramaMovimento(itens, limiar);

  const contadores = {
    subiu: todas.filter((l) => l.estado === 'subiu').length,
    caiu: todas.filter((l) => l.estado === 'caiu').length,
    neutro: todas.filter((l) => l.estado === 'neutro').length,
    historico_curto: todas.filter((l) => l.estado === 'historico_curto').length,
    total: todas.length,
  };

  const lente = c.req.query('lente') ?? 'subiu';
  const modo = c.req.query('modo') === 'tudo' ? 'tudo' : 'importa';
  const busca = (c.req.query('busca') ?? '').trim();

  const daLente = (l: (typeof todas)[number]) => {
    // "Tudo" é tudo mesmo, em qualquer lente: se você buscar um produto que
    // CAIU estando na lente "Subiu", ele tem que aparecer (marcado "Caiu") —
    // sumir seria a tela mentindo que o produto não existe.
    if (modo === 'tudo') return true;
    if (lente === 'melhorou') return l.estado === 'caiu';
    if (lente === 'tudo') return l.estado === 'subiu' || l.estado === 'caiu';
    return l.estado === 'subiu';
  };

  const filtradas = todas
    .filter(daLente)
    .filter((l) => casaBusca(busca, l.descricao, l.fornecedor, l.chave));

  const { pagina, paginacao } = paginarLista(
    filtradas,
    c.req.query('pagina'),
    c.req.query('por_pagina')
  );
  return c.json({ ok: true, linhas: pagina, paginacao, contadores, lente, modo });
});

// ---------------------------------------------------------------------------
// GET /api/custo/ppv — PPV (variação de preço de compra): quanto se pagou acima
// do preço-padrão de cada item no período, em REAIS. A métrica nº 1 das grandes.
// Devolve o total (a manchete), a série mês a mês e o ranking de ofensores.
// Aceita os mesmos filtros/busca/paginação das outras lentes.
// ---------------------------------------------------------------------------
custoRouter.get('/ppv', async (c) => {
  const filtros = lerFiltrosCusto(c);
  const itens = await itensFiltrados(c, filtros);
  const r = calcularPpv(itens);
  const busca = (c.req.query('busca') ?? '').trim();
  const filtrados = r.ofensores.filter((o) => casaBusca(busca, o.descricao, o.ncm, o.fornecedor));
  const { pagina, paginacao } = paginarLista(filtrados, c.req.query('pagina'), c.req.query('por_pagina'));
  return c.json({
    ok: true,
    total_acima: r.total_acima,
    total_abaixo: r.total_abaixo,
    total_liquido: r.total_liquido,
    serie: r.serie,
    ofensores: pagina,
    paginacao,
    produtos_analisados: r.produtos_analisados,
    produtos_sem_base: r.produtos_sem_base,
  });
});

// ---------------------------------------------------------------------------
// GET /api/custo/maverick — compra fora do padrão: comprou do fornecedor mais
// caro existindo o mais barato conhecido pro MESMO item. Soma o R$ vazado.
// Reusa a trava de identidade de `panoramaProdutos` (nunca item suspeito).
// ---------------------------------------------------------------------------
custoRouter.get('/maverick', async (c) => {
  const filtros = lerFiltrosCusto(c);
  const itens = await itensFiltrados(c, filtros);
  const r = detectarMaverick(itens);
  const busca = (c.req.query('busca') ?? '').trim();
  const filtrados = r.ofensores.filter((o) =>
    casaBusca(busca, o.descricao, o.ncm, o.fornecedor, o.mais_barato_fornecedor)
  );
  const { pagina, paginacao } = paginarLista(filtrados, c.req.query('pagina'), c.req.query('por_pagina'));
  return c.json({
    ok: true,
    total_vazado: r.total_vazado,
    serie: r.serie,
    ofensores: pagina,
    paginacao,
    produtos_analisados: r.produtos_analisados,
  });
});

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
      `SELECT valor, criada_em, data_emissao, emitente_cnpj, emitente_nome, categoria
         FROM notas WHERE status != 'recusada' AND descartada = 0`
    ),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS itens,
              COUNT(DISTINCT item_canonico_id) AS canonicos,
              COUNT(DISTINCT emitente_cnpj) AS fornecedores
         FROM nota_itens`
    ),
  ]);

  let notas = ((notasRes.results ?? []) as Array<{
    valor: number | null;
    criada_em: string;
    data_emissao: string | null;
    emitente_cnpj: string | null;
    emitente_nome: string | null;
    categoria: string | null;
  }>).map((n) => ({
    ...n,
    // O gasto pertence ao mês da COMPRA (emissão), não ao mês em que a nota foi
    // importada — senão um lote de notas de junho aparece todo em julho.
    data: dataDaCompra(n.data_emissao, n.criada_em),
  }));

  // Filtro de fornecedor (F3): a curva passa a ser só o gasto desse fornecedor.
  // Categoria NÃO filtra a curva aqui — ela vem do valor total da nota (líquido),
  // e uma nota mistura várias categorias; filtrar a curva por categoria mentiria.
  const alvoCnpj = chaveCnpj(c.req.query('fornecedor'));
  if (alvoCnpj) notas = notas.filter((n) => chaveCnpj(n.emitente_cnpj) === alvoCnpj);

  const agora = Date.now();
  const serie = serieMensal(
    notas.map((n) => ({ data: n.data, valor: n.valor ?? 0 })),
    { agora, meses }
  );

  // Janela do gráfico (do 1º dia do 1º mês da série) pros recortes de apoio.
  const inicio = `${serie[0]?.mes ?? '0000-00'}-01`;
  const noPeriodo = notas.filter((n) => n.data.slice(0, 7) >= (serie[0]?.mes ?? ''));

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

  // "Direção do gasto" e "último mês vs normal": gasto mensal NÃO é preço — um mês
  // pode legitimamente ser 100x outro (compra de veículo, backlog importado em
  // lote). Usar aqui a análise de série de PREÇO cuspia número-lixo (ex.:
  // +68926% quando julho tinha o backlog inteiro e maio quase nada). Regra
  // robusta: só reporta com base sólida — meses COMPLETOS (o corrente é parcial,
  // fica de fora), no mínimo 3 meses com gasto — e a variação é CAPADA. Sem isso,
  // devolve null (a tela mostra "—", que é honesto: ainda não há "normal").
  const completos = serie.slice(0, -1).filter((p) => p.total > 0);
  let tendencia: 'subindo' | 'caindo' | 'estavel' | null = null;
  let variacao_pct: number | null = null;
  if (completos.length >= 3) {
    const totais = completos.map((p) => p.total);
    const base = medianaCentavos(totais.slice(0, -1));
    if (base > 0) {
      variacao_pct = Math.max(-99, Math.min(999, Math.round((totais[totais.length - 1] / base - 1) * 100)));
      const metade = Math.floor(totais.length / 2);
      const velha = medianaCentavos(totais.slice(0, metade));
      const nova = medianaCentavos(totais.slice(metade));
      const t = velha > 0 ? (nova / velha - 1) * 100 : 0;
      tendencia = t >= 15 ? 'subindo' : t <= -15 ? 'caindo' : 'estavel';
    }
  }

  const estatisticas = (itensRes.results?.[0] ?? {}) as Record<string, number>;

  return c.json({
    ok: true,
    inicio,
    serie,
    total_periodo: serie.reduce((s, p) => s + p.total, 0),
    // Direção do gasto mês a mês (robusto: só com histórico de meses completos).
    tendencia,
    variacao_pct,
    // Sem corte: a LISTA INTEIRA vai pra tela, que mostra as maiores no gráfico
    // (barra demais vira borrão) e oferece "ver a lista completa" embaixo.
    top_fornecedores: somaPor((n) => n.emitente_nome ?? n.emitente_cnpj),
    por_categoria: somaPor((n) => n.categoria),
    itens: estatisticas.itens ?? 0,
    canonicos: estatisticas.canonicos ?? 0,
    fornecedores_com_item: estatisticas.fornecedores ?? 0,
  });
});

// ---------------------------------------------------------------------------
// GET /api/custo/fornecedores — ranking pelos produtos que repetem entre eles.
// ---------------------------------------------------------------------------
custoRouter.get('/fornecedores', async (c) => {
  const itens = await itensFiltrados(c, lerFiltrosCusto(c));
  const ranking = rankingFornecedores(itens);

  // Resolve CNPJ → id do fornecedor cadastrado (pra o nome virar link pro
  // detalhe do fornecedor — F4 "espalhar"). Em blocos de 50 (limite do D1).
  const cnpjs = [...new Set(ranking.map((f) => f.cnpj).filter((v): v is string => !!v))];
  const idPorCnpj = new Map<string, string>();
  for (let i = 0; i < cnpjs.length; i += 50) {
    const bloco = cnpjs.slice(i, i + 50);
    const { results } = await c.env.DB.prepare(
      `SELECT id, cnpj FROM fornecedores WHERE cnpj IN (${bloco.map(() => '?').join(',')})`
    )
      .bind(...bloco)
      .all<{ id: string; cnpj: string }>();
    for (const r of results ?? []) idPorCnpj.set(r.cnpj, r.id);
  }

  // ESTADO de cada fornecedor — inclusive quem não tem nada a apontar. Sem
  // isso, "não aparece" é indistinguível de "está tudo certo com ele".
  const comEstado = ranking.map((f) => {
    const fornecedor_id = idPorCnpj.get(f.cnpj ?? '') ?? null;
    if (f.produtos_comparados === 0) {
      return {
        ...f,
        fornecedor_id,
        estado: 'sem_comparacao' as const,
        motivo:
          'Nenhum produto dele repete em outro fornecedor — não dá pra dizer se cobra caro ou barato.',
      };
    }
    const n = f.produtos_comparados;
    const produtos = n === 1 ? '1 produto' : `${n} produtos`;
    // "Cobra mais" NÃO pode depender do sobrepreço anual: a projeção só existe
    // com repetição de compra comprovada, então um fornecedor caro com compra
    // única cairia em "melhor preço" — mentira. O que define é o índice de preço
    // (quanto acima do mais barato ele cobra), que não depende de volume.
    if (f.sobrepreco_anual > 0 || (f.indice_preco != null && f.indice_preco > 100)) {
      const projecao =
        f.sobrepreco_anual > 0
          ? ''
          : ' Ainda sem repetição de compra pra projetar quanto isso custa no ano.';
      return {
        ...f,
        fornecedor_id,
        estado: 'cobra_mais' as const,
        motivo: `É mais caro em ${f.vezes_mais_caro} de ${produtos} que dá pra comparar.${projecao}`,
      };
    }
    return {
      ...f,
      fornecedor_id,
      estado: 'melhor_preco' as const,
      motivo: `Nunca sai mais caro ${n === 1 ? 'no' : 'nos'} ${produtos} que dá pra comparar.`,
    };
  });

  const contadores = {
    cobra_mais: comEstado.filter((f) => f.estado === 'cobra_mais').length,
    melhor_preco: comEstado.filter((f) => f.estado === 'melhor_preco').length,
    sem_comparacao: comEstado.filter((f) => f.estado === 'sem_comparacao').length,
    total: comEstado.length,
  };

  const modo = c.req.query('modo') === 'tudo' ? 'tudo' : 'importa';
  const busca = (c.req.query('busca') ?? '').trim();
  const filtrados = comEstado
    .filter((f) => (modo === 'tudo' ? true : f.estado === 'cobra_mais'))
    .filter((f) => casaBusca(busca, f.fornecedor, f.cnpj));

  const { pagina, paginacao } = paginarLista(
    filtrados,
    c.req.query('pagina'),
    c.req.query('por_pagina')
  );

  return c.json({
    ok: true,
    ranking: pagina,
    paginacao,
    contadores,
    modo,
    total_sobrepreco_anual: ranking.reduce((s, f) => s + f.sobrepreco_anual, 0),
    fornecedores: ranking.length,
    comparaveis: ranking.filter((f) => f.produtos_comparados > 0).length,
  });
});

// ---------------------------------------------------------------------------
// GET /api/custo/fornecedor-itens?cnpj=<> — onde ESTE fornecedor cobra mais que
// o mais barato, item a item (a munição pra negociar). Respeita os filtros de
// período/categoria; ignora o filtro de fornecedor (o cnpj vem no parâmetro).
// ---------------------------------------------------------------------------
custoRouter.get('/fornecedor-itens', async (c) => {
  const cnpj = c.req.query('cnpj') ?? '';
  if (!cnpj) return c.json({ ok: false, erro: 'Informe o fornecedor.' }, 400);
  const filtros = lerFiltrosCusto(c);
  const itens = await itensFiltrados(c, { ...filtros, cnpj: undefined });
  const detalhe = itensCarosDoFornecedor(itens, cnpj);
  return c.json({ ok: true, ...detalhe });
});

// ---------------------------------------------------------------------------
// GET /api/custo/melhor-por-categoria — quem entrega mais barato em cada
// categoria de peça (F1). Recorta por categoria/período; ignora o filtro de
// fornecedor (a lente é justamente comparar fornecedores entre si).
// ---------------------------------------------------------------------------
custoRouter.get('/melhor-por-categoria', async (c) => {
  const filtros = lerFiltrosCusto(c);
  const itens = await itensFiltrados(c, { ...filtros, cnpj: undefined });
  const regras = await regrasPeca(c.env.DB);
  const todas = melhorFornecedorPorCategoria(itens, regras);

  // Estado da CATEGORIA: dá pra economizar, empatou, ou nem dá pra comparar.
  const comEstado = todas.map((cat) => {
    const sobrepreco = cat.ranking.reduce((t, f) => t + f.sobrepreco_anual, 0);
    if (cat.comparaveis < 2) {
      return {
        ...cat,
        sobrepreco_anual: sobrepreco,
        estado: 'sem_comparacao' as const,
        motivo:
          cat.fornecedores === 1
            ? 'Só um fornecedor nesta categoria — não há com quem comparar.'
            : `${cat.fornecedores} fornecedores nesta categoria, mas nenhum produto repete entre eles.`,
      };
    }
    // Mesma lição do ranking: "empate" tem que olhar o ÍNDICE de preço, não o
    // sobrepreço anual — que é 0 sempre que ainda não há repetição de compra.
    const algumCobraMais = cat.ranking.some((f) => f.indice_preco != null && f.indice_preco > 100);
    if (sobrepreco <= 0 && !algumCobraMais) {
      return {
        ...cat,
        sobrepreco_anual: sobrepreco,
        estado: 'empate' as const,
        motivo: `${cat.comparaveis} fornecedores comparáveis e nenhum cobra a mais — sem diferença de preço.`,
      };
    }
    return {
      ...cat,
      sobrepreco_anual: sobrepreco,
      estado: 'com_oportunidade' as const,
      motivo: `${cat.melhor?.fornecedor ?? 'Um fornecedor'} é o mais barato entre ${cat.comparaveis} comparáveis.`,
    };
  });

  const contadores = {
    com_oportunidade: comEstado.filter((c2) => c2.estado === 'com_oportunidade').length,
    empate: comEstado.filter((c2) => c2.estado === 'empate').length,
    sem_comparacao: comEstado.filter((c2) => c2.estado === 'sem_comparacao').length,
    total: comEstado.length,
  };

  const modo = c.req.query('modo') === 'tudo' ? 'tudo' : 'importa';
  const busca = (c.req.query('busca') ?? '').trim();
  const filtradas = comEstado
    .filter((c2) => (modo === 'tudo' ? true : c2.estado === 'com_oportunidade'))
    .filter((c2) =>
      casaBusca(busca, c2.categoria, ...c2.ranking.map((f) => f.fornecedor))
    );

  const { pagina, paginacao } = paginarLista(
    filtradas,
    c.req.query('pagina'),
    c.req.query('por_pagina')
  );

  return c.json({
    ok: true,
    categorias: pagina,
    paginacao,
    contadores,
    modo,
    total_categorias: todas.length,
    economia_anual: todas.reduce(
      (s, cat) => s + cat.ranking.reduce((t, f) => t + f.sobrepreco_anual, 0),
      0
    ),
  });
});

// ---------------------------------------------------------------------------
// GET /api/custo/comparar?a=<cnpj>&b=<cnpj> — comparador escolhido a dedo.
// Sem os dois parâmetros devolve só a LISTA de fornecedores (pros seletores).
// ---------------------------------------------------------------------------
custoRouter.get('/comparar', async (c) => {
  const a = (c.req.query('a') ?? '').replace(/\D/g, '');
  const b = (c.req.query('b') ?? '').replace(/\D/g, '');
  // Categoria/período recortam o universo; o CNPJ do filtro NÃO se aplica aqui
  // (o comparador escolhe os dois fornecedores a dedo — filtrar por um só
  // esvaziaria a comparação).
  const filtros = lerFiltrosCusto(c);
  const itens = await itensFiltrados(c, { ...filtros, cnpj: undefined });

  // Fornecedores disponíveis (quem tem item com preço) — pro seletor da tela.
  const nomes = new Map<string, { nome: string; itens: number }>();
  for (const it of itens) {
    if (!it.cnpj) continue;
    const atual = nomes.get(it.cnpj) ?? { nome: it.fornecedor ?? it.cnpj, itens: 0 };
    if (it.fornecedor) atual.nome = it.fornecedor;
    atual.itens += 1;
    nomes.set(it.cnpj, atual);
  }
  // Quem dá pra comparar com A: quem vende ALGUM produto que A também vende
  // (mesma identidade de produto). Assim o 2º seletor da tela só oferece dupla
  // que rende comparação de verdade, em vez de deixar você descobrir depois.
  const emComumComA = new Map<string, number>();
  if (a) {
    const chavesDeA = new Set<string>();
    for (const it of itens) {
      if (it.cnpj !== a) continue;
      const ch = chaveProduto(it);
      if (ch) chavesDeA.add(ch);
    }
    const jaContado = new Map<string, Set<string>>();
    for (const it of itens) {
      if (!it.cnpj || it.cnpj === a) continue;
      const ch = chaveProduto(it);
      if (!ch || !chavesDeA.has(ch)) continue;
      const vistos = jaContado.get(it.cnpj) ?? new Set<string>();
      if (vistos.has(ch)) continue;
      vistos.add(ch);
      jaContado.set(it.cnpj, vistos);
      emComumComA.set(it.cnpj, (emComumComA.get(it.cnpj) ?? 0) + 1);
    }
  }

  const disponiveis = [...nomes.entries()]
    .map(([cnpj, v]) => ({
      cnpj,
      nome: v.nome,
      itens: v.itens,
      // null = ninguém escolheu o A ainda; número = itens que dá pra comparar
      itens_em_comum: a ? (cnpj === a ? null : (emComumComA.get(cnpj) ?? 0)) : null,
    }))
    .sort((x, y) => (y.itens_em_comum ?? 0) - (x.itens_em_comum ?? 0) || y.itens - x.itens);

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

  // Nota DESCARTADA ou RECUSADA não conta no gasto do veículo/modelo (recusada
  // não é despesa — mesma regra da fonte SQL_ITENS_HISTORICO, pra os totais
  // baterem entre as lentes). Duas versões do mesmo filtro: sem prefixo (consulta
  // só em `notas`) e com `n.` (consulta com JOIN).
  const filtroPlaca = `descartada = 0 AND status != 'recusada' AND ((placa IS NOT NULL AND placa != '') OR (placas IS NOT NULL AND placas != '' AND placas != '[]'))`;
  const filtroPlacaN = `n.descartada = 0 AND n.status != 'recusada' AND ((n.placa IS NOT NULL AND n.placa != '') OR (n.placas IS NOT NULL AND n.placas != '' AND n.placas != '[]'))`;
  const [notasRes, itensRes, frotaRes, categoriasRes] = await c.env.DB.batch<Record<string, unknown>>([
    c.env.DB.prepare(
      `SELECT id, valor, criada_em, data_emissao, placa, placas FROM notas WHERE ${filtroPlaca}`
    ),
    c.env.DB.prepare(
      `SELECT i.nota_id, i.descricao, i.descricao_base, i.valor_total, i.ncm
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
    data_emissao: string | null;
    placa: string | null;
    placas: string | null;
  }>).map((n) => ({
    id: n.id,
    valor: n.valor ?? 0,
    data: dataDaCompra(n.data_emissao, n.criada_em),
    placas: lerPlacas(n.placas, n.placa),
  }));

  const itensCru = ((itensRes.results ?? []) as Array<{
    nota_id: string;
    descricao: string;
    descricao_base: string | null;
    valor_total: number | null;
    ncm: string | null;
  }>).filter((i) => i.valor_total != null && i.valor_total > 0);

  // Aquisição de veículo (capex, NCM 8701–8706) sai do custo por modelo.
  const capexNotaIds = new Set(
    itensCru.filter((i) => ehAquisicaoVeiculo(i.ncm)).map((i) => i.nota_id)
  );

  const itens: ItemVeiculo[] = itensCru.map((i) => ({
    nota_id: i.nota_id,
    descricao: limparNomeProduto(i.descricao_base ?? i.descricao),
    valor: i.valor_total as number,
  }));

  const frota = (frotaRes.results ?? []) as unknown as VeiculoFrota[];
  const categorias = (categoriasRes.results ?? []) as unknown as CategoriaPeca[];
  const regras = categorias.map(regraDaCategoria);

  // PLACA FORA DO CADASTRO: a lente por modelo percorre a FROTA, então o gasto
  // de uma placa que não está em `veiculos` sumia da tela sem avisar (25 notas
  // em produção, 23/07/2026). Agora essas placas entram num grupo próprio — o
  // total da aba passa a fechar — e a tela avisa pra cadastrar/corrigir.
  const placasDaFrota = new Set(frota.map((v) => v.placa));
  const orfas = [...new Set(notas.flatMap((n) => n.placas))].filter((p) => !placasDaFrota.has(p));
  const frotaCompleta: VeiculoFrota[] = [
    ...frota,
    ...orfas.map((placa) => ({
      placa,
      marca_modelo: MODELO_SEM_CADASTRO,
      ano_modelo: null,
      tipo: null,
    })),
  ];

  const modelos = custoPorModelo(notas, itens, frotaCompleta, { agora: Date.now(), dias, capexNotaIds });
  const grupoSemCadastro = modelos.find((m) => m.modelo === MODELO_SEM_CADASTRO);

  // Pra cada modelo, classifica os itens que mais pesaram e diz o que a tabela
  // (editável) sugere sobre servir entre anos. SUGERE — quem confirma é você.
  const comCategoria = modelos.map((m) => ({
    ...m,
    sem_cadastro: m.modelo === MODELO_SEM_CADASTRO,
    rotulo: m.modelo === MODELO_SEM_CADASTRO ? 'Placa fora do cadastro de veículos' : m.rotulo,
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
    // Pra a faixa de aviso: quanto e em quais placas está o gasto fora do cadastro.
    sem_cadastro: {
      placas: grupoSemCadastro?.placas.map((p) => ({ placa: p.placa, total: p.total })) ?? [],
      quantidade: grupoSemCadastro?.veiculos_com_gasto ?? 0,
      notas: grupoSemCadastro?.notas ?? 0,
      total: grupoSemCadastro?.total ?? 0,
    },
  });
});

// ---------------------------------------------------------------------------
// GET /api/custo/modelo-pecas?modelo=<normalizado>&categoria=&dias= — F5:
// preço da MESMA peça por fornecedor, dentro do modelo, respeitando o
// compativel_entre_anos (pool único vs por ano). Filtragem por modelo é em
// memória sobre o array já carregado (o item carrega o modelo) → sem IN gigante.
// ---------------------------------------------------------------------------
custoRouter.get('/modelo-pecas', async (c) => {
  const modelo = (c.req.query('modelo') ?? '').trim();
  if (!modelo) return c.json({ ok: false, erro: 'Informe o modelo.' }, 400);

  const filtros = lerFiltrosCusto(c);
  const itens = await itensFiltrados(c, { ...filtros, cnpj: undefined });
  const regras = await regrasPeca(c.env.DB);
  const pecas = compararPecasPorFornecedorNoModelo(itens, regras, { modelo });
  return c.json({ ok: true, modelo, pecas, total: pecas.length });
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

  const buscaTrocas = (c.req.query('busca') ?? '').trim();
  const achadosFiltrados = achados.filter((t) =>
    casaBusca(buscaTrocas, t.descricao, t.placa, t.categoria)
  );
  const { pagina: trocasPagina, paginacao: trocasPaginacao } = paginarLista(
    achadosFiltrados,
    c.req.query('pagina'),
    c.req.query('por_pagina')
  );

  return c.json({
    ok: true,
    dias: dentroDeDias ?? 'tudo',
    // sem corte fixo: a lista inteira, paginada (o teto de 100 escondia achado)
    trocas: trocasPagina,
    paginacao: trocasPaginacao,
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
// CRUD /api/custo/precos-acordados — Fatia 3: "combinei R$ X/un pra a peça Y".
// Casa por RAIZ do CNPJ + nome normalizado do produto; na ENTRADA da nota o
// gancho compara o preço pago e avisa no sino se furou (gerarAvisoAcordadoFurado).
// ---------------------------------------------------------------------------
interface PrecoAcordadoLinha {
  id: string;
  cnpj_raiz: string;
  descricao: string;
  nome_norm: string;
  ncm: string | null;
  numero_peca: string | null;
  preco_centavos: number;
  unidade: string | null;
  vigente_de: string | null;
  observacao: string | null;
  criado_em: string;
  atualizado_em: string;
}

/** Valida o corpo de criar/editar um preço acordado. Devolve erro ou os campos. */
function validarAcordo(
  corpo: Record<string, unknown>
): { erro: string } | {
  descricao: string;
  preco_centavos: number;
  unidade: string | null;
  ncm: string | null;
  vigente_de: string | null;
  observacao: string | null;
} {
  const descricao = String(corpo.descricao ?? '').trim();
  if (descricao.length < 2 || descricao.length > 120)
    return { erro: 'A descrição do item precisa ter de 2 a 120 letras.' };

  const preco = Number(corpo.preco_centavos);
  if (!Number.isFinite(preco) || !Number.isInteger(preco) || preco <= 0)
    return { erro: 'O preço combinado precisa ser um valor em centavos maior que zero.' };

  const unidade = corpo.unidade ? unidadeCanonica(String(corpo.unidade)) : null;
  const ncm = corpo.ncm ? String(corpo.ncm).replace(/\D/g, '') || null : null;

  let vigente_de: string | null = null;
  if (corpo.vigente_de) {
    const v = String(corpo.vigente_de).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return { erro: 'A data "vigente a partir de" precisa ser AAAA-MM-DD.' };
    vigente_de = v;
  }

  const observacao = String(corpo.observacao ?? '').trim() || null;
  return { descricao, preco_centavos: preco, unidade, ncm, vigente_de, observacao };
}

custoRouter.get('/precos-acordados', async (c) => {
  const cnpj = c.req.query('cnpj');
  let sql = `SELECT id, cnpj_raiz, descricao, nome_norm, ncm, numero_peca, preco_centavos,
                    unidade, vigente_de, observacao, criado_em, atualizado_em
               FROM precos_acordados`;
  const binds: string[] = [];
  if (cnpj) {
    sql += ' WHERE cnpj_raiz = ?';
    binds.push(raizCnpj(cnpj)); // raizCnpj já limpa e corta os 8 primeiros
  }
  sql += ' ORDER BY descricao';
  const { results } = await c.env.DB.prepare(sql).bind(...binds).all<PrecoAcordadoLinha>();
  return c.json({ ok: true, acordos: results ?? [] });
});

custoRouter.post('/precos-acordados', async (c) => {
  const corpo = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const cnpj = normalizarCnpj(corpo.cnpj);
  if (!cnpj) return c.json({ ok: false, erro: 'Informe um CNPJ de fornecedor válido.' }, 400);
  const v = validarAcordo(corpo);
  if ('erro' in v) return c.json({ ok: false, erro: v.erro }, 400);

  const id = crypto.randomUUID();
  const agora = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO precos_acordados
       (id, cnpj_raiz, descricao, nome_norm, ncm, numero_peca, preco_centavos, unidade, vigente_de, observacao, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      raizCnpj(cnpj),
      v.descricao,
      normalizarNomeProduto(v.descricao),
      v.ncm,
      extrairNumeroPeca(v.descricao),
      v.preco_centavos,
      v.unidade,
      v.vigente_de,
      v.observacao,
      agora,
      agora
    )
    .run();

  await auditar(c, 'preco_acordado_criado', { id, cnpj_raiz: raizCnpj(cnpj), descricao: v.descricao, por: quem(c) });
  return c.json({ ok: true, id }, 201);
});

custoRouter.put('/precos-acordados/:id', async (c) => {
  const id = c.req.param('id');
  const corpo = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const atual = await c.env.DB.prepare('SELECT id FROM precos_acordados WHERE id = ?')
    .bind(id)
    .first();
  if (!atual) return c.json({ ok: false, erro: 'Preço acordado não encontrado.' }, 404);

  const v = validarAcordo(corpo);
  if ('erro' in v) return c.json({ ok: false, erro: v.erro }, 400);

  await c.env.DB.prepare(
    `UPDATE precos_acordados
        SET descricao = ?, nome_norm = ?, ncm = ?, numero_peca = ?, preco_centavos = ?,
            unidade = ?, vigente_de = ?, observacao = ?, atualizado_em = ?
      WHERE id = ?`
  )
    .bind(
      v.descricao,
      normalizarNomeProduto(v.descricao),
      v.ncm,
      extrairNumeroPeca(v.descricao),
      v.preco_centavos,
      v.unidade,
      v.vigente_de,
      v.observacao,
      new Date().toISOString(),
      id
    )
    .run();

  await auditar(c, 'preco_acordado_editado', { id, descricao: v.descricao, por: quem(c) });
  return c.json({ ok: true });
});

custoRouter.delete('/precos-acordados/:id', async (c) => {
  const id = c.req.param('id');
  const atual = await c.env.DB.prepare('SELECT descricao FROM precos_acordados WHERE id = ?')
    .bind(id)
    .first<{ descricao: string }>();
  if (!atual) return c.json({ ok: false, erro: 'Preço acordado não encontrado.' }, 404);

  await c.env.DB.prepare('DELETE FROM precos_acordados WHERE id = ?').bind(id).run();
  await auditar(c, 'preco_acordado_excluido', { id, descricao: atual.descricao, por: quem(c) });
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// GET /api/custo/abc — curva ABC (80/20): onde o gasto se concentra, por
// PRODUTO (?eixo=produto, padrão) ou por FORNECEDOR (?eixo=fornecedor).
// ---------------------------------------------------------------------------
custoRouter.get('/abc', async (c) => {
  const filtros = lerFiltrosCusto(c);
  const itens = await itensFiltrados(c, filtros);
  const eixo = c.req.query('eixo') === 'fornecedor' ? 'fornecedor' : 'produto';

  const acc = new Map<string, { rotulo: string; gasto: number }>();
  for (const it of itens) {
    const gasto = it.preco > 0 && it.quantidade > 0 ? it.preco * it.quantidade : 0;
    if (gasto <= 0) continue;
    let chave: string | null;
    let rotulo: string;
    if (eixo === 'fornecedor') {
      chave = raizCnpj(it.cnpj);
      rotulo = it.fornecedor ?? chave ?? '—';
    } else {
      chave = chaveProduto(it);
      rotulo = limparNomeProduto(it.descricao) || it.descricao;
    }
    if (!chave) continue;
    const a = acc.get(chave) ?? { rotulo, gasto: 0 };
    a.gasto += gasto;
    if (rotulo) a.rotulo = rotulo; // mantém um nome legível pro grupo
    acc.set(chave, a);
  }

  const entradas = [...acc.entries()].map(([chave, a]) => ({ chave, rotulo: a.rotulo, gasto: Math.round(a.gasto) }));
  const resumo = curvaAbc(entradas);
  return c.json({ ok: true, eixo, ...resumo, itens: resumo.itens.slice(0, 200) });
});

// ---------------------------------------------------------------------------
// GET /api/custo/cpi — índice de preço da CESTA (inflação real do que você
// compra), matched-basket de Laspeyres. ?meses=12 (1..36).
// ---------------------------------------------------------------------------
custoRouter.get('/cpi', async (c) => {
  const meses = Math.min(Math.max(Number(c.req.query('meses')) || 12, 1), 36);
  const filtros = lerFiltrosCusto(c);
  const itens = await itensFiltrados(c, filtros);
  const resumo = indiceCestaCpi(itens, { agora: Date.now(), meses });
  return c.json({ ok: true, meses, ...resumo });
});

// ---------------------------------------------------------------------------
// GET /api/custo/cubo — cruza dois eixos (fornecedor × categoria × veículo).
// ?linha=categoria&coluna=fornecedor (padrão).
// ---------------------------------------------------------------------------
const EIXOS_CUBO: EixoCubo[] = ['fornecedor', 'categoria', 'modelo'];
custoRouter.get('/cubo', async (c) => {
  const filtros = lerFiltrosCusto(c);
  const itens = await itensFiltrados(c, filtros);
  const linha = (EIXOS_CUBO.includes(c.req.query('linha') as EixoCubo) ? c.req.query('linha') : 'categoria') as EixoCubo;
  let coluna = (EIXOS_CUBO.includes(c.req.query('coluna') as EixoCubo) ? c.req.query('coluna') : 'fornecedor') as EixoCubo;
  if (coluna === linha) coluna = EIXOS_CUBO.find((e) => e !== linha)!; // eixos iguais não fazem cubo
  const resumo = spendCube(itens, linha, coluna);
  return c.json({ ok: true, ...resumo, linhas: resumo.linhas.slice(0, 60) });
});

// ---------------------------------------------------------------------------
// GET /api/custo/consolidacao — onde a compra está pulverizada e quanto dá pra
// economizar juntando no mais barato, por categoria.
// ---------------------------------------------------------------------------
custoRouter.get('/consolidacao', async (c) => {
  const filtros = lerFiltrosCusto(c);
  const itens = await itensFiltrados(c, filtros);
  const categorias = consolidacaoFornecedor(itens);
  return c.json({
    ok: true,
    categorias,
    economia_total: categorias.reduce((s, x) => s + x.economia_anual, 0),
  });
});

// ---------------------------------------------------------------------------
// GET /api/custo/benford — Fatia 6: distribuição do 1º dígito dos valores das
// notas contra a Lei de Benford (geral + por fornecedor com amostra grande).
// Só APONTA "vale conferir" — Benford é indício, nunca prova.
// ---------------------------------------------------------------------------
custoRouter.get('/benford', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT valor, emitente_cnpj, emitente_nome
       FROM notas
      WHERE status != 'recusada' AND descartada = 0 AND valor IS NOT NULL AND valor > 0`
  ).all<{ valor: number; emitente_cnpj: string | null; emitente_nome: string | null }>();

  const todos = (results ?? []).map((r) => r.valor);
  const geral = analisarBenford(todos);

  // Por fornecedor (raiz), só quem tem amostra suficiente pra Benford dizer algo.
  const porForn = new Map<string, { nome: string; valores: number[] }>();
  for (const r of results ?? []) {
    const raiz = raizCnpj(r.emitente_cnpj) || '—';
    const a = porForn.get(raiz) ?? { nome: r.emitente_nome ?? raiz, valores: [] };
    a.valores.push(r.valor);
    if (r.emitente_nome) a.nome = r.emitente_nome;
    porForn.set(raiz, a);
  }

  const fornecedores = [...porForn.entries()]
    .map(([raiz, a]) => {
      const b = analisarBenford(a.valores);
      return b ? { raiz, fornecedor: a.nome, ...b } : null;
    })
    .filter((x): x is { raiz: string; fornecedor: string } & ResultadoBenford => x != null)
    // Os que mais fogem da curva primeiro.
    .sort((x, y) => y.mad - x.mad);

  return c.json({
    ok: true,
    min_amostra: MIN_AMOSTRA_BENFORD,
    geral,
    fornecedores,
    suspeitos: fornecedores.filter((f) => f.suspeito).length,
  });
});

// ---------------------------------------------------------------------------
// Fatia 5 — ROI: marcar "agi neste achado" (auditoria) + funil do mês.
// ---------------------------------------------------------------------------
// POST /api/custo/acionar — registra que o Guilherme AGIU numa recomendação.
custoRouter.post('/acionar', async (c) => {
  const corpo = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const descricao = String(corpo.descricao ?? '').trim();
  if (descricao.length < 2) return c.json({ ok: false, erro: 'Faltou a descrição do achado.' }, 400);
  const economia = Number(corpo.economia_estimada);
  const economia_estimada = Number.isFinite(economia) && economia > 0 ? Math.round(economia) : 0;

  await auditar(c, 'achado_custo_acionado', {
    chave: corpo.chave ? String(corpo.chave) : null,
    descricao: descricao.slice(0, 200),
    fornecedor: corpo.fornecedor ? String(corpo.fornecedor).slice(0, 120) : null,
    origem: corpo.origem ? String(corpo.origem).slice(0, 40) : null,
    economia_estimada,
    por: quem(c),
  });
  return c.json({ ok: true }, 201);
});

// GET /api/custo/roi — funil "apontado → agido" por mês (últimos ?meses=12).
custoRouter.get('/roi', async (c) => {
  const meses = Math.min(Math.max(Number(c.req.query('meses')) || 12, 1), 36);
  const { results } = await c.env.DB.prepare(
    `SELECT strftime('%Y-%m', criado_em, '-3 hours') AS mes,
            COUNT(*) AS acoes,
            COALESCE(SUM(CAST(json_extract(detalhes, '$.economia_estimada') AS INTEGER)), 0) AS economia
       FROM eventos_auditoria
      WHERE tipo_evento = 'achado_custo_acionado'
      GROUP BY mes
      ORDER BY mes`
  ).all<{ mes: string; acoes: number; economia: number }>();

  // Esqueleto dos últimos N meses (fuso BR), preenchendo com os agregados.
  const fim = new Date(Date.now() - 3 * 60 * 60 * 1000);
  const chaves: string[] = [];
  for (let i = meses - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(fim.getUTCFullYear(), fim.getUTCMonth() - i, 1));
    chaves.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  const porMes = new Map((results ?? []).map((r) => [r.mes, r]));
  const serie = chaves.map((mes) => ({
    mes,
    acoes: porMes.get(mes)?.acoes ?? 0,
    economia: porMes.get(mes)?.economia ?? 0,
  }));

  const total_acoes = (results ?? []).reduce((s, r) => s + r.acoes, 0);
  const total_economia = (results ?? []).reduce((s, r) => s + r.economia, 0);
  return c.json({ ok: true, meses, serie, total_acoes, total_economia });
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

// ---------------------------------------------------------------------------
// GET /api/custo/alertas — o SINO da área de Custo. Consolida, ao vivo, os dois
// tipos de achado que valem ação: item que SUBIU de preço (impacto anual acima
// do limiar) e item que dá pra comprar mais barato em outro fornecedor (economia
// anual acima do limiar). Reusa os panoramas — é um atalho pro que mais urge nas
// lentes "Subiu" e "Onde economizar", num lugar só, sem precisar abrir a área.
// ---------------------------------------------------------------------------
const LIMIAR_ALERTA_ANUAL = 50000; // R$ 500/ano projetado

custoRouter.get('/alertas', async (c) => {
  const itens = await carregarItensHistorico(c.env.DB);

  const subiu = panoramaMovimento(itens)
    .filter((l) => l.estado === 'subiu' && l.impacto_anual >= LIMIAR_ALERTA_ANUAL)
    .slice(0, 30)
    .map((l) => ({
      chave: l.chave,
      descricao: l.descricao,
      fornecedor: l.fornecedor,
      variacao_pct: l.variacao_pct,
      valor_anual: l.impacto_anual,
      ultima_compra: l.ultima_compra,
    }));

  const economia = panoramaProdutos(itens)
    .filter(
      (l) => l.estado === 'oportunidade' && !l.suspeita_item_diferente && l.economia_anual >= LIMIAR_ALERTA_ANUAL
    )
    .slice(0, 30)
    .map((l) => ({
      chave: l.chave,
      descricao: l.descricao,
      economia_pct: l.economia_pct,
      valor_anual: l.economia_anual,
      mais_barato: l.mais_barato.fornecedor,
    }));

  return c.json({
    ok: true,
    total: subiu.length + economia.length,
    subiu,
    economia,
    limiar_anual: LIMIAR_ALERTA_ANUAL,
  });
});

// ---------------------------------------------------------------------------
// GET /api/custo/gasto-categoria?dias=90|365|tudo — "onde meu dinheiro está
// indo": gasto por CATEGORIA DE PEÇA no período (por emissão) + variação vs o
// período anterior. Cobre só o itemizado (NF-e); o gasto com SERVIÇO (NFS-e,
// que não tem peça) vem por fora pra a conta fechar e a tela não mentir.
// ---------------------------------------------------------------------------
custoRouter.get('/gasto-categoria', async (c) => {
  const diasParam = c.req.query('dias');
  const dias = diasParam === 'tudo' ? null : Math.min(Math.max(Number(diasParam) || 365, 1), 3650);

  const itens = await carregarItensHistorico(c.env.DB);
  const regras = await regrasPeca(c.env.DB);
  const agora = Date.now();
  const gasto = gastoPorCategoria(itens, regras, { agora, dias });

  // Gasto com SERVIÇO (NFS-e) e com NF-e sem itemização (PDF): fica de fora da
  // soma por peça, mas o dono precisa saber que existe. Usa o valor LÍQUIDO da
  // nota (o canônico) e a data de emissão, igual às lentes.
  const { results: notas } = await c.env.DB.prepare(
    `SELECT n.valor, n.criada_em, n.data_emissao, n.tipo,
            (SELECT COUNT(*) FROM nota_itens i WHERE i.nota_id = n.id) AS n_itens
       FROM notas n
      WHERE n.descartada = 0 AND n.status != 'recusada'`
  ).all<{
    valor: number | null;
    criada_em: string;
    data_emissao: string | null;
    tipo: string;
    n_itens: number;
  }>();

  const janela = dias != null ? dias * 24 * 60 * 60 * 1000 : null;
  const inicioAtual = janela != null ? agora - janela : -Infinity;
  let servico = 0;
  let servico_notas = 0;
  for (const n of notas ?? []) {
    if (n.n_itens > 0) continue; // itemizada já entrou por peça
    if (!(n.valor && n.valor > 0)) continue;
    const t = Date.parse(dataDaCompra(n.data_emissao, n.criada_em));
    if (Number.isNaN(t) || t < inicioAtual || t > agora) continue;
    servico += n.valor;
    servico_notas += 1;
  }

  return c.json({
    ok: true,
    dias: dias ?? 'tudo',
    categorias: gasto.categorias,
    total_pecas: gasto.total,
    total_pecas_anterior: gasto.total_anterior,
    variacao_pct:
      gasto.total_anterior > 0 ? Math.round((gasto.total / gasto.total_anterior - 1) * 100) : null,
    servico: { total: Math.round(servico), notas: servico_notas },
    // Aquisição de veículo (capex) à parte — não é gasto de operação.
    capex: gasto.capex,
  });
});

// ---------------------------------------------------------------------------
// GET /api/custo/itens-categorizar — itens canônicos com a categoria CONFIRMADA
// e a SUGERIDA (por palavra-chave), pra a tela "confirmar em lote". `modo`:
// nao_confirmados (padrão) | todos. Busca por nome/NCM. Paginado.
// ---------------------------------------------------------------------------
custoRouter.get('/itens-categorizar', async (c) => {
  const regras = await regrasPeca(c.env.DB);
  const busca = (c.req.query('busca') ?? '').trim();
  const modo = c.req.query('modo') === 'todos' ? 'todos' : 'nao_confirmados';

  const { results } = await c.env.DB.prepare(
    `SELECT c.id, c.nome, c.ncm, c.unidade_canonica AS unidade, c.categoria_peca,
            (SELECT COUNT(*) FROM nota_itens i WHERE i.item_canonico_id = c.id) AS n_itens,
            (SELECT COUNT(DISTINCT i.emitente_cnpj) FROM nota_itens i WHERE i.item_canonico_id = c.id) AS n_fornecedores
       FROM itens_canonicos c`
  ).all<{
    id: string;
    nome: string;
    ncm: string | null;
    unidade: string | null;
    categoria_peca: string | null;
    n_itens: number;
    n_fornecedores: number;
  }>();

  const enriquecidos = (results ?? []).map((r) => ({
    ...r,
    categoria_confirmada: r.categoria_peca,
    categoria_sugerida: r.categoria_peca ? null : classificarPeca(r.nome, regras),
  }));

  const filtrados = enriquecidos
    .filter((r) => (modo === 'todos' ? true : !r.categoria_confirmada))
    .filter((r) => casaBusca(busca, r.nome, r.ncm));

  // Prioriza quem dá pra comparar (aparece em 2+ fornecedores) e tem mais compras
  // — categorizar esses primeiro é o que mais mexe nas lentes.
  filtrados.sort(
    (a, b) => b.n_fornecedores - a.n_fornecedores || b.n_itens - a.n_itens || a.nome.localeCompare(b.nome)
  );

  const { pagina, paginacao } = paginarLista(
    filtrados,
    c.req.query('pagina'),
    c.req.query('por_pagina')
  );

  const contadores = {
    total: enriquecidos.length,
    confirmados: enriquecidos.filter((r) => r.categoria_confirmada).length,
    sugeridos: enriquecidos.filter((r) => !r.categoria_confirmada && r.categoria_sugerida).length,
    sem_sugestao: enriquecidos.filter((r) => !r.categoria_confirmada && !r.categoria_sugerida).length,
  };

  return c.json({ ok: true, itens: pagina, paginacao, contadores, modo });
});

// ---------------------------------------------------------------------------
// POST /api/custo/sugerir-categorias-ia — a IA lê as descrições sem categoria e
// propõe uma categoria da tabela pra cada. NÃO grava nada: devolve o palpite pra
// o preview de "Categorizar em lote" (a pessoa revisa e confirma). Corpo:
// {ids?: string[]} — se vier, categoriza SÓ esses (os visíveis na tela); senão,
// pega os não confirmados sem sugestão por palavra-chave (os que mais precisam).
// ---------------------------------------------------------------------------
custoRouter.post('/sugerir-categorias-ia', async (c) => {
  if (!c.env.ANTHROPIC_API_KEY) {
    return c.json({ ok: false, erro: 'IA não configurada neste ambiente.' }, 503);
  }
  const corpo = (await c.req.json().catch(() => ({}))) as { ids?: unknown };
  const idsPedidos = Array.isArray(corpo.ids)
    ? corpo.ids.filter((x): x is string => typeof x === 'string')
    : null;

  const regras = await regrasPeca(c.env.DB);
  const { results } = await c.env.DB.prepare(
    `SELECT c.id, c.nome, c.ncm, c.categoria_peca FROM itens_canonicos c`
  ).all<{ id: string; nome: string; ncm: string | null; categoria_peca: string | null }>();

  // Alvo: só quem AINDA não tem categoria confirmada. Se a tela mandou ids,
  // respeita a seleção; senão, prioriza quem o palpite por palavra-chave não
  // pegou (é onde a IA agrega mais).
  const setPedidos = idsPedidos ? new Set(idsPedidos) : null;
  const alvo = (results ?? [])
    .filter((r) => !r.categoria_peca)
    .filter((r) => (setPedidos ? setPedidos.has(r.id) : !classificarPeca(r.nome, regras)))
    .map((r) => ({ id: r.id, descricao: r.nome, ncm: r.ncm }));

  if (alvo.length === 0) {
    return c.json({ ok: true, sugestoes: {}, analisados: 0 });
  }
  // Teto de segurança pra não disparar uma conta grande de IA sem querer.
  const limitado = alvo.slice(0, 300);

  const categorias = regras.map((r) => r.categoria);
  const mapa = await sugerirCategoriasComIa(limitado, categorias, c.env.ANTHROPIC_API_KEY);

  const sugestoes: Record<string, string> = {};
  for (const [id, cat] of mapa) sugestoes[id] = cat;

  await auditar(c, 'sugerir_categorias_ia', {
    analisados: limitado.length,
    sugeridos: mapa.size,
    por: quem(c),
  });
  return c.json({ ok: true, sugestoes, analisados: limitado.length });
});

// ---------------------------------------------------------------------------
// PUT /api/custo/itens-categoria-lote — confirma/define a categoria de VÁRIOS
// itens de uma vez (o "confirmar todas as visíveis" da tela). Cada entrada:
// {id, categoria} — categoria null LIMPA. Valida cada categoria contra a tabela.
// ---------------------------------------------------------------------------
custoRouter.put('/itens-categoria-lote', async (c) => {
  const corpo = (await c.req.json().catch(() => ({}))) as {
    itens?: Array<{ id?: unknown; categoria?: unknown }>;
  };
  const entradas = Array.isArray(corpo.itens) ? corpo.itens : [];
  if (entradas.length === 0) return c.json({ ok: false, erro: 'Nada pra confirmar.' }, 400);
  if (entradas.length > 500) return c.json({ ok: false, erro: 'Muitos itens de uma vez (máx. 500).' }, 400);

  // Categorias válidas (uma consulta), pra recusar nome inexistente.
  const { results: cats } = await c.env.DB.prepare('SELECT categoria FROM categorias_peca').all<{
    categoria: string;
  }>();
  const validas = new Set((cats ?? []).map((x) => x.categoria.toLowerCase()));

  const agora = new Date().toISOString();
  const stmts = [];
  const aplicados: Array<{ id: string; categoria: string | null }> = [];
  for (const e of entradas) {
    const id = typeof e.id === 'string' ? e.id : '';
    if (!id) continue;
    const categoria = e.categoria == null ? null : String(e.categoria).trim().toLowerCase();
    if (categoria && !validas.has(categoria)) {
      return c.json({ ok: false, erro: `Categoria "${categoria}" não existe na tabela.` }, 400);
    }
    stmts.push(
      c.env.DB.prepare('UPDATE itens_canonicos SET categoria_peca = ?, atualizado_em = ? WHERE id = ?').bind(
        categoria,
        agora,
        id
      )
    );
    aplicados.push({ id, categoria });
  }
  if (stmts.length === 0) return c.json({ ok: false, erro: 'Nada pra confirmar.' }, 400);

  await c.env.DB.batch(stmts);
  await auditar(c, 'itens_categoria_lote', { quantidade: aplicados.length, por: quem(c) });
  return c.json({ ok: true, confirmados: aplicados.length });
});

// ---------------------------------------------------------------------------
// GET /api/custo/sugestoes-juncao — prováveis pares de itens canônicos que são
// a MESMA peça mas ficaram separados (o automático é conservador). Só aponta;
// juntar de verdade é POST /api/canonicos/merge, com a pessoa confirmando.
// ---------------------------------------------------------------------------
custoRouter.get('/sugestoes-juncao', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT c.id, c.nome, c.ncm, c.unidade_canonica AS unidade
       FROM itens_canonicos c`
  ).all<{ id: string; nome: string; ncm: string | null; unidade: string | null }>();

  const ids = (results ?? []).map((r) => r.id);
  // Fornecedores e nº de compras por canônico (uma viagem só).
  const fornecedoresPorId = new Map<string, Set<string>>();
  const comprasPorId = new Map<string, number>();
  if (ids.length > 0) {
    const { results: agg } = await c.env.DB.prepare(
      `SELECT item_canonico_id AS id, emitente_cnpj AS cnpj, COUNT(*) AS n
         FROM nota_itens
        WHERE item_canonico_id IS NOT NULL
        GROUP BY item_canonico_id, emitente_cnpj`
    ).all<{ id: string; cnpj: string | null; n: number }>();
    for (const r of agg ?? []) {
      if (r.cnpj) {
        const s = fornecedoresPorId.get(r.id) ?? new Set<string>();
        s.add(r.cnpj);
        fornecedoresPorId.set(r.id, s);
      }
      comprasPorId.set(r.id, (comprasPorId.get(r.id) ?? 0) + r.n);
    }
  }

  const canonicos: CanonicoParaJuntar[] = (results ?? []).map((r) => ({
    id: r.id,
    nome: r.nome,
    ncm: r.ncm,
    unidade: r.unidade,
    fornecedores: [...(fornecedoresPorId.get(r.id) ?? [])],
    compras: comprasPorId.get(r.id) ?? 0,
  }));

  const todas = sugerirJuncoes(canonicos);
  const confianca = c.req.query('confianca');
  const filtradas = confianca === 'alta' ? todas.filter((s) => s.confianca === 'alta') : todas;

  const { pagina, paginacao } = paginarLista(
    filtradas,
    c.req.query('pagina'),
    c.req.query('por_pagina')
  );

  return c.json({
    ok: true,
    sugestoes: pagina,
    paginacao,
    contadores: {
      total: todas.length,
      alta: todas.filter((s) => s.confianca === 'alta').length,
      media: todas.filter((s) => s.confianca === 'media').length,
    },
  });
});

export default custoRouter;
