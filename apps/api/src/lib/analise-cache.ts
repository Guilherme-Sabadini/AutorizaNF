// Cache de análise de PDF por SHA-256 (tabela `analises_cache`, migration
// 0008) — movido de routes/notas.ts em 10/08/2026 (freio de custo da IA) pra
// TODOS os caminhos usarem: preview da UI, cadastro E o ingestor do email.
// Antes, só as 2 rotas da UI tinham cache; o email re-pagava a IA pelo mesmo
// arquivo em cada Reprocessar/rodada de cron.
//
// Só SUCESSO entra no cache (falha re-analisa na próxima) — assim um PDF que
// falhou durante uma pane de IA não fica envenenado. Limpeza no cron diário
// (lib/limpeza.ts).
import { analisarPdfFiscal, type DadosDocumentoAmplo } from './parser-pdf';
import { extrairPlacaDeTextos } from './placa';

export type AnaliseCacheada = {
  dados: DadosDocumentoAmplo;
  avisos: string[];
  /** Placa FINAL (regex sobre o texto > sugestão da IA), já resolvida */
  placa: string | null;
  placa_origem: 'regex' | 'ia' | null;
  origem: 'texto' | 'ocr_ia';
};

const VALIDADE_CACHE_ANALISE_MS = 24 * 60 * 60 * 1000;

async function sha256HexLocal(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function analisarPdfComCache(
  db: D1Database,
  apiKeyAnthropic: string | undefined,
  bytes: ArrayBuffer,
  opcoes?: { economico?: boolean }
): Promise<
  | ({ ok: true; do_cache: boolean; texto?: string } & AnaliseCacheada)
  | { ok: false; erro: string; ia_falhou?: boolean }
> {
  const hash = await sha256HexLocal(bytes);
  const corte = new Date(Date.now() - VALIDADE_CACHE_ANALISE_MS).toISOString();
  try {
    const linha = await db
      .prepare('SELECT resultado_json FROM analises_cache WHERE hash = ? AND criado_em >= ?')
      .bind(hash, corte)
      .first<{ resultado_json: string }>();
    if (linha) {
      const cacheado = JSON.parse(linha.resultado_json) as AnaliseCacheada;
      if (cacheado && cacheado.dados && typeof cacheado.dados.tipo === 'string') {
        return { ok: true, do_cache: true, ...cacheado };
      }
    }
  } catch {
    // cache ilegível/indisponível: re-analisa e regrava
  }

  const resultado = await analisarPdfFiscal(bytes, apiKeyAnthropic, opcoes);
  if (!resultado.ok) return resultado;

  // Resolve a placa aqui pra valer igual no preview e no cadastro:
  // regex sobre o texto tem prioridade; a sugestão da IA cobre o resto.
  const placaRegex = extrairPlacaDeTextos([resultado.texto ?? null]);
  const analise: AnaliseCacheada = {
    dados: resultado.dados,
    avisos: resultado.avisos,
    placa: placaRegex ?? resultado.placa ?? null,
    placa_origem: placaRegex ? 'regex' : resultado.placa ? 'ia' : null,
    origem: resultado.origem,
  };
  try {
    await db
      .prepare(
        'INSERT OR REPLACE INTO analises_cache (hash, resultado_json, criado_em) VALUES (?, ?, ?)'
      )
      .bind(hash, JSON.stringify(analise), new Date().toISOString())
      .run();
  } catch (erro) {
    console.error('Falha ao gravar cache de análise (ignorada):', erro);
  }
  return { ok: true, do_cache: false, texto: resultado.texto, ...analise };
}
