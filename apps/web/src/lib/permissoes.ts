// Espelho no frontend das permissões do servidor (apps/api/src/lib/usuarios.ts).
// Usado só pra ESCONDER botões/telas que o papel não pode — a segurança de
// verdade é no backend (RBAC no middleware). Manter os dois em sincronia.
import type { Papel } from './api'

export const PAPEL_LABEL: Record<Papel, string> = {
  visualizador: 'Visualizador',
  operador: 'Operador',
  administrador: 'Administrador',
  admin_principal: 'Administrador principal',
  estoque: 'Estoque',
}

/** Só leitura (visualizador). */
export function ehSomenteLeitura(papel: Papel | null | undefined): boolean {
  return papel === 'visualizador'
}

/** Acesso lateral do estoque: só a área de estoque (barrado do resto do admin). */
export function ehEstoque(papel: Papel | null | undefined): boolean {
  return papel === 'estoque'
}

/** Pode fazer o operacional (criar/editar/enviar notas, fornecedores, guias…). */
export function podeEscreverOperacional(papel: Papel | null | undefined): boolean {
  return papel === 'operador' || papel === 'administrador' || papel === 'admin_principal'
}

/** Pode mexer em configurações (gestores, config, delegações, regras). */
export function podeEscreverConfig(papel: Papel | null | undefined): boolean {
  return papel === 'administrador' || papel === 'admin_principal'
}

/** Pode ver/gerenciar usuários (a área "só eu vejo"). */
export function podeGerenciarUsuarios(papel: Papel | null | undefined): boolean {
  return papel === 'admin_principal'
}
