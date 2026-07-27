// Item CANÔNICO (Etapa 7 do batch) — agrupa a MESMA peça entre fornecedores.
// A parte PURA (chave determinística) fica testável aqui; a orquestração com o
// banco (atribuir/backfill) reaproveita os helpers de normalização do custo.ts.
import { normalizarNomeProduto, unidadeCanonica } from './custo.ts';

/** Uma linha de item que precisa de canônico (o que a atribuição lê). */
export interface ItemParaCanonico {
  id: string;
  emitente_cnpj: string | null;
  codigo: string | null;
  ncm: string | null;
  /** nome-base (xProd puro); cai pra descricao se faltar */
  descricao_base: string | null;
  descricao: string;
  unidade: string | null;
  /** GTIN VALIDADO (cEAN com DV conferido, 0055) — identidade nível OURO:
   * dois fornecedores com o mesmo gtin vendem a MESMA peça, sem heurística. */
  gtin?: string | null;
}

/**
 * Chave de identidade OURO: `g:<gtin>`. Vive na MESMA tabela
 * item_canonico_chave das chaves automáticas, com o prefixo `g:` pra:
 *  (a) nunca colidir com uma chave `ncm|nome|unidade`;
 *  (b) poder ser EXCLUÍDA da contagem "2+ chaves = merge manual" que marca
 *      identidade_confirmada (um canônico com chave automática + chave gtin
 *      NÃO passou por fusão humana).
 */
export function chaveGtin(item: Pick<ItemParaCanonico, 'gtin'>): string | null {
  const g = (item.gtin ?? '').trim();
  return g ? `g:${g}` : null;
}

/**
 * Chave automática de agrupamento: `ncm | nome_normalizado | unidade_canonica`.
 * Conservadora — só junta quando NCM, nome e unidade batem. Sem NCM, devolve
 * null (o item vira canônico próprio, nunca agrupado automaticamente).
 */
export function chaveCanonica(item: ItemParaCanonico): string | null {
  const ncm = (item.ncm ?? '').trim();
  if (!ncm) return null;
  // Nome normalizado E SEM ACENTO — "ÓLEO DIESEL" e "OLEO DIESEL" (mesma peça de
  // fornecedores diferentes) precisam cair na mesma chave.
  const nome = semAcento(normalizarNomeProduto(item.descricao_base ?? item.descricao));
  if (!nome) return null;
  const un = unidadeCanonica(item.unidade) ?? '?';
  return `${ncm}|${nome}|${un}`;
}

