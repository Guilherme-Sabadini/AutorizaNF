// Rotas de gestores — leitura da lista e edição (tela de Configurações)
import { Hono } from 'hono';
import {
  hashToken,
  montarLinkPagina,
  normalizarBaseUrl,
  tokenPaginaAprovador,
} from '../lib/tokens';

type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
  /** Secret pro HMAC do PIN do gestor — mesmo secret da sessão admin */
  SESSION_SECRET: string;
  /** Secret que deriva o token da página permanente do aprovador (/p/…) */
  TOKEN_SECRET: string;
  /** Base https dos links públicos (mesma dos magic links) */
  PUBLIC_BASE_URL: string;
};

const gestoresRouter = new Hono<{ Bindings: Bindings }>();

// Siglas válidas das 27 unidades federativas do Brasil (26 estados + DF)
const UFS_VALIDAS = new Set([
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
]);

// Converte a coluna ufs (string JSON no banco) em array de siglas, sem quebrar
function lerUfsDoBanco(ufsJson: string): string[] {
  try {
    const lidas = JSON.parse(ufsJson);
    if (Array.isArray(lidas)) return lidas;
  } catch {
    // ufs mal formatado no banco: devolve [] em vez de quebrar
  }
  return [];
}

// Validação de WhatsApp (E.164 sem "+", só dígitos, 10-15, começando com 55)
function validarWhatsapp(valor: unknown): { ok: true; valor: string } | { ok: false; erro: string } {
  if (typeof valor !== 'string') {
    return { ok: false, erro: 'Informe o número de WhatsApp.' };
  }
  const limpo = valor.trim();
  if (!/^\d{10,15}$/.test(limpo)) {
    return {
      ok: false,
      erro: 'O WhatsApp deve ter só números (sem +, espaços ou traços), entre 10 e 15 dígitos.',
    };
  }
  if (!limpo.startsWith('55')) {
    return {
      ok: false,
      erro: 'O WhatsApp deve começar com 55 (código do Brasil). Ex.: 5549999999999.',
    };
  }
  return { ok: true, valor: limpo };
}

// GET /api/gestores — lista todos os destinatários (ufs vira array de siglas).
// Devolve só `tem_pin` (boolean) — o hash do PIN NUNCA sai da API.
gestoresRouter.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, nome, tipo, regiao, whatsapp, ufs, pin_hash, ativo FROM gestores ORDER BY tipo, nome'
  ).all<{
    id: string;
    nome: string;
    tipo: string;
    regiao: string | null;
    whatsapp: string;
    ufs: string;
    pin_hash: string | null;
    ativo: number;
  }>();

  const gestores = results.map((gestor) => {
    // A coluna ufs guarda uma string JSON, ex.: '["PR","SC"]'
    return {
      id: gestor.id,
      nome: gestor.nome,
      tipo: gestor.tipo,
      regiao: gestor.regiao,
      whatsapp: gestor.whatsapp,
      ufs: lerUfsDoBanco(gestor.ufs),
      tem_pin: gestor.pin_hash !== null,
      ativo: gestor.ativo === 1,
    };
  });

  return c.json({ ok: true, gestores });
});

