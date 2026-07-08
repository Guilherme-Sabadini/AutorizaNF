// Guias de Pagamento (Etapa 2) — o admin seleciona notas AUTORIZADAS do mesmo
// fornecedor e gera um PDF com identidade Blue (lib/guia-pdf.ts), numerado em
// sequência (GP-AAAA-NNNN) e guardado no R2. Regerar nunca apaga: a guia
// anterior das mesmas notas vira 'substituida' com o ponteiro pra nova.
// Sempre com bind — nunca interpolar valores em SQL.
import { Hono } from 'hono';
import { normalizarCnpj } from '../lib/cnpj';
import { validarPagamento, temPagamento, type DadosPagamento } from '../lib/pagamento';
import { gerarPdfGuia, type NotaDaGuia } from '../lib/guia-pdf';
import { lerConfiguracoes } from '../lib/configuracoes';

type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
};

const guiasRouter = new Hono<{ Bindings: Bindings }>();

// A guia pode ser gerada ANTES de o gestor autorizar (pedido do usuário:
// deixar meio pronta pra quando ele autorizar; o controle de pagamento é
// manual dele) — só nota RECUSADA fica de fora.

type LinhaNotaGuia = {
  id: string;
  numero: string | null;
  emitente_nome: string | null;
  emitente_cnpj: string | null;
  uf_emitente: string | null;
  valor: number | null;
  boleto_valor: number | null;
  natureza_operacao: string | null;
  data_emissao: string | null;
  resumo_ia: string | null;
  status: string;
};

/** Próximo número da sequência do ano: {PREFIXO}-2026-0001… O prefixo vem das
 *  Configurações (Etapa 4); a sequência é por prefixo+ano. */
async function proximoNumero(db: D1Database, ano: string, prefixo: string): Promise<string> {
  const ultimo = await db
    .prepare(`SELECT numero FROM guias_pagamento WHERE numero LIKE ? ORDER BY numero DESC LIMIT 1`)
    .bind(`${prefixo}-${ano}-%`)
    .first<{ numero: string }>();
  const sequencia = ultimo ? Number(ultimo.numero.slice(-4)) + 1 : 1;
  return `${prefixo}-${ano}-${String(sequencia).padStart(4, '0')}`;
}

