// ---------------------------------------------------------------------------
// APRENDIZ DE PADRÕES DO FORNECEDOR (07/08/2026)
//
// POR QUE existe — medido na auditoria de 06/08, em 30 dias de uso real:
//   155× o vencimento do boleto digitado à mão
//   107× a troca de aprovador
//    56× "essa nota vai pro estoque"
// E o cadastro do fornecedor, que existe pra guardar exatamente isso, estava
// vazio: **prazo de pagamento preenchido em 1 fornecedor de 380**, aprovador
// padrão em 27%, rota de estoque em 39 — enquanto 56 fornecedores DIFERENTES
// já tiveram nota mandada pro estoque.
//
// A causa: em 10/07 acertamos ao fazer o desvio pontual NÃO reprogramar o
// padrão do fornecedor (senão uma exceção viraria regra). Só que ficou
// faltando o outro lado — nenhum caminho pro padrão se atualizar sozinho. Aí o
// campo fica vazio pra sempre e a pessoa digita a mesma coisa toda semana.
//
// O QUE ELE FAZ: olha o histórico, e quando o mesmo comportamento se repete
// 3 vezes, APLICA no cadastro (decisão do Guilherme: aplicar, não perguntar).
//
// AS TRÊS TRAVAS QUE FAZEM ISSO SER SEGURO:
//   1. Só preenche campo VAZIO. Escolha que você fez à mão nunca é
//      sobrescrita — o aprendiz preenche o silêncio, não discute com você.
//   2. Só aprende de repetição CONSISTENTE (3+ iguais). Um caso isolado, ou
//      histórico contraditório, não vira regra.
//   3. Tudo auditado (`padrao_aprendido`), e é um campo de cadastro — desfazer
//      é editar o fornecedor, sem migration nem perda de dado.
//
// O efeito é automático daí em diante: `politicaDoFornecedor` (routes/notas.ts)
// já usa prazo, rota de estoque e destinatário pra preencher a nota nova.
// ---------------------------------------------------------------------------

/** Quantas repetições iguais até virar padrão. */
const REPETICOES = 3;
/** Variação tolerada no prazo (dias) pra considerar "sempre o mesmo". */
const FOLGA_PRAZO = 3;
/** Teto por rodada — o cron não pode virar uma varredura infinita. */
const TETO_POR_RODADA = 60;

type EnvAprendiz = { DB: D1Database };

export type PadraoAprendido = {
  cnpj: string;
  campo: 'prazo_pagamento_dias' | 'rota_estoque' | 'destinatario_id';
  valor: string | number;
  /** em quantas notas o comportamento se repetiu */
  observacoes: number;
  detalhe: string;
};

/**
 * PRAZO DE PAGAMENTO. Só aprende quando o intervalo emissão→vencimento é
 * praticamente o mesmo em todas as notas (máx − mín ≤ FOLGA_PRAZO) — senão o
 * fornecedor não tem prazo, tem datas soltas, e chutar um número faria a nota
 * nova nascer com vencimento errado.
 *
 * Medido em produção: 25 dos 29 fornecedores com 3+ notas datadas (86%) têm
 * prazo constante — é por isso que isso funciona.
 */
async function aprenderPrazo(env: EnvAprendiz): Promise<PadraoAprendido[]> {
  const { results } = await env.DB.prepare(
    `SELECT n.emitente_cnpj AS cnpj,
            COUNT(*) AS obs,
            MIN(CAST(julianday(n.boleto_vencimento) - julianday(substr(n.data_emissao,1,10)) AS INTEGER)) AS menor,
            MAX(CAST(julianday(n.boleto_vencimento) - julianday(substr(n.data_emissao,1,10)) AS INTEGER)) AS maior
       FROM notas n
       JOIN fornecedores f ON f.cnpj = n.emitente_cnpj
      WHERE n.descartada = 0
        AND n.boleto_vencimento IS NOT NULL
        AND n.data_emissao IS NOT NULL
        AND f.prazo_pagamento_dias IS NULL          -- trava 1: só campo vazio
      GROUP BY n.emitente_cnpj
     HAVING COUNT(*) >= ?
        AND menor >= 1 AND maior <= 365
        AND (maior - menor) <= ?                    -- trava 2: prazo constante
      LIMIT ?`
  )
    .bind(REPETICOES, FOLGA_PRAZO, TETO_POR_RODADA)
    .all<{ cnpj: string; obs: number; menor: number; maior: number }>();

  return (results ?? []).map((r) => {
    // Com a folga pequena, o meio do intervalo é o prazo do fornecedor.
    const dias = Math.round((r.menor + r.maior) / 2);
    return {
      cnpj: r.cnpj,
      campo: 'prazo_pagamento_dias' as const,
      valor: dias,
      observacoes: r.obs,
      detalhe: `${r.obs} notas com vencimento entre ${r.menor} e ${r.maior} dias da emissão`,
    };
  });
}

/**
 * ROTA DE ESTOQUE. Se as notas desse fornecedor vão pro estoque, o fornecedor
 * é de estoque — marcar nota por nota é trabalho repetido à toa.
 * Exige que TODAS as notas dele tenham ido (não só a maioria): fornecedor que
 * às vezes vai e às vezes não é decisão sua, não padrão.
 */
