// Filtro de NF-e de COMBUSTÍVEL (Fatia 2 do NF-e).
//
// Regra do Guilherme (17/07/2026): não quero no sistema as notas de POSTO de
// combustível (gasolina, diesel S10/S500, arla) — são as comprinhas de posto do
// dia a dia. EXCEÇÃO: as compras de ESTOQUE (Vibra, Raízen, Greenchem...), que
// SÃO grandes — essas eu preciso:
//   - nota com DIESEL somando  > R$ 5.500 -> ENTRA
//   - nota com ARLA   somando  > R$ 1.000 -> ENTRA
// Qualquer nota que NÃO seja de combustível (peças, laranja, manutenção, etc.)
// SEMPRE entra. Gasolina nunca é estoque -> sempre descarta (se a nota for só
// combustível). Autocontido/testável: recebe só os itens (descrição + valor).

/** Valor em CENTAVOS: R$ 5.500,00 (limite do diesel de estoque). */
export const LIMITE_DIESEL_CENTAVOS = 550_000;
/** Valor em CENTAVOS: R$ 1.000,00 (limite do arla de estoque). */
export const LIMITE_ARLA_CENTAVOS = 100_000;

export type ItemFiltro = { descricao: string; valor: number | null };

type Tipo = 'diesel' | 'arla' | 'gasolina' | 'outro';

/** Tira acentos e sobe pra maiúsculas — comparação robusta da descrição. */
function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toUpperCase();
}

/** Classifica um item pela descrição. Só os 3 combustíveis nomeados pelo
 *  Guilherme; qualquer outra coisa é 'outro' (não-combustível). */
export function classificarItem(descricao: string): Tipo {
  const d = normalizar(descricao);
  if (d.includes('ARLA')) return 'arla';
  if (d.includes('DIESEL')) return 'diesel';
  if (d.includes('GASOLINA')) return 'gasolina';
  return 'outro';
}

export type ResultadoFiltro = {
  /** true = descartar (não entra no sistema) */
  descartar: boolean;
  /** motivo curto pra log/auditoria */
  motivo: string;
  diesel_centavos: number;
  arla_centavos: number;
};

/**
 * Decide se uma NF-e deve ser DESCARTADA pelo filtro de combustível.
 *
 * - Tem QUALQUER item não-combustível -> NÃO descarta (entra). Nota mista/peças
 *   nunca é tratada como "posto".
 * - Só combustível: entra apenas se o diesel somar > R$5.500 OU o arla somar
 *   > R$1.000 (compra de estoque). Senão (posto/gasolina) -> descarta.
 *
 * Conservador com dinheiro: na dúvida (sem itens legíveis), NÃO descarta.
 */
export function filtrarNfeCombustivel(itens: ItemFiltro[]): ResultadoFiltro {
  if (!itens || itens.length === 0) {
    return { descartar: false, motivo: 'sem itens (mantida por seguranca)', diesel_centavos: 0, arla_centavos: 0 };
  }

  let temOutro = false;
  let diesel = 0;
  let arla = 0;
  for (const item of itens) {
    const tipo = classificarItem(item.descricao ?? '');
    const v = item.valor ?? 0;
    if (tipo === 'outro') temOutro = true;
    else if (tipo === 'diesel') diesel += v;
    else if (tipo === 'arla') arla += v;
    // gasolina: não soma em nada (nunca é exceção); só conta como combustível.
  }

  // Tem item que não é combustível -> é nota "de verdade", entra sempre.
  if (temOutro) {
    return { descartar: false, motivo: 'tem item nao-combustivel', diesel_centavos: diesel, arla_centavos: arla };
  }

  // Nota só de combustível: entra apenas se for compra de estoque (acima do limite).
  const eEstoque = diesel > LIMITE_DIESEL_CENTAVOS || arla > LIMITE_ARLA_CENTAVOS;
  if (eEstoque) {
    return { descartar: false, motivo: 'combustivel de estoque (acima do limite)', diesel_centavos: diesel, arla_centavos: arla };
  }
  return { descartar: true, motivo: 'combustivel de posto (abaixo do limite)', diesel_centavos: diesel, arla_centavos: arla };
}
