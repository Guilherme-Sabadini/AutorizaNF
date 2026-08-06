// Área BOLETOS (29/07/2026, pedido do Guilherme) — a vitrine do que chegou em
// boletos@boletosbluetransportes.com, em 3 baldes:
//   1. CASADOS   — boleto que encontrou a nota sozinho (certeza)
//   2. AVALIAR   — pendentes: sem nota correspondente, ambíguo, ilegível
//   3. DESCARTADOS — o resto (foto/imagem, PDF sem linha digitável, duplicado)
// Fonte: emails_recebidos + email_anexos (a auditoria que o processador grava).
// Leitura pura — resolver pendência continua sendo pelo sino/nota.
import { Hono } from 'hono';
import {
  casarBoletoPdf,
  contentTypeDoNome,
  preencherBoletoNaNota,
  arquivarAvisoPendenteDoEmail,
} from '../lib/email-boletos';
import { valorExplicaNota } from '../lib/boleto';
import { normalizarCnpj } from '../lib/cnpj';
import { ingestorPdfNota } from './importar';
import { CLASSES_DOCUMENTO, type ClasseDocumento } from '../lib/ia-classificador';

// Precisa das mesmas chaves da importação (o "Reprocessar" cadastra nota de
// PDF pela esteira do importar.ts, que assina link e lê PDF com IA).
type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
  TOKEN_SECRET: string;
  PUBLIC_BASE_URL: string;
  ANTHROPIC_API_KEY?: string;
};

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
  // Fase 2 — modo sombra (a IA opina, não age)
  classe_sugerida: string | null;
  confianca: number | null;
  campos_ia: string | null;
  /** 1 quando a IA diz "nota fiscal" e NÃO existe nota no sistema com esse
   *  CNPJ+valor — o buraco da NFS-e (que o robô da SEFAZ não busca). */
  nota_nao_encontrada: number | null;
};

/** XML que É uma nota no sistema (virou nota agora, ou já existia). Os demais
 *  (ignorada/lixeira/erro) NÃO viraram nota — vão pros descartados, não pro
 *  balde "viraram nota" (senão a tela mente sobre o desfecho — item C). */
function ehXmlNota(r: string | null): boolean {
  return (
    r === 'xml:criada' ||
    r === 'xml:duplicada' ||
    // 06/08: PDF de NFS-e/DANFE que virou nota no sistema (com o próprio PDF
    // como documento) — mesmo balde, é nota igual.
    r === 'nota:criada' ||
    r === 'nota:duplicada'
  );
}

