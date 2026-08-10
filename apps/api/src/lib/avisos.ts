// Central de Avisos (Etapa 3) — criação dos avisos que o sininho do admin
// mostra. REGRA DE OURO: aviso NUNCA trava o fluxo principal — toda função
// aqui engole o próprio erro (só loga). Dedupe por (tipo, chave): enquanto
// houver um aviso ABERTO igual, não recria.

import { avisoTipoAtivo } from './configuracoes.ts';
import { proximoVencimento, somarDias } from './recorrencia.ts';
import { trocasPrecipitadas, recomprasEmGarantia, aplicacoesDivergentes } from './custo.ts';
import {
  carregarComprasDePeca,
  carregarItensHistorico,
  avaliarCustoDaNota,
  avaliarAcordadosDaNota,
} from './custo-consulta.ts';

export type TipoAviso =
  | 'duplicata'
  | 'filial'
  | 'nome_parecido'
  | 'divergencia'
  | 'fornecedor_bloqueado'
  | 'sla_parada'
  | 'conta_recorrente'
  | 'lote_concluido'
  | 'estoque_acao'
  | 'troca_precipitada'
  | 'preco_acima_padrao'
  | 'preco_acordado_furado'
  | 'fornecedor_novo'
  // C3/C5 do plano Mesa (25/07/2026): alarmes de ingestão + recorrente sem nota
  | 'robo_mudo'
  | 'ingestao_atrasada'
  | 'resumo_descartes'
  | 'recorrente_sem_nota'
  // Reforma do Custo (25/07/2026, migration 0056): falha ao gravar nota_itens
  // deixava a nota SEM itens em silêncio — agora vira aviso no sino.
  | 'itens_nao_gravados'
  // Reforma do Custo (26/07/2026, migration 0059): item que sempre foi pro
  // mesmo modelo apareceu pra outro — placa errada, peça errada ou frota nova.
  | 'aplicacao_divergente'
  // Item 5 do plano de automação (27/07/2026, migration 0063): o aprovador
  // disse "não é minha" — indicando o certo ou devolvendo pra triagem.
  | 'nota_devolvida'
  // Item 1 (27/07/2026, migration 0065): a janela de arrependimento venceu e
  // as notas foram pro aprovador sozinhas — um aviso por rodada do cron.
  | 'envio_agendado'
  // Boleto por email (29/07/2026, migration 0069): boletos@ → Worker.
  // casado = entrou sozinho (log); pendente = precisa do admin (atenção).
  | 'boleto_casado'
  | 'boleto_pendente';
// 'critico' (0068): urgência do CASO — ex.: sla_parada promovida aos 7 dias.
// (O NÍVEL caixa/log continua sendo do TIPO — NIVEL_POR_TIPO abaixo.)
export type SeveridadeAviso = 'info' | 'atencao' | 'critico';

/**
 * PODAR O SINO (item 6 do plano de automação, 28/07/2026) — inspiração: o HEY
 * (Imbox / Feed / Paper Trail) e o "dark cockpit" da Airbus (só alarma o que
 * exige ação).
 *
 * O diagnóstico em produção: 248 avisos abertos, **176 (71%) eram
 * `estoque_acao` + `lote_concluido` + `resumo_descartes`** — todos marcados
 * como lidos, NENHUM resolvido, porque não existe ação a tomar. É log de
 * auditoria fantasiado de alerta, e afogava quem pede decisão. Um aviso que se
 * aprende a ignorar é pior que nenhum, porque compra a sensação de cobertura.
 *
 * O NÍVEL é do TIPO (ortogonal à `severidade`, que é a cor de cada caso):
 *   critico — dinheiro/fraude na mesa; abre a caixa e fica no topo;
 *   atencao — pede decisão, entra na fila de resolver;
 *   log     — histórico. Vai pra aba "Atividade" e NÃO conta como pendência
 *             (não entra no badge do sino nem no bloco da Mesa).
 */
export type NivelAviso = 'critico' | 'atencao' | 'log';

export const NIVEL_POR_TIPO: Record<TipoAviso, NivelAviso> = {
  // Crítico: mexe com dinheiro saindo errado ou com vetor de fraude.
  fornecedor_bloqueado: 'critico',
  preco_acima_padrao: 'critico',
  preco_acordado_furado: 'critico',
  // Atenção: precisa da sua decisão, mas não é emergência.
  duplicata: 'atencao',
  filial: 'atencao',
  nome_parecido: 'atencao',
  divergencia: 'atencao',
  fornecedor_novo: 'atencao',
  sla_parada: 'atencao',
  conta_recorrente: 'atencao',
  recorrente_sem_nota: 'atencao',
  troca_precipitada: 'atencao',
  aplicacao_divergente: 'atencao',
  itens_nao_gravados: 'atencao',
  robo_mudo: 'atencao',
  ingestao_atrasada: 'atencao',
  nota_devolvida: 'atencao',
  boleto_pendente: 'atencao',
  // Log: aconteceu, está registrado, não há o que decidir.
  estoque_acao: 'log',
  lote_concluido: 'log',
  resumo_descartes: 'log',
  envio_agendado: 'log',
  boleto_casado: 'log',
};

/**
 * Tipos que existem no CHECK do banco mas AINDA não são gerados pelo código
 * (entraram nas migrations antes da feature). Ficam aqui pra já nascerem no
 * nível certo se um dia forem ligados — o mapa acima é `Record<TipoAviso>` de
 * propósito: tipo novo no código QUEBRA o build até ser classificado.
 */
const NIVEL_TIPOS_FUTUROS: Record<string, NivelAviso> = {
  dado_pagamento_mudou: 'critico',
  possivel_picote: 'critico',
  quase_duplicata: 'atencao',
  benford_suspeito: 'atencao',
};

