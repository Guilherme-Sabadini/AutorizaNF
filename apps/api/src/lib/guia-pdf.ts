// Guia de Pagamento Blue (Etapa 2) — gera o PDF com pdf-lib (funciona no
// Cloudflare Workers, sem navegador). Identidade Blue: navy #0B2A4A, azul
// #1565C0, azul claro #2AB7E0, laranja #FF7A00, símbolo da chama no cabeçalho.
// Função pura (bytes entram, bytes saem) — testável fora do Worker:
//   node --experimental-strip-types scripts/testa-guia.ts
// Imports internos com extensão .ts: o wrangler/esbuild aceita, e é o que
// permite rodar este arquivo direto no Node (scripts/testa-guia.ts) — o
// strip-types do Node não resolve import relativo sem extensão.
import { PDFDocument, PDFFont, PDFPage, rgb, StandardFonts } from 'pdf-lib';
import { LOGO_BLUE_PNG_BASE64 } from './logo-blue.ts';
import { valorPorExtenso } from './extenso.ts';

// ---- Paleta Blue ----
const NAVY = rgb(0x0b / 255, 0x2a / 255, 0x4a / 255);
const AZUL = rgb(0x15 / 255, 0x65 / 255, 0xc0 / 255);
const AZUL_CLARO = rgb(0x2a / 255, 0xb7 / 255, 0xe0 / 255);
const LARANJA = rgb(0xff / 255, 0x7a / 255, 0x00 / 255);
const CINZA_TEXTO = rgb(0.35, 0.42, 0.5);
const CINZA_ZEBRA = rgb(0.955, 0.965, 0.975);
const BRANCO = rgb(1, 1, 1);
const QUASE_PRETO = rgb(0.08, 0.12, 0.18);

const A4 = { largura: 595.28, altura: 841.89 };
const MARGEM = 40;

export interface NotaDaGuia {
  numero: string | null;
  data_emissao: string | null;
  descricao: string | null;
  /** Valor a pagar em centavos (boleto quando existe, senão a nota) */
  valor: number;
}

export interface DadosGuia {
  numero: string; // GP-2026-0001
  fornecedorNome: string;
  fornecedorCnpj: string; // canônico (14)
  fornecedorUf: string | null;
  vencimento: string; // AAAA-MM-DD
  notas: NotaDaGuia[];
  valorTotal: number; // centavos
  pix: { tipo: string; chave: string } | null;
  banco: {
    nome: string;
    agencia: string;
    conta: string;
    tipo_conta: string | null;
    favorecido_nome: string | null;
    favorecido_doc: string | null;
  } | null;
  geradaEm: string; // ISO
}

// ---- Helpers de formatação (sem Intl — saída idêntica em qualquer runtime) ----

function dinheiroBr(centavos: number): string {
  const negativo = centavos < 0;
  const abs = Math.abs(centavos);
  const reais = Math.floor(abs / 100).toString();
  const cents = (abs % 100).toString().padStart(2, '0');
  const comMilhar = reais.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negativo ? '-' : ''}R$ ${comMilhar},${cents}`;
}

function dataBr(iso: string | null): string {
  if (!iso) return '—';
  const [ano, mes, dia] = iso.slice(0, 10).split('-');
  if (!ano || !mes || !dia) return iso;
  return `${dia}/${mes}/${ano}`;
}

function dataHoraBr(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  // Horário de Brasília (UTC-3, sem horário de verão desde 2019)
  const local = new Date(d.getTime() - 3 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(local.getUTCDate())}/${p(local.getUTCMonth() + 1)}/${local.getUTCFullYear()} ${p(local.getUTCHours())}:${p(local.getUTCMinutes())} (Brasília)`;
}

function cnpjFormatado(cnpj: string): string {
  return cnpj.length === 14
    ? `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`
    : cnpj;
}

const ROTULO_PIX: Record<string, string> = {
  cnpj: 'CNPJ',
  cpf: 'CPF',
  email: 'E-mail',
  telefone: 'Telefone',
  aleatoria: 'Chave aleatória',
};

/** Helvetica (WinAnsi/cp1252) não tem emoji/caracteres fora do Latin-1 —
 *  troca o que não dá pra desenhar por espaço pra nunca quebrar a geração. */
