// ---------------------------------------------------------------------------
// JANELA DE ARREPENDIMENTO (item 1 do plano de automação, 27/07/2026)
//
// O gargalo medido: a nota espera mediana de 2 DIAS (p90 7 dias) na mesa do
// admin até ele clicar "enviar ao gestor" — enquanto o aprovador decide em
// mediana de 29 MINUTOS. O ponto de acumulação é o clique, não o aprovador.
//
// A ideia (o "undo send" do Gmail: não é recall, é ATRASO de entrega): a nota
// nova com destino claro já entra AGENDADA. Durante a janela o admin pode
// cancelar, trocar o aprovador ou mandar na hora; vencido o prazo, o cron
// coloca a nota na fila do aprovador sozinha.
//
// Por que vale dobrado: cada CANCELAMENTO é a medição do erro do roteamento
// automático, em produção e com risco zero — é o shadow mode com valor
// entregue. Enquanto o admin não cancelar nada por umas 60 notas, o
// roteamento está provado.
//
// LIMITE HONESTO: "enviar" aqui é COLOCAR NA FILA (status enviada_gestor +
// magic link gerado), não disparar WhatsApp — o envio da mensagem é o wa.me
// que o admin abre, e não existe API de WhatsApp server-side neste sistema.
// Na prática: quem usa a página fixa (/p/) já vê a nota na hora; pros demais,
// o aviso no sino traz o resumo pra avisar por WhatsApp quando quiser.
// ---------------------------------------------------------------------------

import { criarAviso } from './avisos';
import { lerConfiguracoes } from './configuracoes';
import { gerarToken, hashToken } from './tokens';
import { resolverDelegacaoVigente, hojeYmd } from './delegacao';

/** Validade do magic link — a mesma do envio manual (7 dias). */
const VALIDADE_TOKEN_MS = 7 * 24 * 60 * 60 * 1000;
/** Teto por rodada do cron: o resto sai na passada seguinte (10 min depois). */
const MAX_POR_RODADA = 40;

/**
 * Agenda o envio da nota recém-criada, se a janela estiver ligada.
 * NUNCA lança: falha aqui só significa "fica no fluxo manual de sempre".
 * Só agenda o que tem destino claro e nada pendente de decisão humana:
 *  - a janela precisa estar ligada (config > 0);
 *  - a nota precisa de gestor definido e NÃO ser da rota do estoque;
 *  - fornecedor bloqueado/inativo não entra (aí o admin decide na mão).
 */
export async function agendarEnvioSeLigado(
  db: D1Database,
  params: { notaId: string; gestorId: string | null; rotaEstoque: boolean; emitenteCnpj: string | null }
): Promise<string | null> {
  try {
    if (!params.gestorId || params.rotaEstoque) return null;
    const cfg = await lerConfiguracoes(db);
    if (!cfg.janela_envio_min || cfg.janela_envio_min <= 0) return null;

    if (params.emitenteCnpj) {
      const f = await db
        .prepare('SELECT estado FROM fornecedores WHERE cnpj = ?')
        .bind(params.emitenteCnpj)
        .first<{ estado: string | null }>();
      if (f?.estado === 'bloqueado' || f?.estado === 'inativo') return null;
    }

    const enviarEm = new Date(Date.now() + cfg.janela_envio_min * 60 * 1000).toISOString();
    // Guardado por status: só agenda nota que ainda está parada esperando.
    await db
      .prepare(`UPDATE notas SET enviar_em = ? WHERE id = ? AND status = 'recebida' AND descartada = 0`)
      .bind(enviarEm, params.notaId)
      .run();
    return enviarEm;
  } catch (erro) {
    console.error('Agendamento da janela falhou (nota segue manual):', erro);
    return null;
  }
}

export type ResultadoJanela = {
  enviadas: number;
  ignoradas: number;
  porGestor: { gestor_id: string; gestor_nome: string; quantidade: number }[];
};

/** Teto da varredura de resgate por rodada (o resto sai 10 min depois). */
const MAX_RESGATE_POR_RODADA = 50;

/**
 * Agenda as 'recebida' elegíveis que estão SEM agendamento (ver comentário no
 * enviarAgendados). Nunca lança — falha aqui não pode derrubar a rodada.
 */
