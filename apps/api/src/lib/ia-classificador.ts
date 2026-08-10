// ---------------------------------------------------------------------------
// CLASSIFICADOR DE DOCUMENTOS — Fase 2 do AutorizaNF 2.0 (04/08/2026).
//
// MODO SOMBRA: a IA olha o anexo que as REGRAS não resolveram (scan sem texto,
// foto, PDF sem linha digitável) e registra o que ACHA que é — classe,
// confiança 0–100 e os campos que conseguiu ler — em email_anexos
// (classe_sugerida/confianca/campos_ia). ELA NÃO AGE: não casa, não descarta,
// não cria nota. O plano 2.0 manda medir a taxa de acerto em sombra ANTES de
// ligar qualquer ação (decisão P2: mesmo depois, boleto/OS sempre confirmam).
//
// Regra de precedência que NÃO muda: as regras determinísticas rodam primeiro
// (linha digitável com DV, chave de acesso, layout de guia, lista de descarte).
// A IA só opina sobre a sobra.
// ---------------------------------------------------------------------------

// COM extensão — o Node com strip-types não resolve sem ela (lição do
// testa-avisos, 08/07); o esbuild do wrangler aceita os dois jeitos.
import {
  chamarIaComFerramenta,
  arrayBufferParaBase64,
  type BlocoConteudo,
} from './ia-extracao.ts';
import { normalizarCnpjValido } from './cnpj.ts';
import { lerConfiguracoes } from './configuracoes.ts';
import { registrarGastoIa } from './ia-orcamento.ts';

/** Classes que o classificador conhece (espelho do plano 2.0). */
export const CLASSES_DOCUMENTO = [
  'boleto',
  'fatura',
  'guia',
  'danfe',
  'os',
  'comprovante',
  'outro',
] as const;
export type ClasseDocumento = (typeof CLASSES_DOCUMENTO)[number];

export interface ClasseSugerida {
  classe: ClasseDocumento;
  /** 0–100 */
  confianca: number;
  campos: {
    cnpj: string | null;
    valor_centavos: number | null;
    vencimento: string | null;
    /** só quando classe='guia': GNRE/DARF/DAS/… */
    tributo: string | null;
    /** frase curta da IA ("boleto do Bradesco, beneficiário X") pra tela */
    descricao: string | null;
    /** razão social de quem EMITIU (06/08: é o que falta pra fatura virar nota) */
    emitente_nome: string | null;
    /** nº do documento/fatura, quando impresso */
    numero: string | null;
  };
}

const FERRAMENTA_CLASSIFICADOR = {
  name: 'classificar_documento',
  description:
    'Classifica um documento recebido no email de boletos de uma transportadora (Barbieri/Blue Transportes, raiz de CNPJ 07063949). Informe a classe, sua confiança e os campos que conseguir ler.',
  input_schema: {
    type: 'object' as const,
    properties: {
      classe: {
        type: 'string',
        enum: [...CLASSES_DOCUMENTO],
        description:
          'boleto = cobrança bancária com linha digitável/código de barras; fatura = conta de consumo/serviço contínuo (energia, telefone, água, pedágio, mensalidade); guia = tributo (GNRE, DARF, DAS, GPS, FGTS, DAE, GARE); danfe = nota fiscal impressa (DANFE/DACTE/NFS-e); os = ordem de serviço de oficina/manutenção; comprovante = comprovante de pagamento/transferência/PIX já efetuado, recibo de acerto de motorista; outro = nada disso.',
      },
      confianca: {
        type: 'integer',
        minimum: 0,
        maximum: 100,
        description: 'Sua confiança na classe, de 0 a 100. Seja honesto: imagem ruim = confiança baixa.',
      },
      cnpj_beneficiario: {
        type: ['string', 'null'],
        description:
          'CNPJ de quem RECEBE o dinheiro (beneficiário/cedente/prestador), com ou sem pontuação. NUNCA o da Barbieri/Blue (raiz 07063949 — essa é a pagadora). null se não conseguir ler.',
      },
      valor: {
        type: ['number', 'null'],
        description: 'Valor do documento em REAIS (ex.: 1234.56). null se não conseguir ler.',
      },
      vencimento: {
        type: ['string', 'null'],
        description: 'Data de vencimento AAAA-MM-DD, SÓ se estiver escrita no documento. Nunca calcule.',
      },
      tributo: {
        type: ['string', 'null'],
        description: "Só quando classe='guia': GNRE, DARF, DAS, GPS, FGTS, DAE ou GARE. null caso contrário.",
      },
      descricao: {
        type: ['string', 'null'],
        description: 'Uma frase curta (máx. 120 caracteres) dizendo o que é o documento, em português.',
      },
      emitente_nome: {
        type: ['string', 'null'],
        description:
          'Razão social de QUEM EMITIU o documento (o prestador/fornecedor/concessionária que vai receber o dinheiro). NUNCA a Barbieri/Blue, que é a pagadora. null se não conseguir ler.',
      },
      numero: {
        type: ['string', 'null'],
        description: 'Número do documento/nota/fatura, só os dígitos, se estiver impresso. null se não houver.',
      },
    },
    required: ['classe', 'confianca'],
  },
};

