// ---------------------------------------------------------------------------
// CATEGORIA DO FORNECEDOR POR IA (07/08/2026)
//
// ⚠️ NÃO confundir com lib/ia-categoria.ts, que é OUTRA coisa: lá a IA
// classifica PEÇA por peça (tabela categorias_peca, item de nota). Aqui é a
// categoria de DESPESA do fornecedor inteiro (tabela categorias, campo
// notas.categoria) — a que alimenta as lentes de gasto do Custo.
//
// POR QUE existe: **849 das 852 notas estão sem categoria (99,6%)**, e isso
// deixa CEGAS três lentes que já existem e funcionam — gasto por categoria,
// melhor fornecedor por categoria e a consolidação regional (categoria × UF).
//
// A ferramenta de classificar em lote existe desde 26/07 e ninguém rodou —
// porque exige sentar e classificar 380 fornecedores um a um. Mesma história do
// prazo de pagamento: o campo existe e fica vazio. Então o sistema classifica.
//
// COMO: uma chamada por FORNECEDOR (não por nota), lendo o nome dele e o que
// ele vende — as descrições das próprias notas. É o sinal mais forte que existe
// ("RECAPAGEM DE PNEUS LTDA" vendendo "recapagem de pneu 295/80" não deixa
// dúvida) e custa uma chamada barata, uma vez por fornecedor.
//
// TRAVAS: só fornecedor SEM categoria (nunca sobrescreve escolha sua); a
// categoria devolvida precisa existir na tabela `categorias` (a IA não inventa
// categoria nova); confiança mínima; e "outros" nunca é aplicado — se a IA não
// soube dizer, é melhor ficar vazio do que empurrar tudo pra um balde inútil.
// ---------------------------------------------------------------------------

// Extensão .ts de propósito: o runner dos testes
// (node --experimental-strip-types) NÃO reescreve o caminho, e sem ela a suíte
// quebra com ERR_MODULE_NOT_FOUND (o deploy passaria — o esbuild resolve).
import { chamarIaComFerramenta } from './ia-extracao.ts';
import { registrarGastoIa } from './ia-orcamento.ts';

/** Abaixo disso não aplica — vira sugestão descartada, sem estrago. */
const CONFIANCA_MINIMA = 80;

type EnvCategoria = { DB: D1Database; ANTHROPIC_API_KEY?: string };

export type CategoriaSugerida = {
  cnpj: string;
  nome: string;
  categoria: string;
  confianca: number;
  motivo: string;
};

/**
 * Pergunta à IA em qual das categorias EXISTENTES o fornecedor se encaixa.
 * `categorias` é a lista real do sistema — a IA escolhe dentro dela, não
 * inventa. Nunca lança: falha vira null e o fornecedor fica pra próxima.
 */
export async function classificarFornecedor(
  apiKey: string,
  fornecedor: { nome: string; cnpj: string; descricoes: string[] },
  categorias: string[]
): Promise<{ categoria: string; confianca: number; motivo: string } | null> {
  const amostra = fornecedor.descricoes.slice(0, 12).join(' | ').slice(0, 1500);
  const texto =
    `Empresa de TRANSPORTE RODOVIÁRIO de cargas (frota de caminhões) comprando de um fornecedor.\n` +
    `Fornecedor: ${fornecedor.nome} (CNPJ ${fornecedor.cnpj})\n` +
    `O que ele vendeu/prestou nas notas: ${amostra || '(sem descrição)'}\n\n` +
    `Em qual categoria de despesa este fornecedor se encaixa? Escolha UMA da lista:\n` +
    categorias.map((c) => `- ${c}`).join('\n') +
    `\n\nSe não der pra ter certeza pela informação acima, responda "outros" com ` +
    `confiança baixa — é melhor não classificar do que classificar errado.`;

  const r = await chamarIaComFerramenta(
    apiKey,
    [{ type: 'text', text: texto }],
    {
      name: 'classificar_fornecedor',
      description: 'Diz a categoria de despesa do fornecedor, escolhendo da lista dada.',
      input_schema: {
        type: 'object',
        properties: {
          categoria: {
            type: 'string',
            enum: categorias,
            description: 'A categoria escolhida, exatamente como está na lista.',
          },
          confianca: {
            type: 'integer',
            description:
              '0 a 100. Use 90+ só quando o nome do fornecedor OU o que ele vende deixa claro.',
          },
          motivo: {
            type: 'string',
            description: 'Uma frase curta dizendo no que você se baseou.',
          },
        },
        required: ['categoria', 'confianca', 'motivo'],
      },
    }
  );
  if (!r) return null;

  const categoria = typeof r.categoria === 'string' ? r.categoria.trim().toLowerCase() : '';
  const confianca = typeof r.confianca === 'number' ? r.confianca : 0;
  const motivo = typeof r.motivo === 'string' ? r.motivo.slice(0, 200) : '';
  // A IA pode devolver algo fora da lista mesmo com enum — confere sempre.
  if (!categorias.includes(categoria)) return null;
  return { categoria, confianca, motivo };
}

