// Comparação de senha em tempo constante (seção 11 da especificação: evitar
// que diferenças de tempo de resposta ajudem a adivinhar a senha caractere a
// caractere). Sempre percorre os dois valores inteiros antes de decidir.
export function compararEmTempoConstante(a: string, b: string): boolean {
  const bufA = new TextEncoder().encode(a);
  const bufB = new TextEncoder().encode(b);
  const tamanho = Math.max(bufA.length, bufB.length, 1);

  let diferenca = bufA.length ^ bufB.length;
  for (let i = 0; i < tamanho; i++) {
    diferenca |= (bufA[i] ?? 0) ^ (bufB[i] ?? 0);
  }
  return diferenca === 0;
}
