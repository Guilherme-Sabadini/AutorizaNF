// Motor de MOVIMENTO DE PREÇO — o coração do controle de custo do "O Olho".
//
// Foco no que o Guilherme pediu: "valores mudando, análise". Recebe a SÉRIE de
// preço unitário de UM produto (mesmo código/descrição de um fornecedor ao longo
// do tempo) e enxerga o que uma nota isolada esconde:
//   - variação do preço atual vs o que era normal (baseline)
//   - DEGRAU × PICO: o preço subiu de vez (degrau — encarece TODO mês, compõe)
//     ou foi um susto pontual (pico — pagou uma vez)? Essa é a distinção que
//     ninguém vê no meio de 40 notas e que mais custa caro no ano.
//   - tendência geral (subindo/caindo/estável)
// E compara o MESMO produto ENTRE fornecedores (onde está o dinheiro na mesa).
//
// Cálculo PURO, sem banco (padrão de score-fornecedor.ts / olho.ts) — a rota
// monta a série a partir da nota_itens e chama aqui; testa-custo.ts cobre tudo.
//
// UNIDADE: `preco` é o preço por unidade em CENTAVOS (ex.: R$ 6,10/L = 610).
// A rota deriva de nota_itens: preco = valor_total * 10000 / quantidade_e4.
// Pode ser fracionário (é uma razão derivada, não dinheiro guardado) — nunca é
// persistido como este número; o que se guarda continua inteiro (centavos).

/** Um preço observado numa data (série temporal de um produto). */
export interface PontoPreco {
  /** ISO ou AAAA-MM-DD — quando essa nota entrou. */
  data: string;
  /** Preço por unidade em centavos (pode ser fracionário). */
  preco: number;
}

export type Tendencia = 'subindo' | 'caindo' | 'estavel';
export type ClassePreco = 'estavel' | 'pico' | 'degrau';

export interface AnalisePreco {
  /** Preço do ponto mais recente (centavos/unidade). */
  atual: number;
  /** Referência: mediana dos pontos anteriores. */
  baseline: number;
  /** (atual/baseline − 1) × 100, arredondado. Positivo = mais caro. */
  variacao_pct: number;
  /** Direção geral da série. */
  tendencia: Tendencia;
  /** O que é o movimento mais recente: estável, pico (isolado) ou degrau (ficou). */
  classificacao: ClassePreco;
  /** Só no degrau: quanto por unidade (centavos) o preço subiu e virou o novo normal. */
  degrau_por_unidade: number | null;
}

// Quanto de variação já conta como movimento de verdade (abaixo é ruído).
const LIMIAR_PCT = 8;

/**
 * Preço por unidade em CENTAVOS a partir do que a nota_itens guarda. Usa o
 * EFETIVO (valor_total ÷ quantidade) — o que você realmente pagou por unidade,
 * já com descontos da linha; cai pro valor unitário declarado (vUnCom) quando
 * não há quantidade. Devolve null quando não dá pra calcular.
 *   valor_total       = centavos (vProd)
 *   quantidade_e4     = qCom × 10.000
 *   valor_unitario_e6 = vUnCom × 1.000.000
 */
export function precoUnitarioCentavos(
  valor_total: number | null,
  quantidade_e4: number | null,
  valor_unitario_e6: number | null
): number | null {
  if (valor_total != null && quantidade_e4 != null && quantidade_e4 > 0) {
    return (valor_total * 10000) / quantidade_e4;
  }
  if (valor_unitario_e6 != null && valor_unitario_e6 > 0) {
    return valor_unitario_e6 / 10000;
  }
  return null;
}

function mediana(valores: number[]): number {
  if (valores.length === 0) return 0;
  const ord = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(ord.length / 2);
  return ord.length % 2 === 1 ? ord[meio] : (ord[meio - 1] + ord[meio]) / 2;
}

// ===========================================================================
// FUNDAÇÃO da comparação entre fornecedores (Passo 1). Três higienizadores
// puros que o Passo 2 (a tela "onde dá pra economizar") usa pra NÃO mentir:
// nome limpo pra casar/exibir, unidade canônica pra não misturar litro com
// unidade, e a trava que descarta o "desconto de 90%" que na verdade é a
// quantidade lida 10×/100× errada. Regra do projeto: nunca afirmar em cima de
// dinheiro sem ter certeza.
// ===========================================================================

/**
 * Limpa o nome de um produto pra casar/exibir no controle de custo. Tira o lixo
 * de imposto que alguns emissores colam no nome (Lei da Transparência:
 * "Trib aprox R$…", "Valor aprox dos tributos…"), junta espaços e corta
 * pontuação solta nas pontas. NUNCA devolve vazio: se sobrar nada, volta o
 * original.
 */
export function limparNomeProduto(nome: string | null | undefined): string {
  const bruto = (nome ?? '').trim();
  if (!bruto) return '';
  let s = bruto;
  // Corta a partir do 1º marcador de tributo aproximado (com ou sem "—"/"-").
  s = s.replace(
    /\s*[—–-]?\s*(?:v(?:alor|l)?\.?\s*aprox\w*\.?\s*(?:d[eo]s?\s*)?trib|trib\w*\.?\s*aprox)\w*[\s\S]*$/i,
    ''
  );
  // Espaços repetidos → um; tira pontuação/espaço solto nas duas pontas.
  s = s.replace(/\s+/g, ' ').replace(/^[\s.,;:—–-]+|[\s.,;:—–-]+$/g, '').trim();
  return s || bruto;
}

/**
 * Unidade canônica pra comparar "preço por unidade" com segurança — não faz
 * sentido comparar R$/litro com R$/unidade. Normaliza sinônimos comuns da NF-e
 * (LT/L/LITRO → L; UN/UND/PC/PÇ/PEÇA → UN; etc.). Devolve null quando não veio.
 */
export function unidadeCanonica(unidade: string | null | undefined): string | null {
  const u = (unidade ?? '').trim().toUpperCase().replace(/\.+$/, '');
  if (!u) return null;
  const mapa: Record<string, string> = {
    L: 'L', LT: 'L', LTS: 'L', LITRO: 'L', LITROS: 'L',
    UN: 'UN', UND: 'UN', UNI: 'UN', UNID: 'UN', UNIDAD: 'UN', UNIDADE: 'UN',
    PC: 'UN', 'PÇ': 'UN', PCS: 'UN', PECA: 'UN', 'PEÇA': 'UN', PECAS: 'UN', 'PEÇAS': 'UN',
    KG: 'KG', KGS: 'KG', QUILO: 'KG', G: 'G', GR: 'G',
    M: 'M', MT: 'M', MTR: 'M', METRO: 'M', ML: 'ML',
    CX: 'CX', CAIXA: 'CX', PAR: 'PAR', PARES: 'PAR', JG: 'JG', JOGO: 'JG', KIT: 'KIT',
  };
  return mapa[u] ?? u;
}

// Uma diferença de preço a partir de ~5× (ou 1/5) pro MESMO produto é quase
// sempre erro de escala de quantidade (10×/100×), não preço real de mercado.
const FATOR_ARTEFATO = 5;

/**
 * Descarta de uma lista de preços unitários os que estão a uma ordem de grandeza
 * (≥5× ou ≤1/5) da mediana — o clássico artefato de quantidade lida 10×/100×
 * errada, que faria a tela gritar "economize 90%" em cima de um erro de leitura.
 * Devolve a lista limpa (pode ficar menor). Com menos de 2 preços não há o que
 * comparar, devolve como veio.
 */
export function filtrarArtefatosDeEscala(precos: number[]): number[] {
  const validos = precos.filter((p) => Number.isFinite(p) && p > 0);
  if (validos.length < 2) return validos;
  const ref = mediana(validos);
  if (ref <= 0) return validos;
  return validos.filter((p) => p / ref < FATOR_ARTEFATO && p / ref > 1 / FATOR_ARTEFATO);
}

/**
 * Chave de IDENTIDADE do produto pra casar o MESMO item entre fornecedores. O
 * NCM não serve (junta a família toda: filtro de ar × combustível × copo do
 * Racor caem no mesmo NCM). O que casa é o NOME — normalizado: sem o lixo de
 * imposto, em MAIÚSCULA, sem pontuação, e sem o(s) NÚMERO(S) DE PEÇA no começo
 * (pra "2277129 - FILTRO COMB" bater com "FILTRO COMB"). Se sobrar vazio (nome
 * era só número), volta o nome limpo sem tirar o número.
 */
