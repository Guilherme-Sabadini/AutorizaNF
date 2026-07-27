// Leitura do histórico de custo (a ponte entre o banco e o motor PURO do
// custo.ts). Fica separado porque três rotas precisam exatamente da mesma
// coisa: o painel (notas.ts) e o módulo de relatórios (routes/custo.ts).
//
// REGRA DE OURO do projeto (D1 nos EUA, ~120ms por viagem): uma consulta só,
// tudo derivado em memória depois.
import {
  avaliarItemNaEntrada,
  avaliarPrecosAcordados,
  classificarPeca,
  limparNomeProduto,
  modeloEfetivo,
  precoUnitarioCentavos,
  raizCnpj,
  unidadeCanonica,
  type AchadoCusto,
  type CompraDePeca,
  type FuroAcordado,
  type ItemHistorico,
  type PrecoAcordado,
  type RegraCategoriaPeca,
} from './custo.ts';

/** Uma linha crua da nota_itens + dados da nota/canônico/veículo (JOINs). */
interface LinhaItem {
  nota_id: string;
  item_canonico_id: string | null;
  emitente_cnpj: string | null;
  ncm: string | null;
  codigo: string | null;
  descricao: string;
  descricao_base: string | null;
  unidade: string | null;
  quantidade_e4: number | null;
  valor_unitario_e6: number | null;
  // Trio TRIBUTÁVEL (0055): a unidade mais granular do XML. Quando existe,
  // vence o comercial na comparação — "R$ 240 a CX de 12" vira "R$ 20 a UN".
  unidade_trib: string | null;
  quantidade_trib_e4: number | null;
  valor_unitario_trib_e6: number | null;
  valor_total: number | null;
  criada_em: string;
  data_emissao: string | null;
  emitente_nome: string | null;
  // Enriquecimento (Fatia 2): origem, veículo/modelo e categoria confirmada.
  uf_emitente: string | null;
  /** Município do emitente (0060) — a base do "mesma cidade" das oportunidades. */
  emitente_cmun: string | null;
  emitente_municipio: string | null;
  placa: string | null;
  /** JSON array de placas da nota (0021) — pra resolver o modelo quando a nota
   * tem 2+ placas (o JOIN por n.placa só enxerga a primeira). */
  placas: string | null;
  status: string | null;
  categoria_peca: string | null;
  marca_modelo: string | null;
  /** Nome canônico do modelo (0058) — null = derivar de marca_modelo. */
  modelo_canonico: string | null;
  ano_modelo: number | null;
  /** Quantas chaves automáticas apontam pro mesmo canônico: 2+ = alguém fundiu. */
  chaves_do_canonico: number | null;
}

/**
 * SELECT único do histórico de itens (usado pelo painel e pelos relatórios).
 * FICAM DE FORA, NA FONTE (pra TODA lente contar a mesma coisa):
 *  - NOTA DESCARTADA (fornecedor filtrado, lançamento errado): saiu da fila.
 *  - NOTA RECUSADA: a compra foi rejeitada — decisão do dono (23/07/2026) de que
 *    recusada não pesa em preço nem em gasto. Antes, algumas lentes (alertas,
 *    gasto por categoria, por veículo/modelo, painel) incluíam recusada e outras
 *    não, então os totais não batiam. Excluir aqui reconcilia tudo de uma vez.
 */
export const SQL_ITENS_HISTORICO = `
  SELECT i.nota_id, i.item_canonico_id, i.emitente_cnpj, i.ncm, i.codigo,
         i.descricao, i.descricao_base, i.unidade, i.quantidade_e4,
         i.valor_unitario_e6, i.unidade_trib, i.quantidade_trib_e4,
         i.valor_unitario_trib_e6, i.valor_total, i.criada_em,
         n.data_emissao, n.emitente_nome,
         n.uf_emitente, n.emitente_cmun, n.emitente_municipio, n.placa, n.placas, n.status,
         c.categoria_peca,
         v.marca_modelo, v.modelo_canonico, v.ano_modelo,
         k.chaves AS chaves_do_canonico
    FROM nota_itens i
    JOIN notas n ON n.id = i.nota_id
    LEFT JOIN itens_canonicos c ON c.id = i.item_canonico_id
    LEFT JOIN veiculos v ON v.placa = n.placa
    LEFT JOIN (SELECT item_canonico_id, COUNT(*) AS chaves
                 FROM item_canonico_chave
                WHERE chave NOT LIKE 'g:%'  -- chave GTIN (0055) não é fusão manual
                GROUP BY item_canonico_id) k
           ON k.item_canonico_id = i.item_canonico_id
   WHERE n.descartada = 0 AND n.status != 'recusada'`;