/** Valida/normaliza a resposta crua da ferramenta (exportada pra teste). */
export function normalizarClasseSugerida(bruto: Record<string, unknown> | null): ClasseSugerida | null {
  if (!bruto) return null;
  const classe = CLASSES_DOCUMENTO.includes(bruto.classe as ClasseDocumento)
    ? (bruto.classe as ClasseDocumento)
    : 'outro';
  let confianca = typeof bruto.confianca === 'number' && Number.isFinite(bruto.confianca)
    ? Math.round(bruto.confianca)
    : 0;
  confianca = Math.max(0, Math.min(100, confianca));

  const cnpj =
    typeof bruto.cnpj_beneficiario === 'string' ? normalizarCnpjValido(bruto.cnpj_beneficiario) : null;

  let valorCentavos: number | null = null;
  if (typeof bruto.valor === 'number' && Number.isFinite(bruto.valor) && bruto.valor > 0) {
    valorCentavos = Math.round(bruto.valor * 100); // dinheiro sempre inteiro (regra da casa)
  }

  let vencimento: string | null = null;
  if (typeof bruto.vencimento === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(bruto.vencimento)) {
    vencimento = bruto.vencimento;
  }

  const TRIBUTOS = ['GNRE', 'DARF', 'DAS', 'GPS', 'FGTS', 'DAE', 'GARE'];
  const tributo =
    classe === 'guia' && typeof bruto.tributo === 'string' && TRIBUTOS.includes(bruto.tributo.toUpperCase())
      ? bruto.tributo.toUpperCase()
      : null;

  const descricao =
    typeof bruto.descricao === 'string' && bruto.descricao.trim()
      ? bruto.descricao.trim().slice(0, 120)
      : null;

  const emitenteNome =
    typeof bruto.emitente_nome === 'string' && bruto.emitente_nome.trim()
      ? bruto.emitente_nome.trim().slice(0, 120)
      : null;

  const numero =
    typeof bruto.numero === 'string' && bruto.numero.replace(/\D/g, '').length > 0
      ? bruto.numero.replace(/\D/g, '').slice(0, 20)
      : null;

  return {
    classe,
    confianca,
    campos: {
      cnpj: cnpj ?? null,
      valor_centavos: valorCentavos,
      vencimento,
      tributo,
      descricao,
      emitente_nome: emitenteNome,
      numero,
    },
  };
}

/** Teto do arquivo que vai pra IA: imagem tem limite ~5 MB na API; PDF já
 *  chega limitado a 10 MB pelo R2 do funil. */
const MAX_IMAGEM_BYTES = 4_500_000;
const MAX_PDF_BYTES = 10_000_000;

/**
 * Classifica UM documento (PDF com ou sem texto, JPEG ou PNG). Nunca lança —
 * null em qualquer falha (sem chave, arquivo grande demais, IA fora do ar).
 */
