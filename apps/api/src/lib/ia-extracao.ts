// Extração de dados fiscais via IA (Claude) — usada quando o documento não
// tem estrutura fixa suficiente pra ler por regra (rótulo de texto -> valor).
// Reaproveitada por três casos, todos com o mesmo problema de fundo (layout
// que varia e regra fixa não escala): NFS-e em PDF fora do padrão nacional,
// NFS-e em XML (cada prefeitura tem um schema diferente) e DANFE de NF-e/CT-e
// (campos que a leitura por rótulo não bate, de emissor pra emissor). A chave
// de acesso da NF-e/CT-e NUNCA passa por IA — ela vem por regra fixa
// (posição + dígito verificador), que é estruturalmente confiável.
// COM extensão — o Node com strip-types não resolve sem ela (lição do
// testa-avisos, 08/07): o testa-classificador importa este módulo.
import { UFS_VALIDAS } from './parser-fiscal.ts';
import { ufPorCep } from './cep.ts';
import { normalizarPlaca } from './placa.ts';

const MODELO_EXTRACAO = 'claude-haiku-4-5-20251001';

// Exportado (04/08/2026): o classificador de documentos (ia-classificador.ts)
// usa a MESMA chamada — e ganhou o bloco de IMAGEM (foto/scan de boleto/OS).
export type BlocoConteudo =
  | { type: 'document'; source: { type: 'base64'; media_type: 'application/pdf'; data: string } }
  | { type: 'image'; source: { type: 'base64'; media_type: 'image/jpeg' | 'image/png'; data: string } }
  | { type: 'text'; text: string };

// Exportado: também usado pra mandar o ÁUDIO da recusa por voz pro Whisper
// (routes/publico.ts, Etapa C2).
export function arrayBufferParaBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binario = '';
  const tamanhoBloco = 0x8000; // evita estourar o limite de argumentos do apply/spread
  for (let i = 0; i < bytes.length; i += tamanhoBloco) {
    binario += String.fromCharCode(...bytes.subarray(i, i + tamanhoBloco));
  }
  return btoa(binario);
}

/**
 * Chama a IA com um schema de ferramenta forçado (tool_choice) — a resposta
 * vem sempre no formato do schema, sem texto solto pra interpretar. Nunca
 * lança: devolve null em qualquer falha (rede, HTTP, resposta sem tool_use).
 * Quem chama valida/normaliza os campos do jeito que espera.
 * Exportada (04/08/2026): o classificador de documentos reusa a MESMA chamada.
 */
export async function chamarIaComFerramenta(
  apiKey: string,
  conteudo: BlocoConteudo[],
  ferramenta: { name: string; description: string; input_schema: Record<string, unknown> }
): Promise<Record<string, unknown> | null> {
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
        messages: [{ role: 'user', content: conteudo }],
        tools: [ferramenta],
        tool_choice: { type: 'tool', name: ferramenta.name },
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
  return usoDeFerramenta.input as Record<string, unknown>;
}

// ---------- NFS-e (PDF fora do padrão nacional, ou XML municipal) ----------

export interface DadosExtraidosIa {
  emitente_nome: string | null;
  emitente_cnpj: string | null;
  numero: string | null;
  /**
   * Valor LÍQUIDO em REAIS (o que a empresa paga, após retenções) — é o valor
   * canônico da nota. O chamador converte pra centavos. Quando não há retenção,
   * é igual ao bruto.
   */
  valor: number | null;
  /**
   * Valor BRUTO em REAIS (dos serviços, antes das retenções) — só vem
   * preenchido quando é MAIOR que o líquido (ou seja, há retenção). null quando
   * não há retenção (bruto = líquido) — evita mostrar diferença onde não existe.
   */
  valor_bruto: number | null;
  data_emissao: string | null; // AAAA-MM-DD
  /** UF do PRESTADOR: da IA (validada) ou derivada do CEP pela faixa dos Correios */
  uf_emitente: string | null;
  /** Placa de veículo escrita na descrição do serviço (canônica) — null se não há */
  placa: string | null;
  /** Vencimento ESCRITO no documento (AAAA-MM-DD) — nunca calculado; null se não há */
  vencimento: string | null;
}