/**
 * QUANDO a compra aconteceu — a data de EMISSÃO da nota, não a de cadastro.
 *
 * ⚠️ Decisão do Guilherme (23/07/2026). Até aqui todo o custo usava `criada_em`
 * (quando a nota foi IMPORTADA). Como as notas entram em lotes, isso: (a) jogava
 * nota de junho no mês de julho no gráfico; (b) fazia a "última compra" da série
 * de preço ser a última IMPORTADA, não a mais recente; (c) inventava intervalos
 * no "trocou antes da hora". Cai pro cadastro só quando não há emissão (NFS-e
 * digitada à mão), e nunca aceita data de emissão FUTURA (erro de digitação
 * jogaria o item pro fim da série pra sempre).
 */
export function dataDaCompra(dataEmissao: string | null, criadaEm: string): string {
  const bruta = (dataEmissao ?? '').trim();
  if (!bruta) return criadaEm;
  const t = Date.parse(bruta.length === 10 ? `${bruta}T12:00:00Z` : bruta);
  if (Number.isNaN(t)) return criadaEm;
  const cadastro = Date.parse(criadaEm);
  // Emissão depois do cadastro (+1 dia de folga pro fuso) é dado errado.
  if (!Number.isNaN(cadastro) && t > cadastro + 24 * 60 * 60 * 1000) return criadaEm;
  return bruta;
}

/**
 * Preço unitário/quantidade EFETIVOS de uma linha de item: usa o trio
 * TRIBUTÁVEL quando o XML trouxe (0055) — é a unidade mais granular, e a
 * SEFAZ garante que os dois lados batem (qCom×vUnCom = qTrib×vUnTrib), então
 * "R$ 240 a caixa de 12" e "R$ 22 a unidade" viram R$ 20 vs R$ 22,
 * comparáveis. Linha antiga (colunas nulas) cai no comercial, como antes.
 * É O ÚNICO lugar que decide essa preferência — histórico das lentes e
 * avaliadores de entrada usam a mesma base.
 */
export function precoEQuantidadeEfetivos(l: {
  quantidade_e4: number | null;
  valor_unitario_e6: number | null;
  valor_total: number | null;
  unidade_trib?: string | null;
  quantidade_trib_e4?: number | null;
  valor_unitario_trib_e6?: number | null;
}): { preco: number | null; quantidade: number; unidade: string | null } {
  const temTrib =
    l.unidade_trib != null && l.quantidade_trib_e4 != null && l.quantidade_trib_e4 > 0;
  const qE4 = temTrib ? (l.quantidade_trib_e4 ?? null) : l.quantidade_e4;
  const preco = temTrib
    ? precoUnitarioCentavos(l.valor_total, l.quantidade_trib_e4 ?? null, l.valor_unitario_trib_e6 ?? null)
    : precoUnitarioCentavos(l.valor_total, l.quantidade_e4, l.valor_unitario_e6);
  return {
    preco,
    quantidade: qE4 != null && qE4 > 0 ? qE4 / 10000 : 0,
    unidade: temTrib ? (l.unidade_trib ?? null) : null,
  };
}

/** Frota resumida pra resolver modelo/ano: placa canônica → modelo NORMALIZADO. */
export type FrotaModelo = Map<string, { modelo: string | null; ano: number | null }>;

/** Monta o mapa da frota a partir das linhas cruas de `veiculos`. */
export function frotaParaModelo(
  rows: Array<{
    placa: string;
    marca_modelo: string | null;
    modelo_canonico?: string | null;
    ano_modelo: number | null;
  }>,
): FrotaModelo {
  const mapa: FrotaModelo = new Map();
  for (const r of rows) {
    mapa.set((r.placa ?? '').trim().toUpperCase(), {
      modelo: modeloEfetivo(r.modelo_canonico, r.marca_modelo) || null,
      ano: r.ano_modelo ?? null,
    });
  }
  return mapa;
}