export async function classificarDocumentoComIa(
  apiKey: string,
  bytes: ArrayBuffer,
  contentType: string,
  contexto: { nome: string | null; assunto: string | null }
): Promise<ClasseSugerida | null> {
  try {
    let blocoArquivo: BlocoConteudo;
    if (contentType.includes('pdf')) {
      if (bytes.byteLength > MAX_PDF_BYTES) return null;
      blocoArquivo = {
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: arrayBufferParaBase64(bytes) },
      };
    } else if (contentType.includes('jpeg') || contentType.includes('jpg') || contentType.includes('png')) {
      if (bytes.byteLength > MAX_IMAGEM_BYTES) return null;
      blocoArquivo = {
        type: 'image',
        source: {
          type: 'base64',
          media_type: contentType.includes('png') ? 'image/png' : 'image/jpeg',
          data: arrayBufferParaBase64(bytes),
        },
      };
    } else {
      return null; // xml/txt/desconhecido: não é caso de IA
    }

    const bruto = await chamarIaComFerramenta(
      apiKey,
      [
        blocoArquivo,
        {
          type: 'text',
          text:
            `Classifique este documento. Contexto do email: assunto "${contexto.assunto ?? 'sem assunto'}", ` +
            `arquivo "${contexto.nome ?? 'sem nome'}". A Barbieri/Blue Transportes (raiz de CNPJ 07063949) é ` +
            `sempre a PAGADORA/tomadora — nunca a beneficiária.`,
        },
      ],
      FERRAMENTA_CLASSIFICADOR
    );
    return normalizarClasseSugerida(bruto);
  } catch (erro) {
    console.error('classificarDocumentoComIa falhou (segue sem sugestão):', erro);
    return null;
  }
}

/** Resultados de anexo que a REGRA não resolveu — é a fila do modo sombra. */
export const RESULTADOS_PARA_SOMBRA = ['pendente:ilegivel', 'pdf_sem_linha_digitavel', 'ignorado'];

/** Confiança mínima pra o auto-descarte de comprovante AGIR. Abaixo disso a
 *  sugestão fica só como chip (sombra), sem mexer no resultado. Calibrado na
 *  triagem de 04/08 (os comprovantes reais vieram 75–95%; escolhi 85 pra ser
 *  conservador — o que ficar entre 75 e 84 aparece na Triagem pra conferência). */
export const LIMIAR_AUTO_DESCARTE = 85;

/** Confiança mínima pra a FATURA virar nota sozinha. Mais alto que o
 *  auto-descarte (85) porque aqui nasce uma conta a pagar — errar cria
 *  trabalho, não só ruído. */
export const LIMIAR_FATURA_AUTOMATICA = 80;

type EnvSombra = { DB: D1Database; STORAGE: R2Bucket; ANTHROPIC_API_KEY?: string };

/** Cadastra uma nota a partir dos dados que a IA leu (o PDF vira o documento). */
export type CriadorDeFatura = (
  bytes: ArrayBuffer,
  nomeArquivo: string,
  dados: {
    emitente_nome: string;
    emitente_cnpj: string;
    valor_centavos: number;
    vencimento: string | null;
    numero: string | null;
    classe: 'fatura' | 'guia';
  }
) => Promise<{ resultado: string; nota_id?: string | null }>;

/**
 * FATURA AUTOMÁTICA (06/08/2026 — pedido do Guilherme: "quero que seja
 * automático"). Conta de energia/telefone/água não é lida pelo parser fiscal
 * (o layout de cada concessionária é próprio), mas a IA JÁ extrai fornecedor,
 * CNPJ, valor e vencimento na classificação — então dá pra cadastrar direto,
 * sem clique.
 *
 * Freios (a nota nasce 'recebida', nunca autorizada nem paga):
 *  - só classe 'fatura' ou 'guia' (nota fiscal comum segue o caminho normal,
 *    que lê o documento de verdade em vez de confiar na IA);
 *  - confiança ≥ LIMIAR_FATURA_AUTOMATICA;
 *  - exige CNPJ válido, nome do emitente e valor > 0 (sem isso não dá pra
 *    tratar como conta a pagar);
 *  - kill switch por configuração;
 *  - guardado pelo resultado (só age no que ainda é fila sombra).
 * Devolve o nota_id quando criou.
 */
export async function talvezCriarFatura(
  db: D1Database,
  hash: string,
  nomeArquivo: string,
  bytes: ArrayBuffer,
  s: ClasseSugerida,
  ligado: boolean,
  criar: CriadorDeFatura
): Promise<string | null> {
  if (!ligado) return null;
  if (s.classe !== 'fatura' && s.classe !== 'guia') return null;
  if (s.confianca < LIMIAR_FATURA_AUTOMATICA) return null;
  const { cnpj, valor_centavos: valor, emitente_nome: nome } = s.campos;
  if (!cnpj || !nome || !valor || valor <= 0) return null;

  const r = await criar(bytes, nomeArquivo, {
    emitente_nome: nome,
    emitente_cnpj: cnpj,
    valor_centavos: valor,
    vencimento: s.campos.vencimento,
    numero: s.campos.numero,
    classe: s.classe,
  });
  if (r.resultado !== 'criada' && r.resultado !== 'duplicada') return null;

  const marcadores = RESULTADOS_PARA_SOMBRA.map(() => '?').join(',');
  const upd = await db
    .prepare(
      `UPDATE email_anexos SET resultado = ?, nota_id = ?
        WHERE hash = ? AND resultado IN (${marcadores})`
    )
    .bind(`nota:${r.resultado}`, r.nota_id ?? null, hash, ...RESULTADOS_PARA_SOMBRA)
    .run();
  if ((upd.meta?.changes ?? 0) === 0) return null; // mudou de estado no meio-tempo
  return r.nota_id ?? null;
}

