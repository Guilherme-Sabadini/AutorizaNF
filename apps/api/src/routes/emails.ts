// Área BOLETOS (29/07/2026, pedido do Guilherme) — a vitrine do que chegou em
// boletos@boletosbluetransportes.com, em 3 baldes:
//   1. CASADOS   — boleto que encontrou a nota sozinho (certeza)
//   2. AVALIAR   — pendentes: sem nota correspondente, ambíguo, ilegível
//   3. DESCARTADOS — o resto (foto/imagem, PDF sem linha digitável, duplicado)
// Fonte: emails_recebidos + email_anexos (a auditoria que o processador grava).
// Leitura pura — resolver pendência continua sendo pelo sino/nota.
import { Hono } from 'hono';
import {
  aplicarCasamento,
  casarBoletoPdf,
  contentTypeDoNome,
  pareceXml,
  arquivarAvisoPendenteDoAnexo,
  type NotaCandidata,
} from '../lib/email-boletos';
import { valorExplicaNota, VALOR_MAXIMO_PLAUSIVEL } from '../lib/boleto';
import { normalizarCnpj } from '../lib/cnpj';
import { lerPaginacao, respostaPaginacao } from '../lib/paginacao';
import { ingestorPdfNota, processarXmlImportado, criadorDeFatura } from './importar';
import {
  CLASSES_DOCUMENTO,
  classificarDocumentoComIa,
  gravarSugestaoNoAnexo,
  aplicarClasseAprendida,
  talvezAutoDescartar,
  talvezCriarFatura,
  type ClasseDocumento,
} from '../lib/ia-classificador';
import { registrarGastoIa } from '../lib/ia-orcamento';
import { lerConfiguracoes } from '../lib/configuracoes';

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
  /** nome do fornecedor no cadastro (pelo CNPJ do beneficiário) — o humano
   *  decide por NOME, não decorando CNPJ */
  beneficiario_nome: string | null;
  // Fase 2 — modo sombra (a IA opina, não age)
  classe_sugerida: string | null;
  confianca: number | null;
  campos_ia: string | null;
  /** JSON [{id, numero}] quando o boleto casou com mais de uma nota */
  notas_json: string | null;
};


/** XML/PDF que É uma nota no sistema (virou nota agora, ou já existia). Os
 *  demais (ignorada/lixeira/erro) NÃO viraram nota — vão pros descartados, não
 *  pro balde "viraram nota" (senão a tela mente sobre o desfecho). */
const FILTRO_VIROU_NOTA = `a.resultado IN ('xml:criada','xml:duplicada','nota:criada','nota:duplicada')`;

/**
 * A IA já disse que este documento NÃO é boleto, com confiança alta. Isso tira
 * o item da fila de trabalho: medido em produção (06/08), dos 45 "boletos
 * ilegíveis" só 3 eram boleto — o resto era nota, guia, ordem de serviço ou
 * comprovante, todos empilhados como "precisa de avaliação".
 *
 * ⚠️ COALESCE obrigatório (bug de produção, 10/08): com o freio de custo a IA
 * parou de rodar em todo anexo, então `classe_sugerida` agora nasce NULL — e
 * em SQL `NOT (NULL AND …)` é NULL, que EXCLUI a linha do WHERE. Efeito
 * medido: 125 das 134 pendências sumiram da tela (nem em "Precisa de você",
 * nem em "Descartados"). NULL tem que valer como "a IA ainda não opinou".
 */
const NAO_E_BOLETO = `(COALESCE(a.classe_sugerida, '') IN ('comprovante','os','outro') AND COALESCE(a.confianca, 0) >= 85)`;

/**
 * SEÇÕES da área. Cada uma é um WHERE no servidor, com COUNT próprio — nunca
 * uma fatia dos N mais recentes.
 *
 * ⚠️ POR QUE ISSO IMPORTA (bug medido em produção, 06/08/2026): a versão
 * anterior lia os 300 anexos mais novos e montava TODOS os baldes a partir
 * dessa fatia. Com 933 anexos, a tela mostrava **22 de 101 pendências, 11 de
 * 35 casados e escondia 1 guia de tributo** — e o placar repetia os números
 * errados com cara de verdade. Trabalho invisível é pior que trabalho feio.
 */
