// MESA DE TRABALHO (Trilha B do plano Mesa, 25/07/2026) — a resposta de
// "o que precisa de mim AGORA?", numa chamada só. O sistema era organizado por
// TIPO DE COISA (notas, fornecedores...) e o admin se perdia; a Mesa organiza
// por TRABALHO A FAZER, em 4 blocos por urgência:
//   1. esperando VOCÊ (recebidas na triagem, mais velhas primeiro)
//   2. esperando OS OUTROS (enviada_gestor por aprovador, com idade e Cobrar)
//   3. pra PAGAR (autorizadas por vencimento — depende do conserto A1/B1)
//   4. pra REVISAR (lixeira revisável + avisos abertos)
// PERFORMANCE: o D1 fica nos EUA — TUDO vai num único db.batch (regra de ouro).
//
// O POST /cobrar reusa a MESMA máquina do reenvio (token novo, invalida
// anteriores, auditoria) com uma mensagem de lembrete — o link continua saindo
// pelo WhatsApp DO ADMIN (wa.me) até a C6 (Cloud API) chegar.
import { Hono } from 'hono';
import { lerConfiguracoes } from '../lib/configuracoes';
import { NIVEL_POR_TIPO, type TipoAviso } from '../lib/avisos';
import { montarLinkWhatsAppCobranca } from '../lib/notificacao';
import { gerarToken, hashToken, VALIDADE_TOKEN_MS, normalizarBaseUrl } from '../lib/tokens';

type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
  TOKEN_SECRET: string;
  PUBLIC_BASE_URL: string;
};

const mesaRouter = new Hono<{ Bindings: Bindings }>();

/** Tipos de aviso que são LOG (item 6) — não contam como pendência na Mesa.
 *  Derivado de lib/avisos.ts, que é a única fonte dos níveis. */
const TIPOS_LOG_SQL = (Object.keys(NIVEL_POR_TIPO) as TipoAviso[])
  .filter((t) => NIVEL_POR_TIPO[t] === 'log')
  .map((t) => `'${t}'`)
  .join(',');

const DIA_MS = 24 * 60 * 60 * 1000;

function idadeDias(iso: string | null): number {
  if (!iso) return 0;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.floor((Date.now() - t) / DIA_MS));
}

// ---------------------------------------------------------------------------
// "ESTOU ESPERANDO" (item 2 do plano de automação) — o AGING DE APROVAÇÃO.
//
// O sistema já tinha o aging de PAGAMENTO (semáforo de vencimento). Faltava o
// outro, que o setor documenta como o buraco clássico: "nota presa em
// aprovação é invisível no aging até ser lançada". Aqui ela deixa de ser.
//
// Não é tela nova (a regra da casa é não criar terceira superfície): é o bloco
// 2 da Mesa turbinado — mesma pergunta, agora com FAIXAS DE IDADE, a lista de
// notas por aprovador e a régua do setor (70–80% deveria estar "em dia";
// acima de 20% atrasado é bandeira vermelha).
//
// Idade = desde o ÚLTIMO LINK gerado (tokens.criado_em), o mesmo sinal que o
// SLA e o aviso `sla_parada` usam — não `atualizada_em`, que muda a cada
// edição boba. Sem token (nota que entrou na fila pela página fixa), cai em
// atualizada_em.
// ---------------------------------------------------------------------------

/** Faixas do aging de aprovação (dias esperando resposta). */
export const FAIXAS_ESPERA = [
  { chave: 'em_dia', rotulo: '0–2 dias', ate: 2 },
  { chave: 'atencao', rotulo: '3–7 dias', ate: 7 },
  { chave: 'atrasado', rotulo: '8–15 dias', ate: 15 },
  { chave: 'critico', rotulo: '15+ dias', ate: Infinity },
] as const;

export function faixaDaEspera(dias: number): (typeof FAIXAS_ESPERA)[number]['chave'] {
  for (const f of FAIXAS_ESPERA) if (dias <= f.ate) return f.chave;
  return 'critico';
}

