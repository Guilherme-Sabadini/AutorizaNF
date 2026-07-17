// danfe-pdf.ts — desenha o DANFE (Documento Auxiliar da NF-e) a partir dos
// dados extraídos do XML (danfe-dados.ts), no estilo clássico (fonte serifada,
// blocos com borda). É documento AUXILIAR, não o fiscal legal (esse é o XML
// autorizado); aqui a gente só o re-desenha pra visualização. Função pura
// (dados entram, bytes do PDF saem), pdf-lib, roda no Worker. Testável fora do
// Worker via scripts/testa-danfe.ts (gera um PDF de inspeção).
import { PDFDocument, PDFFont, PDFPage, rgb, StandardFonts } from 'pdf-lib';
import type { DadosDanfeNFe, ItemDanfe, PessoaDanfe } from './danfe-dados.ts';
import { code128cPattern } from './codigo-barras.ts';

const PRETO = rgb(0.08, 0.08, 0.08);
const CINZA = rgb(0.38, 0.38, 0.38);
const BORDA = rgb(0.45, 0.45, 0.45);

const A4 = { largura: 595.28, altura: 841.89 };
const M = 20;
const LARG = A4.largura - M * 2;

// ---- Formatação (sem Intl — saída estável em qualquer runtime) ----
function num(centavos: number | null): string {
  if (centavos === null) return '';
  const neg = centavos < 0;
  const abs = Math.abs(centavos);
  const reais = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${neg ? '-' : ''}${reais},${(abs % 100).toString().padStart(2, '0')}`;
}
function dataBr(iso: string | null): string {
  if (!iso) return '';
  const [a, m, d] = iso.slice(0, 10).split('-');
  return a && m && d ? `${d}/${m}/${a}` : iso;
}
function cnpjCpfFmt(v: string | null): string {
  if (!v) return '';
  if (v.length === 14) return `${v.slice(0, 2)}.${v.slice(2, 5)}.${v.slice(5, 8)}/${v.slice(8, 12)}-${v.slice(12)}`;
  if (v.length === 11) return `${v.slice(0, 3)}.${v.slice(3, 6)}.${v.slice(6, 9)}-${v.slice(9)}`;
  return v;
}
function cepFmt(v: string | null): string {
  if (!v) return '';
  const so = v.replace(/\D/g, '');
  return so.length === 8 ? `${so.slice(0, 5)}-${so.slice(5)}` : v;
}
function chaveFmt(chave: string): string {
  return (chave.match(/.{1,4}/g) ?? [chave]).join(' ');
}
/** nNF 28958 -> "000.028.958" (padrão do DANFE) */
function numeroNfFmt(n: string | null): string {
  if (!n) return '';
  const d = n.replace(/\D/g, '').padStart(9, '0');
  return `${d.slice(-9, -6)}.${d.slice(-6, -3)}.${d.slice(-3)}`;
}
function dataHoraBr(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  const l = new Date(dt.getTime() - 3 * 60 * 60 * 1000);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${p(l.getUTCDate())}/${p(l.getUTCMonth() + 1)}/${l.getUTCFullYear()} ${p(l.getUTCHours())}:${p(l.getUTCMinutes())}`;
}
const MOD_FRETE: Record<string, string> = {
  '0': '0-Emitente', '1': '1-Destinatário', '2': '2-Terceiros',
  '3': '3-Próprio (rem.)', '4': '4-Próprio (dest.)', '9': '9-Sem Transporte',
};

