// codigo-barras.ts — Code128 subconjunto C (numérico, 2 dígitos por símbolo),
// suficiente pra chave de acesso da NF-e (44 dígitos). Sem dependência: devolve
// o padrão de larguras (string de dígitos, cada um = quantos módulos de
// barra/espaço, começando por BARRA). O desenho fica no danfe-pdf.
//
// Tabela oficial Code128 (ISO/IEC 15417): valores 0..106. Índices 103/104/105
// são Start A/B/C; 106 é o STOP (13 módulos). Cada um dos demais tem 6
// elementos que somam 11 módulos. O teste (testa-danfe) confere essas somas —
// pega qualquer erro de transcrição da tabela.

// prettier-ignore
const CODE128: string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312',
  '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222',
  '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131',
  '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321',
  '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121',
  '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321',
  '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224',
  '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114',
  '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112',
  '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113',
  '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412',
  '211214', '211232', '2331112',
];

/** Tabela exposta só pro teste de integridade (não usar direto). */
export const _CODE128_TABLE = CODE128;

const START_C = 105;
const STOP = 106;

/**
 * Code128-C de uma string com número PAR de dígitos. Devolve o padrão de
 * larguras (concatenação: Start C + pares + dígito verificador + Stop),
 * começando por barra. null se a entrada não for dígitos em quantidade par.
 */
export function code128cPattern(digitos: string): string | null {
  if (!/^\d+$/.test(digitos) || digitos.length % 2 !== 0) return null;

  const valores: number[] = [START_C];
  for (let i = 0; i < digitos.length; i += 2) {
    valores.push(Number(digitos.slice(i, i + 2)));
  }
  // Dígito verificador: (Start + Σ valor_i * posição_i) mod 103; posição 1-based
  // a partir do 1º dado (o Start entra com peso 1, já contado no acumulador).
  let soma = START_C;
  for (let i = 1; i < valores.length; i++) soma += valores[i] * i;
  valores.push(soma % 103);
  valores.push(STOP);

  return valores.map((v) => CODE128[v]).join('');
}