/**
 * Resolve modelo/ano de uma linha respeitando MULTI-PLACA (conserto da reforma
 * Fase 1). Antes, nota com 2+ placas ganhava o modelo da PRIMEIRA placa (o JOIN
 * usa n.placa) — atribuição chutada. Regra honesta:
 *  - 1 placa: o que o JOIN trouxe (comportamento de sempre);
 *  - 2+ placas, TODAS do mesmo modelo (ex.: duas carretas iguais): o modelo
 *    vale — e o ano só vale se for o mesmo em todas;
 *  - 2+ placas de modelos diferentes (cavalo + carreta): modelo/ano = null —
 *    não dá pra saber qual veículo recebeu a peça, e chutar seria mentir.
 * Sem o mapa da frota (chamador antigo), mantém o comportamento do JOIN.
 */
function modeloDaLinha(
  l: Pick<LinhaItem, 'placas' | 'marca_modelo' | 'modelo_canonico' | 'ano_modelo'>,
  frota?: FrotaModelo,
): { modelo: string | null; ano: number | null } {
  const doJoin = {
    modelo: modeloEfetivo(l.modelo_canonico, l.marca_modelo) || null,
    ano: l.ano_modelo ?? null,
  };
  if (!frota || !l.placas) return doJoin;
  let lista: string[] = [];
  try {
    const arr = JSON.parse(l.placas);
    if (Array.isArray(arr)) lista = arr.filter((x): x is string => typeof x === 'string');
  } catch {
    return doJoin; // JSON quebrado: segue o JOIN, como sempre
  }
  if (lista.length <= 1) return doJoin;
  const infos = lista.map((p) => frota.get(p.trim().toUpperCase()));
  if (infos.some((i) => !i || !i.modelo)) return { modelo: null, ano: null };
  const modelos = new Set(infos.map((i) => i!.modelo));
  if (modelos.size !== 1) return { modelo: null, ano: null };
  const anos = new Set(infos.map((i) => i!.ano));
  return { modelo: infos[0]!.modelo, ano: anos.size === 1 ? (infos[0]!.ano ?? null) : null };
}

/**
 * Deriva as linhas cruas em `ItemHistorico` (preço unitário efetivo, nome
 * limpo, unidade canônica). Descarta o que não dá pra precificar — nunca
 * comparar em cima de preço inventado. Com o mapa da frota, resolve o modelo
 * de nota multi-placa com honestidade (ver `modeloDaLinha`).
 */
export function derivarItens(linhas: LinhaItem[], frota?: FrotaModelo): ItemHistorico[] {
  const itens: ItemHistorico[] = [];
  for (const l of linhas) {
    const efetivo = precoEQuantidadeEfetivos(l);
    const preco = efetivo.preco;
    if (preco == null || !(preco > 0)) continue;
    const mv = modeloDaLinha(l, frota);
    itens.push({
      cnpj: l.emitente_cnpj,
      fornecedor: l.emitente_nome,
      canonico_id: l.item_canonico_id,
      nota_id: l.nota_id,
      ncm: l.ncm,
      codigo: l.codigo,
      descricao: limparNomeProduto(l.descricao_base ?? l.descricao),
      unidade: unidadeCanonica(efetivo.unidade ?? l.unidade),
      quantidade: efetivo.quantidade,
      preco,
      data: dataDaCompra(l.data_emissao, l.criada_em),
      uf: l.uf_emitente,
      cmun: l.emitente_cmun,
      municipio: l.emitente_municipio,
      placa: l.placa,
      status: l.status,
      modelo: mv.modelo,
      ano: mv.ano,
      categoria_confirmada: l.categoria_peca,
      // Duas chaves automáticas no mesmo canônico só acontece por MERGE manual.
      identidade_confirmada: (l.chaves_do_canonico ?? 0) > 1,
    });
  }
  return itens;
}

/** SELECT da frota resumida (par do SQL_ITENS_HISTORICO — mesmo batch). */
export const SQL_FROTA_MODELO = 'SELECT placa, marca_modelo, modelo_canonico, ano_modelo FROM veiculos';

