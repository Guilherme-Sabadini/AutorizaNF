// Valor em reais POR EXTENSO (pt-BR) — usado na Guia de Pagamento.
// Puro e testável: node --experimental-strip-types scripts/testa-extenso.ts

const UNIDADES = [
  '', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove',
  'dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis',
  'dezessete', 'dezoito', 'dezenove',
];
const DEZENAS = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const CENTENAS = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];

// Escalas além do "mil" (que é invariável e não usa "um")
const ESCALAS: { singular: string; plural: string }[] = [
  { singular: 'milhão', plural: 'milhões' },
  { singular: 'bilhão', plural: 'bilhões' },
  { singular: 'trilhão', plural: 'trilhões' },
];

/** 1..999 por extenso ("cem", "cento e um", "vinte e três"…). */
function grupoPorExtenso(n: number): string {
  if (n === 100) return 'cem';
  const partes: string[] = [];
  const c = Math.floor(n / 100);
  const resto = n % 100;
  if (c > 0) partes.push(CENTENAS[c]);
  if (resto > 0) {
    if (resto < 20) {
      partes.push(UNIDADES[resto]);
    } else {
      const d = Math.floor(resto / 10);
      const u = resto % 10;
      partes.push(u > 0 ? `${DEZENAS[d]} e ${UNIDADES[u]}` : DEZENAS[d]);
    }
  }
  return partes.join(' e ');
}

/** Inteiro >= 0 por extenso (até casa dos trilhões). */
export function numeroPorExtenso(n: number): string {
  if (!Number.isInteger(n) || n < 0) throw new Error('numeroPorExtenso: inteiro >= 0');
  if (n === 0) return 'zero';

  // separa em grupos de 3 dígitos, do menor pro maior
  const grupos: number[] = [];
  let resto = n;
  while (resto > 0) {
    grupos.push(resto % 1000);
    resto = Math.floor(resto / 1000);
  }

  const pedacos: string[] = [];
  for (let i = grupos.length - 1; i >= 0; i--) {
    const g = grupos[i];
    if (g === 0) continue;
    if (i === 0) {
      pedacos.push(grupoPorExtenso(g));
    } else if (i === 1) {
      // "mil" não leva "um": 1.000 -> "mil", 2.000 -> "dois mil"
      pedacos.push(g === 1 ? 'mil' : `${grupoPorExtenso(g)} mil`);
    } else {
      const escala = ESCALAS[i - 2];
      pedacos.push(`${grupoPorExtenso(g)} ${g === 1 ? escala.singular : escala.plural}`);
    }
  }

  // Conjunção "e" antes do ÚLTIMO pedaço falado quando o grupo dele é
  // "pequeno" (< 100) ou centena exata: "mil E cem", "dois milhões E
  // quinhentos mil", mas "mil duzentos e trinta e quatro" (sem "e" extra).
  const ultimoGrupoFalado = grupos.find((g) => g > 0) as number;
  const usaE =
    pedacos.length > 1 && (ultimoGrupoFalado < 100 || ultimoGrupoFalado % 100 === 0);
  if (usaE) {
    const final = pedacos.pop() as string;
    return `${pedacos.join(', ')} e ${final}`;
  }
  return pedacos.join(', ').replace(/,([^,]*)$/, '$1');
}

/** Centavos (int) -> "mil duzentos e trinta e quatro reais e cinquenta e seis centavos". */
export function valorPorExtenso(centavos: number): string {
  if (!Number.isInteger(centavos) || centavos < 0) {
    throw new Error('valorPorExtenso: centavos inteiros >= 0');
  }
  const reais = Math.floor(centavos / 100);
  const cents = centavos % 100;

  const partes: string[] = [];
  if (reais > 0) {
    // "de reais" quando o número termina numa escala grande exata:
    // "um milhão DE reais", "dois bilhões DE reais" (mas "um milhão e cem mil reais")
    const terminaEmEscalaExata = reais >= 1_000_000 && reais % 1_000_000 === 0;
    partes.push(
      `${numeroPorExtenso(reais)}${terminaEmEscalaExata ? ' de' : ''} ${reais === 1 ? 'real' : 'reais'}`
    );
  }
  if (cents > 0) {
    partes.push(`${numeroPorExtenso(cents)} ${cents === 1 ? 'centavo' : 'centavos'}`);
  }
  if (partes.length === 0) return 'zero reais';
  return partes.join(' e ');
}
