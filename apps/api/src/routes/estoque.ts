// Área do ESTOQUE — a fila que o pessoal do estoque (papel 'estoque') vê e
// responde. Uma nota entra aqui quando é "de estoque" (flag da própria nota OU
// do cadastro do fornecedor, a mesma 📦 da Etapa 5) E ainda está `recebida`
// (não foi decidida). Não precisa de status novo: notas de estoque NÃO vão pro
// gestor regional (Fatia 2) — ficam `recebida` até o estoque autorizar/recusar.
//
// Quem chega aqui: papel 'estoque' (o dono da área) e também operador+ (pra
// você conferir/gerenciar). A trava de papel é no index.ts (exigirPapel).
//
// Fatia 3: LISTA (GET /fila) + servir o documento (arquivo/danfe) + as três
// ações — AUTORIZAR (a nota vira `autorizada` e segue pro financeiro; o estoque
// é o aprovador FINAL), RECUSAR (vira `recusada` com motivo) e conferir CÓDIGO
// de estoque (ação separada da decisão — grava `codigos_itens`).
// Fatia 4: cada ação dispara um aviso no sininho do admin.
import { Hono } from 'hono';
import { normalizarPlacas, calcularPlacaAusente } from '../lib/placa';
import { criarAviso, type SeveridadeAviso } from '../lib/avisos';
import { avisoTipoAtivo } from '../lib/configuracoes';
import { coletarArquivos, salvarAnexos } from '../lib/anexos';
import type { Variables } from '../middleware/autenticacao';

type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
};

const estoqueRouter = new Hono<{ Bindings: Bindings; Variables: Variables }>();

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

/** Itens/serviços do mais caro pro mais barato (sem valor por último). Cada item
 *  leva o `indice` ORIGINAL no itens_json — é por ele que o código de estoque
 *  volta alinhado, independente da ordem de exibição. JSON quebrado vira []. */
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

/** Lista canônica de placas (Fase 3C), com fallback pra placa única. */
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

/** Códigos de estoque já gravados nesta nota (ação separada), pra tela mostrar
 *  o que já foi conferido. JSON quebrado vira null. */