export function normalizarNomeProduto(nome: string | null | undefined): string {
  const base = limparNomeProduto(nome)
    .toUpperCase()
    .replace(/[.,;:/\\()[\]{}\-–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const semNumero = base.replace(/^(?:\d{5,}\s+)+/, '').trim();
  return semNumero || base;
}

/**
 * Número de peça embutido na descrição (o sinal MAIS forte de "é o mesmo item":
 * o mesmo código em fornecedores diferentes não tem como ser outra coisa).
 * Pega a 1ª sequência de 6+ dígitos; null se não houver (tamanho/ano de 2–4
 * dígitos não conta).
 */
export function extrairNumeroPeca(nome: string | null | undefined): string | null {
  const m = limparNomeProduto(nome).match(/(?:^|\D)(\d{6,})(?:\D|$)/);
  return m ? m[1] : null;
}

/**
 * Analisa a série de preço de um produto (ordenada ou não).
 * Precisa de pelo menos 2 pontos (1 de referência + o atual); senão devolve
 * null (histórico insuficiente pra afirmar movimento).
 */
export function analisarSeriePreco(pontos: PontoPreco[]): AnalisePreco | null {
  const validos = pontos.filter((p) => Number.isFinite(p.preco) && p.preco > 0);
  if (validos.length < 2) return null;

  const ord = [...validos].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
  const precos = ord.map((p) => p.preco);
  const ultimo = precos.length - 1;

  const atual = precos[ultimo];
  const baseline = mediana(precos.slice(0, ultimo));
  if (baseline <= 0) return null;

  const variacao_pct = Math.round((atual / baseline - 1) * 100);

  // Tendência geral: mediana da metade mais nova vs a mais velha da série.
  const metade = Math.floor(precos.length / 2);
  const medVelha = mediana(precos.slice(0, metade));
  const medNova = mediana(precos.slice(metade));
  const tendPct = medVelha > 0 ? (medNova / medVelha - 1) * 100 : 0;
  const tendencia: Tendencia =
    tendPct >= LIMIAR_PCT ? 'subindo' : tendPct <= -LIMIAR_PCT ? 'caindo' : 'estavel';

  // Classificação do movimento MAIS RECENTE.
  let classificacao: ClassePreco = 'estavel';
  let degrau_por_unidade: number | null = null;
  if (Math.abs(variacao_pct) >= LIMIAR_PCT) {
    // Degrau: os DOIS últimos pontos elevados sobre a referência anterior a eles
    // (o preço subiu e FICOU). Precisa de ≥3 pontos pra afirmar que "ficou".
    if (precos.length >= 3) {
      const penultimo = precos[ultimo - 1];
      const baseAntesDoDegrau = mediana(precos.slice(0, ultimo - 1));
      const piso = baseAntesDoDegrau * (1 + LIMIAR_PCT / 100);
      if (baseAntesDoDegrau > 0 && atual >= piso && penultimo >= piso) {
        classificacao = 'degrau';
        degrau_por_unidade = Math.round(atual - baseAntesDoDegrau);
      } else {
        classificacao = 'pico';
      }
    } else {
      // Só 2 pontos: uma subida isolada — ainda não dá pra dizer que ficou.
      classificacao = 'pico';
    }
  }

  return { atual, baseline, variacao_pct, tendencia, classificacao, degrau_por_unidade };
}

/** Preço típico de um produto num fornecedor (pra comparar entre eles). */
export interface PrecoFornecedor {
  fornecedor: string;
  cnpj: string;
  /** Preço por unidade em centavos. */
  preco: number;
}

export interface ComparacaoFornecedores {
  mais_barato: PrecoFornecedor;
  mais_caro: PrecoFornecedor;
  /** Quanto o mais caro está acima do mais barato, em %. */
  economia_pct: number;
  /** Diferença por unidade em centavos (mais_caro − mais_barato). */
  economia_por_unidade: number;
}

/**
 * Compara o preço do MESMO produto entre fornecedores. Precisa de ≥2
 * fornecedores com preço válido; senão null. Aponta onde está mais barato e
 * quanto se economiza deixando de pagar no mais caro.
 */
export function compararFornecedores(precos: PrecoFornecedor[]): ComparacaoFornecedores | null {
  const validos = precos.filter((p) => Number.isFinite(p.preco) && p.preco > 0);
  if (validos.length < 2) return null;

  const ord = [...validos].sort((a, b) => a.preco - b.preco);
  const mais_barato = ord[0];
  const mais_caro = ord[ord.length - 1];
  if (mais_barato.preco >= mais_caro.preco) return null; // todos iguais

  return {
    mais_barato,
    mais_caro,
    economia_pct: Math.round((mais_caro.preco / mais_barato.preco - 1) * 100),
    economia_por_unidade: Math.round(mais_caro.preco - mais_barato.preco),
  };
}

// Mínimo de compras anteriores pra o sistema afirmar um "preço justo" (evita
// falso-positivo com histórico raso).
const MIN_HISTORICO_JUSTO = 3;
const MS_DIA = 24 * 60 * 60 * 1000;
// Abaixo disso a série cobre pouco tempo → extrapolar a taxa vira chute; usa a
// média por compra (~mensal) como estimativa conservadora do volume anual.
const DIAS_MIN_EXTRAPOLAR = 45;

function tempo(iso: string): number | null {
  const t = Date.parse(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  return Number.isNaN(t) ? null : t;
}

/** Uma compra anterior do MESMO produto (preço unitário + quanto comprou). */
export interface CompraItem {
  /** ISO ou AAAA-MM-DD. */
  data: string;
  /** Preço por unidade em centavos. */
  preco: number;
  /** Quantidade comprada (unidades). */
  quantidade: number;
}

export interface EntradaItem {
  /** Descrição curta do produto (pra frase/contestação). */
  descricao: string;
  /** Unidade (UN, LT, PC…) — pode faltar. */
  unidade: string | null;
  /** Preço unitário da nota que ACABOU de chegar (centavos). */
  preco_atual: number;
  /** Quantidade da nota que chegou (unidades). */
  quantidade_atual: number;
  /** Compras ANTERIORES do mesmo produto (não inclui a atual). */
  historico: CompraItem[];
}

export interface AchadoCusto {
  descricao: string;
  /** Preço que o sistema aprendeu como normal (mediana do histórico), centavos. */
  preco_justo: number;
  /** Preço unitário da nota atual, centavos. */
  preco_atual: number;
  /** Quanto acima do justo, em %. */
  excesso_pct: number;
  /** Quanto acima por unidade, centavos. */
  excesso_por_unidade: number;
  /** Quanto essa nota está pagando a mais AGORA (excesso × quantidade), centavos. */
  excesso_nesta_nota: number;
  /** Volume estimado do produto por ano (unidades). */
  volume_anual_estimado: number;
  /** Quanto o aumento custa nos próximos 12 meses no seu volume, centavos. */
  custo_futuro_12m: number;
  /** Pico (isolado) ou degrau (subiu e ficou). */
  classificacao: ClassePreco;
  /** Mensagem pronta pra pedir revisão ao fornecedor (pt-BR). */
  contestacao: string;
}

/** Estima o volume anual (unidades) a partir das compras anteriores. */
function volumeAnual(compras: CompraItem[]): number {
  const qtdTotal = compras.reduce((s, c) => s + (c.quantidade > 0 ? c.quantidade : 0), 0);
  if (compras.length === 0 || qtdTotal <= 0) return 0;
  const tempos = compras.map((c) => tempo(c.data)).filter((t): t is number => t != null);
  if (tempos.length >= 2) {
    const spanDias = (Math.max(...tempos) - Math.min(...tempos)) / MS_DIA;
    if (spanDias >= DIAS_MIN_EXTRAPOLAR) {
      return Math.round((qtdTotal / spanDias) * 365);
    }
  }
  // Pouco tempo coberto: média por compra, assumindo ~1 compra/mês.
  return Math.round((qtdTotal / compras.length) * 12);
}

/**
 * A TRÍADE do controle de custo, no momento em que a nota chega:
 *  1. aprende o PREÇO JUSTO (mediana do histórico do produto);
 *  2. pega o item que fura esse preço (acima do limiar);
 *  3. projeta o CUSTO FUTURO (excesso × volume anual) e redige a CONTESTAÇÃO.
 *
 * Devolve null quando não há excesso relevante OU quando o histórico é raso
 * demais pra afirmar um preço justo (< 3 compras) — nunca acusa no escuro.
 */
export function avaliarItemNaEntrada(e: EntradaItem): AchadoCusto | null {
  const historicoValido = e.historico.filter((c) => Number.isFinite(c.preco) && c.preco > 0);
  if (historicoValido.length < MIN_HISTORICO_JUSTO) return null;
  if (!(e.preco_atual > 0)) return null;

  const precos = historicoValido.map((c) => c.preco);
  const preco_justo = mediana(precos);
  if (preco_justo <= 0) return null;

  // Só é achado se passar do limiar (acima do justo). Queda não é problema.
  if (e.preco_atual <= preco_justo * (1 + LIMIAR_PCT / 100)) return null;

  const excesso_por_unidade = Math.round(e.preco_atual - preco_justo);
  const excesso_pct = Math.round((e.preco_atual / preco_justo - 1) * 100);
  const excesso_nesta_nota = Math.round(excesso_por_unidade * Math.max(e.quantidade_atual, 0));
  const volume_anual_estimado = volumeAnual(historicoValido);
  const custo_futuro_12m = Math.round(excesso_por_unidade * volume_anual_estimado);

  // Classificação (pico × degrau) reusando o motor de série: histórico + atual.
  const serie: PontoPreco[] = [
    ...historicoValido.map((c) => ({ data: c.data, preco: c.preco })),
    { data: '9999-12-31', preco: e.preco_atual }, // sentinela: ordena por último
  ];
  const analise = analisarSeriePreco(serie);
  const classificacao: ClassePreco = analise?.classificacao ?? 'pico';

  const jUn = reaisUnidade(preco_justo, e.unidade);
  const aUn = reaisUnidade(e.preco_atual, e.unidade);
  const contestacao =
    `Olá! Na última nota o item "${e.descricao}" veio a ${aUn}, ${excesso_pct}% acima do que temos pago ` +
    `recentemente (${jUn}). Poderiam confirmar/revisar esse valor, por favor? Obrigado.`;

  return {
    descricao: e.descricao,
    preco_justo,
    preco_atual: e.preco_atual,
    excesso_pct,
    excesso_por_unidade,
    excesso_nesta_nota,
    volume_anual_estimado,
    custo_futuro_12m,
    classificacao,
    contestacao,
  };
}

function reaisUnidade(centavos: number, unidade: string | null): string {
  const valor = (centavos / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
  return unidade ? `${valor}/${unidade}` : valor;
}

/**
 * Frase em pt-BR resumindo a análise de preço de um produto — pronta pra tela
 * ou pra virar um achado do Olho. Devolve null quando não há o que dizer
 * (estável). `produto` é a descrição curta; `unidade` é UN/LT/PC etc.
 */
export function frasePreco(
  analise: AnalisePreco,
  produto: string,
  unidade: string | null
): string | null {
  const { atual, variacao_pct, classificacao, degrau_por_unidade } = analise;
  if (classificacao === 'estavel') return null;

  const preco = reaisUnidade(atual, unidade);
  if (classificacao === 'degrau' && degrau_por_unidade != null) {
    return `${produto}: subiu ${variacao_pct}% e FICOU em ${preco} (degrau de ${reaisUnidade(degrau_por_unidade, unidade)}) — encarece toda compra daqui pra frente.`;
  }
  // pico (subida ou queda pontual)
  if (variacao_pct > 0) {
    return `${produto}: veio ${variacao_pct}% mais caro que o normal (${preco}) — confira se é pontual ou veio pra ficar.`;
  }
  return `${produto}: veio ${Math.abs(variacao_pct)}% mais barato que o normal (${preco}).`;
}

// ===========================================================================
// AGREGAÇÃO do PAINEL DE CUSTO (Passo 2 — a área "onde dá pra economizar" +
// "o que mudou de preço"). Puro/testável: a rota lê a nota_itens numa consulta
// só, deriva cada linha (preço unitário via precoUnitarioCentavos, nome via
// limparNomeProduto, unidade via unidadeCanonica) e chama estas funções.
// ===========================================================================

/** Uma linha da nota_itens já DERIVADA pela rota (preço unitário calculado). */
export interface ItemHistorico {
  cnpj: string | null;
  fornecedor: string | null;
  /**
   * Item CANÔNICO (Etapa 7) — a identidade FORTE do produto entre fornecedores,
   * porque sobrevive a merge/separar feitos à mão na tela "Itens". Quando existe,
   * manda; quando é null (item ainda não classificado), cai no casamento por
   * NCM + nome normalizado. Ver `chaveProduto`.
   */
  canonico_id?: string | null;
  /** Nota de origem (pra abrir a nota no drill-down). */
  nota_id?: string | null;
  /** NCM (identidade do TIPO de produto entre fornecedores). */
  ncm: string | null;
  /** cProd (identidade do produto DENTRO de um fornecedor, ao longo do tempo). */
  codigo: string | null;
  /** Nome já limpo (limparNomeProduto). */
  descricao: string;
  /** Unidade canônica (unidadeCanonica) — pode ser null. */
  unidade: string | null;
  /** Unidades compradas nesta linha. */
  quantidade: number;
  /** Preço por unidade em centavos (>0). */
  preco: number;
  /** criada_em (ISO) — pra série temporal e volume anual. */
  data: string;
}

function nomeMaisComum(nomes: string[]): string {
  const cont = new Map<string, number>();
  for (const n of nomes) if (n) cont.set(n, (cont.get(n) ?? 0) + 1);
  let melhor = '';
  let max = 0;
  for (const [n, qtd] of cont) if (qtd > max) { max = qtd; melhor = n; }
  return melhor;
}

/** Preço típico de um produto NUM fornecedor (pra comparar entre eles). */
export interface PrecoDeFornecedor {
  cnpj: string;
  fornecedor: string;
  /** Nome do produto COMO ESTE fornecedor chama (pra você conferir se é o mesmo). */
  descricao: string;
  /** Mediana do preço unitário em centavos (já sem artefatos de escala). */
  preco: number;
  compras: number;
  /** Unidades/ano estimadas deste fornecedor. */
  volume_anual: number;
}

/** Uma oportunidade: o MESMO produto comprado de 2+ fornecedores com preços diferentes. */
export interface OportunidadeEconomia {
  /** Chave do grupo (`chaveProduto`) — o que o drill-down usa pra reabrir as compras. */
  chave: string;
  ncm: string;
  /** Nº de peça compartilhado no grupo (confirma "mesmo item"), se houver. */
  numero_peca: string | null;
  /** Nome representativo (o mais comum) — só rótulo; confira pelos nomes de cada fornecedor. */
  descricao: string;
  unidade: string | null;
  /** Do mais barato pro mais caro. */
  fornecedores: PrecoDeFornecedor[];
  mais_barato: PrecoDeFornecedor;
  /** Quanto o mais caro está acima do mais barato (%). */
  economia_pct: number;
  /** Diferença por unidade em centavos (mais caro − mais barato). */
  economia_por_unidade: number;
  /** Economia anual estimada movendo cada fornecedor caro pro mais barato (centavos). */
  economia_anual: number;
}

/**
 * IDENTIDADE do produto pra comparar entre fornecedores, em 2 níveis:
 *  1. `item_canonico_id` (Etapa 7) — a identidade que uma pessoa já confirmou
 *     (juntar/separar na tela "Itens"); vence sempre que existir;
 *  2. fallback `NCM + nome normalizado` — o casamento conservador de antes, pros
 *     itens que ainda não passaram pela classificação canônica.
 * O prefixo (`c:` / `n:`) impede que os dois níveis colidam por acaso.
 * Devolve null quando não dá pra afirmar identidade (sem canônico e sem NCM/nome).
 */
export function chaveProduto(it: ItemHistorico): string | null {
  if (it.canonico_id) return `c:${it.canonico_id}`;
  if (!it.ncm) return null;
  const nome = normalizarNomeProduto(it.descricao);
  if (!nome) return null;
  return `n:${it.ncm}|${nome}`;
}

/** Agrupa itens com preço válido pela `chaveProduto` (ignora quem não tem identidade). */
function agruparPorProduto(itens: ItemHistorico[]): Map<string, ItemHistorico[]> {
  const mapa = new Map<string, ItemHistorico[]>();
  for (const it of itens) {
    if (!(it.preco > 0)) continue;
    const chave = chaveProduto(it);
    if (!chave) continue;
    const lista = mapa.get(chave) ?? [];
    lista.push(it);
    mapa.set(chave, lista);
  }
  return mapa;
}

/**
 * Compara o MESMO tipo de produto (agrupado por NCM) entre fornecedores e acha
 * onde dá pra economizar. Blindagens contra mentira em cima de dinheiro:
 *  - só compara itens com a MESMA unidade canônica (não mistura litro com peça);
 *  - descarta artefato de escala (quantidade 10×/100× errada) por fornecedor;
 *  - devolve o NOME de cada fornecedor pro produto → dá pra CONFERIR se é o
 *    mesmo item de verdade (NCM agrupa famílias, ex.: pneu 295 e 275).
 * Precisa de ≥2 fornecedores com preço válido; se todos custam igual, ignora.
 */
export function compararProdutosEntreFornecedores(itens: ItemHistorico[]): OportunidadeEconomia[] {
  const porProduto = agruparPorProduto(itens);

  const oportunidades: OportunidadeEconomia[] = [];
  for (const [chave, grupo] of porProduto) {
    const ncm = grupo.find((g) => g.ncm)?.ncm ?? '';
    // Unidade dominante do grupo: só compara itens com a MESMA unidade.
    const unidadeDom = nomeMaisComum(grupo.map((g) => g.unidade ?? '')) || null;
    const doGrupo = grupo.filter((g) => (g.unidade ?? '') === (unidadeDom ?? ''));

    const porCnpj = new Map<string, ItemHistorico[]>();
    for (const it of doGrupo) {
      if (!it.cnpj) continue;
      const lista = porCnpj.get(it.cnpj) ?? [];
      lista.push(it);
      porCnpj.set(it.cnpj, lista);
    }
    if (porCnpj.size < 2) continue;

    const fornecedores: PrecoDeFornecedor[] = [];
    for (const [cnpj, its] of porCnpj) {
      const precos = filtrarArtefatosDeEscala(its.map((i) => i.preco));
      if (precos.length === 0) continue;
      const compras: CompraItem[] = its.map((i) => ({ data: i.data, preco: i.preco, quantidade: i.quantidade }));
      fornecedores.push({
        cnpj,
        fornecedor: its.find((i) => i.fornecedor)?.fornecedor ?? cnpj,
        descricao: nomeMaisComum(its.map((i) => i.descricao)),
        preco: mediana(precos),
        compras: its.length,
        volume_anual: volumeAnual(compras),
      });
    }
    if (fornecedores.length < 2) continue;
    fornecedores.sort((a, b) => a.preco - b.preco);

    const mais_barato = fornecedores[0];
    const mais_caro = fornecedores[fornecedores.length - 1];
    if (mais_barato.preco >= mais_caro.preco) continue; // todos iguais → sem oportunidade

    const economia_anual = Math.round(
      fornecedores.reduce(
        (soma, f) => soma + (f.preco > mais_barato.preco ? (f.preco - mais_barato.preco) * f.volume_anual : 0),
        0
      )
    );
    // Nº de peça compartilhado (confirmação forte de "é o mesmo item").
    const numero_peca =
      doGrupo.map((g) => extrairNumeroPeca(g.descricao)).find((n): n is string => !!n) ?? null;

    oportunidades.push({
      chave,
      ncm,
      numero_peca,
      descricao: nomeMaisComum(doGrupo.map((g) => g.descricao)),
      unidade: unidadeDom,
      fornecedores,
      mais_barato,
      economia_pct: Math.round((mais_caro.preco / mais_barato.preco - 1) * 100),
      economia_por_unidade: Math.round(mais_caro.preco - mais_barato.preco),
      economia_anual,
    });
  }

  oportunidades.sort((a, b) => b.economia_anual - a.economia_anual || b.economia_pct - a.economia_pct);
  return oportunidades;
}

/** Um produto que MEXEU de preço no tempo (mesmo fornecedor, mesmo código). */
export interface MudancaPreco {
  /** Chave do produto-no-fornecedor (`f:<cnpj>::<codigo>`) — usada no drill-down. */
  chave: string;
  cnpj: string | null;
  fornecedor: string | null;
  descricao: string;
  unidade: string | null;
  /** Baseline (o que era normal), centavos/unidade. */
  preco_anterior: number;
  /** Preço mais recente, centavos/unidade. */
  preco_atual: number;
  variacao_pct: number;
  /** pico (susto pontual) ou degrau (subiu e ficou). Nunca 'estavel' aqui. */
  classificacao: ClassePreco;
  /** Quanto a subida custa em 12 meses no seu volume (centavos). */
  impacto_anual: number;
}

/**
 * "O que mudou de preço": pra cada produto (fornecedor + código) com histórico,
 * detecta SUBIDA (pico × degrau) e projeta o impacto anual. Descarta artefato de
 * escala antes de analisar. Só subidas (foco em custo pra cima); ordenado pelo
 * impacto no ano.
 */
export function mudancasDePreco(itens: ItemHistorico[]): MudancaPreco[] {
  const porProduto = new Map<string, ItemHistorico[]>();
  for (const it of itens) {
    if (!it.codigo || !it.cnpj || !(it.preco > 0)) continue;
    const chave = `${it.cnpj}::${it.codigo}`;
    const lista = porProduto.get(chave) ?? [];
    lista.push(it);
    porProduto.set(chave, lista);
  }

  const mudancas: MudancaPreco[] = [];
  for (const [chave, its] of porProduto) {
    if (its.length < 2) continue;
    // Tira artefato de escala mantendo a data de cada ponto (pro série temporal).
    const ref = mediana(its.map((i) => i.preco));
    const limpos =
      ref > 0 ? its.filter((i) => i.preco / ref < FATOR_ARTEFATO && i.preco / ref > 1 / FATOR_ARTEFATO) : its;
    if (limpos.length < 2) continue;

    const analise = analisarSeriePreco(limpos.map((i) => ({ data: i.data, preco: i.preco })));
    if (!analise || analise.classificacao === 'estavel' || analise.variacao_pct <= 0) continue;

    const recente = [...limpos].sort((a, b) => (a.data < b.data ? -1 : 1))[limpos.length - 1];
    const compras: CompraItem[] = limpos.map((i) => ({ data: i.data, preco: i.preco, quantidade: i.quantidade }));
    mudancas.push({
      chave: `f:${chave}`,
      cnpj: recente.cnpj,
      fornecedor: recente.fornecedor,
      descricao: nomeMaisComum(limpos.map((i) => i.descricao)),
      unidade: recente.unidade,
      preco_anterior: Math.round(analise.baseline),
      preco_atual: Math.round(analise.atual),
      variacao_pct: analise.variacao_pct,
      classificacao: analise.classificacao,
      impacto_anual: Math.round((analise.atual - analise.baseline) * volumeAnual(compras)),
    });
  }

  mudancas.sort((a, b) => b.impacto_anual - a.impacto_anual);
  return mudancas;
}

// ===========================================================================
// CUSTO POR VEÍCULO (a lente "cara de transportadora"). Atribui o custo de cada
// nota à PLACA do veículo (uma nota com N placas divide igual entre elas — não
// dá pra dobrar o gasto). Compara o período atual com o anterior de mesmo
// tamanho pra mostrar quem está SUBINDO, e quebra o gasto nos itens que mais
// pesam. Puro/testável; a rota monta a partir de notas + nota_itens.
// ===========================================================================

/** Uma nota já derivada pela rota (placas parseadas, valor líquido em centavos). */
export interface NotaVeiculo {
  id: string;
  placas: string[];
  /** Valor LÍQUIDO da nota em centavos (o canônico). */
  valor: number;
  /** ISO (criada_em). */
  data: string;
}

/** Uma linha de item de uma nota (pra quebrar o gasto do veículo por produto). */
export interface ItemVeiculo {
  nota_id: string;
  /** Nome já limpo. */
  descricao: string;
  /** Valor total da linha em centavos. */
  valor: number;
}

export interface CustoVeiculo {
  placa: string;
  /** Gasto no período em centavos. */
  total: number;
  /** Quantas notas no período. */
  notas: number;
  /** Variação vs período anterior de mesmo tamanho (%); null sem base pra comparar. */
  variacao_pct: number | null;
  /** Itens que mais pesam no período (até 4), maior primeiro. */
  top_itens: { descricao: string; total: number }[];
}

/**
 * Custo por veículo no período. `dias`=null → tudo (sem comparação com o
 * anterior). O gasto de uma nota é dividido igualmente entre suas placas.
 */
export function custoPorVeiculo(
  notas: NotaVeiculo[],
  itens: ItemVeiculo[],
  opts: { agora: number; dias: number | null }
): CustoVeiculo[] {
  const janela = opts.dias != null ? opts.dias * MS_DIA : null;
  const inicioAtual = janela != null ? opts.agora - janela : -Infinity;
  const inicioPrior = janela != null ? opts.agora - 2 * janela : -Infinity;

  const itensPorNota = new Map<string, ItemVeiculo[]>();
  for (const it of itens) {
    const lista = itensPorNota.get(it.nota_id) ?? [];
    lista.push(it);
    itensPorNota.set(it.nota_id, lista);
  }

  type Acc = { total: number; prior: number; notas: number; itens: Map<string, number> };
  const porPlaca = new Map<string, Acc>();
  const acc = (p: string): Acc => {
    let a = porPlaca.get(p);
    if (!a) {
      a = { total: 0, prior: 0, notas: 0, itens: new Map() };
      porPlaca.set(p, a);
    }
    return a;
  };

  for (const n of notas) {
    if (n.placas.length === 0 || !(n.valor > 0)) continue;
    const t = tempo(n.data);
    if (t == null) continue;
    const noAtual = t >= inicioAtual && t <= opts.agora;
    const noPrior = janela != null && t >= inicioPrior && t < inicioAtual;
    if (!noAtual && !noPrior) continue;

    const fatia = n.valor / n.placas.length;
    for (const placa of n.placas) {
      const a = acc(placa);
      if (noAtual) {
        a.total += fatia;
        a.notas += 1;
        for (const it of itensPorNota.get(n.id) ?? []) {
          if (!(it.valor > 0) || !it.descricao) continue;
          a.itens.set(it.descricao, (a.itens.get(it.descricao) ?? 0) + it.valor / n.placas.length);
        }
      } else {
        a.prior += fatia;
      }
    }
  }

  const lista: CustoVeiculo[] = [];
  for (const [placa, a] of porPlaca) {
    if (a.total <= 0) continue;
    const top_itens = [...a.itens.entries()]
      .map(([descricao, total]) => ({ descricao, total: Math.round(total) }))
      .sort((x, y) => y.total - x.total)
      .slice(0, 4);
    lista.push({
      placa,
      total: Math.round(a.total),
      notas: a.notas,
      variacao_pct: a.prior > 0 ? Math.round((a.total / a.prior - 1) * 100) : null,
      top_itens,
    });
  }
  lista.sort((x, y) => y.total - x.total);
  return lista;
}

/** Mediana pública dos gastos da frota (pra a rota sinalizar veículos "altos"). */
export function medianaCentavos(valores: number[]): number {
  return Math.round(mediana(valores));
}

/** Uma nota candidata à ficha de um veículo (traz identificação pra listar). */
export interface NotaFichaVeiculo {
  id: string;
  numero: string | null;
  emitente_nome: string | null;
  placas: string[];
  /** Valor LÍQUIDO em centavos (o canônico). */
  valor: number;
  /** ISO (criada_em). */
  data: string;
  /** ISO da emissão, quando houver (só pra exibir). */
  data_emissao: string | null;
}

/** Uma nota já atribuída ao veículo (rateada pela quantidade de placas). */
export interface NotaDoVeiculo {
  id: string;
  numero: string | null;
  emitente_nome: string | null;
  /** Valor da nota atribuído a ESTE veículo (líquido ÷ nº de placas). */
  valor_atribuido: number;
  /** True quando a nota tem mais de uma placa (o custo foi dividido). */
  compartilhada: boolean;
  n_placas: number;
  data: string;
  data_emissao: string | null;
}

export interface FichaVeiculoResultado {
  /** Gasto no período em centavos (rateado pela placa). */
  total: number;
  /** Gasto no período anterior de mesmo tamanho. */
  total_anterior: number;
  /** Variação vs anterior (%); null sem base pra comparar. */
  variacao_pct: number | null;
  /** Quantas notas no período. */
  notas_no_periodo: number;
  /** Notas do período, da mais recente pra mais antiga. */
  notas: NotaDoVeiculo[];
  /** Itens que mais pesaram no período (até 8), maior primeiro. */
  top_itens: { descricao: string; total: number }[];
}

/**
 * Ficha de UM veículo: gasto no período (rateado pela placa quando a nota tem
 * várias placas), comparação com o período anterior de mesmo tamanho, a lista
 * de notas e o que mais pesou. `dias`=null → tudo (sem comparação). Espelha o
 * custoPorVeiculo, mas pra uma placa só e devolvendo a lista de notas.
 */
export function fichaVeiculo(
  placa: string,
  notas: NotaFichaVeiculo[],
  itens: ItemVeiculo[],
  opts: { agora: number; dias: number | null }
): FichaVeiculoResultado {
  const janela = opts.dias != null ? opts.dias * MS_DIA : null;
  const inicioAtual = janela != null ? opts.agora - janela : -Infinity;
  const inicioPrior = janela != null ? opts.agora - 2 * janela : -Infinity;

  const itensPorNota = new Map<string, ItemVeiculo[]>();
  for (const it of itens) {
    const lista = itensPorNota.get(it.nota_id) ?? [];
    lista.push(it);
    itensPorNota.set(it.nota_id, lista);
  }

  let total = 0;
  let total_anterior = 0;
  const doVeiculo: NotaDoVeiculo[] = [];
  const itensAcc = new Map<string, number>();

  for (const n of notas) {
    if (!n.placas.includes(placa) || !(n.valor > 0)) continue;
    const t = tempo(n.data);
    if (t == null) continue;
    const noAtual = t >= inicioAtual && t <= opts.agora;
    const noPrior = janela != null && t >= inicioPrior && t < inicioAtual;
    if (!noAtual && !noPrior) continue;

    const fatia = n.valor / n.placas.length;
    if (noAtual) {
      total += fatia;
      doVeiculo.push({
        id: n.id,
        numero: n.numero,
        emitente_nome: n.emitente_nome,
        valor_atribuido: Math.round(fatia),
        compartilhada: n.placas.length > 1,
        n_placas: n.placas.length,
        data: n.data,
        data_emissao: n.data_emissao,
      });
      for (const it of itensPorNota.get(n.id) ?? []) {
        if (!(it.valor > 0) || !it.descricao) continue;
        itensAcc.set(it.descricao, (itensAcc.get(it.descricao) ?? 0) + it.valor / n.placas.length);
      }
    } else {
      total_anterior += fatia;
    }
  }

  doVeiculo.sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : 0));
  const top_itens = [...itensAcc.entries()]
    .map(([descricao, tot]) => ({ descricao, total: Math.round(tot) }))
    .sort((x, y) => y.total - x.total)
    .slice(0, 8);

  return {
    total: Math.round(total),
    total_anterior: Math.round(total_anterior),
    variacao_pct: total_anterior > 0 ? Math.round((total / total_anterior - 1) * 100) : null,
    notas_no_periodo: doVeiculo.length,
    notas: doVeiculo,
    top_itens,
  };
}

// ===========================================================================
// ETAPA 8 — RELATÓRIOS DE CUSTO (o módulo com abas). Tudo PURO/testável, como o
// resto do arquivo: a rota lê nota_itens/notas/veiculos, deriva as linhas e
// chama aqui. Quatro lentes novas:
//   - RANKING de fornecedores (quem cobra mais caro no que dá pra comparar)
//   - COMPARADOR de dois fornecedores escolhidos a dedo
//   - CUSTO POR MODELO de veículo (com o nome do modelo higienizado)
//   - SÉRIE MENSAL (o gráfico) + DRILL-DOWN até as compras de um produto
// ===========================================================================

/** Como um fornecedor se sai nos produtos que dá pra comparar com outros. */
export interface RankingFornecedor {
  cnpj: string;
  fornecedor: string;
  /** Quanto você comprou dele (soma preço × quantidade), centavos. */
  gasto_total: number;
  /** Quantos produtos distintos ele fornece. */
  produtos: number;
  /** Em quantos produtos ele DÁ pra comparar (produto que 2+ fornecedores têm). */
  produtos_comparados: number;
  /** Em quantos desses ele é o mais barato / o mais caro. */
  vezes_mais_barato: number;
  vezes_mais_caro: number;
  /**
   * Quanto ele custa A MAIS que o fornecedor mais barato, projetado em 12 meses
   * no seu volume (centavos). É o número que sustenta uma negociação.
   */
  sobrepreco_anual: number;
  /**
   * Índice de preço: 100 = sempre o mais barato; 120 = em média 20% acima do
   * mais barato nos produtos comparáveis. null quando não há o que comparar.
   */
  indice_preco: number | null;
}

/**
 * Ranking de fornecedores pelos produtos que REPETEM entre eles. Só pontua em
 * cima de grupo com 2+ fornecedores (senão não é comparação, é preço solto) e
 * reusa as travas anti-mentira (mesma unidade, sem artefato de escala) via
 * `compararProdutosEntreFornecedores`. O gasto_total, esse sim, conta tudo.
 */
export function rankingFornecedores(itens: ItemHistorico[]): RankingFornecedor[] {
  type Acc = {
    fornecedor: string;
    gasto: number;
    produtos: Set<string>;
    comparados: number;
    barato: number;
    caro: number;
    sobrepreco: number;
    somaRazao: number;
    nRazao: number;
  };
  const acc = new Map<string, Acc>();
  const de = (cnpj: string, nome: string | null): Acc => {
    let a = acc.get(cnpj);
    if (!a) {
      a = {
        fornecedor: nome ?? cnpj,
        gasto: 0,
        produtos: new Set(),
        comparados: 0,
        barato: 0,
        caro: 0,
        sobrepreco: 0,
        somaRazao: 0,
        nRazao: 0,
      };
      acc.set(cnpj, a);
    }
    if (nome && a.fornecedor === cnpj) a.fornecedor = nome;
    return a;
  };

  // Gasto e nº de produtos: conta TODO item com preço, comparável ou não.
  for (const it of itens) {
    if (!it.cnpj || !(it.preco > 0)) continue;
    const a = de(it.cnpj, it.fornecedor);
    a.gasto += it.preco * (it.quantidade > 0 ? it.quantidade : 0);
    const chave = chaveProduto(it);
    if (chave) a.produtos.add(chave);
  }

  // Comparação: reusa as oportunidades (já higienizadas).
  for (const o of compararProdutosEntreFornecedores(itens)) {
    const barato = o.mais_barato;
    const caro = o.fornecedores[o.fornecedores.length - 1];
    for (const f of o.fornecedores) {
      const a = de(f.cnpj, f.fornecedor);
      a.comparados += 1;
      if (f.cnpj === barato.cnpj) a.barato += 1;
      if (f.cnpj === caro.cnpj && caro.preco > barato.preco) a.caro += 1;
      if (barato.preco > 0) {
        a.somaRazao += f.preco / barato.preco;
        a.nRazao += 1;
      }
      if (f.preco > barato.preco) {
        a.sobrepreco += (f.preco - barato.preco) * f.volume_anual;
      }
    }
  }

  const lista: RankingFornecedor[] = [];
  for (const [cnpj, a] of acc) {
    lista.push({
      cnpj,
      fornecedor: a.fornecedor,
      gasto_total: Math.round(a.gasto),
      produtos: a.produtos.size,
      produtos_comparados: a.comparados,
      vezes_mais_barato: a.barato,
      vezes_mais_caro: a.caro,
      sobrepreco_anual: Math.round(a.sobrepreco),
      indice_preco: a.nRazao > 0 ? Math.round((a.somaRazao / a.nRazao) * 100) : null,
    });
  }
  // Quem tem mais dinheiro na mesa primeiro; sem sobrepreço, ordena por gasto.
  lista.sort((x, y) => y.sobrepreco_anual - x.sobrepreco_anual || y.gasto_total - x.gasto_total);
  return lista;
}

/** Uma linha do comparador: o mesmo produto nos DOIS fornecedores escolhidos. */
export interface LinhaComparacao {
  chave: string;
  descricao: string;
  unidade: string | null;
  /** Como cada lado chama o produto (pra conferir que é o mesmo item). */
  descricao_a: string;
  descricao_b: string;
  preco_a: number;
  preco_b: number;
  /** Quanto o mais caro está acima do mais barato (%). */
  diferenca_pct: number;
  vencedor: 'a' | 'b' | 'empate';
  /** Volume anual estimado (os dois lados somados) — base da economia. */
  volume_anual: number;
  /** Economia anual comprando esse item sempre no mais barato (centavos). */
  economia_anual: number;
}

export interface ComparacaoDupla {
  /** Produtos que os DOIS têm (base honesta da comparação). */
  linhas: LinhaComparacao[];
  itens_em_comum: number;
  /** Soma da economia anual escolhendo sempre o mais barato, item a item. */
  economia_anual: number;
  vitorias_a: number;
  vitorias_b: number;
  /** True quando não existe NENHUM produto em comum (a tela precisa avisar). */
  sem_itens_em_comum: boolean;
}

/**
 * Compara DOIS fornecedores escolhidos pelo usuário, item a item, só no que os
 * dois vendem. Sem nada em comum, devolve `sem_itens_em_comum` — a regra da casa
 * é nunca inventar comparação (cruzar catálogos diferentes daria "economia"
 * fantasma em cima de dinheiro).
 */
export function compararDoisFornecedores(
  itens: ItemHistorico[],
  cnpjA: string,
  cnpjB: string
): ComparacaoDupla {
  const vazio: ComparacaoDupla = {
    linhas: [],
    itens_em_comum: 0,
    economia_anual: 0,
    vitorias_a: 0,
    vitorias_b: 0,
    sem_itens_em_comum: true,
  };
  if (!cnpjA || !cnpjB || cnpjA === cnpjB) return vazio;

  const grupos = agruparPorProduto(itens.filter((i) => i.cnpj === cnpjA || i.cnpj === cnpjB));
  const linhas: LinhaComparacao[] = [];

  for (const [chave, grupo] of grupos) {
    // Mesma trava do resto: só compara dentro da MESMA unidade canônica.
    const unidade = nomeMaisComum(grupo.map((g) => g.unidade ?? '')) || null;
    const doGrupo = grupo.filter((g) => (g.unidade ?? '') === (unidade ?? ''));
    const ladoA = doGrupo.filter((g) => g.cnpj === cnpjA);
    const ladoB = doGrupo.filter((g) => g.cnpj === cnpjB);
    if (ladoA.length === 0 || ladoB.length === 0) continue;

    const precosA = filtrarArtefatosDeEscala(ladoA.map((i) => i.preco));
    const precosB = filtrarArtefatosDeEscala(ladoB.map((i) => i.preco));
    if (precosA.length === 0 || precosB.length === 0) continue;

    const preco_a = mediana(precosA);
    const preco_b = mediana(precosB);
    const menor = Math.min(preco_a, preco_b);
    const maior = Math.max(preco_a, preco_b);
    const volume_anual = volumeAnual(
      doGrupo.map((i) => ({ data: i.data, preco: i.preco, quantidade: i.quantidade }))
    );

    linhas.push({
      chave,
      descricao: nomeMaisComum(doGrupo.map((g) => g.descricao)),
      unidade,
      descricao_a: nomeMaisComum(ladoA.map((g) => g.descricao)),
      descricao_b: nomeMaisComum(ladoB.map((g) => g.descricao)),
      preco_a: Math.round(preco_a),
      preco_b: Math.round(preco_b),
      diferenca_pct: menor > 0 ? Math.round((maior / menor - 1) * 100) : 0,
      vencedor: preco_a === preco_b ? 'empate' : preco_a < preco_b ? 'a' : 'b',
      volume_anual,
      economia_anual: Math.round((maior - menor) * volume_anual),
    });
  }

  if (linhas.length === 0) return vazio;
  linhas.sort((x, y) => y.economia_anual - x.economia_anual || y.diferenca_pct - x.diferenca_pct);

  return {
    linhas,
    itens_em_comum: linhas.length,
    economia_anual: linhas.reduce((s, l) => s + l.economia_anual, 0),
    vitorias_a: linhas.filter((l) => l.vencedor === 'a').length,
    vitorias_b: linhas.filter((l) => l.vencedor === 'b').length,
    sem_itens_em_comum: false,
  };
}

/**
 * Nome do MODELO higienizado pra agrupar a frota. O cadastro veio da planilha e
 * escreve o mesmo modelo de vários jeitos — "NIJU / NJSRFR 3E", "SR/NIJU NJSRFR
 * 3E", "SR / NIJU NJSRFR 3E" e "SR/NIJU / NJSRFR 3E" são O MESMO semirreboque.
 * Sem isso, a lente "por modelo" fatiaria 107 veículos em 4 grupos e mentiria.
 * Regras: MAIÚSCULA sem acento, tira o prefixo de carroceria (SR/, CM/, CAM/ —
 * isso é TIPO, não modelo), separadores viram espaço e espaço colapsa.
 */
export function normalizarModelo(nome: string | null | undefined): string {
  const base = (nome ?? '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[./\\,\-–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base) return '';
  const semPrefixo = base.replace(/^(?:(?:SR|SRE|SE|CM|CAM|CAV|CAMINHAO|REB)\s+)+/, '').trim();
  return semPrefixo || base;
}

/** Um veículo do cadastro, do jeito que a lente por modelo precisa. */
export interface VeiculoFrota {
  placa: string;
  marca_modelo: string | null;
  ano_modelo: number | null;
  tipo: string | null;
}

export interface CustoModelo {
  /** Modelo normalizado (a chave do grupo). */
  modelo: string;
  /** Como aparece no cadastro (o nome mais comum do grupo) — pra exibir. */
  rotulo: string;
  tipo: string | null;
  /** Veículos desse modelo na frota / quantos tiveram gasto no período. */
  veiculos: number;
  veiculos_com_gasto: number;
  notas: number;
  /** Gasto no período (centavos). */
  total: number;
  /** Gasto médio por veículo QUE GASTOU (centavos) — o número comparável. */
  media_por_veiculo: number;
  /** Anos-modelo presentes no grupo (ordenados) — base da compatibilidade. */
  anos: number[];
  /** O que mais pesou (até 5). */
  top_itens: { descricao: string; total: number }[];
  /** Placas do grupo com gasto, da maior pra menor. */
  placas: { placa: string; total: number; ano_modelo: number | null }[];
}

/**
 * Custo por MODELO de veículo: soma o gasto das placas de cada modelo (rateando
 * nota multi-placa, igual ao custoPorVeiculo) e mostra o gasto médio POR VEÍCULO
 * — que é o número comparável entre modelos (um modelo com 49 carretas gasta
 * mais no total sem ser mais caro por unidade).
 */
export function custoPorModelo(
  notas: NotaVeiculo[],
  itens: ItemVeiculo[],
  frota: VeiculoFrota[],
  opts: { agora: number; dias: number | null }
): CustoModelo[] {
  const porPlaca = custoPorVeiculo(notas, itens, opts);
  const custoDaPlaca = new Map(porPlaca.map((v) => [v.placa, v]));

  type Acc = {
    rotulos: string[];
    tipos: string[];
    veiculos: number;
    comGasto: number;
    notas: number;
    total: number;
    anos: Set<number>;
    itens: Map<string, number>;
    placas: { placa: string; total: number; ano_modelo: number | null }[];
  };
  const grupos = new Map<string, Acc>();

  for (const v of frota) {
    const modelo = normalizarModelo(v.marca_modelo);
    if (!modelo) continue;
    let g = grupos.get(modelo);
    if (!g) {
      g = {
        rotulos: [],
        tipos: [],
        veiculos: 0,
        comGasto: 0,
        notas: 0,
        total: 0,
        anos: new Set(),
        itens: new Map(),
        placas: [],
      };
      grupos.set(modelo, g);
    }
    g.veiculos += 1;
    if (v.marca_modelo) g.rotulos.push(v.marca_modelo.trim());
    if (v.tipo) g.tipos.push(v.tipo);
    if (v.ano_modelo) g.anos.add(v.ano_modelo);

    const c = custoDaPlaca.get(v.placa);
    if (c && c.total > 0) {
      g.comGasto += 1;
      g.notas += c.notas;
      g.total += c.total;
      g.placas.push({ placa: v.placa, total: c.total, ano_modelo: v.ano_modelo });
      for (const it of c.top_itens) {
        g.itens.set(it.descricao, (g.itens.get(it.descricao) ?? 0) + it.total);
      }
    }
  }

  const lista: CustoModelo[] = [];
  for (const [modelo, g] of grupos) {
    if (g.total <= 0) continue;
    lista.push({
      modelo,
      rotulo: nomeMaisComum(g.rotulos) || modelo,
      tipo: nomeMaisComum(g.tipos) || null,
      veiculos: g.veiculos,
      veiculos_com_gasto: g.comGasto,
      notas: g.notas,
      total: g.total,
      media_por_veiculo: g.comGasto > 0 ? Math.round(g.total / g.comGasto) : 0,
      anos: [...g.anos].sort((a, b) => a - b),
      top_itens: [...g.itens.entries()]
        .map(([descricao, total]) => ({ descricao, total: Math.round(total) }))
        .sort((x, y) => y.total - x.total)
        .slice(0, 5),
      placas: g.placas.sort((x, y) => y.total - x.total),
    });
  }
  lista.sort((x, y) => y.total - x.total);
  return lista;
}

/** Um mês da série do gráfico. */
export interface PontoMes {
  /** AAAA-MM. */
  mes: string;
  total: number;
  notas: number;
}

/**
 * Série mensal de gasto (o gráfico da visão geral). Cobre os últimos `meses`
 * meses até o mês de `agora`, SEM buraco (mês sem nota vira 0 — senão a linha
 * do gráfico mente sobre o intervalo). Mês resolvido no fuso do Brasil (as
 * datas chegam em UTC; BRT = UTC−3).
 */
export function serieMensal(
  pontos: { data: string; valor: number }[],
  opts: { agora: number; meses: number }
): PontoMes[] {
  const meses = Math.max(1, Math.min(opts.meses, 60));
  const fim = new Date(opts.agora - 3 * 60 * 60 * 1000);
  const acc = new Map<string, { total: number; notas: number }>();

  // Esqueleto com todos os meses do intervalo, na ordem.
  const chaves: string[] = [];
  for (let i = meses - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(fim.getUTCFullYear(), fim.getUTCMonth() - i, 1));
    const chave = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    chaves.push(chave);
    acc.set(chave, { total: 0, notas: 0 });
  }

  for (const p of pontos) {
    const t = tempo(p.data);
    if (t == null || !(p.valor > 0)) continue;
    const d = new Date(t - 3 * 60 * 60 * 1000);
    const chave = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const a = acc.get(chave);
    if (!a) continue; // fora da janela
    a.total += p.valor;
    a.notas += 1;
  }

  return chaves.map((mes) => ({
    mes,
    total: Math.round(acc.get(mes)!.total),
    notas: acc.get(mes)!.notas,
  }));
}

/** Uma compra do drill-down (a linha que abre a nota). */
export interface CompraDoProduto {
  nota_id: string | null;
  cnpj: string | null;
  fornecedor: string | null;
  descricao: string;
  unidade: string | null;
  quantidade: number;
  /** Preço por unidade (centavos). */
  preco: number;
  /** Total da linha (preço × quantidade), centavos. */
  total: number;
  data: string;
  /** True quando o preço foi descartado como artefato de escala (10×/100×). */
  suspeito: boolean;
}

/**
 * DRILL-DOWN: todas as compras de um produto, da mais recente pra mais antiga.
 * Aceita as duas chaves que a tela mostra: a de produto (`c:` / `n:`, de "onde
 * economizar") e a de produto-no-fornecedor (`f:<cnpj>::<codigo>`, de "o que
 * mudou"). Marca — sem esconder — as compras cujo preço é artefato de escala,
 * pra dar pra ver POR QUE elas ficaram fora da conta.
 */
export function comprasDoProduto(itens: ItemHistorico[], chave: string): CompraDoProduto[] {
  let selecionados: ItemHistorico[];
  if (chave.startsWith('f:')) {
    const resto = chave.slice(2);
    const corte = resto.indexOf('::');
    const cnpj = corte >= 0 ? resto.slice(0, corte) : resto;
    const codigo = corte >= 0 ? resto.slice(corte + 2) : '';
    selecionados = itens.filter((i) => i.cnpj === cnpj && (i.codigo ?? '') === codigo);
  } else {
    selecionados = itens.filter((i) => chaveProduto(i) === chave);
  }
  if (selecionados.length === 0) return [];

  const limpos = new Set(filtrarArtefatosDeEscala(selecionados.map((i) => i.preco)));
  return selecionados
    .map((i) => ({
      nota_id: i.nota_id ?? null,
      cnpj: i.cnpj,
      fornecedor: i.fornecedor,
      descricao: i.descricao,
      unidade: i.unidade,
      quantidade: i.quantidade,
      preco: Math.round(i.preco),
      total: Math.round(i.preco * (i.quantidade > 0 ? i.quantidade : 0)),
      data: i.data,
      suspeito: !limpos.has(i.preco),
    }))
    .sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : 0));
}

