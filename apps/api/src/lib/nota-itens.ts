// INSERT único de nota_itens — usado pelos 3 pontos que gravam itens (POST
// /notas, importação DFe e o "Reconstruir histórico"). Antes cada um repetia o
// SQL à mão e qualquer coluna nova tinha que ser lembrada em 3 lugares; agora a
// lista de colunas mora aqui e os três não divergem mais.
import type { ItemNota } from './parser-fiscal.ts';

export interface ContextoNotaItem {
  notaId: string;
  emitenteCnpj: string | null;
  /** criada_em da NOTA (cópia desnormalizada — série de preço sem JOIN). */
  criadaEm: string;
}

export function stmtInserirNotaItem(
  db: D1Database,
  ctx: ContextoNotaItem,
  it: ItemNota,
  indice: number,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO nota_itens
         (id, nota_id, emitente_cnpj, indice, codigo, ncm, descricao,
          descricao_base, unidade, quantidade_e4, valor_unitario_e6,
          valor_total, criada_em,
          gtin, unidade_trib, quantidade_trib_e4, valor_unitario_trib_e6)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      ctx.notaId,
      ctx.emitenteCnpj,
      indice,
      it.codigo ?? null,
      it.ncm ?? null,
      it.descricao,
      it.descricao_base ?? null,
      it.unidade ?? null,
      it.quantidade_e4 ?? null,
      it.valor_unitario_e6 ?? null,
      it.valor ?? null,
      ctx.criadaEm,
      // Reforma do custo (0055): identidade OURO + trio tributável do XML.
      it.gtin ?? null,
      it.unidade_trib ?? null,
      it.quantidade_trib_e4 ?? null,
      it.valor_unitario_trib_e6 ?? null,
    );
}
