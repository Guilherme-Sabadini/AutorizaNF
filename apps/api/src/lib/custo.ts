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

// Acima desta diferença entre fornecedores, "o mesmo item" quase sempre NÃO é o
// mesmo item (peça de outro modelo/tamanho com nome parecido). A linha continua
// aparecendo, marcada — mas fora da conta da economia. Ver LinhaProduto.
const LIMIAR_SUSPEITA_PCT = 100;

// Faixa do MEIO: diferença relevante mas ainda plausível pro mesmo item — CONTA
// como oportunidade, mas com o aviso "confirme que é a mesma peça" (pode ser
// desconto de verdade OU peça trocada de nome parecido). Abaixo disso é normal.
const LIMIAR_CONFERIR_PCT = 45;

// Diferença absurda (≥5×, ou seja ≥400%): quase sempre QUANTIDADE lida 10×/100×
// errada na nota, não peça diferente nem preço real. Também fica fora da conta,
// mas com mensagem específica (o filtro de artefato por-fornecedor não pega o
// caso de 1 preço só por fornecedor). Alinhado com FATOR_ARTEFATO=5 (5× = 400%).
const LIMIAR_ERRO_QUANTIDADE_PCT = 400;

/** Centavos → "R$ 1.234,56" (só pras frases prontas em pt-BR desta camada). */
function reaisBr(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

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
  // ARREDONDA pra centavo INTEIRO na fonte (reforma Fase 1, "dinheiro sempre
  // inteiro"): a divisão produzia float que escorria pra todo o motor
  // (medianas, comparações, telas). O erro máximo é meio centavo por unidade
  // — irrelevante diante das tolerâncias de 5%+ das lentes — e em troca toda
  // conta descendente volta a ser aritmética de inteiros.
  if (valor_total != null && quantidade_e4 != null && quantidade_e4 > 0) {
    return Math.round((valor_total * 10000) / quantidade_e4);
  }
  if (valor_unitario_e6 != null && valor_unitario_e6 > 0) {
    return Math.round(valor_unitario_e6 / 10000);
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
    // "Conjunto" e "jogo" são a mesma coisa em peça automotiva (jogo de juntas =
    // conjunto de juntas). CJ ficava FORA do mapa e virava um balde isolado —
    // o mesmo item em JG e CJ nunca se encontrava na comparação (reforma Fase 1).
    CJ: 'JG', CONJ: 'JG', CJTO: 'JG', CONJUNTO: 'JG',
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

/** Dias distintos de compra (a prova de que existe REPETIÇÃO, não uma nota só). */
function diasDistintos(compras: CompraItem[]): number {
  return new Set(compras.map((c) => (c.data ?? '').slice(0, 10)).filter(Boolean)).size;
}

/**
 * Estima o volume anual (unidades) a partir das compras anteriores.
 *
 * ⚠️ REGRA DE HONESTIDADE (decisão do Guilherme, 23/07/2026): com UMA compra só
 * (ou várias no mesmo dia — que é a mesma manutenção) o sistema devolve **0** e
 * quem chama trata como "sem base pra projetar o ano". Antes, uma compra única
 * de 1 peça virava "12 por ano" e uma nota de 10.000 L de diesel virava
 * "120.000 L/ano" — números inventados que dominavam a ordenação da tela e o
 * ranking de fornecedores. Projeção só com repetição comprovada.
 */
function volumeAnual(compras: CompraItem[]): number {
  const qtdTotal = compras.reduce((s, c) => s + (c.quantidade > 0 ? c.quantidade : 0), 0);
  if (compras.length === 0 || qtdTotal <= 0) return 0;
  if (diasDistintos(compras) < 2) return 0; // compra única: não se projeta o ano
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
 * RAIZ do CNPJ (os 8 primeiros caracteres) — matriz e filial da MESMA empresa
 * compartilham a raiz. A área Custo agrupa por ela porque comparar "ALIS matriz"
 * com "ALIS filial" produzia oportunidade fantasma ("economize trocando de ALIS
 * para ALIS"). O resto do sistema (tela Fornecedores) já agrupava assim.
 */
export function raizCnpj(cnpj: string | null | undefined): string {
  const limpo = (cnpj ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  return limpo.slice(0, 8) || limpo;
}

// NCM dos VEÍCULOS INTEIROS (capítulo 87, posições 8701–8706): caminhão,
// trator, ônibus, automóvel, chassi com motor. É COMPRA DE BEM (capex), não
// custo de operação — uma nota dessas (ex.: caminhão de R$900 mil) engoliria o
// gasto real de manutenção nas lentes de Frota/Categoria. PEÇA de veículo é
// 8708 (autopeças) e NÃO entra aqui — continua sendo custo de operação (opex).
const NCM_AQUISICAO_VEICULO = new Set(['8701', '8702', '8703', '8704', '8705', '8706']);

/**
 * O item é a AQUISIÇÃO de um veículo inteiro (capex), não uma peça/serviço?
 * Decide pelo NCM (8701–8706 = veículo completo). Autopeça (8708) é opex → false.
 */
export function ehAquisicaoVeiculo(ncm: string | null | undefined): boolean {
  const n = (ncm ?? '').replace(/\D/g, '');
  return n.length >= 4 && NCM_AQUISICAO_VEICULO.has(n.slice(0, 4));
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

// ---- Fatia 3: preço ACORDADO (combinado) x preço pago ----

/** Tolerância de arredondamento: só é "furo" se passar disto do combinado. */
export const LIMIAR_ACORDADO_PCT = 2;

/** Um preço combinado com o fornecedor (linha da tabela precos_acordados). */
export interface PrecoAcordado {
  id: string;
  descricao: string;
  nome_norm: string;
  ncm: string | null;
  numero_peca: string | null;
  preco_centavos: number;
  unidade: string | null;
  vigente_de: string | null;
}

/** Um item da nota pronto pra comparar com o acordado (preço já por unidade). */
export interface ItemParaAcordado {
  descricao: string;
  ncm: string | null;
  unidade: string | null;
  preco_atual: number; // centavos por unidade
  quantidade_atual: number;
}

/** Um furo de preço combinado encontrado numa nota. */
export interface FuroAcordado {
  acordado_id: string;
  descricao: string;
  preco_acordado: number;
  preco_pago: number;
  excesso_pct: number;
  excesso_por_unidade: number;
  excesso_nesta_nota: number;
  contestacao: string;
}

/**
 * Um item da nota casa com um acordo? Regra CONSERVADORA (não acusar no escuro):
 *  - nome normalizado IGUAL (normalizarNomeProduto dos dois);
 *  - se AMBOS têm número de peça, precisam ser o mesmo;
 *  - se AMBOS têm unidade canônica, precisam ser a mesma (não compara L com UN);
 *  - o acordo já precisa estar vigente na data da compra (vigente_de <= data).
 */
function acordoCasaItem(
  acordo: PrecoAcordado,
  item: { nome_norm: string; ncm: string | null; unidade: string | null; numero_peca: string | null },
  data: string | null
): boolean {
  if (acordo.nome_norm !== item.nome_norm) return false;
  if (acordo.numero_peca && item.numero_peca && acordo.numero_peca !== item.numero_peca) return false;
  const uA = unidadeCanonica(acordo.unidade);
  const uI = unidadeCanonica(item.unidade);
  if (uA && uI && uA !== uI) return false;
  if (acordo.vigente_de && data && acordo.vigente_de.slice(0, 10) > data.slice(0, 10)) return false;
  return true;
}

/**
 * Compara os itens de UMA nota com os preços ACORDADOS do fornecedor e devolve
 * os FUROS (pagou acima do combinado, além da tolerância de arredondamento).
 * `data` é a data da compra (pra respeitar o vigente_de do acordo). Ordena do
 * maior custo nesta nota pro menor.
 */
export function avaliarPrecosAcordados(
  itens: ItemParaAcordado[],
  acordos: PrecoAcordado[],
  opts?: { data?: string | null }
): FuroAcordado[] {
  if (acordos.length === 0) return [];
  const data = opts?.data ?? null;
  const furos: FuroAcordado[] = [];

  for (const item of itens) {
    if (!(item.preco_atual > 0)) continue;
    const chave = {
      nome_norm: normalizarNomeProduto(item.descricao),
      ncm: item.ncm,
      unidade: item.unidade,
      numero_peca: extrairNumeroPeca(item.descricao),
    };
    // Entre os acordos que casam, o MAIS CARO combinado é o mais recente/específico
    // — mas o que importa é achar QUALQUER acordo válido; se houver vários,
    // usa o de MENOR preço combinado (mais exigente = mais protege o Guilherme).
    const candidatos = acordos.filter((a) => acordoCasaItem(a, chave, data));
    if (candidatos.length === 0) continue;
    const acordo = candidatos.reduce((min, a) => (a.preco_centavos < min.preco_centavos ? a : min));

    if (item.preco_atual <= acordo.preco_centavos * (1 + LIMIAR_ACORDADO_PCT / 100)) continue;

    const excesso_por_unidade = Math.round(item.preco_atual - acordo.preco_centavos);
    const excesso_pct = Math.round((item.preco_atual / acordo.preco_centavos - 1) * 100);
    const excesso_nesta_nota = Math.round(excesso_por_unidade * Math.max(item.quantidade_atual, 0));
    const cUn = reaisUnidade(acordo.preco_centavos, acordo.unidade ?? item.unidade);
    const pUn = reaisUnidade(item.preco_atual, item.unidade);
    furos.push({
      acordado_id: acordo.id,
      descricao: acordo.descricao || item.descricao,
      preco_acordado: acordo.preco_centavos,
      preco_pago: item.preco_atual,
      excesso_pct,
      excesso_por_unidade,
      excesso_nesta_nota,
      contestacao:
        `Olá! Tínhamos combinado ${cUn} para "${acordo.descricao || item.descricao}", ` +
        `mas esta nota veio a ${pUn} (${excesso_pct}% acima do combinado). Podem ajustar, por favor? Obrigado.`,
    });
  }

  furos.sort((a, b) => b.excesso_nesta_nota - a.excesso_nesta_nota);
  return furos;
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
  // --- Enriquecimento (Fatia 2 do lote de melhorias) ---
  // Campos OPCIONAIS: os consumidores antigos (série/ranking/comparar/painel)
  // simplesmente os ignoram; quem precisa (filtros, melhor-por-categoria,
  // comparar-por-modelo) lê daqui sem uma 2ª viagem ao banco.
  /** UF do emitente (de onde vem o produto) — F4. Pode ser null. */
  uf?: string | null;
  /** Município do emitente (0060): código IBGE + nome. A base do "mesma
   * cidade" das oportunidades regionais (decisão do Guilherme 26/07). */
  cmun?: string | null;
  municipio?: string | null;
  /** Placa da nota (liga a nota ao veículo/modelo). Pode ser null. */
  placa?: string | null;
  /** Status da nota — pra deixar 'recusada' fora da comparação de preço. */
  status?: string | null;
  /** Modelo já NORMALIZADO do veículo da placa (normalizarModelo) — F5. */
  modelo?: string | null;
  /** Ano-modelo do veículo — F5 (compatibilidade entre anos). */
  ano?: number | null;
  /** Categoria CONFIRMADA no item canônico; null = usar a sugestão por nome. */
  categoria_confirmada?: string | null;
  /**
   * O item canônico deste item foi FUNDIDO À MÃO por uma pessoa (na tela
   * "Itens"), e não só criado automaticamente pela chave ncm|nome|unidade.
   * É a única prova de que alguém olhou e disse "é a mesma peça" — usada pra
   * desligar o alerta de "confira se é a mesma peça".
   */
  identidade_confirmada?: boolean;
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
  /** CNPJ representativo (a unidade que mais forneceu, quando há matriz+filial). */
  cnpj: string;
  /** Raiz do CNPJ — a EMPRESA (matriz e filiais juntas). */
  raiz: string;
  fornecedor: string;
  /** Nome do produto COMO ESTE fornecedor chama (pra você conferir se é o mesmo). */
  descricao: string;
  /** Mediana do preço unitário em centavos (já sem artefatos de escala). */
  preco: number;
  compras: number;
  /** Quantas unidades (matriz/filiais) desta empresa forneceram o item. */
  unidades: number;
  /** Unidades/ano estimadas deste fornecedor. 0 = sem base pra projetar. */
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

/** Em que pé está a comparação de um produto entre fornecedores. */
export type EstadoComparacao =
  /** 2+ fornecedores vendem e um é mais barato — dá pra economizar. */
  | 'oportunidade'
  /** 2+ fornecedores vendem e custa igual — comparado, sem diferença. */
  | 'empate'
  /** Só um fornecedor vende isso — não existe com quem comparar. */
  | 'sem_comparacao';

/**
 * Uma linha do PANORAMA de produtos: o mesmo grupo que vira "oportunidade",
 * mas SEM esconder nada — inclusive o que empatou e o que só tem um
 * fornecedor. É o que sustenta o modo "Tudo" da tela: em vez de sumir, o
 * produto aparece com o estado e o MOTIVO escrito em português.
 */
export interface LinhaProduto extends OportunidadeEconomia {
  estado: EstadoComparacao;
  /** Frase pronta explicando por que está nesse estado. */
  motivo: string;
  /** Total de compras (linhas de nota) somadas no grupo. */
  compras: number;
  /** Notas fiscais distintas no grupo (repetição de verdade). */
  notas: number;
  /** Quantas linhas foram ignoradas por quantidade suspeita (artefato de escala). */
  artefatos_ignorados: number;
  /**
   * Diferença grande demais pra ser o mesmo item (≥ LIMIAR_SUSPEITA_PCT). Quase
   * sempre é peça de modelo/tamanho diferente com nome parecido. A linha aparece
   * marcada e FICA DE FORA da soma de economia até alguém confirmar (juntar os
   * itens na tela "Itens" — aí a chave vira canônica e a suspeita cai sozinha).
   */
  suspeita_item_diferente: boolean;
  /**
   * Grau de confiança de que os fornecedores estão vendendo O MESMO item,
   * derivado do tamanho da diferença de preço (o único sinal objetivo que temos
   * sem alguém confirmar à mão). Do mais tranquilo ao mais grave:
   *  - 'ok'             → diferença normal de mercado; é oportunidade real.
   *  - 'conferir'       → diferença relevante (45–100%); CONTA, mas confirme que
   *                       é a mesma peça (pode ser variação boa OU item trocado).
   *  - 'suspeita'       → diferença grande (100–400%); provável peça diferente de
   *                       nome parecido; FORA da conta até confirmar.
   *  - 'erro_quantidade'→ diferença absurda (≥400% ≈ 5×); quase sempre quantidade
   *                       lida 10×/100× errada na nota; FORA da conta.
   * `identidade_confirmada` (alguém fundiu à mão) zera tudo pra 'ok'.
   */
  alerta_identidade: 'ok' | 'conferir' | 'suspeita' | 'erro_quantidade';
  /** True quando a economia anual foi projetada em cima de repetição real. */
  projecao_confiavel: boolean;
}

/**
 * Varre TODOS os grupos de produto e diz em que pé cada um está — inclusive os
 * que não rendem economia. Nada é descartado em silêncio: o que antes sumia
 * (empate, um fornecedor só) agora volta com `estado` + `motivo`.
 *
 * Blindagens que continuam valendo (nunca comparar coisa diferente):
 *  - só compara itens com a MESMA unidade canônica (não mistura litro com peça);
 *  - descarta artefato de escala (quantidade 10×/100× errada) por fornecedor,
 *    mas agora CONTA quantos foram, pra tela poder mostrar.
 */
export function panoramaProdutos(itens: ItemHistorico[]): LinhaProduto[] {
  const porProduto = agruparPorProduto(itens);

  const linhas: LinhaProduto[] = [];
  for (const [chave, grupo] of porProduto) {
    const ncm = grupo.find((g) => g.ncm)?.ncm ?? '';
    const unidadeDom = nomeMaisComum(grupo.map((g) => g.unidade ?? '')) || null;
    const doGrupo = grupo.filter((g) => (g.unidade ?? '') === (unidadeDom ?? ''));

    // Agrupa por EMPRESA (raiz do CNPJ), não por CNPJ: matriz e filial são a
    // mesma negociação — separá-las inventava "economia" trocando de A pra A.
    const porEmpresa = new Map<string, ItemHistorico[]>();
    for (const it of doGrupo) {
      if (!it.cnpj) continue;
      const raiz = raizCnpj(it.cnpj);
      const lista = porEmpresa.get(raiz) ?? [];
      lista.push(it);
      porEmpresa.set(raiz, lista);
    }

    const fornecedores: PrecoDeFornecedor[] = [];
    let artefatos = 0;
    for (const [raiz, its] of porEmpresa) {
      const precos = filtrarArtefatosDeEscala(its.map((i) => i.preco));
      artefatos += its.length - precos.length;
      if (precos.length === 0) continue;
      const compras: CompraItem[] = its.map((i) => ({
        data: i.data,
        preco: i.preco,
        quantidade: i.quantidade,
      }));
      const cnpjs = its.map((i) => i.cnpj ?? '').filter(Boolean);
      fornecedores.push({
        cnpj: nomeMaisComum(cnpjs) || cnpjs[0] || raiz,
        raiz,
        fornecedor: its.find((i) => i.fornecedor)?.fornecedor ?? raiz,
        descricao: nomeMaisComum(its.map((i) => i.descricao)),
        preco: mediana(precos),
        compras: its.length,
        unidades: new Set(cnpjs).size,
        volume_anual: volumeAnual(compras),
      });
    }
    if (fornecedores.length === 0) continue; // sem preço nenhum: não há o que dizer
    fornecedores.sort((a, b) => a.preco - b.preco);

    const mais_barato = fornecedores[0];
    const mais_caro = fornecedores[fornecedores.length - 1];
    const numero_peca =
      doGrupo.map((g) => extrairNumeroPeca(g.descricao)).find((n): n is string => !!n) ?? null;
    const compras = doGrupo.length;
    const notas = new Set(doGrupo.map((g) => g.nota_id ?? '').filter(Boolean)).size;

    const diferenca_pct =
      mais_barato.preco > 0 ? Math.round((mais_caro.preco / mais_barato.preco - 1) * 100) : 0;
    // Só dispensa a suspeita quando uma PESSOA fundiu os itens à mão. O item
    // canônico sozinho não vale: ele é criado automaticamente pela chave
    // ncm|nome|unidade — que é exatamente o casamento que pode estar errado.
    const confirmadoPorPessoa = chave.startsWith('c:') && doGrupo.some((g) => g.identidade_confirmada);

    // Grau de confiança pela diferença de preço (ver o campo alerta_identidade).
    let alerta_identidade: LinhaProduto['alerta_identidade'] = 'ok';
    if (!confirmadoPorPessoa && fornecedores.length >= 2) {
      if (diferenca_pct >= LIMIAR_ERRO_QUANTIDADE_PCT) alerta_identidade = 'erro_quantidade';
      else if (diferenca_pct >= LIMIAR_SUSPEITA_PCT) alerta_identidade = 'suspeita';
      else if (diferenca_pct >= LIMIAR_CONFERIR_PCT) alerta_identidade = 'conferir';
    }
    // "Suspeita" (fora da conta) = os dois níveis graves; 'conferir' ainda CONTA.
    const suspeita_item_diferente =
      alerta_identidade === 'suspeita' || alerta_identidade === 'erro_quantidade';

    let estado: EstadoComparacao;
    let motivo: string;
    if (fornecedores.length < 2) {
      estado = 'sem_comparacao';
      motivo = `Só ${mais_barato.fornecedor} forneceu este item — não há com quem comparar preço.`;
    } else if (mais_barato.preco >= mais_caro.preco) {
      estado = 'empate';
      motivo = `${fornecedores.length} fornecedores cobram o mesmo preço por este item — comparado, sem diferença.`;
    } else {
      estado = 'oportunidade';
      if (alerta_identidade === 'erro_quantidade') {
        motivo = `Diferença de ${diferenca_pct}% entre ${mais_barato.fornecedor} e ${mais_caro.fornecedor} — grande demais pra ser preço. Quase sempre é quantidade digitada errada na nota (10×/100×). Confira a nota; fora da conta da economia.`;
      } else if (alerta_identidade === 'suspeita') {
        motivo = `Diferença de ${diferenca_pct}% entre ${mais_barato.fornecedor} e ${mais_caro.fornecedor} — grande demais pro mesmo item. Confira se não é peça de outro modelo com nome parecido; até confirmar, não entra na conta da economia.`;
      } else if (alerta_identidade === 'conferir') {
        motivo = `${mais_barato.fornecedor} é o mais barato (${diferenca_pct}% abaixo do mais caro). Diferença relevante — confirme que é a mesma peça antes de trocar.`;
      } else {
        motivo = `${mais_barato.fornecedor} é o mais barato entre ${fornecedores.length} fornecedores.`;
      }
    }

    // Projeção só com repetição comprovada (volume_anual > 0) e sem suspeita.
    const podeProjetar =
      estado === 'oportunidade' &&
      !suspeita_item_diferente &&
      fornecedores.some((f) => f.preco > mais_barato.preco && f.volume_anual > 0);

    const economia_anual = podeProjetar
      ? Math.round(
          fornecedores.reduce(
            (soma, f) =>
              soma + (f.preco > mais_barato.preco ? (f.preco - mais_barato.preco) * f.volume_anual : 0),
            0
          )
        )
      : 0;

    linhas.push({
      chave,
      ncm,
      numero_peca,
      descricao: nomeMaisComum(doGrupo.map((g) => g.descricao)),
      unidade: unidadeDom,
      fornecedores,
      mais_barato,
      economia_pct: estado === 'oportunidade' ? diferenca_pct : 0,
      economia_por_unidade: estado === 'oportunidade' ? Math.round(mais_caro.preco - mais_barato.preco) : 0,
      economia_anual,
      estado,
      motivo,
      compras,
      notas,
      artefatos_ignorados: artefatos,
      suspeita_item_diferente,
      alerta_identidade,
      projecao_confiavel: podeProjetar,
    });
  }

  // Oportunidade primeiro (maior economia), depois o resto por nº de compras —
  // no modo "Tudo" o que urge continua no topo.
  const peso: Record<EstadoComparacao, number> = { oportunidade: 0, empate: 1, sem_comparacao: 2 };
  return linhas.sort(
    (a, b) =>
      peso[a.estado] - peso[b.estado] ||
      b.economia_anual - a.economia_anual ||
      b.economia_pct - a.economia_pct ||
      b.compras - a.compras
  );
}

/**
 * Compara o MESMO tipo de produto (agrupado por NCM) entre fornecedores e acha
 * onde dá pra economizar. Blindagens contra mentira em cima de dinheiro:
 *  - só compara itens com a MESMA unidade canônica (não mistura litro com peça);
 *  - descarta artefato de escala (quantidade 10×/100× errada) por fornecedor;
 *  - devolve o NOME de cada fornecedor pro produto → dá pra CONFERIR se é o
 *    mesmo item de verdade (NCM agrupa famílias, ex.: pneu 295 e 275).
 * Precisa de ≥2 fornecedores com preço válido; se todos custam igual, ignora.
 *
 * É a lente "só o que importa" de `panoramaProdutos` — quem quiser ver o que
 * empatou ou só tem um fornecedor usa o panorama.
 */
export function compararProdutosEntreFornecedores(itens: ItemHistorico[]): OportunidadeEconomia[] {
  // Uma implementação só (o panorama) — assim a lente enxuta e a lente 'Tudo'
  // NUNCA discordam sobre o mesmo produto.
  return panoramaProdutos(itens)
    .filter((l) => l.estado === 'oportunidade' && !l.suspeita_item_diferente)
    .map(
      ({
        estado,
        motivo,
        compras,
        notas,
        artefatos_ignorados,
        suspeita_item_diferente,
        alerta_identidade,
        projecao_confiavel,
        ...op
      }) => op
    );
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

/** Em que pé está o preço de um produto no MESMO fornecedor, ao longo do tempo. */
export type EstadoMovimento =
  /** Subiu acima do limiar — é o que a lente "Subiu" mostra. */
  | 'subiu'
  /** Caiu acima do limiar — boa notícia, é a lente "Melhorou". */
  | 'caiu'
  /** Tem histórico e o preço se manteve (ou mexeu abaixo do limiar). */
  | 'neutro'
  /** Só uma compra: dá pra saber o preço, não dá pra saber se mudou. */
  | 'historico_curto'
  /**
   * O fornecedor usa o MESMO código pra produtos diferentes (ex.: uma nota com
   * 19 peças distintas, todas com cProd '0001'). Não dá pra acompanhar preço por
   * esse código — o sistema avisa em vez de inventar uma variação.
   */
  | 'codigo_reutilizado'

/**
 * Uma linha do PANORAMA de preço no tempo. Mesmo conteúdo do `MudancaPreco`,
 * mas sem esconder o que não subiu: `variacao_pct` vem COM SINAL (negativo =
 * caiu) e `estado` diz em que pé está, com o motivo escrito.
 */
export interface LinhaMovimento {
  chave: string
  cnpj: string | null
  fornecedor: string | null
  descricao: string
  unidade: string | null
  /** Baseline (o que era normal), centavos/unidade. null sem histórico. */
  preco_anterior: number | null
  /** Preço mais recente, centavos/unidade. */
  preco_atual: number
  /** COM SINAL: positivo subiu, negativo caiu, 0 parado. */
  variacao_pct: number
  /** pico × degrau × estavel; null quando não deu pra analisar. */
  classificacao: ClassePreco | null
  /** Impacto em 12 meses no seu volume (centavos). Negativo = você economiza. */
  impacto_anual: number
  estado: EstadoMovimento
  motivo: string
  /** Quantas compras sustentam a leitura — NOTAS distintas, não linhas. */
  compras: number
  /** Linhas de item somadas (uma nota pode trazer o produto em várias linhas). */
  linhas: number
  /** Linhas ignoradas por quantidade suspeita (artefato de escala). */
  artefatos_ignorados: number
  /** Data da compra mais recente (AAAA-MM-DD). */
  ultima_compra: string
}

/**
 * Varre TODO produto (fornecedor + código) e diz o que aconteceu com o preço —
 * subiu, caiu, ficou parado ou ainda não dá pra saber. Nada é descartado em
 * silêncio: o que antes sumia (estável e queda) volta com estado e motivo.
 *
 * O `limiarPct` só decide o RÓTULO (o que conta como movimento de verdade);
 * a linha aparece de qualquer jeito.
 */
export function panoramaMovimento(itens: ItemHistorico[], limiarPct = LIMIAR_PCT): LinhaMovimento[] {
  const porProduto = new Map<string, ItemHistorico[]>()
  for (const it of itens) {
    if (!it.codigo || !it.cnpj || !(it.preco > 0)) continue
    const chave = `${it.cnpj}::${it.codigo}`
    const lista = porProduto.get(chave) ?? []
    lista.push(it)
    porProduto.set(chave, lista)
  }

  const linhas: LinhaMovimento[] = []
  for (const [chave, its] of porProduto) {
    // Tira artefato de escala mantendo a data de cada ponto (pra série temporal).
    const ref = mediana(its.map((i) => i.preco))
    const limpos =
      ref > 0 ? its.filter((i) => i.preco / ref < FATOR_ARTEFATO && i.preco / ref > 1 / FATOR_ARTEFATO) : its
    const usados = limpos.length > 0 ? limpos : its
    const artefatos = its.length - usados.length

    // ── UMA NOTA = UM PONTO na série ──────────────────────────────────────
    // Duas linhas da MESMA nota não são "o preço mudando no tempo" — é a mesma
    // compra. Tratá-las como pontos distintos era o que fazia a tela gritar
    // "subiu 757%" em cima de duas linhas da mesma nota fiscal (e "caiu 31%"
    // comparando bomba de óleo com trava-rosca numa nota de 19 peças).
    const porNota = new Map<string, ItemHistorico[]>()
    for (const i of usados) {
      const k = i.nota_id ?? `${i.data}|${i.preco}`
      const l = porNota.get(k) ?? []
      l.push(i)
      porNota.set(k, l)
    }

    // Mesma nota trazendo NOMES diferentes sob o mesmo código = o código não
    // identifica produto nenhum. Não dá pra acompanhar preço; o sistema avisa.
    // Olha as linhas ORIGINAIS (`its`), não as filtradas: quando os produtos são
    // muito diferentes entre si, o filtro de artefato de escala derruba parte
    // deles e a bagunça passaria despercebida.
    const linhasPorNotaCrua = new Map<string, ItemHistorico[]>()
    for (const i of its) {
      const k = i.nota_id ?? `${i.data}|${i.preco}`
      const l = linhasPorNotaCrua.get(k) ?? []
      l.push(i)
      linhasPorNotaCrua.set(k, l)
    }
    let codigoReutilizado = false
    for (const doNota of linhasPorNotaCrua.values()) {
      if (doNota.length > 1 && new Set(doNota.map((i) => normalizarNomeProduto(i.descricao))).size > 1) {
        codigoReutilizado = true
        break
      }
    }

    const pontos: ItemHistorico[] = [...porNota.values()].map((doNota) => ({
      ...doNota[0],
      preco: mediana(doNota.map((i) => i.preco)),
      quantidade: doNota.reduce((s, i) => s + (i.quantidade > 0 ? i.quantidade : 0), 0),
    }))

    const ordenados = [...pontos].sort((a, b) => (a.data < b.data ? -1 : 1))
    const recente = ordenados[ordenados.length - 1]
    const base = {
      chave: `f:${chave}`,
      cnpj: recente.cnpj,
      fornecedor: recente.fornecedor,
      descricao: nomeMaisComum(usados.map((i) => i.descricao)),
      unidade: recente.unidade,
      compras: pontos.length,
      linhas: usados.length,
      artefatos_ignorados: artefatos,
      ultima_compra: recente.data,
    }

    if (codigoReutilizado) {
      linhas.push({
        ...base,
        preco_anterior: null,
        preco_atual: Math.round(recente.preco),
        variacao_pct: 0,
        classificacao: null,
        impacto_anual: 0,
        estado: 'codigo_reutilizado',
        motivo:
          `${recente.fornecedor ?? 'O fornecedor'} usa o mesmo código (${chave.split('::')[1] || '—'}) ` +
          `pra produtos diferentes na mesma nota — não dá pra acompanhar o preço por esse código. ` +
          `Compare esses itens pela lente de preço entre fornecedores.`,
      })
      continue
    }

    // Uma compra só: dá pra dizer o preço, não dá pra dizer se mudou.
    if (pontos.length < 2) {
      linhas.push({
        ...base,
        preco_anterior: null,
        preco_atual: Math.round(recente.preco),
        variacao_pct: 0,
        classificacao: null,
        impacto_anual: 0,
        estado: 'historico_curto',
        motivo:
          usados.length > 1
            ? `Todas as ${usados.length} linhas vieram na MESMA nota — é uma compra só, ainda não dá pra comparar preço.`
            : 'Só uma compra registrada — falta uma segunda pra comparar preço.',
      })
      continue
    }

    const analise = analisarSeriePreco(pontos.map((i) => ({ data: i.data, preco: i.preco })))
    const compras: CompraItem[] = pontos.map((i) => ({
      data: i.data,
      preco: i.preco,
      quantidade: i.quantidade,
    }))
    if (!analise) {
      linhas.push({
        ...base,
        preco_anterior: null,
        preco_atual: Math.round(recente.preco),
        variacao_pct: 0,
        classificacao: null,
        impacto_anual: 0,
        estado: 'historico_curto',
        motivo: 'Histórico curto demais pra afirmar movimento de preço.',
      })
      continue
    }

    const variacao = analise.variacao_pct
    const impacto = Math.round((analise.atual - analise.baseline) * volumeAnual(compras))
    let estado: EstadoMovimento
    let motivo: string
    if (variacao >= limiarPct) {
      estado = 'subiu'
      motivo =
        analise.classificacao === 'degrau'
          ? `Subiu ${variacao}% e ficou nesse patamar (degrau).`
          : `Subiu ${variacao}% na última compra (pico — confira se veio pra ficar).`
    } else if (variacao <= -limiarPct) {
      estado = 'caiu'
      motivo =
        impacto < 0
          ? `Caiu ${Math.abs(variacao)}% — no seu volume, isso economiza ${reaisBr(Math.abs(impacto))} no ano.`
          : `Caiu ${Math.abs(variacao)}%.`
    } else {
      estado = 'neutro'
      motivo =
        variacao === 0
          ? `Mesmo preço nas ${pontos.length} compras — sem mudança.`
          : `Mexeu só ${Math.abs(variacao)}% em ${pontos.length} compras — dentro do normal (limiar de ${limiarPct}%).`
    }

    linhas.push({
      ...base,
      preco_anterior: Math.round(analise.baseline),
      preco_atual: Math.round(analise.atual),
      variacao_pct: variacao,
      classificacao: analise.classificacao,
      impacto_anual: impacto,
      estado,
      motivo,
    })
  }

  // Quem custa mais caro no ano primeiro; depois quem mais economiza; neutro e
  // histórico curto por último (mas presentes).
  const peso: Record<EstadoMovimento, number> = {
    subiu: 0,
    caiu: 1,
    neutro: 2,
    historico_curto: 3,
    codigo_reutilizado: 4,
  }
  return linhas.sort(
    (a, b) =>
      peso[a.estado] - peso[b.estado] ||
      (a.estado === 'caiu' ? a.impacto_anual - b.impacto_anual : b.impacto_anual - a.impacto_anual) ||
      b.compras - a.compras
  )
}

/**
 * "O que mudou de preço": pra cada produto (fornecedor + código) com histórico,
 * detecta SUBIDA (pico × degrau) e projeta o impacto anual. Descarta artefato de
 * escala antes de analisar. Só subidas (foco em custo pra cima); ordenado pelo
 * impacto no ano.
 *
 * É a lente "só o que importa" de `panoramaMovimento` — queda, preço parado e
 * histórico curto saem por lá.
 */
export function mudancasDePreco(itens: ItemHistorico[]): MudancaPreco[] {
  return panoramaMovimento(itens)
    .filter((l) => l.estado === 'subiu' && l.classificacao && l.classificacao !== 'estavel')
    .map((l) => ({
      chave: l.chave,
      cnpj: l.cnpj,
      fornecedor: l.fornecedor,
      descricao: l.descricao,
      unidade: l.unidade,
      preco_anterior: l.preco_anterior ?? 0,
      preco_atual: l.preco_atual,
      variacao_pct: l.variacao_pct,
      classificacao: l.classificacao as ClassePreco,
      impacto_anual: l.impacto_anual,
    }))
    .sort((a, b) => b.impacto_anual - a.impacto_anual)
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
  /**
   * Gasto REALMENTE fora da curva da frota — outlier de Tukey (acima de
   * P75 + 1,5×IQR). NÃO é "acima da média" (isso marcaria quase todo mundo); é
   * o teste de outlier de boxplot. Precisa de ≥5 veículos pra ter curva; senão
   * ninguém é marcado. Capex já sai antes, então não contamina a régua.
   */
  alto: boolean;
}

/**
 * Custo por veículo no período. `dias`=null → tudo (sem comparação com o
 * anterior). O gasto de uma nota é dividido igualmente entre suas placas.
 */
export function custoPorVeiculo(
  notas: NotaVeiculo[],
  itens: ItemVeiculo[],
  opts: { agora: number; dias: number | null; capexNotaIds?: Set<string> }
): CustoVeiculo[] {
  const janela = opts.dias != null ? opts.dias * MS_DIA : null;
  const inicioAtual = janela != null ? opts.agora - janela : -Infinity;
  const inicioPrior = janela != null ? opts.agora - 2 * janela : -Infinity;
  const capex = opts.capexNotaIds ?? new Set<string>();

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
    if (capex.has(n.id)) continue; // aquisição de veículo não é custo de operação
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
      alto: false, // definido abaixo, quando há frota suficiente pra ter "curva"
    });
  }
  lista.sort((x, y) => y.total - x.total);

  // "Gasto alto" = OUTLIER DE VERDADE (regra de Tukey do boxplot: acima de
  // P75 + 1,5×IQR), não "acima da média" — que marcaria quase toda a frota
  // quando a mediana é puxada pra baixo por veículos de 1–2 notinhas. Só marca
  // com ≥5 veículos (senão não há curva) e exige o gasto ser >0 acima do teto.
  const limite = tetoOutlierTukey(lista.map((v) => v.total));
  if (limite != null) {
    for (const v of lista) v.alto = v.total > limite;
  }
  return lista;
}

/** P-ésimo percentil (0–100) de uma lista, por interpolação linear. */
function percentil(valores: number[], p: number): number {
  const ord = [...valores].filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (ord.length === 0) return 0;
  if (ord.length === 1) return ord[0];
  const pos = (p / 100) * (ord.length - 1);
  const base = Math.floor(pos);
  const resto = pos - base;
  return ord[base] + (ord[base + 1] !== undefined ? resto * (ord[base + 1] - ord[base]) : 0);
}

/**
 * Teto de outlier de Tukey (P75 + 1,5×IQR) pra marcar "gasto alto" sem gritar
 * lobo. Devolve null quando há menos de 5 pontos (sem curva, ninguém é outlier).
 */
export function tetoOutlierTukey(valores: number[]): number | null {
  const v = valores.filter((x) => Number.isFinite(x) && x > 0);
  if (v.length < 5) return null;
  const q1 = percentil(v, 25);
  const q3 = percentil(v, 75);
  const iqr = q3 - q1;
  return q3 + 1.5 * iqr;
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
  /** CNPJ representativo da empresa (a unidade que mais forneceu). */
  cnpj: string;
  /** Raiz do CNPJ — a chave de verdade: matriz e filiais contam como UMA empresa. */
  raiz: string;
  /** Quantas unidades (matriz/filiais) desta empresa aparecem no histórico. */
  unidades: number;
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
    /** CNPJ → quantas linhas (pra escolher a unidade representativa). */
    cnpjs: Map<string, number>;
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
  const de = (raiz: string, nome: string | null): Acc => {
    let a = acc.get(raiz);
    if (!a) {
      a = {
        fornecedor: nome ?? raiz,
        cnpjs: new Map(),
        gasto: 0,
        produtos: new Set(),
        comparados: 0,
        barato: 0,
        caro: 0,
        sobrepreco: 0,
        somaRazao: 0,
        nRazao: 0,
      };
      acc.set(raiz, a);
    }
    if (nome && a.fornecedor === raiz) a.fornecedor = nome;
    return a;
  };

  // Gasto e nº de produtos: conta TODO item com preço, comparável ou não.
  for (const it of itens) {
    if (!it.cnpj || !(it.preco > 0)) continue;
    const a = de(raizCnpj(it.cnpj), it.fornecedor);
    a.gasto += it.preco * (it.quantidade > 0 ? it.quantidade : 0);
    a.cnpjs.set(it.cnpj, (a.cnpjs.get(it.cnpj) ?? 0) + 1);
    const chave = chaveProduto(it);
    if (chave) a.produtos.add(chave);
  }

  // Comparação: usa o PANORAMA e conta também o EMPATE como comparado — dois
  // fornecedores que cobram igual FORAM comparados; tratar isso como "não deu
  // pra comparar" faria o fornecedor honesto parecer desconhecido. Grupo com um
  // fornecedor só continua de fora (aí realmente não há comparação).
  // Grupo com SUSPEITA de item diferente também fica de fora: pontuar um
  // fornecedor por "cobrar 170% a mais" numa peça que provavelmente nem é a
  // mesma seria acusar no escuro (foi o que inflava o índice de preço).
  for (const o of panoramaProdutos(itens).filter(
    (l) => (l.estado === 'oportunidade' || l.estado === 'empate') && !l.suspeita_item_diferente
  )) {
    const barato = o.mais_barato;
    const caro = o.fornecedores[o.fornecedores.length - 1];
    for (const f of o.fornecedores) {
      const a = de(f.raiz, f.fornecedor);
      a.comparados += 1;
      if (f.raiz === barato.raiz) a.barato += 1;
      if (f.raiz === caro.raiz && caro.preco > barato.preco) a.caro += 1;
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
  for (const [raiz, a] of acc) {
    const principal = [...a.cnpjs.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? raiz;
    lista.push({
      cnpj: principal,
      raiz,
      unidades: a.cnpjs.size,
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
  // Quem tem mais dinheiro na mesa primeiro. Como a projeção anual só existe
  // com repetição comprovada, o desempate seguinte é o ÍNDICE DE PREÇO (quanto
  // acima do mais barato ele cobra) — que não depende de volume estimado — e só
  // então o gasto.
  lista.sort(
    (x, y) =>
      y.sobrepreco_anual - x.sobrepreco_anual ||
      (y.indice_preco ?? 0) - (x.indice_preco ?? 0) ||
      y.gasto_total - x.gasto_total
  );
  return lista;
}

/** Um item em que UM fornecedor cobra mais que o mais barato (munição de negociação). */
export interface ItemCaroFornecedor {
  chave: string;
  descricao: string;
  unidade: string | null;
  /** Preço deste fornecedor (centavos/unidade). */
  seu_preco: number;
  /** Menor preço entre os fornecedores comparáveis. */
  menor_preco: number;
  /** Quem tem o menor preço. */
  menor_fornecedor: string;
  /** Quanto acima do mais barato (%). */
  diferenca_pct: number;
  /** Sobrepreço projetado em 12 meses no volume DESTE fornecedor (centavos). 0 sem base. */
  sobrepreco_anual: number;
}

export interface DetalheFornecedorCusto {
  /** Itens em que ele cobra mais, do maior sobrepreço/diferença pro menor. */
  itens: ItemCaroFornecedor[];
  /** Soma do sobrepreço anual projetado. */
  total_sobrepreco: number;
}

/**
 * Onde um fornecedor (por RAIZ de CNPJ) cobra MAIS que o mais barato, item a
 * item — é o que sustenta uma conversa de negociação ("neste filtro você cobra
 * X, o mercado cobra Y"). Reusa `panoramaProdutos` (mesmas travas: unidade,
 * artefato de escala, matriz/filial junta, item duvidoso de fora), então nunca
 * discorda das lentes. Só entra o que dá pra comparar e onde ele não é o mais
 * barato.
 */
export function itensCarosDoFornecedor(itens: ItemHistorico[], cnpjOuRaiz: string): DetalheFornecedorCusto {
  const alvo = raizCnpj(cnpjOuRaiz);
  const saida: ItemCaroFornecedor[] = [];
  for (const l of panoramaProdutos(itens)) {
    if (l.estado !== 'oportunidade' || l.suspeita_item_diferente) continue;
    const seu = l.fornecedores.find((f) => f.raiz === alvo);
    if (!seu || seu.preco <= l.mais_barato.preco) continue;
    saida.push({
      chave: l.chave,
      descricao: l.descricao,
      unidade: l.unidade,
      seu_preco: Math.round(seu.preco),
      menor_preco: Math.round(l.mais_barato.preco),
      menor_fornecedor: l.mais_barato.fornecedor,
      diferenca_pct: Math.round((seu.preco / l.mais_barato.preco - 1) * 100),
      sobrepreco_anual: Math.round((seu.preco - l.mais_barato.preco) * seu.volume_anual),
    });
  }
  saida.sort((a, b) => b.sobrepreco_anual - a.sobrepreco_anual || b.diferenca_pct - a.diferenca_pct);
  return { itens: saida, total_sobrepreco: saida.reduce((s, i) => s + i.sobrepreco_anual, 0) };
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
  /** True quando os dois CNPJs são a MESMA empresa (matriz × filial). */
  mesma_empresa: boolean;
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
    mesma_empresa: false,
  };
  if (!cnpjA || !cnpjB || cnpjA === cnpjB) return vazio;

  // Comparar por EMPRESA (raiz do CNPJ): matriz × filial da mesma empresa não é
  // comparação de fornecedor, é a mesma negociação.
  const raizA = raizCnpj(cnpjA);
  const raizB = raizCnpj(cnpjB);
  if (raizA === raizB) return { ...vazio, mesma_empresa: true };

  const grupos = agruparPorProduto(
    itens.filter((i) => raizCnpj(i.cnpj) === raizA || raizCnpj(i.cnpj) === raizB)
  );
  const linhas: LinhaComparacao[] = [];

  for (const [chave, grupo] of grupos) {
    // Mesma trava do resto: só compara dentro da MESMA unidade canônica.
    const unidade = nomeMaisComum(grupo.map((g) => g.unidade ?? '')) || null;
    const doGrupo = grupo.filter((g) => (g.unidade ?? '') === (unidade ?? ''));
    const ladoA = doGrupo.filter((g) => raizCnpj(g.cnpj) === raizA);
    const ladoB = doGrupo.filter((g) => raizCnpj(g.cnpj) === raizB);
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
    mesma_empresa: false,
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

/**
 * Modelo EFETIVO de um veículo (0058): o canônico definido à mão pela tela
 * "Unificar modelos" quando existe, senão a normalização automática do texto
 * da planilha. O canônico é SEMPRE gravado já normalizado, então os filtros
 * que aplicam normalizarModelo por cima continuam batendo.
 */
export function modeloEfetivo(
  modelo_canonico: string | null | undefined,
  marca_modelo: string | null | undefined
): string {
  const c = (modelo_canonico ?? '').trim();
  return c || normalizarModelo(marca_modelo);
}

/** Um veículo do cadastro, do jeito que a lente por modelo precisa. */
export interface VeiculoFrota {
  placa: string;
  marca_modelo: string | null;
  /** Nome canônico do modelo (0058) — null = derivar de marca_modelo. */
  modelo_canonico?: string | null;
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
  opts: { agora: number; dias: number | null; capexNotaIds?: Set<string> }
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
    const modelo = modeloEfetivo(v.modelo_canonico, v.marca_modelo);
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
  /** UF do emitente (de onde veio o produto) — F4. Pode ser null. */
  uf: string | null;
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
      uf: i.uf ?? null,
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
  /** Intervalo esperado entre trocas, em dias (da tabela editável).
   *  0 = categoria sem intervalo (a compra entra só pro controle de garantia). */
  intervalo_dias: number;
  /** Prazo de GARANTIA da categoria, em dias (0057). null = sem controle. */
  garantia_dias?: number | null;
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

// ===========================================================================
// GARANTIA AUTOMÁTICA (reforma do Custo — inspirada no warranty recovery do
// Trimble TMT, que recupera milhões/ano pras frotas). A troca precipitada
// pergunta "por que durou tão pouco?"; a garantia é mais dura: se a recompra
// aconteceu DENTRO do prazo de garantia da categoria, a resposta certa não é
// pagar de novo — é ACIONAR a garantia da peça anterior. O sistema aponta e
// prova (as duas notas); quem negocia é o Guilherme.
// ===========================================================================

export interface RecompraEmGarantia {
  placa: string;
  produto: string;
  descricao: string;
  categoria: string;
  categoria_confirmada: boolean;
  /** Dias entre a compra anterior e a repetida. */
  dias_entre: number;
  /** Prazo de garantia da categoria (dias). */
  garantia_dias: number;
  /** Quantos dias de garantia ainda restavam quando recomprou. */
  restavam_dias: number;
  anterior: { nota_id: string | null; numero: string | null; data: string; valor: number };
  atual: { nota_id: string | null; numero: string | null; data: string; valor: number };
  /** Quanto está em jogo (o valor da recompra, que a garantia cobriria). */
  valor_em_jogo: number;
  frase: string;
}

/**
 * Acha recompras DENTRO da garantia: pra cada (placa + peça com categoria que
 * tem `garantia_dias`), compara cada compra com a ANTERIOR — repetiu antes do
 * prazo de garantia vencer = candidato a claim. Mesmos cuidados da troca
 * precipitada: `minimoDias` (padrão 2) descarta a mesma manutenção lançada em
 * duas notas, só pares consecutivos, e `dentroDeDias` limita a janela.
 */
export function recomprasEmGarantia(
  compras: CompraDePeca[],
  opts?: { agora?: number; dentroDeDias?: number | null; minimoDias?: number }
): RecompraEmGarantia[] {
  const agora = opts?.agora ?? Date.now();
  const janela = opts?.dentroDeDias === null ? null : (opts?.dentroDeDias ?? 365);
  const minimo = opts?.minimoDias ?? 2;
  const limite = janela != null ? agora - janela * MS_DIA : -Infinity;

  const grupos = new Map<string, CompraDePeca[]>();
  for (const c of compras) {
    if (!c.placa || !c.produto || !((c.garantia_dias ?? 0) > 0)) continue;
    const chave = `${c.placa}::${c.produto}`;
    const lista = grupos.get(chave) ?? [];
    lista.push(c);
    grupos.set(chave, lista);
  }

  const achados: RecompraEmGarantia[] = [];
  for (const lista of grupos.values()) {
    if (lista.length < 2) continue;
    const ord = [...lista].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));

    for (let i = 1; i < ord.length; i++) {
      const anterior = ord[i - 1];
      const atual = ord[i];
      const garantia = atual.garantia_dias ?? 0;
      if (!(garantia > 0)) continue;
      const tA = tempo(anterior.data);
      const tB = tempo(atual.data);
      if (tA == null || tB == null) continue;
      if (tB < limite) continue;

      const dias = Math.round((tB - tA) / MS_DIA);
      if (dias < minimo) continue; // mesma manutenção em duas notas
      if (dias >= garantia) continue; // garantia já tinha vencido

      achados.push({
        placa: atual.placa,
        produto: atual.produto,
        descricao: atual.descricao || anterior.descricao,
        categoria: atual.categoria,
        categoria_confirmada: atual.categoria_confirmada && anterior.categoria_confirmada,
        dias_entre: dias,
        garantia_dias: garantia,
        restavam_dias: garantia - dias,
        anterior: {
          nota_id: anterior.nota_id,
          numero: anterior.numero,
          data: anterior.data,
          valor: anterior.valor,
        },
        atual: { nota_id: atual.nota_id, numero: atual.numero, data: atual.data, valor: atual.valor },
        valor_em_jogo: atual.valor,
        frase:
          `${atual.descricao || atual.categoria} na placa ${atual.placa}: recomprado ${dias} ` +
          `dia${dias === 1 ? '' : 's'} depois — a garantia de ${atual.categoria} é de ${garantia} dias ` +
          `(ainda restavam ${garantia - dias}). Antes de pagar, acione a garantia da compra anterior ` +
          `(NF ${anterior.numero ?? '—'}).`,
      });
    }
  }

  // Mais dinheiro em jogo primeiro; empate = mais recente primeiro.
  achados.sort(
    (a, b) => b.valor_em_jogo - a.valor_em_jogo || (a.atual.data < b.atual.data ? 1 : -1)
  );
  return achados;
}

// ===========================================================================
// PEÇA FORA DA APLICAÇÃO CONHECIDA (reforma do Custo). O histórico É o
// catálogo de aplicação: cada compra liga item→placa→modelo. Se um item foi
// comprado 5× SEMPRE pro mesmo modelo e de repente aparece pra outro, ou a
// placa da nota está errada, ou compraram a peça errada, ou é a peça certa
// num veículo novo (aí é só confirmar). O sistema aponta; quem decide é o
// admin. Peça comprada pra 3+ modelos é tratada como universal — nunca acusa.
// ===========================================================================

export interface AplicacaoDivergente {
  canonico_id: string;
  descricao: string;
  /** O modelo NOVO (fora do histórico). */
  modelo_novo: string;
  /** Os modelos em que o item SEMPRE foi aplicado. */
  modelos_conhecidos: string[];
  /** Quantas compras sustentam a aplicação conhecida. */
  compras_conhecidas: number;
  nota_id: string | null;
  placa: string | null;
  data: string;
  frase: string;
}

/**
 * Acha compras recentes de item cujo MODELO foge da aplicação estabelecida.
 * Conservador de propósito:
 *  - só item com canônico (identidade forte) e compra COM modelo resolvido;
 *  - aplicação "estabelecida" = ao menos `minHistorico` (3) compras ANTERIORES
 *    com modelo, espalhadas em no máximo `maxModelos` (2) modelos distintos —
 *    item comprado pra 3+ modelos é universal, nunca acusa;
 *  - só compras dentro de `janelaDias` (30) acusam (novidade, não arqueologia);
 *  - um achado por (item, modelo novo) — não repete por nota.
 */
export function aplicacoesDivergentes(
  itens: ItemHistorico[],
  opts?: { agora?: number; janelaDias?: number; minHistorico?: number; maxModelos?: number }
): AplicacaoDivergente[] {
  const agora = opts?.agora ?? Date.now();
  const janela = opts?.janelaDias ?? 30;
  const minHist = opts?.minHistorico ?? 3;
  const maxModelos = opts?.maxModelos ?? 2;
  const limite = agora - janela * MS_DIA;

  const porCanonico = new Map<string, ItemHistorico[]>();
  for (const it of itens) {
    if (!it.canonico_id || !it.modelo) continue;
    const lista = porCanonico.get(it.canonico_id) ?? [];
    lista.push(it);
    porCanonico.set(it.canonico_id, lista);
  }

  const achados: AplicacaoDivergente[] = [];
  for (const [canonicoId, lista] of porCanonico) {
    if (lista.length < minHist + 1) continue;
    const ord = [...lista].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
    const vistos = new Set<string>();

    for (let i = minHist; i < ord.length; i++) {
      const atual = ord[i];
      const t = tempo(atual.data);
      if (t == null || t < limite) continue; // só novidade
      const anteriores = ord.slice(0, i);
      const modelosAntes = new Set(anteriores.map((x) => x.modelo!));
      if (anteriores.length < minHist || modelosAntes.size > maxModelos) continue;
      if (modelosAntes.has(atual.modelo!)) continue; // aplicação conhecida, tudo certo
      if (vistos.has(atual.modelo!)) continue; // já acusado pra este modelo
      vistos.add(atual.modelo!);

      const conhecidos = [...modelosAntes].sort();
      achados.push({
        canonico_id: canonicoId,
        descricao: atual.descricao,
        modelo_novo: atual.modelo!,
        modelos_conhecidos: conhecidos,
        compras_conhecidas: anteriores.length,
        nota_id: atual.nota_id ?? null,
        placa: atual.placa ?? null,
        data: atual.data,
        frase:
          `${atual.descricao}: ${anteriores.length} compras anteriores foram sempre pra ` +
          `${conhecidos.join(' e ')} — esta veio pra ${atual.modelo}` +
          `${atual.placa ? ` (placa ${atual.placa})` : ''}. Confira se a placa da nota está certa ` +
          `e se é a peça certa pra esse veículo.`,
      });
    }
  }

  // Mais recente primeiro.
  achados.sort((a, b) => (a.data < b.data ? 1 : -1));
  return achados;
}

// ===========================================================================
// CONSOLIDAÇÃO REGIONAL (Mapa, Fase 5) — "dá pra juntar compras e negociar
// melhor nesta região?". Duas ferramentas dos ERPs grandes (Ariba/Coupa/BCG):
//  1. HHI (índice de Herfindahl) por categoria×UF: soma dos QUADRADOS das
//     participações. Perto de 0 = pulverizado (poder de negociação jogado
//     fora); perto de 1 = concentrado (bom preço, mas risco de dependência).
//  2. CAUDA (regra 80/20): os fornecedores fora dos 80% do gasto. Cruzando com
//     o item canônico, o sistema mostra o que a cauda vende que o LÍDER da
//     região também vende — a lista pronta de "quem dá pra absorver".
// ===========================================================================

export interface LinhaGastoRegional {
  uf: string | null;
  categoria: string | null;
  cnpj: string | null;
  fornecedor: string | null;
  valor: number;
}

export interface GrupoConsolidacao {
  uf: string;
  categoria: string;
  total: number;
  fornecedores: number;
  /** 0..1 — quanto o gasto está concentrado num fornecedor só. */
  hhi: number;
  situacao: 'pulverizado' | 'equilibrado' | 'concentrado';
  lider: string | null;
  lider_cnpj: string | null;
  lider_pct: number;
  /** Fornecedores fora dos 80% do gasto (a cauda), do maior pro menor. */
  cauda: { cnpj: string; fornecedor: string | null; total: number }[];
  cauda_total: number;
  /** Itens que a cauda vende E o líder também vende (prova de absorção). */
  itens_absorviveis: { canonico_id: string; descricao: string }[];
  frase: string;
}

/**
 * Consolidação por categoria × UF. `itens` é opcional: quando vem, o cruzamento
 * de itens canônicos entre cauda e líder é calculado (a prova de que dá pra
 * absorver). Só devolve grupo com 2+ fornecedores (com um só não há o que
 * consolidar) e gasto > 0.
 */
export function consolidacaoRegional(
  linhas: LinhaGastoRegional[],
  itens?: ItemHistorico[],
  opts?: { minFornecedores?: number }
): GrupoConsolidacao[] {
  const minForn = opts?.minFornecedores ?? 2;

  // (uf|categoria) -> raiz -> {total, nome, cnpj}
  const grupos = new Map<string, Map<string, { total: number; fornecedor: string | null; cnpj: string }>>();
  for (const l of linhas) {
    if (!l.uf || !l.cnpj || !(l.valor > 0)) continue;
    const cat = (l.categoria ?? 'sem categoria').toLowerCase();
    const chave = `${l.uf}|${cat}`;
    const g = grupos.get(chave) ?? grupos.set(chave, new Map()).get(chave)!;
    const raiz = raizCnpj(l.cnpj) || l.cnpj;
    const b = g.get(raiz) ?? { total: 0, fornecedor: l.fornecedor, cnpj: l.cnpj };
    b.total += l.valor;
    if (!b.fornecedor && l.fornecedor) b.fornecedor = l.fornecedor;
    g.set(raiz, b);
  }

  // Itens canônicos por (uf, raiz) — pro cruzamento cauda × líder.
  const itensPorUfRaiz = new Map<string, Map<string, string>>(); // uf|raiz -> canonico -> descricao
  for (const it of itens ?? []) {
    if (!it.uf || !it.cnpj || !it.canonico_id) continue;
    const chave = `${it.uf}|${raizCnpj(it.cnpj) || it.cnpj}`;
    const m = itensPorUfRaiz.get(chave) ?? itensPorUfRaiz.set(chave, new Map()).get(chave)!;
    if (!m.has(it.canonico_id)) m.set(it.canonico_id, it.descricao);
  }

  const resultado: GrupoConsolidacao[] = [];
  for (const [chave, porRaiz] of grupos) {
    const [uf, categoria] = chave.split('|');
    if (porRaiz.size < minForn) continue;
    const total = [...porRaiz.values()].reduce((s, b) => s + b.total, 0);
    if (!(total > 0)) continue;

    const ord = [...porRaiz.entries()].sort((a, b) => b[1].total - a[1].total);
    const hhi = ord.reduce((s, [, b]) => s + (b.total / total) ** 2, 0);
    const lider = ord[0];
    const liderPct = Math.round((lider[1].total / total) * 100);

    // Cauda: quem está FORA dos primeiros 80% do gasto acumulado.
    const cauda: GrupoConsolidacao['cauda'] = [];
    let acumulado = 0;
    for (const [, b] of ord) {
      const antes = acumulado;
      acumulado += b.total;
      if (antes / total >= 0.8) cauda.push({ cnpj: b.cnpj, fornecedor: b.fornecedor, total: b.total });
    }

    // Itens da cauda que o líder TAMBÉM vende.
    const doLider = itensPorUfRaiz.get(`${uf}|${lider[0]}`) ?? new Map<string, string>();
    const absorviveis = new Map<string, string>();
    for (const c of cauda) {
      const daCauda = itensPorUfRaiz.get(`${uf}|${raizCnpj(c.cnpj) || c.cnpj}`);
      if (!daCauda) continue;
      for (const [canonico, descricao] of daCauda) {
        if (doLider.has(canonico)) absorviveis.set(canonico, descricao);
      }
    }

    const situacao: GrupoConsolidacao['situacao'] =
      hhi >= 0.6 ? 'concentrado' : hhi < 0.25 && porRaiz.size >= 3 ? 'pulverizado' : 'equilibrado';
    const caudaTotal = cauda.reduce((s, c) => s + c.total, 0);

    resultado.push({
      uf,
      categoria,
      total,
      fornecedores: porRaiz.size,
      hhi: Math.round(hhi * 100) / 100,
      situacao,
      lider: lider[1].fornecedor,
      lider_cnpj: lider[1].cnpj,
      lider_pct: liderPct,
      cauda,
      cauda_total: caudaTotal,
      itens_absorviveis: [...absorviveis.entries()].map(([canonico_id, descricao]) => ({ canonico_id, descricao })),
      frase:
        situacao === 'pulverizado'
          ? `${categoria} em ${uf}: ${porRaiz.size} fornecedores e o maior tem só ${liderPct}% do gasto — ` +
            `poder de negociação diluído. A cauda (${cauda.length} fornecedor(es), ${(caudaTotal / 100).toFixed(2)}) ` +
            `é a primeira coisa a juntar.`
          : situacao === 'concentrado'
            ? `${categoria} em ${uf}: ${lider[1].fornecedor ?? 'o líder'} concentra ${liderPct}% do gasto — ` +
              `bom pra negociar preço, mas é dependência: vale ter um segundo fornecedor de reserva.`
            : `${categoria} em ${uf}: gasto equilibrado entre ${porRaiz.size} fornecedores (maior com ${liderPct}%).`,
    });
  }

  // Maior oportunidade de consolidação primeiro: cauda gorda e pulverizado.
  resultado.sort(
    (a, b) =>
      (b.situacao === 'pulverizado' ? 1 : 0) - (a.situacao === 'pulverizado' ? 1 : 0) ||
      b.cauda_total - a.cauda_total ||
      b.total - a.total
  );
  return resultado;
}

// ===========================================================================
// OPORTUNIDADE REGIONAL (Mapa, Fase 4) — "podia ter comprado mais barato na
// MESMA REGIÃO". Decisão do Guilherme (26/07): região = mesma CIDADE (nível
// forte) e, se não houver vizinho na cidade, mesmo ESTADO. Sem raio de km.
//
// Espírito da casa: só aponta o que consegue PROVAR — item com identidade
// canônica firme, mesma unidade, vizinho com histórico mínimo, artefato de
// escala filtrado, e o NÍVEL (cidade/estado) sempre declarado. Frete e
// urgência não estão na nota: o sistema mostra, quem decide é o dono.
// ===========================================================================

export interface OportunidadeRegional {
  /** item_canonico_id — abre a ficha do item. */
  canonico_id: string;
  descricao: string;
  unidade: string | null;
  /** Força da comparação: mesma cidade é mais acionável que mesmo estado. */
  nivel: 'cidade' | 'estado';
  /** Rótulo da região ("Chapecó · SC" ou "SC"). */
  regiao: string;
  /** Quem recebeu o dinheiro (o mais caro). */
  cnpj: string | null;
  fornecedor: string | null;
  /** Mediana do que ESTE fornecedor cobrou na região (centavos/unidade). */
  preco_pago: number;
  /** O vizinho mais barato da MESMA região. */
  cnpj_vizinho: string | null;
  fornecedor_vizinho: string | null;
  municipio_vizinho: string | null;
  preco_vizinho: number;
  compras_vizinho: number;
  economia_pct: number;
  /** Unidades compradas do mais caro no período. */
  unidades: number;
  /** (preco_pago − preco_vizinho) × unidades, centavos. */
  economia: number;
  /** Notas envolvidas (drill-down). */
  notas: string[];
  frase: string;
}

/**
 * Acha, item por item, o que dava pra ter economizado comprando do vizinho da
 * MESMA região. Conservador:
 *  - só item com `canonico_id` (identidade firme) e preço na mesma unidade;
 *  - vizinho precisa de `minComprasVizinho` (3) compras — não compara com um
 *    preço solto de uma nota só;
 *  - diferença mínima de `minDiferencaPct` (5%) pra não caçar centavos;
 *  - preços passam por `filtrarArtefatosDeEscala` (erro de quantidade 10×/100×);
 *  - CIDADE tem prioridade: com vizinho na cidade, o caso do estado não sai
 *    duplicado pro mesmo par (item, fornecedor).
 */
export function oportunidadesRegionais(
  itens: ItemHistorico[],
  opts?: { minComprasVizinho?: number; minDiferencaPct?: number }
): OportunidadeRegional[] {
  const minCompras = opts?.minComprasVizinho ?? 3;
  const minDif = (opts?.minDiferencaPct ?? 5) / 100;

  interface Bloco {
    precos: number[];
    unidades: number;
    notas: Set<string>;
    fornecedor: string | null;
    cnpj: string | null;
    municipio: string | null;
  }
  // (canonico|unidade|nivel|regiao) -> raiz -> bloco
  const grupos = new Map<string, { descricao: string; unidade: string | null; regiao: string; porRaiz: Map<string, Bloco> }>();

  const empilhar = (chave: string, regiao: string, it: ItemHistorico) => {
    const g =
      grupos.get(chave) ??
      grupos.set(chave, { descricao: it.descricao, unidade: it.unidade, regiao, porRaiz: new Map() }).get(chave)!;
    const raiz = raizCnpj(it.cnpj ?? '') || (it.cnpj ?? '?');
    const b =
      g.porRaiz.get(raiz) ??
      g.porRaiz
        .set(raiz, { precos: [], unidades: 0, notas: new Set(), fornecedor: it.fornecedor, cnpj: it.cnpj, municipio: it.municipio ?? null })
        .get(raiz)!;
    b.precos.push(it.preco);
    b.unidades += it.quantidade > 0 ? it.quantidade : 0;
    if (it.nota_id) b.notas.add(it.nota_id);
    if (!b.fornecedor && it.fornecedor) b.fornecedor = it.fornecedor;
    if (!b.municipio && it.municipio) b.municipio = it.municipio;
  };

  for (const it of itens) {
    if (!it.canonico_id || !it.cnpj || !(it.preco > 0)) continue;
    const un = it.unidade ?? '?';
    if (it.cmun) empilhar(`${it.canonico_id}|${un}|cidade|${it.cmun}`, `${it.municipio ?? it.cmun} · ${it.uf ?? ''}`.trim(), it);
    if (it.uf) empilhar(`${it.canonico_id}|${un}|estado|${it.uf}`, it.uf, it);
  }

  const achados: OportunidadeRegional[] = [];
  const jaNaCidade = new Set<string>(); // `${canonico}|${raiz}` resolvido na cidade

  // Cidade primeiro (nível forte), depois estado.
  for (const nivel of ['cidade', 'estado'] as const) {
    for (const [chave, g] of grupos) {
      const [canonicoId, , nivelDaChave] = chave.split('|');
      if (nivelDaChave !== nivel) continue;
      if (g.porRaiz.size < 2) continue; // sem vizinho na região, nada a dizer

      const medianas = [...g.porRaiz.entries()]
        .map(([raiz, b]) => {
          const limpos = filtrarArtefatosDeEscala(b.precos);
          return { raiz, b, mediana: limpos.length ? mediana(limpos) : 0, compras: limpos.length };
        })
        .filter((x) => x.mediana > 0)
        .sort((a, b) => a.mediana - b.mediana);
      if (medianas.length < 2) continue;

      const barato = medianas[0];
      if (barato.compras < minCompras) continue; // referência fraca

      for (const caro of medianas.slice(1)) {
        if (caro.mediana < barato.mediana * (1 + minDif)) continue;
        const marcador = `${canonicoId}|${caro.raiz}`;
        if (nivel === 'cidade') jaNaCidade.add(marcador);
        else if (jaNaCidade.has(marcador)) continue; // já apontado na cidade

        const economia = Math.round((caro.mediana - barato.mediana) * caro.b.unidades);
        if (economia <= 0) continue;
        const pct = Math.round((caro.mediana / barato.mediana - 1) * 100);
        achados.push({
          canonico_id: canonicoId,
          descricao: g.descricao,
          unidade: g.unidade,
          nivel,
          regiao: g.regiao,
          cnpj: caro.b.cnpj,
          fornecedor: caro.b.fornecedor,
          preco_pago: Math.round(caro.mediana),
          cnpj_vizinho: barato.b.cnpj,
          fornecedor_vizinho: barato.b.fornecedor,
          municipio_vizinho: barato.b.municipio,
          preco_vizinho: Math.round(barato.mediana),
          compras_vizinho: barato.compras,
          economia_pct: pct,
          unidades: Math.round(caro.b.unidades),
          economia,
          notas: [...caro.b.notas],
          frase:
            `${g.descricao}: pagou ${(caro.mediana / 100).toFixed(2)} por ${g.unidade ?? 'un'} em ` +
            `${caro.b.fornecedor ?? 'fornecedor'}; ${barato.b.fornecedor ?? 'outro fornecedor'}` +
            `${nivel === 'cidade' ? ` na MESMA cidade (${g.regiao})` : ` no MESMO estado (${g.regiao})`}` +
            ` cobra ${(barato.mediana / 100).toFixed(2)} (${pct}% menos, ${barato.compras} compras). ` +
            `No período isso deu ${(economia / 100).toFixed(2)} a mais.`,
        });
      }
    }
  }

  // Mais dinheiro primeiro; cidade desempata na frente (comparação mais forte).
  achados.sort((a, b) => b.economia - a.economia || (a.nivel === 'cidade' ? -1 : 1));
  return achados;
}

// ===========================================================================
// RANKING REGIONAL (Mapa, Fase 3): "quem são os melhores da região?". Nota
// 0–100 composta = 50% preço relativo aos vizinhos + 35% confiabilidade
// (score 0-100 com MÉDIA BAYESIANA — 1 nota boa não desbanca quem tem 30) +
// 15% volume/recência. Sem amostra de preço, os pesos se redistribuem e o
// selo declara. Padrão dos marketplaces (Algolia/IMDb) + Decisiv Service
// Excellence.
// ===========================================================================

export interface EntradaRankingRegional {
  /** Ratios preço_pago/mediana_regional_do_item, um por compra comparável. */
  precos_relativos: number[];
  /** Score 0–100 do fornecedor (null = menos de 3 notas decididas). */
  score: number | null;
  /** Nº de notas decididas (o "n" da bayesiana). */
  decididas: number;
  /** Notas nos últimos 12 meses (volume/recência). */
  notas_12m: number;
}

export interface RankingRegional {
  nota: number;
  preco_score: number | null;
  confiabilidade: number;
  volume_score: number;
  /** true = base fraca (sem comparação de preço OU <3 decididas) — a UI avisa. */
  poucos_dados: boolean;
}

/**
 * `priorScore` = média dos scores da região (fallback 75) — o "palpite
 * conservador" pra quem tem pouca amostra; C=3 observações valem o prior.
 */
export function rankingRegional(e: EntradaRankingRegional, priorScore = 75): RankingRegional {
  const C = 3;
  // Preço: ratio 0,85 (15% abaixo da região) = 100; 1,15 (15% acima) = 0.
  let precoScore: number | null = null;
  if (e.precos_relativos.length >= 3) {
    const ord = [...e.precos_relativos].sort((a, b) => a - b);
    const m = Math.floor(ord.length / 2);
    const ratio = ord.length % 2 === 1 ? ord[m] : (ord[m - 1] + ord[m]) / 2;
    precoScore = Math.max(0, Math.min(100, Math.round(((1.15 - ratio) / 0.3) * 100)));
  }
  const confiabilidade = Math.round(
    (C * priorScore + (e.score ?? priorScore) * e.decididas) / (C + e.decididas)
  );
  const volumeScore = Math.min(100, Math.round((100 * Math.log10(1 + e.notas_12m)) / Math.log10(21)));

  const nota =
    precoScore == null
      ? Math.round(0.7 * confiabilidade + 0.3 * volumeScore)
      : Math.round(0.5 * precoScore + 0.35 * confiabilidade + 0.15 * volumeScore);
  return {
    nota,
    preco_score: precoScore,
    confiabilidade,
    volume_score: volumeScore,
    poucos_dados: precoScore == null || e.score == null,
  };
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

/** Só as letras/números de um CNPJ (aceita o alfanumérico de 2026), maiúsculo. */
function chaveCnpj(v: string | null | undefined): string {
  return (v ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}

// ===========================================================================
// SUGESTÃO DE JUNÇÃO de itens canônicos. O casamento automático é conservador
// (ncm | nome_normalizado | unidade), então a MESMA peça fica separada quando os
// fornecedores põem NCM diferente ou escrevem o nome de um jeito. Em produção
// isso deixa 391 de 408 itens "sozinhos", sem comparação. Aqui o sistema APONTA
// os prováveis pares pra uma pessoa confirmar (nunca junta sozinho — juntar
// errado mistura preço de peça diferente, que é o pecado capital do módulo).
// ===========================================================================

/** Um item canônico do jeito que o motor de sugestão precisa. */
export interface CanonicoParaJuntar {
  id: string;
  nome: string;
  ncm: string | null;
  unidade: string | null;
  /** CNPJs distintos que fornecem este item (pra saber se juntar rende comparação). */
  fornecedores: string[];
  /** Nº de compras (pra ordenar por relevância). */
  compras: number;
}

export type ConfiancaJuncao = 'alta' | 'media';

export interface SugestaoJuncao {
  confianca: ConfiancaJuncao;
  /** Por que o sistema acha que é a mesma peça. */
  motivo: string;
  /** Nº de peça compartilhado, quando foi esse o critério. */
  numero_peca: string | null;
  /** Os canônicos que provavelmente são a mesma coisa. */
  itens: CanonicoParaJuntar[];
  /** Empresas (raízes de CNPJ) distintas que a junção passaria a comparar. */
  empresas_apos: number;
}

/** Distância de edição (Levenshtein) — pra medir "nome quase igual". */
function distanciaEdicao(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let anterior = Array.from({ length: n + 1 }, (_, i) => i);
  let atual = new Array<number>(n + 1);
  for (let i = 1; i <= m; i++) {
    atual[0] = i;
    for (let j = 1; j <= n; j++) {
      const custo = a[i - 1] === b[j - 1] ? 0 : 1;
      atual[j] = Math.min(atual[j - 1] + 1, anterior[j] + 1, anterior[j - 1] + custo);
    }
    [anterior, atual] = [atual, anterior];
  }
  return anterior[n];
}

/** Semelhança 0..1 entre dois nomes já normalizados (1 = idênticos). */
function semelhanca(a: string, b: string): number {
  if (!a && !b) return 1;
  const maior = Math.max(a.length, b.length);
  if (maior === 0) return 1;
  return 1 - distanciaEdicao(a, b) / maior;
}

// Acima disso, dois nomes (mesma unidade) são "quase iguais" o bastante pra
// sugerir junção de confiança MÉDIA.
const SEMELHANCA_MIN = 0.86;

/**
 * Acha os prováveis pares de itens canônicos que são A MESMA PEÇA mas ficaram
 * separados. Dois critérios, do mais forte pro mais fraco:
 *  1. **Número de peça compartilhado** (6+ dígitos na descrição) — o mesmo código
 *     OEM em fornecedores diferentes não tem como ser outra coisa: confiança ALTA.
 *  2. **Nome quase igual** com a MESMA unidade — confiança MÉDIA (o NCM pode
 *     divergir entre emissores; por isso o automático não juntou).
 * Cada canônico entra em NO MÁXIMO uma sugestão (o critério forte ganha). Só
 * sugere grupo cuja junção CRIA comparação (2+ empresas distintas no total) —
 * juntar dois itens do mesmo fornecedor não ajuda a comparar preço.
 */
export function sugerirJuncoes(itens: CanonicoParaJuntar[]): SugestaoJuncao[] {
  const usados = new Set<string>();
  const sugestoes: SugestaoJuncao[] = [];

  const empresasDe = (grupo: CanonicoParaJuntar[]): number =>
    new Set(grupo.flatMap((c) => c.fornecedores.map((f) => raizCnpj(f)))).size;

  // 1) Por número de peça (o sinal mais forte).
  const porPeca = new Map<string, CanonicoParaJuntar[]>();
  for (const it of itens) {
    const peca = extrairNumeroPeca(it.nome);
    if (!peca) continue;
    const lista = porPeca.get(peca) ?? [];
    lista.push(it);
    porPeca.set(peca, lista);
  }
  for (const [peca, grupo] of porPeca) {
    if (grupo.length < 2) continue;
    if (empresasDe(grupo) < 2) continue;
    for (const c of grupo) usados.add(c.id);
    sugestoes.push({
      confianca: 'alta',
      motivo: `Mesmo número de peça (${peca}) em ${grupo.length} cadastros — quase certo que é a mesma peça.`,
      numero_peca: peca,
      itens: [...grupo].sort((a, b) => b.compras - a.compras),
      empresas_apos: empresasDe(grupo),
    });
  }

  // 2) Por nome quase igual (mesma unidade), entre os que sobraram.
  const restantes = itens.filter((c) => !usados.has(c.id));
  for (let i = 0; i < restantes.length; i++) {
    const a = restantes[i];
    if (usados.has(a.id)) continue;
    const nomeA = normalizarNomeProduto(a.nome);
    if (!nomeA) continue;
    const grupo: CanonicoParaJuntar[] = [a];
    for (let j = i + 1; j < restantes.length; j++) {
      const b = restantes[j];
      if (usados.has(b.id)) continue;
      if ((a.unidade ?? '') !== (b.unidade ?? '')) continue;
      if (semelhanca(nomeA, normalizarNomeProduto(b.nome)) < SEMELHANCA_MIN) continue;
      grupo.push(b);
    }
    if (grupo.length < 2) continue;
    if (empresasDe(grupo) < 2) continue;
    for (const c of grupo) usados.add(c.id);
    sugestoes.push({
      confianca: 'media',
      motivo: `Nomes quase iguais na mesma unidade (${a.unidade ?? '—'}) — confira se é a mesma peça.`,
      numero_peca: null,
      itens: [...grupo].sort((x, y) => y.compras - x.compras),
      empresas_apos: empresasDe(grupo),
    });
  }

  // Confiança alta primeiro; dentro, o que rende mais comparação.
  const peso: Record<ConfiancaJuncao, number> = { alta: 0, media: 1 };
  return sugestoes.sort(
    (x, y) =>
      peso[x.confianca] - peso[y.confianca] ||
      y.empresas_apos - x.empresas_apos ||
      y.itens.length - x.itens.length
  );
}

/**
 * A categoria de um item: a CONFIRMADA no canônico manda; senão cai na sugestão
 * por palavra-chave (classificarPeca). É a MESMA regra que `carregarComprasDePeca`
 * usa — extraída aqui pra não haver duas cópias. Categoria devolvida em minúsculas
 * (como a tabela guarda a comparação).
 */
export function resolverCategoriaItem(
  item: Pick<ItemHistorico, 'categoria_confirmada' | 'descricao'>,
  regras: RegraCategoriaPeca[]
): { categoria: string | null; confirmada: boolean } {
  if (item.categoria_confirmada) {
    return { categoria: item.categoria_confirmada.toLowerCase(), confirmada: true };
  }
  const sugerida = classificarPeca(item.descricao, regras);
  return { categoria: sugerida ? sugerida.toLowerCase() : null, confirmada: false };
}

// ===========================================================================
// GASTO POR CATEGORIA DE PEÇA ("onde meu dinheiro está indo"). Soma o valor das
// LINHAS de item por categoria resolvida (confirmada > sugerida), no período, e
// compara com o período anterior de mesmo tamanho. ⚠️ Cobre só o que é itemizado
// (NF-e): serviço (NFS-e) não tem peça — a rota informa esse gasto por fora pra
// a tela não fingir que isso é o gasto TOTAL.
// ===========================================================================

export interface GastoCategoria {
  /** Categoria resolvida, ou o rótulo de "não classificado". */
  categoria: string;
  /** Gasto no período (soma preço×quantidade das linhas), centavos. */
  total: number;
  /** Gasto no período anterior de mesmo tamanho. */
  total_anterior: number;
  /** Variação vs anterior (%); null sem base pra comparar. */
  variacao_pct: number | null;
  /** Linhas de item somadas. */
  itens: number;
  /** % do total itemizado do período. */
  pct: number;
  /** % das linhas com categoria CONFIRMADA (o resto é palpite) — mostra a confiança. */
  confirmada_pct: number;
}

export interface GastoPorCategoria {
  categorias: GastoCategoria[];
  /** Total itemizado no período (só o que tem peça) — já SEM capex. */
  total: number;
  total_anterior: number;
  /**
   * Aquisição de veículos (capex) no período, mostrada À PARTE — não é custo de
   * operação. Fica fora de `categorias`/`total` pra não engolir a manutenção.
   */
  capex: { total: number; itens: number; notas: number };
}

/** Rótulo de item cuja categoria ninguém confirmou nem o sistema chuta. */
export const CATEGORIA_NAO_CLASSIFICADA = 'não classificado';

/**
 * Gasto por categoria de peça no período (por data de EMISSÃO, que já vem em
 * `item.data`). Divide em janela atual × anterior de mesmo tamanho pra a
 * variação. Categoria via `resolverCategoriaItem` (confirmada > sugerida);
 * quem não cai em nada vira "não classificado" (aparece, pra você ver quanto
 * ainda falta categorizar — nunca some em silêncio).
 */
export function gastoPorCategoria(
  itens: ItemHistorico[],
  regras: RegraCategoriaPeca[],
  opts: { agora: number; dias: number | null }
): GastoPorCategoria {
  const janela = opts.dias != null ? opts.dias * MS_DIA : null;
  const inicioAtual = janela != null ? opts.agora - janela : -Infinity;
  const inicioPrior = janela != null ? opts.agora - 2 * janela : -Infinity;

  type Acc = { total: number; prior: number; itens: number; confirmados: number };
  const porCat = new Map<string, Acc>();
  const de = (cat: string): Acc => {
    let a = porCat.get(cat);
    if (!a) {
      a = { total: 0, prior: 0, itens: 0, confirmados: 0 };
      porCat.set(cat, a);
    }
    return a;
  };

  let total = 0;
  let total_anterior = 0;
  let capexTotal = 0;
  let capexItens = 0;
  const capexNotas = new Set<string>();
  for (const it of itens) {
    if (it.status === 'recusada') continue;
    if (!(it.preco > 0)) continue;
    const t = tempo(it.data);
    if (t == null) continue;
    const noAtual = t >= inicioAtual && t <= opts.agora;
    const noPrior = janela != null && t >= inicioPrior && t < inicioAtual;
    if (!noAtual && !noPrior) continue;

    const valor = it.preco * (it.quantidade > 0 ? it.quantidade : 0);
    if (!(valor > 0)) continue;

    // Aquisição de veículo (capex) sai das categorias e vai pro bloco à parte —
    // só o que caiu no período ATUAL (o anterior não é mostrado).
    if (ehAquisicaoVeiculo(it.ncm)) {
      if (noAtual) {
        capexTotal += valor;
        capexItens += 1;
        if (it.nota_id) capexNotas.add(it.nota_id);
      }
      continue;
    }

    const { categoria, confirmada } = resolverCategoriaItem(it, regras);
    const chave = categoria ?? CATEGORIA_NAO_CLASSIFICADA;
    const a = de(chave);
    if (noAtual) {
      a.total += valor;
      a.itens += 1;
      if (confirmada) a.confirmados += 1;
      total += valor;
    } else {
      a.prior += valor;
      total_anterior += valor;
    }
  }

  const categorias: GastoCategoria[] = [...porCat.entries()]
    .filter(([, a]) => a.total > 0)
    .map(([categoria, a]) => ({
      categoria,
      total: Math.round(a.total),
      total_anterior: Math.round(a.prior),
      variacao_pct: a.prior > 0 ? Math.round((a.total / a.prior - 1) * 100) : null,
      itens: a.itens,
      pct: total > 0 ? Math.round((a.total / total) * 100) : 0,
      confirmada_pct: a.itens > 0 ? Math.round((a.confirmados / a.itens) * 100) : 0,
    }))
    .sort((x, y) => y.total - x.total);

  return {
    categorias,
    total: Math.round(total),
    total_anterior: Math.round(total_anterior),
    capex: { total: Math.round(capexTotal), itens: capexItens, notas: capexNotas.size },
  };
}

/** Filtros que a área Custo aceita (F2). Campo vazio/ausente = não filtra. */
export interface FiltrosCusto {
  /** CNPJ do fornecedor (com ou sem pontuação). */
  cnpj?: string | null;
  /** Nome da categoria de peça (case-insensitive). */
  categoria?: string | null;
  /** Modelo do veículo (será normalizado com normalizarModelo). */
  modelo?: string | null;
  /** Placa canônica do veículo. */
  placa?: string | null;
  /** Janela em dias a partir de `agora` (só itens mais novos que isso). */
  dias?: number | null;
  /** Incluir nota 'recusada'? Default false (fica de fora da comparação). */
  incluirRecusada?: boolean;
}

/**
 * Filtra o histórico de itens EM MEMÓRIA (nunca por SQL linha a linha — sem risco
 * do limite de 100 parâmetros do D1). `agora` entra por fora pra a função ser
 * pura e testável. Recusada fica de fora por padrão.
 */
export function aplicarFiltros(
  itens: ItemHistorico[],
  filtros: FiltrosCusto,
  regras: RegraCategoriaPeca[],
  agora: number
): ItemHistorico[] {
  const cnpj = filtros.cnpj ? chaveCnpj(filtros.cnpj) : null;
  const categoria = filtros.categoria ? filtros.categoria.toLowerCase() : null;
  const modelo = filtros.modelo ? normalizarModelo(filtros.modelo) : null;
  const placa = filtros.placa ? filtros.placa.trim().toUpperCase() : null;
  const limiteMs = filtros.dias && filtros.dias > 0 ? filtros.dias * 24 * 60 * 60 * 1000 : null;

  return itens.filter((it) => {
    if (!filtros.incluirRecusada && it.status === 'recusada') return false;
    if (cnpj && chaveCnpj(it.cnpj) !== cnpj) return false;
    if (placa && (it.placa ?? '').trim().toUpperCase() !== placa) return false;
    if (modelo && (it.modelo ?? '') !== modelo) return false;
    if (categoria && resolverCategoriaItem(it, regras).categoria !== categoria) return false;
    if (limiteMs != null) {
      const t = Date.parse(it.data);
      if (!Number.isNaN(t) && agora - t > limiteMs) return false;
    }
    return true;
  });
}

/** O melhor (mais barato) fornecedor de UMA categoria + o ranking dela. */
export interface MelhorPorCategoria {
  categoria: string;
  /** Linhas de item na categoria e fornecedores distintos. */
  itens: number;
  fornecedores: number;
  /** Fornecedores com produto que dá pra comparar (2+ vendem o mesmo). */
  comparaveis: number;
  /** True se algum item caiu na categoria só por SUGESTÃO (não confirmado). */
  sugerida: boolean;
  /** O mais barato entre os comparáveis (menor índice de preço); null se não dá pra comparar. */
  melhor: RankingFornecedor | null;
  /** Ranking completo da categoria (pra expandir). */
  ranking: RankingFornecedor[];
}

/**
 * Para cada CATEGORIA de peça, quem entrega mais barato (F1). Agrupa os itens
 * pela categoria RESOLVIDA (confirmada > sugerida) e, dentro de cada uma, reusa
 * `rankingFornecedores` — que compara O MESMO produto entre CNPJs (nunca média
 * de produtos diferentes, que mentiria). O "melhor" é o de menor índice de preço
 * entre os que dá pra comparar. Ordena as categorias por maior sobrepreço total
 * (onde há mais a economizar primeiro).
 */
export function melhorFornecedorPorCategoria(
  itens: ItemHistorico[],
  regras: RegraCategoriaPeca[]
): MelhorPorCategoria[] {
  const grupos = new Map<string, { itens: ItemHistorico[]; confirmados: number }>();
  for (const it of itens) {
    const { categoria, confirmada } = resolverCategoriaItem(it, regras);
    if (!categoria) continue;
    const g = grupos.get(categoria) ?? { itens: [], confirmados: 0 };
    g.itens.push(it);
    if (confirmada) g.confirmados++;
    grupos.set(categoria, g);
  }

  const saida: MelhorPorCategoria[] = [];
  for (const [categoria, g] of grupos) {
    const ranking = rankingFornecedores(g.itens);
    const comparaveis = ranking.filter((f) => f.produtos_comparados > 0);
    const melhor =
      comparaveis
        .filter((f) => f.indice_preco != null)
        .sort((a, b) => (a.indice_preco as number) - (b.indice_preco as number))[0] ?? null;
    saida.push({
      categoria,
      itens: g.itens.length,
      fornecedores: ranking.length,
      comparaveis: comparaveis.length,
      sugerida: g.confirmados < g.itens.length,
      melhor,
      ranking,
    });
  }

  return saida.sort(
    (a, b) =>
      b.ranking.reduce((s, f) => s + f.sobrepreco_anual, 0) -
      a.ranking.reduce((s, f) => s + f.sobrepreco_anual, 0)
  );
}

/** Uma peça de um modelo comparada entre fornecedores (F5). */
export interface PecaPorFornecedor {
  chave: string;
  descricao: string;
  categoria: string | null;
  /** A categoria costuma servir entre anos da mesma geração? */
  compativel_entre_anos: boolean;
  /** null = pool juntando anos (serve entre anos); número = comparação de UM ano. */
  ano: number | null;
  unidade: string | null;
  /** Do mais barato pro mais caro. */
  fornecedores: PrecoDeFornecedor[];
  mais_barato: PrecoDeFornecedor;
  economia_pct: number;
  economia_anual: number;
}

/**
 * Compara o PREÇO DA MESMA PEÇA entre fornecedores, DENTRO de um modelo de
 * veículo (F5). O pulo do gato é o `compativel_entre_anos` (que até então era
 * carregado e nunca usado):
 *  - peça que SERVE ENTRE ANOS (filtro, bateria, óleo, correia…): junta todos os
 *    anos do modelo num pool só e compara os fornecedores;
 *  - peça ESPECÍFICA por ano/motor (motor, câmbio, injeção…): compara os
 *    fornecedores DENTRO de cada ano — comparar motor 2020 com 2022 enganaria.
 * Peça sem categoria confirmada cai no default conservador (por ano). Reusa
 * `compararProdutosEntreFornecedores` (mesma unidade, sem artefato de escala,
 * ≥2 fornecedores) — nada de média de coisa diferente.
 */
export function compararPecasPorFornecedorNoModelo(
  itens: ItemHistorico[],
  regras: RegraCategoriaPeca[],
  opcoes: { modelo: string }
): PecaPorFornecedor[] {
  const alvo = normalizarModelo(opcoes.modelo);
  if (!alvo) return [];
  const doModelo = itens.filter((it) => (it.modelo ?? '') === alvo);

  // Categoria por chave de produto (pra rotular a peça no resultado).
  const catPorChave = new Map<string, string | null>();
  const regraDe = (categoria: string | null) =>
    categoria ? regras.find((r) => r.categoria.toLowerCase() === categoria) : undefined;

  const compat: ItemHistorico[] = [];
  const porAno = new Map<number | null, ItemHistorico[]>();
  for (const it of doModelo) {
    const chave = chaveProduto(it);
    const { categoria } = resolverCategoriaItem(it, regras);
    if (chave && !catPorChave.has(chave)) catPorChave.set(chave, categoria);
    const compativel = regraDe(categoria)?.compativel_entre_anos ?? false;
    if (compativel) {
      compat.push(it);
    } else {
      const ano = it.ano ?? null;
      const arr = porAno.get(ano) ?? [];
      arr.push(it);
      porAno.set(ano, arr);
    }
  }

  const pecas: PecaPorFornecedor[] = [];
  const empacotar = (op: OportunidadeEconomia, compativel: boolean, ano: number | null) => {
    pecas.push({
      chave: op.chave,
      descricao: op.descricao,
      categoria: catPorChave.get(op.chave) ?? null,
      compativel_entre_anos: compativel,
      ano,
      unidade: op.unidade,
      fornecedores: op.fornecedores,
      mais_barato: op.mais_barato,
      economia_pct: op.economia_pct,
      economia_anual: op.economia_anual,
    });
  };

  // Serve entre anos → pool único (ano null).
  for (const op of compararProdutosEntreFornecedores(compat)) empacotar(op, true, null);
  // Específica por ano → uma comparação por ano.
  for (const [ano, its] of porAno) {
    for (const op of compararProdutosEntreFornecedores(its)) empacotar(op, false, ano);
  }

  return pecas.sort((a, b) => b.economia_anual - a.economia_anual);
}

// ===========================================================================
// FATIA 1 — PPV (variação de preço de compra) + MAVERICK (compra fora do padrão).
// As duas métricas nº 1 das grandes empresas de compras, ambas em REAIS. Puras e
// testáveis; a rota carrega o histórico numa consulta só e chama aqui.
//
//  - PPV  = quanto se pagou ACIMA do preço-padrão do próprio item, item a item.
//           Preço-padrão = mediana de TODO o histórico do item (o "normal" da
//           casa). Mede o desvio do que você costuma pagar — pega até fornecedor
//           único que foi encarecendo. Só conta item com histórico suficiente.
//  - MAVERICK = comprou do fornecedor MAIS CARO existindo o MAIS BARATO conhecido
//           pra o MESMO item. Reusa `panoramaProdutos` (a autoridade de "é a
//           mesma peça?") — só entra oportunidade real, nunca item suspeito.
//
// Dinheiro em centavos; mês no fuso BR (UTC−3), igual a `serieMensal`.
// ===========================================================================

/** Mês AAAA-MM de uma data ISO, resolvido no fuso do Brasil (BRT = UTC−3). */
function mesBrt(iso: string): string | null {
  const t = tempo(iso);
  if (t == null) return null;
  const d = new Date(t - 3 * MS_DIA / 24);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Uma linha de compra já higienizada (preço válido, artefato de escala fora). */
interface LinhaBruta {
  raiz: string;
  cnpj: string | null;
  fornecedor: string | null;
  nota_id: string | null;
  preco: number;
  quantidade: number;
  data: string;
}

/** Um produto (chaveProduto) com suas linhas de compra agrupadas por empresa. */
interface GrupoBruto {
  chave: string;
  ncm: string;
  descricao: string;
  unidade: string | null;
  /** Linhas por RAIZ de CNPJ (matriz+filial juntas), já sem artefato de escala. */
  porRaiz: Map<string, LinhaBruta[]>;
  /** Todas as linhas higienizadas (achatadas), pra o preço-padrão do item. */
  todas: LinhaBruta[];
}

/**
 * Agrupa o histórico por PRODUTO (chaveProduto), como `panoramaProdutos` faz no
 * começo: só a unidade dominante do grupo, e o artefato de escala (10×/100× por
 * quantidade errada) descartado POR EMPRESA — igual ao ranking, pra não divergir.
 */
function agruparProdutoBruto(itens: ItemHistorico[]): GrupoBruto[] {
  const porProduto = agruparPorProduto(itens);
  const grupos: GrupoBruto[] = [];
  for (const [chave, grupo] of porProduto) {
    const ncm = grupo.find((g) => g.ncm)?.ncm ?? '';
    const unidadeDom = nomeMaisComum(grupo.map((g) => g.unidade ?? '')) || null;
    const doGrupo = grupo.filter((g) => (g.unidade ?? '') === (unidadeDom ?? ''));

    const porRaiz = new Map<string, LinhaBruta[]>();
    const todas: LinhaBruta[] = [];
    // Junta por empresa e limpa o artefato de escala DENTRO de cada empresa.
    const porEmpresa = new Map<string, ItemHistorico[]>();
    for (const it of doGrupo) {
      if (!it.cnpj) continue;
      const raiz = raizCnpj(it.cnpj);
      const l = porEmpresa.get(raiz) ?? [];
      l.push(it);
      porEmpresa.set(raiz, l);
    }
    for (const [raiz, its] of porEmpresa) {
      const limpos = filtrarArtefatosDeEscala(its.map((i) => i.preco));
      const ref = mediana(limpos);
      const linhas: LinhaBruta[] = [];
      for (const it of its) {
        // Mesma trava do filtrarArtefatosDeEscala (FATOR_ARTEFATO = 5), mas
        // mantendo o vínculo com a linha (data/quantidade/nota).
        if (ref > 0 && (it.preco / ref >= FATOR_ARTEFATO || it.preco / ref <= 1 / FATOR_ARTEFATO)) continue;
        const linha: LinhaBruta = {
          raiz,
          cnpj: it.cnpj,
          fornecedor: it.fornecedor ?? null,
          nota_id: it.nota_id ?? null,
          preco: it.preco,
          quantidade: it.quantidade > 0 ? it.quantidade : 0,
          data: it.data,
        };
        linhas.push(linha);
        todas.push(linha);
      }
      if (linhas.length > 0) porRaiz.set(raiz, linhas);
    }
    if (todas.length === 0) continue;
    grupos.push({
      chave,
      ncm,
      descricao: nomeMaisComum(doGrupo.map((g) => g.descricao)),
      unidade: unidadeDom,
      porRaiz,
      todas,
    });
  }
  return grupos;
}

/** Um mês do PPV: quanto foi pago acima (e abaixo) do padrão, em centavos. */
export interface PontoPpv {
  /** AAAA-MM. */
  mes: string;
  /** Variação líquida (acima − abaixo), centavos. Positivo = pagou a mais. */
  ppv: number;
  /** Só o que foi pago ACIMA do padrão no mês (a manchete), centavos. */
  acima: number;
  /** Só o que foi pago ABAIXO do padrão no mês (economia natural), centavos. */
  abaixo: number;
}

/** Um item/fornecedor que puxou o PPV pra cima (pagou acima do padrão). */
export interface OfensorPpv {
  /** chaveProduto — abre o drill-down (`/api/custo/produto`). */
  chave: string;
  ncm: string;
  descricao: string;
  unidade: string | null;
  cnpj: string | null;
  fornecedor: string | null;
  /** Preço-padrão do item (mediana do histórico), centavos/unidade. */
  preco_padrao: number;
  /** Preço médio que ESTE fornecedor pagou (ponderado por quantidade), centavos/unidade. */
  preco_pago: number;
  /** Quanto acima do padrão, em %. */
  excesso_pct: number;
  /** Unidades compradas deste fornecedor no período. */
  unidades: number;
  /** Notas fiscais distintas. */
  compras: number;
  /** PPV deste fornecedor neste item (centavos) — (pago − padrão) × unidades. */
  ppv: number;
  /**
   * CAUSA provável da variação (reforma do Custo — PPV etiquetado, padrão dos
   * ERPs): alerta sem causa treina o usuário a ignorar alerta.
   *  - 'mercado'    → o item subiu pra TODO fornecedor (inflação, não culpa dele)
   *  - 'volume'     → quem compra quantidade maior paga menos; este comprou pouco
   *  - 'fornecedor' → existe fornecedor com mediana mais barata pro mesmo item
   *  - 'sem_causa'  → pagou acima do padrão sem explicação óbvia — negocie
   */
  causa: 'mercado' | 'volume' | 'fornecedor' | 'sem_causa';
  /** Diagnóstico pronto em pt-BR (a munição da negociação). */
  causa_frase: string;
}

export interface ResultadoPpv {
  /** Σ do que foi pago acima do padrão no período (centavos) — o número do mês. */
  total_acima: number;
  /** Σ do que foi pago abaixo do padrão (centavos, positivo). */
  total_abaixo: number;
  /** total_acima − total_abaixo (centavos). */
  total_liquido: number;
  /** Série mês a mês (só meses com dado, em ordem). */
  serie: PontoPpv[];
  /** Top ofensores (net positivo), do maior PPV pro menor. */
  ofensores: OfensorPpv[];
  /** Produtos com histórico suficiente pra ter um preço-padrão confiável. */
  produtos_analisados: number;
  /** Produtos ignorados por histórico raso (&lt; minCompras) — nunca acusa no escuro. */
  produtos_sem_base: number;
}

/**
 * PPV — variação de preço de compra. Para cada produto com histórico suficiente,
 * o preço-padrão é a mediana das linhas; cada compra rende (preço − padrão) ×
 * quantidade. Positivo = pagou acima do que costuma; negativo = abaixo. Nada de
 * projeção: é o que REALMENTE se pagou vs o próprio normal, no período recebido.
 * Produto "suspeito" (dois itens diferentes sob o mesmo nome) fica de fora — a
 * dispersão dele não é preço, é identidade errada (mesma trava do panorama).
 */
export function calcularPpv(
  itens: ItemHistorico[],
  opts?: { minCompras?: number }
): ResultadoPpv {
  const minCompras = opts?.minCompras ?? MIN_HISTORICO_JUSTO;
  // Reusa a autoridade de "é a mesma peça?": produto suspeito fica fora do PPV.
  const suspeitos = new Set(
    panoramaProdutos(itens).filter((l) => l.suspeita_item_diferente).map((l) => l.chave)
  );

  const grupos = agruparProdutoBruto(itens);
  const porMes = new Map<string, { acima: number; abaixo: number }>();
  const porOfensor = new Map<
    string,
    {
      chave: string;
      ncm: string;
      descricao: string;
      unidade: string | null;
      cnpj: string | null;
      fornecedor: string | null;
      preco_padrao: number;
      somaPagoPonderado: number; // Σ preço×qtd
      unidades: number;
      notas: Set<string>;
      ppv: number;
      causa: OfensorPpv['causa'];
      causa_frase: string;
    }
  >();

  let analisados = 0;
  let semBase = 0;
  for (const g of grupos) {
    if (suspeitos.has(g.chave)) continue;
    if (g.todas.length < minCompras) {
      semBase += 1;
      continue;
    }
    const padrao = mediana(g.todas.map((l) => l.preco));
    if (!(padrao > 0)) {
      semBase += 1;
      continue;
    }
    analisados += 1;

    // ---- Diagnóstico do GRUPO (PPV etiquetado): a matéria-prima das causas ----
    // Mercado: metade antiga × metade recente (por data) — se a mediana recente
    // subiu ≥10% pra TODOS, é inflação do item, não culpa de um fornecedor.
    const porData = [...g.todas].sort((a, b) => (a.data < b.data ? -1 : 1));
    const meioD = Math.floor(porData.length / 2);
    const medAntiga = mediana(porData.slice(0, meioD).map((l) => l.preco));
    const medRecente = mediana(porData.slice(meioD).map((l) => l.preco));
    const mercadoSubiu =
      meioD >= 2 && porData.length - meioD >= 2 && medAntiga > 0 && medRecente >= medAntiga * 1.1;
    const mercadoPct = medAntiga > 0 ? Math.round((medRecente / medAntiga - 1) * 100) : 0;
    // Volume: metade de compras pequenas × metade de grandes (por quantidade) —
    // se comprar mais sai ≥10% mais barato, volume explica preço alto de quem
    // compra pouco.
    const porQtd = [...g.todas].sort((a, b) => a.quantidade - b.quantidade);
    const meioQ = Math.floor(porQtd.length / 2);
    const medPrecoQtdBaixa = mediana(porQtd.slice(0, meioQ).map((l) => l.preco));
    const medPrecoQtdAlta = mediana(porQtd.slice(meioQ).map((l) => l.preco));
    const volumeImporta =
      meioQ >= 2 && medPrecoQtdAlta > 0 && medPrecoQtdAlta <= medPrecoQtdBaixa * 0.9;
    const qtdMedianaGrupo = mediana(g.todas.map((l) => l.quantidade));
    // Fornecedor: mediana por raiz — existe alguém estruturalmente mais barato?
    const medianaPorRaiz = new Map<string, number>();
    for (const [raiz, linhas] of g.porRaiz) {
      medianaPorRaiz.set(raiz, mediana(linhas.map((l) => l.preco)));
    }
    const melhorMediana = Math.min(...medianaPorRaiz.values());

    for (const [raiz, linhas] of g.porRaiz) {
      const chaveOf = `${g.chave}::${raiz}`;
      // Causa deste fornecedor neste item (a primeira que explica, na ordem
      // mercado → volume → fornecedor → sem causa).
      let causa: OfensorPpv['causa'] = 'sem_causa';
      let causaFrase =
        'Pagou acima do padrão do próprio histórico sem causa aparente — bom argumento pra negociar.';
      const qtdMedianaRaiz = mediana(linhas.map((l) => l.quantidade));
      if (mercadoSubiu) {
        causa = 'mercado';
        causaFrase = `O preço deste item subiu ~${mercadoPct}% pra TODOS os fornecedores — é o mercado, não este fornecedor. Compare com a inflação da sua cesta antes de cobrar.`;
      } else if (volumeImporta && qtdMedianaRaiz < qtdMedianaGrupo) {
        causa = 'volume';
        causaFrase =
          'Neste item, quem compra quantidade MAIOR paga menos — estas compras foram em volume abaixo da mediana. Vale juntar pedidos.';
      } else if (medianaPorRaiz.size >= 2 && (medianaPorRaiz.get(raiz) ?? 0) > melhorMediana * 1.05) {
        causa = 'fornecedor';
        causaFrase =
          'Existe fornecedor com mediana mais barata pro MESMO item — veja "Onde economizar" e considere migrar a compra.';
      }
      for (const l of linhas) {
        const variacaoLinha = (l.preco - padrao) * l.quantidade;
        const mes = mesBrt(l.data);
        if (mes) {
          const m = porMes.get(mes) ?? { acima: 0, abaixo: 0 };
          if (variacaoLinha >= 0) m.acima += variacaoLinha;
          else m.abaixo += -variacaoLinha;
          porMes.set(mes, m);
        }
        let of = porOfensor.get(chaveOf);
        if (!of) {
          of = {
            chave: g.chave,
            ncm: g.ncm,
            descricao: g.descricao,
            unidade: g.unidade,
            cnpj: l.cnpj,
            fornecedor: l.fornecedor,
            preco_padrao: padrao,
            somaPagoPonderado: 0,
            unidades: 0,
            notas: new Set<string>(),
            ppv: 0,
            causa,
            causa_frase: causaFrase,
          };
          porOfensor.set(chaveOf, of);
        }
        of.somaPagoPonderado += l.preco * l.quantidade;
        of.unidades += l.quantidade;
        of.ppv += variacaoLinha;
        if (l.nota_id) of.notas.add(l.nota_id);
      }
    }
  }

  let total_acima = 0;
  let total_abaixo = 0;
  const serie: PontoPpv[] = [...porMes.entries()]
    .map(([mes, m]) => {
      total_acima += m.acima;
      total_abaixo += m.abaixo;
      return { mes, ppv: Math.round(m.acima - m.abaixo), acima: Math.round(m.acima), abaixo: Math.round(m.abaixo) };
    })
    .sort((a, b) => (a.mes < b.mes ? -1 : 1));

  const ofensores: OfensorPpv[] = [...porOfensor.values()]
    .filter((o) => o.ppv > 0 && o.unidades > 0)
    .map((o) => {
      const pago = o.somaPagoPonderado / o.unidades;
      return {
        chave: o.chave,
        ncm: o.ncm,
        descricao: o.descricao,
        unidade: o.unidade,
        cnpj: o.cnpj,
        fornecedor: o.fornecedor,
        preco_padrao: Math.round(o.preco_padrao),
        preco_pago: Math.round(pago),
        excesso_pct: o.preco_padrao > 0 ? Math.round((pago / o.preco_padrao - 1) * 100) : 0,
        unidades: Math.round(o.unidades),
        compras: o.notas.size,
        ppv: Math.round(o.ppv),
        causa: o.causa,
        causa_frase: o.causa_frase,
      };
    })
    .sort((a, b) => b.ppv - a.ppv);

  return {
    total_acima: Math.round(total_acima),
    total_abaixo: Math.round(total_abaixo),
    total_liquido: Math.round(total_acima - total_abaixo),
    serie,
    ofensores,
    produtos_analisados: analisados,
    produtos_sem_base: semBase,
  };
}

/** Um mês do maverick: quanto vazou por comprar do caro tendo o barato. */
export interface PontoMaverick {
  /** AAAA-MM. */
  mes: string;
  /** Vazado no mês (centavos). */
  vazado: number;
}

/** Um caso de compra fora do padrão: fornecedor caro × o mais barato conhecido. */
export interface OfensorMaverick {
  /** chaveProduto — abre o drill-down. */
  chave: string;
  ncm: string;
  descricao: string;
  unidade: string | null;
  /** O fornecedor CARO (de quem você comprou pagando a mais). */
  cnpj: string | null;
  fornecedor: string | null;
  /** Preço mediano deste fornecedor caro, centavos/unidade. */
  seu_preco: number;
  /** O fornecedor mais barato conhecido do item. */
  mais_barato_fornecedor: string;
  mais_barato_preco: number;
  /** Quanto acima do mais barato, em %. */
  excesso_pct: number;
  /** Unidades compradas do caro no período. */
  unidades: number;
  /** Notas distintas. */
  compras: number;
  /** Vazado (centavos) = (seu_preco − mais_barato) × unidades. */
  vazado: number;
}

export interface ResultadoMaverick {
  /** Σ do vazado no período (centavos) — o dinheiro deixado na mesa. */
  total_vazado: number;
  /** Série mês a mês (só meses com dado). */
  serie: PontoMaverick[];
  /** Casos, do maior vazamento pro menor. */
  ofensores: OfensorMaverick[];
  /** Produtos comparáveis analisados (2+ fornecedores, oportunidade real). */
  produtos_analisados: number;
}

/**
 * MAVERICK — compra fora do padrão. Reusa `panoramaProdutos` pra saber, com a
 * MESMA trava de identidade do resto do sistema, quais produtos têm oportunidade
 * real (2+ fornecedores, um mais barato, sem suspeita de peça diferente) e quem é
 * o mais barato. Para cada fornecedor mais caro, soma (seu preço mediano − o mais
 * barato) × unidades compradas dele no período. A série mensal distribui esse
 * mesmo total pelas datas das compras — some sem inventar.
 */
export function detectarMaverick(itens: ItemHistorico[]): ResultadoMaverick {
  const comparaveis = panoramaProdutos(itens).filter(
    (l) => l.estado === 'oportunidade' && !l.suspeita_item_diferente
  );
  const grupos = new Map(agruparProdutoBruto(itens).map((g) => [g.chave, g]));

  const porMes = new Map<string, number>();
  const ofensores: OfensorMaverick[] = [];
  let analisados = 0;

  for (const l of comparaveis) {
    const g = grupos.get(l.chave);
    if (!g) continue;
    analisados += 1;
    const barato = l.mais_barato;
    for (const f of l.fornecedores) {
      if (f.raiz === barato.raiz || f.preco <= barato.preco) continue;
      const linhas = g.porRaiz.get(f.raiz) ?? [];
      let unidades = 0;
      const notas = new Set<string>();
      for (const linha of linhas) {
        unidades += linha.quantidade;
        if (linha.nota_id) notas.add(linha.nota_id);
        const mes = mesBrt(linha.data);
        if (mes) porMes.set(mes, (porMes.get(mes) ?? 0) + (f.preco - barato.preco) * linha.quantidade);
      }
      if (!(unidades > 0)) continue;
      ofensores.push({
        chave: l.chave,
        ncm: l.ncm,
        descricao: l.descricao,
        unidade: l.unidade,
        cnpj: f.cnpj,
        fornecedor: f.fornecedor,
        seu_preco: Math.round(f.preco),
        mais_barato_fornecedor: barato.fornecedor,
        mais_barato_preco: Math.round(barato.preco),
        excesso_pct: barato.preco > 0 ? Math.round((f.preco / barato.preco - 1) * 100) : 0,
        unidades: Math.round(unidades),
        compras: notas.size,
        vazado: Math.round((f.preco - barato.preco) * unidades),
      });
    }
  }

  const serie: PontoMaverick[] = [...porMes.entries()]
    .map(([mes, v]) => ({ mes, vazado: Math.round(v) }))
    .sort((a, b) => (a.mes < b.mes ? -1 : 1));
  const total_vazado = ofensores.reduce((s, o) => s + o.vazado, 0);

  return {
    total_vazado,
    serie,
    ofensores: ofensores.sort((a, b) => b.vazado - a.vazado),
    produtos_analisados: analisados,
  };
}

// ===========================================================================
// Fatia 4 — Enxergar o TODO: curva ABC + índice de preço da cesta (CPI).
// Puras, sobre o histórico de itens que o resto do módulo já carrega.
// ===========================================================================

export type ClasseAbc = 'A' | 'B' | 'C';

export interface ItemAbc {
  chave: string;
  rotulo: string;
  gasto: number; // centavos
  participacao_pct: number; // % do total
  acumulado_pct: number; // % acumulado (curva)
  classe: ClasseAbc;
}

export interface ResumoAbc {
  itens: ItemAbc[];
  total: number;
  contagem: { A: number; B: number; C: number };
  gasto: { A: number; B: number; C: number };
}

/**
 * Curva ABC clássica (regra 80/20) sobre uma lista de gastos rotulados. Ordena
 * do maior gasto pro menor, acumula o % e classifica: A até o `corteA` (80% por
 * padrão), B até o `corteB` (95%), C o resto. Serve pra produto OU fornecedor —
 * quem chama monta as `entradas`. Ignora gasto <= 0.
 */
export function curvaAbc(
  entradas: { chave: string; rotulo: string; gasto: number }[],
  opts?: { corteA?: number; corteB?: number }
): ResumoAbc {
  const corteA = opts?.corteA ?? 80;
  const corteB = opts?.corteB ?? 95;
  const validas = entradas.filter((e) => e.gasto > 0).sort((a, b) => b.gasto - a.gasto);
  const total = validas.reduce((s, e) => s + e.gasto, 0);
  const contagem = { A: 0, B: 0, C: 0 };
  const gasto = { A: 0, B: 0, C: 0 };

  let acumulado = 0;
  const itens: ItemAbc[] = validas.map((e) => {
    const participacao_pct = total > 0 ? (e.gasto / total) * 100 : 0;
    // Classe pela posição na curva ANTES de somar este item — assim o item que
    // CRUZA o corte ainda entra na classe do corte (e o 1º item, mesmo que
    // sozinho passe de 80%, é sempre A). É o comportamento clássico da ABC.
    const classe: ClasseAbc =
      acumulado < corteA - 1e-9 ? 'A' : acumulado < corteB - 1e-9 ? 'B' : 'C';
    acumulado += participacao_pct;
    contagem[classe] += 1;
    gasto[classe] += e.gasto;
    return {
      chave: e.chave,
      rotulo: e.rotulo,
      gasto: e.gasto,
      participacao_pct: Math.round(participacao_pct * 10) / 10,
      acumulado_pct: Math.round(Math.min(acumulado, 100) * 10) / 10,
      classe,
    };
  });

  return { itens, total: Math.round(total), contagem, gasto };
}

/** Mês (AAAA-MM) de uma data ISO no fuso do Brasil (mesma conta da serieMensal). */
function mesBr(data: string): string | null {
  const t = tempo(data);
  if (t == null) return null;
  const d = new Date(t - 3 * 60 * 60 * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export interface PontoCpi {
  mes: string;
  /** Índice (base 100 no 1º mês). null = cesta vazia naquele mês. */
  indice: number | null;
  /** Quantos produtos casaram com a base neste mês. */
  itens: number;
}

export interface ResumoCpi {
  base_mes: string | null;
  indice_atual: number | null;
  /** Variação acumulada vs base, em % (indice_atual − 100). */
  variacao_pct: number | null;
  serie: PontoCpi[];
  /** Produtos que mais puxaram o índice (variação vs base × peso na cesta). */
  puxadores: { descricao: string; variacao_pct: number; peso_pct: number }[];
}

/**
 * ÍNDICE DE PREÇO DA CESTA (CPI próprio) — a inflação REAL do que a empresa
 * compra, isolada de "comprei mais/menos". Método matched-basket de Laspeyres:
 * pra cada mês só entram os produtos que também existiam no mês-BASE, e o peso é
 * a quantidade comprada na base (cesta fixa). Assim o índice sobe só quando o
 * PREÇO sobe, não quando o volume muda. 100 = igual à base. Preço do produto no
 * mês = mediana dos unitários (sem artefato de escala). Casa por chaveProduto.
 */
export function indiceCestaCpi(itens: ItemHistorico[], opts: { agora: number; meses: number }): ResumoCpi {
  const meses = Math.max(1, Math.min(opts.meses, 60));
  const fim = new Date(opts.agora - 3 * 60 * 60 * 1000);
  const chavesMes: string[] = [];
  for (let i = meses - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(fim.getUTCFullYear(), fim.getUTCMonth() - i, 1));
    chavesMes.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  const dentro = new Set(chavesMes);

  // produto -> mês -> { precos[], qtd }
  const porProduto = new Map<string, { descricao: string; meses: Map<string, { precos: number[]; qtd: number }> }>();
  for (const it of itens) {
    if (!(it.preco > 0)) continue;
    const chave = chaveProduto(it);
    if (!chave) continue;
    const mes = mesBr(it.data);
    if (!mes || !dentro.has(mes)) continue;
    let p = porProduto.get(chave);
    if (!p) {
      p = { descricao: limparNomeProduto(it.descricao) || it.descricao, meses: new Map() };
      porProduto.set(chave, p);
    }
    let m = p.meses.get(mes);
    if (!m) {
      m = { precos: [], qtd: 0 };
      p.meses.set(mes, m);
    }
    m.precos.push(it.preco);
    m.qtd += it.quantidade > 0 ? it.quantidade : 0;
  }

  // Preço mensal (mediana, sem artefato) por produto.
  const precoMes = new Map<string, Map<string, { preco: number; qtd: number }>>();
  for (const [chave, p] of porProduto) {
    const mm = new Map<string, { preco: number; qtd: number }>();
    for (const [mes, m] of p.meses) {
      const limpos = filtrarArtefatosDeEscala(m.precos);
      const preco = mediana(limpos.length ? limpos : m.precos);
      if (preco > 0) mm.set(mes, { preco, qtd: m.qtd });
    }
    if (mm.size) precoMes.set(chave, mm);
  }

  // Mês-base = 1º mês da janela com algum produto precificado.
  const baseMes = chavesMes.find((mes) => [...precoMes.values()].some((mm) => mm.has(mes))) ?? null;
  if (!baseMes) {
    return {
      base_mes: null,
      indice_atual: null,
      variacao_pct: null,
      serie: chavesMes.map((mes) => ({ mes, indice: null, itens: 0 })),
      puxadores: [],
    };
  }

  // Peso da cesta = quantidade do produto no mês-base (Laspeyres). Sem qtd, peso 1.
  const cesta: { chave: string; descricao: string; precoBase: number; peso: number }[] = [];
  for (const [chave, mm] of precoMes) {
    const base = mm.get(baseMes);
    if (!base) continue;
    cesta.push({
      chave,
      descricao: porProduto.get(chave)?.descricao ?? chave,
      precoBase: base.preco,
      peso: base.qtd > 0 ? base.qtd : 1,
    });
  }

  const denom = cesta.reduce((s, c) => s + c.precoBase * c.peso, 0);
  const serie: PontoCpi[] = chavesMes.map((mes) => {
    if (mes < baseMes) return { mes, indice: null, itens: 0 };
    let num = 0;
    let base = 0;
    let n = 0;
    for (const c of cesta) {
      const pt = precoMes.get(c.chave)?.get(mes);
      if (!pt) continue; // só produtos presentes neste mês E na base (matched)
      num += pt.preco * c.peso;
      base += c.precoBase * c.peso;
      n += 1;
    }
    if (base <= 0) return { mes, indice: null, itens: 0 };
    return { mes, indice: Math.round((num / base) * 1000) / 10, itens: n };
  });

  const ultimo = [...serie].reverse().find((p) => p.indice != null) ?? null;
  const indice_atual = ultimo?.indice ?? null;

  const puxadores = ultimo
    ? cesta
        .map((c) => {
          const pt = precoMes.get(c.chave)?.get(ultimo.mes);
          if (!pt) return null;
          const variacao_pct = Math.round((pt.preco / c.precoBase - 1) * 1000) / 10;
          const peso_pct = denom > 0 ? Math.round(((c.precoBase * c.peso) / denom) * 1000) / 10 : 0;
          return { descricao: c.descricao, variacao_pct, peso_pct };
        })
        .filter((x): x is NonNullable<typeof x> => x != null && x.variacao_pct !== 0)
        .sort((a, b) => Math.abs(b.variacao_pct * b.peso_pct) - Math.abs(a.variacao_pct * a.peso_pct))
        .slice(0, 8)
    : [];

  return {
    base_mes: baseMes,
    indice_atual,
    variacao_pct: indice_atual != null ? Math.round((indice_atual - 100) * 10) / 10 : null,
    serie,
    puxadores,
  };
}

// ===========================================================================
// Fatia 4 (resto) — Cubo de gastos (cross-tab) + Consolidação de fornecedores.
// ===========================================================================

export type EixoCubo = 'fornecedor' | 'categoria' | 'modelo';

export interface CelulaCubo {
  coluna: string;
  gasto: number;
}
export interface LinhaCubo {
  rotulo: string;
  total: number;
  celulas: CelulaCubo[];
}
export interface ResumoCubo {
  linha_eixo: EixoCubo;
  coluna_eixo: EixoCubo;
  colunas: string[]; // top-N + "outros", na ordem
  linhas: LinhaCubo[];
  total: number;
}

/** Rótulo do item num eixo do cubo. */
function eixoRotulo(it: ItemHistorico, eixo: EixoCubo): string {
  if (eixo === 'fornecedor') return it.fornecedor ?? raizCnpj(it.cnpj) ?? '—';
  if (eixo === 'categoria') return it.categoria_confirmada ?? 'sem categoria';
  return it.modelo ?? 'sem veículo';
}

/**
 * CUBO de gastos: cruza DOIS eixos (fornecedor × categoria × veículo) numa
 * tabela. `linha` e `coluna` escolhem os eixos; as colunas são as top-N por
 * gasto + "outros" (pra não explodir a largura). gasto = preço × quantidade.
 */
export function spendCube(
  itens: ItemHistorico[],
  linha: EixoCubo,
  coluna: EixoCubo,
  opts?: { topColunas?: number }
): ResumoCubo {
  const topN = opts?.topColunas ?? 8;
  const totalColuna = new Map<string, number>();
  const grade = new Map<string, Map<string, number>>();
  let total = 0;

  for (const it of itens) {
    const gasto = it.preco > 0 && it.quantidade > 0 ? it.preco * it.quantidade : 0;
    if (gasto <= 0) continue;
    const rl = eixoRotulo(it, linha);
    const rc = eixoRotulo(it, coluna);
    total += gasto;
    totalColuna.set(rc, (totalColuna.get(rc) ?? 0) + gasto);
    let m = grade.get(rl);
    if (!m) {
      m = new Map();
      grade.set(rl, m);
    }
    m.set(rc, (m.get(rc) ?? 0) + gasto);
  }

  // Colunas: top-N por gasto; o resto vira "outros".
  const colsOrdenadas = [...totalColuna.entries()].sort((a, b) => b[1] - a[1]);
  const principais = colsOrdenadas.slice(0, topN).map(([c]) => c);
  const temOutros = colsOrdenadas.length > topN;
  const setPrincipais = new Set(principais);
  const colunas = temOutros ? [...principais, 'outros'] : principais;

  const linhas: LinhaCubo[] = [...grade.entries()]
    .map(([rotulo, m]) => {
      const celulas: CelulaCubo[] = colunas.map((c) => {
        if (c === 'outros' && temOutros) {
          let soma = 0;
          for (const [k, v] of m) if (!setPrincipais.has(k)) soma += v;
          return { coluna: c, gasto: Math.round(soma) };
        }
        return { coluna: c, gasto: Math.round(m.get(c) ?? 0) };
      });
      const totalLinha = celulas.reduce((s, x) => s + x.gasto, 0);
      return { rotulo, total: totalLinha, celulas };
    })
    .sort((a, b) => b.total - a.total);

  return { linha_eixo: linha, coluna_eixo: coluna, colunas, linhas, total: Math.round(total) };
}

export interface ConsolidacaoCategoria {
  categoria: string;
  gasto_total: number;
  /** Quantas EMPRESAS (raízes) fornecem nessa categoria. */
  fornecedores: number;
  /** Fatia de gasto dos 2 maiores (%) — alta = já concentrado; baixa = pulverizado. */
  concentracao_pct: number;
  /** Quem mais fornece na categoria. */
  lider: string | null;
  /** Economia/ano ao consolidar no mais barato os itens comparáveis (centavos). */
  economia_anual: number;
}

/**
 * CONSOLIDAÇÃO de fornecedores por categoria: mostra onde a compra está
 * pulverizada e quanto dá pra economizar juntando no mais barato. A economia
 * reusa `compararProdutosEntreFornecedores` (mesmo motor da lente "onde
 * economizar"), restrito aos itens da categoria. Ordena por economia potencial.
 */
export function consolidacaoFornecedor(itens: ItemHistorico[]): ConsolidacaoCategoria[] {
  const porCat = new Map<string, ItemHistorico[]>();
  for (const it of itens) {
    if (!(it.preco > 0 && it.quantidade > 0)) continue;
    const cat = it.categoria_confirmada ?? 'sem categoria';
    const lista = porCat.get(cat) ?? [];
    lista.push(it);
    porCat.set(cat, lista);
  }

  const resultado: ConsolidacaoCategoria[] = [];
  for (const [categoria, lista] of porCat) {
    const gastoPorForn = new Map<string, { nome: string; gasto: number }>();
    let gasto_total = 0;
    for (const it of lista) {
      const gasto = it.preco * it.quantidade;
      gasto_total += gasto;
      const raiz = raizCnpj(it.cnpj) || '—';
      const a = gastoPorForn.get(raiz) ?? { nome: it.fornecedor ?? raiz, gasto: 0 };
      a.gasto += gasto;
      if (it.fornecedor) a.nome = it.fornecedor;
      gastoPorForn.set(raiz, a);
    }
    const ordenados = [...gastoPorForn.values()].sort((a, b) => b.gasto - a.gasto);
    const top2 = ordenados.slice(0, 2).reduce((s, f) => s + f.gasto, 0);
    const economia_anual = compararProdutosEntreFornecedores(lista).reduce((s, op) => s + op.economia_anual, 0);
    resultado.push({
      categoria,
      gasto_total: Math.round(gasto_total),
      fornecedores: ordenados.length,
      concentracao_pct: gasto_total > 0 ? Math.round((top2 / gasto_total) * 100) : 0,
      lider: ordenados[0]?.nome ?? null,
      economia_anual: Math.round(economia_anual),
    });
  }

  return resultado.sort((a, b) => b.economia_anual - a.economia_anual || b.gasto_total - a.gasto_total);
}
