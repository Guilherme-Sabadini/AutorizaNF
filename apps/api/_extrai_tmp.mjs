import { readFileSync, writeFileSync } from 'node:fs';
import { extractText, getDocumentProxy } from 'unpdf';
const p = process.argv[2];
const bytes = new Uint8Array(readFileSync(p));
const pdf = await getDocumentProxy(bytes.slice(0));
const { totalPages, text } = await extractText(pdf, { mergePages: false });
console.log('PAGINAS:', totalPages);
writeFileSync(p + '.txt', text.map((t,i)=>`\n===== PAGINA ${i+1} =====\n`+t).join('\n'), 'utf8');
console.log('ok ->', p + '.txt');
