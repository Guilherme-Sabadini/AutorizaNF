// Delegação temporária (Fase 2): um gestor ausente delega a aprovação a um
// suplente por um período [inicio, fim] (datas AAAA-MM-DD, inclusivas). No
// envio ao gestor, resolverDelegacaoVigente diz se a nota deve ir pro suplente.
//
// Decisões:
//  - Uma "hop" só: se o próprio suplente também estiver delegando, NÃO
//    encadeia (evita laço e surpresa). A nota vai pro suplente direto.
//  - O suplente precisa existir e estar ATIVO (JOIN gestores) — assim uma
//    delegação órfã (suplente excluído/desativado) é ignorada, sem FK.
//  - Comparação por texto AAAA-MM-DD funciona porque o formato é ordenável
//    lexicograficamente; a data de hoje vem em UTC (mesma base do resto).

export interface DelegacaoVigente {
  delegacao_id: string;
  suplente_id: string;
  suplente_nome: string;
  suplente_whatsapp: string;
  /** 1 se o suplente tem PIN definido */
  suplente_tem_pin: boolean;
  fim: string;
}

/**
 * Data de hoje em AAAA-MM-DD no fuso do Brasil (America/Sao_Paulo). A janela da
 * delegação é escolhida pensando no dia LOCAL; resolver em UTC faria a
 * delegação "virar" ~3h cedo/tarde (no último dia, das 21h à meia-noite BRT a
 * nota voltaria a cair no gestor ausente). Recebe o "agora" pra ser testável.
 */
export function hojeYmd(agora: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(agora);
}

/**
 * Delegação vigente do gestor na data dada, ou null. Devolve os dados do
 * suplente (ativo) já prontos pra reatribuir o envio.
 */
export async function resolverDelegacaoVigente(
  db: D1Database,
  gestorId: string,
  hoje: string
): Promise<DelegacaoVigente | null> {
  const linha = await db
    .prepare(
      `SELECT d.id AS delegacao_id, d.fim,
              g.id AS suplente_id, g.nome AS suplente_nome,
              g.whatsapp AS suplente_whatsapp, g.pin_hash AS suplente_pin_hash
         FROM delegacoes d
         JOIN gestores g ON g.id = d.suplente_id AND g.ativo = 1
        WHERE d.gestor_id = ? AND d.inicio <= ? AND d.fim >= ?
        ORDER BY d.criado_em DESC
        LIMIT 1`
    )
    .bind(gestorId, hoje, hoje)
    .first<{
      delegacao_id: string;
      fim: string;
      suplente_id: string;
      suplente_nome: string;
      suplente_whatsapp: string;
      suplente_pin_hash: string | null;
    }>();
  if (!linha) return null;
  // Guarda extra: suplente não pode ser o próprio gestor (defensivo)
  if (linha.suplente_id === gestorId) return null;
  return {
    delegacao_id: linha.delegacao_id,
    suplente_id: linha.suplente_id,
    suplente_nome: linha.suplente_nome,
    suplente_whatsapp: linha.suplente_whatsapp,
    suplente_tem_pin: linha.suplente_pin_hash !== null,
    fim: linha.fim,
  };
}