/**
 * Varre fornecedores SEM categoria, classifica e APLICA — no cadastro e,
 * retroativamente, nas notas dele que estão sem categoria (nunca sobrescreve
 * uma categoria já escolhida). Teto por rodada porque cada item é uma chamada
 * de IA; roda todo dia no cron e vai limpando o backlog.
 */
export async function classificarFornecedoresSemCategoria(
  env: EnvCategoria,
  teto = 15
): Promise<{ olhados: number; aplicados: number; sugestoes: CategoriaSugerida[] }> {
  if (!env.ANTHROPIC_API_KEY) return { olhados: 0, aplicados: 0, sugestoes: [] };

  const { results: cats } = await env.DB.prepare(
    'SELECT nome FROM categorias ORDER BY nome'
  ).all<{ nome: string }>();
  const categorias = (cats ?? []).map((c) => c.nome.toLowerCase());
  if (categorias.length === 0) return { olhados: 0, aplicados: 0, sugestoes: [] };

  // Prioriza quem tem MAIS notas: classificar os maiores primeiro cobre a maior
  // parte do gasto em poucas rodadas (medido: ~10 fornecedores = quase tudo).
  const { results: alvos } = await env.DB.prepare(
    `SELECT f.id, f.cnpj, f.nome, COUNT(n.id) AS notas
       FROM fornecedores f
       JOIN notas n ON n.emitente_cnpj = f.cnpj AND n.descartada = 0
      WHERE f.categoria_padrao IS NULL
      GROUP BY f.id
      ORDER BY notas DESC
      LIMIT ?`
  )
    .bind(teto)
    .all<{ id: string; cnpj: string; nome: string; notas: number }>();

  const sugestoes: CategoriaSugerida[] = [];
  let aplicados = 0;
  const agora = new Date().toISOString();

  for (const f of alvos ?? []) {
    // O que ele vende: natureza da operação + descrição dos itens das notas.
    const { results: desc } = await env.DB.prepare(
      `SELECT DISTINCT COALESCE(natureza_operacao, '') AS d
         FROM notas WHERE emitente_cnpj = ? AND descartada = 0
          AND natureza_operacao IS NOT NULL LIMIT 8`
    )
      .bind(f.cnpj)
      .all<{ d: string }>();
    const { results: itens } = await env.DB.prepare(
      `SELECT DISTINCT descricao AS d FROM nota_itens i
         JOIN notas n ON n.id = i.nota_id
        WHERE n.emitente_cnpj = ? AND n.descartada = 0 LIMIT 8`
    )
      .bind(f.cnpj)
      .all<{ d: string }>();

    const descricoes = [...(desc ?? []), ...(itens ?? [])].map((x) => x.d).filter(Boolean);

    let r: Awaited<ReturnType<typeof classificarFornecedor>> = null;
    // Freio de custo (10/08): chamada de TEXTO — conta no painel, não no teto.
    await registrarGastoIa(env.DB, 'categoria_fornecedor', false);
    try {
      r = await classificarFornecedor(
        env.ANTHROPIC_API_KEY,
        { nome: f.nome, cnpj: f.cnpj, descricoes },
        categorias
      );
    } catch {
      continue; // IA fora do ar: fica pra próxima rodada
    }
    if (!r) continue;

    sugestoes.push({ cnpj: f.cnpj, nome: f.nome, ...r });

    // "outros" nunca é aplicado: encher o balde genérico não classifica nada,
    // só tira o fornecedor da fila e esconde que ele continua sem categoria.
    if (r.confianca < CONFIANCA_MINIMA || r.categoria === 'outros') continue;

    const res = await env.DB.batch([
      env.DB.prepare(
        `UPDATE fornecedores SET categoria_padrao = ?, atualizado_em = ?
          WHERE id = ? AND categoria_padrao IS NULL`
      ).bind(r.categoria, agora, f.id),
      env.DB.prepare(
        `UPDATE notas SET categoria = ?, atualizada_em = ?
          WHERE emitente_cnpj = ? AND categoria IS NULL AND descartada = 0`
      ).bind(r.categoria, agora, f.cnpj),
      env.DB.prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         VALUES (?, NULL, 'categoria_aprendida', ?, NULL, 'aprendiz-ia', ?)`
      ).bind(
        crypto.randomUUID(),
        JSON.stringify({
          cnpj: f.cnpj,
          fornecedor: f.nome,
          categoria: r.categoria,
          confianca: r.confianca,
          motivo: r.motivo,
        }),
        agora
      ),
    ]);
    if ((res[0]?.meta?.changes ?? 0) > 0) aplicados++;
  }

  return { olhados: alvos?.length ?? 0, aplicados, sugestoes };
}