function lerCodigos(
  codigosJson: string | null
): { itens: (string | null)[] | null; geral: string | null; por: string; em: string } | null {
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

// GET /api/estoque/fila — as notas de estoque pendentes (recebidas, não decididas).
// A ROTA (a nota estar nesta fila) vem de rota_estoque — nota OU fornecedor. Já o
// `pede_estoque` (habilita os campos de código) é a flag `estoque`, INDEPENDENTE
// da rota: uma nota pode estar na fila do estoque sem pedir código, e vice-versa.
estoqueRouter.get('/fila', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT n.id, n.tipo, n.numero, n.serie, n.emitente_nome, n.emitente_cnpj,
            n.uf_emitente, n.valor, n.natureza_operacao, n.data_emissao, n.placa, n.placas,
            n.itens_json, n.resumo_ia, n.codigos_itens, n.arquivo_r2_key, n.danfe_r2_key,
            n.criada_em,
            f.resumo_padrao AS forn_resumo_padrao,
            (n.estoque = 1 OR COALESCE(f.estoque, 0) = 1) AS pede_estoque
     FROM notas n
     LEFT JOIN fornecedores f ON f.cnpj = n.emitente_cnpj
     WHERE (n.rota_estoque = 1 OR COALESCE(f.rota_estoque, 0) = 1) AND n.status = 'recebida'
       -- Nota DESCARTADA (lixeira) não entra na fila do estoque (26/07/2026 —
       -- mesmo conserto da página do aprovador).
       AND n.descartada = 0
       -- "Não é minha" do estoque (28/07): nota DEVOLVIDA sai desta fila mesmo
       -- que o FORNECEDOR continue com rota de estoque (o OR acima a puxaria de
       -- volta e a devolução viraria briga infinita). Com destino, ela ganha
       -- gestor_id (o guard de baixo); sem destino, fica o motivo DEVOLVIDA.
       AND n.gestor_id IS NULL
       AND COALESCE(n.motivo_roteamento, '') != 'DEVOLVIDA'
     ORDER BY n.criada_em ASC`
  ).all<LinhaFila>();

  // Item 7 (28/07): a lista de aprovadores pro "não é minha" — só id+nome.
  const { results: aprovadores } = await c.env.DB.prepare(
    'SELECT id, nome FROM gestores WHERE ativo = 1 ORDER BY nome'
  ).all<{ id: string; nome: string }>();

  return c.json({
    ok: true,
    fila: results.map(itemFila),
    total: results.length,
    aprovadores: aprovadores ?? [],
  });
});

// --- Ações da fila (autorizar / recusar / código) ------------------------

type NotaEstoque = {
  id: string;
  status: string;
  numero: string | null;
  emitente_nome: string | null;
  arquivo_r2_key: string | null;
  danfe_r2_key: string | null;
  itens_json: string | null;
  descartada: number;
  eh_estoque: number;
};

/** Carrega a nota confirmando que ela é MESMO da ROTA de estoque (rota_estoque
 *  da nota ou do fornecedor). Nota que não é de estoque não pertence a esta
 *  área → null. */
async function carregarNotaEstoque(db: D1Database, id: string): Promise<NotaEstoque | null> {
  const nota = await db
    .prepare(
      `SELECT n.id, n.status, n.numero, n.emitente_nome, n.arquivo_r2_key, n.danfe_r2_key,
              n.itens_json, n.descartada, n.gestor_id, n.motivo_roteamento,
              (n.rota_estoque = 1 OR COALESCE(f.rota_estoque, 0) = 1) AS eh_estoque
       FROM notas n
       LEFT JOIN fornecedores f ON f.cnpj = n.emitente_cnpj
       WHERE n.id = ?`
    )
    .bind(id)
    .first<NotaEstoque & { gestor_id: string | null; motivo_roteamento: string | null }>();
  // Descartada não pertence a NENHUMA fila de decisão (26/07/2026).
  if (!nota || nota.eh_estoque !== 1 || nota.descartada === 1) return null;
  // Devolvida ("não é minha", 28/07) saiu desta área — mesmo critério da fila.
  if (nota.gestor_id !== null || nota.motivo_roteamento === 'DEVOLVIDA') return null;
  return nota;
}

/** Cria o aviso no sininho do admin (Fatia 4). Roda em background e engole o
 *  próprio erro — nunca atrasa nem quebra a resposta ao estoque. */
async function avisarEstoque(
  c: { env: Bindings; executionCtx?: { waitUntil(p: Promise<unknown>): void } },
  args: { nota: NotaEstoque; titulo: string; descricao: string; severidade?: SeveridadeAviso; sufixoChave: string }
): Promise<void> {
  const tarefa = (async () => {
    if (!(await avisoTipoAtivo(c.env.DB, 'estoque_acao'))) return;
    await criarAviso(c.env.DB, {
      tipo: 'estoque_acao',
      severidade: args.severidade ?? 'info',
      titulo: args.titulo,
      descricao: args.descricao,
      chave: `estoque_acao:${args.nota.id}:${args.sufixoChave}`,
      payload: { nota_id: args.nota.id },
    });
  })();
  try {
    c.executionCtx?.waitUntil(tarefa);
  } catch {
    await tarefa; // ambiente sem waitUntil (teste local)
  }
}

function registrarEvento(
  c: { env: Bindings; req: { header: (n: string) => string | undefined } },
  notaId: string,
  tipoEvento: string,
  detalhes: Record<string, unknown>,
  agora: string
): D1PreparedStatement {
  return c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    crypto.randomUUID(),
    notaId,
    tipoEvento,
    JSON.stringify(detalhes),
    c.req.header('cf-connecting-ip') ?? null,
    c.req.header('user-agent') ?? null,
    agora
  );
}

function rotuloNota(nota: NotaEstoque): string {
  const num = nota.numero ? `NF ${nota.numero}` : 'a nota';
  const emit = nota.emitente_nome ? ` (${nota.emitente_nome})` : '';
  return `${num}${emit}`;
}

// POST /api/estoque/:notaId/autorizar — { observacao? } — o estoque é o
// aprovador FINAL: a nota vira `autorizada` e segue pro financeiro. Igual ao
// autorizar-admin, NÃO grava respondida_em nem ressalva (essas medem o GESTOR
// regional; aqui não passou gestor). A observação vai só pra auditoria.
estoqueRouter.post('/:notaId/autorizar', async (c) => {
  const id = c.req.param('notaId');
  const usuario = c.get('usuario');
  let corpo: { observacao?: unknown } = {};
  try {
    corpo = await c.req.json();
  } catch {
    // corpo vazio é aceito — a observação é opcional
  }
  const observacao =
    typeof corpo.observacao === 'string' && corpo.observacao.trim() !== ''
      ? corpo.observacao.trim().slice(0, 500)
      : null;

  const nota = await carregarNotaEstoque(c.env.DB, id);
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada na fila de estoque.' }, 404);

  const agora = new Date().toISOString();
  // Transição atômica: só autoriza se ainda está pendente na fila.
  const resultado = await c.env.DB.prepare(
    `UPDATE notas SET status = 'autorizada', motivo_recusa = NULL, decisao_origem = 'estoque',
            decidido_por = ?, atualizada_em = ?
      WHERE id = ? AND status = 'recebida'`
  )
    .bind(usuario.nome, agora, id)
    .run();
  if (resultado.meta.changes !== 1) {
    return c.json({ ok: false, erro: 'Esta nota já foi respondida.', situacao: 'respondida' }, 409);
  }

  const detalhes: Record<string, unknown> = { origem: 'estoque', por: usuario.nome };
  if (observacao) detalhes.observacao = observacao;
  await c.env.DB.batch([registrarEvento(c, id, 'autorizada', detalhes, agora)]);

  await avisarEstoque(c, {
    nota,
    titulo: `Estoque autorizou ${rotuloNota(nota)}`,
    descricao: `${usuario.nome} autorizou${observacao ? ` — “${observacao}”` : ''}.`,
    severidade: 'info',
    sufixoChave: 'autorizada',
  });

  return c.json({ ok: true, resultado: 'autorizada', nota_id: id });
});

// POST /api/estoque/:notaId/recusar — { motivo } — a nota vira `recusada`.
estoqueRouter.post('/:notaId/recusar', async (c) => {
  const id = c.req.param('notaId');
  const usuario = c.get('usuario');
  let corpo: { motivo?: unknown } = {};
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const motivo =
    typeof corpo.motivo === 'string' && corpo.motivo.trim() !== '' ? corpo.motivo.trim().slice(0, 500) : null;
  if (!motivo || motivo.length < 3) {
    return c.json({ ok: false, erro: 'Informe o motivo da recusa (ao menos 3 caracteres).' }, 400);
  }

  const nota = await carregarNotaEstoque(c.env.DB, id);
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada na fila de estoque.' }, 404);

  const agora = new Date().toISOString();
  const resultado = await c.env.DB.prepare(
    `UPDATE notas SET status = 'recusada', motivo_recusa = ?, decisao_origem = 'estoque',
            decidido_por = ?, atualizada_em = ?
      WHERE id = ? AND status = 'recebida'`
  )
    .bind(motivo, usuario.nome, agora, id)
    .run();
  if (resultado.meta.changes !== 1) {
    return c.json({ ok: false, erro: 'Esta nota já foi respondida.', situacao: 'respondida' }, 409);
  }

  await c.env.DB.batch([
    registrarEvento(c, id, 'recusada', { origem: 'estoque', por: usuario.nome, motivo }, agora),
  ]);

  await avisarEstoque(c, {
    nota,
    titulo: `Estoque recusou ${rotuloNota(nota)}`,
    descricao: `${usuario.nome} recusou — “${motivo}”.`,
    severidade: 'atencao',
    sufixoChave: 'recusada',
  });

  return c.json({ ok: true, resultado: 'recusada', nota_id: id });
});

// POST /api/estoque/:notaId/nao-e-minha — { destino?, observacao? } — a MESMA
// saída que os aprovadores têm desde 27/07 (diagnóstico 28/07, item 7,
// aprovado pelo Guilherme): o Estoque é o MAIOR decisor do sistema (109
// autorizações) e não tinha o que fazer com nota que caiu errada na fila.
//   - destino = id de gestor ativo → a nota vai pra fila dele (rota_estoque=0,
//     gestor definido; a janela de arrependimento manda o link sozinha);
//   - destino ausente/null → volta pra triagem do escritório (sem aprovador).
// Nos dois casos a nota SAI da fila do estoque mesmo que o FORNECEDOR continue
// com rota de estoque (guards da fila/carregarNotaEstoque cuidam disso).
estoqueRouter.post('/:notaId/nao-e-minha', async (c) => {
  const id = c.req.param('notaId');
  const usuario = c.get('usuario');
  let corpo: { destino?: unknown; observacao?: unknown } = {};
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const destinoId =
    typeof corpo.destino === 'string' && corpo.destino !== '' ? corpo.destino : null;
  const observacao =
    typeof corpo.observacao === 'string' && corpo.observacao.trim() !== ''
      ? corpo.observacao.trim().slice(0, 300)
      : null;

  const nota = await carregarNotaEstoque(c.env.DB, id);
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada na fila de estoque.' }, 404);
  if (nota.status !== 'recebida') {
    return c.json({ ok: false, erro: 'Esta nota já foi respondida.', situacao: 'respondida' }, 409);
  }

  let destinoNome: string | null = null;
  if (destinoId) {
    const g = await c.env.DB.prepare('SELECT nome FROM gestores WHERE id = ? AND ativo = 1')
      .bind(destinoId)
      .first<{ nome: string }>();
    if (!g) return c.json({ ok: false, erro: 'Aprovador indicado não encontrado.' }, 400);
    destinoNome = g.nome;
  }

  const quemDevolveu = `Estoque — ${usuario.nome}`;
  const agora = new Date().toISOString();
  // Transição atômica. envio_cancelado zera de propósito: destino novo é
  // contexto novo — a varredura da janela pode agendar o envio pro gestor.
  const r = await c.env.DB.prepare(
    `UPDATE notas SET rota_estoque = 0, gestor_id = ?, status = 'recebida',
            motivo_roteamento = 'DEVOLVIDA', motivo_roteamento_ref = ?,
            envio_cancelado = 0, atualizada_em = ?
      WHERE id = ? AND status = 'recebida' AND descartada = 0`
  )
    .bind(destinoId, quemDevolveu, agora, id)
    .run();
  if (r.meta.changes !== 1) {
    return c.json({ ok: false, erro: 'Esta nota mudou de situação — atualize a página.', situacao: 'respondida' }, 409);
  }

  await c.env.DB.batch([
    registrarEvento(
      c,
      id,
      'nota_devolvida',
      {
        origem: 'estoque',
        por: quemDevolveu,
        destino: destinoId,
        destino_nome: destinoNome,
        sem_conhecimento: destinoId === null,
        observacao,
      },
      agora
    ),
  ]);

  // Aviso tipo 'nota_devolvida' (nível ATENÇÃO — pede decisão), não
  // 'estoque_acao' (nível log): devolução sem destino deixa a nota parada na
  // triagem, e isso o admin PRECISA ver como pendência.
  try {
    await criarAviso(c.env.DB, {
      tipo: 'nota_devolvida',
      severidade: destinoId ? 'info' : 'atencao',
      titulo: destinoId
        ? `Estoque devolveu ${rotuloNota(nota)} para ${destinoNome}`
        : `Estoque devolveu ${rotuloNota(nota)} — sem saber de quem é`,
      descricao: destinoId
        ? `${usuario.nome} disse que esta nota não é do estoque e indicou ${destinoNome}. Ela já está na fila dele (página fixa); mande o link se quiser avisar por WhatsApp.${observacao ? ` Observação: “${observacao}”.` : ''}`
        : `${usuario.nome} disse que esta nota não é do estoque e não soube indicar o responsável. Ela voltou pra sua triagem, sem aprovador.${observacao ? ` Observação: “${observacao}”.` : ''}`,
      payload: {
        nota_id: id,
        devolvida_por: quemDevolveu,
        destino_id: destinoId,
        destino_nome: destinoNome,
        observacao,
      },
      chave: `nota_devolvida:${id}:${destinoId ?? 'triagem'}`,
    });
  } catch (erro) {
    console.error('Aviso de devolução do estoque falhou (devolução já valeu):', erro);
  }

  return c.json({
    ok: true,
    resultado: 'devolvida',
    nota_id: id,
    destino_nome: destinoNome,
    sem_conhecimento: destinoId === null,
  });
});

// POST /api/estoque/:notaId/codigo — { codigos?, codigo_geral? } — conferir o
// código de estoque. Ação SEPARADA da decisão: grava `notas.codigos_itens` sem
// mexer no status. Só vale enquanto a nota está pendente na fila (recebida).
// Mesmo formato/validação da rota do gestor (publico /responder).
const REGEX_CODIGO = /^[A-Za-z0-9 ._/-]{1,40}$/;

estoqueRouter.post('/:notaId/codigo', async (c) => {
  const id = c.req.param('notaId');
  const usuario = c.get('usuario');
  let corpo: { lista?: unknown; codigos?: unknown; codigo_geral?: unknown } = {};
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  const nota = await carregarNotaEstoque(c.env.DB, id);
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada na fila de estoque.' }, 404);
  if (nota.status !== 'recebida') {
    return c.json({ ok: false, erro: 'Esta nota já foi respondida.', situacao: 'respondida' }, 409);
  }

  // Lista LIVRE de códigos: o estoque adiciona/remove quantos quiser (+/-),
  // sem depender dos itens do XML. Quando vem `lista`, ela é a fonte da verdade.
  if (corpo.lista !== undefined) {
    if (!Array.isArray(corpo.lista)) {
      return c.json({ ok: false, erro: 'Lista de códigos inválida.' }, 400);
    }
    const lista: string[] = [];
    for (const entrada of corpo.lista) {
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
    if (lista.length === 0) {
      return c.json({ ok: false, erro: 'Nenhum código informado.' }, 400);
    }
    if (lista.length > 50) {
      return c.json({ ok: false, erro: 'Muitos códigos (máximo 50).' }, 400);
    }

    const agora = new Date().toISOString();
    const codigosJson = JSON.stringify({ lista, itens: null, geral: null, por: usuario.nome, em: agora });
    const resultado = await c.env.DB.prepare(
      `UPDATE notas SET codigos_itens = ?, atualizada_em = ? WHERE id = ? AND status = 'recebida'`
    )
      .bind(codigosJson, agora, id)
      .run();
    if (resultado.meta.changes !== 1) {
      return c.json({ ok: false, erro: 'Esta nota já foi respondida.', situacao: 'respondida' }, 409);
    }

    await c.env.DB.batch([
      registrarEvento(c, id, 'codigo_estoque', { origem: 'estoque', por: usuario.nome, codigos: JSON.parse(codigosJson) }, agora),
    ]);

    await avisarEstoque(c, {
      nota,
      titulo: `Estoque conferiu ${rotuloNota(nota)} com código`,
      descricao: `${usuario.nome} registrou ${lista.length === 1 ? 'o código' : `${lista.length} códigos`} de estoque.`,
      severidade: 'info',
      sufixoChave: 'codigo',
    });

    return c.json({ ok: true, nota_id: id, codigos: JSON.parse(codigosJson) });
  }

  let itens: unknown[] = [];
  try {
    itens = nota.itens_json ? (JSON.parse(nota.itens_json) as unknown[]) : [];
  } catch {
    itens = [];
  }
  const quantosItens = Array.isArray(itens) ? itens.length : 0;
  const porItem: (string | null)[] = new Array(quantosItens).fill(null);

  if (corpo.codigos !== undefined) {
    if (!Array.isArray(corpo.codigos)) {
      return c.json({ ok: false, erro: 'Códigos de estoque inválidos.' }, 400);
    }
    for (const entrada of corpo.codigos) {
      const e = entrada as { indice?: unknown; codigo?: unknown };
      if (
        typeof e.indice !== 'number' ||
        !Number.isInteger(e.indice) ||
        e.indice < 0 ||
        e.indice >= quantosItens
      ) {
        return c.json({ ok: false, erro: 'Item inválido nos códigos de estoque.' }, 400);
      }
      const codigo = typeof e.codigo === 'string' ? e.codigo.trim() : '';
      if (codigo === '') continue; // campo em branco: ok
      if (!REGEX_CODIGO.test(codigo)) {
        return c.json(
          { ok: false, erro: 'Código de estoque inválido — use letras, números, ponto, hífen ou barra (até 40).' },
          400
        );
      }
      porItem[e.indice] = codigo;
    }
  }

  let geral: string | null = null;
  if (typeof corpo.codigo_geral === 'string' && corpo.codigo_geral.trim() !== '') {
    const codigo = corpo.codigo_geral.trim();
    if (!REGEX_CODIGO.test(codigo)) {
      return c.json(
        { ok: false, erro: 'Código de estoque inválido — use letras, números, ponto, hífen ou barra (até 40).' },
        400
      );
    }
    geral = codigo;
  }

  if (geral === null && !porItem.some((x) => x !== null)) {
    return c.json({ ok: false, erro: 'Nenhum código informado.' }, 400);
  }

  const agora = new Date().toISOString();
  const codigosJson = JSON.stringify({
    itens: quantosItens > 0 ? porItem : null,
    geral,
    por: usuario.nome,
    em: agora,
  });
  const resultado = await c.env.DB.prepare(
    `UPDATE notas SET codigos_itens = ?, atualizada_em = ? WHERE id = ? AND status = 'recebida'`
  )
    .bind(codigosJson, agora, id)
    .run();
  if (resultado.meta.changes !== 1) {
    return c.json({ ok: false, erro: 'Esta nota já foi respondida.', situacao: 'respondida' }, 409);
  }

  await c.env.DB.batch([
    registrarEvento(c, id, 'codigo_estoque', { origem: 'estoque', por: usuario.nome, codigos: JSON.parse(codigosJson) }, agora),
  ]);

  await avisarEstoque(c, {
    nota,
    titulo: `Estoque conferiu ${rotuloNota(nota)} com código`,
    descricao: `${usuario.nome} registrou o código de estoque.`,
    severidade: 'info',
    sufixoChave: 'codigo',
  });

  return c.json({ ok: true, nota_id: id, codigos: JSON.parse(codigosJson) });
});

// POST /api/estoque/:notaId/placa — { placas?: string[], placa?: string } — o
// estoque pode registrar/ajustar a(s) placa(s) do veículo (Frente 2). Escrita
// dupla: notas.placa (a 1ª) + notas.placas (JSON canônico). Só enquanto pendente.
estoqueRouter.post('/:notaId/placa', async (c) => {
  const id = c.req.param('notaId');
  const usuario = c.get('usuario');
  let corpo: { placas?: unknown; placa?: unknown } = {};
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  const nota = await carregarNotaEstoque(c.env.DB, id);
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada na fila de estoque.' }, 404);
  if (nota.status !== 'recebida') {
    return c.json({ ok: false, erro: 'Esta nota já foi respondida.', situacao: 'respondida' }, 409);
  }

  const brutas = Array.isArray(corpo.placas)
    ? (corpo.placas as unknown[] as string[])
    : typeof corpo.placa === 'string'
      ? [corpo.placa]
      : [];
  const placas = normalizarPlacas(brutas);
  if (placas.length > 10) {
    return c.json({ ok: false, erro: 'No máximo 10 placas por nota.' }, 400);
  }

  const placa = placas[0] ?? null;
  const placasJson = placas.length > 0 ? JSON.stringify(placas) : null;
  const agora = new Date().toISOString();
  // D2 do plano Mesa (25/07/2026): antes gravava placa_ausente = 0 FIXO — quem
  // LIMPAVA as placas por aqui apagava o aviso "sem placa" junto (divergindo da
  // fórmula canônica). Agora recalcula igual a todo mundo (calcularPlacaAusente).
  const contexto = await c.env.DB.prepare(
    `SELECT COALESCE(g.tipo, '') AS gestor_tipo, COALESCE(f.placa_dispensada, 0) AS dispensada
       FROM notas n
       LEFT JOIN gestores g ON g.id = n.gestor_id
       LEFT JOIN fornecedores f ON f.cnpj = n.emitente_cnpj
      WHERE n.id = ?`
  )
    .bind(id)
    .first<{ gestor_tipo: string; dispensada: number }>();
  const placaAusente = calcularPlacaAusente({
    temPlaca: placas.length > 0,
    gestorEhManutencao: contexto?.gestor_tipo === 'manutencao',
    placaDispensada: contexto?.dispensada === 1,
  });
  const resultado = await c.env.DB.prepare(
    `UPDATE notas SET placa = ?, placas = ?, placa_ausente = ?, atualizada_em = ?
      WHERE id = ? AND status = 'recebida'`
  )
    .bind(placa, placasJson, placaAusente, agora, id)
    .run();
  if (resultado.meta.changes !== 1) {
    return c.json({ ok: false, erro: 'Esta nota já foi respondida.', situacao: 'respondida' }, 409);
  }

  await c.env.DB.batch([
    registrarEvento(c, id, 'placa_editada', { origem: 'estoque', por: usuario.nome, placas }, agora),
  ]);

  await avisarEstoque(c, {
    nota,
    titulo: `Estoque registrou placa em ${rotuloNota(nota)}`,
    descricao: placas.length
      ? `${usuario.nome} informou ${placas.length === 1 ? 'a placa' : 'as placas'}: ${placas.join(', ')}.`
      : `${usuario.nome} limpou as placas.`,
    severidade: 'info',
    sufixoChave: 'placa',
  });

  return c.json({ ok: true, nota_id: id, placas });
});

// --- Anexos do estoque (foto/PDF pro admin) -------------------------------

// POST /api/estoque/:notaId/anexo — multipart { arquivos[] (ou arquivo) } — o
// estoque anexa uma OU VÁRIAS fotos/PDFs (ex.: foto da peça, comprovante) pra o
// admin ver depois no detalhe da nota. Mesma tabela `nota_anexos` e prefixo R2
// (`anexos/{nota_id}/...`) do admin, sempre tipo 'outro' e SEM leitura por IA
// (validação/gravação no lib/anexos.ts). Só enquanto a nota está pendente.
estoqueRouter.post('/:notaId/anexo', async (c) => {
  const id = c.req.param('notaId');
  const usuario = c.get('usuario');

  const nota = await carregarNotaEstoque(c.env.DB, id);
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada na fila de estoque.' }, 404);
  if (nota.status !== 'recebida') {
    return c.json({ ok: false, erro: 'Esta nota já foi respondida.', situacao: 'respondida' }, 409);
  }

  let corpo: Record<string, unknown>;
  try {
    corpo = (await c.req.parseBody({ all: true })) as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, erro: "Envie o(s) arquivo(s) no campo 'arquivos'." }, 400);
  }
  const arquivos = coletarArquivos(corpo);
  if (arquivos.length === 0) {
    return c.json({ ok: false, erro: "Envie ao menos um anexo no campo 'arquivos'." }, 400);
  }

  const r = await salvarAnexos(c.env, {
    notaId: id,
    arquivos,
    tipo: 'outro',
    origem: 'estoque',
    por: usuario.nome,
    ip: c.req.header('cf-connecting-ip') ?? null,
    userAgent: c.req.header('user-agent') ?? null,
  });
  if (!r.ok) return c.json({ ok: false, erro: r.erro }, r.status);

  const quantos = r.salvos.length;
  const nomes = r.salvos.map((a) => a.nome);
  await avisarEstoque(c, {
    nota,
    titulo: `Estoque anexou ${quantos === 1 ? 'arquivo' : `${quantos} arquivos`} em ${rotuloNota(nota)}`,
    descricao:
      quantos === 1
        ? `${usuario.nome} anexou "${nomes[0]}".`
        : `${usuario.nome} anexou ${quantos} arquivos: ${nomes.join(', ')}.`,
    severidade: 'info',
    sufixoChave: `anexo:${r.salvos[0].id}`,
  });

  return c.json({ ok: true, nota_id: id, anexos: r.salvos.map((a) => ({ id: a.id, nome: a.nome })) });
});

// --- Servir o documento pro estoque (só leitura, só notas de estoque) -----

function servirR2(objeto: R2ObjectBody | null, ehPdf: boolean): Response {
  const headers: Record<string, string> = { 'X-Content-Type-Options': 'nosniff' };
  headers['Content-Type'] = ehPdf ? 'application/pdf' : 'application/xml';
  headers['Content-Disposition'] = 'inline';
  return new Response(objeto!.body, { status: 200, headers });
}

// GET /api/estoque/:notaId/arquivo — stream do documento da nota de estoque
// pra o estoque conferir. Guarda: só serve se a nota é MESMO de estoque. Quando
// o documento é XML (não abre bem no celular) mas há DANFE gerado, serve o
// DANFE (PDF) — mesmo espírito da rota pública do gestor. Assim a tela tem UM
// botão só "Ver documento".
estoqueRouter.get('/:notaId/arquivo', async (c) => {
  const nota = await carregarNotaEstoque(c.env.DB, c.req.param('notaId'));
  if (!nota) return c.json({ ok: false, erro: 'Arquivo não encontrado' }, 404);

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

export default estoqueRouter;