const FILTRO_SECAO: Record<string, string> = {
  // A FILA DE TRABALHO: o que realmente espera uma decisão sua.
  precisa: `(
      (a.resultado LIKE 'pendente%' AND NOT ${NAO_E_BOLETO})
      OR a.resultado LIKE 'guia%'
    )`,
  casados: `a.resultado LIKE 'casado%'`,
  guias: `a.resultado LIKE 'guia%'`,
  links: `a.resultado LIKE 'link%'`,
  notas: FILTRO_VIROU_NOTA,
  // Tudo o mais: lixo legítimo em volume (comprovante de chapa, marketing,
  // PDF que não é boleto…) + o que a IA já classificou como não-boleto.
  descartados: `(
      a.resultado NOT LIKE 'casado%'
      AND a.resultado NOT LIKE 'guia%'
      AND a.resultado NOT LIKE 'link%'
      AND NOT (${FILTRO_VIROU_NOTA})
      AND (a.resultado NOT LIKE 'pendente%' OR ${NAO_E_BOLETO})
    )`,
};

/** Colunas que a tela precisa — uma lista só, usada por todas as seções. */
const COLUNAS_ANEXO = `a.hash, a.nome, a.resultado, a.nota_id, a.criado_em,
        a.r2_key, a.cnpj_beneficiario, a.valor_centavos, a.vencimento,
        a.classe_sugerida, a.confianca, a.campos_ia, a.notas_json,
        e.assunto, e.remetente,
        n.numero AS nota_numero, n.emitente_nome AS nota_emitente,
        n.boleto_vencimento,
        (n.danfe_r2_key IS NOT NULL) AS nota_tem_danfe,
        n.arquivo_r2_key AS nota_arquivo_r2_key,
        f.nome AS beneficiario_nome`;

/**
 * ⚠️ LEFT JOIN em emails_recebidos, NÃO JOIN: em produção havia **8 anexos
 * cujo email sumiu** (limpeza antiga), e a junção interna os apagava da tela
 * sem deixar rastro. Anexo órfão continua sendo um arquivo que chegou.
 */
const DE_ANEXOS = `FROM email_anexos a
       LEFT JOIN emails_recebidos e ON e.id = a.email_id
       LEFT JOIN notas n ON n.id = a.nota_id
       LEFT JOIN fornecedores f ON f.cnpj = a.cnpj_beneficiario`;

