// Orçamento diário de IA (10/08/2026) — o freio de custo.
//
// O Guilherme pediu: "não quero mais a IA lendo todo doc que chega do email,
// gasta meus créditos muito rápido". Este módulo é o contador e o teto:
//
// - Toda chamada à Anthropic registra o gasto em `ia_gastos` (migration 0075),
//   por dia (fuso do Brasil), finalidade e peso.
// - "PESADA" = mandou arquivo inteiro em base64 (PDF/imagem) — é onde o token
//   explode. O TETO diário (`configuracoes.ia_teto_diario`) vale SÓ pra elas.
// - Chamada de TEXTO (resumo ✨, categoria de fornecedor, XML) é contada pro
//   painel de Configurações mas não bloqueia — custa centavos.
//
// Filosofia de falha: o orçamento é freio de CUSTO, não trava de segurança —
// erro de banco aqui NUNCA derruba o funil (fail-open no consultar, silencioso
// no registrar).
// Extensão .ts no import: o runner de testes (node --experimental-strip-types)
// não resolve sem ela; o esbuild do wrangler aceita as duas formas.
import { hojeYmd } from './delegacao.ts';

export type FinalidadeIa =
  | 'extracao_email'
  | 'classificador'
  | 'resumo'
  | 'categoria_fornecedor'
  | 'extracao_xml'
  | 'manual';

/** Registra 1 chamada de IA feita agora. Nunca lança. */
export async function registrarGastoIa(
  db: D1Database,
  finalidade: FinalidadeIa,
  pesada: boolean
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO ia_gastos (dia, finalidade, pesada, chamadas)
         VALUES (?, ?, ?, 1)
         ON CONFLICT (dia, finalidade, pesada)
         DO UPDATE SET chamadas = chamadas + 1`
      )
      .bind(hojeYmd(new Date()), finalidade, pesada ? 1 : 0)
      .run();
  } catch (erro) {
    console.error('Falha ao registrar gasto de IA (segue):', erro);
  }
}

/**
 * Ainda cabe mais 1 chamada PESADA hoje?
 * Erro de banco → true (fail-open: o teto é freio de custo, não segurança).
 */
export async function orcamentoIaDisponivel(db: D1Database, teto: number): Promise<boolean> {
  try {
    const linha = await db
      .prepare(`SELECT COALESCE(SUM(chamadas), 0) AS usadas FROM ia_gastos WHERE dia = ? AND pesada = 1`)
      .bind(hojeYmd(new Date()))
      .first<{ usadas: number }>();
    return (linha?.usadas ?? 0) < teto;
  } catch (erro) {
    console.error('Falha ao consultar orçamento de IA (fail-open):', erro);
    return true;
  }
}

/** Gasto de hoje pro painel de Configurações. Erro → zeros. */
export async function gastoDeHoje(db: D1Database): Promise<{ pesadas: number; texto: number }> {
  try {
    const linha = await db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN pesada = 1 THEN chamadas ELSE 0 END), 0) AS pesadas,
           COALESCE(SUM(CASE WHEN pesada = 0 THEN chamadas ELSE 0 END), 0) AS texto
         FROM ia_gastos WHERE dia = ?`
      )
      .bind(hojeYmd(new Date()))
      .first<{ pesadas: number; texto: number }>();
    return { pesadas: linha?.pesadas ?? 0, texto: linha?.texto ?? 0 };
  } catch {
    return { pesadas: 0, texto: 0 };
  }
}
