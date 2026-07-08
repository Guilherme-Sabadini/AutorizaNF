// D2 — Score de fornecedor (0–100): nota de CONFIABILIDADE por CNPJ emitente.
// 100 = fornecedor tranquilo (sempre autorizado, sem ressalva, valores
// estáveis); quanto mais recusas / ressalvas / reincidências / valores fora do
// padrão, menor. Cálculo PURO (sem banco) — a rota agrupa as notas por CNPJ e
// chama aqui. Só tem significado com pelo menos 3 notas DECIDIDAS; abaixo disso
// devolve null (histórico insuficiente).
//
// Penalidades (descontadas de 100):
//   recusa       taxa_de_recusa    × 50   (metade das notas recusadas → −25)
//   ressalva     taxa_de_ressalva  × 20
//   reincidência 10 por nota que repete uma já recusada, no máximo −20
//   outlier      taxa_de_outlier   × 20   (valor > 2× ou < ½ da mediana do fornecedor)
//
// A similaridade da reincidência é a mesma do alerta de recusa (lib/alertas):
// mesmo número OU valor dentro de ±5%.

export interface NotaDecidida {
  status: string;
  valor: number | null;
  numero: string | null;
  ressalva: string | null;
  /** ISO — usado só pra ordenar (detecção de reincidência) */
  criada_em: string;
}

export type FaixaScore = 'confiavel' | 'atencao' | 'risco';

export interface ScoreFornecedor {
  score: number;
  faixa: FaixaScore;
  decididas: number;
  recusadas: number;
  com_ressalva: number;
  reincidencias: number;
  outliers: number;
  /** Quanto cada critério tirou do score (pro breakdown no admin) */
  penalidades: {
    recusa: number;
    ressalva: number;
    reincidencia: number;
    outlier: number;
  };
}

const MIN_DECIDIDAS = 3;

function ehRecusada(n: NotaDecidida): boolean {
  return n.status === 'recusada';
}

/** Mesma similaridade do alerta C3: mesmo número OU valor dentro de ±5%. */
function semelhantes(a: NotaDecidida, b: NotaDecidida): boolean {
  if (a.numero && b.numero && a.numero === b.numero) return true;
  if (a.valor != null && a.valor > 0 && b.valor != null && b.valor > 0) {
    const menor = Math.min(a.valor, b.valor);
    const maior = Math.max(a.valor, b.valor);
    if (maior <= menor * 1.05) return true;
  }
  return false;
}

function mediana(valores: number[]): number {
  const ord = [...valores].sort((x, y) => x - y);
  const meio = Math.floor(ord.length / 2);
  return ord.length % 2 === 1 ? ord[meio] : (ord[meio - 1] + ord[meio]) / 2;
}

function faixaDoScore(score: number): FaixaScore {
  if (score >= 80) return 'confiavel';
  if (score >= 50) return 'atencao';
  return 'risco';
}

export function calcularScoreFornecedor(notas: NotaDecidida[]): ScoreFornecedor | null {
  const decididas = notas.length;
  if (decididas < MIN_DECIDIDAS) return null;

  const recusadas = notas.filter(ehRecusada).length;
  const comRessalva = notas.filter(
    (n) => !ehRecusada(n) && !!n.ressalva && n.ressalva.trim() !== ''
  ).length;

  // Reincidência: nota que repete (mesmo número ou valor ±5%) uma nota RECUSADA
  // anterior. Percorre em ordem cronológica acumulando as recusadas já vistas.
  const ordenadas = [...notas].sort((a, b) =>
    a.criada_em < b.criada_em ? -1 : a.criada_em > b.criada_em ? 1 : 0
  );
  const recusadasVistas: NotaDecidida[] = [];
  let reincidencias = 0;
  for (const n of ordenadas) {
    if (recusadasVistas.some((r) => semelhantes(r, n))) reincidencias += 1;
    if (ehRecusada(n)) recusadasVistas.push(n);
  }

  // Outliers de valor: só faz sentido com 3+ valores conhecidos
  const valores = notas.map((n) => n.valor).filter((v): v is number => v != null && v > 0);
  let outliers = 0;
  if (valores.length >= MIN_DECIDIDAS) {
    const med = mediana(valores);
    if (med > 0) {
      outliers = valores.filter((v) => v > med * 2 || v < med / 2).length;
    }
  }

  const penalRecusa = Math.round((recusadas / decididas) * 50);
  const penalRessalva = Math.round((comRessalva / decididas) * 20);
  const penalReincidencia = Math.min(reincidencias * 10, 20);
  const penalOutlier =
    valores.length >= MIN_DECIDIDAS ? Math.round((outliers / valores.length) * 20) : 0;

  const score = Math.max(
    0,
    Math.min(100, 100 - penalRecusa - penalRessalva - penalReincidencia - penalOutlier)
  );

  return {
    score,
    faixa: faixaDoScore(score),
    decididas,
    recusadas,
    com_ressalva: comRessalva,
    reincidencias,
    outliers,
    penalidades: {
      recusa: penalRecusa,
      ressalva: penalRessalva,
      reincidencia: penalReincidencia,
      outlier: penalOutlier,
    },
  };
}
