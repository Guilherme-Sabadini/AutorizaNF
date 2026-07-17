// Papéis e regras de permissão (RBAC) — funções PURAS (sem banco), pra serem
// testadas isoladamente e reusadas pelo middleware e pelas rotas. A trava real
// de segurança é aqui + no middleware (o front só espelha pra esconder botão).
//
// Hierarquia (do menor pro maior poder):
//   visualizador  -> só lê
//   operador      -> lê + escreve o operacional (notas, fornecedores, guias…)
//   administrador -> operador + configurações (gestores, config, delegações, regras)
//   admin_principal -> tudo + gerência de USUÁRIOS (a área "só eu vejo")
//
// FORA da hierarquia (acesso LATERAL, restrito):
//   estoque -> só a FILA DE ESTOQUE (ver a nota/PDF, autorizar/recusar, código).
//              Não acessa NADA do resto do admin (barrado no middleware).

export type Papel =
  | 'visualizador'
  | 'operador'
  | 'administrador'
  | 'admin_principal'
  | 'estoque';

export const PAPEIS: readonly Papel[] = [
  'visualizador',
  'operador',
  'administrador',
  'admin_principal',
  'estoque',
] as const;

/** Rótulos amigáveis (pra mensagens/UI) */
export const PAPEL_LABEL: Record<Papel, string> = {
  visualizador: 'Visualizador',
  operador: 'Operador',
  administrador: 'Administrador',
  admin_principal: 'Administrador principal',
  estoque: 'Estoque',
};

/** Id do admin principal semeado na migration 0026 (bootstrap / break-glass). */
export const ID_ADMIN_PRINCIPAL = 'admin-principal';

export function ehPapelValido(v: unknown): v is Papel {
  return typeof v === 'string' && (PAPEIS as readonly string[]).includes(v);
}

/** Login canônico: minúsculo, sem espaços nas pontas. null se fora do formato
 *  (3–40 chars, letras/números/. _ -). O login é o "handle" que se digita. */
export function normalizarLogin(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const limpo = valor.trim().toLowerCase();
  return /^[a-z0-9._-]{3,40}$/.test(limpo) ? limpo : null;
}

// ---- Permissões por papel ----

/** Só leitura (nenhuma escrita em lugar nenhum). */
export function ehSomenteLeitura(papel: Papel): boolean {
  return papel === 'visualizador';
}

/** Pode escrever no operacional (notas, fornecedores, categorias, guias, avisos). */
export function podeEscreverOperacional(papel: Papel): boolean {
  return papel === 'operador' || papel === 'administrador' || papel === 'admin_principal';
}

/** Pode escrever nas configurações (gestores, config, delegações, regras). */
export function podeEscreverConfig(papel: Papel): boolean {
  return papel === 'administrador' || papel === 'admin_principal';
}

/** Pode ver e gerenciar USUÁRIOS (a área "só eu vejo"). */
export function podeGerenciarUsuarios(papel: Papel): boolean {
  return papel === 'admin_principal';
}

/** Acesso lateral do estoque: só a fila de estoque, nada do resto do admin. */
export function ehEstoque(papel: Papel): boolean {
  return papel === 'estoque';
}
