// Lei de Benford (Fatia 6 do Custo 2.0) — o 1º dígito de valores "naturais"
// (não inventados) segue uma distribuição conhecida: 1 aparece ~30% das vezes,
// 9 só ~4,6%. Quando os valores de um fornecedor FOGEM muito dessa curva, pode
// ser sinal de valores fabricados/arredondados/repetidos — vale UMA conferência.
// O sistema só APONTA (regra da casa); Benford é indício, nunca prova.
//
// Puro e testável: recebe só os números. Nunca lança.

/** Frequência esperada do 1º dígito d (1..9) pela Lei de Benford. */
export function benfordEsperado(d: number): number {
  return Math.log10(1 + 1 / d);
}

/** 1º dígito significativo de um número (|valor|), ignorando zeros à esquerda. */
export function primeiroDigito(valor: number): number | null {
  const v = Math.abs(valor);
  if (!Number.isFinite(v) || v <= 0) return null;
  let n = v;
  while (n >= 10) n /= 10;
  while (n < 1) n *= 10;
  const d = Math.floor(n);
  return d >= 1 && d <= 9 ? d : null;
}

export interface FaixaBenford {
  digito: number;
  esperado_pct: number;
  observado_pct: number;
  contagem: number;
}

export type NivelBenford = 'conforme' | 'aceitavel' | 'marginal' | 'fora';

export interface ResultadoBenford {
  total: number;
  distribuicao: FaixaBenford[];
  /** Desvio médio absoluto (MAD) entre observado e esperado — 0 = perfeito. */
  mad: number;
  nivel: NivelBenford;
  /** true quando o desvio é "fora" (nonconformity de Nigrini) e há amostra. */
  suspeito: boolean;
}

/** Amostra mínima pra Benford dizer algo (abaixo disso é ruído). */
export const MIN_AMOSTRA_BENFORD = 50;

// Cortes de MAD do 1º dígito (Nigrini): <0.006 conforme, <0.012 aceitável,
// <0.015 marginal, senão fora.
const CORTE_ACEITAVEL = 0.006;
const CORTE_MARGINAL = 0.012;
const CORTE_FORA = 0.015;

/**
 * Analisa a distribuição do 1º dígito de uma lista de valores contra Benford.
 * Devolve null quando a amostra é pequena demais (< MIN_AMOSTRA_BENFORD) — não
 * acusar no escuro. `nivel`/`suspeito` só têm peso com amostra grande.
 */
export function analisarBenford(
  valores: number[],
  opts?: { minAmostra?: number }
): ResultadoBenford | null {
  const min = opts?.minAmostra ?? MIN_AMOSTRA_BENFORD;
  const digitos = valores.map(primeiroDigito).filter((d): d is number => d != null);
  const total = digitos.length;
  if (total < min) return null;

  const cont = new Array(10).fill(0) as number[];
  for (const d of digitos) cont[d] += 1;

  let somaDesvio = 0;
  const distribuicao: FaixaBenford[] = [];
  for (let d = 1; d <= 9; d++) {
    const esperado = benfordEsperado(d);
    const observado = cont[d] / total;
    somaDesvio += Math.abs(observado - esperado);
    distribuicao.push({
      digito: d,
      esperado_pct: Math.round(esperado * 1000) / 10,
      observado_pct: Math.round(observado * 1000) / 10,
      contagem: cont[d],
    });
  }

  const mad = somaDesvio / 9;
  const nivel: NivelBenford =
    mad < CORTE_ACEITAVEL ? 'conforme' : mad < CORTE_MARGINAL ? 'aceitavel' : mad < CORTE_FORA ? 'marginal' : 'fora';

  return {
    total,
    distribuicao,
    mad: Math.round(mad * 10000) / 10000,
    nivel,
    suspeito: nivel === 'fora',
  };
}
