// Rotas da área de Lembretes (privada por usuário). Cada lembrete pertence ao
// usuário logado (c.get('usuario').id) e TODAS as consultas filtram por ele —
// ninguém vê o lembrete do outro. Protegida por sessão (registrada no index.ts
// só com exigirAutenticacao, sem bloquearLeituraSomente: é uma agenda PESSOAL,
// então até o visualizador gerencia a própria lista).
//
// Fatia 1: só o CRUD. O aviso automático (badge no menu) entra na Fatia 2.
// Fatia 3: o lembrete pode apontar pra um FORNECEDOR (CNPJ) — aí a lista diz
// se a nota dele já chegou no mês. É só aviso: nada resolve sozinho.
import { Hono, type Context } from 'hono';
import { normalizarCnpj } from '../lib/cnpj';
import { hojeYmd } from '../lib/delegacao';
import type { Variables } from '../middleware/autenticacao';

type Bindings = { DB: D1Database };
type Env = { Bindings: Bindings; Variables: Variables };

const lembretesRouter = new Hono<Env>();

const RE_DATA = /^\d{4}-\d{2}-\d{2}$/;

/** Valida uma data AAAA-MM-DD que existe de verdade (ex.: rejeita 2026-02-30). */
function dataValida(valor: unknown): valor is string {
  if (typeof valor !== 'string' || !RE_DATA.test(valor)) return false;
  const d = new Date(`${valor}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === valor;
}

/** Hoje (AAAA-MM-DD) no fuso do Brasil. */
function hojeBr(): string {
  return hojeYmd(new Date());
}

/** Mês atual (AAAA-MM) no fuso do Brasil — base do "pago este mês" dos mensais. */
function mesAtual(): string {
  return hojeBr().slice(0, 7);
}

/** AAAA-MM-DD menos N dias (comparação de strings AAAA-MM-DD funciona direto). */
function ymdMenosDias(ymd: string, dias: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - dias);
  return d.toISOString().slice(0, 10);
}

/** AAAA-MM-DD mais N dias. */
function ymdMaisDias(ymd: string, dias: number): string {
  return ymdMenosDias(ymd, -dias);
}

/** Dias inteiros entre duas datas AAAA-MM-DD (b - a). */
function diasEntre(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Etapa 4 do batch: próximo AVISO de um lembrete recorrente ("alerta dia X,
 *  repetir a cada N dias até o OK"). Antes da data, é a própria data; depois,
 *  o próximo múltiplo de N dias a partir dela (hoje conta como aviso do dia). */
function proximoAviso(data: string, cadaDias: number, hoje: string): string {
  if (hoje <= data) return data;
  const passados = diasEntre(data, hoje);
  const ciclos = Math.ceil(passados / cadaDias);
  const candidato = ymdMaisDias(data, ciclos * cadaDias);
  // Se hoje cai exatamente num ciclo, o aviso é HOJE.
  return passados % cadaDias === 0 ? hoje : candidato;
}

/** Data da ocorrência mensal no mês informado (AAAA-MM), com o dia limitado ao
 *  último dia do mês (ex.: dia 31 em fevereiro cai no dia 28/29). */
function ocorrenciaMensal(mes: string, diaMes: number): string {
  const [ano, m] = mes.split('-').map(Number);
  const ultimoDia = new Date(Date.UTC(ano, m, 0)).getUTCDate();
  const dia = Math.min(diaMes, ultimoDia);
  return `${mes}-${String(dia).padStart(2, '0')}`;
}

/** Deriva `resolvido` e `chegando` de um lembrete, dado o hoje/mês do Brasil.
 *  - resolvido: data única concluída OU mensal já pago no mês corrente.
 *  - chegando: ainda não resolvido E já entrou na janela de aviso (dias_antes
 *    antes do dia) — inclui os atrasados. Lembrete sem prazo nunca "chega". */
function derivar(l: LinhaLembrete, hoje: string, mes: string): { resolvido: boolean; chegando: boolean } {
  if (l.repete_mensal === 1) {
    const resolvido = l.pago_referencia === mes;
    if (resolvido) return { resolvido, chegando: false };
    const ocorrencia = ocorrenciaMensal(mes, l.dia_mes ?? 1);
    const gatilho = ymdMenosDias(ocorrencia, l.dias_antes);
    return { resolvido, chegando: hoje >= gatilho };
  }
  const resolvido = l.concluido === 1;
  if (resolvido || !l.data) return { resolvido, chegando: false };
  const gatilho = ymdMenosDias(l.data, l.dias_antes);
  return { resolvido, chegando: hoje >= gatilho };
}

type LinhaLembrete = {
  id: string;
  texto: string;
  repete_mensal: number;
  data: string | null;
  dia_mes: number | null;
  dias_antes: number;
  /** Etapa 4 (0043): repetir o aviso a cada N dias após a data, até o OK. */
  repetir_cada_dias: number | null;
  concluido: number;
  concluido_em: string | null;
  pago_referencia: string | null;
  fornecedor_cnpj: string | null;
  criado_em: string;
  atualizado_em: string;
};

/** A nota do fornecedor que chegou no mês (Fatia 3) — só pra mostrar na tela. */
type NotaDoMes = {
  id: string;
  numero: string | null;
  emitente_nome: string | null;
  valor: number | null;
  criada_em: string;
};

/** Normaliza a linha do banco pro contrato do frontend, com os derivados
 *  `resolvido` e `chegando` (ver `derivar`) e, quando o lembrete aponta pra um
 *  fornecedor, a nota dele que já chegou neste mês (`nota_do_mes`). */
function paraContrato(
  l: LinhaLembrete,
  hoje: string,
  mes: string,
  notasPorCnpj?: Map<string, NotaDoMes>
) {
  const { resolvido, chegando } = derivar(l, hoje, mes);
  // Etapa 4: quando o lembrete repete a cada N dias, calcula o próximo aviso
  // (só informativo — o badge já fica aceso até o OK; isto diz QUANDO renovar).
  const proximo_aviso =
    l.repete_mensal === 0 && l.data && l.repetir_cada_dias && !resolvido
      ? proximoAviso(l.data, l.repetir_cada_dias, hoje)
      : null;
  return {
    id: l.id,
    texto: l.texto,
    repete_mensal: l.repete_mensal === 1,
    data: l.data,
    dia_mes: l.dia_mes,
    dias_antes: l.dias_antes,
    repetir_cada_dias: l.repetir_cada_dias,
    proximo_aviso,
    concluido: l.concluido === 1,
    concluido_em: l.concluido_em,
    pago_referencia: l.pago_referencia,
    fornecedor_cnpj: l.fornecedor_cnpj,
    nota_do_mes: (l.fornecedor_cnpj && notasPorCnpj?.get(l.fornecedor_cnpj)) || null,
    resolvido,
    chegando,
    criado_em: l.criado_em,
    atualizado_em: l.atualizado_em,
  };
}

/** Quantos CNPJs por consulta — o IN do D1 tem teto de parâmetros (mesmo
 *  cuidado que a fila do gestor já toma com os anexos). */
const CNPJS_POR_CONSULTA = 50;

/** Pra cada CNPJ pedido, a nota MAIS RECENTE que entrou no sistema neste mês.
 *  - Tudo numa viagem só (`db.batch`) — o D1 fica nos EUA, ver a regra de ouro
 *    do projeto: minimizar consultas SEQUENCIAIS por requisição.
 *  - O mês é o do BRASIL: `criada_em` é gravado em UTC, então tiramos 3h antes
 *    de comparar (senão a nota cadastrada às 22h do dia 31 cairia no mês que vem).
 *  - Nota RECUSADA não conta: ela não é a fatura que vai ser paga. */
async function notasDoMesPorCnpj(
  c: Context<Env>,
  cnpjs: string[],
  mes: string
): Promise<Map<string, NotaDoMes>> {
  const mapa = new Map<string, NotaDoMes>();
  if (cnpjs.length === 0) return mapa;

  const blocos: string[][] = [];
  for (let i = 0; i < cnpjs.length; i += CNPJS_POR_CONSULTA) {
    blocos.push(cnpjs.slice(i, i + CNPJS_POR_CONSULTA));
  }

  const respostas = await c.env.DB.batch<NotaDoMes & { emitente_cnpj: string }>(
    blocos.map((bloco) =>
      c.env.DB.prepare(
        `SELECT id, emitente_cnpj, numero, emitente_nome, valor, criada_em
           FROM notas
          WHERE emitente_cnpj IN (${bloco.map(() => '?').join(',')})
            AND status != 'recusada'
            AND strftime('%Y-%m', criada_em, '-3 hours') = ?
          ORDER BY criada_em DESC`
      ).bind(...bloco, mes)
    )
  );

  // ORDER BY DESC + só guardar a primeira de cada CNPJ = a mais recente.
  for (const resposta of respostas) {
    for (const n of resposta.results ?? []) {
      if (mapa.has(n.emitente_cnpj)) continue;
      mapa.set(n.emitente_cnpj, {
        id: n.id,
        numero: n.numero,
        emitente_nome: n.emitente_nome,
        valor: n.valor,
        criada_em: n.criada_em,
      });
    }
  }
  return mapa;
}

type CamposLembrete = {
  texto: string;
  repeteMensal: 0 | 1;
  data: string | null;
  diaMes: number | null;
  diasAntes: number;
  repetirCadaDias: number | null;
  fornecedorCnpj: string | null;
};

/** Lê e valida os campos de criar/editar. Devolve os valores prontos ou um erro. */
function lerCampos(corpo: {
  texto?: unknown;
  repete_mensal?: unknown;
  data?: unknown;
  dia_mes?: unknown;
  dias_antes?: unknown;
  repetir_cada_dias?: unknown;
  fornecedor_cnpj?: unknown;
}): { erro: string } | CamposLembrete {
  const texto = typeof corpo.texto === 'string' ? corpo.texto.trim() : '';
  if (!texto) return { erro: 'Escreva o lembrete.' };
  if (texto.length > 500) return { erro: 'O lembrete é muito longo (máx. 500 caracteres).' };

  const repeteMensal = corpo.repete_mensal === true ? 1 : 0;

  // Fornecedor é opcional; vazio/null DESVINCULA. Guardamos só os dígitos —
  // é assim que o CNPJ do emitente da nota está gravado (normalização da 0009).
  let fornecedorCnpj: string | null = null;
  if (corpo.fornecedor_cnpj !== undefined && corpo.fornecedor_cnpj !== null && corpo.fornecedor_cnpj !== '') {
    fornecedorCnpj = normalizarCnpj(corpo.fornecedor_cnpj);
    if (!fornecedorCnpj) return { erro: 'CNPJ do fornecedor inválido.' };
  }

  let diasAntes = 0;
  if (corpo.dias_antes !== undefined && corpo.dias_antes !== null) {
    const n = Number(corpo.dias_antes);
    if (!Number.isInteger(n) || n < 0 || n > 60) {
      return { erro: 'Avisar com antecedência: use um número de dias entre 0 e 60.' };
    }
    diasAntes = n;
  }

  if (repeteMensal === 1) {
    const dia = Number(corpo.dia_mes);
    if (!Number.isInteger(dia) || dia < 1 || dia > 31) {
      return { erro: 'Escolha o dia do mês (1 a 31) do lembrete que se repete.' };
    }
    return {
      texto, repeteMensal: 1, data: null, diaMes: dia, diasAntes,
      repetirCadaDias: null, fornecedorCnpj,
    };
  }

  // Data única — a data é opcional (lembrete "solto" sem prazo é permitido)
  let data: string | null = null;
  if (corpo.data !== undefined && corpo.data !== null && corpo.data !== '') {
    if (!dataValida(corpo.data)) return { erro: 'Data inválida — use o formato AAAA-MM-DD.' };
    data = corpo.data;
  }

  // Etapa 4: "avisar a cada N dias após a data" (até dar o OK). Só com data.
  let repetirCadaDias: number | null = null;
  if (corpo.repetir_cada_dias !== undefined && corpo.repetir_cada_dias !== null && corpo.repetir_cada_dias !== '') {
    const n = Number(corpo.repetir_cada_dias);
    if (!Number.isInteger(n) || n < 1 || n > 365) {
      return { erro: 'Repetir o aviso: use um número de dias entre 1 e 365.' };
    }
    if (!data) return { erro: 'Pra repetir o aviso, o lembrete precisa de uma data.' };
    repetirCadaDias = n;
  }
  return { texto, repeteMensal: 0, data, diaMes: null, diasAntes, repetirCadaDias, fornecedorCnpj };
}

// GET /api/lembretes — só os do usuário logado; abertos primeiro
lembretesRouter.get('/', async (c) => {
  const usuarioId = c.get('usuario').id;
  const hoje = hojeBr();
  const mes = hoje.slice(0, 7);
  const { results } = await c.env.DB.prepare(
    `SELECT id, texto, repete_mensal, data, dia_mes, dias_antes, repetir_cada_dias,
            concluido, concluido_em, pago_referencia, fornecedor_cnpj,
            criado_em, atualizado_em
       FROM lembretes
      WHERE usuario_id = ?
      ORDER BY
        CASE WHEN (repete_mensal = 0 AND concluido = 1)
               OR (repete_mensal = 1 AND pago_referencia = ?) THEN 1 ELSE 0 END,
        COALESCE(data, printf('%02d', dia_mes)),
        criado_em DESC`
  )
    .bind(usuarioId, mes)
    .all<LinhaLembrete>();

  // Fatia 3: pros lembretes com fornecedor, vê se a nota dele já chegou no mês.
  const cnpjs = [...new Set(results.map((l) => l.fornecedor_cnpj).filter((v): v is string => !!v))];
  const notasPorCnpj = await notasDoMesPorCnpj(c, cnpjs, mes);

  return c.json({ ok: true, lembretes: results.map((l) => paraContrato(l, hoje, mes, notasPorCnpj)) });
});

// GET /api/lembretes/contador — quantos lembretes MEUS estão chegando/vencidos
// (barato pro polling do badge no menu). Privado: filtra por usuario_id.
lembretesRouter.get('/contador', async (c) => {
  const usuarioId = c.get('usuario').id;
  const hoje = hojeBr();
  const mes = hoje.slice(0, 7);
  const { results } = await c.env.DB.prepare(
    `SELECT id, texto, repete_mensal, data, dia_mes, dias_antes, repetir_cada_dias,
            concluido, concluido_em, pago_referencia, fornecedor_cnpj,
            criado_em, atualizado_em
       FROM lembretes WHERE usuario_id = ?`
  )
    .bind(usuarioId)
    .all<LinhaLembrete>();
  const chegando = results.filter((l) => derivar(l, hoje, mes).chegando).length;
  return c.json({ ok: true, chegando });
});

// POST /api/lembretes — cria um lembrete pro usuário logado
lembretesRouter.post('/', async (c) => {
  const usuarioId = c.get('usuario').id;
  let corpo: Record<string, unknown>;
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const campos = lerCampos(corpo);
  if ('erro' in campos) return c.json({ ok: false, erro: campos.erro }, 400);

  const id = crypto.randomUUID();
  const agora = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO lembretes
       (id, usuario_id, texto, repete_mensal, data, dia_mes, dias_antes, repetir_cada_dias,
        concluido, concluido_em, pago_referencia, fornecedor_cnpj, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?, ?)`
  )
    .bind(
      id,
      usuarioId,
      campos.texto,
      campos.repeteMensal,
      campos.data,
      campos.diaMes,
      campos.diasAntes,
      campos.repetirCadaDias,
      campos.fornecedorCnpj,
      agora,
      agora
    )
    .run();

  return c.json({ ok: true, id }, 201);
});