async function resgatarSemAgendamento(db: D1Database, agoraIso: string): Promise<void> {
  try {
    const cfg = await lerConfiguracoes(db);
    if (!cfg.janela_envio_min || cfg.janela_envio_min <= 0) return;

    const { results } = await db
      .prepare(
        `SELECT n.id FROM notas n
           LEFT JOIN fornecedores f ON f.cnpj = n.emitente_cnpj
          WHERE n.status = 'recebida' AND n.descartada = 0
            AND n.enviar_em IS NULL AND COALESCE(n.envio_cancelado, 0) = 0
            AND n.gestor_id IS NOT NULL AND n.rota_estoque = 0
            -- carga/guia NUNCA vai pra aprovador (10/08: foi este resgate que
            -- mandou as notas de carga da JBS — R$ 592 mil — pra fila de um
            -- gestor; o envio manual já barrava, o automático não)
            AND COALESCE(n.classe, 'nota') NOT IN ('carga', 'guia')
            AND (f.estado IS NULL OR f.estado NOT IN ('bloqueado', 'inativo'))
          ORDER BY n.criada_em ASC
          LIMIT ?`
      )
      .bind(MAX_RESGATE_POR_RODADA)
      .all<{ id: string }>();
    if (!results || results.length === 0) return;

    const enviarEm = new Date(Date.parse(agoraIso) + cfg.janela_envio_min * 60 * 1000).toISOString();
    // Guardado pelo MESMO estado que a leitura viu — nota que mudou no meio
    // simplesmente não casa (mesma filosofia do resto do sistema).
    await db.batch(
      results.map((n) =>
        db
          .prepare(
            `UPDATE notas SET enviar_em = ?
              WHERE id = ? AND status = 'recebida' AND descartada = 0
                AND enviar_em IS NULL AND COALESCE(envio_cancelado, 0) = 0`
          )
          .bind(enviarEm, n.id)
      )
    );
  } catch (erro) {
    console.error('Varredura de resgate da janela falhou (segue na próxima rodada):', erro);
  }
}

type LinhaAgendada = {
  id: string;
  status: string;
  gestor_id: string | null;
  gestor_nome: string | null;
  numero: string | null;
  emitente_nome: string | null;
  valor: number | null;
};

/**
 * Processa os agendamentos vencidos (cron de 10 em 10 min). Para CADA nota:
 * transição atômica pra 'enviada_gestor', magic link novo, delegação vigente
 * aplicada (igual ao envio manual) e trilha completa. Nota que mudou de
 * situação na janela (respondida, descartada, cancelada) simplesmente não
 * casa o UPDATE — sai como ignorada, sem barulho.
 */