/** Carrega TODO o histórico de itens já derivado (um batch ao banco: itens + frota). */
export async function carregarItensHistorico(db: D1Database): Promise<ItemHistorico[]> {
  const [itensRes, frotaRes] = await db.batch<Record<string, unknown>>([
    db.prepare(SQL_ITENS_HISTORICO),
    db.prepare(SQL_FROTA_MODELO),
  ]);
  const frota = frotaParaModelo(
    (frotaRes.results ?? []) as unknown as Array<{
      placa: string;
      marca_modelo: string | null;
      ano_modelo: number | null;
    }>,
  );
  return derivarItens((itensRes.results ?? []) as unknown as LinhaItem[], frota);
}

/** Uma categoria de peça como está no banco (tabela editável, migration 0047). */
export interface CategoriaPeca {
  id: string;
  categoria: string;
  palavras_chave: string;
  compativel_entre_anos: number;
  essencial: number;
  intervalo_dias: number | null;
  /** Prazo de garantia em dias (0057). null = sem controle de garantia. */
  garantia_dias?: number | null;
  observacao: string | null;
}

/**
 * Carrega as compras de PEÇA ESSENCIAL já ligadas a uma placa (Etapa 9). É a
 * entrada do `trocasPrecipitadas`. Duas decisões conservadoras aqui:
 *
 *  1. **Só nota de UMA placa.** Nota com duas placas não diz QUAL caminhão
 *     recebeu o filtro — acusar "trocou antes da hora" em cima de um chute
 *     seria acusar no escuro (regra da casa).
 *  2. **Só peça essencial com intervalo configurado.** A categoria vem
 *     CONFIRMADA no item canônico; se não houver, cai na sugestão por
 *     palavra-chave e o achado sai marcado como "não confirmado" pra a tela
 *     avisar que é sugestão.
 */
export async function carregarComprasDePeca(db: D1Database): Promise<CompraDePeca[]> {
  const [itensRes, categoriasRes] = await db.batch<Record<string, unknown>>([
    db.prepare(
      `SELECT i.nota_id, i.item_canonico_id, i.descricao, i.descricao_base, i.ncm, i.unidade,
              i.valor_total, i.criada_em, n.data_emissao,
              n.placa, n.placas, n.numero,
              c.nome AS canonico_nome, c.categoria_peca
         FROM nota_itens i
         JOIN notas n ON n.id = i.nota_id
         LEFT JOIN itens_canonicos c ON c.id = i.item_canonico_id
        WHERE n.status != 'recusada'
          AND n.descartada = 0
          AND n.placa IS NOT NULL AND n.placa != ''`
    ),
    db.prepare(
      'SELECT id, categoria, palavras_chave, compativel_entre_anos, essencial, intervalo_dias, garantia_dias, observacao FROM categorias_peca'
    ),
  ]);

  const categorias = (categoriasRes.results ?? []) as unknown as CategoriaPeca[];
  const regras = categorias.map(regraDaCategoria);
  const porNome = new Map(categorias.map((c) => [c.categoria.toLowerCase(), c]));

  const compras: CompraDePeca[] = [];
  for (const l of (itensRes.results ?? []) as unknown as Array<{
    nota_id: string;
    item_canonico_id: string | null;
    descricao: string;
    descricao_base: string | null;
    ncm: string | null;
    valor_total: number | null;
    criada_em: string;
    data_emissao: string | null;
    placa: string | null;
    placas: string | null;
    numero: string | null;
    canonico_nome: string | null;
    categoria_peca: string | null;
  }>) {
    // Regra 1: nota com mais de uma placa fica de fora (não dá pra saber qual).
    if (l.placas) {
      try {
        const lista = JSON.parse(l.placas);
        if (Array.isArray(lista) && lista.length > 1) continue;
      } catch {
        // JSON quebrado: segue com a coluna placa
      }
    }
    const placa = (l.placa ?? '').trim().toUpperCase();
    if (!placa) continue;

    const nome = limparNomeProduto(l.canonico_nome ?? l.descricao_base ?? l.descricao);
    const confirmada = !!l.categoria_peca;
    const categoria = (l.categoria_peca ?? classificarPeca(nome, regras) ?? '').toLowerCase();
    if (!categoria) continue;

    const cfg = porNome.get(categoria);
    // Regra 2: peça essencial com intervalo (troca precipitada) OU categoria
    // com prazo de GARANTIA (0057) — cada motor filtra o que lhe interessa.
    const temIntervalo = !!cfg && cfg.essencial === 1 && !!cfg.intervalo_dias && cfg.intervalo_dias > 0;
    const temGarantia = !!cfg && (cfg.garantia_dias ?? 0) > 0;
    if (!cfg || (!temIntervalo && !temGarantia)) continue;

    compras.push({
      placa,
      produto: l.item_canonico_id ? `c:${l.item_canonico_id}` : `n:${l.ncm ?? ''}|${nome}`,
      descricao: nome,
      categoria: cfg.categoria,
      intervalo_dias: temIntervalo ? cfg.intervalo_dias! : 0,
      garantia_dias: temGarantia ? cfg.garantia_dias : null,
      categoria_confirmada: confirmada,
      nota_id: l.nota_id,
      numero: l.numero,
      // Intervalo entre trocas medido pela EMISSÃO — com a data de cadastro,
      // duas notas do mesmo lote de importação viravam "trocou 2 dias depois".
      data: dataDaCompra(l.data_emissao, l.criada_em),
      valor: l.valor_total ?? 0,
    });
  }
  return compras;
}