// ===========================================================================
// ETAPA 9 — PEÇA ESSENCIAL TROCADA ANTES DA HORA. A pergunta é de dono de
// frota: "acabei de comprar filtro pra essa placa mês passado — por que veio
// de novo?". Duas compras da MESMA peça essencial pra MESMA placa com intervalo
// menor que o esperado é sinal de: peça de má qualidade, serviço refeito, erro
// de placa na nota, ou nota duplicada. O sistema APONTA e explica; não bloqueia.
//
// ⚠️ O sistema NÃO tem hodômetro/km — só a DATA da nota. Por isso o intervalo é
// medido em DIAS (o que a tabela `categorias_peca` guarda em intervalo_dias).
// ===========================================================================

/** Uma compra de peça já ligada a uma placa (o que a rota monta). */
export interface CompraDePeca {
  placa: string;
  /** Identidade do produto (item canônico, ou a chave de fallback). */
  produto: string;
  /** Nome de exibição. */
  descricao: string;
  categoria: string;
  /** Intervalo esperado entre trocas, em dias (da tabela editável). */
  intervalo_dias: number;
  /** A categoria foi CONFIRMADA por uma pessoa? (false = só sugestão). */
  categoria_confirmada: boolean;
  nota_id: string | null;
  numero: string | null;
  /** ISO. */
  data: string;
  /** Valor da linha em centavos (pra dizer quanto custou a repetição). */
  valor: number;
}

