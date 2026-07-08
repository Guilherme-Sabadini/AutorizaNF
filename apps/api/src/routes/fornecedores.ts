// Rotas de fornecedores — o "histórico" que liga um CNPJ ao destinatário
// padrão. Preenchido automaticamente ao salvar notas (aprende pelo CNPJ) e
// editável na tela Fornecedores. Sempre com bind — nunca interpolar valores.
import { Hono } from 'hono';
import { normalizarCnpj, normalizarCnpjValido } from '../lib/cnpj';
import { acharNomeParecido, criarAviso } from '../lib/avisos';
import { validarPagamento } from '../lib/pagamento';

// CNPJ canônico -> formatado, pros textos de aviso (o front formata o resto)
function fmtCnpj(cnpj: string): string {
  return cnpj.length === 14 ? cnpj.replace(/^(..)(...)(...)(....)(..)$/, '$1.$2.$3/$4-$5') : cnpj;
}
import {
  calcularScoreFornecedor,
  type NotaDecidida,
  type ScoreFornecedor,
} from '../lib/score-fornecedor';

type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
};

const fornecedoresRouter = new Hono<{ Bindings: Bindings }>();

// Forma canônica do CNPJ (14 chars, sem pontuação) — leitura tolerante, sem
// exigir DV (dado antigo do banco pode ter DV errado e ainda precisa casar)
function limparCnpj(valor: unknown): string | null {
  return typeof valor === 'string' ? normalizarCnpj(valor) : null;
}

// Mapa CNPJ(14 díg) -> score de confiabilidade (D2). Puxa todas as notas já
// decididas com CNPJ numa consulta só e agrupa em memória, normalizando os
// dois lados (NFS-e digitada à mão pode gravar o CNPJ pontuado). Reusado pelo
// GET (lista toda) e pelo POST (pega o do CNPJ salvo) pra o contrato ficar
// consistente — todo fornecedor devolvido carrega o score.
async function scoresPorCnpj(db: D1Database): Promise<Map<string, ScoreFornecedor | null>> {
  const { results } = await db
    .prepare(
      `SELECT emitente_cnpj, status, valor, numero, ressalva, criada_em
       FROM notas
       WHERE emitente_cnpj IS NOT NULL AND emitente_cnpj != ''
         AND status IN ('autorizada', 'recusada', 'enviada_financeiro')`
    )
    .all<{
      emitente_cnpj: string;
      status: string;
      valor: number | null;
      numero: string | null;
      ressalva: string | null;
      criada_em: string;
    }>();

  const porCnpj = new Map<string, NotaDecidida[]>();
  for (const n of results) {
    const cnpj14 = limparCnpj(n.emitente_cnpj);
    if (!cnpj14) continue;
    const lista = porCnpj.get(cnpj14) ?? [];
    lista.push({
      status: n.status,
      valor: n.valor,
      numero: n.numero,
      ressalva: n.ressalva,
      criada_em: n.criada_em,
    });
    porCnpj.set(cnpj14, lista);
  }

  const scores = new Map<string, ScoreFornecedor | null>();
  for (const [cnpj14, notas] of porCnpj) {
    scores.set(cnpj14, calcularScoreFornecedor(notas));
  }
  return scores;
}

// GET /api/fornecedores — lista com o nome do destinatário (JOIN) e o score de
// confiabilidade (D2), calculado a partir das notas já decididas por CNPJ.
// Campos de pagamento (Etapa 2) + flag de estoque (Etapa 5) devolvidos em
// toda leitura de fornecedor
const CAMPOS_PAGAMENTO = `f.pix_tipo, f.pix_chave, f.banco_nome, f.banco_agencia,
            f.banco_conta, f.banco_tipo_conta, f.banco_favorecido_nome, f.banco_favorecido_doc,
            f.estoque`;

