// Núcleo compartilhado dos ANEXOS da nota (Fase 3E) — usado pelo admin
// (routes/notas.ts), pelo estoque (routes/estoque.ts) e pelas páginas públicas
// do aprovador (routes/aprovador.ts) e do gestor (routes/publico.ts).
// Centraliza a validação, a gravação no R2 e a linha em `nota_anexos` +
// auditoria, com suporte a VÁRIOS arquivos de uma vez (parseBody all:true).

export const ANEXO_TIPOS_OK = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]);
export const TAMANHO_MAXIMO_ANEXO = 10 * 1024 * 1024; // 10 MB por arquivo
export const LIMITE_ANEXOS_POR_NOTA = 10;

/** Resolve o content-type do anexo pelo tipo do arquivo OU pela extensão. */
export function contentTypeAnexo(arquivo: File): string | null {
  const tipo = (arquivo.type || '').toLowerCase().split(';')[0].trim();
  if (ANEXO_TIPOS_OK.has(tipo)) return tipo;
  const nome = arquivo.name.toLowerCase();
  if (nome.endsWith('.pdf')) return 'application/pdf';
  if (nome.endsWith('.jpg') || nome.endsWith('.jpeg')) return 'image/jpeg';
  if (nome.endsWith('.png')) return 'image/png';
  if (nome.endsWith('.webp')) return 'image/webp';
  return null;
}

/** Nome de arquivo seguro pra compor a chave do R2 (sem path/caracteres soltos). */
export function nomeSeguroAnexo(nome: string): string {
  const semCaminho = nome.split(/[\\/]/).pop() ?? 'anexo';
  const limpo = semCaminho.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return (limpo || 'anexo').slice(0, 80);
}

/** Junta os File de um corpo multipart lido com parseBody({ all: true }).
 *  Aceita tanto o campo 'arquivo' (1) quanto 'arquivos' (vários). */
export function coletarArquivos(corpo: Record<string, unknown>): File[] {
  const out: File[] = [];
  for (const chave of ['arquivo', 'arquivos']) {
    const v = corpo[chave];
    if (v instanceof File) out.push(v);
    else if (Array.isArray(v)) {
      for (const item of v) if (item instanceof File) out.push(item);
    }
  }
  return out;
}

/** 1º valor de texto de um campo que, com all:true, pode vir string ou array. */
export function primeiroTexto(v: unknown): string | null {
  if (typeof v === 'string') return v;
  if (Array.isArray(v) && typeof v[0] === 'string') return v[0];
  return null;
}

type EnvAnexo = { DB: D1Database; STORAGE: R2Bucket };

export type AnexoSalvo = {
  id: string;
  nome: string;
  tamanho: number;
  contentType: string;
  tipo: 'os' | 'outro';
};

export type ResultadoSalvar =
  | { ok: true; salvos: AnexoSalvo[] }
  | { ok: false; status: 400; erro: string };

/** Valida e salva 1+ anexos de uma nota. ATÔMICO na validação: se qualquer
 *  arquivo estourar tamanho/tipo, NADA é salvo (400 nomeando o arquivo).
 *  Respeita o teto de LIMITE_ANEXOS_POR_NOTA contando os que já existem. Sobe
 *  cada arquivo no R2 e grava as linhas + eventos de auditoria num único batch.
 *  `salvos` sai na MESMA ordem de `arquivos` (o chamador casa 1-a-1 se precisar). */
export async function salvarAnexos(
  env: EnvAnexo,
  args: {
    notaId: string;
    arquivos: File[];
    tipo: 'os' | 'outro';
    origem: string;
    por?: string | null;
    ip?: string | null;
    userAgent?: string | null;
  },
): Promise<ResultadoSalvar> {
  const { notaId, arquivos, tipo } = args;
  if (arquivos.length === 0) {
    return { ok: false, status: 400, erro: 'Envie ao menos um arquivo.' };
  }

  const quantos = await env.DB.prepare('SELECT COUNT(*) AS n FROM nota_anexos WHERE nota_id = ?')
    .bind(notaId)
    .first<{ n: number }>();
  const livres = LIMITE_ANEXOS_POR_NOTA - (quantos?.n ?? 0);
  if (arquivos.length > livres) {
    return {
      ok: false,
      status: 400,
      erro:
        livres <= 0
          ? `No máximo ${LIMITE_ANEXOS_POR_NOTA} anexos por nota.`
          : `Cabem só mais ${livres} anexo(s) (máximo ${LIMITE_ANEXOS_POR_NOTA} por nota).`,
    };
  }

  // Valida TODOS antes de salvar qualquer um.
  const validados: { arquivo: File; contentType: string }[] = [];
  for (const arquivo of arquivos) {
    if (arquivo.size > TAMANHO_MAXIMO_ANEXO) {
      return { ok: false, status: 400, erro: `"${arquivo.name}" passa de 10 MB.` };
    }
    const contentType = contentTypeAnexo(arquivo);
    if (!contentType) {
      return {
        ok: false,
        status: 400,
        erro: `"${arquivo.name}": tipo não aceito — envie PDF ou foto (JPG/PNG/WebP).`,
      };
    }
    validados.push({ arquivo, contentType });
  }

  const agora = new Date().toISOString();
  const salvos: AnexoSalvo[] = [];
  const statements: D1PreparedStatement[] = [];
  for (const { arquivo, contentType } of validados) {
    const anexoId = crypto.randomUUID();
    const nomeOriginal = nomeSeguroAnexo(arquivo.name);
    const r2Key = `anexos/${notaId}/${anexoId.slice(0, 8)}-${nomeOriginal}`;
    const bytes = await arquivo.arrayBuffer();
    await env.STORAGE.put(r2Key, bytes, { httpMetadata: { contentType } });
    statements.push(
      env.DB.prepare(
        `INSERT INTO nota_anexos (id, nota_id, tipo, nome, r2_key, content_type, tamanho, criado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(anexoId, notaId, tipo, nomeOriginal, r2Key, contentType, arquivo.size, agora),
      env.DB.prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         VALUES (?, ?, 'anexo_adicionado', ?, ?, ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        notaId,
        JSON.stringify({
          anexo_id: anexoId,
          tipo,
          nome: nomeOriginal,
          tamanho: arquivo.size,
          origem: args.origem,
          por: args.por ?? null,
        }),
        args.ip ?? null,
        args.userAgent ?? null,
        agora,
      ),
    );
    salvos.push({ id: anexoId, nome: nomeOriginal, tamanho: arquivo.size, contentType, tipo });
  }
  await env.DB.batch(statements);
  return { ok: true, salvos };
}
