// Testes da Lei de Benford (lib/benford.ts) — cálculo puro.
//   node --experimental-strip-types scripts/testa-benford.ts   (na pasta apps/api)
import {
  analisarBenford,
  benfordEsperado,
  primeiroDigito,
  MIN_AMOSTRA_BENFORD,
} from '../src/lib/benford.ts';

let passou = 0;
let falhou = 0;
function teste(nome: string, cond: boolean, extra = '') {
  if (cond) {
    passou++;
  } else {
    falhou++;
    console.error(`FALHOU: ${nome} ${extra}`);
  }
}

// ---- primeiroDigito ----
teste('1º dígito de 985500 = 9', primeiroDigito(985500) === 9);
teste('1º dígito de 1234 = 1', primeiroDigito(1234) === 1);
teste('1º dígito de 0,0034 = 3', primeiroDigito(0.0034) === 3);
teste('1º dígito de negativo usa o módulo', primeiroDigito(-742) === 7);
teste('1º dígito de 0 é null', primeiroDigito(0) === null);

// ---- esperado de Benford ----
teste('esperado do 1 ~30,1%', Math.round(benfordEsperado(1) * 1000) / 10 === 30.1);
teste('esperado do 9 ~4,6%', Math.round(benfordEsperado(9) * 1000) / 10 === 4.6);

// ---- amostra pequena não acusa ----
teste('amostra pequena devolve null', analisarBenford([1, 2, 3, 4, 5]) === null);

// ---- distribuição Benford perfeita = conforme ----
{
  // Monta uma amostra que segue Benford (proporcional ao esperado × 1000).
  const valores: number[] = [];
  for (let d = 1; d <= 9; d++) {
    const n = Math.round(benfordEsperado(d) * 1000);
    for (let i = 0; i < n; i++) valores.push(d * 1000 + i); // 1º dígito = d (n < 1000)
  }
  const r = analisarBenford(valores);
  teste('Benford perfeita: não é null', r !== null);
  teste('Benford perfeita: nível conforme', r?.nivel === 'conforme', String(r?.nivel));
  teste('Benford perfeita: não suspeito', r?.suspeito === false);
  teste('Benford perfeita: MAD baixo', (r?.mad ?? 1) < 0.006, String(r?.mad));
  teste('Benford: soma das contagens = total', (r?.distribuicao.reduce((s, f) => s + f.contagem, 0) ?? 0) === r?.total);
}

// ---- distribuição fabricada (tudo começando com 9) = fora/suspeito ----
{
  const valores = Array.from({ length: MIN_AMOSTRA_BENFORD + 10 }, (_, i) => 900 + i);
  const r = analisarBenford(valores);
  teste('Tudo dígito 9: nível fora', r?.nivel === 'fora', String(r?.nivel));
  teste('Tudo dígito 9: suspeito', r?.suspeito === true);
  teste('Tudo dígito 9: MAD alto', (r?.mad ?? 0) > 0.015, String(r?.mad));
}

console.log(`\n${passou} passou / ${falhou} falhou`);
if (falhou > 0) process.exit(1);
