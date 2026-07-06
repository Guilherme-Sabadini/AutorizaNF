// Extração de dados de NFS-e via IA (Claude) — usada quando o PDF não tem
// chave de acesso nacional (ou seja, não é DANFE de NF-e/CT-e). Cada
// prefeitura tem um layout de NFS-e diferente, então ler por regras fixas de
// texto (rótulo -> valor) não escala pra todos os modelos existentes no
// Brasil. A IA lê o documento pelo SIGNIFICADO (reconhece a seção do
// prestador, o valor total etc.) em vez de procurar um texto exato — muito
// mais robusto a variações de layout.
const MODELO_EXTRACAO = 'claude-haiku-4-5-20251001';

export interface DadosExtraidosIa {
  emitente_nome: string | null;
  emitente_cnpj: string | null;
  numero: string | null;
  /** Valor total em REAIS (ex.: 1500.00) — o chamador converte pra centavos */
  valor: number | null;
  data_emissao: string | null; // AAAA-MM-DD
}

function arrayBufferParaBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binario = '';
  const tamanhoBloco = 0x8000; // evita estourar o limite de argumentos do apply/spread
  for (let i = 0; i < bytes.length; i += tamanhoBloco) {
    binario += String.fromCharCode(...bytes.subarray(i, i + tamanhoBloco));
  }
  return btoa(binario);
}

/**
 * Pede pra IA extrair os dados do PDF de uma NFS-e. Devolve null (nunca
 * lança) se a chamada falhar por qualquer motivo — quem chama tem um
 * fallback por busca de texto.
 */
export async function extrairNfseComIa(
  pdfBytes: ArrayBuffer,
  apiKey: string
): Promise<DadosExtraidosIa | null> {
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
        model: MODELO_EXTRACAO,
        max_tokens: 1024,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'document',
                source: { type: 'base64', media_type: 'application/pdf', data: arrayBufferParaBase64(pdfBytes) },
              },
              {
                type: 'text',
                text:
                  'Este PDF é uma Nota Fiscal de Serviços Eletrônica (NFS-e) brasileira, de alguma ' +
                  'prefeitura municipal — o layout varia por cidade. A empresa que RECEBE o serviço ' +
                  '(tomadora) é sempre a Barbieri Transportes S/A — não extraia os dados dela. ' +
                  'Extraia os dados do PRESTADOR de serviços (emitente da nota), que é a outra empresa.',
              },
            ],
          },
        ],
        tools: [
          {
            name: 'registrar_dados_nfse',
            description: 'Registra os dados extraídos da NFS-e',
            input_schema: {
              type: 'object',
              properties: {
                emitente_nome: {
                  type: ['string', 'null'],
                  description: 'Razão social do PRESTADOR de serviços (nunca da Barbieri Transportes)',
                },
                emitente_cnpj: {
                  type: ['string', 'null'],
                  description: 'CNPJ do prestador, só os 14 dígitos, sem pontuação',
                },
                numero: { type: ['string', 'null'], description: 'Número da nota fiscal' },
                valor: {
                  type: ['number', 'null'],
                  description:
                    'Valor total da nota em reais, ex.: 1500.00 (ponto decimal, sem separador de milhar)',
                },
                data_emissao: {
                  type: ['string', 'null'],
                  description: 'Data de emissão no formato AAAA-MM-DD',
                },
              },
              required: ['emitente_nome', 'emitente_cnpj', 'numero', 'valor', 'data_emissao'],
            },
          },
        ],
        tool_choice: { type: 'tool', name: 'registrar_dados_nfse' },
      }),
    });
  } catch (erro) {
    console.error('Falha de rede ao chamar a API da Anthropic:', erro);
    return null;
  }

  if (!resposta.ok) {
    console.error('API da Anthropic devolveu erro:', resposta.status, await resposta.text());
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
  return {
    emitente_nome: typeof dados.emitente_nome === 'string' && dados.emitente_nome.trim() ? dados.emitente_nome.trim() : null,
    emitente_cnpj:
      typeof dados.emitente_cnpj === 'string' && dados.emitente_cnpj.replace(/\D/g, '').length === 14
        ? dados.emitente_cnpj.replace(/\D/g, '')
        : null,
    numero: typeof dados.numero === 'string' && dados.numero.trim() ? dados.numero.trim() : null,
    valor: typeof dados.valor === 'number' && Number.isFinite(dados.valor) && dados.valor > 0 ? dados.valor : null,
    data_emissao: typeof dados.data_emissao === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dados.data_emissao)
      ? dados.data_emissao
      : null,
  };
}