// GET /api/mesa/esperando — o que saiu da minha mão, pra quem, desde quando.
mesaRouter.get('/esperando', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT n.id, n.numero, n.emitente_nome, n.valor, n.gestor_id,
            g.nome AS gestor_nome, g.tipo AS gestor_tipo, g.whatsapp AS gestor_whatsapp,
            COALESCE((SELECT MAX(t.criado_em) FROM tokens t WHERE t.nota_id = n.id), n.atualizada_em)
              AS esperando_desde
       FROM notas n LEFT JOIN gestores g ON g.id = n.gestor_id
      WHERE n.status = 'enviada_gestor' AND n.descartada = 0
      ORDER BY esperando_desde ASC`
  ).all<{
    id: string;
    numero: string | null;
    emitente_nome: string | null;
    valor: number | null;
    gestor_id: string | null;
    gestor_nome: string | null;
    gestor_tipo: string | null;
    gestor_whatsapp: string | null;
    esperando_desde: string | null;
  }>();

  type Grupo = {
    gestor_id: string | null;
    gestor_nome: string | null;
    gestor_tipo: string | null;
    tem_whatsapp: boolean;
    total: number;
    soma: number;
    dias_mais_antiga: number;
    faixas: Record<string, number>;
    notas: {
      id: string;
      numero: string | null;
      emitente_nome: string | null;
      valor: number | null;
      dias: number;
      faixa: string;
    }[];
  };

  const grupos = new Map<string, Grupo>();
  const totalFaixas: Record<string, number> = { em_dia: 0, atencao: 0, atrasado: 0, critico: 0 };
  let total = 0;
  let soma = 0;

  for (const n of results ?? []) {
    const dias = idadeDias(n.esperando_desde);
    const faixa = faixaDaEspera(dias);
    const chave = n.gestor_id ?? 'sem-aprovador';
    const g = grupos.get(chave) ?? {
      gestor_id: n.gestor_id,
      gestor_nome: n.gestor_nome,
      gestor_tipo: n.gestor_tipo,
      tem_whatsapp: !!n.gestor_whatsapp,
      total: 0,
      soma: 0,
      dias_mais_antiga: 0,
      faixas: { em_dia: 0, atencao: 0, atrasado: 0, critico: 0 },
      notas: [],
    };
    g.total++;
    g.soma += n.valor ?? 0;
    g.faixas[faixa]++;
    g.dias_mais_antiga = Math.max(g.dias_mais_antiga, dias);
    // Teto por aprovador: a lista é pra AGIR, não pra rolar sem fim.
    if (g.notas.length < 25) {
      g.notas.push({
        id: n.id,
        numero: n.numero,
        emitente_nome: n.emitente_nome,
        valor: n.valor,
        dias,
        faixa,
      });
    }
    grupos.set(chave, g);
    totalFaixas[faixa]++;
    total++;
    soma += n.valor ?? 0;
  }

  // Régua do setor (Medius/GEP): 70–80% deveria estar no bucket "em dia";
  // mais de 20% atrasado (8+ dias) é bandeira vermelha.
  const atrasadas = totalFaixas.atrasado + totalFaixas.critico;
  const pctEmDia = total > 0 ? Math.round((totalFaixas.em_dia / total) * 100) : 100;
  const pctAtrasado = total > 0 ? Math.round((atrasadas / total) * 100) : 0;

  return c.json({
    ok: true,
    total,
    soma,
    faixas: totalFaixas,
    pct_em_dia: pctEmDia,
    pct_atrasado: pctAtrasado,
    bandeira_vermelha: pctAtrasado > 20,
    grupos: [...grupos.values()].sort((a, b) => b.dias_mais_antiga - a.dias_mais_antiga),
  });
});

// GET /api/mesa — os 4 blocos numa viagem só ao banco.
mesaRouter.get('/', async (c) => {
  const hoje = new Date().toISOString().slice(0, 10);
  const [
    triagemLista,
    triagemTotal,
    aprovadores,
    pagarLista,
    pagarTotal,
    lixeiraRes,
    avisosRes,
    recusadasLista,
    recusadasTotal,
    avisosAcionaveis,
  ] = await c.env.DB.batch([
    // Bloco 1 — esperando VOCÊ: as mais velhas primeiro
    c.env.DB.prepare(
      `SELECT id, emitente_nome, valor, criada_em, empresa_cnpj
         FROM notas WHERE status = 'recebida' AND descartada = 0
        ORDER BY criada_em ASC LIMIT 8`
    ),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS q, COALESCE(SUM(COALESCE(valor, 0)), 0) AS soma
         FROM notas WHERE status = 'recebida' AND descartada = 0`
    ),
    // Bloco 2 — esperando OS OUTROS: por aprovador, com a espera mais antiga.
    // atualizada_em marca quando a nota virou enviada_gestor (proxy da espera).
    c.env.DB.prepare(
      `SELECT n.gestor_id, g.nome AS gestor_nome, g.tipo AS gestor_tipo,
              COUNT(*) AS q, COALESCE(SUM(COALESCE(n.valor, 0)), 0) AS soma,
              MIN(n.atualizada_em) AS esperando_desde
         FROM notas n LEFT JOIN gestores g ON g.id = n.gestor_id
        WHERE n.status = 'enviada_gestor'
        GROUP BY n.gestor_id ORDER BY esperando_desde ASC`
    ),
    // Bloco 3 — pra PAGAR: autorizadas por vencimento (sem vencimento no fim).
    // Nota de GARANTIA (0071) fica de fora: nunca se paga, não é pendência.
    c.env.DB.prepare(
      `SELECT id, emitente_nome, valor, boleto_valor, boleto_vencimento
         FROM notas WHERE status = 'autorizada' AND garantia = 0
        ORDER BY (boleto_vencimento IS NULL), boleto_vencimento ASC LIMIT 8`
    ),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS q,
              COALESCE(SUM(COALESCE(boleto_valor, valor, 0)), 0) AS soma,
              COALESCE(SUM(CASE WHEN boleto_vencimento IS NOT NULL AND boleto_vencimento < ? THEN 1 ELSE 0 END), 0) AS vencidas,
              COALESCE(SUM(CASE WHEN boleto_vencimento IS NULL THEN 1 ELSE 0 END), 0) AS sem_vencimento
         FROM notas WHERE status = 'autorizada' AND garantia = 0`
    ).bind(hoje),
    // Bloco 4 — pra REVISAR
    c.env.DB.prepare(
      `SELECT COUNT(*) AS q FROM descartes_importacao WHERE status = 'descartado' AND revisavel = 1`
    ),
    // Item 6 (podar o sino): a Mesa conta só aviso que PEDE AÇÃO. Contar log
    // ("o estoque autorizou") inflava o bloco com 71% de coisa sem ação.
    c.env.DB.prepare(
      `SELECT COUNT(*) AS q FROM avisos
        WHERE status = 'aberto' AND tipo NOT IN (${TIPOS_LOG_SQL})`
    ),
    // Bloco NOVO (diagnóstico 28/07, item 10) — RECUSADAS: recusa é trabalho
    // (corrigir e reenviar, ou arquivar), e nenhuma tela as mostrava como
    // pendência (produção tinha 15 paradas, uma há 15 dias). Mais velhas
    // primeiro, com o motivo à vista.
    c.env.DB.prepare(
      `SELECT id, emitente_nome, valor, motivo_recusa, respondida_em, atualizada_em
         FROM notas WHERE status = 'recusada' AND descartada = 0
        ORDER BY COALESCE(respondida_em, atualizada_em) ASC LIMIT 8`
    ),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS q, COALESCE(SUM(COALESCE(valor, 0)), 0) AS soma
         FROM notas WHERE status = 'recusada' AND descartada = 0`
    ),
    // Item 9 (28/07): aviso acionável vira TAREFA — a Mesa lista os primeiros
    // (crítico antes, depois os mais antigos) pra resolver dali mesmo.
    c.env.DB.prepare(
      `SELECT id, tipo, severidade, titulo, criado_em FROM avisos
        WHERE status = 'aberto' AND tipo NOT IN (${TIPOS_LOG_SQL})
        ORDER BY CASE severidade WHEN 'critico' THEN 0 ELSE 1 END, criado_em ASC
        LIMIT 6`
    ),
  ]);

  const config = await lerConfiguracoes(c.env.DB);
  const prazoMs = config.prazo_aprovador_horas * 60 * 60 * 1000;
  const agora = Date.now();

  const t1 = (triagemTotal.results?.[0] ?? { q: 0, soma: 0 }) as { q: number; soma: number };
  const t3 = (pagarTotal.results?.[0] ?? { q: 0, soma: 0, vencidas: 0, sem_vencimento: 0 }) as {
    q: number;
    soma: number;
    vencidas: number;
    sem_vencimento: number;
  };

  return c.json({
    ok: true,
    prazo_aprovador_horas: config.prazo_aprovador_horas,
    triagem: {
      total: Number(t1.q),
      soma: Number(t1.soma),
      notas: ((triagemLista.results ?? []) as Array<Record<string, unknown>>).map((n) => ({
        ...n,
        dias_esperando: idadeDias(n.criada_em as string),
      })),
    },
    aprovadores: ((aprovadores.results ?? []) as Array<{
      gestor_id: string | null;
      gestor_nome: string | null;
      gestor_tipo: string | null;
      q: number;
      soma: number;
      esperando_desde: string | null;
    }>).map((a) => {
      const desde = a.esperando_desde ? Date.parse(a.esperando_desde) : NaN;
      const estourou = Number.isFinite(desde) && agora - desde > prazoMs;
      return { ...a, dias_esperando: idadeDias(a.esperando_desde), estourou };
    }),
    pagar: {
      total: Number(t3.q),
      soma: Number(t3.soma),
      vencidas: Number(t3.vencidas),
      sem_vencimento: Number(t3.sem_vencimento),
      notas: (pagarLista.results ?? []) as Array<Record<string, unknown>>,
    },
    revisar: {
      lixeira: Number((lixeiraRes.results?.[0] as { q: number } | undefined)?.q ?? 0),
      avisos: Number((avisosRes.results?.[0] as { q: number } | undefined)?.q ?? 0),
      // Item 9: os primeiros acionáveis, pra resolver direto da Mesa
      avisos_lista: (avisosAcionaveis.results ?? []) as Array<Record<string, unknown>>,
    },
    recusadas: {
      total: Number((recusadasTotal.results?.[0] as { q: number } | undefined)?.q ?? 0),
      soma: Number((recusadasTotal.results?.[0] as { soma: number } | undefined)?.soma ?? 0),
      notas: ((recusadasLista.results ?? []) as Array<Record<string, unknown>>).map((n) => ({
        ...n,
        dias_paradas: idadeDias((n.respondida_em ?? n.atualizada_em) as string | null),
      })),
    },
  });
});

