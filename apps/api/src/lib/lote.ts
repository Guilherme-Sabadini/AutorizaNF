// Lotes de envio ao gestor (Estágio 8). Um lote agrupa as notas que o admin
// mandou juntas pra um gestor por link. Quando o gestor decide a ÚLTIMA nota do
// lote, geramos um aviso no sino com o detalhamento.
import { criarAviso } from './avisos.ts';

/**
 * Checa se algum lote que contém `notaId` acabou de fechar (nenhuma nota do
 * lote ainda 'enviada_gestor') e, nesse caso, marca concluído + cria o aviso.
 * Chamada depois de cada decisão do gestor. NUNCA lança (regra de ouro dos
 * avisos) — roda em background e falha só loga. `agora` entra por parâmetro.
 */
export async function verificarLotesConcluidos(
  db: D1Database,
  notaId: string,
  agora: string
): Promise<void> {
  try {
    const { results: lotes } = await db
      .prepare(
        `SELECT l.id, l.gestor_nome, l.total_notas
           FROM lotes l
           JOIN lote_notas ln ON ln.lote_id = l.id
          WHERE ln.nota_id = ? AND l.concluido = 0`
      )
      .bind(notaId)
      .all<{ id: string; gestor_nome: string | null; total_notas: number }>();

    for (const lote of lotes) {
      // Ainda tem nota pendente (o gestor não decidiu tudo)?
      const pend = await db
        .prepare(
          `SELECT COUNT(*) AS n
             FROM lote_notas ln
             JOIN notas n ON n.id = ln.nota_id
            WHERE ln.lote_id = ? AND n.status = 'enviada_gestor'`
        )
        .bind(lote.id)
        .first<{ n: number }>();
      if ((pend?.n ?? 0) > 0) continue;

      // Fecha o lote de forma guardada (só quem ainda estava concluido=0) —
      // evita aviso duplicado numa corrida de duas decisões quase simultâneas.
      const upd = await db
        .prepare(`UPDATE lotes SET concluido = 1, concluido_em = ? WHERE id = ? AND concluido = 0`)
        .bind(agora, lote.id)
        .run();
      if (upd.meta.changes !== 1) continue;

      await criarAviso(db, {
        tipo: 'lote_concluido',
        severidade: 'atencao',
        titulo: `Lote conferido por ${lote.gestor_nome ?? 'gestor'}`,
        descricao: `${lote.total_notas} nota(s) — veja o que foi autorizado, recusado ou autorizado com ressalva.`,
        chave: `lote_concluido:${lote.id}`,
        payload: { lote_id: lote.id },
      });
    }
  } catch (erro) {
    console.error('verificarLotesConcluidos falhou (ignorado):', erro);
  }
}