emailsRouter.get('/boletos', async (c) => {
  const [anexosRes, emailsRes, barradosRes] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT a.hash, a.nome, a.resultado, a.nota_id, a.criado_em,
              a.r2_key, a.cnpj_beneficiario, a.valor_centavos, a.vencimento,
              a.classe_sugerida, a.confianca, a.campos_ia,
              e.assunto, e.remetente,
              n.numero AS nota_numero, n.emitente_nome AS nota_emitente,
              n.boleto_vencimento,
              (n.danfe_r2_key IS NOT NULL) AS nota_tem_danfe,
              n.arquivo_r2_key AS nota_arquivo_r2_key,
              -- A IA diz "nota fiscal" e não achamos ela no sistema? (o buraco
              -- da NFS-e: o robô da SEFAZ só busca NF-e/CT-e). Só vale quando a
              -- IA leu CNPJ E valor — sem os dois não dá pra afirmar nada.
              (CASE WHEN a.classe_sugerida = 'danfe'
                     AND a.nota_id IS NULL
                     AND json_extract(a.campos_ia, '$.cnpj') IS NOT NULL
                     AND json_extract(a.campos_ia, '$.valor_centavos') IS NOT NULL
                     AND NOT EXISTS (
                           SELECT 1 FROM notas nx
                            WHERE nx.emitente_cnpj = json_extract(a.campos_ia, '$.cnpj')
                              AND nx.valor = json_extract(a.campos_ia, '$.valor_centavos')
                              AND nx.descartada = 0)
                    THEN 1 ELSE 0 END) AS nota_nao_encontrada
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
    // Emails BARRADOS por remetente (o CT-e do multicte etc. cai aqui). Só
    // informativo — liberar remetente é decisão do dono e vale só p/ o futuro.
    c.env.DB.prepare(
      `SELECT remetente, COUNT(*) AS total, MAX(detalhe) AS motivo, MAX(criado_em) AS ultimo
         FROM emails_recebidos
        WHERE status = 'ignorado'
        GROUP BY remetente
        ORDER BY total DESC
        LIMIT 30`
    ),
  ]);

  const anexos = (anexosRes.results ?? []) as LinhaAnexo[];
  const casados = anexos.filter((a) => a.resultado?.startsWith('casado'));
  const avaliar = anexos.filter((a) => a.resultado?.startsWith('pendente'));
  // Guias de tributo (GNRE/DARF…) — balde próprio (04/08): é dinheiro a pagar,
  // não pode se misturar com boleto de fornecedor nem cair nos descartados.
  const guias = anexos.filter((a) => a.resultado?.startsWith('guia'));
  // Fase 6: fatura/nota que chegou SÓ como link (sem anexo) — abrir com 1 clique
  const links = anexos.filter((a) => a.resultado?.startsWith('link'));
  const xmls = anexos.filter((a) => ehXmlNota(a.resultado));
  // NOTAS FISCAIS que chegaram por email (05/08): a IA identificou como nota
  // (DANFE/NFS-e) e ela NÃO está no sistema. Fecha o buraco descoberto na
  // triagem — o robô da SEFAZ só busca NF-e/CT-e, então NFS-e de serviço que
  // chega por email fica invisível se ninguém cadastrar na mão.
  const notasEmail = anexos.filter((a) => a.nota_nao_encontrada === 1);
  const hashesNotasEmail = new Set(notasEmail.map((a) => a.hash));
  const descartados = anexos.filter(
    (a) =>
      !a.resultado?.startsWith('casado') &&
      !a.resultado?.startsWith('pendente') &&
      !a.resultado?.startsWith('guia') &&
      !a.resultado?.startsWith('link') &&
      !ehXmlNota(a.resultado) &&
      !hashesNotasEmail.has(a.hash)
  );

  // Placar HONESTO: "casados ÷ boletos DE VERDADE" (lidos = casados + a avaliar),
  // não "casados ÷ tudo" (a maioria do que entra nem é boleto).
  const placar = {
    boletos_lidos: casados.length + avaliar.length,
    casados: casados.length,
    pendentes: avaliar.length,
  };

  return c.json({
    ok: true,
    resumo: (emailsRes.results?.[0] as Record<string, number> | undefined) ?? null,
    placar,
    barrados: barradosRes.results ?? [],
    casados,
    avaliar,
    guias,
    links,
    notas_email: notasEmail,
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

  let r = await casarBoletoPdf(c.env, bytes, anexo.nome ?? 'anexo', {
    emailId: anexo.email_id,
    remetente: anexo.remetente,
    assunto: anexo.assunto,
  });
  // 06/08 — não é boleto? Pode ser a própria NOTA em PDF: tenta cadastrar (o
  // PDF vira o documento da nota). É o que faz os PDFs já parados na tela
  // entrarem no sistema com um clique em "Reprocessar".
  if (r.resultado === 'pdf_sem_linha_digitavel') {
    try {
      const ingerir = ingestorPdfNota(c.env, (p) => {
        try {
          c.executionCtx.waitUntil(p);
        } catch {
          void p;
        }
      });
      const rn = await ingerir(bytes, anexo.nome ?? 'anexo');
      if (rn.resultado === 'criada' || rn.resultado === 'duplicada') {
        r = { resultado: `nota:${rn.resultado}`, notaId: rn.nota_id ?? null, dados: r.dados };
      }
    } catch (erro) {
      console.error('Reprocessar: ingestão de PDF de nota falhou (segue):', erro);
    }
  }
  await c.env.DB.prepare(
    `UPDATE email_anexos SET resultado = ?, nota_id = ?,
            cnpj_beneficiario = COALESCE(?, cnpj_beneficiario),
            valor_centavos = COALESCE(?, valor_centavos),
            vencimento = COALESCE(?, vencimento)
      WHERE hash = ?`
  )
    .bind(r.resultado, r.notaId, r.dados?.cnpj ?? null, r.dados?.valor ?? null, r.dados?.vencimento ?? null, anexo.hash)
    .run();
  // Casou → o aviso pendente do sino sai da caixa (senão fica órfão apontando
  // pra um boleto que já resolveu).
  if (r.resultado.startsWith('casado')) {
    await arquivarAvisoPendenteDoEmail(c.env.DB, anexo.email_id);
  }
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

// GET /api/emails/anexo/:hash/candidatas?q= — sugere notas pra VINCULAR (item B).
// Sem q: ranqueia por CNPJ do beneficiário + valor do boleto, depois notas a
// pagar sem vencimento. Com q: busca por número/emitente/CNPJ.
emailsRouter.get('/anexo/:hash/candidatas', async (c) => {
  const anexo = await carregarAnexo(c.env.DB, c.req.param('hash'));
  if (!anexo) return c.json({ ok: false, erro: 'Anexo não encontrado.' }, 404);
  const q = (c.req.query('q') ?? '').trim();

  const colunas =
    'id, numero, emitente_nome, emitente_cnpj, valor, boleto_valor, boleto_vencimento, status, data_emissao';
  const pagavel = "status IN ('recebida','enviada_gestor','autorizada','enviada_financeiro')";
  let results: unknown[] | undefined;
  if (q) {
    const like = `%${q.replace(/[%_]/g, '')}%`;
    const soDigitos = q.replace(/\D/g, '');
    const r = await c.env.DB.prepare(
      `SELECT ${colunas} FROM notas
        WHERE descartada = 0 AND garantia = 0 AND ${pagavel}
          AND (numero LIKE ? OR emitente_nome LIKE ? OR emitente_cnpj LIKE ?)
        ORDER BY criada_em DESC LIMIT 20`
    )
      .bind(like, like, soDigitos ? `%${soDigitos}%` : like)
      .all();
    results = r.results;
  } else {
    const r = await c.env.DB.prepare(
      `SELECT ${colunas},
              (CASE WHEN emitente_cnpj = ? THEN 2 ELSE 0 END
               + CASE WHEN valor = ? OR boleto_valor = ? THEN 1 ELSE 0 END) AS rank_
         FROM notas
        WHERE descartada = 0 AND garantia = 0 AND ${pagavel}
        ORDER BY rank_ DESC, (boleto_vencimento IS NULL) DESC, criada_em DESC
        LIMIT 20`
    )
      .bind(anexo.cnpj_beneficiario ?? '', anexo.valor_centavos ?? -1, anexo.valor_centavos ?? -1)
      .all();
    results = r.results;
  }

  return c.json({
    ok: true,
    anexo: {
      valor_centavos: anexo.valor_centavos,
      vencimento: anexo.vencimento,
      cnpj: anexo.cnpj_beneficiario,
    },
    candidatas: results ?? [],
  });
});

// POST /api/emails/anexo/:hash/vincular — { nota_id }. Liga o boleto pendente a
// UMA nota escolhida pelo admin (1 clique). Reusa o preenchimento por COALESCE +
// evento + aviso do casamento automático — o HUMANO decide, o email não.
emailsRouter.post('/anexo/:hash/vincular', async (c) => {
  let corpo: { nota_id?: unknown } = {};
  try {
    corpo = await c.req.json();
  } catch {
    // corpo vazio cai no 400 abaixo
  }
  const notaId = typeof corpo.nota_id === 'string' ? corpo.nota_id.trim() : '';
  if (!notaId) return c.json({ ok: false, erro: 'Escolha uma nota pra vincular.' }, 400);

  const anexo = await carregarAnexo(c.env.DB, c.req.param('hash'));
  if (!anexo) return c.json({ ok: false, erro: 'Anexo não encontrado.' }, 404);
  if (anexo.resultado?.startsWith('casado')) {
    return c.json({ ok: false, erro: 'Este boleto já está casado com uma nota.' }, 400);
  }

  const nota = await c.env.DB.prepare(
    `SELECT id, numero, emitente_nome, valor, boleto_valor, boleto_vencimento, boleto_r2_key, status
       FROM notas
      WHERE id = ? AND descartada = 0 AND garantia = 0
        AND status IN ('recebida','enviada_gestor','autorizada','enviada_financeiro')`
  )
    .bind(notaId)
    .first<{
      id: string;
      numero: string | null;
      emitente_nome: string | null;
      valor: number | null;
      boleto_valor: number | null;
      boleto_vencimento: string | null;
      boleto_r2_key: string | null;
      status: string;
    }>();
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada ou não está mais a pagar.' }, 404);

  // Anexa o PDF guardado (quando há) — mesmo destino do casamento automático.
  let bytes: ArrayBuffer | null = null;
  if (anexo.r2_key) {
    const obj = await c.env.STORAGE.get(anexo.r2_key);
    if (obj) bytes = await obj.arrayBuffer();
  }
  const parcela =
    anexo.valor_centavos !== null && valorExplicaNota(anexo.valor_centavos, nota.valor) === 'parcela';
  await preencherBoletoNaNota(
    c.env,
    nota,
    { vencimento: anexo.vencimento, valorBoleto: anexo.valor_centavos, parcela },
    { origem: 'boleto_email_manual', remetente: anexo.remetente, arquivo: anexo.nome ?? 'boleto' },
    bytes
  );
  await c.env.DB.prepare(`UPDATE email_anexos SET resultado = 'casado', nota_id = ? WHERE hash = ?`)
    .bind(nota.id, anexo.hash)
    .run();
  await arquivarAvisoPendenteDoEmail(c.env.DB, anexo.email_id);
  return c.json({ ok: true, nota_id: nota.id, numero: nota.numero });
});

// --- TRIAGEM do classificador em sombra (Fase 2, fatia 2 — 04/08/2026) ---

// GET /api/emails/triagem — a fila de conferência (sugestões da IA ainda sem
// veredito humano) + o placar de ACURÁCIA (dos conferidos, quantos a IA
// acertou — é o número que decide quando ligar as ações).
emailsRouter.get('/triagem', async (c) => {
  const [pendentesRes, acuraciaRes] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT a.hash, a.nome, a.resultado, a.criado_em, a.r2_key,
              a.cnpj_beneficiario, a.valor_centavos, a.vencimento,
              a.classe_sugerida, a.confianca, a.campos_ia,
              e.assunto, e.remetente
         FROM email_anexos a
         JOIN emails_recebidos e ON e.id = a.email_id
        WHERE a.classe_sugerida IS NOT NULL
          AND a.classe_sugerida != 'outro'
          AND a.classe_confirmada IS NULL
        ORDER BY a.criado_em DESC
        LIMIT 100`
    ),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS conferidos,
              COALESCE(SUM(CASE WHEN classe_confirmada = classe_sugerida THEN 1 ELSE 0 END), 0) AS acertos
         FROM email_anexos
        WHERE classe_confirmada IS NOT NULL AND classe_sugerida IS NOT NULL`
    ),
  ]);
  return c.json({
    ok: true,
    pendentes: pendentesRes.results ?? [],
    acuracia: (acuraciaRes.results?.[0] as { conferidos: number; acertos: number } | undefined) ?? {
      conferidos: 0,
      acertos: 0,
    },
  });
});