/**
 * Roda a TRÍADE do custo (preço justo, excesso, custo futuro, contestação) em
 * cada item de UMA nota contra o histórico do MESMO produto (emitente_cnpj +
 * código) na nota_itens — a mesma lógica do painel `GET /:id/custo`, extraída
 * aqui pra ser reusada também no gancho de entrada (aviso "preço acima do
 * padrão"). Só item com código e 3+ compras anteriores acusa (nunca no escuro).
 * Duas viagens ao D1 no máximo (a nota + o histórico dos códigos dela).
 */
export async function avaliarCustoDaNota(
  db: D1Database,
  notaId: string
): Promise<{ fornecedor: string | null; total_itens: number; com_codigo: number; achados: AchadoCusto[] }> {
  const nota = await db
    .prepare('SELECT id, emitente_cnpj, emitente_nome, criada_em FROM notas WHERE id = ?')
    .bind(notaId)
    .first<{ id: string; emitente_cnpj: string | null; emitente_nome: string | null; criada_em: string }>();
  if (!nota) return { fornecedor: null, total_itens: 0, com_codigo: 0, achados: [] };

  const { results: itens } = await db
    .prepare(
      `SELECT codigo, descricao, unidade, quantidade_e4, valor_unitario_e6,
              unidade_trib, quantidade_trib_e4, valor_unitario_trib_e6, valor_total
         FROM nota_itens WHERE nota_id = ? ORDER BY indice`
    )
    .bind(notaId)
    .all<{
      codigo: string | null;
      descricao: string;
      unidade: string | null;
      quantidade_e4: number | null;
      valor_unitario_e6: number | null;
      unidade_trib: string | null;
      quantidade_trib_e4: number | null;
      valor_unitario_trib_e6: number | null;
      valor_total: number | null;
    }>();

  const codigos = [...new Set(itens.map((i) => i.codigo).filter((x): x is string => !!x))];

  // Histórico de compras do MESMO fornecedor pros códigos desta nota, ANTES dela.
  const historicoPorCodigo = new Map<string, { data: string; preco: number; quantidade: number }[]>();
  if (nota.emitente_cnpj && codigos.length > 0) {
    const marcadores = codigos.map(() => '?').join(',');
    const { results: hist } = await db
      .prepare(
        `SELECT i.codigo, i.criada_em, i.quantidade_e4, i.valor_unitario_e6,
                i.unidade_trib, i.quantidade_trib_e4, i.valor_unitario_trib_e6, i.valor_total
           FROM nota_itens i
           JOIN notas n ON n.id = i.nota_id
          WHERE i.emitente_cnpj = ? AND i.nota_id != ? AND i.criada_em < ?
            AND n.descartada = 0
            AND i.codigo IN (${marcadores})`
      )
      .bind(nota.emitente_cnpj, notaId, nota.criada_em, ...codigos)
      .all<{
        codigo: string;
        criada_em: string;
        quantidade_e4: number | null;
        valor_unitario_e6: number | null;
        unidade_trib: string | null;
        quantidade_trib_e4: number | null;
        valor_unitario_trib_e6: number | null;
        valor_total: number | null;
      }>();
    for (const h of hist) {
      // Mesma base do histórico das lentes: tributável quando existir (0055) —
      // se o fornecedor alternar embalagem (CX↔UN), o preço continua comparável.
      const e = precoEQuantidadeEfetivos(h);
      if (e.preco == null) continue;
      const lista = historicoPorCodigo.get(h.codigo) ?? [];
      lista.push({ data: h.criada_em, preco: e.preco, quantidade: e.quantidade });
      historicoPorCodigo.set(h.codigo, lista);
    }
  }

  const achados: AchadoCusto[] = [];
  for (const item of itens) {
    if (!item.codigo) continue;
    const e = precoEQuantidadeEfetivos(item);
    if (e.preco == null) continue;
    const achado = avaliarItemNaEntrada({
      descricao: item.descricao,
      unidade: e.unidade ?? item.unidade,
      preco_atual: e.preco,
      quantidade_atual: e.quantidade,
      historico: historicoPorCodigo.get(item.codigo) ?? [],
    });
    if (achado) achados.push(achado);
  }

  // Mais graves (maior custo futuro) primeiro.
  achados.sort((a, b) => b.custo_futuro_12m - a.custo_futuro_12m);
  return { fornecedor: nota.emitente_nome, total_itens: itens.length, com_codigo: codigos.length, achados };
}