/** Confere que o lembrete existe E é do usuário logado (senão 404). */
async function meuLembrete(c: Context<Env>, id: string) {
  return c.env.DB.prepare(
    'SELECT id, repete_mensal FROM lembretes WHERE id = ? AND usuario_id = ?'
  )
    .bind(id, c.get('usuario').id)
    .first<{ id: string; repete_mensal: number }>();
}

// PUT /api/lembretes/:id — edita texto/data/repetição
lembretesRouter.put('/:id', async (c) => {
  const id = c.req.param('id');
  const alvo = await meuLembrete(c, id);
  if (!alvo) return c.json({ ok: false, erro: 'Lembrete não encontrado.' }, 404);

  let corpo: Record<string, unknown>;
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const campos = lerCampos(corpo);
  if ('erro' in campos) return c.json({ ok: false, erro: campos.erro }, 400);

  await c.env.DB.prepare(
    `UPDATE lembretes
        SET texto = ?, repete_mensal = ?, data = ?, dia_mes = ?, dias_antes = ?,
            repetir_cada_dias = ?, fornecedor_cnpj = ?, atualizado_em = ?
      WHERE id = ? AND usuario_id = ?`
  )
    .bind(
      campos.texto,
      campos.repeteMensal,
      campos.data,
      campos.diaMes,
      campos.diasAntes,
      campos.repetirCadaDias,
      campos.fornecedorCnpj,
      new Date().toISOString(),
      id,
      c.get('usuario').id
    )
    .run();

  return c.json({ ok: true });
});