/** Nível do tipo, com fallback seguro (tipo desconhecido entra como 'atencao',
 *  nunca como log — melhor aparecer demais que desaparecer calado). */
export function nivelDoAviso(tipo: string): NivelAviso {
  return NIVEL_POR_TIPO[tipo as TipoAviso] ?? NIVEL_TIPOS_FUTUROS[tipo] ?? 'atencao';
}

/** Os tipos que CONTAM como pendência (badge do sino, bloco da Mesa). */
export const TIPOS_QUE_PEDEM_ACAO = (Object.keys(NIVEL_POR_TIPO) as TipoAviso[]).filter(
  (t) => NIVEL_POR_TIPO[t] !== 'log'
);

/** Uma linha da comparação lado a lado da tela de avisos */
export interface ComparacaoCampo {
  campo: string;
  a: string | null;
  b: string | null;
}

/** O que vai no payload (JSON) — ids pras ações + a comparação pronta */
export interface PayloadAviso {
  nota_id?: string;
  nota_existente_id?: string;
  fornecedor_id?: string;
  fornecedor_existente_id?: string;
  /** Lote concluído (Estágio 8) — abre o detalhamento do lote */
  lote_id?: string;
  /** Rótulos das colunas da comparação (ex.: "Nota barrada" / "Nota existente") */
  rotulo_a?: string;
  rotulo_b?: string;
  comparacao?: ComparacaoCampo[];
  // Item 5 — "não é minha": quem devolveu, pra quem, e o que escreveu
  devolvida_por?: string;
  destino_id?: string | null;
  destino_nome?: string | null;
  observacao?: string | null;
  /** Boleto por email: SHA-256 do anexo — a identidade que permite arquivar
   *  o aviso CERTO quando aquele anexo (e só ele) é resolvido (10/08). */
  hash?: string;
}

