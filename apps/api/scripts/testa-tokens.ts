// Testes da trava do "link sempre válido" (lib/tokens.ts) — mesmo padrão do
// testa-cnpj.ts:
//   node --experimental-strip-types scripts/testa-tokens.ts   (na pasta apps/api)
import { normalizarBaseUrl, montarMagicLink } from '../src/lib/tokens.ts';

let passou = 0;
let falhou = 0;

function teste(nome: string, obtido: unknown, esperado: unknown) {
  if (JSON.stringify(obtido) === JSON.stringify(esperado)) {
    passou++;
  } else {
    falhou++;
    console.error(`FALHOU: ${nome}\n  esperado: ${JSON.stringify(esperado)}\n  obtido:   ${JSON.stringify(obtido)}`);
  }
}

// Verifica que a base INVÁLIDA é REJEITADA (joga erro) — é isso que barra o
// envio antes de mandar um link torto pro gestor.
function testeRejeita(nome: string, base: unknown) {
  try {
    normalizarBaseUrl(base as string);
    falhou++;
    console.error(`FALHOU: ${nome}\n  esperado: erro (base rejeitada)\n  obtido:   passou sem erro`);
  } catch {
    passou++;
  }
}

// ---- Bases VÁLIDAS: normaliza e passa ----
teste('https simples passa direto', normalizarBaseUrl('https://autorizanf.pages.dev'), 'https://autorizanf.pages.dev');
teste('barra final é removida', normalizarBaseUrl('https://autorizanf.pages.dev/'), 'https://autorizanf.pages.dev');
teste('várias barras finais removidas', normalizarBaseUrl('https://autorizanf.pages.dev///'), 'https://autorizanf.pages.dev');
teste('espaços nas pontas são aparados', normalizarBaseUrl('  https://autorizanf.pages.dev  '), 'https://autorizanf.pages.dev');
teste('domínio próprio com caminho base', normalizarBaseUrl('https://app.blue.com.br/nf'), 'https://app.blue.com.br/nf');

// ---- Bases INVÁLIDAS: rejeitadas (nunca deixam sair link quebrado) ----
testeRejeita('vazia é rejeitada', '');
testeRejeita('só espaços é rejeitada', '   ');
testeRejeita('null é rejeitada', null);
testeRejeita('undefined é rejeitada', undefined);
testeRejeita('http (sem s) é rejeitada', 'http://autorizanf.pages.dev');
testeRejeita('texto solto é rejeitado', 'autorizanf.pages.dev');
testeRejeita('lixo é rejeitado', 'não é uma url');

// ---- montarMagicLink: junta base + token sem barra dobrada ----
teste(
  'magic link fica /a/<token>',
  montarMagicLink('https://autorizanf.pages.dev', 'AbC123'),
  'https://autorizanf.pages.dev/a/AbC123'
);

console.log(`\n${passou} passou / ${falhou} falhou`);
if (falhou > 0) process.exit(1);
