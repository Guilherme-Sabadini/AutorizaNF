// "O Olho" — inteligência de CUSTO sobre as notas (cérebro PURO, sem banco).
//
// Foco: CONTROLE DE CUSTO e MOVIMENTO DE VALOR — o que está encarecendo, o que
// fugiu do padrão, onde o real está escorrendo. NÃO é detector de vencimento
// nem de duplicata (isso ficou de fora a pedido do Guilherme — 20/07/2026).
//
// Recebe UMA nota + o contexto do fornecedor (mediana e histórico das notas
// anteriores do MESMO CNPJ) e devolve um placar de SUSPEITA (0–100, quanto
// maior mais suspeito) + uma lista de ACHADOS em português, cada um explicando
// o porquê e, quando dá, quantos reais estão em jogo. Não decide, não bloqueia,
// não paga — só ENXERGA e APONTA.
//
// Cálculo puro (mesmo padrão de score-fornecedor.ts / regras.ts) — a rota junta
// os dados e chama aqui; a suíte testa-olho.ts cobre cada detector.
//
// REGRA DE OURO do projeto: o Olho NUNCA mexe em valor. Só compara o que já foi
// extraído. Dinheiro é sempre em CENTAVOS (inteiro).
//
// Sentidos desta fatia (todos com dado que JÁ existe no banco):
//   1. fora_da_mediana     nota muito acima do padrão de gasto do fornecedor
//   2. soma_itens_diverge  soma dos itens ≠ total da nota (valor "quebrado")
//   3. retencao_incoerente bruto ≤ líquido (invariante do valor_bruto)
//   4. valor_redondo       valor "redondo demais" p/ quem sempre tem centavos
//   5. picotagem           muitas notas do mesmo CNPJ na mesma semana
//
// O detector mais poderoso — PREÇO POR UNIDADE (R$/litro, R$/pneu subindo) —
// AINDA NÃO está aqui porque o itens_json não guarda quantidade/valor unitário.
// Capturar isso do XML é a próxima fatia (é o coração do controle de custo).

export interface ItemAvaliado {
  descricao: string;
  /** CENTAVOS, ou null quando o XML não trouxe o valor do item. */
  valor: number | null;
}

export interface NotaHistorica {
  /** CENTAVOS (líquido), ou null. */
  valor: number | null;
  /** ISO ou AAAA-MM-DD — quando a nota ENTROU (criada_em). */
  criada_em: string;
  status: string;
}

export interface EntradaOlho {
  /** Valor LÍQUIDO da nota em centavos (o canônico). */
  valor: number | null;
  /** Valor BRUTO em centavos; != null ⟺ há retenção (deve ser > líquido). */
  valor_bruto: number | null;
  /** Itens da nota (só NF-e traz; NFS-e/PDF pode vir vazio). */
  itens: ItemAvaliado[];
  /** Mediana histórica (centavos) do fornecedor; null se < 3 notas decididas. */
  mediana_centavos: number | null;
  /** Notas ANTERIORES do MESMO CNPJ (não inclui a que está sendo avaliada). */
  historico: NotaHistorica[];
}

export type Severidade = 'observar' | 'suspeita';
export type FaixaOlho = 'ok' | 'observar' | 'suspeita';

export interface Achado {
  /** Slug estável do detector (pra UI/telemetria). */
  codigo: string;
  severidade: Severidade;
  /** Rótulo curto ("Acima do padrão"). */
  titulo: string;
  /** Frase em pt-BR explicando o porquê. */
  detalhe: string;
  /** Reais EM JOGO em centavos, quando dá pra estimar; senão null. */
  reais_em_jogo: number | null;
}

export interface ResultadoOlho {
  /** 0–100: quanto maior, mais suspeito. */
  pontos: number;
  faixa: FaixaOlho;
  achados: Achado[];
}

// Quantos pontos cada achado vale (somados, teto 100).
const PONTOS = {
  fora_da_mediana_alto: 35,
  fora_da_mediana_leve: 15,
  soma_itens_diverge: 30,
  retencao_incoerente: 30,
  valor_redondo: 8,
  picotagem: 20,
} as const;

// Limiares (ajustáveis num só lugar).
const MEDIANA_LEVE = 0.3; // +30% acima da mediana → observar
const MEDIANA_ALTO = 0.8; // +80% acima da mediana → suspeita
const TOLERANCIA_ITENS = 100; // R$ 1,00 de folga na soma dos itens (arredondamento)
const MIN_HISTORICO_CENTAVOS = 3; // mínimo pra afirmar "costuma ter centavos"
const CENTAVOS_FRACAO = 0.6; // 60%+ do histórico com centavos → esperado ter
const PICOTAGEM_MIN = 3; // 3+ notas do mesmo CNPJ...
const PICOTAGEM_DIAS = 7; // ...em 7 dias

const MS_DIA = 24 * 60 * 60 * 1000;

