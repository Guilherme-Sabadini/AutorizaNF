// Roda TODAS as suítes de teste da API em sequência e falha (exit 1) se
// QUALQUER uma falhar. É o "npm test" da API — um comando único pra CI/pre-deploy.
//   npm test            (na pasta apps/api)
//   node scripts/testa-tudo.mjs
//
// Cada suíte roda em processo próprio (isolada) com o mesmo runtime documentado
// no CLAUDE.md (node --experimental-strip-types). A flag --disable-warning só
// silencia o aviso cosmético de "package.json sem type: module" pra deixar o
// resumo de cada suíte legível.
import { spawnSync } from 'node:child_process';

const suites = [
  'testa-parser',
  'testa-metricas',
  'testa-avisos',
  'testa-cnpj',
  'testa-regras',
  'testa-estoque-pdf',
  'testa-extenso',
  'testa-guia',
  'testa-usuarios',
  'testa-tokens',
  'testa-danfe',
  'testa-danfse',
  'testa-nfse-nacional',
  'testa-filtro-nfe',
  'testa-olho',
  'testa-custo',
  'testa-benford',
  'testa-canonico',
  'testa-dfe',
  'testa-boleto',
  'testa-classificador',
  'testa-categoria-fornecedor',
  'testa-orcamento',
];

const falhas = [];
for (const suite of suites) {
  console.log(`\n======== ${suite} ========`);
  const r = spawnSync(
    process.execPath,
    [
      '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
      '--experimental-strip-types',
      `scripts/${suite}.ts`,
    ],
    { stdio: 'inherit' }
  );
  // status null = o processo foi morto por sinal (ou nem rodou) — conta como falha
  if (r.status !== 0) falhas.push(suite);
}

console.log('\n========================================');
if (falhas.length > 0) {
  console.error(`FALHARAM ${falhas.length}/${suites.length}: ${falhas.join(', ')}`);
  process.exit(1);
}
console.log(`Todas as ${suites.length} suites passaram.`);
