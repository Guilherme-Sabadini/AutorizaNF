// ---------------------------------------------------------------------------
// LINKS DO CORPO DO EMAIL — Fase 6 (06/08/2026).
//
// Medido em produção: a maior parte dos emails de concessionária e de vários
// fornecedores chega SEM anexo, só com "clique aqui pra ver sua fatura"
// (ENERGISA, Correios, Rede Marajó, TruckPag, Reticar…). Estas funções acham o
// link ÚTIL no meio do rodapé (rastreador, imagem, rede social, descadastro).
//
// Módulo próprio e SEM dependências de propósito: assim o runner de teste
// (node --experimental-strip-types) importa sem arrastar a cadeia inteira do
// email-boletos (que puxa banco, IA, R2).
// ---------------------------------------------------------------------------

/** Domínios/extensões de infra que aparecem em TODO email — nunca são a fatura. */
const LINKS_INUTEIS =
  /(googleapis|gstatic|google\.com|facebook|instagram|twitter|linkedin|youtube|whatsapp|w3\.org|schema\.org|unsubscribe|descadastr|listunsubscribe|\.png|\.jpg|\.gif|\.css|\.js)/i;

/**
 * Links "úteis" do corpo de um email: tira rastreadores, imagens e redes
 * sociais, dedupe por URL e devolve no máximo 5 — o suficiente pra achar o
 * "clique aqui" sem despejar o rodapé inteiro na tela.
 */
export function extrairLinksUteis(corpo: string): string[] {
  if (!corpo) return [];
  const achados = corpo.match(/https?:\/\/[^\s"'<>)\]]{10,300}/g) ?? [];
  const unicos: string[] = [];
  for (const bruto of achados) {
    const url = bruto.replace(/[.,;:]+$/, ''); // pontuação colada no fim
    if (LINKS_INUTEIS.test(url)) continue;
    if (!unicos.includes(url)) unicos.push(url);
    if (unicos.length >= 5) break;
  }
  return unicos;
}

/** "https://www.portal.energisa.com.br/x?a=1" → "portal.energisa.com.br" */
export function dominioDoLink(url: string): string {
  const m = url.match(/^https?:\/\/([^/:]+)/i);
  return m ? m[1].replace(/^www\./i, '') : 'link';
}

/**
 * A URL é segura pra o servidor buscar? (anti-SSRF — o servidor seguindo link
 * de terceiro é superfície de ataque clássica.) Exige **https**, host com
 * ponto e nome de verdade, e recusa IP, localhost e faixas privadas.
 */
export function urlSegura(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal')) return false;
  // IPv4 literal (inclui as faixas privadas) e IPv6 literal: fora.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  if (host.includes(':') || host.startsWith('[')) return false;
  // precisa parecer domínio público (tem ponto e TLD com letras)
  return /\.[a-z]{2,}$/i.test(host);
}

/**
 * Acha, no HTML de uma página, o link que leva ao PDF (muitos portais mostram
 * uma página com um botão "baixar"). Resolve caminho relativo contra a base.
 * Exportada pra teste.
 */
export function acharPdfNoHtml(html: string, base: string): string | null {
  const candidatos: string[] = [];
  // href/src que termina em .pdf (com querystring opcional)
  for (const m of html.matchAll(/(?:href|src)\s*=\s*["']([^"']+?\.pdf(?:\?[^"']*)?)["']/gi)) {
    candidatos.push(m[1]);
  }
  // links cujo texto/atributo sugere download de boleto/fatura/danfe
  for (const m of html.matchAll(/href\s*=\s*["']([^"']+)["'][^>]*>[^<]{0,60}(baixar|download|boleto|fatura|danfe|segunda via|2[ªa]\s*via)/gi)) {
    candidatos.push(m[1]);
  }
  for (const c of candidatos) {
    try {
      const abs = new URL(c, base).toString();
      if (urlSegura(abs)) return abs;
    } catch {
      // href inválido: tenta o próximo
    }
  }
  return null;
}

/** Motivo pelo qual não deu pra baixar — vira o rótulo na tela. */
export type FalhaLink =
  | 'url_insegura'
  | 'nao_respondeu'
  | 'http_erro'
  | 'grande_demais'
  | 'nao_e_pdf';

const TETO_DOWNLOAD = 10 * 1024 * 1024; // 10 MB, igual ao anexo de email
const TIMEOUT_MS = 20_000;

/**
 * Tenta baixar o DOCUMENTO por trás de um link (Fase 6, fatia 2). Um salto de
 * cortesia: se a resposta for HTML, procura dentro dela o link do PDF e tenta
 * uma vez mais — é o padrão "página com botão baixar" da maioria dos portais.
 *
 * Nunca lança. Limites: só https de host público, 20s, 10 MB.
 * ⚠️ Portal que exige JavaScript (SPA) ou login NÃO vai funcionar por aqui —
 * devolve 'nao_e_pdf' e o documento segue esperando clique manual na tela.
 */
export async function baixarDocumentoDoLink(
  url: string,
  buscar: typeof fetch = fetch,
  saltos = 1
): Promise<{ ok: true; bytes: ArrayBuffer; url: string } | { ok: false; motivo: FalhaLink }> {
  if (!urlSegura(url)) return { ok: false, motivo: 'url_insegura' };
  let resposta: Response;
  try {
    resposta = await buscar(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        // Alguns portais devolvem 403 pra cliente sem User-Agent de navegador.
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',
        Accept: 'application/pdf,text/html;q=0.9,*/*;q=0.8',
      },
    });
  } catch {
    return { ok: false, motivo: 'nao_respondeu' };
  }
  if (!resposta.ok) return { ok: false, motivo: 'http_erro' };

  const tipo = (resposta.headers.get('content-type') ?? '').toLowerCase();
  const tamanho = Number(resposta.headers.get('content-length') ?? '0');
  if (tamanho > TETO_DOWNLOAD) return { ok: false, motivo: 'grande_demais' };

  if (tipo.includes('pdf')) {
    const bytes = await resposta.arrayBuffer();
    if (bytes.byteLength > TETO_DOWNLOAD) return { ok: false, motivo: 'grande_demais' };
    // confere a assinatura: content-type mente com frequência
    const assinatura = new TextDecoder().decode(bytes.slice(0, 5));
    if (!assinatura.startsWith('%PDF')) return { ok: false, motivo: 'nao_e_pdf' };
    return { ok: true, bytes, url };
  }

  if (tipo.includes('html') && saltos > 0) {
    const html = (await resposta.text()).slice(0, 400_000);
    const pdfUrl = acharPdfNoHtml(html, resposta.url || url);
    if (pdfUrl) return baixarDocumentoDoLink(pdfUrl, buscar, saltos - 1);
  }
  return { ok: false, motivo: 'nao_e_pdf' };
}