export async function enviarAgendados(env: {
  DB: D1Database;
  TOKEN_SECRET: string;
}): Promise<ResultadoJanela> {
  const resultado: ResultadoJanela = { enviadas: 0, ignoradas: 0, porGestor: [] };
  const agora = new Date().toISOString();

  // Higiene: agendamento que ficou pendurado numa nota que JÁ saiu de
  // 'recebida' (o admin mandou na mão, o aprovador respondeu pela página fixa,
  // a nota foi pra lixeira). O cron nunca a enviaria — mas o chip "⏱ vai pro
  // X" continuaria na tela mentindo. Uma query por rodada, barata.
  await env.DB.prepare(
    `UPDATE notas SET enviar_em = NULL
      WHERE enviar_em IS NOT NULL AND (status != 'recebida' OR descartada = 1)`
  ).run();

  // VARREDURA DE RESGATE (diagnóstico 28/07, item 1): o agendamento só nascia
  // no cadastro/importação — nota que VOLTAVA pra 'recebida' (devolvida pelo
  // "não é minha", reaberta, edição trocando aprovador) ou que ganhou
  // aprovador depois ficava parada PRA SEMPRE (produção tinha 5 notas assim
  // há 8–15 dias). Em vez de caçar cada ponto de retorno, o cron agenda AQUI
  // qualquer 'recebida' elegível sem agendamento — mesmas regras do
  // agendarEnvioSeLigado (gestor definido, fora da rota de estoque,
  // fornecedor nem bloqueado nem inativo) e mais uma: envio_cancelado = 0
  // (o "✕" do admin é definitivo até ele reagendar na mão).
  await resgatarSemAgendamento(env.DB, agora);

  const { results } = await env.DB.prepare(
    `SELECT n.id, n.status, n.gestor_id, g.nome AS gestor_nome, n.numero, n.emitente_nome, n.valor
       FROM notas n LEFT JOIN gestores g ON g.id = n.gestor_id
      WHERE n.enviar_em IS NOT NULL AND n.enviar_em <= ?
        AND n.status = 'recebida' AND n.descartada = 0
        AND n.gestor_id IS NOT NULL AND n.rota_estoque = 0
        AND COALESCE(n.classe, 'nota') NOT IN ('carga', 'guia')
      ORDER BY n.enviar_em
      LIMIT ?`
  )
    .bind(agora, MAX_POR_RODADA)
    .all<LinhaAgendada>();

  const contagem = new Map<string, { nome: string; quantidade: number }>();

  for (const nota of results ?? []) {
    if (!nota.gestor_id) continue;
    try {
      const delegacao = await resolverDelegacaoVigente(env.DB, nota.gestor_id, hojeYmd(new Date()));
      const destinoId = delegacao ? delegacao.suplente_id : nota.gestor_id;
      const destinoNome = delegacao ? delegacao.suplente_nome : (nota.gestor_nome ?? 'aprovador');

      // Transição atômica + limpeza do agendamento no MESMO update: se a nota
      // saiu de 'recebida' (o admin mandou na mão, o aprovador respondeu pela
      // página fixa, alguém cancelou), nada acontece.
      const t = await env.DB.prepare(
        `UPDATE notas SET status = 'enviada_gestor', gestor_id = ?, enviar_em = NULL,
                motivo_recusa = NULL, respondida_em = NULL, atualizada_em = ?
          WHERE id = ? AND status = 'recebida' AND enviar_em IS NOT NULL AND descartada = 0`
      )
        .bind(destinoId, agora, nota.id)
        .run();
      if (t.meta.changes !== 1) {
        resultado.ignoradas++;
        continue;
      }

      const token = gerarToken();
      const tokenHash = await hashToken(token, env.TOKEN_SECRET);
      const expiraEm = new Date(Date.now() + VALIDADE_TOKEN_MS).toISOString();
      const evento = (tipo: string, detalhes: Record<string, unknown>) =>
        env.DB.prepare(
          `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
           VALUES (?, ?, ?, ?, NULL, 'janela-arrependimento', ?)`
        ).bind(crypto.randomUUID(), nota.id, tipo, JSON.stringify(detalhes), agora);

      const comandos = [
        env.DB.prepare(
          `UPDATE tokens SET status = 'invalidado' WHERE nota_id = ? AND status = 'ativo'`
        ).bind(nota.id),
        env.DB.prepare(
          `INSERT INTO tokens (id, nota_id, token_hash, status, expira_em, criado_em)
           VALUES (?, ?, ?, 'ativo', ?, ?)`
        ).bind(crypto.randomUUID(), nota.id, tokenHash, expiraEm, agora),
        evento('link_gerado', { expira_em: expiraEm, origem: 'janela_arrependimento' }),
        evento('link_enviado', { gestor: destinoNome, origem: 'janela_arrependimento', delegado: !!delegacao }),
      ];
      if (delegacao) {
        comandos.push(
          evento('delegacao_aplicada', {
            de: nota.gestor_id,
            para: delegacao.suplente_id,
            delegacao_id: delegacao.delegacao_id,
          })
        );
      }
      await env.DB.batch(comandos);

      resultado.enviadas++;
      const atual = contagem.get(destinoId) ?? { nome: destinoNome, quantidade: 0 };
      atual.quantidade++;
      contagem.set(destinoId, atual);
    } catch (erro) {
      // Uma nota problemática não pode derrubar a rodada inteira.
      console.error(`Janela: falha ao enviar a nota ${nota.id}:`, erro);
      resultado.ignoradas++;
    }
  }

  resultado.porGestor = [...contagem.entries()].map(([gestor_id, v]) => ({
    gestor_id,
    gestor_nome: v.nome,
    quantidade: v.quantidade,
  }));

  // UM aviso por rodada (não um por nota): o sino conta o que saiu sozinho.
  if (resultado.enviadas > 0) {
    const detalhe = resultado.porGestor
      .map((g) => `${g.gestor_nome} (${g.quantidade})`)
      .join(' · ');
    await criarAviso(env.DB, {
      tipo: 'envio_agendado',
      severidade: 'info',
      titulo: `${resultado.enviadas} nota(s) foram pro aprovador automaticamente`,
      descricao:
        `A janela de arrependimento venceu e estas notas entraram na fila: ${detalhe}. ` +
        'Quem usa a página fixa do aprovador já está vendo; pra avisar por WhatsApp, ' +
        'abra a nota e use "Reenviar por WhatsApp".',
      chave: `envio_agendado:${agora.slice(0, 16)}`,
    });
  }
  return resultado;
}
