// ---------------------------------------------------------------------------
// Robô de NF-e NA NUVEM (27/07/2026) — consulta a distribuição DFe da Receita
// (NFeDistribuicaoDFe, SOAP 1.2 + mTLS) de dentro do próprio Worker, no cron
// horário. Substitui o baixar-nfe.ps1 do notebook (que só rodava com a máquina
// ligada — notas paravam de entrar quando o Guilherme desligava).
//
// Porta as MESMAS regras aprendidas no robô local:
//  - 656 (Consumo Indevido) = bloqueio de ~1h por CNPJ → grava `bloqueado_ate`
//    e o CNPJ é PULADO nas rodadas dentro da janela (não renova o relógio).
//  - 656 com o ponteiro do servidor À FRENTE da nossa marca = trecho consumido
//    pela cota compartilhada (KMM) → vira `alvo_recuperacao`; o distNSU nunca
//    mais entregaria esse trecho.
//  - Recuperação por consNSU (consulta pontual, re-entrega documento já
//    distribuído a outro sistema): MÁXIMO 20 por hora por CNPJ (medido ao
//    vivo em 27/07/2026 — a 21ª tomou 656). Para LIMPO no teto, sem 656.
//    Enquanto há trecho pendente, o distNSU do CNPJ é adiado.
//  - NUNCA adota o ultNSU do 656 como marca (pularia backlog); só 137/138
//    avançam. Na janela livre (138), drena até o fim.
//  - Ordem dos CNPJs embaralhada por rodada.
//
// O estado (antes em ultimo-nsu-*.txt no notebook) vive na tabela `dfe_estado`
// (migration 0062). Tabela VAZIA = robô da nuvem desligado — o cutover semeia
// os CNPJs e desliga a tarefa local (nunca dois consumidores nossos ao mesmo
// tempo). O certificado A1 entra via binding mTLS (`SEFAZ_CERT`).
//
// A ingestão dos procNFe reaproveita o MESMO processarXmlImportado da rota
// /api/importar — recebido via callback pra não criar import circular.
// Relatórios de rodada e livro-razão de NSU vão nas MESMAS tabelas
// (robo_rodadas / nsu_ledger) que alimentam os alarmes do sino.
// ---------------------------------------------------------------------------

const URL_DIST = 'https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx';
const TP_AMB = 1; // produção
const CUF_AUTOR = '42'; // SC — UF de quem assina (certificado da matriz)

/** Só ingere nota com emissão a partir daqui (mesmo corte do robô local). */
export const DATA_MINIMA_DFE = '2026-07-13';
/** Teto de consNSU por CNPJ por rodada (regra prática da SEFAZ: ~20/hora). */
export const LIMITE_CONSNSU = 20;
/** Janela de bloqueio após um 656 (a SEFAZ fala em 1h; 65min de folga). */
export const MINUTOS_BLOQUEIO_656 = 65;

// Orçamentos da rodada — o Worker tem teto de subrequests por invocação;
// o que não couber nesta hora continua na próxima (estado é persistente).
const MAX_PAGINAS_POR_CNPJ = 12; // 12 × ~50 docs = ~600 por CNPJ por rodada
const MAX_CHAMADAS_SEFAZ_RODADA = 90;
const MAX_INGESTOES_RODADA = 40; // teto SUAVE: a página corrente sempre termina

export type EnvDfe = {
  DB: D1Database;
  /** Binding mTLS do certificado A1 (wrangler.toml [[mtls_certificates]]). */
  SEFAZ_CERT?: { fetch: (url: string, init?: RequestInit) => Promise<Response> };
};

/** Callback de ingestão: recebe os bytes do procNFe e devolve o resultado da
 *  importação ('criada' | 'duplicada' | ...). Lançar = pára o CNPJ SEM avançar
 *  a marca (a página re-busca na próxima rodada; duplicata é dedupada). */
export type IngerirXml = (
  bytes: ArrayBuffer,
  nomeArquivo: string,
  cnpjEmpresa: string
) => Promise<{ resultado: string }>;

