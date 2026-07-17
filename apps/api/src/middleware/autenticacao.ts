// Middleware de autenticação + autorização (RBAC). A rota pública do magic link
// (/api/publico/*) NUNCA passa por aqui.
//
// - exigirAutenticacao: exige sessão válida e coloca o usuário no contexto.
// - bloquearLeituraSomente: visualizador só pode GET (nenhuma escrita).
// - exigirEscritaConfig: escrita em configurações exige administrador+.
// - exigirPapel(...): exige um dos papéis (usado na área de usuários).
import type { MiddlewareHandler } from 'hono';
import { usuarioDaSessao, type UsuarioSessao } from '../routes/admin';
import type { Papel } from '../lib/usuarios';

type Bindings = {
  DB: D1Database;
  SESSION_SECRET: string;
};

/** Variáveis que o middleware coloca no contexto (o usuário autenticado). */
export type Variables = {
  usuario: UsuarioSessao;
};

type Env = { Bindings: Bindings; Variables: Variables };

export const exigirAutenticacao: MiddlewareHandler<Env> = async (c, next) => {
  const usuario = await usuarioDaSessao(c.env, c.req.header('authorization'));
  if (!usuario) {
    return c.json({ ok: false, erro: 'Não autenticado. Faça login novamente.' }, 401);
  }
  c.set('usuario', usuario);
  await next();
};

/** O papel 'estoque' é um acesso LATERAL: só a área de estoque. Barra o resto do
 *  admin (notas, fornecedores, config, etc.) — a fila de estoque tem router
 *  próprio, que NÃO usa este middleware. */
export const bloquearEstoque: MiddlewareHandler<Env> = async (c, next) => {
  const usuario = c.get('usuario');
  if (usuario && usuario.papel === 'estoque') {
    return c.json({ ok: false, erro: 'Seu acesso é só à área de estoque.' }, 403);
  }
  await next();
};

/** Visualizador é somente leitura: qualquer método que não seja GET é barrado. */
export const bloquearLeituraSomente: MiddlewareHandler<Env> = async (c, next) => {
  const usuario = c.get('usuario');
  if (usuario && usuario.papel === 'visualizador' && c.req.method !== 'GET') {
    return c.json({ ok: false, erro: 'Seu acesso é somente leitura.' }, 403);
  }
  await next();
};

/** Escrita (não-GET) em configurações/gestores/regras exige administrador+. */
export const exigirEscritaConfig: MiddlewareHandler<Env> = async (c, next) => {
  const usuario = c.get('usuario');
  if (
    c.req.method !== 'GET' &&
    usuario &&
    usuario.papel !== 'administrador' &&
    usuario.papel !== 'admin_principal'
  ) {
    return c.json({ ok: false, erro: 'Só administradores podem alterar isto.' }, 403);
  }
  await next();
};

/** Exige que o usuário tenha um dos papéis informados (senão 403). */
export function exigirPapel(...papeis: Papel[]): MiddlewareHandler<Env> {
  return async (c, next) => {
    const usuario = c.get('usuario');
    if (!usuario || !papeis.includes(usuario.papel)) {
      return c.json({ ok: false, erro: 'Sem permissão para esta ação.' }, 403);
    }
    await next();
  };
}
