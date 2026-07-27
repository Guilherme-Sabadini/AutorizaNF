// Cadastro de VEÍCULOS (frota da empresa) — a fonte da verdade pra o custo por
// veículo se pendurar. Protegido por sessão: leitura pra qualquer autenticado,
// escrita bloqueada pro visualizador (registrado no index.ts como grupo
// operacional). A placa é sempre canônica (normalizarPlaca) pra casar com as
// notas.
import { Hono, type Context } from 'hono';
import { normalizarPlaca, normalizarPlacas } from '../lib/placa';
import { lerPaginacao, respostaPaginacao, paginacaoTudoNumaPagina } from '../lib/paginacao';
import {
  fichaVeiculo,
  limparNomeProduto,
  modeloEfetivo,
  normalizarModelo,
  type NotaFichaVeiculo,
  type ItemVeiculo,
} from '../lib/custo';
import { dataDaCompra } from '../lib/custo-consulta';

type Bindings = { DB: D1Database };
const veiculosRouter = new Hono<{ Bindings: Bindings }>();

/** Lê a lista canônica de placas de uma nota (placas JSON ou fallback placa). */
function lerPlacas(placasJson: string | null, placaFallback: string | null): string[] {
  if (placasJson) {
    try {
      const v = JSON.parse(placasJson);
      if (Array.isArray(v)) return normalizarPlacas(v as unknown[] as string[]);
    } catch {
      // JSON corrompido: cai no fallback
    }
  }
  return placaFallback ? normalizarPlacas([placaFallback]) : [];
}

function txt(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t === '' ? null : t;
}
function inteiro(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.trim());
    return Number.isFinite(n) ? Math.trunc(n) : null;
  }
  return null;
}

interface CamposVeiculo {
  renavam: string | null;
  ano_modelo: number | null;
  ano_fabricacao: number | null;
  tipo: string | null;
  tipo_carreta: string | null;
  marca_modelo: string | null;
  chassi: string | null;
  cidade: string | null;
}
function lerCampos(o: Record<string, unknown>): CamposVeiculo {
  return {
    renavam: txt(o.renavam),
    ano_modelo: inteiro(o.ano_modelo),
    ano_fabricacao: inteiro(o.ano_fabricacao),
    tipo: txt(o.tipo),
    tipo_carreta: txt(o.tipo_carreta),
    marca_modelo: txt(o.marca_modelo),
    chassi: txt(o.chassi),
    cidade: txt(o.cidade),
  };
}

async function auditar(
  c: Context<{ Bindings: Bindings }>,
  tipo: string,
  detalhes: unknown
): Promise<void> {
  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, NULL, ?, ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      tipo,
      JSON.stringify(detalhes),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      new Date().toISOString()
    )
    .run();
}

