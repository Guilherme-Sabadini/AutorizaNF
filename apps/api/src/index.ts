// AutorizaNF API — Worker principal (Hono + D1 + R2)
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import gestoresRouter from './routes/gestores';
import fornecedoresRouter from './routes/fornecedores';
import categoriasRouter from './routes/categorias';
import guiasRouter from './routes/guias';
import lotesRouter from './routes/lotes';
import avisosRouter from './routes/avisos';
import configuracoesRouter from './routes/configuracoes';
import delegacoesRouter from './routes/delegacoes';
import regrasRouter from './routes/regras';
import notasRouter from './routes/notas';
import veiculosRouter from './routes/veiculos';
import canonicosRouter from './routes/canonicos';
import custoRouter from './routes/custo';
import estoqueRouter from './routes/estoque';
import lembretesRouter from './routes/lembretes';
import postitsRouter from './routes/postits';
import publicoRouter from './routes/publico';
import aprovadorRouter from './routes/aprovador';
import importarRouter, {
  baixarLinksPendentes,
  criadorDeFatura,
  ingestorDfe,
  ingestorPdfNota,
  processarXmlImportado,
  gerarDocumentosAuxiliaresFaltantes,
  reprocessarPdfsDeNota,
} from './routes/importar';
import { executarRodadaDfe } from './lib/dfe-robo';
import { aprenderPadroesDeFornecedor } from './lib/aprendiz';
import { classificarFornecedoresSemCategoria } from './lib/ia-categoria-fornecedor';
import { enviarAgendados } from './lib/janela-envio';
import {
  processarEmailBoletos,
  reprocessarOrfaos,
  reavaliarPendenciasAntigas,
} from './lib/email-boletos';
import { classificarSombraLote } from './lib/ia-classificador';
import descartesRouter from './routes/descartes';
import emailsRouter from './routes/emails';
import mesaRouter from './routes/mesa';
import adminRouter from './routes/admin';
import usuariosRouter from './routes/usuarios';
import {
  exigirAutenticacao,
  bloquearLeituraSomente,
  bloquearEstoque,
  exigirEscritaConfig,
  exigirPapel,
  type Variables,
} from './middleware/autenticacao';
import { limparRegistrosAntigos, limparDescartesAntigos } from './lib/limpeza';
import {
  gerarAvisosSlaParado,
  gerarAvisosContasRecorrentes,
  gerarAvisosTrocaPrecipitada,
  gerarAvisosAplicacaoDivergente,
  gerarAvisosIngestao,
  gerarResumoDescartes,
  gerarAvisosRecorrenteSemNota,
  gerarAvisoBuracosNsu,
} from './lib/avisos';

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
  /** Chave da importação automática de XML — `npx wrangler secret put INGEST_API_KEY` */
  INGEST_API_KEY?: string;
  /** Certificado A1 (mTLS) do robô de NF-e na nuvem — [[mtls_certificates]] no wrangler.toml */
  SEFAZ_CERT?: { fetch: (url: string, init?: RequestInit) => Promise<Response> };
};

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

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
    // Rota pública — o detalhe do erro do banco fica só no log (a mensagem
    // crua expunha nome de tabela/detalhe interno do D1 pra qualquer um)
    console.error('health/db falhou:', erro);
    return c.json({ ok: false, erro: 'Banco indisponível.' }, 500);
  }
});

// Login/logout/sessão/senha — o login em si não exige sessão (as rotas que
// precisam de sessão fazem a checagem internamente)
app.route('/api/admin', adminRouter);

// Autorização por papel (RBAC, migration 0026):
//  - Operacional (notas, fornecedores, categorias, guias, avisos): leitura pra
//    qualquer autenticado; escrita bloqueada pro visualizador.
const GRUPOS_OPERACIONAIS = [
  '/api/notas',
  '/api/veiculos',
  '/api/canonicos',
  '/api/custo',
  '/api/fornecedores',
  '/api/categorias',
  '/api/guias',
  '/api/avisos',
  '/api/lotes',
  '/api/descartes',
  '/api/mesa',
  '/api/emails',
];
for (const base of GRUPOS_OPERACIONAIS) {
  app.use(base, exigirAutenticacao, bloquearEstoque, bloquearLeituraSomente);
  app.use(`${base}/*`, exigirAutenticacao, bloquearEstoque, bloquearLeituraSomente);
}