// GET /api/gestores/:id/link-pagina — devolve o link PERMANENTE da página do
// aprovador (/p/<token derivado>), pro admin copiar e mandar por fora.
// Gestores de manutenção ficam de fora (decisão do Guilherme: eles seguem no
// fluxo do magic link até existir uma página própria pra eles).
gestoresRouter.get('/:id/link-pagina', async (c) => {
  const id = c.req.param('id');
  const gestor = await c.env.DB.prepare('SELECT id, tipo, ativo FROM gestores WHERE id = ?')
    .bind(id)
    .first<{ id: string; tipo: string; ativo: number }>();
  if (!gestor) return c.json({ ok: false, erro: 'Destinatário não encontrado.' }, 404);
  if (gestor.tipo === 'manutencao') {
    return c.json(
      { ok: false, erro: 'Gestores de manutenção não têm página permanente — eles usam o link de autorização do WhatsApp.' },
      400
    );
  }
  if (gestor.ativo !== 1) {
    return c.json(
      { ok: false, erro: 'Este aprovador está inativo — a página dele não aceita acesso. Ative-o antes de compartilhar o link.' },
      400
    );
  }

  // Mesma trava do envio de WhatsApp: base inválida barra aqui, nunca sai link torto.
  let base: string;
  try {
    base = normalizarBaseUrl(c.env.PUBLIC_BASE_URL);
  } catch (e) {
    return c.json({ ok: false, erro: (e as Error).message }, 500);
  }
  const link = montarLinkPagina(base, await tokenPaginaAprovador(gestor.id, c.env.TOKEN_SECRET));
  return c.json({ ok: true, link });
});

// POST /api/gestores/:id/pin — define/redefine o PIN (4 a 6 dígitos) do gestor.
// Guarda só o HMAC; registra na auditoria (sem o PIN, claro).
gestoresRouter.post('/:id/pin', async (c) => {
  const id = c.req.param('id');
  let corpo: unknown;
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em formato JSON válido.' }, 400);
  }
  const pin = (corpo as { pin?: unknown })?.pin;
  if (typeof pin !== 'string' || !/^\d{4,6}$/.test(pin)) {
    return c.json({ ok: false, erro: 'O PIN deve ter de 4 a 6 dígitos numéricos.' }, 400);
  }

  const gestor = await c.env.DB.prepare('SELECT id FROM gestores WHERE id = ?').bind(id).first();
  if (!gestor) return c.json({ ok: false, erro: 'Destinatário não encontrado.' }, 404);

  const pinHash = await hashToken(pin, c.env.SESSION_SECRET);
  const agora = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE gestores SET pin_hash = ?, atualizado_em = ? WHERE id = ?').bind(
      pinHash,
      agora,
      id
    ),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, NULL, 'gestor_pin_definido', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      JSON.stringify({ gestor_id: id }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);

  return c.json({ ok: true });
});

// DELETE /api/gestores/:id/pin — remove o PIN (volta ao acesso só por link)
gestoresRouter.delete('/:id/pin', async (c) => {
  const id = c.req.param('id');
  const gestor = await c.env.DB.prepare('SELECT id FROM gestores WHERE id = ?').bind(id).first();
  if (!gestor) return c.json({ ok: false, erro: 'Destinatário não encontrado.' }, 404);

  const agora = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE gestores SET pin_hash = NULL, atualizado_em = ? WHERE id = ?').bind(
      agora,
      id
    ),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, NULL, 'gestor_pin_removido', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      JSON.stringify({ gestor_id: id }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);

  return c.json({ ok: true });
});

// POST /api/gestores/:id/ativo — { ativo: bool } — ativa/desativa o gestor.
// Desativar tira ele da sugestão automática por UF/fornecedor e some da lista
// de destino, SEM apagar nada (o histórico e as notas continuam). Serve pros
// de manutenção (que não podem ser excluídos) e pra aposentar um avulso.
gestoresRouter.post('/:id/ativo', async (c) => {
  const id = c.req.param('id');
  let corpo: unknown;
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em formato JSON válido.' }, 400);
  }
  const ativo = (corpo as { ativo?: unknown })?.ativo;
  if (typeof ativo !== 'boolean') {
    return c.json({ ok: false, erro: 'Informe ativo: true ou false.' }, 400);
  }

  const gestor = await c.env.DB.prepare('SELECT id, nome, ativo FROM gestores WHERE id = ?')
    .bind(id)
    .first<{ id: string; nome: string; ativo: number }>();
  if (!gestor) return c.json({ ok: false, erro: 'Destinatário não encontrado.' }, 404);

  const agora = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE gestores SET ativo = ?, atualizado_em = ? WHERE id = ?').bind(
      ativo ? 1 : 0,
      agora,
      id
    ),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, NULL, 'gestor_ativo_alterado', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      JSON.stringify({ gestor_id: id, ativo }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);

  return c.json({ ok: true, ativo });
});

