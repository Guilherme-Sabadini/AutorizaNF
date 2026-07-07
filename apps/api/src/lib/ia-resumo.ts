// Resumo de nota por IA (Etapa A2) + sugestão de placa (Etapa A3, reforço).
// Mesmo padrão da extração de NFS-e (lib/ia-extracao.ts): fetch direto na API
// da Anthropic, tool use forçado, validação campo a campo, devolve null (nunca
// lança) — a falha da IA NUNCA bloqueia o fluxo, fica o fallback
// "{Emitente} — R$ {valor}".
//
// Roda em BACKGROUND (ctx.waitUntil) depois do cadastro — não trava o upload
// nem a importação em lote.
import { normalizarPlaca } from './placa';

const MODELO_RESUMO = 'claude-haiku-4-5-20251001';

export interface EntradaResumo {
  tipo: 'nfe' | 'cte' | 'nfse';
  emitente_nome: string;
  /** Valor da nota em CENTAVOS */
  valor: number;
  natureza_operacao: string | null;
  data_emissao: string | null;
  /** Descrições dos itens (XML) — pode ser vazia */
  itens_descricoes: string[];
  /** infCpl/xObs do XML — pode ser null */
  info_complementar: string | null;
  /** Texto extraído do PDF (quando o documento é PDF) — pode ser null */
  texto_documento: string | null;
  /**
   * Mediana histórica (centavos) das notas DECIDIDAS deste fornecedor —
   * null quando há menos de 3 (aí a frase não compara com o padrão).
   */
  mediana_centavos: number | null;
  /** Quantas notas decididas sustentam a mediana */
  notas_no_historico: number;
  /** true = pedir também que a IA procure uma placa no texto (regex não achou) */
  buscar_placa: boolean;
}

export interface ResumoIa {
  /** Frase curta (~120 chars) em português simples — null se a IA não gerou */
  resumo: string | null;
  /** Placa canônica sugerida pela IA (já validada) — null se não achou/não bateu */
  placa: string | null;
}

function centavosParaReais(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

/** Corta texto de entrada pra não estourar o prompt (o PDF pode ser longo). */
function limitar(texto: string, maximo: number): string {
  return texto.length <= maximo ? texto : `${texto.slice(0, maximo)}…`;
}

const TIPO_DESCRICAO: Record<EntradaResumo['tipo'], string> = {
  nfe: 'NF-e (nota de mercadorias)',
  cte: 'CT-e (conhecimento de transporte)',
  nfse: 'NFS-e (nota de serviços)',
};

function montarPrompt(entrada: EntradaResumo): string {
  const linhas: string[] = [
    'Você resume notas fiscais para um gestor de frota decidir rápido pelo celular.',
    '',
    'DADOS DA NOTA (use SOMENTE o que está aqui — é PROIBIDO inventar qualquer detalhe que não esteja nos dados):',
    `- Tipo: ${TIPO_DESCRICAO[entrada.tipo]}`,
    `- Emitente: ${entrada.emitente_nome}`,
    `- Valor: ${centavosParaReais(entrada.valor)}`,
  ];
  if (entrada.natureza_operacao) linhas.push(`- Natureza da operação: ${entrada.natureza_operacao}`);
  if (entrada.data_emissao) linhas.push(`- Data de emissão: ${entrada.data_emissao}`);
  if (entrada.itens_descricoes.length > 0) {
    linhas.push(`- Itens: ${limitar(entrada.itens_descricoes.join('; '), 1500)}`);
  }
  if (entrada.info_complementar) {
    linhas.push(`- Informações complementares: ${limitar(entrada.info_complementar, 800)}`);
  }
  if (entrada.texto_documento) {
    linhas.push(
      '- Texto extraído do documento (pode conter ruído de layout):',
      limitar(entrada.texto_documento, 3000)
    );
  }
  if (entrada.mediana_centavos !== null) {
    linhas.push(
      `- Mediana histórica deste fornecedor (${entrada.notas_no_historico} notas já decididas): ${centavosParaReais(entrada.mediana_centavos)}`
    );
  }
  linhas.push(
    '',
    'TAREFA: escreva UMA frase curta (máximo 120 caracteres) em português simples e direto',
    'descrevendo o que é esta nota, para o gestor bater o olho e decidir.',
    'Exemplo do estilo: "Troca de 4 pneus e alinhamento — R$ 3.480, dentro do padrão desse fornecedor."',
    entrada.mediana_centavos !== null
      ? 'Como há mediana histórica, termine indicando se o valor está dentro, acima ou abaixo do padrão desse fornecedor.'
      : 'NÃO comente se o valor está dentro ou fora do padrão — não há histórico suficiente.',
    'Sem jargão, sem markdown, sem aspas em volta da frase.'
  );
  if (entrada.buscar_placa) {
    linhas.push(
      '',
      'Além disso: se houver uma placa de veículo brasileira no texto (formato ABC1234, ABC-1234 ou',
      'Mercosul ABC1D23), informe no campo "placa" (sem hífen). Se não houver placa ESCRITA nos dados,',
      'devolva null — nunca deduza ou invente placa.'
    );
  }
  return linhas.join('\n');
}

/**
 * Gera o resumo (e opcionalmente procura placa) numa chamada só.
 * Devolve null se a chamada falhar por qualquer motivo.
 */
export async function gerarResumoNota(
  entrada: EntradaResumo,
  apiKey: string
): Promise<ResumoIa | null> {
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
        model: MODELO_RESUMO,
        max_tokens: 512,
        messages: [{ role: 'user', content: montarPrompt(entrada) }],
        tools: [
          {
            name: 'registrar_resumo_nota',
            description: 'Registra o resumo da nota (e a placa, se houver uma escrita no texto)',
            input_schema: {
              type: 'object',
              properties: {
                resumo: {
                  type: 'string',
                  description:
                    'Uma frase curta (máx. 120 caracteres) em português simples descrevendo a nota',
                },
                placa: {
                  type: ['string', 'null'],
                  description:
                    'Placa de veículo encontrada ESCRITA no texto (formato ABC1234 ou ABC1D23, sem hífen); null se não houver',
                },
              },
              required: ['resumo', 'placa'],
            },
          },
        ],
        tool_choice: { type: 'tool', name: 'registrar_resumo_nota' },
      }),
    });
  } catch (erro) {
    console.error('Resumo IA: falha de rede ao chamar a API da Anthropic:', erro);
    return null;
  }

  if (!resposta.ok) {
    console.error('Resumo IA: API da Anthropic devolveu erro:', resposta.status, await resposta.text());
    return null;
  }

  let corpo: { content?: Array<{ type: string; input?: unknown }> };
  try {
    corpo = await resposta.json();
  } catch {
    return null;
  }

  const usoDeFerramenta = corpo.content?.find((bloco) => bloco.type === 'tool_use');
  if (!usoDeFerramenta || typeof usoDeFerramenta.input !== 'object' || usoDeFerramenta.input === null) {
    return null;
  }

  const dados = usoDeFerramenta.input as Record<string, unknown>;

  // Resumo: string não vazia; corta com folga se a IA passar do combinado
  let resumo: string | null = null;
  if (typeof dados.resumo === 'string' && dados.resumo.trim() !== '') {
    resumo = limitar(dados.resumo.trim().replace(/\s+/g, ' '), 160);
  }

  // Placa: a IA só SUGERE — se não bater com o formato canônico, descarta
  const placa = entrada.buscar_placa ? normalizarPlaca(dados.placa as string | null) : null;

  return { resumo, placa };
}