// POST /api/lembretes/:id/concluir — marca como feito (data única) ou pago
// no mês corrente (mensal — volta a cobrar no mês seguinte sozinho)
lembretesRouter.post('/:id/concluir', async (c) => {
  const id = c.req.param('id');
  const alvo = await meuLembrete(c, id);
  if (!alvo) return c.json({ ok: false, erro: 'Lembrete não encontrado.' }, 404);

  const agora = new Date().toISOString();
  if (alvo.repete_mensal === 1) {
    await c.env.DB.prepare(
      'UPDATE lembretes SET pago_referencia = ?, atualizado_em = ? WHERE id = ? AND usuario_id = ?'
    )
      .bind(mesAtual(), agora, id, c.get('usuario').id)
      .run();
  } else {
    await c.env.DB.prepare(
      'UPDATE lembretes SET concluido = 1, concluido_em = ?, atualizado_em = ? WHERE id = ? AND usuario_id = ?'
    )
      .bind(agora, agora, id, c.get('usuario').id)
      .run();
  }
  return c.json({ ok: true });
});

// POST /api/lembretes/:id/reabrir — desfaz o concluído/pago
lembretesRouter.post('/:id/reabrir', async (c) => {
  const id = c.req.param('id');
  const alvo = await meuLembrete(c, id);
  if (!alvo) return c.json({ ok: false, erro: 'Lembrete não encontrado.' }, 404);

  await c.env.DB.prepare(
    'UPDATE lembretes SET concluido = 0, concluido_em = NULL, pago_referencia = NULL, atualizado_em = ? WHERE id = ? AND usuario_id = ?'
  )
    .bind(new Date().toISOString(), id, c.get('usuario').id)
    .run();
  return c.json({ ok: true });
});

// DELETE /api/lembretes/:id — remove de vez (é dado pessoal do próprio usuário)
lembretesRouter.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const resultado = await c.env.DB.prepare(
    'DELETE FROM lembretes WHERE id = ? AND usuario_id = ?'
  )
    .bind(id, c.get('usuario').id)
    .run();
  if (resultado.meta.changes !== 1) {
    return c.json({ ok: false, erro: 'Lembrete não encontrado.' }, 404);
  }
  return c.json({ ok: true });
});

export default lembretesRouter;