export type DocDfe = { nsu: number; schema: string; b64: string };
export type RetDist = {
  cStat: string;
  xMotivo: string;
  ultNSU: number;
  maxNSU: number;
  docs: DocDfe[];
};

// ---------------------------------------------------------------------------
// Partes puras (testáveis em testa-dfe.ts)
// ---------------------------------------------------------------------------

/** Envelope SOAP 1.2 — modo 'dist' (distNSU a partir da marca) ou 'cons'
 *  (consNSU pontual, usado na recuperação de trecho comido pela cota). */
export function montarSoapDfe(cnpj: string, modo: 'dist' | 'cons', nsu: number): string {
  const nsu15 = String(nsu).padStart(15, '0');
  const consulta =
    modo === 'dist'
      ? `<distNSU><ultNSU>${nsu15}</ultNSU></distNSU>`
      : `<consNSU><NSU>${nsu15}</NSU></consNSU>`;
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">' +
    '<soap12:Body>' +
    '<nfeDistDFeInteresse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe">' +
    '<nfeDadosMsg>' +
    `<distDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">` +
    `<tpAmb>${TP_AMB}</tpAmb><cUFAutor>${CUF_AUTOR}</cUFAutor><CNPJ>${cnpj}</CNPJ>${consulta}` +
    '</distDFeInt>' +
    '</nfeDadosMsg>' +
    '</nfeDistDFeInteresse>' +
    '</soap12:Body>' +
    '</soap12:Envelope>'
  );
}

/** Extrai o texto do primeiro elemento com esse nome, ignorando prefixo de
 *  namespace (a SEFAZ responde sem prefixo dentro do retDistDFeInt, mas o
 *  envelope varia entre implementações — regex tolerante). */
function textoElemento(xml: string, nome: string): string | null {
  const m = xml.match(new RegExp(`<(?:\\w+:)?${nome}(?:\\s[^>]*)?>([^<]*)</(?:\\w+:)?${nome}>`));
  return m ? m[1].trim() : null;
}

/** Lê a resposta da distribuição. Devolve null se não houver retDistDFeInt. */
export function parseRetDist(xml: string): RetDist | null {
  if (!/<(?:\w+:)?retDistDFeInt[\s>]/.test(xml)) return null;
  const cStat = textoElemento(xml, 'cStat') ?? '';
  const xMotivo = textoElemento(xml, 'xMotivo') ?? '';
  const ultNSU = Number(textoElemento(xml, 'ultNSU') ?? '0');
  const maxNSU = Number(textoElemento(xml, 'maxNSU') ?? '0');
  const docs: DocDfe[] = [];
  const re = /<(?:\w+:)?docZip\b([^>]*)>([^<]+)<\/(?:\w+:)?docZip>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const attrs = m[1];
    const nsuAttr = attrs.match(/NSU="(\d+)"/);
    const schemaAttr = attrs.match(/schema="([^"]+)"/);
    if (!nsuAttr) continue;
    docs.push({
      nsu: Number(nsuAttr[1]),
      schema: schemaAttr ? schemaAttr[1] : '',
      b64: m[2].trim(),
    });
  }
  return {
    cStat,
    xMotivo,
    ultNSU: Number.isFinite(ultNSU) ? ultNSU : 0,
    maxNSU: Number.isFinite(maxNSU) ? maxNSU : 0,
    docs,
  };
}

/** Descompacta o docZip (GZip em Base64) — DecompressionStream existe no
 *  Worker e no Node 18+ (os testes rodam direto). */