export interface TrocaPrecipitada {
  placa: string;
  produto: string;
  descricao: string;
  categoria: string;
  categoria_confirmada: boolean;
  /** Dias entre a compra anterior e a repetida. */
  dias_entre: number;
  /** O que a tabela diz que era pra durar. */
  intervalo_dias: number;
  /** Quanto antes da hora (dias). */
  antecipacao_dias: number;
  anterior: { nota_id: string | null; numero: string | null; data: string; valor: number };
  atual: { nota_id: string | null; numero: string | null; data: string; valor: number };
  /** Explicação pronta em pt-BR. */
  frase: string;
}

/**
 * Acha as trocas precipitadas: pra cada (placa + peça essencial), compara cada
 * compra com a ANTERIOR e acusa quando o intervalo ficou abaixo do esperado.
 *
 * Cuidados pra não gritar à toa:
 *  - compras no MESMO dia (ou a menos de `minimoDias`, padrão 2) são a mesma
 *    manutenção lançada em duas notas/itens — não é troca precipitada;
 *  - só compara pares consecutivos (não todos contra todos), senão uma peça
 *    trocada 3× viraria 3 avisos sobrepostos;
 *  - `dentroDe` limita a janela (padrão: só o que aconteceu no último ano).
 */
export function trocasPrecipitadas(
  compras: CompraDePeca[],
  opts?: { agora?: number; dentroDeDias?: number | null; minimoDias?: number }
): TrocaPrecipitada[] {
  const agora = opts?.agora ?? Date.now();
  const janela = opts?.dentroDeDias === null ? null : (opts?.dentroDeDias ?? 365);
  const minimo = opts?.minimoDias ?? 2;
  const limite = janela != null ? agora - janela * MS_DIA : -Infinity;

  const grupos = new Map<string, CompraDePeca[]>();
  for (const c of compras) {
    if (!c.placa || !c.produto || !(c.intervalo_dias > 0)) continue;
    const chave = `${c.placa}::${c.produto}`;
    const lista = grupos.get(chave) ?? [];
    lista.push(c);
    grupos.set(chave, lista);
  }

  const achados: TrocaPrecipitada[] = [];
  for (const lista of grupos.values()) {
    if (lista.length < 2) continue;
    const ord = [...lista].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));

    for (let i = 1; i < ord.length; i++) {
      const anterior = ord[i - 1];
      const atual = ord[i];
      const tA = tempo(anterior.data);
      const tB = tempo(atual.data);
      if (tA == null || tB == null) continue;
      if (tB < limite) continue; // repetição velha demais pra interessar

      const dias = Math.round((tB - tA) / MS_DIA);
      if (dias < minimo) continue; // mesma manutenção em duas notas
      if (dias >= atual.intervalo_dias) continue; // durou o que tinha que durar

      achados.push({
        placa: atual.placa,
        produto: atual.produto,
        descricao: atual.descricao || anterior.descricao,
        categoria: atual.categoria,
        categoria_confirmada: atual.categoria_confirmada && anterior.categoria_confirmada,
        dias_entre: dias,
        intervalo_dias: atual.intervalo_dias,
        antecipacao_dias: atual.intervalo_dias - dias,
        anterior: {
          nota_id: anterior.nota_id,
          numero: anterior.numero,
          data: anterior.data,
          valor: anterior.valor,
        },
        atual: { nota_id: atual.nota_id, numero: atual.numero, data: atual.data, valor: atual.valor },
        frase:
          `${atual.descricao || atual.categoria} na placa ${atual.placa}: comprado de novo ` +
          `${dias} dia${dias === 1 ? '' : 's'} depois da compra anterior — o esperado pra ${atual.categoria} ` +
          `é ${atual.intervalo_dias} dias. Vale conferir se a peça falhou, se o serviço foi refeito ou ` +
          `se a placa/nota está trocada.`,
      });
    }
  }

  // Mais gritante primeiro (quem veio muito antes da hora), depois mais recente.
  achados.sort(
    (a, b) =>
      b.antecipacao_dias / b.intervalo_dias - a.antecipacao_dias / a.intervalo_dias ||
      (a.atual.data < b.atual.data ? 1 : -1)
  );
  return achados;
}

