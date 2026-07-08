// Alerta de recusa anterior (Etapa C3): antes de decidir (gestor) ou de
// importar (admin), avisa se já existe uma nota RECUSADA parecida do mesmo
// fornecedor. Regra de similaridade: mesmo CNPJ emitente E (mesmo número de
// nota OU valor dentro de ±5%). É o "cuidado, algo parecido já foi recusado".

import { normalizarCnpj } from './cnpj';

export interface AlertaRecusa {
  /** Quando a nota parecida foi recusada (respondida_em, ou atualizada_em) */
  data: string | null;
  /** Motivo registrado na recusa anterior */
  motivo: string | null;
}

export async function buscarRecusaSemelhante(
  db: D1Database,
  params: {
    emitenteCnpj: string | null;
    valor: number | null;
    numero: string | null;
    /** Nota a ignorar na busca (ela mesma, quando já existe) */
    excluirNotaId?: string;
  }
): Promise<AlertaRecusa | null> {
  const cnpj = normalizarCnpj(params.emitenteCnpj);
  if (!cnpj) return null; // sem CNPJ não dá pra afirmar "mesmo fornecedor"

  const cond: string[] = ['emitente_cnpj = ?', "status = 'recusada'"];
  const binds: unknown[] = [cnpj];
  if (params.excluirNotaId) {
    cond.push('id != ?');
    binds.push(params.excluirNotaId);
  }

  // Similaridade: mesmo número OU valor ±5%. Precisa de pelo menos um critério.
  const similaridade: string[] = [];
  if (params.numero) {
    similaridade.push('numero = ?');
    binds.push(params.numero);
  }
  if (params.valor != null && params.valor > 0) {
    similaridade.push('valor BETWEEN ? AND ?');
    binds.push(Math.floor(params.valor * 0.95), Math.ceil(params.valor * 1.05));
  }
  if (similaridade.length === 0) return null;
  cond.push(`(${similaridade.join(' OR ')})`);

  const linha = await db
    .prepare(
      `SELECT motivo_recusa, respondida_em, atualizada_em
       FROM notas
       WHERE ${cond.join(' AND ')}
       ORDER BY COALESCE(respondida_em, atualizada_em) DESC
       LIMIT 1`
    )
    .bind(...binds)
    .first<{ motivo_recusa: string | null; respondida_em: string | null; atualizada_em: string }>();
  if (!linha) return null;

  return { data: linha.respondida_em ?? linha.atualizada_em, motivo: linha.motivo_recusa };
}
