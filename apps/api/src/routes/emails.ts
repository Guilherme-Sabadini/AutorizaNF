// Área BOLETOS (29/07/2026, pedido do Guilherme) — a vitrine do que chegou em
// boletos@boletosbluetransportes.com, em 3 baldes:
//   1. CASADOS   — boleto que encontrou a nota sozinho (certeza)
//   2. AVALIAR   — pendentes: sem nota correspondente, ambíguo, ilegível
//   3. DESCARTADOS — o resto (foto/imagem, PDF sem linha digitável, duplicado)
// Fonte: emails_recebidos + email_anexos (a auditoria que o processador grava).
// Leitura pura — resolver pendência continua sendo pelo sino/nota.
import { Hono } from 'hono';
import { casarBoletoPdf, contentTypeDoNome } from '../lib/email-boletos';
import { normalizarCnpj } from '../lib/cnpj';

type Bindings = { DB: D1Database; STORAGE: R2Bucket };

const emailsRouter = new Hono<{ Bindings: Bindings }>();

type LinhaAnexo = {
  hash: string;
  nome: string | null;
  resultado: string | null;
  nota_id: string | null;
  criado_em: string;
  r2_key: string | null;
  cnpj_beneficiario: string | null;
  valor_centavos: number | null;
  vencimento: string | null;
  assunto: string | null;
  remetente: string | null;
  nota_numero: string | null;
  nota_emitente: string | null;
  boleto_vencimento: string | null;
  nota_tem_danfe: number | null;
  nota_arquivo_r2_key: string | null;
};

emailsRouter.get('/boletos', async (c) => {
  const [anexosRes, emailsRes] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT a.hash, a.nome, a.resultado, a.nota_id, a.criado_em,
              a.r2_key, a.cnpj_beneficiario, a.valor_centavos, a.vencimento,
              e.assunto, e.remetente,
              n.numero AS nota_numero, n.emitente_nome AS nota_emitente,
              n.boleto_vencimento,
              (n.danfe_r2_key IS NOT NULL) AS nota_tem_danfe,
              n.arquivo_r2_key AS nota_arquivo_r2_key
         FROM email_anexos a
         JOIN emails_recebidos e ON e.id = a.email_id
         LEFT JOIN notas n ON n.id = a.nota_id
        ORDER BY a.criado_em DESC
        LIMIT 300`
    ),
    // Resumo dos emails (inclui os ignorados por remetente, que não têm anexo)
    c.env.DB.prepare(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(casados), 0) AS casados,
              COALESCE(SUM(pendentes), 0) AS pendentes,
              COALESCE(SUM(xml_ingeridos), 0) AS xmls,
              COALESCE(SUM(CASE WHEN status = 'ignorado' THEN 1 ELSE 0 END), 0) AS emails_ignorados
         FROM emails_recebidos`
    ),
  ]);

  const anexos = (anexosRes.results ?? []) as LinhaAnexo[];
  const casados = anexos.filter((a) => a.resultado?.startsWith('casado'));
  const avaliar = anexos.filter((a) => a.resultado?.startsWith('pendente'));
  const xmls = anexos.filter((a) => a.resultado?.startsWith('xml'));
  const descartados = anexos.filter(
    (a) =>
      !a.resultado?.startsWith('casado') &&
      !a.resultado?.startsWith('pendente') &&
      !a.resultado?.startsWith('xml')
  );

  return c.json({
    ok: true,
    resumo: (emailsRes.results?.[0] as Record<string, number> | undefined) ?? null,
    casados,
    avaliar,
    xmls,
    descartados,
  });
});