// POST /api/veiculos/importar — cadastra/atualiza a frota em lote (upsert por
// placa). Registrada ANTES de /:id pra não colidir. Corpo: { veiculos: [...] }.
veiculosRouter.post('/importar', async (c) => {
  let corpo: { veiculos?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const lista = Array.isArray(corpo.veiculos) ? corpo.veiculos : [];
  if (lista.length === 0) return c.json({ ok: false, erro: 'Nenhum veículo pra importar.' }, 400);

  const agora = new Date().toISOString();
  const erros: string[] = [];
  const stmts = [];
  for (const item of lista) {
    const o = (item ?? {}) as Record<string, unknown>;
    const placa = normalizarPlaca(typeof o.placa === 'string' ? o.placa : '');
    if (!placa) {
      erros.push(`placa inválida: ${JSON.stringify(o.placa)}`);
      continue;
    }
    const campos = lerCampos(o);
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO veiculos
           (id, placa, renavam, ano_modelo, ano_fabricacao, tipo, tipo_carreta,
            marca_modelo, chassi, cidade, ativo, criado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT(placa) DO UPDATE SET
           renavam=excluded.renavam, ano_modelo=excluded.ano_modelo,
           ano_fabricacao=excluded.ano_fabricacao, tipo=excluded.tipo,
           tipo_carreta=excluded.tipo_carreta, marca_modelo=excluded.marca_modelo,
           chassi=excluded.chassi, cidade=excluded.cidade, atualizado_em=?`
      ).bind(
        crypto.randomUUID(),
        placa,
        campos.renavam,
        campos.ano_modelo,
        campos.ano_fabricacao,
        campos.tipo,
        campos.tipo_carreta,
        campos.marca_modelo,
        campos.chassi,
        campos.cidade,
        agora,
        agora
      )
    );
  }
  for (let i = 0; i < stmts.length; i += 50) {
    await c.env.DB.batch(stmts.slice(i, i + 50));
  }
  await auditar(c, 'veiculos_importados', { processados: stmts.length, erros: erros.length });
  return c.json({ ok: true, processados: stmts.length, erros: erros.slice(0, 20) });
});

// GET /api/veiculos — lista (busca + paginação) + contadores da frota
veiculosRouter.get('/', async (c) => {
  const busca = (c.req.query('busca') ?? '').trim();
  const ativoQ = c.req.query('ativo');
  const pag = lerPaginacao(c.req.query('pagina'), c.req.query('por_pagina'));

  const cond: string[] = [];
  const binds: unknown[] = [];
  if (busca) {
    const b = `%${busca.toUpperCase()}%`;
    cond.push(
      `(UPPER(placa) LIKE ? OR UPPER(COALESCE(renavam,'')) LIKE ? OR UPPER(COALESCE(marca_modelo,'')) LIKE ? OR UPPER(COALESCE(cidade,'')) LIKE ?)`
    );
    binds.push(b, b, b, b);
  }
  if (ativoQ === '1' || ativoQ === '0') {
    cond.push('ativo = ?');
    binds.push(Number(ativoQ));
  }
  const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';

  const totalRow = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM veiculos ${where}`)
    .bind(...binds)
    .first<{ n: number }>();
  const total = totalRow?.n ?? 0;

  const listaSql = `SELECT * FROM veiculos ${where} ORDER BY placa ${pag.paginado ? 'LIMIT ? OFFSET ?' : ''}`;
  const listaBinds = pag.paginado ? [...binds, pag.porPagina, pag.offset] : binds;
  const { results: veiculos } = await c.env.DB.prepare(listaSql).bind(...listaBinds).all();

  const cont = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN ativo=1 THEN 1 ELSE 0 END) AS ativos,
            SUM(CASE WHEN tipo='Cavalo' THEN 1 ELSE 0 END) AS cavalos,
            SUM(CASE WHEN tipo='Carreta' THEN 1 ELSE 0 END) AS carretas
       FROM veiculos`
  ).first<{ total: number; ativos: number; cavalos: number; carretas: number }>();

  return c.json({
    ok: true,
    veiculos,
    contadores: cont ?? { total: 0, ativos: 0, cavalos: 0, carretas: 0 },
    paginacao: pag.paginado
      ? respostaPaginacao(pag.pagina, pag.porPagina, total)
      : paginacaoTudoNumaPagina(total),
  });
});

// ---------------------------------------------------------------------------
// MODELO CANÔNICO (0058) — unificar grafias do mesmo modelo. O marca_modelo é
// texto livre da planilha; a lente por modelo agrupava por normalização
// automática, e "FH 460" vs "FH460 4X2" fatiava o mesmo caminhão. Aqui o
// admin junta as grafias num nome só (gravado em veiculos.modelo_canonico,
// SEMPRE normalizado — os filtros que normalizam por cima continuam batendo).
// ---------------------------------------------------------------------------

// GET /api/veiculos/modelos — os modelos EFETIVOS da frota, com contagem e as
// grafias originais de cada grupo (matéria-prima da tela de unificação).
veiculosRouter.get('/modelos', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT marca_modelo, modelo_canonico, tipo, ativo FROM veiculos'
  ).all<{ marca_modelo: string | null; modelo_canonico: string | null; tipo: string | null; ativo: number }>();

  const grupos = new Map<
    string,
    { veiculos: number; grafias: Map<string, number>; tipos: Set<string>; unificado: boolean }
  >();
  for (const v of results ?? []) {
    const modelo = modeloEfetivo(v.modelo_canonico, v.marca_modelo);
    if (!modelo) continue;
    const g =
      grupos.get(modelo) ??
      grupos.set(modelo, { veiculos: 0, grafias: new Map(), tipos: new Set(), unificado: false }).get(modelo)!;
    g.veiculos += 1;
    const grafia = (v.marca_modelo ?? '').trim();
    if (grafia) g.grafias.set(grafia, (g.grafias.get(grafia) ?? 0) + 1);
    if (v.tipo) g.tipos.add(v.tipo);
    if ((v.modelo_canonico ?? '').trim()) g.unificado = true;
  }

  const modelos = [...grupos.entries()]
    .map(([modelo, g]) => ({
      modelo,
      veiculos: g.veiculos,
      tipos: [...g.tipos].sort(),
      unificado: g.unificado,
      grafias: [...g.grafias.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([grafia, n]) => ({ grafia, n })),
    }))
    .sort((a, b) => b.veiculos - a.veiculos || a.modelo.localeCompare(b.modelo));
  return c.json({ ok: true, modelos });
});

// POST /api/veiculos/modelos/unificar — {de: string[] (modelos efetivos), para: string}.
// Grava `para` (normalizado) como modelo_canonico de TODO veículo cujo modelo
// efetivo hoje está em `de`. Reversível por natureza (é só unificar de novo /
// renomear); auditado.
veiculosRouter.post('/modelos/unificar', async (c) => {
  const corpo = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const de = Array.isArray(corpo.de)
    ? corpo.de.filter((x): x is string => typeof x === 'string' && x.trim() !== '')
    : [];
  const para = normalizarModelo(typeof corpo.para === 'string' ? corpo.para : '');
  if (de.length === 0) return c.json({ ok: false, erro: 'Escolha ao menos um modelo pra unificar.' }, 400);
  if (!para || para.length > 80) {
    return c.json({ ok: false, erro: 'Dê um nome válido pro modelo unificado (até 80 letras).' }, 400);
  }

  const alvos = new Set(de.map((m) => normalizarModelo(m)));
  const { results } = await c.env.DB.prepare(
    'SELECT id, marca_modelo, modelo_canonico FROM veiculos'
  ).all<{ id: string; marca_modelo: string | null; modelo_canonico: string | null }>();

  const agora = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [];
  for (const v of results ?? []) {
    if (!alvos.has(modeloEfetivo(v.modelo_canonico, v.marca_modelo))) continue;
    stmts.push(
      c.env.DB.prepare('UPDATE veiculos SET modelo_canonico = ?, atualizado_em = ? WHERE id = ?').bind(
        para,
        agora,
        v.id
      )
    );
  }
  if (stmts.length === 0) {
    return c.json({ ok: false, erro: 'Nenhum veículo casa com os modelos escolhidos.' }, 400);
  }
  for (let i = 0; i < stmts.length; i += 50) {
    await c.env.DB.batch(stmts.slice(i, i + 50));
  }
  await auditar(c, 'modelos_unificados', { de, para, veiculos: stmts.length });
  return c.json({ ok: true, para, veiculos: stmts.length });
});

// GET /api/veiculos/:id/ficha?dias=90|365|tudo — a "ficha" do veículo: gasto no
// período (rateado pela placa), comparação com o período anterior, as notas
// atribuídas a ele e os itens que mais pesaram. Mesma atribuição da lente
// "Por veículo" da tela Custo (sem filtrar status → o total bate com lá).
veiculosRouter.get('/:id/ficha', async (c) => {
  const id = c.req.param('id');
  const veic = await c.env.DB.prepare('SELECT * FROM veiculos WHERE id = ?')
    .bind(id)
    .first<Record<string, unknown>>();
  if (!veic) return c.json({ ok: false, erro: 'Veículo não encontrado.' }, 404);

  const placa = String(veic.placa);
  const diasParam = c.req.query('dias');
  const dias = diasParam === 'tudo' ? null : Math.min(Math.max(Number(diasParam) || 90, 1), 3650);

  // Estreita a busca pra as notas DESTE veículo: placa canônica (coluna) OU a
  // placa dentro do JSON de placas (LIKE por "PLACA" entre aspas). Confirmação
  // final é no motor (fichaVeiculo só conta quando a placa está mesmo na lista).
  const alvoJson = `%"${placa}"%`;
  const [notasRes, itensRes] = await c.env.DB.batch<Record<string, unknown>>([
    c.env.DB.prepare(
      // Nota DESCARTADA fica de fora do gasto do veículo (saiu da fila).
      `SELECT id, numero, emitente_nome, valor, criada_em, data_emissao, placa, placas
         FROM notas WHERE descartada = 0 AND (placa = ?1 OR placas LIKE ?2)`
    ).bind(placa, alvoJson),
    c.env.DB.prepare(
      `SELECT i.nota_id, i.descricao, i.descricao_base, i.valor_total
         FROM nota_itens i JOIN notas n ON n.id = i.nota_id
        WHERE n.descartada = 0 AND (n.placa = ?1 OR n.placas LIKE ?2)`
    ).bind(placa, alvoJson),
  ]);

  const notas: NotaFichaVeiculo[] = ((notasRes.results ?? []) as Array<{
    id: string;
    numero: string | null;
    emitente_nome: string | null;
    valor: number | null;
    criada_em: string;
    data_emissao: string | null;
    placa: string | null;
    placas: string | null;
  }>).map((n) => ({
    id: n.id,
    numero: n.numero,
    emitente_nome: n.emitente_nome,
    valor: n.valor ?? 0,
    // Ficha do veículo também pelo período de EMISSÃO (ver dataDaCompra).
    data: dataDaCompra(n.data_emissao, n.criada_em),
    data_emissao: n.data_emissao,
    placas: lerPlacas(n.placas, n.placa),
  }));

  const itens: ItemVeiculo[] = ((itensRes.results ?? []) as Array<{
    nota_id: string;
    descricao: string;
    descricao_base: string | null;
    valor_total: number | null;
  }>)
    .filter((i) => i.valor_total != null && i.valor_total > 0)
    .map((i) => ({
      nota_id: i.nota_id,
      descricao: limparNomeProduto(i.descricao_base ?? i.descricao),
      valor: i.valor_total as number,
    }));

  const ficha = fichaVeiculo(placa, notas, itens, { agora: Date.now(), dias });
  return c.json({ ok: true, veiculo: veic, dias, ...ficha });
});

// POST /api/veiculos — cadastra um veículo
veiculosRouter.post('/', async (c) => {
  let corpo: Record<string, unknown>;
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const placa = normalizarPlaca(typeof corpo.placa === 'string' ? corpo.placa : '');
  if (!placa) return c.json({ ok: false, erro: 'Placa inválida.' }, 400);
  const existe = await c.env.DB.prepare('SELECT id FROM veiculos WHERE placa = ?').bind(placa).first();
  if (existe) return c.json({ ok: false, erro: 'Já existe um veículo com essa placa.' }, 409);

  const campos = lerCampos(corpo);
  const id = crypto.randomUUID();
  const agora = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO veiculos
       (id, placa, renavam, ano_modelo, ano_fabricacao, tipo, tipo_carreta,
        marca_modelo, chassi, cidade, ativo, criado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  )
    .bind(
      id, placa, campos.renavam, campos.ano_modelo, campos.ano_fabricacao,
      campos.tipo, campos.tipo_carreta, campos.marca_modelo, campos.chassi, campos.cidade, agora
    )
    .run();
  await auditar(c, 'veiculo_criado', { id, placa });
  return c.json({ ok: true, id }, 201);
});

// PUT /api/veiculos/:id — edita (form manda o registro inteiro)
veiculosRouter.put('/:id', async (c) => {
  const id = c.req.param('id');
  const alvo = await c.env.DB.prepare('SELECT id, placa FROM veiculos WHERE id = ?')
    .bind(id)
    .first<{ id: string; placa: string }>();
  if (!alvo) return c.json({ ok: false, erro: 'Veículo não encontrado.' }, 404);

  let corpo: Record<string, unknown>;
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  let placa = alvo.placa;
  if (corpo.placa !== undefined) {
    const p = normalizarPlaca(typeof corpo.placa === 'string' ? corpo.placa : '');
    if (!p) return c.json({ ok: false, erro: 'Placa inválida.' }, 400);
    if (p !== alvo.placa) {
      const dup = await c.env.DB.prepare('SELECT id FROM veiculos WHERE placa = ? AND id != ?')
        .bind(p, id)
        .first();
      if (dup) return c.json({ ok: false, erro: 'Já existe outro veículo com essa placa.' }, 409);
    }
    placa = p;
  }

  const campos = lerCampos(corpo);
  await c.env.DB.prepare(
    `UPDATE veiculos SET placa=?, renavam=?, ano_modelo=?, ano_fabricacao=?, tipo=?,
       tipo_carreta=?, marca_modelo=?, chassi=?, cidade=?, atualizado_em=? WHERE id=?`
  )
    .bind(
      placa, campos.renavam, campos.ano_modelo, campos.ano_fabricacao, campos.tipo,
      campos.tipo_carreta, campos.marca_modelo, campos.chassi, campos.cidade, new Date().toISOString(), id
    )
    .run();
  await auditar(c, 'veiculo_editado', { id, placa });
  return c.json({ ok: true });
});

// POST /api/veiculos/:id/ativo — { ativo: bool } liga/desliga
veiculosRouter.post('/:id/ativo', async (c) => {
  const id = c.req.param('id');
  let corpo: { ativo?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    corpo = {};
  }
  const ativo = corpo.ativo ? 1 : 0;
  const r = await c.env.DB.prepare('UPDATE veiculos SET ativo=?, atualizado_em=? WHERE id=?')
    .bind(ativo, new Date().toISOString(), id)
    .run();
  if ((r.meta.changes ?? 0) === 0) return c.json({ ok: false, erro: 'Veículo não encontrado.' }, 404);
  await auditar(c, 'veiculo_ativo', { id, ativo });
  return c.json({ ok: true });
});

// DELETE /api/veiculos/:id — remove do cadastro
veiculosRouter.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const alvo = await c.env.DB.prepare('SELECT placa FROM veiculos WHERE id=?')
    .bind(id)
    .first<{ placa: string }>();
  if (!alvo) return c.json({ ok: false, erro: 'Veículo não encontrado.' }, 404);
  await c.env.DB.prepare('DELETE FROM veiculos WHERE id=?').bind(id).run();
  await auditar(c, 'veiculo_removido', { id, placa: alvo.placa });
  return c.json({ ok: true });
});

export default veiculosRouter;