const FERRAMENTA_NFSE = {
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
      valor_bruto: {
        type: ['number', 'null'],
        description:
          'Valor BRUTO em reais (ponto decimal, sem separador de milhar): o valor DOS SERVIÇOS ' +
          'antes de qualquer retenção (aparece como "Valor dos Serviços", "Valor Total da NFS-e" ou ' +
          '"Valor Bruto"). ex.: 1500.00',
      },
      valor_liquido: {
        type: ['number', 'null'],
        description:
          'Valor LÍQUIDO em reais (ponto decimal): o valor A RECEBER/A PAGAR depois de descontar as ' +
          'retenções (ISS, IR/IRRF, INSS, PIS, COFINS, CSLL). Aparece como "Valor Líquido", ' +
          '"Valor Líquido da NFS-e" ou "Líquido a Receber". Se o documento NÃO tiver retenção nenhuma, ' +
          'repita o mesmo valor do bruto. ex.: 1387.50',
      },
      data_emissao: {
        type: ['string', 'null'],
        description: 'Data de emissão no formato AAAA-MM-DD',
      },
      uf_emitente: {
        type: ['string', 'null'],
        description:
          'UF (sigla de 2 letras, ex.: SC) do MUNICÍPIO do prestador — costuma aparecer como "Município Cidade - UF" no bloco do prestador',
      },
      cep_emitente: {
        type: ['string', 'null'],
        description: 'CEP do endereço do PRESTADOR (8 dígitos, ex.: 89803-604)',
      },
      placa: {
        type: ['string', 'null'],
        description:
          'Placa de veículo brasileira ESCRITA na descrição do serviço, em qualquer grafia ' +
          '("PLACA: ABC1234", "ABC-1234", "RYY1B48", "RYY-1B48"…). Devolva só a placa, ' +
          'sem hífen. Se houver mais de uma, a primeira. Se nenhuma estiver escrita, null — nunca invente.',
      },
      vencimento: {
        type: ['string', 'null'],
        description:
          'Data de VENCIMENTO do pagamento no formato AAAA-MM-DD, SOMENTE se estiver ' +
          'explicitamente escrita no documento (ex.: "Vencimento: 15/08/2026", "Venc. 15/08/26" ' +
          'na descrição do serviço ou nas observações). NUNCA calcule, deduza ou use a data de ' +
          'emissão — se nenhum vencimento estiver escrito, devolva null.',
      },
    },
    required: ['emitente_nome', 'emitente_cnpj', 'numero', 'valor_bruto', 'valor_liquido', 'data_emissao', 'uf_emitente', 'cep_emitente', 'placa', 'vencimento'],
  },
};

const PROMPT_NFSE =
  'Este documento é uma Nota Fiscal de Serviços Eletrônica (NFS-e) brasileira, de alguma ' +
  'prefeitura municipal — o layout varia por cidade. A empresa que RECEBE o serviço ' +
  '(tomadora) é sempre a Barbieri Transportes S/A — não extraia os dados dela. ' +
  'Extraia os dados do PRESTADOR de serviços (emitente da nota), que é a outra empresa. ' +
  'A Barbieri é uma transportadora: a descrição do serviço costuma citar a PLACA do ' +
  'veículo atendido (em qualquer grafia) — quando estiver escrita, registre no campo placa. ' +
  'ATENÇÃO AOS VALORES: registre SEPARADAMENTE o valor BRUTO (dos serviços, antes das retenções) ' +
  'e o valor LÍQUIDO (a pagar, depois de descontar ISS/IR/INSS/PIS/COFINS/CSLL retidos). ' +
  'Se não houver retenção, os dois são iguais. Nunca some nem calcule — apenas copie o que está escrito.';

/** Número finito e positivo, ou null. */
function numeroPositivo(x: unknown): number | null {
  return typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : null;
}

/**
 * Resolve o par (valor canônico = LÍQUIDO, valor_bruto). Regras:
 *  - o valor canônico da nota é o LÍQUIDO (o que se paga); se a IA não achou o
 *    líquido, cai pro bruto (melhor ter algo pra o admin conferir).
 *  - `valor_bruto` só é preenchido quando é MAIOR que o líquido (há retenção);
 *    igual ou ausente vira null (sem retenção — não mostra diferença).
 *  - aceita o campo legado `valor` como fallback do líquido.
 */
function valoresBrutoLiquido(dados: Record<string, unknown>): { valor: number | null; valor_bruto: number | null } {
  const bruto = numeroPositivo(dados.valor_bruto);
  const liquido = numeroPositivo(dados.valor_liquido) ?? numeroPositivo(dados.valor);
  const valor = liquido ?? bruto;
  const valor_bruto = bruto !== null && valor !== null && bruto > valor ? bruto : null;
  return { valor, valor_bruto };
}