/** Times (WinAnsi) só codifica Latin-1 — troca o resto por espaço. */
function limpar(t: string): string {
  return t.replace(/[^\x20-\x7E\xA0-\xFF–—''""•€]/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

export interface OpcoesDanfe {
  /** ISO — carimbo "Impresso em"; sem ele o rodapé não mostra a hora */
  geradoEm?: string;
}

export async function gerarPdfDanfe(d: DadosDanfeNFe, opcoes: OpcoesDanfe = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`DANFE ${d.numero ?? ''}`);
  doc.setCreator('AutorizaNF — Barbieri Transportes');
  const fonte = await doc.embedFont(StandardFonts.TimesRoman);
  const negrito = await doc.embedFont(StandardFonts.TimesRomanBold);
  const italico = await doc.embedFont(StandardFonts.TimesRomanItalic);

  let pagina = doc.addPage([A4.largura, A4.altura]);

  const larguraTexto = (s: string, f: PDFFont, t: number) => f.widthOfTextAtSize(s, t);

  // Escreve texto; corta com "…" se passar de larguraMax; alinha direita/centro.
  const txt = (
    p: PDFPage,
    conteudo: string,
    x: number,
    y: number,
    o: { f?: PDFFont; t?: number; cor?: ReturnType<typeof rgb>; larguraMax?: number; direita?: number; centro?: number } = {}
  ) => {
    const f = o.f ?? fonte;
    const t = o.t ?? 7;
    let s = limpar(conteudo);
    if (!s) return;
    if (o.larguraMax && larguraTexto(s, f, t) > o.larguraMax) {
      while (s.length > 1 && larguraTexto(`${s}…`, f, t) > o.larguraMax) s = s.slice(0, -1);
      s = `${s}…`;
    }
    let x2 = x;
    if (o.direita !== undefined) x2 = o.direita - larguraTexto(s, f, t);
    else if (o.centro !== undefined) x2 = o.centro - larguraTexto(s, f, t) / 2;
    p.drawText(s, { x: x2, y, size: t, font: f, color: o.cor ?? PRETO });
  };

  const linha = (p: PDFPage, x1: number, y1: number, x2: number, y2: number, tracejado = false) =>
    p.drawLine({
      start: { x: x1, y: y1 }, end: { x: x2, y: y2 },
      thickness: 0.5, color: BORDA, ...(tracejado ? { dashArray: [1, 1.5] } : {}),
    });
  const retangulo = (p: PDFPage, x: number, yTopo: number, w: number, h: number) =>
    p.drawRectangle({ x, y: yTopo - h, width: w, height: h, borderColor: BORDA, borderWidth: 0.5 });

  // Célula do DANFE: borda + rótulo minúsculo no topo + valor abaixo.
  const celula = (
    p: PDFPage, x: number, yTopo: number, w: number, h: number, rotulo: string, valor: string,
    o: { fv?: PDFFont; tv?: number; direita?: boolean; centro?: boolean } = {}
  ) => {
    retangulo(p, x, yTopo, w, h);
    if (rotulo) txt(p, rotulo, x + 2, yTopo - 7, { t: 5, cor: CINZA });
    const tv = o.tv ?? 8;
    const yv = yTopo - h + 5;
    if (o.direita) txt(p, valor, 0, yv, { f: o.fv, t: tv, direita: x + w - 3, larguraMax: w - 5 });
    else if (o.centro) txt(p, valor, 0, yv, { f: o.fv, t: tv, centro: x + w / 2, larguraMax: w - 5 });
    else txt(p, valor, x + 3, yv, { f: o.fv, t: tv, larguraMax: w - 6 });
  };

  const tituloSecao = (p: PDFPage, yTopo: number, texto: string) => {
    txt(p, texto, M + 1, yTopo - 6, { t: 6, f: negrito, cor: PRETO });
    return yTopo - 8;
  };

  let y = A4.altura - M;

  // ======== CANHOTO ========
  const canhotoH = 40;
  const nfBoxW = 96;
  const canhotoW = LARG - nfBoxW;
  retangulo(pagina, M, y, canhotoW, canhotoH);
  const resumoCanhoto =
    `RECEBEMOS DE ${d.emitente.nome ?? ''} OS PRODUTOS E/OU SERVIÇOS CONSTANTES DA NOTA FISCAL ` +
    `ELETRÔNICA INDICADA ABAIXO. EMISSÃO: ${dataBr(d.dataEmissao)} VALOR TOTAL: R$ ${num(d.totais.valorTotal)} ` +
    `DESTINATÁRIO: ${d.destinatario.nome ?? ''}`;
  // quebra em 2 linhas
  let sobra = limpar(resumoCanhoto);
  let yc = y - 8;
  for (let i = 0; i < 2 && sobra; i++) {
    let corte = sobra;
    while (corte.length > 1 && larguraTexto(corte, fonte, 5.5) > canhotoW - 8) corte = corte.slice(0, -1);
    txt(pagina, corte, M + 4, yc, { t: 5.5 });
    sobra = sobra.slice(corte.length).trim();
    yc -= 8;
  }
  linha(pagina, M, y - canhotoH + 14, M + canhotoW, y - canhotoH + 14);
  txt(pagina, 'DATA DE RECEBIMENTO', M + 4, y - canhotoH + 5, { t: 5, cor: CINZA });
  linha(pagina, M + 110, y - canhotoH, M + 110, y - canhotoH + 14);
  txt(pagina, 'IDENTIFICAÇÃO E ASSINATURA DO RECEBEDOR', M + 116, y - canhotoH + 5, { t: 5, cor: CINZA });
  // Caixa NF-e
  const xNf = M + canhotoW;
  retangulo(pagina, xNf, y, nfBoxW, canhotoH);
  txt(pagina, 'NF-e', 0, y - 13, { f: negrito, t: 12, centro: xNf + nfBoxW / 2 });
  txt(pagina, `Nº. ${numeroNfFmt(d.numero)}`, 0, y - 26, { f: negrito, t: 8, centro: xNf + nfBoxW / 2 });
  txt(pagina, `Série ${(d.serie ?? '').padStart(3, '0')}`, 0, y - 36, { t: 7, centro: xNf + nfBoxW / 2 });
  y -= canhotoH + 3;
  linha(pagina, M, y + 1, M + LARG, y + 1, true); // tracejado de recorte
  y -= 4;

  // ======== CABEÇALHO (3 colunas) ========
  const cabH = 100;
  const cEmit = LARG * 0.46;
  const cDanfe = LARG * 0.19;
  const cChave = LARG - cEmit - cDanfe;

  // Coluna 1 — emitente (centralizado)
  retangulo(pagina, M, y, cEmit, cabH);
  txt(pagina, 'IDENTIFICAÇÃO DO EMITENTE', 0, y - 9, { f: italico, t: 6, cor: CINZA, centro: M + cEmit / 2 });
  txt(pagina, d.emitente.nome ?? '', 0, y - 34, { f: negrito, t: 10, centro: M + cEmit / 2, larguraMax: cEmit - 10 });
  const e = d.emitente.endereco;
  const linhasEmit = [
    [e.logradouro, e.numero].filter(Boolean).join(', '),
    e.bairro,
    [cepFmt(e.cep), e.municipio, e.uf].filter(Boolean).join(' - '),
    e.fone ? `Fone/Fax: ${e.fone}` : null,
  ].filter((l): l is string => !!l);
  let yE = y - 48;
  for (const l of linhasEmit) { txt(pagina, l, 0, yE, { t: 7, centro: M + cEmit / 2, larguraMax: cEmit - 10 }); yE -= 10; }

  // Coluna 2 — DANFE
  const x2 = M + cEmit;
  retangulo(pagina, x2, y, cDanfe, cabH);
  txt(pagina, 'DANFE', 0, y - 14, { f: negrito, t: 13, centro: x2 + cDanfe / 2 });
  txt(pagina, 'Documento Auxiliar da', 0, y - 24, { t: 5.5, cor: CINZA, centro: x2 + cDanfe / 2 });
  txt(pagina, 'Nota Fiscal Eletrônica', 0, y - 31, { t: 5.5, cor: CINZA, centro: x2 + cDanfe / 2 });
  txt(pagina, '0 - ENTRADA', x2 + 5, y - 45, { t: 7 });
  txt(pagina, '1 - SAÍDA', x2 + 5, y - 55, { t: 7 });
  // caixinha com o tipo de operação
  retangulo(pagina, x2 + cDanfe - 22, y - 40, 16, 16);
  txt(pagina, d.tipoOperacao ?? '', 0, y - 52, { f: negrito, t: 10, centro: x2 + cDanfe - 14 });
  txt(pagina, `Nº. ${numeroNfFmt(d.numero)}`, 0, y - 70, { f: negrito, t: 8, centro: x2 + cDanfe / 2 });
  txt(pagina, `Série ${(d.serie ?? '').padStart(3, '0')}`, 0, y - 80, { t: 7.5, centro: x2 + cDanfe / 2 });
  txt(pagina, 'Folha 1/1', 0, y - 90, { f: italico, t: 6.5, cor: CINZA, centro: x2 + cDanfe / 2 });

  // Coluna 3 — barras + chave
  const x3 = x2 + cDanfe;
  retangulo(pagina, x3, y, cChave, cabH);
  const pattern = code128cPattern(d.chave);
  if (pattern) {
    const barrasH = 40;
    const totalMod = [...pattern].reduce((s, c) => s + Number(c), 0);
    const modulo = (cChave - 24) / totalMod;
    let cursor = x3 + 12;
    let preto = true;
    for (const c of pattern) {
      const w = Number(c) * modulo;
      if (preto) pagina.drawRectangle({ x: cursor, y: y - 10 - barrasH, width: w, height: barrasH, color: PRETO });
      cursor += w;
      preto = !preto;
    }
  }
  txt(pagina, 'CHAVE DE ACESSO', 0, y - 62, { t: 5.5, cor: CINZA, centro: x3 + cChave / 2 });
  txt(pagina, chaveFmt(d.chave), 0, y - 74, { f: negrito, t: 6.5, centro: x3 + cChave / 2, larguraMax: cChave - 6 });
  txt(pagina, 'Consulta de autenticidade no portal nacional da NF-e', 0, y - 86, { t: 5.5, cor: CINZA, centro: x3 + cChave / 2 });
  txt(pagina, 'www.nfe.fazenda.gov.br/portal ou no site da Sefaz Autorizadora', 0, y - 94, { t: 5.5, cor: CINZA, centro: x3 + cChave / 2 });
  y -= cabH + 2;

  // ======== NATUREZA + PROTOCOLO ========
  celula(pagina, M, y, LARG * 0.6, 22, 'NATUREZA DA OPERAÇÃO', d.naturezaOperacao ?? '');
  celula(pagina, M + LARG * 0.6, y, LARG * 0.4, 22, 'PROTOCOLO DE AUTORIZAÇÃO DE USO',
    d.protocolo ? `${d.protocolo} - ${dataBr(d.dataProtocolo)}${d.dataProtocolo?.match(/T(\d{2}:\d{2}:\d{2})/) ? ' ' + d.dataProtocolo.match(/T(\d{2}:\d{2}:\d{2})/)![1] : ''}` : '', { fv: negrito });
  y -= 22;

  // ======== IE | IM | IE ST | CNPJ ========
  const q = LARG / 4;
  celula(pagina, M, y, q, 20, 'INSCRIÇÃO ESTADUAL', d.emitente.ie ?? '', { fv: negrito });
  celula(pagina, M + q, y, q, 20, 'INSCRIÇÃO MUNICIPAL', d.emitente.inscricaoMunicipal ?? '');
  celula(pagina, M + q * 2, y, q, 20, 'INSCR. ESTADUAL DO SUBST. TRIB.', '');
  celula(pagina, M + q * 3, y, LARG - q * 3, 20, 'CNPJ / CPF', cnpjCpfFmt(d.emitente.cnpjCpf), { fv: negrito });
  y -= 24;

  // ======== DESTINATÁRIO / REMETENTE ========
  y = tituloSecao(pagina, y, 'DESTINATÁRIO / REMETENTE');
  const de = d.destinatario.endereco;
  celula(pagina, M, y, LARG * 0.56, 18, 'NOME / RAZÃO SOCIAL', d.destinatario.nome ?? '', { fv: negrito });
  celula(pagina, M + LARG * 0.56, y, LARG * 0.26, 18, 'CNPJ / CPF', cnpjCpfFmt(d.destinatario.cnpjCpf), { fv: negrito });
  celula(pagina, M + LARG * 0.82, y, LARG * 0.18, 18, 'DATA DA EMISSÃO', dataBr(d.dataEmissao));
  y -= 18;
  celula(pagina, M, y, LARG * 0.46, 18, 'ENDEREÇO', [de.logradouro, de.numero].filter(Boolean).join(', '));
  celula(pagina, M + LARG * 0.46, y, LARG * 0.22, 18, 'BAIRRO / DISTRITO', de.bairro ?? '');
  celula(pagina, M + LARG * 0.68, y, LARG * 0.14, 18, 'CEP', cepFmt(de.cep));
  celula(pagina, M + LARG * 0.82, y, LARG * 0.18, 18, 'DATA DA SAÍDA/ENTRADA', dataBr(d.dataSaidaEntrada));
  y -= 18;
  celula(pagina, M, y, LARG * 0.34, 18, 'MUNICÍPIO', de.municipio ?? '');
  celula(pagina, M + LARG * 0.34, y, LARG * 0.08, 18, 'UF', de.uf ?? '');
  celula(pagina, M + LARG * 0.42, y, LARG * 0.22, 18, 'FONE / FAX', de.fone ?? '');
  celula(pagina, M + LARG * 0.64, y, LARG * 0.18, 18, 'INSCRIÇÃO ESTADUAL', d.destinatario.ie ?? '');
  celula(pagina, M + LARG * 0.82, y, LARG * 0.18, 18, 'HORA DA SAÍDA/ENTRADA', d.horaSaidaEntrada ?? '');
  y -= 22;

  // ======== LOCAL DE ENTREGA (opcional) ========
  if (d.localEntrega) {
    const le: PessoaDanfe = d.localEntrega;
    y = tituloSecao(pagina, y, 'INFORMAÇÕES DO LOCAL DE ENTREGA');
    celula(pagina, M, y, LARG * 0.56, 18, 'NOME / RAZÃO SOCIAL', le.nome ?? '');
    celula(pagina, M + LARG * 0.56, y, LARG * 0.26, 18, 'CNPJ / CPF', cnpjCpfFmt(le.cnpjCpf));
    celula(pagina, M + LARG * 0.82, y, LARG * 0.18, 18, 'INSCRIÇÃO ESTADUAL', le.ie ?? '');
    y -= 18;
    celula(pagina, M, y, LARG * 0.46, 18, 'ENDEREÇO', [le.endereco.logradouro, le.endereco.numero].filter(Boolean).join(', '));
    celula(pagina, M + LARG * 0.46, y, LARG * 0.22, 18, 'BAIRRO / DISTRITO', le.endereco.bairro ?? '');
    celula(pagina, M + LARG * 0.68, y, LARG * 0.14, 18, 'CEP', cepFmt(le.endereco.cep));
    celula(pagina, M + LARG * 0.82, y, LARG * 0.18, 18, 'MUNICÍPIO / UF', [le.endereco.municipio, le.endereco.uf].filter(Boolean).join(' - '));
    y -= 22;
  }

  // ======== CÁLCULO DO IMPOSTO ========
  y = tituloSecao(pagina, y, 'CÁLCULO DO IMPOSTO');
  const t = d.totais;
  const linhaCels = (cels: [string, string, boolean?][]) => {
    const w = LARG / cels.length;
    cels.forEach(([rot, val, bold], i) => celula(pagina, M + w * i, y, w, 20, rot, val, { direita: true, ...(bold ? { fv: negrito } : {}) }));
    y -= 20;
  };
  linhaCels([
    ['BASE DE CÁLC. DO ICMS', num(t.baseIcms)],
    ['VALOR DO ICMS', num(t.valorIcms)],
    ['BASE DE CÁLC. ICMS S.T.', num(t.baseIcmsSt)],
    ['VALOR DO ICMS SUBST.', num(t.valorIcmsSt)],
    ['V. IMP. IMPORTAÇÃO', num(t.importacao)],
    ['V. ICMS UF REMET.', num(t.icmsUfRemet)],
    ['V. FCP UF DEST.', num(t.fcpUfDest)],
    ['VALOR DO PIS', num(t.pis)],
    ['V. TOTAL PRODUTOS', num(t.valorProdutos)],
  ]);
  linhaCels([
    ['VALOR DO FRETE', num(t.valorFrete)],
    ['VALOR DO SEGURO', num(t.valorSeguro)],
    ['DESCONTO', num(t.desconto)],
    ['OUTRAS DESPESAS', num(t.outras)],
    ['VALOR TOTAL IPI', num(t.valorIpi)],
    ['V. ICMS UF DEST.', num(t.icmsUfDest)],
    ['V. TOT. TRIB.', num(t.totTrib)],
    ['VALOR DA COFINS', num(t.cofins)],
    ['V. TOTAL DA NOTA', num(t.valorTotal), true],
  ]);
  y -= 4;

  // ======== TRANSPORTADOR / VOLUMES ========
  y = tituloSecao(pagina, y, 'TRANSPORTADOR / VOLUMES TRANSPORTADOS');
  const tr = d.transporte;
  celula(pagina, M, y, LARG * 0.42, 18, 'NOME / RAZÃO SOCIAL', tr.transportadorNome ?? '');
  celula(pagina, M + LARG * 0.42, y, LARG * 0.16, 18, 'FRETE POR CONTA', MOD_FRETE[tr.modFrete ?? ''] ?? tr.modFrete ?? '');
  celula(pagina, M + LARG * 0.58, y, LARG * 0.14, 18, 'CÓDIGO ANTT', tr.codigoAntt ?? '');
  celula(pagina, M + LARG * 0.72, y, LARG * 0.12, 18, 'PLACA DO VEÍCULO', tr.placa ?? '');
  celula(pagina, M + LARG * 0.84, y, LARG * 0.06, 18, 'UF', tr.ufVeiculo ?? '');
  celula(pagina, M + LARG * 0.9, y, LARG * 0.1, 18, 'CNPJ / CPF', cnpjCpfFmt(tr.transportadorCnpjCpf));
  y -= 18;
  celula(pagina, M, y, LARG * 0.58, 18, 'ENDEREÇO', tr.transportadorEndereco ?? '');
  celula(pagina, M + LARG * 0.58, y, LARG * 0.26, 18, 'MUNICÍPIO', tr.transportadorMunicipio ?? '');
  celula(pagina, M + LARG * 0.84, y, LARG * 0.06, 18, 'UF', tr.transportadorUf ?? '');
  celula(pagina, M + LARG * 0.9, y, LARG * 0.1, 18, 'INSCR. EST.', tr.transportadorIe ?? '');
  y -= 18;
  celula(pagina, M, y, LARG * 0.18, 18, 'QUANTIDADE', tr.quantidade ?? '');
  celula(pagina, M + LARG * 0.18, y, LARG * 0.2, 18, 'ESPÉCIE', tr.especie ?? '');
  celula(pagina, M + LARG * 0.38, y, LARG * 0.2, 18, 'MARCA', tr.marca ?? '');
  celula(pagina, M + LARG * 0.58, y, LARG * 0.14, 18, 'NUMERAÇÃO', tr.numeracao ?? '');
  celula(pagina, M + LARG * 0.72, y, LARG * 0.14, 18, 'PESO BRUTO', tr.pesoBruto ?? '');
  celula(pagina, M + LARG * 0.86, y, LARG * 0.14, 18, 'PESO LÍQUIDO', tr.pesoLiquido ?? '');
  y -= 22;

  // ======== DADOS DOS PRODUTOS / SERVIÇOS ========
  y = tituloSecao(pagina, y, 'DADOS DOS PRODUTOS / SERVIÇOS');
  const pesos = [
    { r: 'CÓDIGO', p: 8, dir: false },
    { r: 'DESCRIÇÃO DO PRODUTO / SERVIÇO', p: 26, dir: false },
    { r: 'NCM/SH', p: 6, dir: false },
    { r: 'CST', p: 4, dir: false },
    { r: 'CFOP', p: 4, dir: false },
    { r: 'UN', p: 4, dir: false },
    { r: 'QUANT', p: 6, dir: true },
    { r: 'V.UNIT', p: 7, dir: true },
    { r: 'V.TOTAL', p: 7, dir: true },
    { r: 'V.DESC', p: 5, dir: true },
    { r: 'BC.ICMS', p: 6, dir: true },
    { r: 'V.ICMS', p: 5, dir: true },
    { r: 'V.IPI', p: 5, dir: true },
    { r: 'AL.IC', p: 4, dir: true },
    { r: 'AL.IP', p: 4, dir: true },
  ];
  const somaPesos = pesos.reduce((s, c) => s + c.p, 0);
  const larguraCol = pesos.map((c) => (c.p / somaPesos) * LARG);
  const xColuna = (i: number) => M + larguraCol.slice(0, i).reduce((s, w) => s + w, 0);

  const tabelaTopo = y;
  const cabTabela = () => {
    pagina.drawRectangle({ x: M, y: y - 14, width: LARG, height: 14, color: rgb(0.9, 0.9, 0.9) });
    pesos.forEach((c, i) => {
      const x = xColuna(i);
      if (c.dir) txt(pagina, c.r, 0, y - 10, { f: negrito, t: 5, direita: x + larguraCol[i] - 1, larguraMax: larguraCol[i] - 2 });
      else txt(pagina, c.r, x + 1.5, y - 10, { f: negrito, t: 5, larguraMax: larguraCol[i] - 3 });
    });
    y -= 14;
  };
  cabTabela();

  const valItem = (it: ItemDanfe): string[] => [
    it.codigo ?? '', '', it.ncm ?? '', it.cst ?? '', it.cfop ?? '', it.unidade ?? '',
    it.quantidade ?? '', num(it.valorUnitario), num(it.valorTotal), num(it.desconto),
    num(it.baseIcms), num(it.valorIcms), num(it.valorIpi), it.aliqIcms ?? '', it.aliqIpi ?? '',
  ];
  const alturaItem = (it: ItemDanfe): number => {
    const linhasDesc = it.infAdProd ? Math.min(4, Math.ceil(limpar(it.infAdProd).length / 70)) : 0;
    return 12 + linhasDesc * 7;
  };

  for (const it of d.itens) {
    const h = alturaItem(it);
    if (y - h < 150) {
      pagina = doc.addPage([A4.largura, A4.altura]);
      y = A4.altura - M;
      txt(pagina, `DANFE ${d.numero ?? ''} — continuação`, M, y - 8, { f: negrito, t: 7, cor: CINZA });
      y -= 14;
      cabTabela();
    }
    const vals = valItem(it);
    pesos.forEach((c, i) => {
      const x = xColuna(i);
      if (c.dir) txt(pagina, vals[i], 0, y - 9, { t: 6, direita: x + larguraCol[i] - 1, larguraMax: larguraCol[i] - 2 });
      else txt(pagina, vals[i], x + 1.5, y - 9, { t: 6, larguraMax: larguraCol[i] - 3 });
    });
    // descrição (col 1) + infAdProd em fonte menor logo abaixo
    txt(pagina, it.descricao ?? '', xColuna(1) + 1.5, y - 9, { t: 6, larguraMax: larguraCol[1] - 3 });
    if (it.infAdProd) {
      let resto = limpar(it.infAdProd);
      let yd = y - 16;
      const maxLarg = larguraCol[1] + larguraCol[2] + larguraCol[3] - 4;
      while (resto && yd > y - h) {
        let corte = resto;
        while (corte.length > 1 && larguraTexto(corte, fonte, 5) > maxLarg) corte = corte.slice(0, -1);
        txt(pagina, corte, xColuna(1) + 1.5, yd, { t: 5, cor: CINZA });
        resto = resto.slice(corte.length).trim();
        yd -= 6;
      }
    }
    linha(pagina, M, y - h, M + LARG, y - h, true); // separador de item pontilhado
    y -= h;
  }

  // Preenche o resto da tabela até uma base fixa (visual do DANFE) + separadores
  // verticais pontilhados em toda a altura da tabela.
  const tabelaBase = Math.max(y, 132);
  pesos.forEach((_, i) => {
    if (i === 0) return;
    const x = xColuna(i);
    linha(pagina, x, tabelaTopo - 14, x, tabelaBase, true);
  });
  pagina.drawRectangle({ x: M, y: tabelaBase, width: LARG, height: tabelaTopo - tabelaBase, borderColor: BORDA, borderWidth: 0.5 });
  y = tabelaBase - 4;

  // ======== DADOS ADICIONAIS (2 colunas) ========
  y = tituloSecao(pagina, y, 'DADOS ADICIONAIS');
  const adicH = Math.max(70, y - 30);
  const compW = LARG * 0.66;
  retangulo(pagina, M, y, compW, adicH);
  retangulo(pagina, M + compW, y, LARG - compW, adicH);
  txt(pagina, 'INFORMAÇÕES COMPLEMENTARES', M + 3, y - 8, { t: 5, cor: CINZA });
  txt(pagina, 'RESERVADO AO FISCO', M + compW + 3, y - 8, { t: 5, cor: CINZA });
  const adic = [d.infoComplementar, d.infoFisco].filter(Boolean).join('\n');
  let yA = y - 18;
  for (const paragrafo of adic.split('\n')) {
    let resto = limpar(paragrafo);
    while (resto && yA > y - adicH + 5) {
      let corte = resto;
      while (corte.length > 1 && larguraTexto(corte, fonte, 6.5) > compW - 10) corte = corte.slice(0, -1);
      txt(pagina, corte, M + 4, yA, { t: 6.5 });
      resto = resto.slice(corte.length).trim();
      yA -= 8;
    }
  }
  y -= adicH + 4;

  // ======== Rodapé ========
  const paginas = doc.getPages();
  paginas.forEach((p, i) => {
    const carimbo = opcoes.geradoEm ? `Impresso em ${dataHoraBr(opcoes.geradoEm)} · ` : '';
    txt(p, `${carimbo}DANFE gerado pelo AutorizaNF a partir do XML — documento auxiliar (o documento fiscal é o XML autorizado).`,
      M, 12, { f: italico, t: 6, cor: CINZA });
    txt(p, `página ${i + 1} de ${paginas.length}`, 0, 12, { f: italico, t: 6, cor: CINZA, direita: M + LARG });
  });

  return doc.save();
}