/** Tira acento (NFD + remove diacríticos). */
function semAcento(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** Nome de exibição de um canônico recém-criado (base limpa, senão a descrição). */
export function nomeCanonicoInicial(item: ItemParaCanonico): string {
  const base = normalizarNomeProduto(item.descricao_base ?? item.descricao);
  return base || item.descricao || 'Item';
}

interface Plano {
  novosCanonicos: { id: string; nome: string; unidade: string | null; ncm: string | null }[];
  novasChaves: { chave: string; id: string }[];
  updates: { itemId: string; canonicoId: string }[];
}

/**
 * Resolve o canônico de cada item EM MEMÓRIA (sem escrever), dado o estado atual
 * (chaves conhecidas + o canônico já atribuído por CNPJ+código). Determinístico —
 * a ESCADA de identidade, do degrau mais forte pro mais fraco (reforma Fase 1):
 *  1. GTIN conhecido (`g:<gtin>`) -> reusa. É matemática, não heurística: o
 *     mesmo código de barras em fornecedores diferentes é a MESMA peça.
 *  2. mesmo CNPJ+código já tem canônico -> reusa (um produto-do-fornecedor nunca
 *     se divide por unidade/descrição trocada);
 *  3. chave automática (ncm|nome|unidade) conhecida -> reusa;
 *  4. senão -> cria um canônico novo (registra a chave automática pra próximos).
 * Em TODOS os caminhos, um item com GTIN registra a chave `g:` apontando pro
 * canônico resolvido — a partir daí qualquer fornecedor novo com o mesmo GTIN
 * cai direto no degrau 1. A chave automática só é registrada na CRIAÇÃO (como
 * sempre foi), pra não inflar a contagem "2+ chaves = merge manual".
 * Devolve o PLANO de escrita (o chamador faz o batch no banco).
 */
export function planejarCanonicos(
  itens: ItemParaCanonico[],
  chaveExistente: Map<string, string>,
  porCnpjCodigo: Map<string, string>,
  novoId: () => string,
): Plano {
  const plano: Plano = { novosCanonicos: [], novasChaves: [], updates: [] };
  const chaves = new Map(chaveExistente);
  const cc = new Map(porCnpjCodigo);

  for (const item of itens) {
    const keyCC =
      item.emitente_cnpj && item.codigo ? `${item.emitente_cnpj}|${item.codigo}` : null;
    const keyGtin = chaveGtin(item);

    let canonicoId: string | undefined =
      (keyGtin ? chaves.get(keyGtin) : undefined) ?? (keyCC ? cc.get(keyCC) : undefined);

    if (!canonicoId) {
      const chave = chaveCanonica(item);
      if (chave && chaves.has(chave)) {
        canonicoId = chaves.get(chave)!;
      } else {
        canonicoId = novoId();
        plano.novosCanonicos.push({
          id: canonicoId,
          nome: nomeCanonicoInicial(item),
          unidade: unidadeCanonica(item.unidade),
          ncm: (item.ncm ?? '').trim() || null,
        });
        if (chave) {
          plano.novasChaves.push({ chave, id: canonicoId });
          chaves.set(chave, canonicoId);
        }
      }
    }

    // O GTIN "carimba" o canônico resolvido por QUALQUER degrau — inclusive o
    // já atribuído via CNPJ+código — pra próxima compra com o mesmo código de
    // barras casar direto, mesmo vindo de outro fornecedor.
    if (keyGtin && !chaves.has(keyGtin)) {
      plano.novasChaves.push({ chave: keyGtin, id: canonicoId });
      chaves.set(keyGtin, canonicoId);
    }
    if (keyCC) cc.set(keyCC, canonicoId);

    plano.updates.push({ itemId: item.id, canonicoId });
  }
  return plano;
}

/**
 * Atribui canônico aos itens SEM canônico das notas informadas (ingestão passa
 * [notaId]; o backfill passa uma página de notas). Determinístico e idempotente
 * — item já com canônico não é tocado. Escreve tudo em batches. Nunca lança pra
 * quem chama no cadastro (o chamador decide envolver em try/catch).
 */
export async function atribuirCanonicosDeNotas(
  db: D1Database,
  notaIds: string[],
): Promise<{ processados: number; canonicos_novos: number }> {
  if (notaIds.length === 0) return { processados: 0, canonicos_novos: 0 };

  // EM BLOCOS DE 50: o D1 limita 100 PARÂMETROS por consulta. O backfill manda
  // 150+ notas de uma vez (produção tinha 156), e o `IN` com um `?` por nota
  // estourava esse teto — a rota devolvia 500 e a tabela de canônicos nunca
  // enchia. Mesmo cuidado que a fila do gestor já tinha (routes/publico.ts).
  const itens: ItemParaCanonico[] = [];
  for (let i = 0; i < notaIds.length; i += 50) {
    const bloco = notaIds.slice(i, i + 50);
    const { results } = await db
      .prepare(
        `SELECT id, emitente_cnpj, codigo, ncm, descricao_base, descricao, unidade, gtin
           FROM nota_itens
          WHERE nota_id IN (${bloco.map(() => '?').join(',')}) AND item_canonico_id IS NULL`,
      )
      .bind(...bloco)
      .all<ItemParaCanonico>();
    itens.push(...(results ?? []));
  }
  if (itens.length === 0) return { processados: 0, canonicos_novos: 0 };

  // Chaves conhecidas (tabela pequena) + canônico já atribuído por CNPJ+código.
  const { results: chavesRaw } = await db
    .prepare('SELECT chave, item_canonico_id FROM item_canonico_chave')
    .all<{ chave: string; item_canonico_id: string }>();
  const chaveExistente = new Map((chavesRaw ?? []).map((r) => [r.chave, r.item_canonico_id]));

  const cnpjs = [...new Set(itens.map((i) => i.emitente_cnpj).filter((v): v is string => !!v))];
  const porCnpjCodigo = new Map<string, string>();
  // Também em blocos de 50 (produção já estava com 99 CNPJs — a um passo do teto).
  for (let i = 0; i < cnpjs.length; i += 50) {
    const bloco = cnpjs.slice(i, i + 50);
    const { results: cc } = await db
      .prepare(
        `SELECT DISTINCT emitente_cnpj, codigo, item_canonico_id
           FROM nota_itens
          WHERE item_canonico_id IS NOT NULL AND emitente_cnpj IN (${bloco.map(() => '?').join(',')})`,
      )
      .bind(...bloco)
      .all<{ emitente_cnpj: string; codigo: string | null; item_canonico_id: string }>();
    for (const r of cc ?? []) {
      if (r.codigo) porCnpjCodigo.set(`${r.emitente_cnpj}|${r.codigo}`, r.item_canonico_id);
    }
  }

  const plano = planejarCanonicos(itens, chaveExistente, porCnpjCodigo, () => crypto.randomUUID());
  const agora = new Date().toISOString();

  const stmts: D1PreparedStatement[] = [];
  for (const c of plano.novosCanonicos) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO itens_canonicos (id, nome, unidade_canonica, ncm, criado_em, atualizado_em)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(c.id, c.nome, c.unidade, c.ncm, agora, agora),
    );
  }
  for (const k of plano.novasChaves) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO item_canonico_chave (chave, item_canonico_id) VALUES (?, ?)
           ON CONFLICT(chave) DO NOTHING`,
        )
        .bind(k.chave, k.id),
    );
  }
  for (const u of plano.updates) {
    stmts.push(
      db.prepare('UPDATE nota_itens SET item_canonico_id = ? WHERE id = ?').bind(u.canonicoId, u.itemId),
    );
  }
  for (let i = 0; i < stmts.length; i += 50) {
    await db.batch(stmts.slice(i, i + 50));
  }
  return { processados: plano.updates.length, canonicos_novos: plano.novosCanonicos.length };
}