function coagirDadosNfse(dados: Record<string, unknown>): DadosExtraidosIa {
  // UF: o que a IA disse só vale se for uma das 27 siglas; senão tenta derivar
  // do CEP do prestador pela faixa dos Correios (determinístico).
  let uf: string | null = null;
  if (typeof dados.uf_emitente === 'string' && UFS_VALIDAS.has(dados.uf_emitente.trim().toUpperCase())) {
    uf = dados.uf_emitente.trim().toUpperCase();
  }
  if (!uf && typeof dados.cep_emitente === 'string') {
    uf = ufPorCep(dados.cep_emitente);
  }

  return {
    emitente_nome:
      typeof dados.emitente_nome === 'string' && dados.emitente_nome.trim() ? dados.emitente_nome.trim() : null,
    emitente_cnpj:
      typeof dados.emitente_cnpj === 'string' && dados.emitente_cnpj.replace(/\D/g, '').length === 14
        ? dados.emitente_cnpj.replace(/\D/g, '')
        : null,
    numero: typeof dados.numero === 'string' && dados.numero.trim() ? dados.numero.trim() : null,
    ...valoresBrutoLiquido(dados),
    data_emissao:
      typeof dados.data_emissao === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dados.data_emissao)
        ? dados.data_emissao
        : null,
    uf_emitente: uf,
    // A IA só SUGERE a placa — fora do formato canônico, descarta
    placa: normalizarPlaca(typeof dados.placa === 'string' ? dados.placa : null),
    // Vencimento só vale explícito e no formato certo — nunca inventado
    vencimento:
      typeof dados.vencimento === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dados.vencimento)
        ? dados.vencimento
        : null,
  };
}

/**
 * Pede pra IA extrair os dados do PDF de uma NFS-e. Devolve null (nunca
 * lança) se a chamada falhar por qualquer motivo — quem chama tem um
 * fallback por busca de texto.
 */
export async function extrairNfseComIa(pdfBytes: ArrayBuffer, apiKey: string): Promise<DadosExtraidosIa | null> {
  const dados = await chamarIaComFerramenta(
    apiKey,
    [
      {
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: arrayBufferParaBase64(pdfBytes) },
      },
      { type: 'text', text: PROMPT_NFSE },
    ],
    FERRAMENTA_NFSE
  );
  return dados ? coagirDadosNfse(dados) : null;
}

/**
 * Mesma extração, mas a partir do TEXTO de um XML de NFS-e municipal (sem
 * schema nacional fixo — layout varia por prefeitura, então ler por regra de
 * tag não escala). Trunca o XML pra caber num prompt razoável.
 */
export async function extrairNfseTextoComIa(xmlTexto: string, apiKey: string): Promise<DadosExtraidosIa | null> {
  const dados = await chamarIaComFerramenta(
    apiKey,
    [
      {
        type: 'text',
        text: `${PROMPT_NFSE}\n\nConteúdo do XML:\n${xmlTexto.slice(0, 20_000)}`,
      },
    ],
    FERRAMENTA_NFSE
  );
  return dados ? coagirDadosNfse(dados) : null;
}

// ---------- PDF ESCANEADO (sem camada de texto) ----------
// O Claude lê o PDF como imagem (document block), então dá pra tentar extrair
// mesmo sem texto. Como não sabemos ANTES se é DANFE ou NFS-e (a detecção era
// pelo texto), uma ferramenta só cobre os dois: se a IA enxergar a chave de
// acesso (44 dígitos), o chamador valida o dígito verificador e trata como
// NF-e/CT-e; senão, os campos de NFS-e assumem.

export interface DadosExtraidosEscaneado extends DadosExtraidosIa {
  /** 44 dígitos, só se estiver LEGÍVEL no documento — o chamador confere o DV */
  chave_acesso: string | null;
  natureza_operacao: string | null;
}

const FERRAMENTA_ESCANEADO = {
  name: 'registrar_dados_documento_fiscal',
  description: 'Registra os dados extraídos de um documento fiscal escaneado',
  input_schema: {
    type: 'object',
    properties: {
      chave_acesso: {
        type: ['string', 'null'],
        description:
          'Chave de acesso de NF-e/CT-e: exatamente 44 dígitos, geralmente perto do código ' +
          'de barras, rotulada "CHAVE DE ACESSO". Transcreva com máximo cuidado, dígito a ' +
          'dígito. Se o documento não tiver (NFS-e não tem) ou estiver ilegível, null — nunca chute.',
      },
      natureza_operacao: {
        type: ['string', 'null'],
        description: 'Natureza da operação (só DANFE; null em NFS-e)',
      },
      ...FERRAMENTA_NFSE.input_schema.properties,
    },
    required: [
      'chave_acesso',
      'natureza_operacao',
      ...FERRAMENTA_NFSE.input_schema.required,
    ],
  },
};

