// ---------------------------------------------------------------------------
// "NÃO É MINHA" — item 5 do plano de automação (27/07/2026).
//
// O buraco que isto fecha: quando a nota cai na fila do aprovador errado, ele
// não tinha como dizer isso DENTRO do sistema — resolvia por telefone ou,
// pior, RECUSAVA a nota. Em produção, 3 das 9 recusas eram exatamente isso
// ("Não foi minha autorização", "autorização foi com Rh", "NÃO É SOLICITAÇÃO
// DA MANUTENÇÃO") — recusa de roteamento, não de mérito, que suja o histórico
// do fornecedor e o score.
//
// Dois caminhos, os dois SEM passar pelo admin quando dá:
//   1. o aprovador INDICA quem é o certo  -> a nota é reatribuída na hora e
//      aparece na fila (página fixa) do novo aprovador;
//   2. "Sem conhecimento"                 -> volta pra triagem do admin
//      (fica sem aprovador, aparecendo na lista/Mesa como pendente).
// Nos dois casos: link antigo invalidado, evento na trilha e aviso no sino.
//
// Usado pelas DUAS superfícies do aprovador (magic link /a/ e página fixa /p/)
// — o código mora aqui pra elas não divergirem.
// ---------------------------------------------------------------------------

import { criarAviso } from './avisos';

export type ResultadoDevolucao =
  | { ok: true; destino_nome: string | null; sem_conhecimento: boolean }
  | { ok: false; http: 400 | 404 | 409; erro: string };

type LinhaNotaDevolucao = {
  id: string;
  status: string;
  gestor_id: string | null;
  descartada: number;
  numero: string | null;
  emitente_nome: string | null;
  valor: number | null;
};

/** Status em que a nota ainda "está na mão" do aprovador. */
const STATUS_DEVOLVIVEIS = ['recebida', 'enviada_gestor'];

