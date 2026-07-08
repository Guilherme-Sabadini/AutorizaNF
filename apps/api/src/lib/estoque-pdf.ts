// Página de "Códigos de Estoque" ANEXADA ao fim do PDF original da nota
// (Etapa 5). Nada é sobreposto no DANFE — o documento original fica intacto e
// ganha uma página extra no final, com a tabela item -> código digitado pelo
// gestor na aprovação. Puro e testável:
//   node --experimental-strip-types scripts/testa-estoque-pdf.ts
import { PDFDocument, PDFFont, rgb, StandardFonts } from 'pdf-lib';

const NAVY = rgb(0x0b / 255, 0x2a / 255, 0x4a / 255);
const AZUL = rgb(0x15 / 255, 0x65 / 255, 0xc0 / 255);
const AZUL_CLARO = rgb(0x2a / 255, 0xb7 / 255, 0xe0 / 255);
const CINZA_TEXTO = rgb(0.35, 0.42, 0.5);
const CINZA_ZEBRA = rgb(0.955, 0.965, 0.975);
const BRANCO = rgb(1, 1, 1);
const QUASE_PRETO = rgb(0.08, 0.12, 0.18);

const A4 = { largura: 595.28, altura: 841.89 };
const MARGEM = 40;

export interface LinhaCodigo {
  descricao: string;
  /** null = o gestor não preencheu (aparece como "—") */
  codigo: string | null;
}

export interface DadosPaginaCodigos {
  /** Nº da NF (cabeçalho da página) */
  numero: string | null;
  fornecedorNome: string;
  linhas: LinhaCodigo[];
  /** Quem preencheu (nome do gestor) e quando (ISO) */
  preenchidoPor: string;
  preenchidoEm: string;
}

