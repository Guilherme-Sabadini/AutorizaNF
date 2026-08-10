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

/**
 * O nome extraído do emitente é CONFIÁVEL? (08/08/2026 — o incidente do diesel)
 *
 * A leitura de PDF tinha duas fontes de nome: a IA (boa) e, quando ela falha,
 * um regex que pega o texto ao redor do CNPJ (ruim). Quando o crédito da
 * Anthropic acabou, o regex passou a gravar PEDAÇO de endereço
 * ("UZA, 0 - LOTE 76 BAIRRO/DISTRITO"), pedaço do cabeçalho do DANFE
 * ("iar da Nota Fiscal Eletrônica NOME") e até o DESTINATÁRIO. Como o filtro de
 * posto decide pelo NOME, ele ficou cego e a nota de diesel entrou.
 *
 * Esta função é a trava: nome que cheira a lixo NUNCA é gravado. Melhor a nota
 * ficar esperando o nome certo do que entrar com nome errado — nome errado
 * contamina o cadastro do fornecedor, a busca, o agrupamento e os filtros.
 */
const LIXO_DE_DANFE =
  /\b(BAIRRO|DISTRITO|MUNICIPIO|LOTE|QUADRA|RODOVIA|AVENIDA|RUA|CEP|INSCRICAO|ESTADUAL|NOTA FISCAL|ELETRONICA|DANFE|RAZAO SOCIAL|NATUREZA|DESTINATARIO|REMETENTE|EMITENTE|PROTOCOLO|CHAVE DE ACESSO|SAIDA|ENTRADA|FOLHA|SERIE)\b/;

export function nomeEmitenteConfiavel(nome: string | null | undefined): boolean {
  if (!nome) return false;
  const cru = nome.trim();
  // Fragmento cortado no meio costuma começar em minúscula ("iar da Nota...").
  if (/^[a-z]/.test(cru)) return false;
  if (cru.length < 4 || cru.length > 120) return false;
  const n = normalizar(cru);
  // Nome de empresa não é rótulo de formulário nem endereço.
  if (LIXO_DE_DANFE.test(n)) return false;
  // ⚠️ A NOSSA empresa NUNCA é o emitente de uma compra (10/08, 2º round do
  // incidente): com a IA fora do ar, o regex de emergência pegava o
  // "DEST/REME: BARBIERI TRANSPORTES S/A" do canhoto do DANFE como nome do
  // EMITENTE — e "BARBIERI TRANSPORTES" passa em toda peneira porque parece
  // nome legítimo (e tem "TRANSPORTES", o veto do filtro de posto). Resultado
  // real: 7 comprinhas de POSTO entraram com nome "Barbieri" e o filtro de
  // combustível cego. Nome nosso como emitente = extração errada, sempre.
  if (/\bBARBIERI\b/.test(n) || /\bBLUE\s*TRANSPORTES?\b/.test(n)) return false;
  // Precisa ter letra de verdade; "0 - 76/12" não é nome.
  const letras = (n.match(/[A-Z]/g) ?? []).length;
  if (letras < 4) return false;
  if (letras / n.length < 0.5) return false;
  return true;
}

/**
 * O TEXTO INTEIRO do PDF diz que isso é um posto de combustível?
 *
 * Segunda rede, deliberadamente independente do nome extraído e da IA: mesmo
 * que a extração do nome falhe, o texto do DANFE continua trazendo o cabeçalho
 * do emitente e a descrição dos produtos. Exige as DUAS provas juntas
 * (marca de posto + produto de combustível) pra não derrubar fornecedor de
 * verdade que só tem a palavra no nome ou no endereço.
 */
export function textoIndicaPostoDeCombustivel(texto: string | null | undefined): boolean {
  if (!texto) return false;
  const t = normalizar(texto);
  // ⚠️ AQUI NÃO se usa o veto NAO_E_POSTO: ele existe pra NOMES; no texto
  // INTEIRO a palavra "TRANSPORTES" aparece SEMPRE (a Barbieri é o
  // destinatário de todo documento) — o veto anularia a função exatamente nos
  // PDFs do incidente (provado com os DANFEs reais da Rede Marajó). A proteção
  // da oficina "POSTO DE MOLAS" vira lookahead na própria palavra.
  //
  // 10/08 (2º round): além do nome, a ASSINATURA DE BOMBA — os cupons de
  // posto (Linx AutoSystem etc.) trazem coluna "CÓD. ANP" e campos
  // nBico/nBomba/vEncIni que NENHUM outro documento tem. Foi o que pegou o
  // "W L VISANI LTDA" (posto de estrada SEM a palavra posto/combustível no
  // nome) vendendo arla na bomba.
  const marcaDePosto =
    /\bAUTO ?POSTOS?\b/.test(t) ||
    /\bREDE DE POSTOS?\b/.test(t) ||
    /\bPOSTOS?\b(?!\s+DE\s+(MOLAS?|SERVICOS?))/.test(t) ||
    /\bCOMBUSTIVE(L|IS)\b/.test(t) ||
    /\bCOD\.? ?ANP\b/.test(t) ||
    /\bN ?BICO\b|\bN ?BOMBA\b|\bVENCINI\b/.test(t.replace(/[^A-Z0-9 ]/g, ''));
  if (!marcaDePosto) return false;
  // Produto por PALAVRA-CHAVE ampla (10/08): "DIESEL ORIGINAL IPIRANGA" não
  // casava com "OLEO DIESEL"/"DIESEL S10" e a comprinha de posto entrava. Com
  // a marca de posto exigida JUNTO, a palavra solta é segura — nota de peças
  // que cita "filtro diesel" não tem marca de posto nem coluna ANP.
  const produto =
    /\bDIESEL\b/.test(t) ||
    /\bARLA\b/.test(t) ||
    /\bGASOLINA\b/.test(t) ||
    /\bETANOL\b/.test(t);
  return produto;
}