/** Carrega um anexo pelo hash (guard de todas as ações). */
async function carregarAnexo(db: D1Database, hash: string) {
  return db
    .prepare(
      `SELECT a.hash, a.email_id, a.nome, a.resultado, a.nota_id, a.r2_key,
              a.cnpj_beneficiario, a.valor_centavos, a.vencimento,
              e.remetente, e.assunto
         FROM email_anexos a JOIN emails_recebidos e ON e.id = a.email_id
        WHERE a.hash = ?`
    )
    .bind(hash)
    .first<{
      hash: string;
      email_id: string;
      nome: string | null;
      resultado: string | null;
      nota_id: string | null;
      r2_key: string | null;
      cnpj_beneficiario: string | null;
      valor_centavos: number | null;
      vencimento: string | null;
      remetente: string | null;
      assunto: string | null;
    }>();
}

// GET /api/emails/anexo/:hash — VER o arquivo (fetch autenticado + blob no
// front, mesmo padrão dos downloads do admin). Só serve chave do prefixo
// emails/ (a que o processador grava).
emailsRouter.get('/anexo/:hash', async (c) => {
  const anexo = await carregarAnexo(c.env.DB, c.req.param('hash'));
  if (!anexo?.r2_key || !anexo.r2_key.startsWith('emails/')) {
    return c.json({ ok: false, erro: 'Este anexo não tem arquivo guardado (chegou antes da tela de boletos).' }, 404);
  }
  const obj = await c.env.STORAGE.get(anexo.r2_key);
  if (!obj) return c.json({ ok: false, erro: 'Arquivo não encontrado.' }, 404);
  return new Response(obj.body, {
    headers: {
      'Content-Type': contentTypeDoNome(anexo.nome ?? ''),
      'Content-Disposition': `inline; filename="${(anexo.nome ?? 'anexo').replace(/[^\w.\-]/g, '_')}"`,
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

// DELETE /api/emails/anexo/:hash — EXCLUIR um descartado inútil. Remove o
// registro e o arquivo do R2. Efeito colateral honesto: sem o hash, o mesmo
// arquivo reenviado REPROCESSA (o que também serve de "puxar de volta" via
// reenvio do email).
emailsRouter.delete('/anexo/:hash', async (c) => {
  const anexo = await carregarAnexo(c.env.DB, c.req.param('hash'));
  if (!anexo) return c.json({ ok: false, erro: 'Anexo não encontrado.' }, 404);
  if (anexo.resultado?.startsWith('casado')) {
    return c.json({ ok: false, erro: 'Este boleto está casado com uma nota — exclua pela nota, não por aqui.' }, 400);
  }
  if (anexo.r2_key) {
    try {
      await c.env.STORAGE.delete(anexo.r2_key);
    } catch {
      // melhor esforço: o registro sai mesmo assim
    }
  }
  await c.env.DB.prepare('DELETE FROM email_anexos WHERE hash = ?').bind(anexo.hash).run();
  return c.json({ ok: true });
});

// POST /api/emails/anexo/:hash/reprocessar — "PUXAR DE VOLTA": roda o arquivo
// guardado pelo leitor de novo (ex.: a nota chegou DEPOIS do boleto, ou o
// fornecedor foi desbloqueado).
emailsRouter.post('/anexo/:hash/reprocessar', async (c) => {
  const anexo = await carregarAnexo(c.env.DB, c.req.param('hash'));
  if (!anexo) return c.json({ ok: false, erro: 'Anexo não encontrado.' }, 404);
  if (!anexo.r2_key) {
    return c.json({ ok: false, erro: 'Sem arquivo guardado — reenvie o email original que ele reprocessa.' }, 400);
  }
  if (anexo.resultado?.startsWith('casado')) {
    return c.json({ ok: false, erro: 'Já está casado com uma nota.' }, 400);
  }
  const obj = await c.env.STORAGE.get(anexo.r2_key);
  if (!obj) return c.json({ ok: false, erro: 'Arquivo não encontrado no armazenamento.' }, 404);
  const bytes = await obj.arrayBuffer();

  const r = await casarBoletoPdf(c.env, bytes, anexo.nome ?? 'anexo', {
    emailId: anexo.email_id,
    remetente: anexo.remetente,
    assunto: anexo.assunto,
  });
  await c.env.DB.prepare(
    `UPDATE email_anexos SET resultado = ?, nota_id = ?,
            cnpj_beneficiario = COALESCE(?, cnpj_beneficiario),
            valor_centavos = COALESCE(?, valor_centavos),
            vencimento = COALESCE(?, vencimento)
      WHERE hash = ?`
  )
    .bind(r.resultado, r.notaId, r.dados?.cnpj ?? null, r.dados?.valor ?? null, r.dados?.vencimento ?? null, anexo.hash)
    .run();
  return c.json({ ok: true, resultado: r.resultado, nota_id: r.notaId });
});

// POST /api/emails/anexo/:hash/descartar — { bloquear_fornecedor?: boolean }
// Marca como descartado manual; com bloquear=true, o CNPJ do beneficiário
// entra na lista de bloqueio e boleto futuro dele nem gera aviso.
emailsRouter.post('/anexo/:hash/descartar', async (c) => {
  let corpo: { bloquear_fornecedor?: unknown } = {};
  try {
    corpo = await c.req.json();
  } catch {
    // corpo vazio = só descartar
  }
  const anexo = await carregarAnexo(c.env.DB, c.req.param('hash'));
  if (!anexo) return c.json({ ok: false, erro: 'Anexo não encontrado.' }, 404);
  if (anexo.resultado?.startsWith('casado')) {
    return c.json({ ok: false, erro: 'Este boleto está casado com uma nota — desfaça pela nota.' }, 400);
  }

  let bloqueado: string | null = null;
  if (corpo.bloquear_fornecedor === true) {
    const cnpj = normalizarCnpj(anexo.cnpj_beneficiario ?? '');
    if (!cnpj) {
      return c.json({ ok: false, erro: 'Este boleto não tem CNPJ de beneficiário legível — dá pra descartar, mas não bloquear.' }, 400);
    }
    await c.env.DB.prepare(
      `INSERT OR IGNORE INTO boleto_bloqueios (cnpj, nome, criado_em) VALUES (?, ?, ?)`
    )
      .bind(cnpj, anexo.assunto?.slice(0, 80) ?? null, new Date().toISOString())
      .run();
    bloqueado = cnpj;
  }

  await c.env.DB.prepare(`UPDATE email_anexos SET resultado = 'descartado_manual' WHERE hash = ?`)
    .bind(anexo.hash)
    .run();
  // Aviso pendente correspondente sai da caixa junto (senão fica órfão).
  // ⚠️ D1 limita o padrão do LIKE a 50 BYTES — com prefixo + UUID estourava
  // ("LIKE pattern too complex", pego no e2e); só o UUID entre % cabe (38).
  await c.env.DB.prepare(
    `UPDATE avisos SET status = 'ignorado', lido = 1
      WHERE tipo = 'boleto_pendente' AND status = 'aberto' AND chave LIKE ?`
  )
    .bind(`%${anexo.email_id}%`)
    .run();

  return c.json({ ok: true, bloqueado });
});

// Lista de bloqueio: ver e DESBLOQUEAR (o "puxar de volta" do fornecedor)
emailsRouter.get('/bloqueios', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT cnpj, nome, criado_em FROM boleto_bloqueios ORDER BY criado_em DESC'
  ).all();
  return c.json({ ok: true, bloqueios: results ?? [] });
});

emailsRouter.delete('/bloqueios/:cnpj', async (c) => {
  const cnpj = normalizarCnpj(c.req.param('cnpj'));
  if (!cnpj) return c.json({ ok: false, erro: 'CNPJ inválido.' }, 400);
  await c.env.DB.prepare('DELETE FROM boleto_bloqueios WHERE cnpj = ?').bind(cnpj).run();
  return c.json({ ok: true });
});

export default emailsRouter;
