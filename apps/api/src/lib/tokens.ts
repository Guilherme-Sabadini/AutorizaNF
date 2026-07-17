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

/**
 * Base dos magic links, VALIDADA e normalizada. É a trava do "link sempre
 * válido": o link enviado ao gestor nunca pode sair quebrado por causa de um
 * PUBLIC_BASE_URL vazio, errado ou com barra sobrando. Se a base não for uma
 * URL https bem formada, joga erro — e quem chama BARRA o envio antes de mexer
 * em qualquer nota, em vez de mandar um link torto pro WhatsApp do gestor.
 * Também tira barra(s) final(is), senão viraria ".../a//<token>".
 */
export function normalizarBaseUrl(base: string | undefined | null): string {
  if (!base || typeof base !== 'string' || base.trim() === '') {
    throw new Error('PUBLIC_BASE_URL não configurada.');
  }
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    throw new Error(`PUBLIC_BASE_URL inválida: "${base}".`);
  }
  if (url.protocol !== 'https:') {
    throw new Error(`PUBLIC_BASE_URL precisa começar com https:// (recebi "${base}").`);
  }
  return base.trim().replace(/\/+$/, '');
}

/** Monta o magic link /a/<token> a partir de uma base já validada. */
export function montarMagicLink(baseNormalizada: string, token: string): string {
  return `${baseNormalizada}/a/${token}`;
}

// ---- Página permanente do aprovador (/p/<token>) ----
// O token da página é DERIVADO por HMAC do id do gestor com o TOKEN_SECRET —
// nada é guardado no banco (sem migration) e o link é sempre o MESMO pra cada
// aprovador (é a "aba dele"). Quem não tem o secret não forja o token; a 2ª
// camada é o PIN do gestor (igual ao magic link). Se um dia precisar REVOGAR o
// link de um aprovador específico, será preciso um nonce por gestor (coluna
// nova) — hoje só a troca do TOKEN_SECRET troca todos os links.

/** Token permanente da página do aprovador (hex de 64 chars). */
export async function tokenPaginaAprovador(gestorId: string, secret: string): Promise<string> {
  return hashToken(`pagina-aprovador:${gestorId}`, secret);
}

/** Monta o link da página permanente /p/<token> a partir de uma base validada. */
export function montarLinkPagina(baseNormalizada: string, token: string): string {
  return `${baseNormalizada}/p/${token}`;
}