/**
 * 1ª AÇÃO do classificador (Fase 2, 04/08 — aprovada pelo Guilherme): se a IA
 * diz 'comprovante' com confiança ≥ LIMIAR e o auto-descarte está ligado, o
 * anexo vai sozinho pros descartados (resultado 'descartado_auto:comprovante')
 * e o aviso pendente daquele email é arquivado. SEMPRE recuperável (Reprocessar
 * traz de volta). Guardado por resultado (só age enquanto ainda é da fila
 * sombra) — não mexe em boleto casado, guia, nota. Devolve true se descartou.
 */
export async function talvezAutoDescartar(
  db: D1Database,
  hash: string,
  emailId: string,
  s: ClasseSugerida,
  ligado: boolean
): Promise<boolean> {
  if (!ligado || s.classe !== 'comprovante' || s.confianca < LIMIAR_AUTO_DESCARTE) return false;
  const marcadores = RESULTADOS_PARA_SOMBRA.map(() => '?').join(',');
  const r = await db
    .prepare(
      `UPDATE email_anexos SET resultado = 'descartado_auto:comprovante'
        WHERE hash = ? AND resultado IN (${marcadores})`
    )
    .bind(hash, ...RESULTADOS_PARA_SOMBRA)
    .run();
  if ((r.meta?.changes ?? 0) === 0) return false; // já mudou de estado no meio-tempo
  // Arquiva o aviso "boleto pendente" DESTE anexo (senão fica órfão no sino).
  // Por HASH no payload — arquivar por email (o desenho antigo) derrubava os
  // avisos dos OUTROS boletos do mesmo email. Query copiada de
  // arquivarAvisoPendenteDoAnexo (email-boletos) pra não criar ciclo de import.
  void emailId; // mantido na assinatura pros chamadores; a identidade é o hash
  await db
    .prepare(
      `UPDATE avisos SET status = 'ignorado', lido = 1
        WHERE tipo = 'boleto_pendente' AND status = 'aberto'
          AND json_extract(payload, '$.hash') = ?`
    )
    .bind(hash)
    .run();
  return true;
}

/**
 * APRENDIZADO por CNPJ (fatia 2 da Triagem): se o CNPJ que a IA leu já foi
 * CONFIRMADO pelo admin (classes_por_cnpj), a classe confirmada MANDA — vira a
 * sugestão com confiança 100. Continua sombra: sugestão melhor, ação nenhuma.
 * Nunca lança (erro de consulta = devolve a sugestão original).
 */
export async function aplicarClasseAprendida(
  db: D1Database,
  s: ClasseSugerida
): Promise<ClasseSugerida> {
  if (!s.campos.cnpj) return s;
  try {
    const regra = await db
      .prepare('SELECT classe FROM classes_por_cnpj WHERE cnpj = ?')
      .bind(s.campos.cnpj)
      .first<{ classe: string }>();
    if (regra && CLASSES_DOCUMENTO.includes(regra.classe as ClasseDocumento)) {
      return { ...s, classe: regra.classe as ClasseDocumento, confianca: 100 };
    }
  } catch (erro) {
    console.error('aplicarClasseAprendida falhou (segue com a sugestão da IA):', erro);
  }
  return s;
}

/** Grava a sugestão no anexo (modo sombra: é TUDO que a IA faz). */
export async function gravarSugestaoNoAnexo(
  db: D1Database,
  hash: string,
  s: ClasseSugerida
): Promise<void> {
  await db
    .prepare(`UPDATE email_anexos SET classe_sugerida = ?, confianca = ?, campos_ia = ? WHERE hash = ?`)
    .bind(s.classe, s.confianca, JSON.stringify(s.campos), hash)
    .run();
}

