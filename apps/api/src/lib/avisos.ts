// Central de Avisos (Etapa 3) — criação dos avisos que o sininho do admin
// mostra. REGRA DE OURO: aviso NUNCA trava o fluxo principal — toda função
// aqui engole o próprio erro (só loga). Dedupe por (tipo, chave): enquanto
// houver um aviso ABERTO igual, não recria.

import { avisoTipoAtivo } from './configuracoes.ts';
import { proximoVencimento, somarDias } from './recorrencia.ts';
import { trocasPrecipitadas } from './custo.ts';
import { carregarComprasDePeca, avaliarCustoDaNota, avaliarAcordadosDaNota } from './custo-consulta.ts';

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
  | 'fornecedor_novo';
export type SeveridadeAviso = 'info' | 'atencao';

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
      await criarAviso(db, {
        tipo: 'sla_parada',
        severidade: 'atencao',
        titulo: `Nota parada há ${dias} dia${dias === 1 ? '' : 's'} com ${gestor}`,
        descricao: `${emitente} — ${valorTxt}aguardando aprovação do gestor.`,
        chave: `sla_parada:${nota.id}`,
        payload: { nota_id: nota.id },
      });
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
    for (const t of achados.slice(0, 20)) {
      const sugestao = t.categoria_confirmada ? '' : ' (categoria sugerida pelo sistema — confirme)';
      await criarAviso(db, {
        tipo: 'troca_precipitada',
        severidade: 'atencao',
        titulo: `${t.descricao} de novo na ${t.placa} em ${t.dias_entre} dias`,
        descricao:
          `O esperado pra ${t.categoria} é ${t.intervalo_dias} dias — veio ${t.antecipacao_dias} dias antes.` +
          ` Vale conferir se a peça falhou, se o serviço foi refeito ou se a placa/nota está trocada.${sugestao}`,
        chave: `troca_precipitada:${t.anterior.nota_id ?? '?'}:${t.atual.nota_id ?? '?'}`,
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