/** MAIÚSCULA sem acento — "ÓLEO" e "OLEO" precisam casar na classificação. */
function semAcentoUpper(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase();
}

/** Uma categoria de peça configurável (a tabela editável da Etapa 8). */
export interface RegraCategoriaPeca {
  categoria: string;
  /** Palavras que identificam a categoria no nome do item. */
  palavras: string[];
  /** A peça costuma servir entre anos da mesma geração? */
  compativel_entre_anos: boolean;
}

/**
 * Classifica um item numa categoria de peça pelo NOME (o sistema SUGERE; quem
 * confirma é o usuário — a tabela é editável). Casa por palavra-chave contida no
 * nome normalizado; ganha a palavra mais LONGA (a mais específica), pra "filtro
 * de ar condicionado" não virar só "filtro" quando existir regra melhor.
 * Devolve null quando nada casa.
 */
export function classificarPeca(
  nome: string | null | undefined,
  regras: RegraCategoriaPeca[]
): string | null {
  const alvo = semAcentoUpper(normalizarNomeProduto(nome));
  if (!alvo) return null;
  let melhor: { categoria: string; peso: number } | null = null;
  for (const r of regras) {
    for (const bruta of r.palavras) {
      const palavra = semAcentoUpper(normalizarNomeProduto(bruta));
      if (!palavra) continue;
      if (!alvo.includes(palavra)) continue;
      if (!melhor || palavra.length > melhor.peso) {
        melhor = { categoria: r.categoria, peso: palavra.length };
      }
    }
  }
  return melhor?.categoria ?? null;
}
