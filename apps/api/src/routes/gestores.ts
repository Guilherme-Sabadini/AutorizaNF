// Rotas de gestores — leitura da lista e edição (tela de Configurações)
import { Hono } from 'hono';

type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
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
    return {
      id: gestor.id,
      nome: gestor.nome,
      regiao: gestor.regiao,
      whatsapp: gestor.whatsapp,
      ufs: lerUfsDoBanco(gestor.ufs),
      ativo: gestor.ativo === 1,
    };
  });

  return c.json({ ok: true, gestores });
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
    'SELECT id, nome, regiao, whatsapp, ufs, ativo FROM gestores WHERE id = ?'
  )
    .bind(id)
    .first<{
      id: string;
      nome: string;
      regiao: string;
      whatsapp: string;
      ufs: string;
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
      regiao: atual.regiao,
      whatsapp: whatsappLimpo,
      ufs: ufsLimpas,
      ativo: atual.ativo === 1,
    },
  });
});

export default gestoresRouter;