/** Helvetica não tem emoji/fora do Latin-1 — limpa pra nunca quebrar. */
function limparTexto(texto: string): string {
  return texto.replace(/[^\x20-\x7E\xA0-\xFF–—‘’“”•€]/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

function ajustarLargura(texto: string, fonte: PDFFont, tamanho: number, larguraMax: number): string {
  if (fonte.widthOfTextAtSize(texto, tamanho) <= larguraMax) return texto;
  let corte = texto;
  while (corte.length > 1 && fonte.widthOfTextAtSize(`${corte}…`, tamanho) > larguraMax) {
    corte = corte.slice(0, -1);
  }
  return `${corte}…`;
}

function dataHoraBr(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const local = new Date(d.getTime() - 3 * 60 * 60 * 1000); // Brasília (UTC-3)
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(local.getUTCDate())}/${p(local.getUTCMonth() + 1)}/${local.getUTCFullYear()} ${p(local.getUTCHours())}:${p(local.getUTCMinutes())}`;
}

/**
 * Carrega o PDF original e devolve uma cópia com a(s) página(s) de códigos no
 * FINAL. Lança se o original não puder ser lido — quem chama decide o
 * fallback (servir o original sem anexo).
 */
export async function anexarPaginaCodigos(
  pdfOriginal: ArrayBuffer,
  dados: DadosPaginaCodigos
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfOriginal, { ignoreEncryption: true });
  const fonte = await doc.embedFont(StandardFonts.Helvetica);
  const negrito = await doc.embedFont(StandardFonts.HelveticaBold);

  const texto = (
    p: ReturnType<typeof doc.addPage>,
    conteudo: string,
    x: number,
    yPos: number,
    opcoes: { fonte?: PDFFont; tamanho?: number; cor?: ReturnType<typeof rgb>; direita?: number } = {}
  ) => {
    const f = opcoes.fonte ?? fonte;
    const t = opcoes.tamanho ?? 10;
    const limpo = limparTexto(conteudo);
    const xFinal = opcoes.direita !== undefined ? opcoes.direita - f.widthOfTextAtSize(limpo, t) : x;
    p.drawText(limpo, { x: xFinal, y: yPos, size: t, font: f, color: opcoes.cor ?? QUASE_PRETO });
  };

  const novaPagina = () => {
    const p = doc.addPage([A4.largura, A4.altura]);
    // Cabeçalho navy fino, no estilo da guia
    p.drawRectangle({ x: 0, y: A4.altura - 64, width: A4.largura, height: 64, color: NAVY });
    p.drawRectangle({ x: 0, y: A4.altura - 68, width: A4.largura, height: 4, color: AZUL_CLARO });
    texto(p, 'CÓDIGOS DE ESTOQUE', MARGEM, A4.altura - 34, { fonte: negrito, tamanho: 16, cor: BRANCO });
    texto(
      p,
      `NF ${dados.numero ?? 'sem número'} · ${dados.fornecedorNome}`,
      MARGEM,
      A4.altura - 51,
      { tamanho: 10, cor: AZUL_CLARO }
    );
    texto(p, 'anexo gerado pelo AutorizaNF', 0, A4.altura - 34, {
      tamanho: 8.5, cor: AZUL_CLARO, direita: A4.largura - MARGEM,
    });
    return p;
  };

  const colunas = {
    numero: MARGEM,
    descricao: MARGEM + 44,
    codigoDireita: A4.largura - MARGEM,
  };
  const larguraDescricao = colunas.codigoDireita - 150 - colunas.descricao;

  const cabecalhoTabela = (p: ReturnType<typeof doc.addPage>, yPos: number): number => {
    p.drawRectangle({ x: MARGEM - 6, y: yPos - 6, width: A4.largura - MARGEM * 2 + 12, height: 22, color: AZUL });
    texto(p, '#', colunas.numero, yPos, { fonte: negrito, tamanho: 9, cor: BRANCO });
    texto(p, 'ITEM', colunas.descricao, yPos, { fonte: negrito, tamanho: 9, cor: BRANCO });
    texto(p, 'CÓDIGO', 0, yPos, { fonte: negrito, tamanho: 9, cor: BRANCO, direita: colunas.codigoDireita });
    return yPos - 26;
  };

  let pagina = novaPagina();
  let y = A4.altura - 100;
  y = cabecalhoTabela(pagina, y);

  const alturaLinha = 22;
  dados.linhas.forEach((linha, indice) => {
    if (y < 80) {
      pagina = novaPagina();
      y = A4.altura - 100;
      y = cabecalhoTabela(pagina, y);
    }
    if (indice % 2 === 1) {
      pagina.drawRectangle({
        x: MARGEM - 6, y: y - 6, width: A4.largura - MARGEM * 2 + 12, height: alturaLinha, color: CINZA_ZEBRA,
      });
    }
    texto(pagina, String(indice + 1), colunas.numero, y, { tamanho: 10, cor: CINZA_TEXTO });
    texto(pagina, ajustarLargura(limparTexto(linha.descricao) || '—', fonte, 10, larguraDescricao), colunas.descricao, y, { tamanho: 10 });
    texto(pagina, linha.codigo ?? '—', 0, y, {
      fonte: linha.codigo ? negrito : fonte,
      tamanho: 11,
      cor: linha.codigo ? NAVY : CINZA_TEXTO,
      direita: colunas.codigoDireita,
    });
    y -= alturaLinha;
  });

  // Rodapé: quem preencheu e quando
  pagina.drawLine({
    start: { x: MARGEM, y: 46 }, end: { x: A4.largura - MARGEM, y: 46 },
    thickness: 0.75, color: rgb(0.85, 0.88, 0.91),
  });
  texto(
    pagina,
    `Códigos preenchidos por ${dados.preenchidoPor} em ${dataHoraBr(dados.preenchidoEm)} (Brasília), na aprovação da nota.`,
    MARGEM,
    32,
    { tamanho: 8.5, cor: CINZA_TEXTO }
  );

  return doc.save();
}
