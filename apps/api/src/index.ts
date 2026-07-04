// AutorizaNF API — Worker principal (Hono + D1 + R2)
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import gestoresRouter from './routes/gestores';
import notasRouter from './routes/notas';

// Bindings do ambiente Cloudflare (definidos no wrangler.toml)
type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
};

const app = new Hono<{ Bindings: Bindings }>();

// Origens fixas permitidas (dev local + produção no Pages)
const ORIGENS_PERMITIDAS = [
  'http://localhost:3000',
  'http://localhost:5173',
  'https://autorizanf.pages.dev',
];

// CORS restrito: só as origens conhecidas e os previews do Pages
app.use(
  '*',
  cors({
    origin: (origem) => {
      if (ORIGENS_PERMITIDAS.includes(origem)) return origem;
      // Previews do Cloudflare Pages: https://<hash>.autorizanf.pages.dev
      if (origem.endsWith('.autorizanf.pages.dev') && origem.startsWith('https://')) {
        return origem;
      }
      return null; // origem não permitida
    },
  })
);

// Saúde básica do serviço
app.get('/api/health', (c) => {
  return c.json({
    ok: true,
    servico: 'autorizanf-api',
    hora: new Date().toISOString(),
  });
});

// Saúde do banco: prova que o D1 está ligado e migrado
app.get('/api/health/db', async (c) => {
  try {
    const resultado = await c.env.DB.prepare(
      'SELECT count(*) as total FROM gestores'
    ).first<{ total: number }>();

    return c.json({ ok: true, gestores: resultado?.total ?? 0 });
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : String(erro);
    return c.json({ ok: false, erro: mensagem }, 500);
  }
});

// Rotas de negócio (Etapa 1: gestores + notas)
app.route('/api/gestores', gestoresRouter);
app.route('/api/notas', notasRouter);

// Erro não tratado vira JSON no mesmo formato do resto da API
app.onError((erro, c) => {
  console.error('Erro não tratado:', erro);
  return c.json({ ok: false, erro: 'Erro interno do servidor.' }, 500);
});

export default app;
