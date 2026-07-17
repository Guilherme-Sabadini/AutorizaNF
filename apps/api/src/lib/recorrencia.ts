// Projeção do próximo vencimento de uma conta recorrente. Extraído da rota
// /recorrentes pra ser reusado pelo cron de avisos (lib/avisos.ts) SEM duplicar
// a regra. Função pura (datas em texto AAAA-MM-DD).

const MESES_POR_RECORRENCIA: Record<string, number> = {
  mensal: 1,
  bimestral: 2,
  trimestral: 3,
  semestral: 6,
  anual: 12,
};

const pad = (n: number) => String(n).padStart(2, '0');

/** Soma `n` dias (pode ser negativo) a uma data AAAA-MM-DD e devolve AAAA-MM-DD. */
export function somarDias(ymd: string, n: number): string {
  const [a, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/**
 * Próximo vencimento >= `hoje`, a partir do vencimento `base` e da periodicidade,
 * respeitando fim de mês (dia 31 -> 30/28). Se a recorrência for desconhecida,
 * assume mensal.
 */
export function proximoVencimento(base: string, recorrencia: string | null, hoje: string): string {
  const periodoMeses = recorrencia ? MESES_POR_RECORRENCIA[recorrencia] ?? 1 : 1;
  const [a, m, d] = base.split('-').map(Number);
  if (!a || !m || !d) return base;
  const montar = (ano: number, mes: number, diaAlvo: number) => {
    const ultimoDia = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
    return `${ano}-${pad(mes)}-${pad(Math.min(diaAlvo, ultimoDia))}`;
  };
  let ano = a;
  let mes = m;
  let cand = montar(ano, mes, d);
  let guarda = 0;
  while (cand < hoje && guarda < 600) {
    mes += periodoMeses;
    while (mes > 12) {
      mes -= 12;
      ano++;
    }
    cand = montar(ano, mes, d);
    guarda++;
  }
  return cand;
}
