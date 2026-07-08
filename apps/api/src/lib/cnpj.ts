// Normalização e validação de CNPJ — ÚNICO lugar do código que sabe o que é
// um CNPJ válido. Antes disso cada rota tinha sua própria limpeza (e a NFS-e
// digitada à mão gravava CNPJ pontuado, quebrando o score de fornecedor e a
// mediana histórica, que comparam por igualdade).
//
// Formato canônico: 14 caracteres SEM pontuação, maiúsculos. Aceita também o
// CNPJ ALFANUMÉRICO (12 posições alfanuméricas + 2 dígitos verificadores),
// que começou a ser emitido pela Receita em julho/2026 — o cálculo do DV usa
// valor ASCII - 48, que pra dígitos é idêntico à regra clássica.

/**
 * Remove pontuação/espaços e devolve o CNPJ canônico (14 chars maiúsculos),
 * ou null se o que sobrar não tiver o FORMATO de CNPJ (12 alfanuméricos +
 * 2 dígitos). NÃO confere o dígito verificador — pra isso use cnpjValido().
 * Use esta nos caminhos internos (busca, comparação, dados vindos de parse).
 */
export function normalizarCnpj(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const limpo = valor.toUpperCase().replace(/[.\-/\s]/g, '');
  return /^[A-Z0-9]{12}\d{2}$/.test(limpo) ? limpo : null;
}

/**
 * Confere o dígito verificador (módulo 11 sobre ASCII - 48 — vale pro CNPJ
 * numérico clássico e pro alfanumérico). Recebe o CNPJ JÁ canônico (14 chars).
 * Use esta pra validar ENTRADA MANUAL (formulários) — dados que vêm da chave
 * de acesso do XML não precisam (a própria chave já tem DV).
 */
export function cnpjValido(cnpj14: string): boolean {
  if (!/^[A-Z0-9]{12}\d{2}$/.test(cnpj14)) return false;
  // Todos os caracteres iguais (000..., 111...) passa no módulo 11 mas não existe
  if (/^(.)\1{13}$/.test(cnpj14)) return false;

  const valores = [...cnpj14].map((c) => c.charCodeAt(0) - 48);
  const dv = (quantidade: number): number => {
    let peso = 2;
    let soma = 0;
    for (let i = quantidade - 1; i >= 0; i--) {
      soma += valores[i] * peso;
      peso = peso === 9 ? 2 : peso + 1;
    }
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  };

  return dv(12) === valores[12] && dv(13) === valores[13];
}

/**
 * Atalho pros formulários: normaliza E valida o DV numa chamada.
 * Devolve o canônico ou null (formato errado OU dígito verificador errado).
 */
export function normalizarCnpjValido(valor: unknown): string | null {
  const canonico = normalizarCnpj(valor);
  if (!canonico || !cnpjValido(canonico)) return null;
  return canonico;
}
