// Resumo de Ordem de Serviço por IA (Fase 3E). Mesmo padrão do ia-resumo.ts:
// fetch direto na Anthropic, tool use forçado, nunca lança (falha → null) —
// roda em BACKGROUND depois do upload do anexo, nunca trava o admin.
//
// Entrada flexível: se o PDF tem camada de texto, manda o TEXTO (barato);
// se é PDF escaneado ou imagem (foto da OS), manda o próprio arquivo em
// base64 — o modelo lê a imagem (mesma estratégia do DANFE escaneado).
import { normalizarPlaca } from './placa';

const MODELO_OS = 'claude-haiku-4-5-20251001';

export interface EntradaResumoOs {
  /** Nome do arquivo (contexto pro modelo) */
  nome: string;
  /** Texto extraído do PDF — null quando não há camada de texto */
  texto: string | null;
  /** Bytes do arquivo em base64 — usado quando não há texto */
  base64: string | null;
  /** 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp' */
  contentType: string;
  /** Placas já conhecidas da nota — ajudam o modelo a conferir */
  placasDaNota: string[];
}

export interface ResumoOs {
  /** Frase curta (~140 chars) descrevendo a OS — null se a IA não gerou */
  resumo: string | null;
  /** Placa canônica encontrada na OS (validada) — null se não achou */
  placa: string | null;
}

function limitar(texto: string, maximo: number): string {
  return texto.length <= maximo ? texto : `${texto.slice(0, maximo)}…`;
}

function montarInstrucao(entrada: EntradaResumoOs): string {
  const linhas = [
    'Você lê ORDENS DE SERVIÇO de manutenção de frota (Barbieri Transportes) e escreve',
    'um resumo curto pro gestor bater o olho no celular antes de aprovar a nota fiscal.',
    '',
    `Arquivo: ${entrada.nome}`,
  ];
  if (entrada.placasDaNota.length > 0) {
    linhas.push(`Placas já vinculadas à nota: ${entrada.placasDaNota.join(', ')}`);
  }
  if (entrada.texto) {
    linhas.push('', 'TEXTO DA ORDEM DE SERVIÇO (pode conter ruído de layout):', limitar(entrada.texto, 4000));
  }
  linhas.push(
    '',
    'TAREFA: escreva UMA frase curta (máximo 140 caracteres) em português simples dizendo',
    'o que foi feito/pedido nesta OS (serviço, peças, veículo se citado).',
    'Use SOMENTE o que está escrito no documento — é PROIBIDO inventar.',
    'Se houver uma placa de veículo brasileira ESCRITA (ABC1234, ABC-1234 ou Mercosul ABC1D23),',
    'informe no campo "placa" (sem hífen); senão devolva null — nunca deduza.',
    'Sem jargão, sem markdown, sem aspas em volta da frase.'
  );
  return linhas.join('\n');
}

/** Gera o resumo da OS. Devolve null se a IA falhar por qualquer motivo. */
export async function gerarResumoOs(
  entrada: EntradaResumoOs,
  apiKey: string
): Promise<ResumoOs | null> {
  // Conteúdo: texto no prompt quando há; senão o documento/imagem em base64
  const blocos: unknown[] = [];
  if (!entrada.texto && entrada.base64) {
    if (entrada.contentType === 'application/pdf') {
      blocos.push({
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: entrada.base64 },
      });
    } else {
      blocos.push({
        type: 'image',
        source: { type: 'base64', media_type: entrada.contentType, data: entrada.base64 },
      });
    }
  }
  blocos.push({ type: 'text', text: montarInstrucao(entrada) });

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
        model: MODELO_OS,
        max_tokens: 512,
        messages: [{ role: 'user', content: blocos }],
        tools: [
          {
            name: 'registrar_resumo_os',
            description: 'Registra o resumo da ordem de serviço (e a placa, se escrita)',
            input_schema: {
              type: 'object',
              properties: {
                resumo: {
                  type: 'string',
                  description: 'Frase curta (máx. 140 caracteres) descrevendo a OS',
                },
                placa: {
                  type: ['string', 'null'],
                  description: 'Placa escrita no documento (ABC1234/ABC1D23, sem hífen); null se não houver',
                },
              },
              required: ['resumo', 'placa'],
            },
          },
        ],
        tool_choice: { type: 'tool', name: 'registrar_resumo_os' },
      }),
    });
  } catch (erro) {
    console.error('Resumo OS: falha de rede ao chamar a Anthropic:', erro);
    return null;
  }

  if (!resposta.ok) {
    console.error('Resumo OS: API devolveu erro:', resposta.status, await resposta.text());
    return null;
  }

  let corpo: { content?: Array<{ type: string; input?: unknown }> };
  try {
    corpo = await resposta.json();
  } catch {
    return null;
  }
  const uso = corpo.content?.find((b) => b.type === 'tool_use');
  if (!uso || typeof uso.input !== 'object' || uso.input === null) return null;
  const dados = uso.input as Record<string, unknown>;

  let resumo: string | null = null;
  if (typeof dados.resumo === 'string' && dados.resumo.trim() !== '') {
    resumo = limitar(dados.resumo.trim().replace(/\s+/g, ' '), 180);
  }
  const placa = normalizarPlaca(dados.placa as string | null);
  return { resumo, placa };
}