/**
 * Compara os itens de UMA nota com os preços ACORDADOS do fornecedor (casados
 * pela RAIZ do CNPJ) e devolve os furos (pagou acima do combinado). Usado pelo
 * gancho de entrada (aviso 'preco_acordado_furado'). Duas viagens no máximo.
 */
export async function avaliarAcordadosDaNota(
  db: D1Database,
  notaId: string
): Promise<{ fornecedor: string | null; furos: FuroAcordado[] }> {
  const nota = await db
    .prepare('SELECT emitente_cnpj, emitente_nome, data_emissao FROM notas WHERE id = ?')
    .bind(notaId)
    .first<{ emitente_cnpj: string | null; emitente_nome: string | null; data_emissao: string | null }>();
  if (!nota || !nota.emitente_cnpj) return { fornecedor: nota?.emitente_nome ?? null, furos: [] };

  const raiz = raizCnpj(nota.emitente_cnpj);
  const [itensRes, acordosRes] = await db.batch<Record<string, unknown>>([
    db.prepare(
      `SELECT descricao, ncm, unidade, quantidade_e4, valor_unitario_e6,
              unidade_trib, quantidade_trib_e4, valor_unitario_trib_e6, valor_total
         FROM nota_itens WHERE nota_id = ? ORDER BY indice`
    ).bind(notaId),
    db.prepare(
      `SELECT id, descricao, nome_norm, ncm, numero_peca, preco_centavos, unidade, vigente_de
         FROM precos_acordados WHERE cnpj_raiz = ?`
    ).bind(raiz),
  ]);

  const acordos = (acordosRes.results ?? []) as unknown as PrecoAcordado[];
  if (acordos.length === 0) return { fornecedor: nota.emitente_nome, furos: [] };

  const itens = ((itensRes.results ?? []) as unknown as Array<{
    descricao: string;
    ncm: string | null;
    unidade: string | null;
    quantidade_e4: number | null;
    valor_unitario_e6: number | null;
    unidade_trib: string | null;
    quantidade_trib_e4: number | null;
    valor_unitario_trib_e6: number | null;
    valor_total: number | null;
  }>)
    .map((i) => {
      const e = precoEQuantidadeEfetivos(i);
      if (e.preco == null) return null;
      return {
        descricao: i.descricao,
        ncm: i.ncm,
        unidade: e.unidade ?? i.unidade,
        preco_atual: e.preco,
        quantidade_atual: e.quantidade,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x != null);

  const furos = avaliarPrecosAcordados(itens, acordos, { data: nota.data_emissao });
  return { fornecedor: nota.emitente_nome, furos };
}

/** Converte a linha do banco na regra que o motor puro entende. */
export function regraDaCategoria(c: CategoriaPeca): RegraCategoriaPeca {
  return {
    categoria: c.categoria,
    palavras: (c.palavras_chave ?? '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean),
    compativel_entre_anos: c.compativel_entre_anos === 1,
  };
}
