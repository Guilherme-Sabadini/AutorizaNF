// Página PERMANENTE do aprovador (/p/<token>) — a "aba" de cada aprovador.
// O token NÃO fica no banco: é DERIVADO por HMAC do id do gestor com o
// TOKEN_SECRET (lib/tokens.ts, tokenPaginaAprovador) — o link é sempre o mesmo
// pra cada aprovador e quem não tem o secret não forja. A 2ª camada é o PIN do
// gestor (igual ao magic link), com o MESMO bloqueio persistido por gestor.
// Aqui o aprovador vê TODAS as notas pendentes no nome dele (recebida +
// enviada_gestor, fora as da rota de estoque) e autoriza/recusa uma a uma.
import { Hono, type Context } from 'hono';
import { hashToken, tokenPaginaAprovador } from '../lib/tokens';
import { compararEmTempoConstante } from '../lib/senha';
import {
  estaBloqueado,
  registrarErro,
  zerarErros,
  MENSAGEM_BLOQUEIO,
} from '../lib/bloqueio';
import { normalizarPlacas } from '../lib/placa';
import { verificarLotesConcluidos } from '../lib/lote';
import { emitirPasseArquivo, passeArquivoValido, paginaPasseVencido } from './publico';
import { coletarArquivos, primeiroTexto, salvarAnexos } from '../lib/anexos';
import { devolverNota, aprovadoresParaIndicar } from '../lib/devolucao';

type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
  TOKEN_SECRET: string;
  SESSION_SECRET: string;
};

const aprovadorRouter = new Hono<{ Bindings: Bindings }>();

// ---- Rate limiting básico (por IP, janela de 1 minuto) — igual ao publico ----
const LIMITE_POR_MINUTO = 30;
const janelas = new Map<string, { contagem: number; zeraEm: number }>();

function estourouLimite(ip: string): boolean {
  const agora = Date.now();
  const janela = janelas.get(ip);
  if (!janela || agora > janela.zeraEm) {
    if (janelas.size > 5000) janelas.clear();
    janelas.set(ip, { contagem: 1, zeraEm: agora + 60_000 });
    return false;
  }
  janela.contagem += 1;
  return janela.contagem > LIMITE_POR_MINUTO;
}

aprovadorRouter.use('*', async (c, next) => {
  const ip = c.req.header('cf-connecting-ip') ?? 'desconhecido';
  if (estourouLimite(ip)) {
    return c.json({ ok: false, erro: 'Muitas tentativas. Aguarde um minuto e tente de novo.' }, 429);
  }
  await next();
});

// ---- Resolução do token permanente ----

type GestorResolvido = {
  id: string;
  nome: string;
  tipo: string;
  pin_hash: string | null;
};

/** Descobre de QUEM é o token: computa o token esperado de cada gestor ativo e
 *  compara em tempo constante. São poucos gestores (~10), custo desprezível. */
async function resolverGestor(env: Bindings, tokenApresentado: string): Promise<GestorResolvido | null> {
  if (!/^[a-f0-9]{64}$/.test(tokenApresentado)) return null;

  const { results: gestores } = await env.DB.prepare(
    `SELECT id, nome, tipo, pin_hash FROM gestores WHERE ativo = 1`
  ).all<GestorResolvido>();

  for (const g of gestores) {
    const esperado = await tokenPaginaAprovador(g.id, env.TOKEN_SECRET);
    if (compararEmTempoConstante(tokenApresentado, esperado)) return g;
  }
  return null;
}

/** Valida o PIN com o bloqueio persistido no D1 (mesma chave `pin:<gestor>` do
 *  magic link — os contadores são compartilhados de propósito). Devolve uma
 *  Response de erro pronta, ou null quando o acesso está liberado. */
