// A frota cadastrada (tabela `veiculos`) como fonte da verdade das placas.
// Usada na LEITURA da nota pra (1) preferir a placa que está na frota quando a
// regex acha mais de uma candidata e (2) marcar "essa placa não é da frota,
// confira" — sem nunca cadastrar sozinho (placa fora da frota não é nossa).

/** Conjunto das placas cadastradas (canônicas). Uma consulta só. */
export async function carregarFrota(db: D1Database): Promise<Set<string>> {
  const { results } = await db
    .prepare('SELECT placa FROM veiculos')
    .all<{ placa: string }>();
  return new Set((results ?? []).map((r) => r.placa));
}

/**
 * A placa foi achada mas NÃO está na frota? (pro aviso "confira"). Só vale
 * quando existe frota cadastrada — sem frota não há com o que comparar, então
 * nunca avisa (evita marcar tudo como "fora" num banco sem veículos).
 */
export function placaForaDaFrota(
  placa: string | null | undefined,
  frota: Set<string>,
): boolean {
  return frota.size > 0 && !!placa && !frota.has(placa);
}