export async function gunzipBase64(b64: string): Promise<Uint8Array> {
  const bin = atob(b64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const ds = new DecompressionStream('gzip');
  const resp = new Response(new Blob([bytes.buffer as ArrayBuffer]).stream().pipeThrough(ds));
  return new Uint8Array(await resp.arrayBuffer());
}

/** Data (AAAA-MM-DD) do documento — dhEmi, senão dhRecbto/dhEvento. */
export function dataDoDocumento(xml: string): string | null {
  const bruto =
    textoElemento(xml, 'dhEmi') ?? textoElemento(xml, 'dhRecbto') ?? textoElemento(xml, 'dhEvento');
  return bruto && bruto.length >= 10 ? bruto.slice(0, 10) : null;
}

// ---------------------------------------------------------------------------
// Motor da rodada
// ---------------------------------------------------------------------------

type EstadoCnpj = {
  cnpj: string;
  ultimo_nsu: number;
  alvo_recuperacao: number | null;
  bloqueado_ate: string | null;
};

type ResumoCnpj = {
  cnpj: string;
  recebidos: number;
  ingeridas: number;
  bloqueado_656: boolean;
  ultimo_nsu: number;
  max_nsu: number;
  detalhe: string;
};

async function chamarSefaz(env: EnvDfe, soap: string): Promise<RetDist | null> {
  if (!env.SEFAZ_CERT) throw new Error('Binding SEFAZ_CERT (certificado mTLS) ausente.');
  const resp = await env.SEFAZ_CERT.fetch(URL_DIST, {
    method: 'POST',
    headers: { 'content-type': 'application/soap+xml; charset=utf-8' },
    body: soap,
  });
  if (resp.status !== 200) {
    const corpo = (await resp.text()).slice(0, 300);
    console.error(`DFe: HTTP ${resp.status} da SEFAZ: ${corpo}`);
    return null;
  }
  return parseRetDist(await resp.text());
}

function agoraIso(): string {
  return new Date().toISOString();
}

async function salvarEstado(env: EnvDfe, e: EstadoCnpj): Promise<void> {
  await env.DB.prepare(
    `UPDATE dfe_estado SET ultimo_nsu = ?, alvo_recuperacao = ?, bloqueado_ate = ?, atualizado_em = ?
      WHERE cnpj = ?`
  )
    .bind(e.ultimo_nsu, e.alvo_recuperacao, e.bloqueado_ate, agoraIso(), e.cnpj)
    .run();
}

/** Relatório da rodada + livro-razão — MESMAS tabelas que o robô local usava
 *  via HTTP (/api/importar/rodada e /nsus); os alarmes do sino continuam
 *  funcionando sem mudar nada. */
async function reportarRodada(env: EnvDfe, r: ResumoCnpj, nsus: number[]): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO robo_rodadas (id, origem, cnpj, ultimo_nsu, max_nsu, novos, bloqueado_656, criado_em)
       VALUES (?, 'nfe', ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        crypto.randomUUID(),
        r.cnpj,
        r.ultimo_nsu,
        r.max_nsu > 0 ? r.max_nsu : null,
        r.recebidos,
        r.bloqueado_656 ? 1 : 0,
        agoraIso()
      )
      .run();
    // Ledger em blocos multi-VALUES (20 linhas = 80 parâmetros < limite do D1)
    const POR_STMT = 20;
    const stmts: D1PreparedStatement[] = [];
    const quando = agoraIso();
    for (let i = 0; i < nsus.length; i += POR_STMT) {
      const bloco = nsus.slice(i, i + POR_STMT);
      const values = bloco.map(() => "('nfe', ?, ?, ?)").join(', ');
      stmts.push(
        env.DB.prepare(`INSERT OR IGNORE INTO nsu_ledger (origem, cnpj, nsu, criado_em) VALUES ${values}`).bind(
          ...bloco.flatMap((n) => [r.cnpj, n, quando])
        )
      );
    }
    for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  } catch (erro) {
    console.error('DFe: relatório da rodada falhou (download OK, segue):', erro);
  }
}

/** Processa os docs de uma resposta 138: todo NSU vai pro ledger; procNFe
 *  dentro do corte de data é ingerido. Lança se a INGESTÃO falhar (o chamador
 *  NÃO avança a marca — a página volta na próxima rodada e dedupa). */
