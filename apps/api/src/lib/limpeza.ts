// Limpeza periódica (Cron Trigger diário, 03:00 UTC — ver wrangler.toml).
// Apaga só o que não tem mais valor probatório nem operacional:
//   - sessões admin vencidas há mais de 7 dias;
//   - tokens de magic link expirados/invalidados há mais de 30 dias, de notas
//     já em status FINAL — preservando SEMPRE (a) o token mais recente da nota
//     (o painel mostra a situação do último link) e (b) o token mais recente
//     anterior à decisão, porque a tela Desempenho (lib/sla.ts) deriva o tempo
//     de resposta de tokens.criado_em — apagar esse token quebraria o SLA;
//   - contadores de tentativas de PIN/senha já resolvidos (lib/bloqueio.ts);
//   - cache de análises de PDF com mais de 2 dias (usado só entre o preview
//     e o salvar — ver routes/notas.ts).
// A auditoria (eventos_auditoria) NUNCA é tocada aqui.
//
// Os cortes são calculados em JS e passados por bind: o banco guarda datas em
// ISO (new Date().toISOString()), e misturar com datetime('now') do SQLite
// (formato "YYYY-MM-DD HH:MM:SS") quebraria a comparação de texto.

const DIA_MS = 24 * 60 * 60 * 1000;

export async function limparRegistrosAntigos(db: D1Database): Promise<void> {
  const agora = Date.now();
  const corte7d = new Date(agora - 7 * DIA_MS).toISOString();
  const corte30d = new Date(agora - 30 * DIA_MS).toISOString();
  const corte2d = new Date(agora - 2 * DIA_MS).toISOString();
  const corte1d = new Date(agora - 1 * DIA_MS).toISOString();
  const agoraIso = new Date(agora).toISOString();

  // Sessões admin: vencidas há mais de 7 dias (expira_em já passou faz tempo)
  const sessoes = await db
    .prepare('DELETE FROM admin_sessoes WHERE expira_em < ?')
    .bind(corte7d)
    .run();

  // Tokens: só de nota em status final, não-ativos, vencidos há 30+ dias, e
  // nunca o mais recente da nota nem o mais recente anterior à decisão (SLA).
  const tokens = await db
    .prepare(
      `DELETE FROM tokens WHERE id IN (
         SELECT t.id
         FROM tokens t
         JOIN notas n ON n.id = t.nota_id
         WHERE n.status IN ('autorizada', 'recusada', 'enviada_financeiro')
           AND t.status != 'ativo'
           AND t.expira_em < ?
           AND EXISTS (
             SELECT 1 FROM tokens mais_novo
             WHERE mais_novo.nota_id = t.nota_id AND mais_novo.criado_em > t.criado_em
           )
           AND t.criado_em < (
             SELECT MAX(t2.criado_em) FROM tokens t2
             WHERE t2.nota_id = t.nota_id
               AND (n.respondida_em IS NULL OR t2.criado_em <= n.respondida_em)
           )
       )`
    )
    .bind(corte30d)
    .run();

  // Contadores de tentativas: parados há 1+ dia e sem bloqueio vigente
  const tentativas = await db
    .prepare(
      `DELETE FROM tentativas_login
       WHERE atualizado_em < ? AND (bloqueado_ate IS NULL OR bloqueado_ate < ?)`
    )
    .bind(corte1d, agoraIso)
    .run();

  // Cache de análises de PDF: o ciclo preview -> salvar dura minutos; 2 dias sobra
  const cache = await db
    .prepare('DELETE FROM analises_cache WHERE criado_em < ?')
    .bind(corte2d)
    .run();

  // Rodadas dos robôs (C3): os alarmes olham 48h; 30 dias de histórico sobra.
  try {
    const corte30dRobo = new Date(agora - 30 * DIA_MS).toISOString();
    await db.prepare('DELETE FROM robo_rodadas WHERE criado_em < ?').bind(corte30dRobo).run();
    // Livro-razão de NSU (C4): a Receita guarda 90 dias; 120 dá folga.
    const corte120d = new Date(agora - 120 * DIA_MS).toISOString();
    await db.prepare('DELETE FROM nsu_ledger WHERE criado_em < ?').bind(corte120d).run();
  } catch (erro) {
    console.error('Purga de robo_rodadas falhou (limpeza segue):', erro);
  }

  console.log(
    `Limpeza periódica: ${sessoes.meta.changes} sessão(ões) admin, ` +
      `${tokens.meta.changes} token(s), ${tentativas.meta.changes} contador(es) de tentativas, ` +
      `${cache.meta.changes} análise(s) em cache.`
  );
}

/**
 * Limpeza da lixeira da importação (migration 0052): descartes NÃO-revisáveis
 * (carga de terceiros, eventos, notas próprias) com mais de 90 dias saem do
 * banco e do R2 — 90 dias é a mesma janela em que a Receita ainda permite
 * re-baixar o documento, então nada vira irrecuperável antes da hora. Os
 * REVISÁVEIS (posto, não reconhecido) e os RECUPERADOS ficam pra sempre (são
 * poucos e são exatamente o histórico que interessa). Blocos de 200 por rodada
 * (o cron é diário; fila grande esvazia em poucos dias).
 */
export async function limparDescartesAntigos(db: D1Database, storage: R2Bucket): Promise<void> {
  const corte90d = new Date(Date.now() - 90 * DIA_MS).toISOString();

  const antigos = await db
    .prepare(
      `SELECT id, xml_r2_key FROM descartes_importacao
        WHERE revisavel = 0 AND status = 'descartado' AND criado_em < ?
        LIMIT 200`
    )
    .bind(corte90d)
    .all<{ id: string; xml_r2_key: string }>();

  const linhas = antigos.results ?? [];
  if (linhas.length === 0) return;

  // R2 primeiro (aceita lista de chaves), depois as linhas em blocos de 50
  // (limite de parâmetros do D1).
  await storage.delete(linhas.map((l) => l.xml_r2_key));
  for (let i = 0; i < linhas.length; i += 50) {
    const bloco = linhas.slice(i, i + 50);
    await db
      .prepare(
        `DELETE FROM descartes_importacao WHERE id IN (${bloco.map(() => '?').join(',')})`
      )
      .bind(...bloco.map((l) => l.id))
      .run();
  }
  console.log(`Limpeza da lixeira da importação: ${linhas.length} descarte(s) antigos removidos.`);
}