function limparTexto(texto: string): string {
  // mantém Latin-1 + a pontuação do cp1252 que o pdf-lib sabe codificar
  return texto.replace(/[^\x20-\x7E\xA0-\xFF–—‘’“”•€]/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

/** Corta o texto pra caber em `larguraMax` na fonte/tamanho dados. */
function ajustarLargura(texto: string, fonte: PDFFont, tamanho: number, larguraMax: number): string {
  if (fonte.widthOfTextAtSize(texto, tamanho) <= larguraMax) return texto;
  let corte = texto;
  while (corte.length > 1 && fonte.widthOfTextAtSize(`${corte}…`, tamanho) > larguraMax) {
    corte = corte.slice(0, -1);
  }
  return `${corte}…`;
}

export async function gerarPdfGuia(d: DadosGuia): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Guia de Pagamento ${d.numero}`);
  doc.setCreator('AutorizaNF — Barbieri Transportes');

  const fonte = await doc.embedFont(StandardFonts.Helvetica);
  const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
  const italico = await doc.embedFont(StandardFonts.HelveticaOblique);
  let logo: Awaited<ReturnType<typeof doc.embedPng>> | null = null;
  try {
    logo = await doc.embedPng(Uint8Array.from(atob(LOGO_BLUE_PNG_BASE64), (c) => c.charCodeAt(0)));
  } catch {
    // sem logo o documento continua válido
  }

  let pagina = doc.addPage([A4.largura, A4.altura]);
  let y = A4.altura;

  const texto = (
    p: PDFPage,
    conteudo: string,
    x: number,
    yPos: number,
    opcoes: { fonte?: PDFFont; tamanho?: number; cor?: ReturnType<typeof rgb>; direita?: number } = {}
  ) => {
    const f = opcoes.fonte ?? fonte;
    const t = opcoes.tamanho ?? 10;
    const limpo = limparTexto(conteudo);
    const xFinal =
      opcoes.direita !== undefined ? opcoes.direita - f.widthOfTextAtSize(limpo, t) : x;
    p.drawText(limpo, { x: xFinal, y: yPos, size: t, font: f, color: opcoes.cor ?? QUASE_PRETO });
  };

  // ---- Cabeçalho navy com a chama Blue ----
  const cabecalhoAltura = 92;
  pagina.drawRectangle({ x: 0, y: A4.altura - cabecalhoAltura, width: A4.largura, height: cabecalhoAltura, color: NAVY });
  // filete azul-claro na base do cabeçalho
  pagina.drawRectangle({ x: 0, y: A4.altura - cabecalhoAltura - 4, width: A4.largura, height: 4, color: AZUL_CLARO });
  if (logo) {
    const alturaLogo = 46;
    const escala = alturaLogo / logo.height;
    pagina.drawImage(logo, {
      x: MARGEM,
      y: A4.altura - cabecalhoAltura / 2 - alturaLogo / 2,
      width: logo.width * escala,
      height: alturaLogo,
    });
  }
  const xTitulo = MARGEM + (logo ? 60 : 0);
  texto(pagina, 'GUIA DE PAGAMENTO', xTitulo, A4.altura - 44, { fonte: negrito, tamanho: 21, cor: BRANCO });
  texto(pagina, 'Barbieri Transportes · AutorizaNF', xTitulo, A4.altura - 62, { tamanho: 9.5, cor: AZUL_CLARO });
  texto(pagina, d.numero, 0, A4.altura - 44, { fonte: negrito, tamanho: 15, cor: AZUL_CLARO, direita: A4.largura - MARGEM });
  texto(pagina, `emitida em ${dataBr(d.geradaEm)}`, 0, A4.altura - 61, { tamanho: 9, cor: BRANCO, direita: A4.largura - MARGEM });

  y = A4.altura - cabecalhoAltura - 32;

  // ---- Fornecedor ----
  texto(pagina, 'PAGAR PARA (FORNECEDOR)', MARGEM, y, { fonte: negrito, tamanho: 8.5, cor: CINZA_TEXTO });
  y -= 17;
  texto(pagina, d.fornecedorNome, MARGEM, y, { fonte: negrito, tamanho: 14 });
  y -= 16;
  texto(
    pagina,
    `CNPJ ${cnpjFormatado(d.fornecedorCnpj)}${d.fornecedorUf ? ` · ${d.fornecedorUf}` : ''}`,
    MARGEM,
    y,
    { tamanho: 10, cor: CINZA_TEXTO }
  );
  y -= 28;

  // ---- Destaques: vencimento (laranja) e valor total (navy) ----
  const caixaAltura = 58;
  const caixaLargura = (A4.largura - MARGEM * 2 - 12) / 2;
  // Vencimento
  pagina.drawRectangle({
    x: MARGEM, y: y - caixaAltura, width: caixaLargura, height: caixaAltura,
    borderColor: LARANJA, borderWidth: 1.5, color: rgb(1, 0.965, 0.93),
  });
  texto(pagina, 'VENCIMENTO', MARGEM + 14, y - 20, { fonte: negrito, tamanho: 8.5, cor: LARANJA });
  texto(pagina, dataBr(d.vencimento), MARGEM + 14, y - 42, { fonte: negrito, tamanho: 18, cor: QUASE_PRETO });
  // Valor total
  const xCaixa2 = MARGEM + caixaLargura + 12;
  pagina.drawRectangle({ x: xCaixa2, y: y - caixaAltura, width: caixaLargura, height: caixaAltura, color: NAVY });
  texto(pagina, 'VALOR TOTAL', xCaixa2 + 14, y - 20, { fonte: negrito, tamanho: 8.5, cor: AZUL_CLARO });
  texto(pagina, dinheiroBr(d.valorTotal), xCaixa2 + 14, y - 42, { fonte: negrito, tamanho: 18, cor: BRANCO });
  y -= caixaAltura + 14;

  // Valor por extenso
  const extenso = `(${valorPorExtenso(d.valorTotal)})`;
  texto(pagina, ajustarLargura(extenso, italico, 9.5, A4.largura - MARGEM * 2), MARGEM, y, {
    fonte: italico, tamanho: 9.5, cor: CINZA_TEXTO,
  });
  y -= 30;

  // ---- Tabela das notas ----
  const colunas = {
    nf: MARGEM,
    emissao: MARGEM + 92,
    descricao: MARGEM + 168,
    valorDireita: A4.largura - MARGEM,
  };
  const larguraDescricao = colunas.valorDireita - 80 - colunas.descricao;

  const cabecalhoTabela = (p: PDFPage, yPos: number): number => {
    p.drawRectangle({ x: MARGEM - 6, y: yPos - 6, width: A4.largura - MARGEM * 2 + 12, height: 22, color: AZUL });
    texto(p, 'Nº NF', colunas.nf, yPos, { fonte: negrito, tamanho: 9, cor: BRANCO });
    texto(p, 'EMISSÃO', colunas.emissao, yPos, { fonte: negrito, tamanho: 9, cor: BRANCO });
    texto(p, 'DESCRIÇÃO', colunas.descricao, yPos, { fonte: negrito, tamanho: 9, cor: BRANCO });
    texto(p, 'VALOR', 0, yPos, { fonte: negrito, tamanho: 9, cor: BRANCO, direita: colunas.valorDireita });
    return yPos - 26;
  };

  y = cabecalhoTabela(pagina, y);
  const alturaLinha = 20;
  for (const [indice, nota] of d.notas.entries()) {
    if (y < 90) {
      // nova página pra continuar a tabela
      pagina = doc.addPage([A4.largura, A4.altura]);
      y = A4.altura - 50;
      texto(pagina, `${d.numero} — continuação`, MARGEM, y, { fonte: negrito, tamanho: 10, cor: CINZA_TEXTO });
      y -= 24;
      y = cabecalhoTabela(pagina, y);
    }
    if (indice % 2 === 1) {
      pagina.drawRectangle({ x: MARGEM - 6, y: y - 6, width: A4.largura - MARGEM * 2 + 12, height: alturaLinha, color: CINZA_ZEBRA });
    }
    texto(pagina, nota.numero ?? '—', colunas.nf, y, { tamanho: 10 });
    texto(pagina, dataBr(nota.data_emissao), colunas.emissao, y, { tamanho: 10 });
    const descricao = limparTexto(nota.descricao ?? '—') || '—';
    texto(pagina, ajustarLargura(descricao, fonte, 10, larguraDescricao), colunas.descricao, y, { tamanho: 10 });
    texto(pagina, dinheiroBr(nota.valor), 0, y, { fonte: negrito, tamanho: 10, direita: colunas.valorDireita });
    y -= alturaLinha;
  }
  // linha do total da tabela
  pagina.drawLine({
    start: { x: MARGEM - 6, y: y + 8 }, end: { x: A4.largura - MARGEM + 6, y: y + 8 },
    thickness: 1, color: AZUL,
  });
  texto(pagina, `${d.notas.length} nota${d.notas.length > 1 ? 's' : ''}`, MARGEM, y - 6, { tamanho: 9, cor: CINZA_TEXTO });
  texto(pagina, `TOTAL ${dinheiroBr(d.valorTotal)}`, 0, y - 6, { fonte: negrito, tamanho: 11, cor: NAVY, direita: colunas.valorDireita });
  y -= 40;

  // ---- Dados para pagamento ----
  const linhasPagamento: { rotulo: string; valor: string; destaque?: boolean }[] = [];
  if (d.pix) {
    linhasPagamento.push({
      rotulo: `Chave Pix (${ROTULO_PIX[d.pix.tipo] ?? d.pix.tipo})`,
      valor: d.pix.tipo === 'cnpj' ? cnpjFormatado(d.pix.chave) : d.pix.chave,
      destaque: true,
    });
  }
  if (d.banco) {
    linhasPagamento.push({ rotulo: 'Banco', valor: d.banco.nome });
    linhasPagamento.push({
      rotulo: 'Agência / Conta',
      valor: `${d.banco.agencia} / ${d.banco.conta}${d.banco.tipo_conta ? ` (${d.banco.tipo_conta})` : ''}`,
    });
    if (d.banco.favorecido_nome) {
      linhasPagamento.push({
        rotulo: 'Favorecido',
        valor: `${d.banco.favorecido_nome}${d.banco.favorecido_doc ? ` · ${d.banco.favorecido_doc}` : ''}`,
      });
    }
  }
  const blocoAltura = 34 + linhasPagamento.length * 18;
  if (y - blocoAltura < 70) {
    pagina = doc.addPage([A4.largura, A4.altura]);
    y = A4.altura - 60;
  }
  pagina.drawRectangle({
    x: MARGEM - 6, y: y - blocoAltura, width: A4.largura - MARGEM * 2 + 12, height: blocoAltura,
    color: rgb(0.93, 0.97, 0.99), borderColor: AZUL_CLARO, borderWidth: 1,
  });
  texto(pagina, 'DADOS PARA PAGAMENTO', MARGEM + 8, y - 20, { fonte: negrito, tamanho: 9, cor: AZUL });
  let yPagamento = y - 40;
  for (const linha of linhasPagamento) {
    texto(pagina, `${linha.rotulo}:`, MARGEM + 8, yPagamento, { tamanho: 10, cor: CINZA_TEXTO });
    texto(pagina, linha.valor, MARGEM + 130, yPagamento, {
      fonte: negrito, tamanho: linha.destaque ? 11 : 10, cor: linha.destaque ? NAVY : QUASE_PRETO,
    });
    yPagamento -= 18;
  }

  // ---- Rodapé em todas as páginas ----
  const paginas = doc.getPages();
  paginas.forEach((p, i) => {
    p.drawLine({
      start: { x: MARGEM, y: 46 }, end: { x: A4.largura - MARGEM, y: 46 },
      thickness: 0.75, color: rgb(0.85, 0.88, 0.91),
    });
    texto(p, `Gerada em ${dataHoraBr(d.geradaEm)} · painel AutorizaNF (setor fiscal)`, MARGEM, 32, { tamanho: 8, cor: CINZA_TEXTO });
    texto(p, `${d.numero} · página ${i + 1} de ${paginas.length}`, 0, 32, { tamanho: 8, cor: CINZA_TEXTO, direita: A4.largura - MARGEM });
  });

  return doc.save();
}