// POST /api/emails/anexo/:hash/confirmar-classe — { classe, aprender?: bool }
// O VEREDITO humano da Triagem: grava o gabarito (mede a acurácia da IA) e,
// com aprender=true e CNPJ legível, ENSINA: todo documento futuro daquele
// CNPJ já entra com a classe confirmada (confiança 100). Continua sombra —
// nada é descartado/criado automaticamente por causa disso.
emailsRouter.post('/anexo/:hash/confirmar-classe', async (c) => {
  let corpo: { classe?: unknown; aprender?: unknown } = {};
  try {
    corpo = await c.req.json();
  } catch {
    // cai no 400 abaixo
  }
  const classe = typeof corpo.classe === 'string' ? corpo.classe : '';
  if (!CLASSES_DOCUMENTO.includes(classe as ClasseDocumento)) {
    return c.json({ ok: false, erro: 'Classe inválida.' }, 400);
  }
  const anexo = await carregarAnexo(c.env.DB, c.req.param('hash'));
  if (!anexo) return c.json({ ok: false, erro: 'Anexo não encontrado.' }, 404);

  const agora = new Date().toISOString();
  await c.env.DB.prepare(
    `UPDATE email_anexos SET classe_confirmada = ?, confirmado_em = ? WHERE hash = ?`
  )
    .bind(classe, agora, anexo.hash)
    .run();

  // Aprendizado por CNPJ: o do beneficiário lido por regra OU o que a IA leu.
  let aprendeu: string | null = null;
  if (corpo.aprender === true) {
    let cnpj = normalizarCnpj(anexo.cnpj_beneficiario ?? '');
    if (!cnpj) {
      try {
        const campos = JSON.parse(
          (await c.env.DB.prepare('SELECT campos_ia FROM email_anexos WHERE hash = ?')
            .bind(anexo.hash)
            .first<{ campos_ia: string | null }>())?.campos_ia ?? 'null'
        ) as { cnpj?: string | null } | null;
        cnpj = normalizarCnpj(campos?.cnpj ?? '');
      } catch {
        cnpj = '';
      }
    }
    if (!cnpj) {
      return c.json({ ok: false, erro: 'Este documento não tem CNPJ legível — a classe foi confirmada, mas não dá pra aprender por CNPJ.' }, 400);
    }
    await c.env.DB.prepare(
      `INSERT INTO classes_por_cnpj (cnpj, classe, criado_em) VALUES (?, ?, ?)
       ON CONFLICT(cnpj) DO UPDATE SET classe = excluded.classe, criado_em = excluded.criado_em`
    )
      .bind(cnpj, classe, agora)
      .run();
    aprendeu = cnpj;
  }

  // Trilha de auditoria (breadcrumb sem nota_id, padrão da casa).
  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, NULL, 'classe_confirmada', ?, ?, 'triagem-classificador', ?)`
  )
    .bind(
      crypto.randomUUID(),
      JSON.stringify({ hash: anexo.hash, arquivo: anexo.nome, classe, aprendeu_cnpj: aprendeu }),
      c.req.header('cf-connecting-ip') ?? null,
      agora
    )
    .run();

  return c.json({ ok: true, classe, aprendeu_cnpj: aprendeu });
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
