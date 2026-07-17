// Testa a geração da Guia de Pagamento (lib/guia-pdf.ts): gera um PDF de
// exemplo, salva em guia-exemplo.pdf (pra inspeção visual) e CONFERE o
// conteúdo extraindo o texto de volta com o unpdf (o mesmo leitor do servidor).
//   node --experimental-strip-types scripts/testa-guia.ts   (na pasta apps/api)
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractText, getDocumentProxy } from 'unpdf';
import { gerarPdfGuia } from '../src/lib/guia-pdf.ts';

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

const bytes = await gerarPdfGuia({
  numero: 'GP-2026-0001',
  fornecedorNome: 'THERMO DALLA SERVIÇOS LTDA',
  fornecedorCnpj: '51726825000129',
  fornecedorUf: 'SC',
  vencimento: '2026-07-15',
  notas: [
    { numero: '41', data_emissao: '2026-07-01', descricao: 'Manutenção do veículo RLP7I69 — troca de óleo', valor: 68000 },
    { numero: '43', data_emissao: '2026-07-02', descricao: 'Inspeção técnica: RYY1B48; SXB6D81 (emoji some: 🚚)', valor: 113000 },
    { numero: '44', data_emissao: '2026-07-03', descricao: null, valor: 25000 },
  ],
  valorTotal: 206000,
  pix: { tipo: 'cnpj', chave: '51726825000129' },
  banco: {
    nome: 'Banco do Brasil',
    agencia: '1234-5',
    conta: '67890-1',
    tipo_conta: 'corrente',
    favorecido_nome: 'Thermo Dalla Serviços Ltda',
    favorecido_doc: '51.726.825/0001-29',
  },
  geradaEm: '2026-07-08T18:30:00.000Z',
});

// PDF válido? (%PDF no início e tamanho plausível)
const cabecalho = String.fromCharCode(...bytes.slice(0, 5));
if (cabecalho === '%PDF-') passou++;
else { falhou++; console.error(`FALHOU: cabeçalho do PDF ("${cabecalho}")`); }
if (bytes.length > 20_000) passou++;
else { falhou++; console.error(`FALHOU: PDF pequeno demais (${bytes.length} bytes — o logo entrou?)`); }

// Pasta temporária do sistema — nunca suja a raiz do projeto (o arquivo antes
// vinha parar em apps/api/guia-exemplo.pdf e sobrava como untracked no git).
const caminhoPdf = join(tmpdir(), 'autorizanf-guia-exemplo.pdf');
writeFileSync(caminhoPdf, bytes);

// Lê o texto de volta (cópia — o pdf.js detacha o buffer)
const pdf = await getDocumentProxy(new Uint8Array(bytes.slice(0)));
const { text } = await extractText(pdf, { mergePages: true });

contem('título', text, 'GUIA DE PAGAMENTO');
contem('número da guia', text, 'GP-2026-0001');
contem('fornecedor', text, 'THERMO DALLA SERVIÇOS LTDA');
contem('CNPJ formatado', text, '51.726.825/0001-29');
contem('UF', text, 'SC');
contem('vencimento', text, '15/07/2026');
contem('valor total', text, 'R$ 2.060,00');
contem('extenso', text, 'dois mil e sessenta reais');
contem('nota 41', text, '41');
contem('descrição com placa', text, 'RLP7I69');
contem('valor da nota 43', text, 'R$ 1.130,00');
contem('nota sem descrição vira traço', text, '—');
contem('bloco de pagamento', text, 'DADOS PARA PAGAMENTO');
contem('chave pix', text, '51.726.825/0001-29');
contem('banco', text, 'Banco do Brasil');
contem('agência/conta', text, '1234-5 / 67890-1');
contem('favorecido', text, 'Thermo Dalla');
contem('rodapé', text, 'painel AutorizaNF');
contem('hora de Brasília no rodapé', text, '08/07/2026 15:30');
contem('paginação', text, 'página 1 de 1');

console.log(`\n${passou} passou / ${falhou} falhou (PDF salvo em ${caminhoPdf})`);
if (falhou > 0) process.exit(1);
