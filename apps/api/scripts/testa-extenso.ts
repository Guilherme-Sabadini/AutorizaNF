// Testes do valor por extenso (lib/extenso.ts):
//   node --experimental-strip-types scripts/testa-extenso.ts   (na pasta apps/api)
import { numeroPorExtenso, valorPorExtenso } from '../src/lib/extenso.ts';

let passou = 0;
let falhou = 0;

function teste(nome: string, obtido: string, esperado: string) {
  if (obtido === esperado) {
    passou++;
  } else {
    falhou++;
    console.error(`FALHOU: ${nome}\n  esperado: "${esperado}"\n  obtido:   "${obtido}"`);
  }
}

// ---- numeroPorExtenso ----
teste('0', numeroPorExtenso(0), 'zero');
teste('7', numeroPorExtenso(7), 'sete');
teste('15', numeroPorExtenso(15), 'quinze');
teste('23', numeroPorExtenso(23), 'vinte e três');
teste('100', numeroPorExtenso(100), 'cem');
teste('101', numeroPorExtenso(101), 'cento e um');
teste('345', numeroPorExtenso(345), 'trezentos e quarenta e cinco');
teste('1000', numeroPorExtenso(1000), 'mil');
teste('1100', numeroPorExtenso(1100), 'mil e cem');
teste('1034', numeroPorExtenso(1034), 'mil e trinta e quatro');
teste('1234', numeroPorExtenso(1234), 'mil duzentos e trinta e quatro');
teste('2000', numeroPorExtenso(2000), 'dois mil');
teste('200000', numeroPorExtenso(200000), 'duzentos mil');
teste('1000000', numeroPorExtenso(1_000_000), 'um milhão');
teste('2500000', numeroPorExtenso(2_500_000), 'dois milhões e quinhentos mil');
teste('1234567', numeroPorExtenso(1_234_567), 'um milhão, duzentos e trinta e quatro mil quinhentos e sessenta e sete');
teste('1000000000', numeroPorExtenso(1_000_000_000), 'um bilhão');

// ---- valorPorExtenso (centavos) ----
teste('R$ 0,00', valorPorExtenso(0), 'zero reais');
teste('R$ 0,01', valorPorExtenso(1), 'um centavo');
teste('R$ 0,25', valorPorExtenso(25), 'vinte e cinco centavos');
teste('R$ 1,00', valorPorExtenso(100), 'um real');
teste('R$ 2,50', valorPorExtenso(250), 'dois reais e cinquenta centavos');
teste('R$ 100,00', valorPorExtenso(100_00), 'cem reais');
teste('R$ 434,60', valorPorExtenso(434_60), 'quatrocentos e trinta e quatro reais e sessenta centavos');
teste('R$ 1.130,00', valorPorExtenso(1130_00), 'mil cento e trinta reais');
teste('R$ 1.234,56', valorPorExtenso(1234_56), 'mil duzentos e trinta e quatro reais e cinquenta e seis centavos');
teste('R$ 68.000,00 (centavos 6800000)', valorPorExtenso(68_000_00), 'sessenta e oito mil reais');
teste('R$ 1.000.000,00', valorPorExtenso(1_000_000_00), 'um milhão de reais');
teste('R$ 2.000.000,50', valorPorExtenso(2_000_000_50), 'dois milhões de reais e cinquenta centavos');
teste('R$ 1.100.000,00', valorPorExtenso(1_100_000_00), 'um milhão e cem mil reais');

console.log(`\n${passou} passou / ${falhou} falhou`);
if (falhou > 0) process.exit(1);
