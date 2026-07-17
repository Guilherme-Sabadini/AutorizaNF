// Paginação server-side das listas (Fase 1). Helper único usado pelas rotas de
// notas, fornecedores e avisos pra ler os parâmetros com um padrão sensato e um
// teto de segurança, e pra montar o bloco `paginacao` do contrato.
//
// Regra de compatibilidade: se o cliente NÃO manda `pagina`/`por_pagina`,
// `paginado` é false e a rota mantém o comportamento antigo (traz tudo / o
// limite fixo que já existia). Só quem pede paginação recebe LIMIT/OFFSET.

export const POR_PAGINA_PADRAO = 50;
export const POR_PAGINA_MAX = 100;

export type Paginacao = {
  /** true = o cliente pediu paginação (passou pagina e/ou por_pagina) */
  paginado: boolean;
  /** 1-based, sempre >= 1 */
  pagina: number;
  /** 1..POR_PAGINA_MAX */
  porPagina: number;
  /** (pagina - 1) * porPagina */
  offset: number;
};

/** Converte só dígitos num inteiro; devolve null se não for um número válido. */
function inteiroOuNull(valor: string | undefined): number | null {
  if (valor === undefined) return null;
  const n = Number.parseInt(valor, 10);
  return Number.isFinite(n) ? n : null;
}

export function lerPaginacao(
  paginaQ: string | undefined,
  porPaginaQ: string | undefined,
  padrao = POR_PAGINA_PADRAO
): Paginacao {
  const paginado = paginaQ !== undefined || porPaginaQ !== undefined;

  const porBruto = inteiroOuNull(porPaginaQ);
  const porPagina =
    porBruto === null ? padrao : Math.min(POR_PAGINA_MAX, Math.max(1, porBruto));

  const pagBruto = inteiroOuNull(paginaQ);
  const pagina = pagBruto === null ? 1 : Math.max(1, pagBruto);

  return { paginado, pagina, porPagina, offset: (pagina - 1) * porPagina };
}

/** Bloco `paginacao` do contrato pro front montar o paginador. */
export function respostaPaginacao(pagina: number, porPagina: number, total: number) {
  return {
    pagina,
    por_pagina: porPagina,
    total,
    total_paginas: Math.max(1, Math.ceil(total / porPagina)),
  };
}

/** Bloco `paginacao` quando o cliente NÃO paginou: tudo numa página só. */
export function paginacaoTudoNumaPagina(total: number) {
  return { pagina: 1, por_pagina: Math.max(total, 1), total, total_paginas: 1 };
}