async function processarDocs(
  docs: DocDfe[],
  cnpj: string,
  ingerir: IngerirXml,
  contexto: { nsus: number[]; ingestoes: number; ingeridas: number }
): Promise<void> {
  for (const doc of docs) {
    contexto.nsus.push(doc.nsu);
    if (!/^procNFe/.test(doc.schema)) continue;
    const bytes = await gunzipBase64(doc.b64);
    const texto = new TextDecoder().decode(bytes);
    const data = dataDoDocumento(texto);
    if (data && data < DATA_MINIMA_DFE) continue;
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const r = await ingerir(buffer as ArrayBuffer, `dfe-${doc.nsu}.xml`, cnpj);
    contexto.ingestoes++;
    if (r.resultado === 'criada') contexto.ingeridas++;
  }
}

/** Roda UMA passada por todos os CNPJs ativos. Devolve o resumo por CNPJ. */
export async function executarRodadaDfe(env: EnvDfe, ingerir: IngerirXml): Promise<ResumoCnpj[]> {
  const { results: estados } = await env.DB.prepare(
    `SELECT cnpj, ultimo_nsu, alvo_recuperacao, bloqueado_ate FROM dfe_estado WHERE ativo = 1`
  ).all<EstadoCnpj>();
  if (!estados || estados.length === 0) return []; // tabela vazia = robô desligado

  // Ordem embaralhada (mesma razão do robô local: ninguém fica sempre atrás)
  const fila = [...estados].sort(() => Math.random() - 0.5);

  const resumos: ResumoCnpj[] = [];
  const orcamento = { sefaz: 0, ingestoes: 0 };

  for (const estado of fila) {
    if (orcamento.sefaz >= MAX_CHAMADAS_SEFAZ_RODADA || orcamento.ingestoes >= MAX_INGESTOES_RODADA) {
      console.log(`DFe: orçamento da rodada esgotado — ${estado.cnpj} fica pra próxima hora.`);
      break;
    }
    const r = await rodarCnpj(env, estado, ingerir, orcamento).catch((erro) => {
      console.error(`DFe: CNPJ ${estado.cnpj} falhou nesta rodada (segue o próximo):`, erro);
      return null;
    });
    if (r) resumos.push(r);
  }
  return resumos;
}

