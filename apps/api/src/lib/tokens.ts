// Tokens do magic link (seções 7.1 e 11 da especificação):
// - o token é ALEATÓRIO (crypto.getRandomValues), nunca derivado de dados da nota;
// - no banco fica só o HMAC-SHA256 do token (com o secret TOKEN_SECRET do Worker),
//   então nem um vazamento do banco permite forjar ou usar links;
// - a comparação é feita buscando pelo hash calculado — quem não tem o secret
//   não consegue nem procurar.

/** Gera um token opaco de 32 bytes aleatórios em base64url (43 chars, sem =/+//). */
export function gerarToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binario = '';
  for (const byte of bytes) binario += String.fromCharCode(byte);
  return btoa(binario).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** HMAC-SHA256(token, secret) em hexadecimal — é isso que vai pra coluna token_hash. */
export async function hashToken(token: string, secret: string): Promise<string> {
  const codificador = new TextEncoder();
  const chave = await crypto.subtle.importKey(
    'raw',
    codificador.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const assinatura = await crypto.subtle.sign('HMAC', chave, codificador.encode(token));
  return Array.from(new Uint8Array(assinatura))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

/** Validade do link: 7 dias (seção 7.1). */
export const VALIDADE_TOKEN_MS = 7 * 24 * 60 * 60 * 1000;
