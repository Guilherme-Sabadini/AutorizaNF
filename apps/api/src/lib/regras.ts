// Motor de regras (Fase 4) — a parte PURA e testável: dado o conjunto de
// regras ativas e os dados de uma nota, qual regra casa primeiro?
//
// Semântica do QUANDO: as condições PREENCHIDAS da regra são combinadas em
// AND; condição nula não conta. Uma regra sem NENHUMA condição nunca casa
// (defensivo — a rota nem deixa criar assim). Valor EXATO tem precedência
// sobre a faixa (a rota garante que são mutuamente exclusivos, mas o motor
// também se defende). Categoria compara case-insensitive; CNPJ pelos 14
// dígitos. Nota sem valor NÃO casa condição de valor; nota sem categoria NÃO
// casa condição de categoria (regra é padrão, não adivinhação).
//
// A aplicação das ações (ENTÃO) fica nas rotas — aqui só a decisão.

export interface Regra {
  id: string;
  nome: string;
  ativa: number;
  prioridade: number;
  quando_cnpj: string | null;
  /** Etapa 6 (0045): palavra-chave que precisa aparecer na DESCRIÇÃO da nota
   *  (itens/serviços + info complementar). Comparação sem acento/caixa. */
  quando_descricao: string | null;
  quando_categoria: string | null;
  quando_valor_min: number | null;
  quando_valor_max: number | null;
  quando_valor_exato: number | null;
  entao_gestor_id: string | null;
  entao_categoria: string | null;
  entao_vencimento_dias: number | null;
  entao_estoque: number;
  entao_auto_aprovar: number;
  entao_auto_teto: number | null;
}

export interface NotaParaRegra {
  /** CNPJ do emitente, SÓ os 14 dígitos (ou null) */
  cnpj14: string | null;
  /** Categoria efetiva da nota antes da regra (ou null) */
  categoria: string | null;
  /** Valor em centavos (ou null) */
  valor: number | null;
  /** Texto da descrição da nota (itens/serviços + info complementar), pro
   *  matching por palavra-chave (Etapa 6). Ausente/vazio nunca casa. */
  descricao?: string | null;
}

/** Normaliza texto pra busca: MAIÚSCULO, sem acento, espaços colapsados —
 *  "Rastreador" = "rastreador" = "RASTREADOR" = "rastreadór". */
export function normalizarTextoBusca(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** true quando a regra tem ao menos uma condição preenchida. */
export function regraTemCondicao(regra: Regra): boolean {
  return (
    regra.quando_cnpj !== null ||
    regra.quando_descricao !== null ||
    regra.quando_categoria !== null ||
    regra.quando_valor_min !== null ||
    regra.quando_valor_max !== null ||
    regra.quando_valor_exato !== null
  );
}

/** Todas as condições preenchidas da regra casam com a nota? */
export function regraCasa(regra: Regra, nota: NotaParaRegra): boolean {
  if (!regraTemCondicao(regra)) return false;

  if (regra.quando_cnpj !== null) {
    if (!nota.cnpj14 || nota.cnpj14 !== regra.quando_cnpj) return false;
  }
  if (regra.quando_descricao !== null) {
    const alvo = normalizarTextoBusca(regra.quando_descricao);
    const texto = nota.descricao ? normalizarTextoBusca(nota.descricao) : '';
    if (!alvo || !texto.includes(alvo)) return false;
  }
  if (regra.quando_categoria !== null) {
    if (!nota.categoria) return false;
    if (nota.categoria.trim().toLowerCase() !== regra.quando_categoria.trim().toLowerCase()) {
      return false;
    }
  }
  if (regra.quando_valor_exato !== null) {
    if (nota.valor === null || nota.valor !== regra.quando_valor_exato) return false;
  } else {
    if (regra.quando_valor_min !== null) {
      if (nota.valor === null || nota.valor < regra.quando_valor_min) return false;
    }
    if (regra.quando_valor_max !== null) {
      if (nota.valor === null || nota.valor > regra.quando_valor_max) return false;
    }
  }
  return true;
}

/**
 * A PRIMEIRA regra ativa que casa, na ordem de prioridade (menor primeiro;
 * empate desempata pelo nome, pra ser determinístico). null se nenhuma casa.
 */
export function escolherRegra(regras: Regra[], nota: NotaParaRegra): Regra | null {
  const ordenadas = [...regras]
    .filter((r) => r.ativa === 1)
    .sort((a, b) => a.prioridade - b.prioridade || a.nome.localeCompare(b.nome));
  for (const regra of ordenadas) {
    if (regraCasa(regra, nota)) return regra;
  }
  return null;
}

/**
 * A nota pode ser AUTO-aprovada por esta regra? Exige (freios 1 e 2):
 *  - a regra pedir auto-aprovação (opt-in por regra);
 *  - TETO DURO definido e valor da nota CONHECIDO e dentro do teto.
 * O kill switch global (freio 4) e as exceções de negócio (fornecedor
 * bloqueado, recusa parecida) são conferidos pela rota — aqui é só a conta.
 */
export function podeAutoAprovar(regra: Regra, valorCentavos: number | null): boolean {
  if (regra.entao_auto_aprovar !== 1) return false;
  if (regra.entao_auto_teto === null || regra.entao_auto_teto <= 0) return false;
  if (valorCentavos === null || valorCentavos <= 0) return false;
  return valorCentavos <= regra.entao_auto_teto;
}