// POST /api/gestores — cria um destinatário AVULSO (aprovador sem região).
// Os de manutenção (Norte/Sul) vêm do seed e não são criados por aqui.
gestoresRouter.post('/', async (c) => {
  let corpo: unknown;
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em formato JSON válido.' }, 400);
  }
  const { nome, whatsapp } = (corpo ?? {}) as { nome?: unknown; whatsapp?: unknown };

  if (typeof nome !== 'string' || nome.trim().length === 0) {
    return c.json({ ok: false, erro: 'Informe o nome do destinatário.' }, 400);
  }
  const nomeLimpo = nome.trim();
  if (nomeLimpo.length > 120) {
    return c.json({ ok: false, erro: 'O nome pode ter no máximo 120 caracteres.' }, 400);
  }
  const wpp = validarWhatsapp(whatsapp);
  if (!wpp.ok) return c.json({ ok: false, erro: wpp.erro }, 400);

  const id = crypto.randomUUID();
  const agora = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO gestores (id, nome, tipo, regiao, whatsapp, ufs, ativo, criado_em, atualizado_em)
     VALUES (?, ?, 'avulso', NULL, ?, '[]', 1, ?, ?)`
  )
    .bind(id, nomeLimpo, wpp.valor, agora, agora)
    .run();

  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, NULL, 'destinatario_criado', ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      JSON.stringify({ destinatario_id: id, nome: nomeLimpo, whatsapp: wpp.valor }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    )
    .run();

  return c.json(
    { ok: true, gestor: { id, nome: nomeLimpo, tipo: 'avulso', regiao: null, whatsapp: wpp.valor, ufs: [], tem_pin: false, ativo: true } },
    201
  );
});

// DELETE /api/gestores/:id — remove um destinatário AVULSO. Bloqueia os de
// manutenção e os que já têm notas vinculadas (pra não perder histórico);
// nesses casos oriente a desativar. Limpa a referência em fornecedores.
gestoresRouter.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const alvo = await c.env.DB.prepare('SELECT id, tipo FROM gestores WHERE id = ?')
    .bind(id)
    .first<{ id: string; tipo: string }>();
  if (!alvo) return c.json({ ok: false, erro: 'Destinatário não encontrado.' }, 404);
  if (alvo.tipo === 'manutencao') {
    return c.json({ ok: false, erro: 'Os gestores de manutenção (Norte/Sul) não podem ser excluídos.' }, 400);
  }

  const comNotas = await c.env.DB.prepare('SELECT id FROM notas WHERE gestor_id = ? LIMIT 1')
    .bind(id)
    .first();
  if (comNotas) {
    return c.json(
      { ok: false, erro: 'Este destinatário já tem notas vinculadas — não é possível excluir.' },
      400
    );
  }

  const agora = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE fornecedores SET destinatario_id = NULL, atualizado_em = ? WHERE destinatario_id = ?').bind(
      agora,
      id
    ),
    c.env.DB.prepare('DELETE FROM gestores WHERE id = ?').bind(id),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, NULL, 'destinatario_removido', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      JSON.stringify({ destinatario_id: id }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);

  return c.json({ ok: true });
});

// PUT /api/gestores/:id — edita nome, WhatsApp e UFs (tela de Configurações)
gestoresRouter.put('/:id', async (c) => {
  const id = c.req.param('id');

  // --- corpo JSON ---
  let corpo: unknown;
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em formato JSON válido.' }, 400);
  }
  const { nome, whatsapp, ufs } = (corpo ?? {}) as {
    nome?: unknown;
    whatsapp?: unknown;
    ufs?: unknown;
  };

  // --- nome: obrigatório após trim, até 120 caracteres ---
  if (typeof nome !== 'string' || nome.trim().length === 0) {
    return c.json({ ok: false, erro: 'Informe o nome do gestor.' }, 400);
  }
  const nomeLimpo = nome.trim();
  if (nomeLimpo.length > 120) {
    return c.json({ ok: false, erro: 'O nome do gestor pode ter no máximo 120 caracteres.' }, 400);
  }

  // --- whatsapp: E.164 sem o "+", só dígitos, começando com 55 (Brasil) ---
  if (typeof whatsapp !== 'string') {
    return c.json({ ok: false, erro: 'Informe o número de WhatsApp do gestor.' }, 400);
  }
  const whatsappLimpo = whatsapp.trim();
  if (!/^\d{10,15}$/.test(whatsappLimpo)) {
    return c.json(
      {
        ok: false,
        erro: 'O WhatsApp deve ter só números (sem +, espaços ou traços), entre 10 e 15 dígitos.',
      },
      400
    );
  }
  if (!whatsappLimpo.startsWith('55')) {
    return c.json(
      { ok: false, erro: 'O WhatsApp deve começar com 55 (código do Brasil). Ex.: 5549999999999.' },
      400
    );
  }

  // --- ufs: array de siglas válidas, sem duplicatas (vazio é permitido) ---
  if (!Array.isArray(ufs)) {
    return c.json({ ok: false, erro: 'As UFs devem ser enviadas como uma lista de siglas.' }, 400);
  }
  const ufsLimpas: string[] = [];
  for (const uf of ufs) {
    const sigla = typeof uf === 'string' ? uf.trim().toUpperCase() : '';
    if (!UFS_VALIDAS.has(sigla)) {
      return c.json(
        { ok: false, erro: `UF inválida na lista: "${String(uf)}". Use siglas como SP, PR, BA.` },
        400
      );
    }
    if (ufsLimpas.includes(sigla)) {
      return c.json({ ok: false, erro: `A UF ${sigla} aparece mais de uma vez na lista.` }, 400);
    }
    ufsLimpas.push(sigla);
  }

  // --- gestor precisa existir; lê o estado ATUAL antes do update (pro "antes" da auditoria) ---
  const atual = await c.env.DB.prepare(
    'SELECT id, nome, tipo, regiao, whatsapp, ufs, pin_hash, ativo FROM gestores WHERE id = ?'
  )
    .bind(id)
    .first<{
      id: string;
      nome: string;
      tipo: string;
      regiao: string | null;
      whatsapp: string;
      ufs: string;
      pin_hash: string | null;
      ativo: number;
    }>();

  if (!atual) {
    return c.json({ ok: false, erro: 'Gestor não encontrado.' }, 404);
  }

  const agora = new Date().toISOString();

  // --- atualiza o gestor ---
  await c.env.DB.prepare(
    'UPDATE gestores SET nome = ?, whatsapp = ?, ufs = ?, atualizado_em = ? WHERE id = ?'
  )
    .bind(nomeLimpo, whatsappLimpo, JSON.stringify(ufsLimpas), agora, id)
    .run();

  // --- evento de auditoria com o antes e o depois ---
  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, NULL, 'config_gestor_alterada', ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      JSON.stringify({
        gestor_id: id,
        antes: {
          nome: atual.nome,
          whatsapp: atual.whatsapp,
          ufs: lerUfsDoBanco(atual.ufs),
        },
        depois: {
          nome: nomeLimpo,
          whatsapp: whatsappLimpo,
          ufs: ufsLimpas,
        },
      }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    )
    .run();

  return c.json({
    ok: true,
    gestor: {
      id: atual.id,
      nome: nomeLimpo,
      tipo: atual.tipo,
      regiao: atual.regiao,
      whatsapp: whatsappLimpo,
      ufs: ufsLimpas,
      tem_pin: atual.pin_hash !== null,
      ativo: atual.ativo === 1,
    },
  });
});

export default gestoresRouter;