//  - Configuração (gestores, configuracoes, delegacoes, regras): leitura pra
//    qualquer autenticado; escrita só administrador+ (bloqueia operador também).
const GRUPOS_CONFIG = [
  '/api/gestores',
  '/api/configuracoes',
  '/api/delegacoes',
  '/api/regras',
];
for (const base of GRUPOS_CONFIG) {
  app.use(base, exigirAutenticacao, bloquearEstoque, exigirEscritaConfig);
  app.use(`${base}/*`, exigirAutenticacao, bloquearEstoque, exigirEscritaConfig);
}

//  - Usuários (a área "só eu vejo"): tudo só pro admin principal.
app.use('/api/usuarios', exigirAutenticacao, exigirPapel('admin_principal'));
app.use('/api/usuarios/*', exigirAutenticacao, exigirPapel('admin_principal'));

//  - Lembretes (agenda PESSOAL, privada por usuário): basta estar autenticado.
//    Sem bloquearLeituraSomente de propósito — até o visualizador cuida da
//    própria lista; cada rota filtra por usuario_id, ninguém vê a do outro.
app.use('/api/lembretes', exigirAutenticacao, bloquearEstoque);
app.use('/api/lembretes/*', exigirAutenticacao, bloquearEstoque);

//  - Post-its (Etapa 5 do batch): pessoais/privados, mesma regra dos lembretes.
app.use('/api/postits', exigirAutenticacao, bloquearEstoque);
app.use('/api/postits/*', exigirAutenticacao, bloquearEstoque);

//  - Estoque (a fila do estoque): o dono da área (papel 'estoque') e operador+
//    (pra você conferir/gerenciar). NÃO leva bloquearEstoque — é a área DELE.
app.use('/api/estoque', exigirAutenticacao, exigirPapel('estoque', 'operador', 'administrador', 'admin_principal'));
app.use('/api/estoque/*', exigirAutenticacao, exigirPapel('estoque', 'operador', 'administrador', 'admin_principal'));

app.route('/api/gestores', gestoresRouter);
app.route('/api/fornecedores', fornecedoresRouter);
app.route('/api/categorias', categoriasRouter);
app.route('/api/guias', guiasRouter);
app.route('/api/avisos', avisosRouter);
app.route('/api/configuracoes', configuracoesRouter);
app.route('/api/delegacoes', delegacoesRouter);
app.route('/api/regras', regrasRouter);
app.route('/api/notas', notasRouter);
app.route('/api/veiculos', veiculosRouter);
app.route('/api/canonicos', canonicosRouter);
app.route('/api/custo', custoRouter);
app.route('/api/estoque', estoqueRouter);
app.route('/api/lembretes', lembretesRouter);
app.route('/api/postits', postitsRouter);
app.route('/api/lotes', lotesRouter);
app.route('/api/descartes', descartesRouter);
app.route('/api/mesa', mesaRouter);
app.route('/api/emails', emailsRouter);
app.route('/api/usuarios', usuariosRouter);

// Importação automática de XML (baixador de NFS-e) — autenticada por chave
// (X-API-Key), NÃO por sessão; a checagem fica dentro do próprio router.
app.route('/api/importar', importarRouter);

// Rotas PÚBLICAS do magic link (Etapa 2) — só o token as protege
app.route('/api/publico', publicoRouter);
// Página PERMANENTE do aprovador (/p/<token>) — token derivado por HMAC + PIN
app.route('/api/aprovador', aprovadorRouter);

// Erro não tratado vira JSON no mesmo formato do resto da API
app.onError((erro, c) => {
  console.error('Erro não tratado:', erro);
  return c.json({ ok: false, erro: 'Erro interno do servidor.' }, 500);
});

