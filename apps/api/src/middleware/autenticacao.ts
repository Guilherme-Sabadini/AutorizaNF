// Middleware que protege as rotas admin (gestores/notas): exige uma sessão
// válida no cabeçalho "Authorization: Bearer <chave>" (ver routes/admin.ts).
// A rota pública do magic link (/api/publico/*) NUNCA passa por aqui.
import type { MiddlewareHandler } from 'hono';
import { sessaoValida } from '../routes/admin';

type Bindings = {
  DB: D1Database;
  SESSION_SECRET: string;
};

export const exigirAutenticacao: MiddlewareHandler<{ Bindings: Bindings }> = async (c, next) => {
  const autenticado = await sessaoValida(c.env, c.req.header('authorization'));
  if (!autenticado) {
    return c.json({ ok: false, erro: 'Não autenticado. Faça login novamente.' }, 401);
  }
  await next();
};