export async function devolverNota(
  db: D1Database,
  params: {
    notaId: string;
    /** Quem está devolvendo (dono da fila onde a nota está) */
    gestorId: string;
    gestorNome: string;
    /** Aprovador indicado como o correto; null = "sem conhecimento" */
    destinoGestorId: string | null;
    /** Observação livre do aprovador (opcional, ≤300) */
    observacao: string | null;
    origem: 'magic_link' | 'pagina_aprovador';
    ip: string | null;
    userAgent: string | null;
  }
): Promise<ResultadoDevolucao> {
  const { notaId, gestorId, gestorNome, destinoGestorId } = params;
  const observacao = params.observacao ? params.observacao.trim().slice(0, 300) : null;

  const nota = await db
    .prepare(
      `SELECT id, status, gestor_id, descartada, numero, emitente_nome, valor
         FROM notas WHERE id = ?`
    )
    .bind(notaId)
    .first<LinhaNotaDevolucao>();
  if (!nota || nota.descartada === 1 || !nota.gestor_id || nota.gestor_id !== gestorId) {
    return { ok: false, http: 404, erro: 'Esta nota não faz parte da sua fila.' };
  }
  if (!STATUS_DEVOLVIVEIS.includes(nota.status)) {
    return { ok: false, http: 409, erro: 'Esta nota já foi respondida.' };
  }

  // Destino: precisa existir, estar ATIVO e não ser ele mesmo (devolver pra si
  // não resolve nada e deixaria a nota presa na mesma fila).
  let destinoNome: string | null = null;
  if (destinoGestorId) {
    if (destinoGestorId === gestorId) {
      return { ok: false, http: 400, erro: 'Escolha outro aprovador — essa é a sua própria fila.' };
    }
    const g = await db
      .prepare('SELECT nome FROM gestores WHERE id = ? AND ativo = 1')
      .bind(destinoGestorId)
      .first<{ nome: string }>();
    if (!g) return { ok: false, http: 400, erro: 'Aprovador indicado não encontrado.' };
    destinoNome = g.nome;
  }

  // Transição ATÔMICA guardada por status E dono: fecha a corrida com o admin
  // reatribuindo ou o próprio aprovador respondendo em outra aba.
  // Vai pra 'recebida' nos dois casos:
  //  - com destino: o novo aprovador já enxerga na página fixa dele (a fila de
  //    lá lista recebida + enviada_gestor) e o admin pode mandar o link;
  //  - sem destino: sem aprovador, some das filas e aparece na triagem.
  const agora = new Date().toISOString();
  const r = await db
    .prepare(
      `UPDATE notas SET gestor_id = ?, status = 'recebida',
              motivo_roteamento = 'DEVOLVIDA', motivo_roteamento_ref = ?, atualizada_em = ?
        WHERE id = ? AND gestor_id = ? AND status IN ('recebida', 'enviada_gestor') AND descartada = 0`
    )
    .bind(destinoGestorId, gestorNome, agora, notaId, gestorId)
    .run();
  if (r.meta.changes !== 1) {
    return { ok: false, http: 409, erro: 'Esta nota mudou de situação — atualize a página.' };
  }

  // O link antigo dá acesso à FILA de quem devolveu: tem que morrer.
  await db.batch([
    db.prepare(`UPDATE tokens SET status = 'invalidado' WHERE nota_id = ? AND status = 'ativo'`).bind(notaId),
    db
      .prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         VALUES (?, ?, 'nota_devolvida', ?, ?, ?, ?)`
      )
      .bind(
        crypto.randomUUID(),
        notaId,
        JSON.stringify({
          origem: params.origem,
          por: gestorNome,
          devolvida_por_id: gestorId,
          destino: destinoGestorId,
          destino_nome: destinoNome,
          sem_conhecimento: destinoGestorId === null,
          observacao,
        }),
        params.ip,
        params.userAgent,
        agora
      ),
  ]);

  // Sino: o admin precisa saber que uma nota trocou de mão sozinha.
  const rotulo = `${nota.numero ? `NF ${nota.numero}` : 'Nota'}${nota.emitente_nome ? ` · ${nota.emitente_nome}` : ''}`;
  await criarAviso(db, {
    tipo: 'nota_devolvida',
    severidade: destinoGestorId ? 'info' : 'atencao',
    titulo: destinoGestorId
      ? `${gestorNome} devolveu ${rotulo} para ${destinoNome}`
      : `${gestorNome} devolveu ${rotulo} — sem saber de quem é`,
    descricao: destinoGestorId
      ? `${gestorNome} disse que esta nota não é dele e indicou ${destinoNome}. Ela JÁ está na fila do ${destinoNome} (página fixa do aprovador); mande o link se quiser avisar por WhatsApp.${observacao ? ` Observação: “${observacao}”.` : ''}`
      : `${gestorNome} disse que esta nota não é dele e não soube indicar o responsável. Ela voltou pra triagem: está SEM aprovador, esperando você definir o destino.${observacao ? ` Observação: “${observacao}”.` : ''}`,
    payload: {
      nota_id: notaId,
      devolvida_por: gestorNome,
      destino_id: destinoGestorId,
      destino_nome: destinoNome,
      observacao,
    },
    // Dedupe por nota+destino: devolver de novo pro mesmo lugar não spama.
    chave: `nota_devolvida:${notaId}:${destinoGestorId ?? 'triagem'}`,
  });

  return { ok: true, destino_nome: destinoNome, sem_conhecimento: destinoGestorId === null };
}

/** Lista de aprovadores que o gestor pode indicar (ativos, menos ele mesmo).
 *  Vai pras duas páginas públicas — por isso devolve só id+nome (nada de PIN,
 *  telefone ou UF: a página do aprovador é pública, protegida só pelo token). */
export async function aprovadoresParaIndicar(
  db: D1Database,
  excluirId: string
): Promise<{ id: string; nome: string }[]> {
  const { results } = await db
    .prepare('SELECT id, nome FROM gestores WHERE ativo = 1 AND id != ? ORDER BY nome')
    .bind(excluirId)
    .all<{ id: string; nome: string }>();
  return results ?? [];
}