async function aprenderRotaEstoque(env: EnvAprendiz): Promise<PadraoAprendido[]> {
  const { results } = await env.DB.prepare(
    `SELECT n.emitente_cnpj AS cnpj, COUNT(*) AS obs
       FROM notas n
       JOIN fornecedores f ON f.cnpj = n.emitente_cnpj
      WHERE n.descartada = 0
        AND f.rota_estoque = 0                      -- trava 1: só campo vazio
      GROUP BY n.emitente_cnpj
     HAVING COUNT(*) >= ?
        AND SUM(CASE WHEN n.rota_estoque = 1 THEN 1 ELSE 0 END) = COUNT(*)
      LIMIT ?`
  )
    .bind(REPETICOES, TETO_POR_RODADA)
    .all<{ cnpj: string; obs: number }>();

  return (results ?? []).map((r) => ({
    cnpj: r.cnpj,
    campo: 'rota_estoque' as const,
    valor: 1,
    observacoes: r.obs,
    detalhe: `as ${r.obs} notas deste fornecedor foram pro estoque`,
  }));
}

/**
 * APROVADOR PADRÃO. Só quando TODAS as notas decididas foram pro MESMO
 * aprovador (que precisa estar ativo). Empate ou histórico misturado não vira
 * padrão — é aí que mora o risco de mandar nota pra pessoa errada.
 *
 * Fornecedor com rota de estoque fica de fora: lá quem decide é a fila do
 * estoque, e os dois são exclusivos.
 */
async function aprenderAprovador(env: EnvAprendiz): Promise<PadraoAprendido[]> {
  const { results } = await env.DB.prepare(
    `SELECT n.emitente_cnpj AS cnpj,
            MIN(n.gestor_id) AS gestor_id,
            COUNT(*) AS obs,
            COUNT(DISTINCT n.gestor_id) AS distintos
       FROM notas n
       JOIN fornecedores f ON f.cnpj = n.emitente_cnpj
      WHERE n.descartada = 0
        AND n.gestor_id IS NOT NULL
        AND n.status IN ('autorizada', 'recusada', 'enviada_financeiro')
        AND f.destinatario_id IS NULL               -- trava 1: só campo vazio
        AND f.rota_estoque = 0
      GROUP BY n.emitente_cnpj
     HAVING COUNT(*) >= ?
        AND COUNT(DISTINCT n.gestor_id) = 1         -- trava 2: sempre o mesmo
      LIMIT ?`
  )
    .bind(REPETICOES, TETO_POR_RODADA)
    .all<{ cnpj: string; gestor_id: string; obs: number; distintos: number }>();

  if (!results || results.length === 0) return [];

  // O aprovador precisa estar ATIVO — memorizar alguém desligado deixaria a
  // nota nova sem quem aprove.
  const ids = [...new Set(results.map((r) => r.gestor_id))];
  const marcadores = ids.map(() => '?').join(',');
  const { results: ativos } = await env.DB.prepare(
    `SELECT id, nome FROM gestores WHERE ativo = 1 AND id IN (${marcadores})`
  )
    .bind(...ids)
    .all<{ id: string; nome: string }>();
  const nomePorId = new Map((ativos ?? []).map((g) => [g.id, g.nome]));

  return results
    .filter((r) => nomePorId.has(r.gestor_id))
    .map((r) => ({
      cnpj: r.cnpj,
      campo: 'destinatario_id' as const,
      valor: r.gestor_id,
      observacoes: r.obs,
      detalhe: `as ${r.obs} notas decididas foram todas pro ${nomePorId.get(r.gestor_id)}`,
    }));
}

/**
 * Roda os três aprendizados e APLICA. Cada UPDATE é guardado pela condição de
 * "campo ainda vazio": se você preencheu no meio do caminho, a corrida não
 * atropela a sua escolha.
 */
export async function aprenderPadroesDeFornecedor(
  env: EnvAprendiz
): Promise<{ aplicados: number; padroes: PadraoAprendido[] }> {
  const padroes = [
    ...(await aprenderPrazo(env)),
    ...(await aprenderRotaEstoque(env)),
    ...(await aprenderAprovador(env)),
  ];
  if (padroes.length === 0) return { aplicados: 0, padroes: [] };

  const agora = new Date().toISOString();
  const lote: D1PreparedStatement[] = [];

  for (const p of padroes) {
    const guarda =
      p.campo === 'rota_estoque' ? `${p.campo} = 0` : `${p.campo} IS NULL`;
    lote.push(
      env.DB.prepare(
        `UPDATE fornecedores SET ${p.campo} = ? WHERE cnpj = ? AND ${guarda}`
      ).bind(p.valor, p.cnpj),
      // Auditoria: sem nota_id (é cadastro de fornecedor, não nota).
      env.DB.prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         VALUES (?, NULL, 'padrao_aprendido', ?, NULL, 'aprendiz', ?)`
      ).bind(
        crypto.randomUUID(),
        JSON.stringify({
          cnpj: p.cnpj,
          campo: p.campo,
          valor: p.valor,
          observacoes: p.observacoes,
          motivo: p.detalhe,
        }),
        agora
      )
    );
  }

  const r = await env.DB.batch(lote);
  // Conta só os UPDATEs que realmente casaram a guarda (índices pares).
  const aplicados = r.filter((x, i) => i % 2 === 0 && (x.meta?.changes ?? 0) > 0).length;
  return { aplicados, padroes };
}
