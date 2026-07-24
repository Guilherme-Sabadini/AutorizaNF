// Categorização de PEÇAS por IA. O palpite por palavra-chave (classificarPeca)
// mal encosta nas descrições reais de NF-e ("PLACA DE RETENCAO", "ROLAMENTO
// GAIOLA", "CARTRIDGE FUEL SYST"...), então 96% do gasto em peças fica sem
// categoria. Aqui a IA lê a descrição e propõe uma categoria da SUA lista.
//
// Regra da casa: a IA SUGERE; a pessoa confirma na tela. Este módulo nunca
// grava nada — só devolve o palpite pra o preview de "Categorizar em lote".
// Mesmo modelo/estilo do ia-extracao.ts (Haiku, tool_choice forçado).

const MODELO = 'claude-haiku-4-5-20251001';

/** Um item pra categorizar (o mínimo que a IA precisa ver). */
export interface ItemParaIa {
  id: string;
  descricao: string;
  ncm?: string | null;
}

/** Quantos itens por chamada — Haiku dá conta de blocos assim sem estourar tokens. */
const LOTE = 40;

/**
 * Pede à IA a categoria de cada item, escolhendo SÓ entre as categorias válidas
 * (as da tabela). Devolve um mapa id → categoria (minúscula) apenas pros itens
 * que a IA classificou com confiança; item sem categoria clara fica de fora
 * (melhor deixar "não classificado" do que chutar em cima de peça). Nunca lança:
 * falha de rede/IA volta mapa vazio (o chamador simplesmente não preenche).
 */
export async function sugerirCategoriasComIa(
  itens: ItemParaIa[],
  categoriasValidas: string[],
  apiKey: string
): Promise<Map<string, string>> {
  const validas = new Set(categoriasValidas.map((c) => c.toLowerCase()));
  const resultado = new Map<string, string>();
  if (itens.length === 0 || validas.size === 0) return resultado;

  for (let i = 0; i < itens.length; i += LOTE) {
    const bloco = itens.slice(i, i + LOTE);
    const parcial = await classificarBloco(bloco, categoriasValidas, apiKey);
    for (const [id, cat] of parcial) {
      const c = cat.toLowerCase();
      if (validas.has(c)) resultado.set(id, c);
    }
  }
  return resultado;
}

async function classificarBloco(
  itens: ItemParaIa[],
  categorias: string[],
  apiKey: string
): Promise<Map<string, string>> {
  // Índices curtos (1,2,3…) em vez dos UUIDs: a resposta fica muito mais barata
  // em tokens. Remapeia pro id real no fim.
  const porIndice = new Map<number, string>();
  const lista = itens
    .map((it, i) => {
      porIndice.set(i + 1, it.id);
      return `${i + 1}. "${it.descricao}"${it.ncm ? ` (NCM ${it.ncm})` : ''}`;
    })
    .join('\n');

  const prompt =
    `Você classifica peças e insumos de caminhão numa das categorias abaixo. ` +
    `A empresa é uma transportadora (frota de caminhões). Escolha a categoria mais ` +
    `provável para CADA item pela descrição. Se não tiver certeza razoável, deixe o ` +
    `item de FORA (não invente). Responda só pela ferramenta.\n\n` +
    `Categorias válidas (use exatamente estes nomes): ${categorias.join(', ')}.\n\n` +
    `Itens:\n${lista}`;

  const ferramenta = {
    name: 'registrar_categorias',
    description: 'Registra a categoria escolhida para cada item de peça.',
    input_schema: {
      type: 'object',
      properties: {
        itens: {
          type: 'array',
          description: 'Um objeto por item classificado com confiança (omita os incertos).',
          items: {
            type: 'object',
            properties: {
              n: { type: 'integer', description: 'o NÚMERO do item exatamente como veio na lista' },
              categoria: {
                type: 'string',
                description: 'uma das categorias válidas, exatamente como escrita',
              },
            },
            required: ['n', 'categoria'],
          },
        },
      },
      required: ['itens'],
    },
  };

  let resposta: Response;
  try {
    resposta = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: MODELO,
        max_tokens: 2048,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        tools: [ferramenta],
        tool_choice: { type: 'tool', name: ferramenta.name },
      }),
    });
  } catch (erro) {
    console.error('IA categoria: falha de rede', erro);
    return new Map();
  }
  if (!resposta.ok) {
    console.error('IA categoria: erro', resposta.status, await resposta.text());
    return new Map();
  }

  let corpo: { content?: Array<{ type: string; input?: unknown }> };
  try {
    corpo = await resposta.json();
  } catch {
    return new Map();
  }
  const uso = corpo.content?.find((b) => b.type === 'tool_use');
  const entrada = uso?.input as { itens?: Array<{ n?: unknown; categoria?: unknown }> } | undefined;
  const mapa = new Map<string, string>();
  for (const e of entrada?.itens ?? []) {
    const id = typeof e.n === 'number' ? porIndice.get(e.n) : undefined;
    if (id && typeof e.categoria === 'string') mapa.set(id, e.categoria);
  }
  return mapa;
}