async function rodarCnpj(
  env: EnvDfe,
  estado: EstadoCnpj,
  ingerir: IngerirXml,
  orcamento: { sefaz: number; ingestoes: number }
): Promise<ResumoCnpj> {
  const cnpj = estado.cnpj;
  let ultimo = Number(estado.ultimo_nsu) || 0;
  let alvo = estado.alvo_recuperacao !== null ? Number(estado.alvo_recuperacao) : null;
  let bloqueadoAte = estado.bloqueado_ate;
  let maxVisto = alvo ?? 0;
  let bloqueado = false;
  const ctx = { nsus: [] as number[], ingestoes: 0, ingeridas: 0 };

  const persistir = () =>
    salvarEstado(env, { cnpj, ultimo_nsu: ultimo, alvo_recuperacao: alvo, bloqueado_ate: bloqueadoAte });

  const marcarBloqueio = () => {
    bloqueado = true;
    bloqueadoAte = new Date(Date.now() + MINUTOS_BLOQUEIO_656 * 60 * 1000).toISOString();
  };

  const fechar = async (detalhe: string): Promise<ResumoCnpj> => {
    await persistir();
    const resumo: ResumoCnpj = {
      cnpj,
      recebidos: ctx.nsus.length,
      ingeridas: ctx.ingeridas,
      bloqueado_656: bloqueado,
      ultimo_nsu: ultimo,
      max_nsu: maxVisto,
      detalhe,
    };
    await reportarRodada(env, resumo, ctx.nsus);
    orcamento.ingestoes += ctx.ingestoes;
    return resumo;
  };

  // Janela de bloqueio do 656 ainda ativa? Pula (consultar agora só renovaria
  // o relógio de 1h da SEFAZ).
  if (bloqueadoAte && bloqueadoAte > agoraIso()) {
    bloqueado = true;
    return fechar('janela de bloqueio (656) ativa — pulado');
  }
  bloqueadoAte = null;

  // ---- FASE 1: recuperação por consNSU do trecho comido pela cota ----
  if (alvo !== null && alvo > ultimo) {
    let consultas = 0;
    while (ultimo < alvo && consultas < LIMITE_CONSNSU && orcamento.sefaz < MAX_CHAMADAS_SEFAZ_RODADA) {
      const nsuAlvo = ultimo + 1;
      consultas++;
      orcamento.sefaz++;
      const ret = await chamarSefaz(env, montarSoapDfe(cnpj, 'cons', nsuAlvo));
      if (!ret) return fechar(`recuperação parou: resposta inválida no NSU ${nsuAlvo}`);
      if (ret.maxNSU > maxVisto) maxVisto = ret.maxNSU;

      if (ret.cStat === '656') {
        marcarBloqueio();
        return fechar(`recuperação tomou 656 no NSU ${nsuAlvo} — continua na próxima rodada`);
      }
      if (ret.cStat === '138') {
        await processarDocs(ret.docs, cnpj, ingerir, ctx);
        ultimo = nsuAlvo;
      } else if (ret.cStat === '137') {
        // NSU sem documento — a própria Receita pulou o número.
        ultimo = nsuAlvo;
      } else {
        return fechar(`recuperação parou: cStat ${ret.cStat} (${ret.xMotivo}) no NSU ${nsuAlvo}`);
      }
      await persistir();
    }
    if (ultimo >= alvo) {
      alvo = null; // trecho zerado
    } else {
      // Teto de 20/hora: para LIMPO, sem distNSU (que só tomaria 656 e
      // bloquearia o CNPJ — melhor guardar a janela pra próxima recuperação).
      return fechar(`recuperação parcial: marca ${ultimo}, alvo ${alvo} — continua na próxima hora`);
    }
  }

  // ---- FASE 2: distribuição normal (distNSU a partir da marca) ----
  let paginas = 0;
  while (paginas < MAX_PAGINAS_POR_CNPJ && orcamento.sefaz < MAX_CHAMADAS_SEFAZ_RODADA) {
    if (orcamento.ingestoes + ctx.ingestoes >= MAX_INGESTOES_RODADA && paginas > 0) {
      return fechar('orçamento de ingestão da rodada esgotado — continua na próxima hora');
    }
    paginas++;
    orcamento.sefaz++;
    const ret = await chamarSefaz(env, montarSoapDfe(cnpj, 'dist', ultimo));
    if (!ret) return fechar('resposta inválida no distNSU');
    if (ret.maxNSU > maxVisto) maxVisto = ret.maxNSU;

    if (ret.cStat === '656') {
      // O ultNSU do 656 é o PONTEIRO DO SERVIDOR: à frente da marca = trecho
      // consumido pela cota compartilhada (KMM) → alvo de recuperação.
      if (ret.ultNSU > ultimo) {
        if (ret.ultNSU > maxVisto) maxVisto = ret.ultNSU;
        if (alvo === null || ret.ultNSU > alvo) alvo = ret.ultNSU;
      }
      marcarBloqueio();
      return fechar(
        alvo !== null && alvo > ultimo
          ? `656 — trecho ${ultimo + 1}..${alvo} marcado pra recuperação por consNSU`
          : '656 — bloqueado ~1h, mesma marca'
      );
    }
    if (ret.cStat === '137') {
      if (ret.ultNSU > ultimo) ultimo = ret.ultNSU;
      return fechar('sem documentos novos (137)');
    }
    if (ret.cStat !== '138') {
      return fechar(`cStat inesperado (${ret.cStat} — ${ret.xMotivo})`);
    }

    // 138: processa a página INTEIRA e só então avança a marca (ingestão que
    // falha lança → a marca não anda e a página re-busca na próxima rodada).
    await processarDocs(ret.docs, cnpj, ingerir, ctx);
    if (ret.ultNSU > ultimo) ultimo = ret.ultNSU;
    await persistir();
    if (ret.ultNSU >= ret.maxNSU) return fechar('drenado até o maxNSU');
  }
  return fechar('teto de páginas da rodada — continua na próxima hora');
}