const PROMPT_ESCANEADO =
  'Este PDF é um documento fiscal brasileiro ESCANEADO (imagem): pode ser um DANFE ' +
  '(NF-e/CT-e impressa) ou uma NFS-e municipal. Leia a imagem com atenção. ' +
  'A empresa destinatária/tomadora é sempre a Barbieri Transportes S/A — não extraia os ' +
  'dados dela; o emitente/prestador é a OUTRA empresa. A Barbieri é uma transportadora: ' +
  'quando a descrição citar a placa do veículo atendido, registre no campo placa.';

/**
 * Extrai dados de um PDF escaneado (sem camada de texto) lendo a imagem por
 * IA. Devolve null (nunca lança) em qualquer falha — o chamador cai no
 * formulário manual, como sempre.
 */
export async function extrairEscaneadoComIa(
  pdfBytes: ArrayBuffer,
  apiKey: string
): Promise<DadosExtraidosEscaneado | null> {
  const dados = await chamarIaComFerramenta(
    apiKey,
    [
      {
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: arrayBufferParaBase64(pdfBytes) },
      },
      { type: 'text', text: PROMPT_ESCANEADO },
    ],
    FERRAMENTA_ESCANEADO
  );
  if (!dados) return null;

  let chave: string | null = null;
  if (typeof dados.chave_acesso === 'string') {
    const digitos = dados.chave_acesso.replace(/\D/g, '');
    if (digitos.length === 44) chave = digitos;
  }

  return {
    ...coagirDadosNfse(dados),
    chave_acesso: chave,
    natureza_operacao:
      typeof dados.natureza_operacao === 'string' && dados.natureza_operacao.trim()
        ? dados.natureza_operacao.trim()
        : null,
  };
}

// ---------- DANFE (representação impressa de NF-e/CT-e) ----------

export interface DadosExtraidosDanfe {
  /** Valor total em REAIS (ex.: 1500.00) — o chamador converte pra centavos */
  valor: number | null;
  data_emissao: string | null; // AAAA-MM-DD
  natureza_operacao: string | null;
  emitente_nome: string | null;
}

const FERRAMENTA_DANFE = {
  name: 'registrar_dados_danfe',
  description: 'Registra os dados extraídos do DANFE (NF-e/CT-e)',
  input_schema: {
    type: 'object',
    properties: {
      valor: {
        type: ['number', 'null'],
        description: 'Valor total da nota (NF-e) ou do frete (CT-e) em reais, ex.: 1234.56',
      },
      data_emissao: {
        type: ['string', 'null'],
        description: 'Data de emissão no formato AAAA-MM-DD',
      },
      natureza_operacao: {
        type: ['string', 'null'],
        description: 'Natureza da operação (ex.: "Venda de mercadoria", "Prestação de serviço de transporte")',
      },
      emitente_nome: {
        type: ['string', 'null'],
        description: 'Razão social do emitente (quem vendeu a mercadoria ou prestou o serviço)',
      },
    },
    required: ['valor', 'data_emissao', 'natureza_operacao', 'emitente_nome'],
  },
};

/**
 * Extrai do DANFE (PDF) os campos que a leitura por rótulo de texto não
 * consegue achar de forma confiável entre emissores diferentes: valor, data
 * de emissão, natureza da operação e nome do emitente. A chave de acesso (e
 * tudo que se deriva dela: UF, CNPJ, série, número) continua vindo só por
 * regra fixa — nunca por IA.
 */
export async function extrairDanfeComIa(
  pdfBytes: ArrayBuffer,
  apiKey: string
): Promise<DadosExtraidosDanfe | null> {
  const dados = await chamarIaComFerramenta(
    apiKey,
    [
      {
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: arrayBufferParaBase64(pdfBytes) },
      },
      {
        type: 'text',
        text: 'Este PDF é um DANFE (representação impressa de NF-e ou CT-e) brasileiro.',
      },
    ],
    FERRAMENTA_DANFE
  );
  if (!dados) return null;
  return {
    valor: typeof dados.valor === 'number' && Number.isFinite(dados.valor) && dados.valor > 0 ? dados.valor : null,
    data_emissao:
      typeof dados.data_emissao === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dados.data_emissao)
        ? dados.data_emissao
        : null,
    natureza_operacao:
      typeof dados.natureza_operacao === 'string' && dados.natureza_operacao.trim()
        ? dados.natureza_operacao.trim()
        : null,
    emitente_nome:
      typeof dados.emitente_nome === 'string' && dados.emitente_nome.trim() ? dados.emitente_nome.trim() : null,
  };
}
