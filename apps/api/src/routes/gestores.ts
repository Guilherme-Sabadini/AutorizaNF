// Rotas de gestores — leitura da lista para o frontend montar seleção
import { Hono } from 'hono';

type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
};

const gestoresRouter = new Hono<{ Bindings: Bindings }>();

// GET /api/gestores — lista todos os gestores (ufs vira array de siglas)
gestoresRouter.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, nome, regiao, whatsapp, ufs, ativo FROM gestores ORDER BY nome'
  ).all<{
    id: string;
    nome: string;
    regiao: string;
    whatsapp: string;
    ufs: string;
    ativo: number;
  }>();

  const gestores = results.map((gestor) => {
    // A coluna ufs guarda uma string JSON, ex.: '["PR","SC"]'
    let ufs: string[] = [];
    try {
      const lidas = JSON.parse(gestor.ufs);
      if (Array.isArray(lidas)) ufs = lidas;
    } catch {
      // ufs mal formatado no banco: devolve [] em vez de quebrar a listagem
    }
    return {
      id: gestor.id,
      nome: gestor.nome,
      regiao: gestor.regiao,
      whatsapp: gestor.whatsapp,
      ufs,
      ativo: gestor.ativo === 1,
    };
  });

  return c.json({ ok: true, gestores });
});

export default gestoresRouter;