// GET /api/emails/boletos?secao=<seção>&pagina=N
//   sem `secao` (ou `secao=resumo`) → só o RESUMO com as contagens REAIS.
// Uma seção por vez, paginada: é o que impede a tela de esconder trabalho.
emailsRouter.get('/boletos', async (c) => {
  const secao = c.req.query('secao') ?? 'resumo';

  if (secao === 'resumo') {
    // Uma passada só na tabela, contando cada seção com o MESMO WHERE que a
    // listagem usa — placar e lista nunca divergem.
    const [contagemRes, emailsRes, barradosRes, dinheiroRes] = await c.env.DB.batch([
      c.env.DB.prepare(
        `SELECT
            COUNT(*) AS total,
            SUM(CASE WHEN ${FILTRO_SECAO.precisa} THEN 1 ELSE 0 END) AS precisa,
            SUM(CASE WHEN ${FILTRO_SECAO.casados} THEN 1 ELSE 0 END) AS casados,
            SUM(CASE WHEN ${FILTRO_SECAO.guias} THEN 1 ELSE 0 END) AS guias,
            SUM(CASE WHEN ${FILTRO_SECAO.links} THEN 1 ELSE 0 END) AS links,
            SUM(CASE WHEN ${FILTRO_SECAO.notas} THEN 1 ELSE 0 END) AS notas,
            SUM(CASE WHEN ${FILTRO_SECAO.descartados} THEN 1 ELSE 0 END) AS descartados
           FROM email_anexos a`
      ),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS emails,
                COALESCE(SUM(CASE WHEN status = 'ignorado' THEN 1 ELSE 0 END), 0) AS emails_ignorados
           FROM emails_recebidos`
      ),
      // Emails BARRADOS por remetente. Só informativo — liberar remetente é
      // decisão do dono e vale só pro futuro.
      c.env.DB.prepare(
        `SELECT remetente, COUNT(*) AS total, MAX(detalhe) AS motivo, MAX(criado_em) AS ultimo
           FROM emails_recebidos
          WHERE status = 'ignorado'
          GROUP BY remetente
          ORDER BY total DESC
          LIMIT 30`
      ),
      // Quanto dinheiro está parado na fila (o que ordena a atenção).
      // ⚠️ Só valores PLAUSÍVEIS entram na conta: registros antigos (anteriores
      // à conferência do DV geral) guardam leituras falsas de até R$ 946
      // milhões, e somá-las daria um total de fantasia. Ver VALOR_MAXIMO_PLAUSIVEL.
      c.env.DB.prepare(
        `SELECT
            COALESCE(SUM(CASE WHEN a.valor_centavos BETWEEN 1 AND ?
                              THEN a.valor_centavos ELSE 0 END), 0) AS total_centavos,
            COALESCE(SUM(CASE WHEN a.valor_centavos > ? THEN 1 ELSE 0 END), 0) AS valores_ilegiveis
           FROM email_anexos a
          WHERE ${FILTRO_SECAO.precisa}`
      ).bind(VALOR_MAXIMO_PLAUSIVEL, VALOR_MAXIMO_PLAUSIVEL),
    ]);

    const contagens = (contagemRes.results?.[0] ?? {}) as Record<string, number>;
    return c.json({
      ok: true,
      contagens,
      resumo: (emailsRes.results?.[0] ?? null) as Record<string, number> | null,
      // Placar HONESTO: casados ÷ boletos DE VERDADE (a maioria do que entra
      // no boletos@ nem é boleto — dividir por tudo daria um número mentiroso).
      placar: {
        boletos_lidos: (contagens.casados ?? 0) + (contagens.precisa ?? 0),
        casados: contagens.casados ?? 0,
        pendentes: contagens.precisa ?? 0,
        parado_centavos: (dinheiroRes.results?.[0] as { total_centavos?: number })?.total_centavos ?? 0,
        /** Quantos itens da fila têm valor impossível (leitura falsa) — a tela
         *  mostra "valor ilegível" neles em vez de um número inventado. */
        valores_ilegiveis:
          (dinheiroRes.results?.[0] as { valores_ilegiveis?: number })?.valores_ilegiveis ?? 0,
      },
      barrados: barradosRes.results ?? [],
    });
  }

  // `secao=constructor` e afins não podem cair no protótipo do objeto (isso
  // devolvia uma FUNÇÃO truthy interpolada na SQL → 500 por input de usuário).
  const filtro = Object.prototype.hasOwnProperty.call(FILTRO_SECAO, secao)
    ? FILTRO_SECAO[secao]
    : undefined;
  if (!filtro) return c.json({ ok: false, erro: 'Seção desconhecida.' }, 400);
  const pag = lerPaginacao(c.req.query('pagina'), c.req.query('por_pagina'), 25);

  // A fila de trabalho vem ordenada por URGÊNCIA: quem VENCE primeiro no topo
  // (boleto de R$ 180 que vence amanhã acima do de R$ 40 mil pra daqui 30
  // dias); sem vencimento, decide o dinheiro (maior primeiro) e depois a
  // idade (mais antigo primeiro — pendência não pode apodrecer no fim da
  // página 3). As demais seções seguem cronológicas.
  const ordem =
    secao === 'precisa'
      ? `ORDER BY (a.vencimento IS NULL),
                  a.vencimento ASC,
                  (a.valor_centavos IS NULL OR a.valor_centavos > ${VALOR_MAXIMO_PLAUSIVEL}),
                  a.valor_centavos DESC, a.criado_em ASC`
      : `ORDER BY a.criado_em DESC`;

  const [totalRes, itensRes] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT COUNT(*) AS total FROM email_anexos a WHERE ${filtro}`),
    c.env.DB.prepare(
      `SELECT ${COLUNAS_ANEXO} ${DE_ANEXOS} WHERE ${filtro} ${ordem} LIMIT ? OFFSET ?`
    ).bind(pag.porPagina, pag.offset),
  ]);

  const total = ((totalRes.results?.[0] as { total?: number })?.total ?? 0) as number;
  return c.json({
    ok: true,
    secao,
    itens: (itensRes.results ?? []) as LinhaAnexo[],
    paginacao: respostaPaginacao(pag.pagina, pag.porPagina, total),
  });
});


/** Carrega um anexo pelo hash (guard de todas as ações).
 *  ⚠️ LEFT JOIN, igual à listagem: anexo cujo email sumiu (órfão) aparece na
 *  tela — se o guard fosse JOIN interno, TODAS as ações dele dariam 404 e o
 *  item ficava travado pra sempre. */
