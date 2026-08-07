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

/**
 * O EMITENTE é um posto de combustível?  (decisão do Guilherme 24/07/2026)
 *
 * Nota de POSTO não entra no sistema, mesmo que venha com uma peça/óleo junto
 * (a comprinha de posto costuma ter uma chave, uma palheta, um óleo do lado do
 * combustível — e isso furava o filtro por item). Detecta pela palavra POSTO
 * no nome (pega "AUTO POSTO", "POSTO X", "REDE DE POSTOS"). Usa limite de
 * palavra (\b) pra NÃO pegar "COMPOSTO"/"IMPOSTO".
 *
 * Distribuidora de combustível de ESTOQUE (Vibra, Raízen, Greenchem...) NÃO tem
 * "posto" no nome -> não cai aqui -> segue pela regra de valor (estoque entra).
 */
/**
 * Nomes que TÊM "posto"/"combustível" mas NÃO são posto de combustível.
 *
 * O caso real que ensinou isso: **J F TRUCK POSTO DE MOLAS** — oficina de
 * molas/suspensão, fornecedor de verdade da frota. Derrubar ele por causa da
 * palavra "POSTO" seria trocar um erro por outro pior (nota legítima sumindo).
 * "DISTRIBUIDORA DE COMBUSTÍVEIS" também fica de fora: é compra de estoque a
 * granel, que passa pela regra de VALOR, não pela de posto.
 */
const NAO_E_POSTO = /\b(MOLAS?|BORRACHARIA|MECANICA|RECAUCHUTAGEM|RECAPAGEM|PECAS?|DISTRIBUIDORA|TRANSPORTES?)\b/;

/**
 * O EMITENTE é um posto de combustível?
 *
 * Reconhece POSTO (inclusive "AUTO POSTO", "REDE DE POSTOS") e também
 * COMBUSTÍVEL/COMBUSTÍVEIS no nome — 07/08/2026: "RODOBRAS COMBUSTIVEIS" e
 * "REDE K COMBUSTIVEIS" estavam entrando porque a regra só olhava "POSTO".
 * O `\b` evita "COMPOSTO"/"IMPOSTO", e a lista acima protege quem só tem a
 * palavra no nome sem vender combustível.
 */
export function emitenteEhPosto(emitenteNome: string | null | undefined): boolean {
  if (!emitenteNome) return false;
  const nome = normalizar(emitenteNome);
  if (NAO_E_POSTO.test(nome)) return false;
  return /\bPOSTOS?\b/.test(nome) || /\bCOMBUSTIVE(L|IS)\b/.test(nome);
}

/**
 * A natureza da operação diz que a nota é de CARGA TRANSPORTADA, não compra?
 *
 * A Barbieri é transportadora: o emitente manda a mercadoria e cita a nota
 * dela, mas quem COMPRA é o cliente. Achado em 07/08 com dado real — estavam
 * vivas no sistema notas de R$ 862.446,58 ("7101 VENDA EXPORTACAO"),
 * R$ 732.758,91 ("EXPORTACAO") e R$ 489.886,91 da JBS ("TRANSF. DE PROD. DO
 * ESTABELECIMENTO"). Uma transportadora não compra exportação nem recebe
 * transferência entre estabelecimentos de um frigorífico.
 *
 * Conservador de propósito: só naturezas que NUNCA são compra nossa. "Venda",
 * "remessa para conserto" e afins continuam entrando — na dúvida, entra.
 */
export function naturezaEhCargaTransportada(natureza: string | null | undefined): boolean {
  if (!natureza) return false;
  const n = normalizar(natureza);
  return (
    /\bEXPORTACAO\b/.test(n) ||
    /\bTRANSF(ERENCIA)?\b.*\bESTABELEC/.test(n) ||
    /\bREMESSA\b.*\b(BONIFICACAO|DOACAO|BRINDE|DEMONSTRACAO)\b/.test(n) ||
    /\bARMAZENAMENTO\b/.test(n)
  );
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
 *
 * `emitenteNome` (opcional): se o emitente for um POSTO, a nota é descartada
 * ANTES de olhar os itens — pega a comprinha de posto mesmo quando ela traz uma
 * peça/óleo junto (que fazia a nota escapar por "tem item não-combustível").
 */
export function filtrarNfeCombustivel(itens: ItemFiltro[], emitenteNome?: string | null): ResultadoFiltro {
  // Posto pelo EMITENTE: descarta direto (mesmo com peça/óleo junto).
  if (emitenteEhPosto(emitenteNome)) {
    return { descartar: true, motivo: 'emitente e posto de combustivel', diesel_centavos: 0, arla_centavos: 0 };
  }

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