/**
 * LOTE do modo sombra — roda no cron das 03:00 (e na rota INGEST de disparo
 * manual): pega os anexos SEM sugestão cujo desfecho de regra foi "não sei",
 * baixa do R2 e classifica. Teto por rodada (custo/latência sob controle).
 */
export async function classificarSombraLote(
  env: EnvSombra,
  teto = 10,
  /** quando vem, fatura/guia lida com confiança alta VIRA NOTA sozinha */
  criarFatura?: CriadorDeFatura
): Promise<{ processados: number; sugeridos: number; descartados: number; faturas: number }> {
  if (!env.ANTHROPIC_API_KEY) return { processados: 0, sugeridos: 0, descartados: 0, faturas: 0 };
  const cfg = await lerConfiguracoes(env.DB);
  const marcadores = RESULTADOS_PARA_SOMBRA.map(() => '?').join(',');
  const { results } = await env.DB.prepare(
    `SELECT a.hash, a.email_id, a.nome, a.r2_key, e.assunto
       FROM email_anexos a JOIN emails_recebidos e ON e.id = a.email_id
      WHERE a.classe_sugerida IS NULL
        AND a.r2_key IS NOT NULL
        AND a.resultado IN (${marcadores})
      ORDER BY a.criado_em DESC
      LIMIT ?`
  )
    .bind(...RESULTADOS_PARA_SOMBRA, Math.max(1, Math.min(50, teto)))
    .all<{ hash: string; email_id: string; nome: string | null; r2_key: string; assunto: string | null }>();

  let processados = 0;
  let sugeridos = 0;
  let descartados = 0;
  let faturas = 0;
  // PANE DA IA (lição de 06/08: o crédito da Anthropic acabou e o lote marcou
  // ~30 documentos legítimos como 'outro/0' — que NUNCA mais seriam
  // reclassificados, porque a fila filtra por classe_sugerida IS NULL). Se a
  // IA falhar seguidamente, é problema SISTÊMICO (crédito, chave, API fora):
  // aborta a rodada sem carimbar nada, pra tentar de novo depois intacto.
  let falhasSeguidas = 0;
  const MAX_FALHAS_SEGUIDAS = 3;
  for (const a of results ?? []) {
    const obj = await env.STORAGE.get(a.r2_key);
    if (!obj) continue;
    processados++;
    const bytes = await obj.arrayBuffer();
    const contentType =
      obj.httpMetadata?.contentType ?? contentTypePeloNome(a.nome ?? '');
    // Freio de custo (10/08): chamada PESADA (arquivo em base64) — conta no teto.
    await registrarGastoIa(env.DB, 'classificador', true);
    const bruto = await classificarDocumentoComIa(env.ANTHROPIC_API_KEY, bytes, contentType, {
      nome: a.nome,
      assunto: a.assunto,
    });
    const s = bruto ? await aplicarClasseAprendida(env.DB, bruto) : null;
    if (s) falhasSeguidas = 0;
    if (s) {
      await gravarSugestaoNoAnexo(env.DB, a.hash, s);
      sugeridos++;
      if (await talvezAutoDescartar(env.DB, a.hash, a.email_id, s, cfg.auto_descarte_comprovante)) {
        descartados++;
      } else if (criarFatura) {
        const id = await talvezCriarFatura(
          env.DB,
          a.hash,
          a.nome ?? 'anexo',
          bytes,
          s,
          cfg.fatura_automatica,
          criarFatura
        );
        if (id) faturas++;
      }
    } else {
      falhasSeguidas++;
      if (falhasSeguidas >= MAX_FALHAS_SEGUIDAS) {
        console.error(
          `Classificador: ${falhasSeguidas} falhas seguidas da IA — abortando a rodada SEM carimbar (provável pane: crédito/chave/API).`
        );
        break;
      }
      // Falha isolada = "olhei e não deu" (arquivo estranho): marca pra não
      // re-tentar toda noite. Pane sistêmica não chega aqui (break acima).
      await env.DB.prepare(
        `UPDATE email_anexos SET classe_sugerida = 'outro', confianca = 0 WHERE hash = ? AND classe_sugerida IS NULL`
      )
        .bind(a.hash)
        .run();
    }
  }
  return { processados, sugeridos, descartados, faturas };
}

function contentTypePeloNome(nome: string): string {
  const n = nome.toLowerCase();
  if (n.endsWith('.pdf')) return 'application/pdf';
  if (n.endsWith('.png')) return 'image/png';
  if (n.endsWith('.jpg') || n.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}