/**
 * O PDF é uma NF-e de CARGA TRANSPORTADA (a Barbieri é só a TRANSPORTADORA)?
 * (10/08/2026 — o furo que pôs a JBS de R$ 298 mil na fila do gestor.)
 *
 * O caminho do XML barra carga pelo DESTINATÁRIO (dest/CNPJ fora da raiz do
 * grupo); o caminho do PDF não tinha como — e a trava "é nosso"
 * (ehPagadorBarbieri) PASSA em todo DANFE de carga, porque a Barbieri está
 * impressa no quadro TRANSPORTADOR. Regra, provada com os PDFs reais:
 *
 *   - Todo DANFE tem o marcador de destinatário ("DESTINATÁRIO / REMETENTE"
 *     no corpo e/ou "DEST/REME:" no canhoto).
 *   - Numa COMPRA nossa, o nosso CNPJ (raiz 07063949) ou o nosso nome aparece
 *     LOGO DEPOIS de um desses marcadores (é o campo do destinatário).
 *   - Numa CARGA, depois dos marcadores vem o CLIENTE — o nosso CNPJ só
 *     aparece longe, no quadro do transportador.
 *
 * Só acusa carga com as TRÊS provas juntas: (1) existe marcador de
 * destinatário, (2) nenhum nosso perto de marcador nenhum, (3) existe um
 * TERCEIRO CNPJ válido no documento (nem nosso, nem da raiz do emitente) —
 * o cliente. Na dúvida, NÃO acusa (falso negativo é preferível a derrubar
 * compra legítima; quem acusar errado fica na área Boletos, recuperável).
 */
export function pdfIndicaCargaTransportada(
  texto: string | null | undefined,
  emitenteCnpj: string | null | undefined,
  opts?: {
    /** raiz do CNPJ do grupo (default Barbieri) */
    raizPropria?: string;
    /** valida DV do CNPJ — injetado pra manter este módulo autocontido */
    cnpjValido?: (bruto: string) => string | null;
  }
): boolean {
  if (!texto) return false;
  const raiz = opts?.raizPropria ?? '07063949';
  const t = normalizar(texto);

  // (1) marcadores de destinatário — sem eles não é DANFE, não opina.
  // "DE\s?ST" porque o canhoto real sai "DE ST/REME:" (espaço no meio) em
  // alguns emissores — visto no PDF do Posto Sol da Dutra.
  const marcadores = [...t.matchAll(/DE\s?ST\s?\/?\s?REME|DESTINATARIO/g)];
  if (marcadores.length === 0) return false;

  // (2) nosso CNPJ/nome PERTO de algum marcador = compra confirmada
  const JANELA = 320;
  for (const m of marcadores) {
    const trecho = t.slice(m.index ?? 0, (m.index ?? 0) + JANELA);
    if (trecho.replace(/\D/g, '').includes(raiz)) return false;
    if (/\bBARBIERI\b/.test(trecho) || /\bBLUE\s*TRANSPORTES?\b/.test(trecho)) return false;
  }

  // O nosso CNPJ precisa existir em ALGUM lugar (é o que fez o doc passar na
  // trava "é nosso" — como transportador); sem ele, o doc nem é nosso assunto.
  if (!t.replace(/\D/g, '').includes(raiz)) return false;

  // (3) um TERCEIRO CNPJ válido (o cliente) — nem nosso, nem da raiz do emitente
  const emitenteRaiz = (emitenteCnpj ?? '').replace(/\D/g, '').slice(0, 8) || null;
  const achados = texto.match(/(?<!\d)\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)/g) ?? [];
  for (const bruto of achados) {
    const c = opts?.cnpjValido ? opts.cnpjValido(bruto) : bruto.replace(/\D/g, '');
    if (!c) continue;
    const r = c.slice(0, 8);
    if (r === raiz) continue;
    if (emitenteRaiz && r === emitenteRaiz) continue;
    return true;
  }
  return false;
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
