// Controle PERSISTIDO de tentativas erradas (PIN do gestor e senha do admin).
// O rate limit em memória (Map por isolate) continua como primeira barreira
// barata, mas no Cloudflare cada isolate tem a própria memória e vive pouco —
// sozinho ele não segura força bruta. Aqui o contador vive no D1: 5 erros
// consecutivos bloqueiam a chave por 15 minutos, acerto zera o contador.
//
// A "chave" identifica QUEM está sendo protegido, não quem ataca:
//   - PIN:   `pin:<gestor_id>`  (o PIN é do gestor; bloquear por gestor impede
//            força bruta paralela por vários links/IPs)
//   - Admin: `admin:<ip>`       (o login não tem usuário/e-mail — é senha única;
//            o IP é o melhor identificador disponível)

export const LIMITE_ERROS = 5;
export const BLOQUEIO_MINUTOS = 15;

/** Mensagem única — não revela quantas tentativas restam nem a duração exata. */
export const MENSAGEM_BLOQUEIO = 'Muitas tentativas. Aguarde alguns minutos e tente novamente.';

type LinhaTentativas = { erros: number; bloqueado_ate: string | null };

/** true se a chave está bloqueada AGORA (bloqueado_ate no futuro). */
export async function estaBloqueado(db: D1Database, chave: string): Promise<boolean> {
  const linha = await db
    .prepare('SELECT erros, bloqueado_ate FROM tentativas_login WHERE chave = ?')
    .bind(chave)
    .first<LinhaTentativas>();
  if (!linha?.bloqueado_ate) return false;
  return linha.bloqueado_ate > new Date().toISOString();
}

/**
 * Registra UM erro. Se com ele a chave atingir o limite, arma o bloqueio de
 * 15 minutos e devolve { bloqueou: true } — quem chama registra na auditoria.
 * Bloqueio já vencido conta como recomeço (zera antes de somar).
 */
export async function registrarErro(db: D1Database, chave: string): Promise<{ bloqueou: boolean }> {
  const agora = new Date().toISOString();
  const linha = await db
    .prepare('SELECT erros, bloqueado_ate FROM tentativas_login WHERE chave = ?')
    .bind(chave)
    .first<LinhaTentativas>();

  const bloqueioVencido = linha !== null && linha.bloqueado_ate !== null && linha.bloqueado_ate <= agora;
  const erros = (linha === null || bloqueioVencido ? 0 : linha.erros) + 1;

  if (erros >= LIMITE_ERROS) {
    const bloqueadoAte = new Date(Date.now() + BLOQUEIO_MINUTOS * 60_000).toISOString();
    await db
      .prepare(
        `INSERT INTO tentativas_login (chave, erros, bloqueado_ate, atualizado_em)
         VALUES (?, 0, ?, ?)
         ON CONFLICT(chave) DO UPDATE SET erros = 0, bloqueado_ate = excluded.bloqueado_ate,
           atualizado_em = excluded.atualizado_em`
      )
      .bind(chave, bloqueadoAte, agora)
      .run();
    return { bloqueou: true };
  }

  await db
    .prepare(
      `INSERT INTO tentativas_login (chave, erros, bloqueado_ate, atualizado_em)
       VALUES (?, ?, NULL, ?)
       ON CONFLICT(chave) DO UPDATE SET erros = excluded.erros, bloqueado_ate = NULL,
         atualizado_em = excluded.atualizado_em`
    )
    .bind(chave, erros, agora)
    .run();
  return { bloqueou: false };
}

/** Acerto: some o registro (só escreve se havia algo — evita um write por pedido). */
export async function zerarErros(db: D1Database, chave: string): Promise<void> {
  const linha = await db
    .prepare('SELECT erros FROM tentativas_login WHERE chave = ?')
    .bind(chave)
    .first<{ erros: number }>();
  if (linha) {
    await db.prepare('DELETE FROM tentativas_login WHERE chave = ?').bind(chave).run();
  }
}