fornecedoresRouter.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT f.id, f.cnpj, f.cnpj_raiz, f.nome, f.destinatario_id, g.nome AS destinatario_nome,
            g.tipo AS destinatario_tipo, f.atualizado_em, ${CAMPOS_PAGAMENTO}
     FROM fornecedores f
     LEFT JOIN gestores g ON g.id = f.destinatario_id
     ORDER BY f.nome IS NULL, f.nome, f.cnpj`
  ).all<{
    id: string;
    cnpj: string;
    cnpj_raiz: string;
    nome: string | null;
    destinatario_id: string | null;
    destinatario_nome: string | null;
    destinatario_tipo: string | null;
    atualizado_em: string;
  }>();

  // Score (D2): um mapa CNPJ -> score, calculado a partir das notas decididas.
  const scores = await scoresPorCnpj(c.env.DB);
  const fornecedores = results.map((f) => {
    const cnpj14 = limparCnpj(f.cnpj);
    return { ...f, score: cnpj14 ? scores.get(cnpj14) ?? null : null };
  });

  return c.json({ ok: true, fornecedores });
});

// POST /api/fornecedores — cria/atualiza (upsert por CNPJ) o vínculo
// CNPJ -> destinatário. destinatario_id null limpa o vínculo.
fornecedoresRouter.post('/', async (c) => {
  let corpo: unknown;
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em formato JSON válido.' }, 400);
  }
  const { cnpj, nome, destinatario_id, somente_criar, estoque } = (corpo ?? {}) as {
    cnpj?: unknown;
    nome?: unknown;
    destinatario_id?: unknown;
    somente_criar?: unknown;
    estoque?: unknown;
  };

  // Flag de estoque (Etapa 5): TODAS as notas deste fornecedor pedem código.
  // Ausente = preserva o que está salvo (null no COALESCE do upsert).
  let estoqueValor: number | null = null;
  if (estoque !== undefined) {
    if (typeof estoque !== 'boolean') {
      return c.json({ ok: false, erro: 'estoque deve ser true ou false.' }, 400);
    }
    estoqueValor = estoque ? 1 : 0;
  }

  // Entrada manual: além de normalizar, confere o dígito verificador
  const cnpjLimpo = typeof cnpj === 'string' ? normalizarCnpjValido(cnpj) : null;
  if (!cnpjLimpo) {
    return c.json({ ok: false, erro: 'CNPJ inválido — confira os dígitos.' }, 400);
  }

  // Etapa 1.2: no "Adicionar fornecedor" da tela (somente_criar), CNPJ completo
  // repetido é DUPLICATA — bloqueia e devolve o cadastro existente pro aviso.
  // (Sem a flag continua sendo upsert: é assim que a edição da lista e o
  // "aprende pelo CNPJ" do cadastro de notas funcionam.)
  if (somente_criar === true) {
    const existente = await c.env.DB.prepare(
      'SELECT id, cnpj, nome FROM fornecedores WHERE cnpj = ?'
    )
      .bind(cnpjLimpo)
      .first<{ id: string; cnpj: string; nome: string | null }>();
    if (existente) {
      return c.json(
        {
          ok: false,
          erro: 'Este CNPJ já está cadastrado.',
          fornecedor_existente: existente,
        },
        409
      );
    }
  }

  const nomeLimpo =
    typeof nome === 'string' && nome.trim() !== '' ? nome.trim().slice(0, 160) : null;

  let destinatarioId: string | null = null;
  if (destinatario_id !== undefined && destinatario_id !== null && destinatario_id !== '') {
    if (typeof destinatario_id !== 'string') {
      return c.json({ ok: false, erro: 'Destinatário inválido.' }, 400);
    }
    const existe = await c.env.DB.prepare('SELECT id FROM gestores WHERE id = ? AND ativo = 1')
      .bind(destinatario_id)
      .first();
    if (!existe) {
      return c.json({ ok: false, erro: 'Destinatário não encontrado.' }, 400);
    }
    destinatarioId = destinatario_id;
  }

  // Dados de pagamento (Etapa 2, opcionais). No upsert eles PRESERVAM o que
  // já existe quando não vêm no pedido (COALESCE) — trocar o destinatário na
  // lista não pode apagar a chave Pix. Pra trocar, é só mandar o campo novo.
  const pagamentoValidado = validarPagamento(corpo as Record<string, unknown>);
  if (!pagamentoValidado.ok) {
    return c.json({ ok: false, erro: pagamentoValidado.erro }, 400);
  }
  const pg = pagamentoValidado.dados;

  const agora = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO fornecedores (id, cnpj, nome, destinatario_id, pix_tipo, pix_chave,
                               banco_nome, banco_agencia, banco_conta, banco_tipo_conta,
                               banco_favorecido_nome, banco_favorecido_doc, estoque,
                               criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, 0), ?, ?)
     ON CONFLICT(cnpj) DO UPDATE SET
       nome = COALESCE(excluded.nome, fornecedores.nome),
       destinatario_id = excluded.destinatario_id,
       pix_tipo = COALESCE(excluded.pix_tipo, fornecedores.pix_tipo),
       pix_chave = COALESCE(excluded.pix_chave, fornecedores.pix_chave),
       banco_nome = COALESCE(excluded.banco_nome, fornecedores.banco_nome),
       banco_agencia = COALESCE(excluded.banco_agencia, fornecedores.banco_agencia),
       banco_conta = COALESCE(excluded.banco_conta, fornecedores.banco_conta),
       banco_tipo_conta = COALESCE(excluded.banco_tipo_conta, fornecedores.banco_tipo_conta),
       banco_favorecido_nome = COALESCE(excluded.banco_favorecido_nome, fornecedores.banco_favorecido_nome),
       banco_favorecido_doc = COALESCE(excluded.banco_favorecido_doc, fornecedores.banco_favorecido_doc),
       estoque = COALESCE(?, fornecedores.estoque),
       atualizado_em = excluded.atualizado_em`
  )
    .bind(
      crypto.randomUUID(),
      cnpjLimpo,
      nomeLimpo,
      destinatarioId,
      pg.pix_tipo,
      pg.pix_chave,
      pg.banco_nome,
      pg.banco_agencia,
      pg.banco_conta,
      pg.banco_tipo_conta,
      pg.banco_favorecido_nome,
      pg.banco_favorecido_doc,
      estoqueValor,
      agora,
      agora,
      estoqueValor
    )
    .run();

  const salvo = await c.env.DB.prepare(
    `SELECT f.id, f.cnpj, f.cnpj_raiz, f.nome, f.destinatario_id, g.nome AS destinatario_nome,
            g.tipo AS destinatario_tipo, f.atualizado_em, ${CAMPOS_PAGAMENTO}
     FROM fornecedores f
     LEFT JOIN gestores g ON g.id = f.destinatario_id
     WHERE f.cnpj = ?`
  )
    .bind(cnpjLimpo)
    .first();

  // Aviso da Central (Etapa 3): nome MUITO parecido com outro grupo (CNPJ raiz
  // diferente) — possível cadastro errado. Não trava (criarAviso engole erro).
  if (nomeLimpo) {
    const parecido = await acharNomeParecido(c.env.DB, nomeLimpo, cnpjLimpo.slice(0, 8));
    if (parecido) {
      await criarAviso(c.env.DB, {
        tipo: 'nome_parecido',
        severidade: 'atencao',
        titulo: 'Fornecedores com nomes parecidos',
        descricao: `"${nomeLimpo}" parece "${parecido.nome}", mas os CNPJs são de grupos diferentes — confira se não é cadastro errado.`,
        chave: `nome_parecido:${cnpjLimpo}:${parecido.cnpj}`,
        payload: {
          fornecedor_existente_id: parecido.id,
          rotulo_a: 'Recém-salvo',
          rotulo_b: 'Já cadastrado',
          comparacao: [
            { campo: 'Nome', a: nomeLimpo, b: parecido.nome },
            { campo: 'CNPJ', a: fmtCnpj(cnpjLimpo), b: fmtCnpj(parecido.cnpj) },
            { campo: 'Raiz do CNPJ', a: cnpjLimpo.slice(0, 8), b: parecido.cnpj_raiz },
          ],
        },
      });
    }
  }

  // Devolve com o score (mesmo cálculo do GET) pra o contrato ficar consistente
  const scores = await scoresPorCnpj(c.env.DB);
  const score = scores.get(cnpjLimpo) ?? null;

  return c.json({ ok: true, fornecedor: { ...salvo, score } });
});

// DELETE /api/fornecedores/:id — remove um fornecedor do histórico
fornecedoresRouter.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const alvo = await c.env.DB.prepare('SELECT id FROM fornecedores WHERE id = ?').bind(id).first();
  if (!alvo) return c.json({ ok: false, erro: 'Fornecedor não encontrado.' }, 404);
  await c.env.DB.prepare('DELETE FROM fornecedores WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

export default fornecedoresRouter;
