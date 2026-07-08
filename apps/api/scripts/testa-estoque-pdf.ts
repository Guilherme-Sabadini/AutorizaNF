// Testa a página de Códigos de Estoque anexada ao PDF (lib/estoque-pdf.ts):
// cria um PDF simples de 1 página, anexa os códigos e RELÊ com o unpdf.
//   node --experimental-strip-types scripts/testa-estoque-pdf.ts  (na pasta apps/api)
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { extractText, getDocumentProxy } from 'unpdf';
import { anexarPaginaCodigos } from '../src/lib/estoque-pdf.ts';

let passou = 0;
let falhou = 0;

function contem(nome: string, texto: string, trecho: string) {
  if (texto.includes(trecho)) {
    passou++;
  } else {
    falhou++;
    console.error(`FALHOU: ${nome} — trecho não encontrado: "${trecho}"`);
  }
}

// PDF "original" de mentira (1 página com um texto marcador)
const original = await PDFDocument.create();
const p = original.addPage([595.28, 841.89]);
const fonte = await original.embedFont(StandardFonts.Helvetica);
p.drawText('DOCUMENTO ORIGINAL DA NOTA 46', { x: 60, y: 700, size: 14, font: fonte });
const bytesOriginais = await original.save();

const comAnexo = await anexarPaginaCodigos(bytesOriginais.buffer as ArrayBuffer, {
  numero: '46',
  fornecedorNome: 'THERMO DALLA SERVIÇOS LTDA',
  linhas: [
    { descricao: 'Filtro de ar do motor', codigo: 'FILTRO-AR-889' },
    { descricao: 'Óleo 15W40 (20L) — com emoji que some 🛢️', codigo: '4512' },
    { descricao: 'Mão de obra', codigo: null },
  ],
  preenchidoPor: 'Vinicius',
  preenchidoEm: '2026-07-08T18:30:00.000Z',
});

// Estrutura: original intacto + 1 página nova no fim
const docFinal = await PDFDocument.load(comAnexo);
if (docFinal.getPageCount() === 2) passou++;
else { falhou++; console.error(`FALHOU: esperava 2 páginas, veio ${docFinal.getPageCount()}`); }

const pdf = await getDocumentProxy(new Uint8Array(comAnexo.slice(0)));
const { text } = await extractText(pdf, { mergePages: true });

contem('página original preservada', text, 'DOCUMENTO ORIGINAL DA NOTA 46');
contem('título do anexo', text, 'CÓDIGOS DE ESTOQUE');
contem('cabeçalho com NF e fornecedor', text, 'NF 46 · THERMO DALLA SERVIÇOS LTDA');
contem('código alfanumérico', text, 'FILTRO-AR-889');
contem('código numérico', text, '4512');
contem('item sem código vira traço', text, '—');
contem('descrição', text, 'Filtro de ar do motor');
contem('rodapé: quem preencheu', text, 'preenchidos por Vinicius');
contem('rodapé: quando (Brasília)', text, '08/07/2026 15:30');

console.log(`\n${passou} passou / ${falhou} falhou`);
if (falhou > 0) process.exit(1);
