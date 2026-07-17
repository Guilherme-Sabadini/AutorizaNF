// Comparação de senha em tempo constante (seção 11 da especificação: evitar
// que diferenças de tempo de resposta ajudem a adivinhar a senha caractere a
// caractere). Sempre percorre os dois valores inteiros antes de decidir.
export function compararEmTempoConstante(a: string, b: string): boolean {
  const bufA = new TextEncoder().encode(a);
  const bufB = new TextEncoder().encode(b);
  const tamanho = Math.max(bufA.length, bufB.length, 1);

  let diferenca = bufA.length ^ bufB.length;
  for (let i = 0; i < tamanho; i++) {
    diferenca |= (bufA[i] ?? 0) ^ (bufB[i] ?? 0);
  }
  return diferenca === 0;
}

// ---- Hash de senha dos usuários nomeados (migration 0026) ----
// PBKDF2-HMAC-SHA256 com sal aleatório por usuário. No banco fica SÓ o hash e o
// sal (nunca a senha). O número de iterações é guardado por usuário pra permitir
// aumentar no futuro sem invalidar as senhas antigas. Tudo via WebCrypto (a
// única KDF forte nativa no runtime dos Workers).

/** Iterações do PBKDF2. Guardado POR USUÁRIO no banco, então dá pra subir sem
 *  invalidar as senhas antigas (elas re-derivam com o valor que foi gravado).
 *  Mantido em 100k por segurança de orçamento de CPU do Worker (o plano free
 *  limita CPU por request; PBKDF2 roda na CPU do Worker). Se o projeto estiver
 *  em plano pago (CPU folgada) dá pra subir pra ~600k (recomendação OWASP) que
 *  as senhas novas já usam o valor maior — só validar o login em produção. */
export const PBKDF2_ITERACOES = 100_000;

/** Requisito mínimo de senha — barra senhas triviais sem irritar o usuário. */
export const SENHA_MINIMO = 8;
export const SENHA_MAXIMO = 200;

function paraHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function deHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function derivar(senha: string, salt: Uint8Array, iteracoes: number): Promise<string> {
  const chave = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(senha),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: iteracoes, hash: 'SHA-256' },
    chave,
    256
  );
  return paraHex(new Uint8Array(bits));
}

/** Gera {hash, salt, iteracoes} pra guardar. Sal de 16 bytes aleatórios. */
export async function gerarHashSenha(
  senha: string,
  iteracoes: number = PBKDF2_ITERACOES
): Promise<{ hash: string; salt: string; iteracoes: number }> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivar(senha, salt, iteracoes);
  return { hash, salt: paraHex(salt), iteracoes };
}

/** Confere a senha contra o hash guardado, em tempo constante. */
export async function verificarSenha(
  senha: string,
  hashHex: string | null,
  saltHex: string | null,
  iteracoes: number | null
): Promise<boolean> {
  if (!hashHex || !saltHex || !iteracoes) return false;
  const calc = await derivar(senha, deHex(saltHex), iteracoes);
  return compararEmTempoConstante(calc, hashHex);
}

/** Faz um PBKDF2 "à toa" pra igualar o tempo quando o usuário não existe
 *  (não deixa o atacante descobrir logins válidos pelo tempo de resposta). */
export async function queimarTempoSenha(senha: string): Promise<void> {
  const saltFalso = new Uint8Array(16);
  await derivar(senha, saltFalso, PBKDF2_ITERACOES);
}
