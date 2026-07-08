// AutorizaNF API — Worker principal (Hono + D1 + R2)
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import gestoresRouter from './routes/gestores';
import fornecedoresRouter from './routes/fornecedores';
import guiasRouter from './routes/guias';
import avisosRouter from './routes/avisos';
import configuracoesRouter from './routes/configuracoes';
import notasRouter from './routes/notas';
import publicoRouter from './routes/publico';
import adminRouter from './routes/admin';
import { exigirAutenticacao } from './middleware/autenticacao';
import { limparRegistrosAntigos } from './lib/limpeza';

// Bindings do ambiente Cloudflare (definidos no wrangler.toml + secrets)
type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
  /** Secret do HMAC dos magic links — `npx wrangler secret put TOKEN_SECRET` */
  TOKEN_SECRET: string;
  /** URL do frontend, base dos magic links — [vars] no wrangler.toml */
  PUBLIC_BASE_URL: string;
  /** Senha da área admin — `npx wrangler secret put ADMIN_PASSWORD` */
  ADMIN_PASSWORD: string;
  /** Secret do HMAC da sessão admin — `npx wrangler secret put SESSION_SECRET` */
  SESSION_SECRET: string;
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
    // A sessão admin viaja no cabeçalho Authorization (não em cookie — ver
    // routes/admin.ts), então o navegador precisa de aval explícito pra mandá-lo.
    allowHeaders: ['Content-Type', 'Authorization'],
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

// Login/logout/sessão da área admin (Etapa 4) — o login em si não exige sessão
app.route('/api/admin', adminRouter);

// Rotas de negócio (Etapa 1: gestores + notas) — protegidas por sessão admin
app.use('/api/gestores', exigirAutenticacao);
app.use('/api/gestores/*', exigirAutenticacao);
app.use('/api/fornecedores', exigirAutenticacao);
app.use('/api/fornecedores/*', exigirAutenticacao);
app.use('/api/notas', exigirAutenticacao);
app.use('/api/notas/*', exigirAutenticacao);
app.use('/api/guias', exigirAutenticacao);
app.use('/api/guias/*', exigirAutenticacao);
app.use('/api/avisos', exigirAutenticacao);
app.use('/api/avisos/*', exigirAutenticacao);
app.use('/api/configuracoes', exigirAutenticacao);
app.use('/api/configuracoes/*', exigirAutenticacao);
app.route('/api/gestores', gestoresRouter);
app.route('/api/fornecedores', fornecedoresRouter);
app.route('/api/guias', guiasRouter);
app.route('/api/avisos', avisosRouter);
app.route('/api/configuracoes', configuracoesRouter);
app.route('/api/notas', notasRouter);

// Rotas PÚBLICAS do magic link (Etapa 2) — só o token as protege
app.route('/api/publico', publicoRouter);

// Erro não tratado vira JSON no mesmo formato do resto da API
app.onError((erro, c) => {
  console.error('Erro não tratado:', erro);
  return c.json({ ok: false, erro: 'Erro interno do servidor.' }, 500);
});

// Além do fetch (Hono), o Worker atende o Cron Trigger diário do wrangler.toml
// ([triggers]) — limpeza de sessões/tokens/contadores antigos (lib/limpeza.ts).
export default {
  fetch: app.fetch,
  scheduled(
    _evento: unknown,
    env: Bindings,
    ctx: { waitUntil(promessa: Promise<unknown>): void }
  ) {
    ctx.waitUntil(
      limparRegistrosAntigos(env.DB).catch((erro) => {
        console.error('Limpeza periódica falhou:', erro);
      })
    );
  },
};