// POST /api/guias — { nota_ids, vencimento, pagamento?, salvar_no_fornecedor? }
guiasRouter.post('/', async (c) => {
  let corpo: {
    nota_ids?: unknown;
    vencimento?: unknown;
    pagamento?: unknown;
    salvar_no_fornecedor?: unknown;
  };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  const idsBrutos = corpo.nota_ids;
  if (!Array.isArray(idsBrutos) || idsBrutos.length === 0) {
    return c.json({ ok: false, erro: 'Selecione ao menos uma nota.' }, 400);
  }
  const ids = [...new Set(idsBrutos.filter((x): x is string => typeof x === 'string' && x !== ''))];
  if (ids.length === 0 || ids.length > 100) {
    return c.json({ ok: false, erro: 'Seleção inválida (1 a 100 notas).' }, 400);
  }

  const vencimento = corpo.vencimento;
  if (typeof vencimento !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(vencimento)) {
    return c.json({ ok: false, erro: 'Informe o vencimento no formato AAAA-MM-DD.' }, 400);
  }

  // --- carrega e valida as notas ---
  const placeholders = ids.map(() => '?').join(',');
  const { results: notas } = await c.env.DB.prepare(
    `SELECT id, numero, emitente_nome, emitente_cnpj, uf_emitente, valor,
            boleto_valor, natureza_operacao, data_emissao, resumo_ia, status
     FROM notas WHERE id IN (${placeholders})`
  )
    .bind(...ids)
    .all<LinhaNotaGuia>();

  if (notas.length !== ids.length) {
    return c.json({ ok: false, erro: 'Alguma nota da seleção não existe mais.' }, 400);
  }
  const recusadas = notas.filter((n) => n.status === 'recusada');
  if (recusadas.length > 0) {
    return c.json(
      { ok: false, erro: 'Nota RECUSADA pelo gestor não entra em guia de pagamento.' },
      400
    );
  }

  // Mesmo fornecedor = mesmo CNPJ completo (canônico)
  const cnpjs = notas.map((n) => normalizarCnpj(n.emitente_cnpj));
  if (cnpjs.some((x) => x === null)) {
    return c.json({ ok: false, erro: 'Todas as notas da guia precisam ter CNPJ do emitente.' }, 400);
  }
  const cnpj = cnpjs[0] as string;
  if (cnpjs.some((x) => x !== cnpj)) {
    return c.json(
      { ok: false, erro: 'Todas as notas precisam ser do MESMO fornecedor (mesmo CNPJ completo).' },
      400
    );
  }
  const semValor = notas.filter((n) => (n.boleto_valor ?? n.valor) === null);
  if (semValor.length > 0) {
    return c.json(
      { ok: false, erro: `Nota ${semValor[0].numero ?? semValor[0].id} está sem valor — corrija antes de gerar a guia.` },
      400
    );
  }

  // --- dados de pagamento: manual (modal) tem prioridade; senão, o cadastro ---
  const fornecedor = await c.env.DB.prepare(
    `SELECT nome, pix_tipo, pix_chave, banco_nome, banco_agencia, banco_conta,
            banco_tipo_conta, banco_favorecido_nome, banco_favorecido_doc
     FROM fornecedores WHERE cnpj = ?`
  )
    .bind(cnpj)
    .first<{ nome: string | null } & DadosPagamento>();

  let pagamento: DadosPagamento | null = null;
  let pagamentoManual = false;
  if (corpo.pagamento && typeof corpo.pagamento === 'object') {
    const validado = validarPagamento(corpo.pagamento as Record<string, unknown>);
    if (!validado.ok) return c.json({ ok: false, erro: validado.erro }, 400);
    if (temPagamento(validado.dados)) {
      pagamento = validado.dados;
      pagamentoManual = true;
    }
  }
  if (!pagamento && fornecedor && temPagamento(fornecedor)) {
    pagamento = fornecedor;
  }
  if (!pagamento) {
    // o frontend usa este marcador pra abrir o preenchimento manual
    return c.json(
      {
        ok: false,
        erro: 'Este fornecedor não tem dados de pagamento no cadastro — informe a chave Pix ou a conta.',
        precisa_pagamento: true,
      },
      400
    );
  }

  // Pagamento manual pode ser salvo no cadastro (upsert preservando o resto)
  if (pagamentoManual && corpo.salvar_no_fornecedor === true) {
    const agora = new Date().toISOString();
    await c.env.DB.prepare(
      `INSERT INTO fornecedores (id, cnpj, nome, pix_tipo, pix_chave, banco_nome, banco_agencia,
                                 banco_conta, banco_tipo_conta, banco_favorecido_nome, banco_favorecido_doc,
                                 criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(cnpj) DO UPDATE SET
         pix_tipo = COALESCE(excluded.pix_tipo, fornecedores.pix_tipo),
         pix_chave = COALESCE(excluded.pix_chave, fornecedores.pix_chave),
         banco_nome = COALESCE(excluded.banco_nome, fornecedores.banco_nome),
         banco_agencia = COALESCE(excluded.banco_agencia, fornecedores.banco_agencia),
         banco_conta = COALESCE(excluded.banco_conta, fornecedores.banco_conta),
         banco_tipo_conta = COALESCE(excluded.banco_tipo_conta, fornecedores.banco_tipo_conta),
         banco_favorecido_nome = COALESCE(excluded.banco_favorecido_nome, fornecedores.banco_favorecido_nome),
         banco_favorecido_doc = COALESCE(excluded.banco_favorecido_doc, fornecedores.banco_favorecido_doc),
         atualizado_em = excluded.atualizado_em`
    )
      .bind(
        crypto.randomUUID(),
        cnpj,
        notas[0].emitente_nome,
        pagamento.pix_tipo,
        pagamento.pix_chave,
        pagamento.banco_nome,
        pagamento.banco_agencia,
        pagamento.banco_conta,
        pagamento.banco_tipo_conta,
        pagamento.banco_favorecido_nome,
        pagamento.banco_favorecido_doc,
        agora,
        agora
      )
      .run();
  }

  // --- monta e gera o PDF ---
  const agora = new Date().toISOString();
  const ano = agora.slice(0, 4);
  const guiaId = crypto.randomUUID();
  const fornecedorNome = fornecedor?.nome ?? notas[0].emitente_nome ?? '(fornecedor sem nome)';
  const fornecedorUf = notas.find((n) => n.uf_emitente)?.uf_emitente ?? null;
  const notasPdf: NotaDaGuia[] = notas.map((n) => ({
    numero: n.numero,
    data_emissao: n.data_emissao,
    descricao: n.resumo_ia ?? n.natureza_operacao,
    valor: (n.boleto_valor ?? n.valor) as number,
  }));
  const valorTotal = notasPdf.reduce((soma, n) => soma + n.valor, 0);

  // Guias ativas que já cobrem alguma destas notas serão SUBSTITUÍDAS
  const { results: anteriores } = await c.env.DB.prepare(
    `SELECT DISTINCT g.id, g.numero
     FROM guias_pagamento g
     JOIN guia_notas gn ON gn.guia_id = g.id
     WHERE g.status = 'ativa' AND gn.nota_id IN (${placeholders})`
  )
    .bind(...ids)
    .all<{ id: string; numero: string }>();

  // O número entra no PDF, então gera número -> PDF -> R2 -> INSERT; colisão
  // de número (corrida improvável com um admin só) tenta de novo do número.
  const ip = c.req.header('cf-connecting-ip') ?? null;
  const userAgent = c.req.header('user-agent') ?? null;
  const { guia_prefixo: prefixo } = await lerConfiguracoes(c.env.DB);
  let numero = '';
  let pdfKey = '';
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    numero = await proximoNumero(c.env.DB, ano, prefixo);
    const pdfBytes = await gerarPdfGuia({
      numero,
      fornecedorNome,
      fornecedorCnpj: cnpj,
      fornecedorUf,
      vencimento,
      notas: notasPdf,
      valorTotal,
      pix: pagamento.pix_tipo && pagamento.pix_chave ? { tipo: pagamento.pix_tipo, chave: pagamento.pix_chave } : null,
      banco: pagamento.banco_conta
        ? {
            nome: pagamento.banco_nome ?? '(banco não informado)',
            agencia: pagamento.banco_agencia ?? '—',
            conta: pagamento.banco_conta,
            tipo_conta: pagamento.banco_tipo_conta,
            favorecido_nome: pagamento.banco_favorecido_nome,
            favorecido_doc: pagamento.banco_favorecido_doc,
          }
        : null,
      geradaEm: agora,
    });

    pdfKey = `guias/${ano}/${guiaId}/${numero}.pdf`;
    await c.env.STORAGE.put(pdfKey, pdfBytes.buffer as ArrayBuffer, {
      httpMetadata: { contentType: 'application/pdf' },
    });

    const comandos: D1PreparedStatement[] = [
      c.env.DB.prepare(
        `INSERT INTO guias_pagamento (id, numero, fornecedor_cnpj, fornecedor_nome, vencimento,
                                      valor_total, pdf_r2_key, status, criado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'ativa', ?)`
      ).bind(guiaId, numero, cnpj, fornecedorNome, vencimento, valorTotal, pdfKey, agora),
    ];
    for (const id of ids) {
      comandos.push(
        c.env.DB.prepare('INSERT INTO guia_notas (guia_id, nota_id) VALUES (?, ?)').bind(guiaId, id)
      );
    }
    for (const anterior of anteriores) {
      comandos.push(
        c.env.DB.prepare(
          `UPDATE guias_pagamento SET status = 'substituida', substituida_por = ? WHERE id = ? AND status = 'ativa'`
        ).bind(guiaId, anterior.id)
      );
    }
    for (const id of ids) {
      comandos.push(
        c.env.DB.prepare(
          `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
           VALUES (?, ?, 'guia_gerada', ?, ?, ?, ?)`
        ).bind(
          crypto.randomUUID(),
          id,
          JSON.stringify({
            guia_id: guiaId,
            numero,
            vencimento,
            valor_total: valorTotal,
            notas: ids.length,
            substitui: anteriores.map((a) => a.numero),
          }),
          ip,
          userAgent,
          agora
        )
      );
    }

    try {
      // Blocos de até 100 comandos (limite de lote do D1)
      for (let i = 0; i < comandos.length; i += 100) {
        await c.env.DB.batch(comandos.slice(i, i + 100));
      }
      const guia = {
        id: guiaId,
        numero,
        fornecedor_cnpj: cnpj,
        fornecedor_nome: fornecedorNome,
        vencimento,
        valor_total: valorTotal,
        status: 'ativa' as const,
        criado_em: agora,
        notas: ids.length,
        substituiu: anteriores.map((a) => a.numero),
      };
      return c.json({ ok: true, guia }, 201);
    } catch (erro) {
      const mensagem = erro instanceof Error ? erro.message : String(erro);
      if (mensagem.includes('UNIQUE')) {
        // número colidiu: apaga o PDF desta tentativa e recomeça do número
        try {
          await c.env.STORAGE.delete(pdfKey);
        } catch {
          // limpeza de melhor esforço
        }
        continue;
      }
      throw erro;
    }
  }
  return c.json({ ok: false, erro: 'Não consegui reservar um número de guia — tente de novo.' }, 500);
});

// GET /api/guias/:id/pdf — baixa o PDF da guia (rota protegida; o frontend usa
// o fetch autenticado + blob, mesmo padrão dos outros downloads)
guiasRouter.get('/:id/pdf', async (c) => {
  const guia = await c.env.DB.prepare(
    'SELECT numero, pdf_r2_key FROM guias_pagamento WHERE id = ?'
  )
    .bind(c.req.param('id'))
    .first<{ numero: string; pdf_r2_key: string }>();
  if (!guia) return c.json({ ok: false, erro: 'Guia não encontrada' }, 404);

  const objeto = await c.env.STORAGE.get(guia.pdf_r2_key);
  if (!objeto) return c.json({ ok: false, erro: 'PDF da guia não encontrado' }, 404);

  return new Response(objeto.body, {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${guia.numero}.pdf"`,
    },
  });
});

export default guiasRouter;