async function validarPin(
  c: Context<{ Bindings: Bindings }>,
  gestor: GestorResolvido,
  pinApresentado: unknown
): Promise<Response | null> {
  if (!gestor.pin_hash) return null; // gestor sem PIN definido

  const chave = `pin:${gestor.id}`;
  if (await estaBloqueado(c.env.DB, chave)) {
    return c.json({ ok: false, erro: MENSAGEM_BLOQUEIO }, 429);
  }

  if (typeof pinApresentado === 'string' && /^\d{4,6}$/.test(pinApresentado)) {
    const hash = await hashToken(pinApresentado, c.env.SESSION_SECRET);
    if (compararEmTempoConstante(hash, gestor.pin_hash)) {
      await zerarErros(c.env.DB, chave);
      return null;
    }
  }

  const { bloqueou } = await registrarErro(c.env.DB, chave);
  if (bloqueou) {
    // D4 do plano Mesa: o bloqueio pela página fixa não deixava trilha nenhuma
    // (o magic link audita desde sempre). Evento sem nota (nota_id NULL) —
    // melhor esforço, nunca derruba a resposta.
    try {
      await c.env.DB.prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         VALUES (?, NULL, 'pin_bloqueado', ?, ?, ?, ?)`
      )
        .bind(
          crypto.randomUUID(),
          JSON.stringify({ gestor_id: gestor.id, origem: 'pagina_aprovador' }),
          c.req.header('cf-connecting-ip') ?? null,
          c.req.header('user-agent') ?? null,
          new Date().toISOString()
        )
        .run();
    } catch (erro) {
      console.error('Auditoria do bloqueio de PIN falhou (resposta segue):', erro);
    }
    return c.json({ ok: false, erro: MENSAGEM_BLOQUEIO }, 429);
  }
  return c.json({ ok: false, erro: 'PIN incorreto.' }, 401);
}

// ---- Formato da fila (mesmo shape da área do estoque) ----

type LinhaFila = {
  id: string;
  tipo: string;
  numero: string | null;
  serie: string | null;
  emitente_nome: string | null;
  emitente_cnpj: string | null;
  uf_emitente: string | null;
  valor: number | null;
  natureza_operacao: string | null;
  data_emissao: string | null;
  placa: string | null;
  placas: string | null;
  itens_json: string | null;
  resumo_ia: string | null;
  forn_resumo_padrao: string | null;
  pede_estoque: number;
  codigos_itens: string | null;
  arquivo_r2_key: string | null;
  danfe_r2_key: string | null;
  criada_em: string;
};

/** Itens/serviços do mais caro pro mais barato; cada item leva o `indice`
 *  ORIGINAL no itens_json. JSON quebrado vira []. */
function itensOrdenados(
  itensJson: string | null
): { indice: number; descricao: string; valor: number | null }[] {
  if (!itensJson) return [];
  let itens: unknown;
  try {
    itens = JSON.parse(itensJson);
  } catch {
    return [];
  }
  if (!Array.isArray(itens)) return [];
  return itens
    .map((item, indice) => ({ item, indice }))
    .filter(
      (x): x is { item: { descricao: string; valor: number | null }; indice: number } =>
        !!x.item && typeof (x.item as { descricao?: unknown }).descricao === 'string'
    )
    .map((x) => ({
      indice: x.indice,
      descricao: x.item.descricao,
      valor: typeof x.item.valor === 'number' ? x.item.valor : null,
    }))
    .sort((a, b) => (b.valor ?? -1) - (a.valor ?? -1));
}

/** Lista canônica de placas, com fallback pra placa única. */
function lerPlacas(placasJson: string | null, placa: string | null): string[] {
  if (placasJson) {
    try {
      const v = JSON.parse(placasJson);
      if (Array.isArray(v)) return normalizarPlacas(v as unknown[] as string[]);
    } catch {
      // JSON corrompido: cai no fallback
    }
  }
  return placa ? normalizarPlacas([placa]) : [];
}

/** Códigos de estoque já gravados nesta nota. JSON quebrado vira null. */
function lerCodigos(
  codigosJson: string | null
): { lista?: string[] | null; itens: (string | null)[] | null; geral: string | null; por: string; em: string } | null {
  if (!codigosJson) return null;
  try {
    const v = JSON.parse(codigosJson);
    if (v && typeof v === 'object') return v;
  } catch {
    // ignora
  }
  return null;
}

function itemFila(n: LinhaFila) {
  return {
    nota_id: n.id,
    tipo: n.tipo,
    numero: n.numero,
    serie: n.serie,
    emitente_nome: n.emitente_nome,
    emitente_cnpj: n.emitente_cnpj,
    uf_emitente: n.uf_emitente,
    valor: n.valor,
    natureza_operacao: n.natureza_operacao,
    data_emissao: n.data_emissao,
    // "Ver a nota" aparece quando há PDF do documento OU o DANFE gerado do XML.
    tem_pdf: (n.arquivo_r2_key?.endsWith('.pdf') || !!n.danfe_r2_key) ?? false,
    placas: lerPlacas(n.placas, n.placa),
    // 1 = esta nota pede código de estoque (flag da nota OU do fornecedor).
    pede_estoque: n.pede_estoque === 1,
    itens: itensOrdenados(n.itens_json),
    codigos: lerCodigos(n.codigos_itens),
    resumo_ia: n.resumo_ia ?? (n.forn_resumo_padrao?.trim() || null),
  };
}

// ---- Rotas ----

// GET /api/aprovador/:token — valida o link permanente e diz se precisa de PIN.
// NÃO devolve nota nenhuma aqui: os dados só saem na /fila, depois do PIN.
aprovadorRouter.get('/:token', async (c) => {
  const gestor = await resolverGestor(c.env, c.req.param('token'));
  if (!gestor) return c.json({ ok: false, erro: 'Este link não é válido.' }, 404);

  return c.json({
    ok: true,
    gestor_nome: gestor.nome,
    precisa_pin: gestor.pin_hash !== null,
  });
});

// POST /api/aprovador/:token/fila — { pin? } — valida o PIN e devolve TODAS as
// notas pendentes no nome do aprovador (recebida + enviada_gestor), fora as da
// rota de estoque (essas são da fila compartilhada do estoque).
aprovadorRouter.post('/:token/fila', async (c) => {
  const gestor = await resolverGestor(c.env, c.req.param('token'));
  if (!gestor) return c.json({ ok: false, erro: 'Este link não é válido.' }, 404);

  let corpo: { pin?: unknown } = {};
  try {
    corpo = await c.req.json();
  } catch {
    // sem corpo: só vale se o gestor não tiver PIN
  }
  const erroPin = await validarPin(c, gestor, corpo.pin);
  if (erroPin) return erroPin;

  const { results } = await c.env.DB.prepare(
    `SELECT n.id, n.tipo, n.numero, n.serie, n.emitente_nome, n.emitente_cnpj,
            n.uf_emitente, n.valor, n.natureza_operacao, n.data_emissao, n.placa, n.placas,
            n.itens_json, n.resumo_ia, n.codigos_itens, n.arquivo_r2_key, n.danfe_r2_key,
            n.criada_em,
            f.resumo_padrao AS forn_resumo_padrao,
            (n.estoque = 1 OR COALESCE(f.estoque, 0) = 1) AS pede_estoque
     FROM notas n
     LEFT JOIN fornecedores f ON f.cnpj = n.emitente_cnpj
     WHERE n.gestor_id = ?
       AND n.status IN ('recebida', 'enviada_gestor')
       -- Nota DESCARTADA (lixeira) NUNCA aparece pro aprovador (26/07/2026):
       -- os dois caminhos de envio do admin já barravam, mas esta fila é
       -- montada direto pelo gestor_id — sem isto, nota arquivada (carga da
       -- JBS, energia, insumo) aparecia na aba dele e podia ser AUTORIZADA,
       -- caindo na fila a pagar. Eram 34 notas / R$ 2,26 mi em produção.
       AND n.descartada = 0
       AND NOT (n.rota_estoque = 1 OR COALESCE(f.rota_estoque, 0) = 1)
       -- Carga transportada e guia de tributo NUNCA são decisão de aprovador
       -- (10/08: 3 notas de carga da JBS — R$ 592 mil — estavam nesta fila
       -- porque a classe não era filtrada aqui; um toque em Autorizar e iam
       -- pra fila a pagar).
       AND COALESCE(n.classe, 'nota') NOT IN ('carga', 'guia')
     ORDER BY n.criada_em ASC`
  )
    .bind(gestor.id)
    .all<LinhaFila>();

  // Passe curto pra abrir o documento (o <a href> não manda PIN) — só é
  // emitido DEPOIS do PIN conferido acima. Mesmo esquema do magic link.
  const acessoArquivos = await emitirPasseArquivo(c.env, gestor.id);

  return c.json({
    ok: true,
    gestor_nome: gestor.nome,
    acesso_arquivos: acessoArquivos,
    pendentes: results.map(itemFila),
    // Item 5: pra quem ele pode redirecionar uma nota que não é dele.
    aprovadores: await aprovadoresParaIndicar(c.env.DB, gestor.id),
  });
});

// POST /api/aprovador/:token/nao-e-minha — { pin?, nota_id, destino?,
// observacao? } — item 5: devolver a nota mal roteada sem sair do sistema.
// Mesma regra do magic link (lib/devolucao.ts).
aprovadorRouter.post('/:token/nao-e-minha', async (c) => {
  const gestor = await resolverGestor(c.env, c.req.param('token'));
  if (!gestor) return c.json({ ok: false, erro: 'Este link não é válido.' }, 404);

  let corpo: { pin?: unknown; nota_id?: unknown; destino?: unknown; observacao?: unknown } = {};
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const erroPin = await validarPin(c, gestor, corpo.pin);
  if (erroPin) return erroPin;

  const notaId = typeof corpo.nota_id === 'string' ? corpo.nota_id : '';
  if (!notaId) return c.json({ ok: false, erro: 'Informe a nota.' }, 400);

  const r = await devolverNota(c.env.DB, {
    notaId,
    gestorId: gestor.id,
    gestorNome: gestor.nome,
    destinoGestorId:
      typeof corpo.destino === 'string' && corpo.destino.trim() !== '' ? corpo.destino.trim() : null,
    observacao: typeof corpo.observacao === 'string' ? corpo.observacao : null,
    origem: 'pagina_aprovador',
    ip: c.req.header('cf-connecting-ip') ?? null,
    userAgent: c.req.header('user-agent') ?? null,
  });
  if (!r.ok) return c.json({ ok: false, erro: r.erro }, r.http);
  return c.json({ ok: true, nota_id: notaId, destino_nome: r.destino_nome, sem_conhecimento: r.sem_conhecimento });
});

// POST /api/aprovador/:token/responder — { pin?, nota_id, decisao, motivo?,
// ressalva?, codigos_lista? } — autoriza/recusa UMA nota da fila. Aqui a nota
// pode estar 'recebida' (ainda não enviada por link) OU 'enviada_gestor' — a
// página permanente mostra as duas; a transição é atômica de qualquer forma.
aprovadorRouter.post('/:token/responder', async (c) => {
  const gestor = await resolverGestor(c.env, c.req.param('token'));
  if (!gestor) return c.json({ ok: false, erro: 'Este link não é válido.' }, 404);

  let corpo: {
    pin?: unknown;
    nota_id?: unknown;
    decisao?: unknown;
    motivo?: unknown;
    ressalva?: unknown;
    codigos_lista?: unknown;
  };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  const erroPin = await validarPin(c, gestor, corpo.pin);
  if (erroPin) return erroPin;

  const notaId = corpo.nota_id;
  if (typeof notaId !== 'string' || notaId === '') {
    return c.json({ ok: false, erro: 'Nota não informada.' }, 400);
  }

  const decisao = corpo.decisao;
  if (decisao !== 'autorizar' && decisao !== 'recusar') {
    return c.json({ ok: false, erro: "Decisão inválida — use 'autorizar' ou 'recusar'." }, 400);
  }

  let motivo: string | null = null;
  if (decisao === 'recusar') {
    motivo = typeof corpo.motivo === 'string' ? corpo.motivo.trim() : '';
    if (motivo.length < 10) {
      return c.json({ ok: false, erro: 'Explique o motivo da recusa (pelo menos 10 caracteres).' }, 400);
    }
  }

  // "Autorizar com observação" (C1) — ressalva opcional só na autorização.
  let ressalva: string | null = null;
  if (decisao === 'autorizar' && typeof corpo.ressalva === 'string' && corpo.ressalva.trim() !== '') {
    ressalva = corpo.ressalva.trim();
  }

  // Lista LIVRE de códigos de estoque (mesmo formato novo da área do estoque)
  // — opcional, só na autorização.
  const REGEX_CODIGO = /^[A-Za-z0-9 ._/-]{1,40}$/;
  let codigosJson: string | null = null;
  if (decisao === 'autorizar' && corpo.codigos_lista !== undefined) {
    if (!Array.isArray(corpo.codigos_lista)) {
      return c.json({ ok: false, erro: 'Lista de códigos inválida.' }, 400);
    }
    const lista: string[] = [];
    for (const entrada of corpo.codigos_lista) {
      const codigo = typeof entrada === 'string' ? entrada.trim() : '';
      if (codigo === '') continue; // campo em branco: ignora
      if (!REGEX_CODIGO.test(codigo)) {
        return c.json(
          { ok: false, erro: 'Código de estoque inválido — use letras, números, ponto, hífen ou barra (até 40).' },
          400
        );
      }
      lista.push(codigo);
    }
    if (lista.length > 50) {
      return c.json({ ok: false, erro: 'Muitos códigos (máximo 50).' }, 400);
    }
    if (lista.length > 0) {
      codigosJson = JSON.stringify({
        lista,
        itens: null,
        geral: null,
        por: gestor.nome,
        em: new Date().toISOString(),
      });
    }
  }

  // A nota tem que ser DO aprovador do link, estar pendente e NÃO estar
  // descartada (a lixeira do admin tira a nota do fluxo — ver a fila acima).
  const nota = await c.env.DB.prepare(
    'SELECT id, gestor_id, status, descartada, classe FROM notas WHERE id = ?'
  )
    .bind(notaId)
    .first<{ id: string; gestor_id: string | null; status: string; descartada: number; classe: string | null }>();
  if (!nota || !nota.gestor_id || nota.gestor_id !== gestor.id || nota.descartada === 1) {
    return c.json({ ok: false, erro: 'Esta nota não faz parte da sua fila.' }, 404);
  }
  // Carga/guia nunca é decisão de aprovador (10/08) — mesmo por página aberta
  // antes do conserto, responder é recusado.
  if (['carga', 'guia'].includes(nota.classe ?? 'nota')) {
    return c.json({ ok: false, erro: 'Esta nota não é de aprovação (carga/tributo) — o escritório trata.' }, 404);
  }

  const agora = new Date().toISOString();
  const novoStatus = decisao === 'autorizar' ? 'autorizada' : 'recusada';
  // COALESCE preserva códigos já registrados quando esta resposta não traz
  // nenhum (ex.: códigos digitados antes, decisão agora).
  const atualizacao = await c.env.DB.prepare(
    `UPDATE notas SET status = ?, motivo_recusa = ?, ressalva = ?,
            codigos_itens = COALESCE(?, codigos_itens), respondida_em = ?, decisao_origem = 'pagina_aprovador',
            decidido_por = ?, atualizada_em = ?
     WHERE id = ? AND status IN ('recebida', 'enviada_gestor')`
  )
    .bind(novoStatus, motivo, ressalva, codigosJson, agora, gestor.nome, agora, notaId)
    .run();
  if (atualizacao.meta.changes !== 1) {
    return c.json({ ok: false, erro: 'Esta nota já foi respondida.', situacao: 'respondida' }, 409);
  }

  const detalhes: Record<string, unknown> = { origem: 'pagina_aprovador', por: gestor.nome };
  if (motivo) detalhes.motivo = motivo;
  if (ressalva) detalhes.ressalva = ressalva;
  if (codigosJson) detalhes.codigos_estoque = JSON.parse(codigosJson);
  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      notaId,
      novoStatus,
      JSON.stringify(detalhes),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    )
    .run();

  // Se esta decisão fechou algum lote enviado por link, o sino avisa. Roda em
  // background — nunca atrasa nem quebra a resposta ao aprovador.
  const verificacaoLote = verificarLotesConcluidos(c.env.DB, notaId, agora);
  try {
    c.executionCtx.waitUntil(verificacaoLote);
  } catch {
    void verificacaoLote; // ambiente sem waitUntil (teste local)
  }

  // D3: cada resposta renova o passe de arquivos (sessão longa não expira no meio)
  const novoAcesso = gestor.pin_hash ? await emitirPasseArquivo(c.env, gestor.id) : null;
  return c.json({ ok: true, resultado: novoStatus, respondida_em: agora, nota_id: notaId, acesso_arquivos: novoAcesso });
});

// POST /api/aprovador/:token/anexo — multipart { pin?, nota_id, arquivos[] } —
// o aprovador anexa UMA ou VÁRIAS fotos/PDFs à nota da fila dele (ex.: foto do
// serviço, comprovante). Guardas: token permanente + PIN (igual /responder) + a
// nota tem que ser DELE e ainda estar pendente (recebida/enviada_gestor). Salva
// no R2 (anexos/{nota_id}/...) e vira anexo da nota pro admin ver no detalhe.
aprovadorRouter.post('/:token/anexo', async (c) => {
  const gestor = await resolverGestor(c.env, c.req.param('token'));
  if (!gestor) return c.json({ ok: false, erro: 'Este link não é válido.' }, 404);

  let corpo: Record<string, unknown>;
  try {
    corpo = (await c.req.parseBody({ all: true })) as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, erro: "Envie o(s) arquivo(s) no campo 'arquivos'." }, 400);
  }

  const erroPin = await validarPin(c, gestor, primeiroTexto(corpo['pin']));
  if (erroPin) return erroPin;

  const notaId = primeiroTexto(corpo['nota_id']);
  if (!notaId) return c.json({ ok: false, erro: 'Nota não informada.' }, 400);

  const arquivos = coletarArquivos(corpo);
  if (arquivos.length === 0) {
    return c.json({ ok: false, erro: "Envie ao menos um anexo no campo 'arquivos'." }, 400);
  }

  const nota = await c.env.DB.prepare(
    'SELECT id, gestor_id, status, descartada FROM notas WHERE id = ?'
  )
    .bind(notaId)
    .first<{ id: string; gestor_id: string | null; status: string; descartada: number }>();
  if (!nota || !nota.gestor_id || nota.gestor_id !== gestor.id || nota.descartada === 1) {
    return c.json({ ok: false, erro: 'Esta nota não faz parte da sua fila.' }, 404);
  }
  if (nota.status !== 'recebida' && nota.status !== 'enviada_gestor') {
    return c.json({ ok: false, erro: 'Esta nota já foi respondida.', situacao: 'respondida' }, 409);
  }

  const r = await salvarAnexos(c.env, {
    notaId,
    arquivos,
    tipo: 'outro',
    origem: 'aprovador',
    por: gestor.nome,
    ip: c.req.header('cf-connecting-ip') ?? null,
    userAgent: c.req.header('user-agent') ?? null,
  });
  if (!r.ok) return c.json({ ok: false, erro: r.erro }, r.status);

  return c.json({ ok: true, nota_id: notaId, anexos: r.salvos.map((a) => ({ id: a.id, nome: a.nome })) });
});

// ---- Servir o documento (mesmas guardas: token + passe pós-PIN) ----

function servirR2(objeto: R2ObjectBody, ehPdf: boolean): Response {
  return new Response(objeto.body, {
    status: 200,
    headers: {
      'X-Content-Type-Options': 'nosniff',
      'Content-Type': ehPdf ? 'application/pdf' : 'application/xml',
      'Content-Disposition': 'inline',
    },
  });
}

// GET /api/aprovador/:token/arquivo?nota=<id>&acesso=<passe> — stream do
// documento da nota. Gestor COM PIN só recebe com o passe emitido pela /fila
// (o <a href> não manda PIN). Quando o documento é XML mas há DANFE gerado,
// serve o DANFE (PDF) — mesmo espírito do magic link e da área do estoque.
aprovadorRouter.get('/:token/arquivo', async (c) => {
  const gestor = await resolverGestor(c.env, c.req.param('token'));
  if (!gestor) return c.json({ ok: false, erro: 'Arquivo não encontrado' }, 404);

  if (gestor.pin_hash) {
    const passe = c.req.query('acesso');
    if (!(await passeArquivoValido(c.env, gestor.id, passe))) {
      return paginaPasseVencido(); // D3: aba do gestor, não JSON cru
    }
  }

  const notaId = c.req.query('nota');
  if (!notaId) return c.json({ ok: false, erro: 'Arquivo não encontrado' }, 404);

  const nota = await c.env.DB.prepare(
    `SELECT id, gestor_id, descartada, arquivo_r2_key, danfe_r2_key FROM notas WHERE id = ?`
  )
    .bind(notaId)
    .first<{
      id: string;
      gestor_id: string | null;
      descartada: number;
      arquivo_r2_key: string | null;
      danfe_r2_key: string | null;
    }>();
  if (!nota || !nota.gestor_id || nota.gestor_id !== gestor.id || nota.descartada === 1) {
    return c.json({ ok: false, erro: 'Arquivo não encontrado' }, 404);
  }

  // PDF do próprio documento (DANFE impresso/DANFSe) tem prioridade.
  if (nota.arquivo_r2_key?.endsWith('.pdf')) {
    const objeto = await c.env.STORAGE.get(nota.arquivo_r2_key);
    if (objeto) return servirR2(objeto, true);
  }
  // XML → DANFE gerado, quando existir.
  if (nota.danfe_r2_key) {
    const objeto = await c.env.STORAGE.get(nota.danfe_r2_key);
    if (objeto) return servirR2(objeto, true);
  }
  // Sobra o XML cru (fallback).
  if (nota.arquivo_r2_key) {
    const objeto = await c.env.STORAGE.get(nota.arquivo_r2_key);
    if (objeto) return servirR2(objeto, nota.arquivo_r2_key.endsWith('.pdf'));
  }
  return c.json({ ok: false, erro: 'Arquivo não encontrado' }, 404);
});

export default aprovadorRouter;
