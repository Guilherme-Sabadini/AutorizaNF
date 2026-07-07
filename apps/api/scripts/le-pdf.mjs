// Depuração: extrai o texto de um PDF EXATAMENTE como o servidor faz (unpdf)
// e mostra o que a busca de placa enxerga. Uso (da pasta apps/api):
//   node scripts/le-pdf.mjs "C:\caminho\do\arquivo.pdf"
import { readFileSync } from 'node:fs';
import { extractText, getDocumentProxy } from 'unpdf';

const caminho = process.argv[2];
if (!caminho) {
  console.error('Uso: node scripts/le-pdf.mjs <arquivo.pdf>');
  process.exit(1);
}

const bytes = readFileSync(caminho);
const pdf = await getDocumentProxy(new Uint8Array(bytes));
const { text } = await extractText(pdf, { mergePages: true });

console.log('--- TEXTO EXTRAÍDO (como o servidor vê) ---');
console.log(text);
console.log('--- FIM DO TEXTO ---');
console.log(`\nTamanho: ${text.length} caracteres`);

// Mesma regex de src/lib/placa.ts (copiada pra rodar sem strip-types)
const REGEX_NO_TEXTO = /(?<![A-Za-z0-9])([A-Za-z]{3})-?(\d{4})(?![A-Za-z0-9])|(?<![A-Za-z0-9])([A-Za-z]{3})-?(\d)([A-Za-z])(\d{2})(?![A-Za-z0-9])/g;
const achadas = [...text.matchAll(REGEX_NO_TEXTO)].map((m) =>
  (m[1] !== undefined ? `${m[1]}${m[2]}` : `${m[3]}${m[4]}${m[5]}${m[6]}`).toUpperCase()
);
console.log('Placas que a regex acha:', achadas.length > 0 ? achadas : '(nenhuma)');
