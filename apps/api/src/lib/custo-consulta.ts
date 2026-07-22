// Leitura do histórico de custo (a ponte entre o banco e o motor PURO do
// custo.ts). Fica separado porque três rotas precisam exatamente da mesma
// coisa: o painel (notas.ts) e o módulo de relatórios (routes/custo.ts).
//
// REGRA DE OURO do projeto (D1 nos EUA, ~120ms por viagem): uma consulta só,
// tudo derivado em memória depois.
import {
  classificarPeca,
  limparNomeProduto,
  precoUnitarioCentavos,
  unidadeCanonica,
  type CompraDePeca,
  type ItemHistorico,
  type RegraCategoriaPeca,
} from './custo.ts';

/** Uma linha crua da nota_itens + o nome do emitente (JOIN com notas). */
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
  valor_total: number | null;
  criada_em: string;
  emitente_nome: string | null;
}

/**
 * SELECT único do histórico de itens (usado pelo painel e pelos relatórios).
 * NOTA DESCARTADA FICA DE FORA: quando você descarta uma nota (fornecedor
 * filtrado, lançamento errado), ela sai da fila — não faz sentido ela continuar
 * pesando no preço médio, na comparação entre fornecedores nem no gasto.
 */
export const SQL_ITENS_HISTORICO = `
  SELECT i.nota_id, i.item_canonico_id, i.emitente_cnpj, i.ncm, i.codigo,
         i.descricao, i.descricao_base, i.unidade, i.quantidade_e4,
         i.valor_unitario_e6, i.valor_total, i.criada_em, n.emitente_nome
    FROM nota_itens i
    JOIN notas n ON n.id = i.nota_id
   WHERE n.descartada = 0`;

/**
 * Deriva as linhas cruas em `ItemHistorico` (preço unitário efetivo, nome
 * limpo, unidade canônica). Descarta o que não dá pra precificar — nunca
 * comparar em cima de preço inventado.
 */
export function derivarItens(linhas: LinhaItem[]): ItemHistorico[] {
  const itens: ItemHistorico[] = [];
  for (const l of linhas) {
    const preco = precoUnitarioCentavos(l.valor_total, l.quantidade_e4, l.valor_unitario_e6);
    if (preco == null || !(preco > 0)) continue;
    itens.push({
      cnpj: l.emitente_cnpj,
      fornecedor: l.emitente_nome,
      canonico_id: l.item_canonico_id,
      nota_id: l.nota_id,
      ncm: l.ncm,
      codigo: l.codigo,
      descricao: limparNomeProduto(l.descricao_base ?? l.descricao),
      unidade: unidadeCanonica(l.unidade),
      quantidade: l.quantidade_e4 != null && l.quantidade_e4 > 0 ? l.quantidade_e4 / 10000 : 0,
      preco,
      data: l.criada_em,
    });
  }
  return itens;
}

/** Carrega TODO o histórico de itens já derivado (uma viagem ao banco). */
export async function carregarItensHistorico(db: D1Database): Promise<ItemHistorico[]> {
  const { results } = await db.prepare(SQL_ITENS_HISTORICO).all<LinhaItem>();
  return derivarItens(results ?? []);
}

/** Uma categoria de peça como está no banco (tabela editável, migration 0047). */
export interface CategoriaPeca {
  id: string;
  categoria: string;
  palavras_chave: string;
  compativel_entre_anos: number;
  essencial: number;
  intervalo_dias: number | null;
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
              i.valor_total, i.criada_em,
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
      'SELECT id, categoria, palavras_chave, compativel_entre_anos, essencial, intervalo_dias, observacao FROM categorias_peca'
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
    // Regra 2: só peça marcada como essencial e com intervalo esperado.
    if (!cfg || cfg.essencial !== 1 || !cfg.intervalo_dias || cfg.intervalo_dias <= 0) continue;

    compras.push({
      placa,
      produto: l.item_canonico_id ? `c:${l.item_canonico_id}` : `n:${l.ncm ?? ''}|${nome}`,
      descricao: nome,
      categoria: cfg.categoria,
      intervalo_dias: cfg.intervalo_dias,
      categoria_confirmada: confirmada,
      nota_id: l.nota_id,
      numero: l.numero,
      data: l.criada_em,
      valor: l.valor_total ?? 0,
    });
  }
  return compras;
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
