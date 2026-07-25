// Rotas de Configurações gerais (Etapa 4) — protegidas por sessão admin.
// GET devolve tudo já com os padrões; PUT valida e grava só o que veio.
import { Hono } from 'hono';
import {
  lerConfiguracoes,
  normalizarPrefixoGuia,
  TIPOS_AVISO,
  type Configuracoes,
} from '../lib/configuracoes';

type Bindings = {
  DB: D1Database;
};

const configuracoesRouter = new Hono<{ Bindings: Bindings }>();

// GET /api/configuracoes — todas as chaves, mescladas com os padrões
configuracoesRouter.get('/', async (c) => {
  const config = await lerConfiguracoes(c.env.DB);
  return c.json({ ok: true, configuracoes: config });
});

// PUT /api/configuracoes — atualização parcial (só as chaves enviadas)
configuracoesRouter.put('/', async (c) => {
  let corpo: Record<string, unknown>;
  try {
    const lido = await c.req.json();
    if (!lido || typeof lido !== 'object' || Array.isArray(lido)) throw new Error('não é objeto');
    corpo = lido as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  const aGravar: { chave: string; valor: unknown }[] = [];

  if ('guia_prefixo' in corpo) {
    const p = normalizarPrefixoGuia(corpo.guia_prefixo);
    if (!p) {
      return c.json(
        { ok: false, erro: 'Prefixo da guia inválido — use de 1 a 8 letras/números (ex.: GP).' },
        400
      );
    }
    aGravar.push({ chave: 'guia_prefixo', valor: p });
  }

  if ('guia_vencimento_dias' in corpo) {
    const v = corpo.guia_vencimento_dias;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 180) {
      return c.json(
        { ok: false, erro: 'Vencimento padrão inválido — informe um número de 0 a 180 dias.' },
        400
      );
    }
    aGravar.push({ chave: 'guia_vencimento_dias', valor: v });
  }

  // Prazo do aprovador em horas (Trilha B da Mesa) — 1 a 720h (30 dias)
  if ('prazo_aprovador_horas' in corpo) {
    const v = corpo.prazo_aprovador_horas;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 720) {
      return c.json(
        { ok: false, erro: 'Prazo do aprovador inválido — informe horas de 1 a 720.' },
        400
      );
    }
    aGravar.push({ chave: 'prazo_aprovador_horas', valor: v });
  }

  // Kill switch da auto-aprovação (Fase 4, freio 4) — booleano estrito
  if ('auto_aprovacao_ativa' in corpo) {
    const v = corpo.auto_aprovacao_ativa;
    if (typeof v !== 'boolean') {
      return c.json({ ok: false, erro: 'auto_aprovacao_ativa deve ser true ou false.' }, 400);
    }
    aGravar.push({ chave: 'auto_aprovacao_ativa', valor: v });
  }

  if ('avisos_ativos' in corpo) {
    const v = corpo.avisos_ativos;
    if (!v || typeof v !== 'object' || Array.isArray(v)) {
      return c.json({ ok: false, erro: 'avisos_ativos deve ser um objeto de booleanos.' }, 400);
    }
    const obj = v as Record<string, unknown>;
    const ativos: Record<string, boolean> = {};
    for (const tipo of TIPOS_AVISO) {
      const b = obj[tipo];
      if (b !== undefined && typeof b !== 'boolean') {
        return c.json({ ok: false, erro: `avisos_ativos.${tipo} deve ser true ou false.` }, 400);
      }
      ativos[tipo] = b === undefined ? true : b;
    }
    aGravar.push({ chave: 'avisos_ativos', valor: ativos });
  }

  if (aGravar.length === 0) {
    return c.json({ ok: false, erro: 'Nada pra salvar.' }, 400);
  }

  const agora = new Date().toISOString();
  await c.env.DB.batch([
    ...aGravar.map((item) =>
      c.env.DB.prepare(
        `INSERT INTO configuracoes (chave, valor, atualizado_em) VALUES (?, ?, ?)
         ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = excluded.atualizado_em`
      ).bind(item.chave, JSON.stringify(item.valor), agora)
    ),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, NULL, 'config_alterada', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      JSON.stringify({ chaves: aGravar.map((a) => a.chave) }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);

  const config: Configuracoes = await lerConfiguracoes(c.env.DB);
  return c.json({ ok: true, configuracoes: config });
});

export default configuracoesRouter;