// POST /api/mesa/cobrar — { gestor_id } — gera um link NOVO (mesma máquina do
// reenvio: invalida os anteriores, audita) com mensagem de LEMBRETE pro
// aprovador que está segurando notas. Devolve o wa.me pro admin disparar.
mesaRouter.post('/cobrar', async (c) => {
  if (!c.env.TOKEN_SECRET) {
    return c.json({ ok: false, erro: 'Erro interno do servidor.' }, 500);
  }
  let baseUrl: string;
  try {
    baseUrl = normalizarBaseUrl(c.env.PUBLIC_BASE_URL);
  } catch {
    return c.json({ ok: false, erro: 'Configuração do link do sistema está inválida.' }, 500);
  }

  let corpo: { gestor_id?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const gestorId = typeof corpo.gestor_id === 'string' ? corpo.gestor_id : null;
  if (!gestorId) return c.json({ ok: false, erro: 'Informe o gestor_id.' }, 400);

  const gestor = await c.env.DB.prepare(
    'SELECT id, nome, whatsapp FROM gestores WHERE id = ? AND ativo = 1'
  )
    .bind(gestorId)
    .first<{ id: string; nome: string; whatsapp: string | null }>();
  if (!gestor) return c.json({ ok: false, erro: 'Aprovador não encontrado ou inativo.' }, 404);
  if (!gestor.whatsapp) return c.json({ ok: false, erro: 'Aprovador sem WhatsApp cadastrado.' }, 400);

  const pendentes = await c.env.DB.prepare(
    `SELECT id, atualizada_em FROM notas
      WHERE gestor_id = ? AND status = 'enviada_gestor'
      ORDER BY atualizada_em ASC`
  )
    .bind(gestorId)
    .all<{ id: string; atualizada_em: string }>();
  const notas = pendentes.results ?? [];
  if (notas.length === 0) {
    return c.json({ ok: false, erro: 'Este aprovador não tem nota esperando.' }, 400);
  }

  // Token novo na nota MAIS ANTIGA (o link abre a fila inteira do gestor).
  const alvo = notas[0];
  const token = gerarToken();
  const tokenHash = await hashToken(token, c.env.TOKEN_SECRET);
  const agora = new Date().toISOString();
  const expiraEm = new Date(Date.now() + VALIDADE_TOKEN_MS).toISOString();
  const ip = c.req.header('cf-connecting-ip') ?? null;
  const userAgent = c.req.header('user-agent') ?? null;

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE tokens SET status = 'invalidado' WHERE nota_id = ? AND status = 'ativo'`
    ).bind(alvo.id),
    c.env.DB.prepare(
      `INSERT INTO tokens (id, nota_id, token_hash, status, expira_em, criado_em)
       VALUES (?, ?, ?, 'ativo', ?, ?)`
    ).bind(crypto.randomUUID(), alvo.id, tokenHash, expiraEm, agora),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, ?, 'link_enviado', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      alvo.id,
      JSON.stringify({ gestor: gestor.nome, modo: 'cobranca', notas_pendentes: notas.length }),
      ip,
      userAgent,
      agora
    ),
  ]);

  const magicLink = `${baseUrl}/a/${token}`;
  const dias = idadeDias(alvo.atualizada_em);
  return c.json({
    ok: true,
    wa_url: montarLinkWhatsAppCobranca(gestor.whatsapp, gestor.nome, notas.length, dias, magicLink),
    quantidade: notas.length,
    dias_esperando: dias,
  });
});

export default mesaRouter;