async function carregarAnexo(db: D1Database, hash: string) {
  return db
    .prepare(
      `SELECT a.hash, a.email_id, a.nome, a.resultado, a.nota_id, a.r2_key,
              a.cnpj_beneficiario, a.valor_centavos, a.vencimento,
              e.remetente, e.assunto
         FROM email_anexos a LEFT JOIN emails_recebidos e ON e.id = a.email_id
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
  const nome = anexo.nome ?? 'anexo';

  // XML: roda pelo MESMO funil da importação (30/07). Serve pra capturar o
  // nota_id de XML antigo ("duplicada" devolve a nota existente) e liga o
  // "Ver NF" — e também recupera XML que falhou por transiente.
  if (pareceXml(nome)) {
    const r = await processarXmlImportado(c.env, bytes, {
      nomeArquivo: nome,
      empresaCnpjHeader: null,
      ip: null,
      userAgent: 'boleto-email-reprocesso',
      exigirDestinatarioGrupo: true,
      waitUntil: (p) => {
        try {
          c.executionCtx.waitUntil(p);
        } catch {
          void p;
        }
      },
    });
    const notaId = 'nota_id' in r ? (r.nota_id ?? null) : null;
    const resultado = `xml:${r.resultado}`;
    await c.env.DB.prepare(
      `UPDATE email_anexos SET resultado = ?, nota_id = COALESCE(?, nota_id) WHERE hash = ?`
    )
      .bind(resultado, notaId, anexo.hash)
      .run();
    return c.json({ ok: true, resultado, nota_id: notaId });
  }

  let r = await casarBoletoPdf(c.env, bytes, nome, {
    emailId: anexo.email_id,
    remetente: anexo.remetente,
    assunto: anexo.assunto,
    hash: anexo.hash,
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
    `UPDATE email_anexos SET resultado = ?, nota_id = ?, notas_json = ?,
            cnpj_beneficiario = COALESCE(?, cnpj_beneficiario),
            valor_centavos = COALESCE(?, valor_centavos),
            vencimento = COALESCE(?, vencimento)
      WHERE hash = ?`
  )
    .bind(r.resultado, r.notaId, r.notasJson ?? null, r.dados?.cnpj ?? null, r.dados?.valor ?? null, r.dados?.vencimento ?? null, anexo.hash)
    .run();
  // Resolvido (casou, virou nota ou foi descartado) → o aviso pendente DESTE
  // anexo sai da caixa. Por HASH, não por email: um email pode ter 3 boletos
  // pendentes, e resolver 1 não pode arquivar a cobrança dos outros 2.
  if (
    r.resultado.startsWith('casado') ||
    r.resultado.startsWith('nota:') ||
    r.resultado.startsWith('descartado')
  ) {
    await arquivarAvisoPendenteDoAnexo(c.env.DB, anexo.hash);
  }
  return c.json({ ok: true, resultado: r.resultado, nota_id: r.notaId });
});

// POST /api/emails/anexo/:hash/ler-ia — o GASTO SOB DEMANDA (freio de custo
// 10/08). Com o fim da leitura automática de todo anexo, este botão é o jeito
// de mandar a IA olhar UM documento específico: PDF vai pelo ingestor com IA
// FORÇADA (ignora o toggle e o teto — clique humano é decisão consciente);
// imagem vai pro classificador (+ auto-descarte/fatura, como a sombra fazia).
// O gasto é registrado do mesmo jeito e aparece no painel de Configurações.
emailsRouter.post('/anexo/:hash/ler-ia', async (c) => {
  if (!c.env.ANTHROPIC_API_KEY) {
    return c.json({ ok: false, erro: 'Leitura por IA indisponível (sem chave configurada).' }, 400);
  }
  const anexo = await carregarAnexo(c.env.DB, c.req.param('hash'));
  if (!anexo) return c.json({ ok: false, erro: 'Anexo não encontrado.' }, 404);
  if (!anexo.r2_key) {
    return c.json({ ok: false, erro: 'Sem arquivo guardado — reenvie o email original.' }, 400);
  }
  if (anexo.resultado?.startsWith('casado') || anexo.resultado?.startsWith('nota:')) {
    return c.json({ ok: false, erro: 'Este anexo já virou/casou com uma nota.' }, 400);
  }
  const obj = await c.env.STORAGE.get(anexo.r2_key);
  if (!obj) return c.json({ ok: false, erro: 'Arquivo não encontrado no armazenamento.' }, 404);
  const bytes = await obj.arrayBuffer();
  const nome = anexo.nome ?? 'anexo';
  const esperar = (p: Promise<unknown>) => {
    try {
      c.executionCtx.waitUntil(p);
    } catch {
      void p;
    }
  };

  // PDF: tenta virar NOTA pela mesma esteira do email, com a IA liberada.
  if (nome.toLowerCase().endsWith('.pdf')) {
    const rn = await ingestorPdfNota(c.env, esperar, { forcarIa: true })(bytes, nome);
    if (rn.resultado === 'criada' || rn.resultado === 'duplicada') {
      const resultado = `nota:${rn.resultado}`;
      await c.env.DB.prepare(
        `UPDATE email_anexos SET resultado = ?, nota_id = COALESCE(?, nota_id) WHERE hash = ?`
      )
        .bind(resultado, rn.nota_id ?? null, anexo.hash)
        .run();
      await arquivarAvisoPendenteDoAnexo(c.env.DB, anexo.hash);
      return c.json({ ok: true, resultado, nota_id: rn.nota_id ?? null });
    }
    // Não virou nota (não é nossa, é posto, IA não confirmou...) — o resultado
    // do anexo fica como estava; o toast explica.
    return c.json({
      ok: true,
      resultado: anexo.resultado,
      detalhe:
        rn.resultado === 'aguardando'
          ? 'A IA não conseguiu confirmar os dados — o documento fica aguardando.'
          : 'A IA olhou e não reconheceu uma nota nossa neste PDF.',
    });
  }

  // Imagem (foto/scan): classifica com IA + aplica os efeitos que a sombra
  // aplicava (auto-descarte de comprovante, fatura automática) — mas só aqui,
  // no clique.
  await registrarGastoIa(c.env.DB, 'manual', true);
  const bruto = await classificarDocumentoComIa(
    c.env.ANTHROPIC_API_KEY,
    bytes,
    contentTypeDoNome(nome, null),
    { nome, assunto: anexo.assunto ?? null }
  );
  if (!bruto) {
    return c.json({ ok: false, erro: 'A IA não conseguiu ler este arquivo (tamanho/formato/pane).' }, 400);
  }
  const s = await aplicarClasseAprendida(c.env.DB, bruto);
  await gravarSugestaoNoAnexo(c.env.DB, anexo.hash, s);
  const cfg = await lerConfiguracoes(c.env.DB);
  const descartou = await talvezAutoDescartar(
    c.env.DB,
    anexo.hash,
    anexo.email_id,
    s,
    cfg.auto_descarte_comprovante
  );
  let notaId: string | null = null;
  if (!descartou) {
    notaId = await talvezCriarFatura(
      c.env.DB,
      anexo.hash,
      nome,
      bytes,
      s,
      cfg.fatura_automatica,
      criadorDeFatura(c.env, esperar)
    );
  }
  return c.json({
    ok: true,
    classe: s.classe,
    confianca: s.confianca,
    descartado: descartou,
    nota_id: notaId,
  });
});

// POST /api/emails/anexo/:hash/casar — { nota_ids: string[] } (1..6)
// CASAMENTO MANUAL (30/07, pedido do Guilherme): quando a escada automática
// não casou (ou casou errado), o humano aponta a(s) nota(s) — decisão
// ABSOLUTA: vale mesmo com valor diferente (juros, desconto, parcela).
// Escreve com as MESMAS regras do automático: vencimento/PDF só onde estava
// vazio; boleto_valor SÓ com 1 nota e valor idêntico. Auditado como manual.
emailsRouter.post('/anexo/:hash/casar', async (c) => {
  let corpo: { nota_ids?: unknown } = {};
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Corpo inválido.' }, 400);
  }
  const ids = Array.isArray(corpo.nota_ids)
    ? corpo.nota_ids.filter((x): x is string => typeof x === 'string').slice(0, 6)
    : [];
  if (ids.length === 0) {
    return c.json({ ok: false, erro: 'Escolha pelo menos uma nota.' }, 400);
  }

  const anexo = await carregarAnexo(c.env.DB, c.req.param('hash'));
  if (!anexo) return c.json({ ok: false, erro: 'Anexo não encontrado.' }, 404);
  if (anexo.resultado?.startsWith('casado')) {
    return c.json({ ok: false, erro: 'Este boleto já está casado — desfaça pela nota antes.' }, 400);
  }
  if (anexo.resultado?.startsWith('xml')) {
    return c.json({ ok: false, erro: 'Este anexo é um XML, não um boleto.' }, 400);
  }

  const marcadores = ids.map(() => '?').join(',');
  const { results } = await c.env.DB.prepare(
    `SELECT id, numero, emitente_nome, emitente_cnpj, valor, boleto_valor,
            boleto_vencimento, boleto_r2_key, status
       FROM notas
      WHERE descartada = 0 AND id IN (${marcadores})`
  )
    .bind(...ids)
    .all<NotaCandidata>();
  const notas = results ?? [];
  if (notas.length !== ids.length) {
    return c.json({ ok: false, erro: 'Alguma das notas não existe mais (ou está na lixeira).' }, 400);
  }

  // Arquivo do boleto (quando guardado) entra em cada nota escolhida.
  let bytes: ArrayBuffer | null = null;
  if (anexo.r2_key) {
    const obj = await c.env.STORAGE.get(anexo.r2_key);
    bytes = obj ? await obj.arrayBuffer() : null;
  }

  const gravarValor =
    notas.length === 1 && anexo.valor_centavos !== null && notas[0].valor === anexo.valor_centavos;
  const r = await aplicarCasamento(c.env, {
    notas,
    bytes,
    nome: anexo.nome ?? 'boleto',
    vencimento: anexo.vencimento,
    valorBoleto: anexo.valor_centavos,
    remetente: anexo.remetente,
    gravarValor,
    manual: true,
  });

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE email_anexos SET resultado = 'casado:manual', nota_id = ?, notas_json = ? WHERE hash = ?`
    ).bind(r.notaId, r.notasJson, anexo.hash),
    // O aviso pendente DESTE anexo sai da caixa — por HASH no payload, não
    // por email (email com 3 boletos: resolver 1 não arquiva os outros 2).
    c.env.DB.prepare(
      `UPDATE avisos SET status = 'resolvido', lido = 1
        WHERE tipo = 'boleto_pendente' AND status = 'aberto'
          AND json_extract(payload, '$.hash') = ?`
    ).bind(anexo.hash),
  ]);

  return c.json({ ok: true, resultado: 'casado:manual', nota_id: r.notaId });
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
  // Aviso pendente DESTE anexo sai da caixa junto (senão fica órfão) — por
  // HASH no payload, nunca por email (arquivaria os avisos dos irmãos).
  await arquivarAvisoPendenteDoAnexo(c.env.DB, anexo.hash);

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
    `SELECT id, numero, emitente_nome, emitente_cnpj, valor, boleto_valor,
            boleto_vencimento, boleto_r2_key, status
       FROM notas
      WHERE id = ? AND descartada = 0 AND garantia = 0
        AND status IN ('recebida','enviada_gestor','autorizada','enviada_financeiro')`
  )
    .bind(notaId)
    .first<NotaCandidata>();
  if (!nota) return c.json({ ok: false, erro: 'Nota não encontrada ou não está mais a pagar.' }, 404);

  // Anexa o PDF guardado (quando há) — mesmo destino do casamento automático.
  let bytes: ArrayBuffer | null = null;
  if (anexo.r2_key) {
    const obj = await c.env.STORAGE.get(anexo.r2_key);
    if (obj) bytes = await obj.arrayBuffer();
  }
  const parcela =
    anexo.valor_centavos !== null && valorExplicaNota(anexo.valor_centavos, nota.valor) === 'parcela';
  // Escreve pelo MESMO caminho do casamento automático (aplicarCasamento é o
  // único lugar que toca a nota) — antes havia dois escritores, e dois
  // escritores é como as regras começam a divergir sem ninguém notar.
  await aplicarCasamento(c.env, {
    notas: [nota],
    bytes,
    nome: anexo.nome ?? 'boleto',
    vencimento: anexo.vencimento,
    valorBoleto: anexo.valor_centavos,
    remetente: anexo.remetente,
    gravarValor: !parcela,
    manual: true,
  });
  await c.env.DB.prepare(`UPDATE email_anexos SET resultado = 'casado', nota_id = ? WHERE hash = ?`)
    .bind(nota.id, anexo.hash)
    .run();
  await arquivarAvisoPendenteDoAnexo(c.env.DB, anexo.hash);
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
