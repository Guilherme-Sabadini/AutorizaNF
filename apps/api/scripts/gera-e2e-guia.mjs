// E2E 04/08/2026 — gera os artefatos do teste local do classificador de guias
// e do boleto no lote-pdf. Uso: node scripts/gera-e2e-guia.mjs <pastaSaida>
// Gera:
//   gnre.pdf        — GNRE sintética (texto padronizado + vencimento)
//   email-gnre.eml  — MIME com a GNRE anexada
//   danfe-a.pdf / danfe-b.pdf — "DANFEs" de teste com marcador de texto
//   boleto-a.pdf    — "boleto" de teste com marcador de texto
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const saida = process.argv[2] ?? '.';
mkdirSync(saida, { recursive: true });

async function pdfComTexto(linhas) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let y = 780;
  for (const l of linhas) {
    page.drawText(l, { x: 40, y, size: 12, font });
    y -= 22;
  }
  return Buffer.from(await doc.save());
}

// 1. GNRE sintética
const gnre = await pdfComTexto([
  'GNRE',
  'Guia Nacional de Recolhimento de Tributos Estaduais',
  'UF Favorecida: SP    Receita: 100099 ICMS Subst. Tributaria',
  'Contribuinte: BARBIERI TRANSPORTES S A  CNPJ 07.063.949/0002-60',
  'Vencimento: 15/08/2026',
  'Valor total: R$ 1.234,56',
]);
writeFileSync(join(saida, 'gnre.pdf'), gnre);

// 2. Email MIME com a GNRE
const b64 = gnre.toString('base64').replace(/(.{76})/g, '$1\r\n');
const eml = [
  'From: Guilherme <gerencia@bluetransportes.com.br>',
  'To: boletos@boletosbluetransportes.com',
  'Subject: ENC: GNRE ICMS-ST julho',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="fronteira-e2e"',
  '',
  '--fronteira-e2e',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Segue a GNRE pra pagamento.',
  '',
  '--fronteira-e2e',
  'Content-Type: application/pdf; name="gnre-icms-st.pdf"',
  'Content-Disposition: attachment; filename="gnre-icms-st.pdf"',
  'Content-Transfer-Encoding: base64',
  '',
  b64,
  '--fronteira-e2e--',
  '',
].join('\r\n');
writeFileSync(join(saida, 'email-gnre.eml'), eml);

// 3. DANFEs e boleto de teste pro lote-pdf (marcadores de texto pra conferir a ordem)
writeFileSync(join(saida, 'danfe-a.pdf'), await pdfComTexto(['MARCADOR-DANFE-A']));
writeFileSync(join(saida, 'danfe-b.pdf'), await pdfComTexto(['MARCADOR-DANFE-B']));
writeFileSync(join(saida, 'boleto-a.pdf'), await pdfComTexto(['MARCADOR-BOLETO-A']));

console.log('artefatos gerados em', saida);