export async function criarAviso(
  db: D1Database,
  aviso: {
    tipo: TipoAviso;
    severidade: SeveridadeAviso;
    titulo: string;
    descricao?: string | null;
    /** Identidade do aviso pro dedupe (ex.: 'duplicata:<id da existente>') */
    chave: string;
    payload?: PayloadAviso;
  }
): Promise<void> {
  try {
    // Tipo desligado nas Configurações (Etapa 4)? Não gera.
    if (!(await avisoTipoAtivo(db, aviso.tipo))) return;

    const aberto = await db
      .prepare(`SELECT id FROM avisos WHERE tipo = ? AND chave = ? AND status = 'aberto' LIMIT 1`)
      .bind(aviso.tipo, aviso.chave)
      .first();
    if (aberto) return; // já tem um igual esperando — não empilha

    const agora = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO avisos (id, tipo, severidade, titulo, descricao, payload, chave, lido, status, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'aberto', ?, ?)`
      )
      .bind(
        crypto.randomUUID(),
        aviso.tipo,
        aviso.severidade,
        aviso.titulo,
        aviso.descricao ?? null,
        aviso.payload ? JSON.stringify(aviso.payload) : null,
        aviso.chave,
        agora,
        agora
      )
      .run();
  } catch (erro) {
    console.error('Falha ao criar aviso (ignorada — não trava o fluxo):', erro);
  }
}

// ---- SLA: nota parada há tempo demais com o gestor (Fase 2) ----

/** Acima disto (horas) uma nota enviada_gestor sem resposta vira aviso. */
export const HORAS_SLA_PARADA = 48;

/**
 * Gera avisos pras notas paradas: status 'enviada_gestor' cujo ÚLTIMO link foi
 * gerado há mais de HORAS_SLA_PARADA. Roda no cron diário (fora do caminho da
 * resposta). O dedupe do criarAviso (chave sla_parada:<nota_id>) evita repetir
 * enquanto o aviso segue aberto — some quando o admin resolve/ignora ou a nota
 * é respondida. Nunca lança (regra de ouro dos avisos). Usa tokens.criado_em
 * (mesmo sinal do SLA em lib/sla.ts), não atualizada_em, que muda por qualquer
 * edição. `agora` entra por parâmetro pra ser determinístico/testável.
 */
export async function gerarAvisosSlaParado(db: D1Database, agora: Date): Promise<number> {
  try {
    const corte = new Date(agora.getTime() - HORAS_SLA_PARADA * 60 * 60 * 1000).toISOString();
    const { results } = await db
      .prepare(
        `SELECT n.id, n.emitente_nome, n.valor, g.nome AS gestor_nome,
                (SELECT MAX(t.criado_em) FROM tokens t WHERE t.nota_id = n.id) AS ultimo_link
           FROM notas n
           LEFT JOIN gestores g ON g.id = n.gestor_id
          WHERE n.status = 'enviada_gestor'`
      )
      .all<{
        id: string;
        emitente_nome: string | null;
        valor: number | null;
        gestor_nome: string | null;
        ultimo_link: string | null;
      }>();

    let criados = 0;
    for (const nota of results) {
      if (!nota.ultimo_link || nota.ultimo_link >= corte) continue; // ainda dentro do prazo
      const dias = Math.floor(
        (agora.getTime() - new Date(nota.ultimo_link).getTime()) / (24 * 60 * 60 * 1000)
      );
      const emitente = nota.emitente_nome ?? 'Emitente não informado';
      const gestor = nota.gestor_nome ?? 'gestor';
      const valorTxt =
        nota.valor != null ? `R$ ${(nota.valor / 100).toFixed(2).replace('.', ',')} ` : '';
      // Escalonamento (diagnóstico 28/07, item 12): 48h avisa (atenção); aos
      // 7 DIAS o caso vira CRÍTICO — borda vermelha, topo da caixa e da Mesa.
      // Antes o aviso nascia e nunca mudava de tom: 24 avisos lidos e
      // ignorados em produção. O dedupe é o mesmo (`sla_parada:<id>`), então
      // o UPDATE abaixo promove o aviso EXISTENTE quando a nota cruza os 7d.
      const critico = dias >= 7;
      await criarAviso(db, {
        tipo: 'sla_parada',
        severidade: critico ? 'critico' : 'atencao',
        titulo: critico
          ? `${dias} dias parada com ${gestor} — cobre ou assuma`
          : `Nota parada há ${dias} dia${dias === 1 ? '' : 's'} com ${gestor}`,
        descricao: `${emitente} — ${valorTxt}aguardando aprovação do gestor.${critico ? ' Na Mesa, o bloco "Estou esperando" tem os botões Cobrar e Assumir.' : ''}`,
        chave: `sla_parada:${nota.id}`,
        payload: { nota_id: nota.id },
      });
      if (critico) {
        // criarAviso deduplica pela chave e NÃO altera aviso existente — a
        // promoção pra crítico (e o refresh diário da contagem no título) é
        // feita aqui, direto no aviso aberto. Idempotente: 1 UPDATE/dia.
        await db
          .prepare(
            `UPDATE avisos SET severidade = 'critico',
                    titulo = ?, atualizado_em = ?
              WHERE chave = ? AND status = 'aberto'`
          )
          .bind(
            `${dias} dias parada com ${gestor} — cobre ou assuma`,
            agora.toISOString(),
            `sla_parada:${nota.id}`
          )
          .run();
      }
      criados += 1;
    }
    return criados;
  } catch (erro) {
    console.error('Falha ao gerar avisos de SLA (ignorada):', erro);
    return 0;
  }
}

// ---- Peça essencial trocada antes da hora (Etapa 9 do batch) ----

/**
 * Avisa no sino quando a MESMA peça essencial foi comprada de novo pra a MESMA
 * placa antes do intervalo esperado (ex.: filtro Racor de novo 30 dias depois,
 * quando o esperado é 120). Pode ser peça ruim, serviço refeito, placa errada
 * na nota ou nota duplicada — o aviso só APONTA, quem decide é a pessoa.
 *
 * Roda no cron diário. Dedupe pela dupla de notas (`troca_precipitada:<antes>:
 * <depois>`), então cada repetição vira UM aviso e não volta todo dia. Só olha
 * os últimos 90 dias — repetição antiga não é novidade pra ninguém. Nunca lança
 * (regra de ouro dos avisos).
 */
export async function gerarAvisosTrocaPrecipitada(db: D1Database, agora: Date): Promise<number> {
  try {
    const compras = await carregarComprasDePeca(db);
    const achados = trocasPrecipitadas(compras, {
      agora: agora.getTime(),
      dentroDeDias: 90,
    });

    let criados = 0;
    // GARANTIA primeiro (0057) — é a versão "não pague" da mesma detecção. O
    // dedupe usa a MESMA chave base do par de notas, então quando o caso está
    // dentro da garantia o aviso sai com o tom de garantia (mais forte) e a
    // troca precipitada comum não duplica por cima.
    const garantias = recomprasEmGarantia(compras, { agora: agora.getTime(), dentroDeDias: 90 });
    const paresComGarantia = new Set<string>();
    for (const g of garantias.slice(0, 20)) {
      const par = `${g.anterior.nota_id ?? '?'}:${g.atual.nota_id ?? '?'}`;
      paresComGarantia.add(par);
      const sugestao = g.categoria_confirmada ? '' : ' (categoria sugerida pelo sistema — confirme)';
      await criarAviso(db, {
        tipo: 'troca_precipitada',
        severidade: 'atencao',
        titulo: `EM GARANTIA: ${g.descricao} de novo na ${g.placa} em ${g.dias_entre} dias`,
        descricao:
          `A garantia de ${g.categoria} é de ${g.garantia_dias} dias — ainda restavam ${g.restavam_dias}. ` +
          `Antes de pagar, acione a garantia da compra anterior (NF ${g.anterior.numero ?? '—'}).${sugestao}`,
        chave: `troca_precipitada:${par}`,
        payload: { nota_id: g.atual.nota_id ?? undefined, nota_existente_id: g.anterior.nota_id ?? undefined },
      });
      criados += 1;
    }
    for (const t of achados.slice(0, 20)) {
      const par = `${t.anterior.nota_id ?? '?'}:${t.atual.nota_id ?? '?'}`;
      if (paresComGarantia.has(par)) continue; // já saiu como garantia
      const sugestao = t.categoria_confirmada ? '' : ' (categoria sugerida pelo sistema — confirme)';
      await criarAviso(db, {
        tipo: 'troca_precipitada',
        severidade: 'atencao',
        titulo: `${t.descricao} de novo na ${t.placa} em ${t.dias_entre} dias`,
        descricao:
          `O esperado pra ${t.categoria} é ${t.intervalo_dias} dias — veio ${t.antecipacao_dias} dias antes.` +
          ` Vale conferir se a peça falhou, se o serviço foi refeito ou se a placa/nota está trocada.${sugestao}`,
        chave: `troca_precipitada:${par}`,
        payload: { nota_id: t.atual.nota_id ?? undefined },
      });
      criados += 1;
    }
    return criados;
  } catch (erro) {
    console.error('Falha ao gerar avisos de troca precipitada (ignorada):', erro);
    return 0;
  }
}

/**
 * PEÇA FORA DA APLICAÇÃO CONHECIDA (0059, roda no cron diário): item com
 * histórico concentrado num modelo apareceu pra outro. Dedupe por
 * item+modelo novo — um aviso por caso, não um por dia. Nunca lança.
 */
export async function gerarAvisosAplicacaoDivergente(db: D1Database, agora: Date): Promise<number> {
  try {
    const itens = await carregarItensHistorico(db);
    const achados = aplicacoesDivergentes(itens, { agora: agora.getTime(), janelaDias: 30 });

    let criados = 0;
    for (const a of achados.slice(0, 20)) {
      await criarAviso(db, {
        tipo: 'aplicacao_divergente',
        severidade: 'atencao',
        titulo: `${a.descricao} apareceu pra ${a.modelo_novo} — sempre foi ${a.modelos_conhecidos.join('/')}`,
        descricao: a.frase,
        chave: `aplicacao_divergente:${a.canonico_id}:${a.modelo_novo}`,
        payload: { nota_id: a.nota_id ?? undefined },
      });
      criados += 1;
    }
    return criados;
  } catch (erro) {
    console.error('Falha ao gerar avisos de aplicação divergente (ignorada):', erro);
    return 0;
  }
}

// ---- Preço acima do padrão na ENTRADA (Custo 2.0, Fatia 2) ----

/** R$ mínimo de excesso NESTA nota pra virar aviso — evita barulho de centavos. */
export const EXCESSO_MINIMO_AVISO_CENTAVOS = 5000; // R$ 50,00

/**
 * Roda a tríade de custo na nota recém-cadastrada (só NF-e com itemização) e,
 * se algum item passou do preço-padrão do próprio histórico (mediana do MESMO
 * código, 3+ compras, acima do limiar) com excesso relevante nesta nota, cria
 * UM aviso "preço acima do padrão" no sino — com a frase de contestação pronta.
 *
 * SÓ APONTA (regra da casa): não bloqueia nada, roda em background, nunca lança.
 * Dedupe por nota (`preco_acima_padrao:<nota_id>`): um aviso por nota, não um por
 * item. `avaliarCustoDaNota` é o MESMO motor do painel `GET /:id/custo`.
 */
export async function gerarAvisoPrecoEntrada(db: D1Database, notaId: string): Promise<boolean> {
  try {
    const { fornecedor, achados } = await avaliarCustoDaNota(db, notaId);
    // Só os achados que pesam de verdade nesta nota (acima do piso de R$).
    const relevantes = achados.filter((a) => a.excesso_nesta_nota >= EXCESSO_MINIMO_AVISO_CENTAVOS);
    if (relevantes.length === 0) return false;

    const pior = relevantes[0]; // já vem ordenado por custo futuro
    const totalNota = relevantes.reduce((s, a) => s + a.excesso_nesta_nota, 0);
    const totalFuturo = relevantes.reduce((s, a) => s + a.custo_futuro_12m, 0);
    const reais = (centavos: number) =>
      (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

    const nomeForn = fornecedor ?? 'o fornecedor';
    const titulo =
      relevantes.length === 1
        ? `Preço acima do padrão: ${pior.descricao} +${pior.excesso_pct}%`
        : `${relevantes.length} itens acima do padrão em ${nomeForn}`;
    const descricao =
      `"${pior.descricao}" veio ${pior.excesso_pct}% acima do que temos pago (${reais(pior.preco_atual)} vs ${reais(pior.preco_justo)}).` +
      ` Esta nota paga ${reais(totalNota)} a mais` +
      (totalFuturo > 0 ? ` e, no seu volume, isso vira ${reais(totalFuturo)} em 12 meses.` : '.') +
      ` Contestação sugerida: ${pior.contestacao}`;

    await criarAviso(db, {
      tipo: 'preco_acima_padrao',
      severidade: 'atencao',
      titulo,
      descricao,
      chave: `preco_acima_padrao:${notaId}`,
      payload: { nota_id: notaId },
    });
    return true;
  } catch (erro) {
    console.error('Falha ao gerar aviso de preço na entrada (ignorada):', erro);
    return false;
  }
}

// ---- Preço ACORDADO furado na ENTRADA (Custo 2.0, Fatia 3) ----

/**
 * Compara os itens da nota recém-cadastrada com os preços COMBINADOS do
 * fornecedor (tabela precos_acordados) e, se algum veio acima do combinado
 * (além da tolerância de arredondamento), cria UM aviso 'preco_acordado_furado'
 * no sino — com a frase de contestação pronta ("combinamos R$X, veio R$Y").
 *
 * SÓ APONTA, background, nunca lança. Dedupe por nota. Diferente do
 * 'preco_acima_padrao' (que aprende sozinho pela mediana), aqui o padrão é o que
 * VOCÊ combinou — então qualquer excesso conta, não precisa de 3+ compras.
 */
export async function gerarAvisoAcordadoFurado(db: D1Database, notaId: string): Promise<boolean> {
  try {
    const { fornecedor, furos } = await avaliarAcordadosDaNota(db, notaId);
    if (furos.length === 0) return false;

    const pior = furos[0];
    const totalNota = furos.reduce((s, f) => s + f.excesso_nesta_nota, 0);
    const reais = (centavos: number) =>
      (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

    const nomeForn = fornecedor ?? 'o fornecedor';
    const titulo =
      furos.length === 1
        ? `Acima do combinado: ${pior.descricao} +${pior.excesso_pct}%`
        : `${furos.length} itens acima do combinado em ${nomeForn}`;
    const descricao =
      `Combinamos ${reais(pior.preco_acordado)} para "${pior.descricao}", mas veio ${reais(pior.preco_pago)} (${pior.excesso_pct}% acima).` +
      (totalNota > 0 ? ` Esta nota paga ${reais(totalNota)} a mais que o combinado.` : '') +
      ` Contestação sugerida: ${pior.contestacao}`;

    await criarAviso(db, {
      tipo: 'preco_acordado_furado',
      severidade: 'atencao',
      titulo,
      descricao,
      chave: `preco_acordado_furado:${notaId}`,
      payload: { nota_id: notaId },
    });
    return true;
  } catch (erro) {
    console.error('Falha ao gerar aviso de preço acordado (ignorada):', erro);
    return false;
  }
}

// ---- Fornecedor NOVO na entrada (Custo 2.0, Fatia 6) ----

/**
 * Avisa no sino quando chega a PRIMEIRA nota de um CNPJ — "primeira vez que
 * compramos deste fornecedor". Ajuda a conferir cadastro/dado de pagamento antes
 * de pagar. Fornecedor novo = COUNT de notas (não descartadas) desse CNPJ == 1
 * (a que acabou de entrar). Dedupe por CNPJ. Background, nunca lança.
 */
export async function gerarAvisoFornecedorNovo(db: D1Database, notaId: string): Promise<boolean> {
  try {
    const nota = await db
      .prepare('SELECT emitente_cnpj, emitente_nome FROM notas WHERE id = ?')
      .bind(notaId)
      .first<{ emitente_cnpj: string | null; emitente_nome: string | null }>();
    if (!nota?.emitente_cnpj) return false;

    const cont = await db
      .prepare(`SELECT COUNT(*) AS n FROM notas WHERE emitente_cnpj = ? AND descartada = 0`)
      .bind(nota.emitente_cnpj)
      .first<{ n: number }>();
    if ((cont?.n ?? 0) !== 1) return false; // já compramos dele antes

    await criarAviso(db, {
      tipo: 'fornecedor_novo',
      severidade: 'info',
      titulo: `Fornecedor novo: ${nota.emitente_nome ?? 'sem nome'}`,
      descricao:
        `Primeira nota deste CNPJ (${nota.emitente_cnpj}). Vale conferir o cadastro e os dados de` +
        ` pagamento antes de aprovar/pagar.`,
      chave: `fornecedor_novo:${nota.emitente_cnpj}`,
      payload: { nota_id: notaId },
    });
    return true;
  } catch (erro) {
    console.error('Falha ao gerar aviso de fornecedor novo (ignorada):', erro);
    return false;
  }
}

// ---- Contas recorrentes: lembrete de vencimento no sino (Estágio 7) ----

/**
 * Gera os avisos das contas recorrentes com alerta configurado e NÃO
 * "programado". Regra ÚNICA: começando `dias_antes` antes do próximo vencimento,
 * 1 aviso por dia, `repeticoes` vezes no total. A chave inclui o DIA
 * (`conta_recorrente:<nota_id>:<hoje>`), então cada dia da janela é um aviso
 * distinto — o dedupe do criarAviso evita repetir no mesmo dia. Roda no cron
 * diário. Nunca lança. `agora` entra por parâmetro (determinístico/testável).
 */
export async function gerarAvisosContasRecorrentes(db: D1Database, agora: Date): Promise<number> {
  try {
    const hoje = agora.toISOString().slice(0, 10);
    const { results } = await db
      .prepare(
        `SELECT n.id, n.emitente_nome, n.categoria, n.valor, n.boleto_valor,
                n.boleto_vencimento, n.recorrencia,
                a.dias_antes, a.repeticoes, a.proximo_vencimento AS venc_manual
           FROM notas n
           JOIN conta_recorrente_alerta a ON a.nota_id = n.id
          WHERE n.recorrente = 1 AND a.programado = 0`
      )
      .all<{
        id: string;
        emitente_nome: string | null;
        categoria: string | null;
        valor: number | null;
        boleto_valor: number | null;
        boleto_vencimento: string | null;
        recorrencia: string | null;
        dias_antes: number;
        repeticoes: number;
        venc_manual: string | null;
      }>();

    let criados = 0;
    for (const conta of results) {
      // vencimento manual (próximo mês) tem prioridade; senão projeta
      const venc =
        conta.venc_manual ??
        (conta.boleto_vencimento
          ? proximoVencimento(conta.boleto_vencimento, conta.recorrencia, hoje)
          : null);
      if (!venc) continue;

      const inicio = somarDias(venc, -conta.dias_antes);
      const fim = somarDias(venc, -conta.dias_antes + conta.repeticoes - 1);
      if (hoje < inicio || hoje > fim) continue; // fora da janela de avisos

      const emitente = conta.emitente_nome ?? 'Conta recorrente';
      const valorCent = conta.boleto_valor ?? conta.valor;
      const valorTxt =
        valorCent != null ? `R$ ${(valorCent / 100).toFixed(2).replace('.', ',')} ` : '';
      const diasFalta = Math.round(
        (new Date(venc + 'T00:00:00Z').getTime() - new Date(hoje + 'T00:00:00Z').getTime()) /
          (24 * 60 * 60 * 1000)
      );
      const quando =
        diasFalta > 1 ? `vence em ${diasFalta} dias` : diasFalta === 1 ? 'vence amanhã' : diasFalta === 0 ? 'vence HOJE' : 'venceu';

      await criarAviso(db, {
        tipo: 'conta_recorrente',
        severidade: 'atencao',
        titulo: `${emitente} — ${quando}`,
        descricao: `${valorTxt}(${venc.split('-').reverse().join('/')})${conta.categoria ? ` · ${conta.categoria}` : ''}`,
        chave: `conta_recorrente:${conta.id}:${hoje}`,
        payload: { nota_id: conta.id },
      });
      criados += 1;
    }
    return criados;
  } catch (erro) {
    console.error('Falha ao gerar avisos de contas recorrentes (ignorada):', erro);
    return 0;
  }
}

// ---- Similaridade de nomes (comparação simples de propósito) ----

/** Nome de empresa "canônico" pra comparar: maiúsculo, sem acento, sem os
 *  sufixos societários (LTDA/ME/EPP/EIRELI/S.A.), só letras/números/espaço. */
export function nomeCanonico(nome: string): string {
  return nome
    .toUpperCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // tira acentos (combinantes do NFD)
    .replace(/\b(LTDA|EIRELI|EPP|ME|S\/?A|S\.A\.?)\b/g, ' ')
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Distância de edição (Levenshtein) — quantas letras mudam de um pro outro. */
function distanciaEdicao(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let anterior = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const atual = [i];
    for (let j = 1; j <= n; j++) {
      const custo = a[i - 1] === b[j - 1] ? 0 : 1;
      atual[j] = Math.min(anterior[j] + 1, atual[j - 1] + 1, anterior[j - 1] + custo);
    }
    anterior = atual;
  }
  return anterior[n];
}

/**
 * "Muito parecidos" = quase o mesmo nome (possível cadastro errado / typo no
 * CNPJ). Compara os canônicos SEM espaço: iguais, um contém o outro, ou
 * similaridade de edição ≥ 85% ("THERMO DALLA" vs "THERMO DALA"). NÃO casa
 * empresas que só compartilham uma palavra genérica ("AUTO PEÇAS SILVA" vs
 * "AUTO PEÇAS SOUZA") — a distância entre os sufixos derruba a similaridade.
 */
export function nomesParecidos(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const ca = nomeCanonico(a).replace(/ /g, '');
  const cb = nomeCanonico(b).replace(/ /g, '');
  if (ca.length < 5 || cb.length < 5) return false;
  if (ca === cb) return true;
  if ((ca.length >= 8 && cb.includes(ca)) || (cb.length >= 8 && ca.includes(cb))) return true;
  const similaridade = 1 - distanciaEdicao(ca, cb) / Math.max(ca.length, cb.length);
  return similaridade >= 0.85;
}

/** Linha de fornecedor usada nas buscas de similaridade */
export type FornecedorResumo = {
  id: string;
  cnpj: string;
  cnpj_raiz: string;
  nome: string | null;
};

// ---------------------------------------------------------------------------
// C3 do plano Mesa — alarmes de INGESTÃO (rodam no cron das 03:00). O silêncio
// deixou de parecer calmaria: robô parado, filial semanas no 656 e fila da
// Receita crescendo agora viram aviso ANTES de virar nota perdida (a janela
// da Receita é 90 dias — o alarme chega com semanas de sobra).
// ---------------------------------------------------------------------------

/** Sem rodada há mais que isso = robô mudo (NF-e roda a cada 2h, NFS-e a cada 1h). */
export const HORAS_ROBO_MUDO = 6;
/** Fila da Receita (max_nsu − ultimo_nsu) acima disso = atraso que merece aviso. */
export const FILA_ATRASADA_NSU = 100;

export async function gerarAvisosIngestao(db: D1Database, agora: Date): Promise<number> {
  let criados = 0;
  const dia = agora.toISOString().slice(0, 10);
  try {
    // 1. Robô mudo — só alarma origem que JÁ reportou alguma vez (evita falso
    // positivo enquanto os baixadores antigos não foram atualizados).
    const { results: ultimas } = await db
      .prepare(`SELECT origem, MAX(criado_em) AS ultima FROM robo_rodadas GROUP BY origem`)
      .all<{ origem: string; ultima: string }>();
    const corteMudo = agora.getTime() - HORAS_ROBO_MUDO * 60 * 60 * 1000;
    for (const r of ultimas ?? []) {
      const t = Date.parse(r.ultima);
      if (!Number.isFinite(t) || t >= corteMudo) continue;
      const horas = Math.floor((agora.getTime() - t) / (60 * 60 * 1000));
      await criarAviso(db, {
        tipo: 'robo_mudo',
        severidade: 'atencao',
        titulo: `Robô de ${r.origem === 'nfe' ? 'NF-e' : 'NFS-e'} sem dar sinal há ${horas}h`,
        descricao:
          'O baixador não reporta uma rodada desde ' +
          `${r.ultima.slice(0, 16).replace('T', ' ')} UTC. Confira se o computador/agendador está ligado — ` +
          'enquanto isso, nenhuma nota nova entra no sistema.',
        chave: `robo_mudo:${r.origem}:${dia}`,
      });
      criados++;
    }

    // 2. Filial passando fome / fila crescendo — pelas rodadas das últimas 48h.
    const corte48h = new Date(agora.getTime() - 48 * 60 * 60 * 1000).toISOString();
    const { results: porCnpj } = await db
      .prepare(
        `SELECT origem, cnpj, COUNT(*) AS rodadas,
                SUM(bloqueado_656) AS bloqueios,
                SUM(COALESCE(novos, 0)) AS baixados,
                MAX(criado_em) AS ultima
           FROM robo_rodadas WHERE criado_em >= ?
          GROUP BY origem, cnpj`
      )
      .bind(corte48h)
      .all<{ origem: string; cnpj: string; rodadas: number; bloqueios: number; baixados: number; ultima: string }>();

    for (const c of porCnpj ?? []) {
      // Fila da última rodada deste cnpj/origem (max−ultimo NSU na Receita).
      const { results: ultimas2 } = await db
        .prepare(
          `SELECT COALESCE(max_nsu, 0) - COALESCE(ultimo_nsu, 0) AS fila, criado_em
             FROM robo_rodadas
            WHERE origem = ? AND cnpj = ? ORDER BY criado_em DESC LIMIT 1`
        )
        .bind(c.origem, c.cnpj)
        .all<{ fila: number; criado_em: string }>();
      const filaAtual = Math.max(0, Number(ultimas2?.[0]?.fila ?? 0));
      // fome: TODAS as rodadas de 48h bloqueadas (bastam 3 — o gatilho antigo
      // de 5 deixou a filial 0002 passar batida quando um relatório falhou)
      const fome = c.rodadas >= 3 && c.bloqueios >= c.rodadas;
      // atrasada: fila grande E o robô NÃO conseguiu baixar NADA em 48h. A fila
      // da Receita (max−ultimo NSU) conta TODO documento — e a maioria do que
      // uma transportadora recebe é combustível/carga que o servidor FILTRA
      // (medido 30/07: 147 de 183 num export eram filtradas). Fila grande com o
      // robô DRENANDO (baixados > 0) é o normal de filial de alto volume, não
      // atraso — alarmar aí era gritar por lixo (a 0002 gerava aviso todo dia).
      // Só é atraso de verdade quando a fila é grande E nada entra: o robô está
      // travado (a nota pode passar dos 90 dias). O `fome` cobre o travamento
      // por 656; este pega o travamento SEM 656 (ex.: erro persistente).
      const drenando = Number(c.baixados) > 0;
      const atrasada = !drenando && filaAtual > FILA_ATRASADA_NSU;
      if (!fome && !atrasada) continue;
      await criarAviso(db, {
        tipo: 'ingestao_atrasada',
        severidade: 'atencao',
        titulo: fome
          ? `Filial ${c.cnpj.slice(8, 12)} sem conseguir baixar (656 em todas as ${c.rodadas} rodadas de 48h)`
          : `Filial ${c.cnpj.slice(8, 12)} com ~${filaAtual} documentos na fila da Receita`,
        descricao: fome
          ? `O CNPJ ${c.cnpj} tomou "consumo indevido" em TODAS as rodadas das últimas 48h — outro sistema (KMM) deve estar consumindo a cota. O robô recupera o trecho sozinho (consNSU); se este aviso repetir amanhã, exporte os XMLs do período no KMM/e-CAC e use o importar-lote-zip.`
          : `O CNPJ ${c.cnpj} está ~${filaAtual} NSUs atrás do fim da fila da Receita e o atraso persistiu entre rodadas. O robô recupera sozinho (consNSU); se este aviso repetir amanhã, exporte os XMLs do período no KMM/e-CAC e use o importar-lote-zip.`,
        chave: `ingestao:${c.origem}:${c.cnpj}:${dia}`,
      });
      criados++;
    }
  } catch (erro) {
    console.error('Avisos de ingestão falharam (cron segue):', erro);
  }
  return criados;
}

/**
 * D-3 + C3: resumo SEMANAL do filtro de posto — o que era pilha de 346 itens na
 * aba "Para revisar" virou UM aviso por semana com a conta em R$. Roda toda
 * segunda (fuso do Brasil); dedupe pela segunda-feira da semana.
 */
export async function gerarResumoDescartes(db: D1Database, agora: Date): Promise<boolean> {
  try {
    const brasil = new Date(agora.getTime() - 3 * 60 * 60 * 1000);
    if (brasil.getUTCDay() !== 1) return false; // só segunda-feira (BR)
    const dia = brasil.toISOString().slice(0, 10);
    const corte7d = new Date(agora.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();

    const total = await db
      .prepare(
        `SELECT COUNT(*) AS q, COALESCE(SUM(COALESCE(valor, 0)), 0) AS soma
           FROM descartes_importacao
          WHERE categoria = 'combustivel_posto' AND criado_em >= ?`
      )
      .bind(corte7d)
      .first<{ q: number; soma: number }>();
    if (!total || Number(total.q) === 0) return false;

    const { results: top } = await db
      .prepare(
        `SELECT emitente_nome, COUNT(*) AS q, COALESCE(SUM(COALESCE(valor, 0)), 0) AS soma
           FROM descartes_importacao
          WHERE categoria = 'combustivel_posto' AND criado_em >= ?
          GROUP BY emitente_nome ORDER BY soma DESC LIMIT 3`
      )
      .bind(corte7d)
      .all<{ emitente_nome: string | null; q: number; soma: number }>();

    const reais = (c: number) =>
      (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const linhasTop = (top ?? [])
      .map((t) => `${t.emitente_nome ?? '(sem nome)'}: ${t.q}x, ${reais(Number(t.soma))}`)
      .join(' · ');

    await criarAviso(db, {
      tipo: 'resumo_descartes',
      severidade: 'info',
      titulo: `Filtro de posto: ${total.q} nota(s) descartada(s) na semana — ${reais(Number(total.soma))}`,
      descricao:
        `Maiores: ${linhasTop}. Tudo fica guardado na Lixeira da importação (aba "Todas") ` +
        'com o XML e o botão Recuperar — se alguma não devia ter saído, é um clique.',
      chave: `resumo_descartes:${dia}`,
    });
    return true;
  } catch (erro) {
    console.error('Resumo semanal de descartes falhou (cron segue):', erro);
    return false;
  }
}

/**
 * C4 — livro-razão de NSU: a sequência é numerada pela Receita; buraco entre o
 * menor e o maior NSU recebido = documento que passou pela fila e não chegou
 * ao disco (ou NSU que a própria Receita pulou — o texto é honesto sobre a
 * ambiguidade). Roda toda segunda (fuso BR), junto do resumo de descartes.
 * Reusa o tipo 'ingestao_atrasada' (mesma família; evita recriar o CHECK).
 */
export async function gerarAvisoBuracosNsu(db: D1Database, agora: Date): Promise<number> {
  try {
    const brasil = new Date(agora.getTime() - 3 * 60 * 60 * 1000);
    if (brasil.getUTCDay() !== 1) return 0; // só segunda-feira (BR)
    const dia = brasil.toISOString().slice(0, 10);

    const { results } = await db
      .prepare(
        `SELECT origem, cnpj, MIN(nsu) AS mn, MAX(nsu) AS mx, COUNT(*) AS q
           FROM nsu_ledger GROUP BY origem, cnpj`
      )
      .all<{ origem: string; cnpj: string; mn: number; mx: number; q: number }>();

    let criados = 0;
    for (const r of results ?? []) {
      const buracos = Number(r.mx) - Number(r.mn) + 1 - Number(r.q);
      if (buracos <= 0) continue;
      // Os primeiros pontos de buraco (início de cada lacuna), pra investigação
      const { results: inicios } = await db
        .prepare(
          `SELECT l.nsu + 1 AS inicio FROM nsu_ledger l
            WHERE l.origem = ? AND l.cnpj = ? AND l.nsu < ?
              AND NOT EXISTS (
                SELECT 1 FROM nsu_ledger x
                 WHERE x.origem = l.origem AND x.cnpj = l.cnpj AND x.nsu = l.nsu + 1)
            ORDER BY l.nsu LIMIT 5`
        )
        .bind(r.origem, r.cnpj, r.mx)
        .all<{ inicio: number }>();
      const lista = (inicios ?? []).map((i) => i.inicio).join(', ');

      await criarAviso(db, {
        tipo: 'ingestao_atrasada',
        severidade: 'info',
        titulo: `${buracos} NSU(s) sem documento no CNPJ ${r.cnpj.slice(8, 12)} (${r.origem === 'nfe' ? 'NF-e' : 'NFS-e'})`,
        descricao:
          `Entre o NSU ${r.mn} e o ${r.mx} deste CNPJ, ${buracos} número(s) não têm documento ` +
          `no disco (primeiros: ${lista}). Pode ser NSU que a própria Receita pulou — mas se for ` +
          'documento perdido, a fila da Receita guarda 90 dias: dá pra re-baixar pelo e-CAC ou ' +
          'pedir o XML ao fornecedor enquanto há tempo.',
        chave: `nsu_buraco:${r.origem}:${r.cnpj}:${dia}`,
      });
      criados++;
    }
    return criados;
  } catch (erro) {
    console.error('Aviso de buracos de NSU falhou (cron segue):', erro);
    return 0;
  }
}

/**
 * C5 — fornecedor RECORRENTE sem nota no mês (a "testemunha caseira"): quem
 * teve nota em CADA um dos 3 meses anteriores e nada no mês atual vira aviso
 * a partir do dia 25 (fuso BR). Foi exatamente assim que a nota 1879582 foi
 * percebida — sentindo falta; agora o sistema sente falta por você.
 */
export async function gerarAvisosRecorrenteSemNota(db: D1Database, agora: Date): Promise<number> {
  try {
    const brasil = new Date(agora.getTime() - 3 * 60 * 60 * 1000);
    if (brasil.getUTCDate() < 25) return 0;
    const mes = (d: Date) => d.toISOString().slice(0, 7);
    const mesAtual = mes(brasil);
    const m = (menos: number) =>
      mes(new Date(Date.UTC(brasil.getUTCFullYear(), brasil.getUTCMonth() - menos, 1)));

    const { results } = await db
      .prepare(
        `SELECT f.id, f.nome, f.cnpj FROM fornecedores f
          WHERE COALESCE(f.descartar_importacao, 0) = 0
            AND f.estado NOT IN ('bloqueado', 'inativo')
            AND EXISTS (SELECT 1 FROM notas n WHERE n.emitente_cnpj = f.cnpj AND strftime('%Y-%m', n.criada_em, '-3 hours') = ?)
            AND EXISTS (SELECT 1 FROM notas n WHERE n.emitente_cnpj = f.cnpj AND strftime('%Y-%m', n.criada_em, '-3 hours') = ?)
            AND EXISTS (SELECT 1 FROM notas n WHERE n.emitente_cnpj = f.cnpj AND strftime('%Y-%m', n.criada_em, '-3 hours') = ?)
            AND NOT EXISTS (SELECT 1 FROM notas n WHERE n.emitente_cnpj = f.cnpj AND strftime('%Y-%m', n.criada_em, '-3 hours') = ?)`
      )
      .bind(m(1), m(2), m(3), mesAtual)
      .all<{ id: string; nome: string; cnpj: string }>();

    let criados = 0;
    for (const f of results ?? []) {
      await criarAviso(db, {
        tipo: 'recorrente_sem_nota',
        severidade: 'atencao',
        titulo: `${f.nome} fatura todo mês — e ${mesAtual.slice(5)}/${mesAtual.slice(0, 4)} está acabando sem nota`,
        descricao:
          'Este fornecedor teve nota nos 3 meses anteriores e nenhuma neste. Pode ser normal ' +
          '(serviço encerrado) ou uma nota presa no caminho — vale conferir com ele ou na Receita.',
        chave: `recorrente_sem_nota:${f.cnpj}:${mesAtual}`,
        payload: { fornecedor_existente_id: f.id },
      });
      criados++;
    }
    return criados;
  } catch (erro) {
    console.error('Avisos de recorrente sem nota falharam (cron segue):', erro);
    return 0;
  }
}

/** Primeiro fornecedor com nome MUITO parecido e CNPJ (raiz) diferente. */
export async function acharNomeParecido(
  db: D1Database,
  nome: string | null,
  cnpjRaizNova: string
): Promise<FornecedorResumo | null> {
  if (!nome) return null;
  try {
    const { results } = await db
      .prepare(`SELECT id, cnpj, cnpj_raiz, nome FROM fornecedores WHERE cnpj_raiz != ?`)
      .bind(cnpjRaizNova)
      .all<FornecedorResumo>();
    return results.find((f) => nomesParecidos(f.nome, nome)) ?? null;
  } catch (erro) {
    console.error('Busca de nome parecido falhou (ignorada):', erro);
    return null;
  }
}