// Além do fetch (Hono), o Worker atende o Cron Trigger diário do wrangler.toml
// ([triggers]) — limpeza de sessões/tokens/contadores antigos (lib/limpeza.ts).
export default {
  fetch: app.fetch,
  // BOLETO POR EMAIL (29/07/2026): boletos@boletosbluetransportes.com entrega
  // aqui via Email Routing. O processamento inteiro mora em
  // lib/email-boletos.ts (allowlist, dedupe, linha digitável, casamento com a
  // nota, avisos) — e NUNCA decide nada, só preenche vencimento/anexa/avisa.
  // O XML de anexo entra pelo MESMO funil do robô da SEFAZ.
  async email(
    message: { from: string; to: string; raw: ReadableStream<Uint8Array>; rawSize: number },
    env: Bindings,
    ctx: { waitUntil(promessa: Promise<unknown>): void }
  ) {
    // O stream é de uso ÚNICO — buffra antes de qualquer coisa.
    const raw = await new Response(message.raw).arrayBuffer();
    await processarEmailBoletos(
      env,
      raw,
      { from: message.from, to: message.to },
      (bytes, nomeArquivo) =>
        processarXmlImportado(env, bytes, {
          nomeArquivo,
          empresaCnpjHeader: null,
          ip: null,
          userAgent: 'boleto-email',
          exigirDestinatarioGrupo: true,
          deixarNfseProRobo: true,
          waitUntil: (p) => ctx.waitUntil(p),
        }).then((r) => ({
          resultado: r.resultado,
          nota_id: 'nota_id' in r ? r.nota_id : null,
        })),
      // Fase 2 (modo sombra): a IA classifica em background o que a regra não
      // resolveu — só grava a opinião, nunca age.
      // ingerirPdfNota (06/08): PDF que é NOTA FISCAL (NFS-e/DANFE) vira nota
      // no sistema, com o próprio PDF como documento — pra ver e imprimir.
      {
        waitUntil: (p) => ctx.waitUntil(p),
        ingerirPdfNota: ingestorPdfNota(env, (p) => ctx.waitUntil(p)),
        // Fatura de consumo / guia lida pela IA vira nota sozinha (06/08).
        criarFatura: criadorDeFatura(env, (p) => ctx.waitUntil(p)),
      }
    );
  },
  scheduled(
    evento: unknown,
    env: Bindings,
    ctx: { waitUntil(promessa: Promise<unknown>): void }
  ) {
    // Robô de NF-e na nuvem (27/07/2026): o cron HORÁRIO ("23 * * * *") roda a
    // distribuição DFe e SÓ ela — o pacote diário continua exclusivo das
    // 03:00. Minuto :23 de propósito: o KMM tende a consultar na hora cheia,
    // e desencontrar os horários reduz o 656 da cota compartilhada.
    const padraoCron = (evento as { cron?: string })?.cron ?? '';
    // Item 1 — JANELA DE ARREPENDIMENTO: a cada 10 min, manda pro aprovador o
    // que venceu a janela. Rodada curtíssima (1 SELECT quando não há nada).
    if (padraoCron === '*/10 * * * *') {
      ctx.waitUntil(
        enviarAgendados(env)
          .then((r) => {
            if (r.enviadas > 0) console.log('Janela: ' + r.enviadas + ' nota(s) enviadas ao aprovador');
          })
          .catch((erro) => {
            console.error('Janela de arrependimento falhou:', erro);
          })
      );
      return;
    }
    if (padraoCron !== '0 3 * * *') {
      ctx.waitUntil(
        executarRodadaDfe(env, ingestorDfe(env, (p) => ctx.waitUntil(p)))
          .then((resumos) => {
            if (resumos.length > 0)
              console.log(
                'Rodada DFe:',
                resumos.map((r) => `${r.cnpj.slice(8, 12)}:${r.recebidos}r/${r.ingeridas}i${r.bloqueado_656 ? ' 656' : ''}`).join(' ')
              );
          })
          .catch((erro) => {
            console.error('Rodada DFe falhou:', erro);
          })
      );
      return;
    }
    ctx.waitUntil(
      limparRegistrosAntigos(env.DB).catch((erro) => {
        console.error('Limpeza periódica falhou:', erro);
      })
    );
    // Lixeira da importação: descartes não-revisáveis com 90+ dias saem do
    // banco e do R2 (mesma janela em que a Receita ainda re-entrega o XML).
    ctx.waitUntil(
      limparDescartesAntigos(env.DB, env.STORAGE).catch((erro) => {
        console.error('Limpeza da lixeira da importação falhou:', erro);
      })
    );
    // C3 do plano Mesa: robô mudo / filial sem baixar / fila da Receita crescendo
    ctx.waitUntil(
      gerarAvisosIngestao(env.DB, new Date()).catch((erro) => {
        console.error('Avisos de ingestão falharam:', erro);
      })
    );
    // D-3: resumo SEMANAL do filtro de posto (só roda segunda, fuso BR)
    ctx.waitUntil(
      gerarResumoDescartes(env.DB, new Date()).catch((erro) => {
        console.error('Resumo de descartes falhou:', erro);
      })
    );
    // C4: buracos no livro-razão de NSU (semanal, segunda BR)
    ctx.waitUntil(
      gerarAvisoBuracosNsu(env.DB, new Date()).catch((erro) => {
        console.error('Aviso de buracos de NSU falhou:', erro);
      })
    );
    // C5: fornecedor recorrente sem nota no mês (a partir do dia 25, fuso BR)
    ctx.waitUntil(
      gerarAvisosRecorrenteSemNota(env.DB, new Date()).catch((erro) => {
        console.error('Avisos de recorrente sem nota falharam:', erro);
      })
    );
    // Fase 2: o cron passou a AGIR sobre o SLA — nota parada há >48h vira aviso
    // na Central (dedupe por nota). Só medir não resolvia (a tela Desempenho já
    // media); agora o admin é avisado. Erro aqui nunca derruba a limpeza.
    ctx.waitUntil(
      gerarAvisosSlaParado(env.DB, new Date()).catch((erro) => {
        console.error('Avisos de SLA falharam:', erro);
      })
    );
    // Estágio 7: lembrete de vencimento das contas recorrentes no sino.
    ctx.waitUntil(
      gerarAvisosContasRecorrentes(env.DB, new Date()).catch((erro) => {
        console.error('Avisos de contas recorrentes falharam:', erro);
      })
    );
    // Etapa 9: peça essencial comprada de novo pra a mesma placa antes da hora.
    ctx.waitUntil(
      gerarAvisosTrocaPrecipitada(env.DB, new Date()).catch((erro) => {
        console.error('Avisos de troca precipitada falharam:', erro);
      })
    );
    // Reforma do Custo (0059): peça fora da aplicação conhecida (modelo novo).
    ctx.waitUntil(
      gerarAvisosAplicacaoDivergente(env.DB, new Date()).catch((erro) => {
        console.error('Avisos de aplicação divergente falharam:', erro);
      })
    );
    // Item A (boleto): auto-reprocesso do boleto órfão. Boleto chega antes da
    // nota (robô atrasa) e fica "sem nota"; à noite recasa sozinho quando a
    // nota já entrou. Pré-filtra por CNPJ+valor antes de baixar PDF; teto por
    // rodada. Nunca no robô — só aqui.
    ctx.waitUntil(
      reprocessarOrfaos(env)
        .then((r) => {
          if (r.casados > 0)
            console.log(`Auto-reprocesso de boletos: ${r.casados} casado(s) de ${r.baixados} lido(s)`);
        })
        .catch((erro) => {
          console.error('Auto-reprocesso de boletos falhou:', erro);
        })
    );
    // 07/08: categoria do fornecedor pela IA. 849 das 852 notas estavam sem
    // categoria, o que deixa CEGAS três lentes do Custo que já funcionam.
    // Uma chamada por fornecedor (não por nota), começando pelos que têm mais
    // notas — poucos fornecedores cobrem quase todo o gasto.
    ctx.waitUntil(
      classificarFornecedoresSemCategoria(env, 15)
        .then((r) => {
          if (r.aplicados > 0)
            console.log(`Categoria por IA: ${r.aplicados} fornecedor(es) de ${r.olhados}`);
        })
        .catch((erro) => {
          console.error('Categoria por IA falhou:', erro);
        })
    );
    // 07/08: o APRENDIZ. Observa 3 repetições iguais no histórico e preenche
    // o cadastro do fornecedor (prazo de pagamento, rota de estoque, aprovador
    // padrão). Só campo vazio — nunca discute com escolha feita à mão.
    ctx.waitUntil(
      aprenderPadroesDeFornecedor(env)
        .then((r) => {
          if (r.aplicados > 0) console.log(`Aprendiz: ${r.aplicados} padrão(ões) aprendido(s)`);
        })
        .catch((erro) => {
          console.error('Aprendiz de padrões falhou:', erro);
        })
    );
    // 06/08: reaplica nas pendências ANTIGAS as regras de descarte de hoje
    // (palavras do assunto + classe da IA). Sem isso, um comprovante que
    // chegou antes da regra existir fica na fila de trabalho pra sempre.
    ctx.waitUntil(
      reavaliarPendenciasAntigas(env)
        .then((r) => {
          if (r.arquivados > 0)
            console.log(`Pendências reavaliadas: ${r.arquivados} saíram da fila de ${r.olhados}`);
        })
        .catch((erro) => {
          console.error('Reavaliação de pendências falhou:', erro);
        })
    );
    // Fase 6 (06/08): tenta baixar o documento por trás dos links de fatura/
    // nota que chegaram sem anexo. O que não ceder o PDF (portal com login/JS)
    // fica na tela pra clique manual, com o motivo registrado.
    ctx.waitUntil(
      baixarLinksPendentes(env, (p) => ctx.waitUntil(p), 5)
        .then((r) => {
          if (r.tentados > 0)
            console.log(
              `Links: ${r.baixados} baixado(s) de ${r.tentados} tentado(s), ${r.viraramNota} viraram nota/boleto`
            );
        })
        .catch((erro) => {
          console.error('Busca de links falhou:', erro);
        })
    );
    // 06/08: PDF de NOTA FISCAL que chegou por email e ficou parado vira nota
    // no sistema (com o próprio PDF), aos poucos, toda madrugada.
    ctx.waitUntil(
      reprocessarPdfsDeNota(env, (p) => ctx.waitUntil(p), 10)
        .then((r) => {
          if (r.criadas > 0) console.log(`Notas em PDF do email: ${r.criadas} cadastrada(s)`);
        })
        .catch((erro) => {
          console.error('Reprocesso de PDFs de nota falhou:', erro);
        })
    );
    // 06/08: nota que entrou por XML e ficou sem PDF nenhum (NFS-e cujo DANFSe
    // oficial não veio) ganha o documento auxiliar DESENHADO, pra abrir e
    // imprimir. Se o oficial chegar depois pelo robô, ele sobrescreve.
    ctx.waitUntil(
      gerarDocumentosAuxiliaresFaltantes(env, 25)
        .then((r) => {
          if (r.gerados > 0) console.log(`Documentos auxiliares: ${r.gerados} desenhado(s)`);
        })
        .catch((erro) => {
          console.error('Geração de documentos auxiliares falhou:', erro);
        })
    );
    // Fase 2 (modo sombra): a IA classifica aos poucos o BACKLOG de anexos que
    // a regra não resolveu (scans, fotos, PDFs mudos) — só grava a opinião.
    ctx.waitUntil(
      classificarSombraLote(env, 10, criadorDeFatura(env, (p) => ctx.waitUntil(p)))
        .then((r) => {
          if (r.processados > 0)
            console.log(
              `Sombra: ${r.sugeridos} sugestão(ões) em ${r.processados} anexo(s), ${r.faturas} fatura(s) cadastrada(s)`
            );
        })
        .catch((erro) => {
          console.error('Classificador em sombra falhou:', erro);
        })
    );
  },
};