/** Parse tolerante: aceita ISO ou AAAA-MM-DD; devolve ms ou null. */
function tempo(iso: string | null): number | null {
  if (!iso) return null;
  const t = Date.parse(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  return Number.isNaN(t) ? null : t;
}

function reaisBr(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

function temCentavos(valor: number): boolean {
  return valor % 100 !== 0;
}

function faixaDosPontos(pontos: number): FaixaOlho {
  if (pontos >= 50) return 'suspeita';
  if (pontos >= 20) return 'observar';
  return 'ok';
}

/** Avalia uma nota e devolve placar de suspeita + achados. */
export function avaliarNota(e: EntradaOlho): ResultadoOlho {
  const achados: Achado[] = [];
  const valor = e.valor;

  // 1. Fora da mediana do fornecedor -------------------------------------
  if (valor != null && valor > 0 && e.mediana_centavos != null && e.mediana_centavos > 0) {
    const excesso = valor / e.mediana_centavos - 1; // fração acima da mediana
    if (excesso >= MEDIANA_ALTO) {
      achados.push({
        codigo: 'fora_da_mediana',
        severidade: 'suspeita',
        titulo: 'Muito acima do padrão',
        detalhe: `Esta nota está ${Math.round(excesso * 100)}% acima do que você costuma pagar deste fornecedor (mediana ${reaisBr(e.mediana_centavos)}).`,
        reais_em_jogo: valor - e.mediana_centavos,
      });
    } else if (excesso >= MEDIANA_LEVE) {
      achados.push({
        codigo: 'fora_da_mediana',
        severidade: 'observar',
        titulo: 'Acima do padrão',
        detalhe: `Está ${Math.round(excesso * 100)}% acima da mediana deste fornecedor (${reaisBr(e.mediana_centavos)}).`,
        reais_em_jogo: valor - e.mediana_centavos,
      });
    }
  }

  // 2. Soma dos itens diverge do total -----------------------------------
  // Só afirma quando TODOS os itens têm valor (senão a soma é parcial).
  if (valor != null && valor > 0 && e.itens.length > 0) {
    const todosComValor = e.itens.every((i) => i.valor != null && i.valor >= 0);
    if (todosComValor) {
      const soma = e.itens.reduce((s, i) => s + (i.valor ?? 0), 0);
      const diff = Math.abs(soma - valor);
      if (diff > TOLERANCIA_ITENS) {
        achados.push({
          codigo: 'soma_itens_diverge',
          severidade: 'suspeita',
          titulo: 'Contas não fecham',
          detalhe: `A soma dos ${e.itens.length} itens (${reaisBr(soma)}) não bate com o total da nota (${reaisBr(valor)}) — diferença de ${reaisBr(diff)}.`,
          reais_em_jogo: diff,
        });
      }
    }
  }

  // 3. Retenção incoerente (bruto ≤ líquido) -----------------------------
  // Invariante do projeto: valor_bruto != null ⟺ há retenção ⟹ bruto > líquido.
  if (e.valor_bruto != null && valor != null && e.valor_bruto <= valor) {
    achados.push({
      codigo: 'retencao_incoerente',
      severidade: 'suspeita',
      titulo: 'Retenção sem sentido',
      detalhe: `O valor bruto (${reaisBr(e.valor_bruto)}) não é maior que o líquido (${reaisBr(valor)}) — a retenção informada está incoerente.`,
      reais_em_jogo: null,
    });
  }

  // 4. Valor redondo demais ----------------------------------------------
  // Só quando o fornecedor COSTUMA mandar centavos e esta veio em reais cheios.
  if (valor != null && valor > 0 && !temCentavos(valor)) {
    const comValor = e.historico
      .map((h) => h.valor)
      .filter((v): v is number => v != null && v > 0);
    if (comValor.length >= MIN_HISTORICO_CENTAVOS) {
      const fracComCentavos = comValor.filter(temCentavos).length / comValor.length;
      if (fracComCentavos >= CENTAVOS_FRACAO) {
        achados.push({
          codigo: 'valor_redondo',
          severidade: 'observar',
          titulo: 'Valor redondo demais',
          detalhe: `Este fornecedor quase sempre manda valores com centavos, mas esta nota veio ${reaisBr(valor)} exatos — pode ser estimativa em vez do valor real.`,
          reais_em_jogo: null,
        });
      }
    }
  }

  // 5. Picotagem (compra fatiada) ----------------------------------------
  // Muitas notas do mesmo CNPJ na mesma semana pode ser compra fracionada.
  {
    const agora = Date.now();
    const naSemana = e.historico.filter((h) => {
      const t = tempo(h.criada_em);
      return t != null && agora - t <= PICOTAGEM_DIAS * MS_DIA && h.status !== 'recusada';
    }).length;
    // +1 conta a nota atual
    if (naSemana + 1 >= PICOTAGEM_MIN) {
      achados.push({
        codigo: 'picotagem',
        severidade: 'observar',
        titulo: 'Muitas notas na semana',
        detalhe: `São ${naSemana + 1} notas deste fornecedor em ${PICOTAGEM_DIAS} dias — vale conferir se não é uma compra grande fatiada em várias notas.`,
        reais_em_jogo: null,
      });
    }
  }

  // Placar: soma dos pontos de cada achado, teto 100 -----------------------
  let pontos = 0;
  for (const a of achados) {
    if (a.codigo === 'fora_da_mediana') {
      pontos += a.severidade === 'suspeita' ? PONTOS.fora_da_mediana_alto : PONTOS.fora_da_mediana_leve;
    } else {
      pontos += PONTOS[a.codigo as keyof typeof PONTOS] ?? 0;
    }
  }
  pontos = Math.min(100, pontos);

  // Achados mais graves primeiro; empate mantém a ordem de detecção.
  achados.sort((a, b) => {
    if (a.severidade !== b.severidade) return a.severidade === 'suspeita' ? -1 : 1;
    return 0;
  });

  return { pontos, faixa: faixaDosPontos(pontos), achados };
}
