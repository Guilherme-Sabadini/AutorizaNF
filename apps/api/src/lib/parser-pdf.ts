// Leitura automática de PDFs fiscais (Etapa 4, extra): DANFE (representação
// impressa de NF-e/CT-e) e DANFSe (nota de serviço eletrônica nacional).
// Diferente do XML (estrutura fixa e assinada), o PDF é layout de "papel" —
// a extração aqui é MELHOR ESFORÇO: sempre editável na tela antes de salvar,
// nunca tratada como definitiva do jeito que o XML é.
import { extractText, getDocumentProxy } from 'unpdf';
import { ufDaChave, validarDvChave, buscarChaveNoTexto } from './parser-fiscal';
import { extrairNfseComIa, extrairDanfeComIa, extrairEscaneadoComIa } from './ia-extracao';
import { nomeEmitenteConfiavel } from './filtro-nfe';

// CNPJ raiz da Barbieri Transportes (8 primeiros dígitos, sem filial/DV).
// Nas NFS-e recebidas, a Barbieri é sempre a TOMADORA do serviço — então
// qualquer CNPJ do documento que não comece com esta raiz é o do PRESTADOR
// (emitente). Evita ter que localizar as seções "prestador"/"tomador" no
// texto solto do PDF, que não preserva a ordem visual do layout.
const CNPJ_RAIZ_BARBIERI = '07063949';

export interface DadosDocumentoAmplo {
  tipo: 'nfe' | 'cte' | 'nfse';
  chave_acesso: string | null;
  numero: string | null;
  serie: string | null;
  emitente_nome: string | null;
  emitente_cnpj: string | null;
  uf_emitente: string | null;
  /** Valor total (LÍQUIDO nas NFS-e) em CENTAVOS (inteiro) */
  valor: number;
  /**
   * Valor BRUTO em CENTAVOS — só NFS-e com retenção (bruto > líquido). null
   * quando não há retenção (bruto = líquido) ou não se aplica (NF-e/CT-e).
   */
  valor_bruto?: number | null;
  natureza_operacao: string | null;
  data_emissao: string | null;
  /**
   * Vencimento EXPLÍCITO escrito no documento (AAAA-MM-DD) — só NFS-e lida
   * por IA informa (quando está escrito na observação/descrição). Nunca é
   * calculado. DANFE e leitura por regra ficam null.
   */
  vencimento: string | null;
}

export type ResultadoParsePdf =
  | {
      ok: true;
      dados: DadosDocumentoAmplo;
      avisos: string[];
      /**
       * Como o PDF foi lido: 'texto' = tinha camada de texto (regra e/ou IA
       * sobre o documento); 'ocr_ia' = escaneado, sem texto — a IA leu a
       * IMAGEM. Vai pra auditoria/depuração.
       */
      origem: 'texto' | 'ocr_ia';
      /**
       * true = o nome do emitente NÃO pôde ser confirmado (a IA falhou e a rede
       * de segurança por texto não achou nada confiável). Quem cadastra sozinho
       * (robô/email) deve RECUSAR criar a nota nesse caso — nota com nome errado
       * cega o filtro de posto e contamina o cadastro do fornecedor.
       */
      nome_incerto?: boolean;
      /**
       * Texto extraído do PDF (Etapa A) — usado pra busca de placa e como
       * contexto do resumo de IA. Nunca vai pro cliente nem pro banco.
       * Ausente em PDF escaneado (origem 'ocr_ia').
       */
      texto?: string;
      /**
       * Placa sugerida pela IA (já canônica) — reforço pra quando a regex
       * sobre o texto não acha (grafia fora do padrão, ou PDF escaneado).
       */
      placa?: string | null;
    }
  | {
      ok: false;
      erro: string;
      /**
       * true = havia chave de IA configurada e a leitura falhou COM a IA
       * indisponível/errando no meio. Quem cadastra sozinho deve tratar como
       * "tente de novo depois" (aguardando), NUNCA como "não é nota" — carimbar
       * definitivo durante uma pane de IA queima documento legítimo pra sempre
       * (a lição dos 81 documentos do classificador).
       */
      ia_falhou?: boolean;
    };

/**
 * Só o texto do PDF (Etapa A) — usado em background pra buscar placa e montar
 * o resumo de IA de NFS-e (cujo cadastro não re-parseia o arquivo). Devolve
 * null se o PDF não tiver camada de texto (escaneado) ou não puder ser lido.
 */
export async function extrairTextoPdf(bytes: ArrayBuffer): Promise<string | null> {
  try {
    // Cópia pro pdf.js (ver comentário em analisarPdfFiscal): ele detacha o
    // buffer recebido, e quem chama pode precisar de `bytes` intacto depois.
    const pdf = await getDocumentProxy(new Uint8Array(bytes.slice(0)));
    const extraido = await extractText(pdf, { mergePages: true });
    const texto = extraido.text;
    return texto && texto.trim().length >= 20 ? texto : null;
  } catch {
    return null;
  }
}

// ---- Helpers de texto ----

/** "1.500,00" -> 150000 centavos. */
function paraCentavosBr(valorTexto: string): number | null {
  const normalizado = valorTexto.replace(/\./g, '').replace(',', '.');
  const numero = Number(normalizado);
  if (!Number.isFinite(numero) || numero < 0) return null;
  return Math.round(numero * 100);
}

/** "15/06/2026" -> "2026-06-15" (formato aceito pelo restante do sistema). */
function dataBrParaIso(dataTexto: string): string | null {
  const m = dataTexto.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  const [, dia, mes, ano] = m;
  return `${ano}-${mes}-${dia}`;
}

function primeiroGrupo(regex: RegExp, texto: string): string | null {
  const m = texto.match(regex);
  return m ? m[1].trim() : null;
}

// Sufixos comuns de razão social — usados como "âncora final" pra reconhecer
// um nome de empresa dentro do texto solto do PDF. Exige que o nome comece
// com letra (evita capturar números de CEP/endereço que ficam pelo caminho)
// e aceita maiúsculas/minúsculas (o nome às vezes vem em caixa mista, diferente
// dos rótulos do formulário que são todo em maiúsculas).
const REGEX_NOME_EMPRESA =
  /([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9 ,.\-/&]{3,70}?(?:LTDA(?:\s*-\s*(?:ME|EPP))?|EIRELI|S\/A|S\.A\.|\bSA\b|\bME\b|\bEPP\b))/gi;

/** Primeiro nome de empresa reconhecido dentro de uma janela de texto. */
function primeiroNomeEmpresa(janela: string): string | null {
  const m = janela.match(REGEX_NOME_EMPRESA);
  return m && m.length > 0 ? m[0].trim() : null;
}

/** Último nome de empresa reconhecido dentro de uma janela de texto. */
function ultimoNomeEmpresa(janela: string): string | null {
  const m = [...janela.matchAll(REGEX_NOME_EMPRESA)];
  return m.length > 0 ? m[m.length - 1][0].trim() : null;
}

// Palavras que costumam vir logo depois da natureza da operação no DANFE —
// usadas como "parada" pra não capturar o rótulo seguinte junto do valor.
const PARADAS_NATUREZA =
  '(?:PROTOCOLO|INSCRIÇÃO|CNPJ|DESTINAT|CÁLCULO|CHAVE|DANFE|DOCUMENTO)';

// ---- DANFE de NF-e/CT-e (a chave de acesso já entrega a maior parte) ----

async function parseDanfeNfe(
  texto: string,
  bytes: ArrayBuffer,
  chaveInfo: { chave: string; dvOk: boolean },
  apiKeyAnthropic?: string
): Promise<ResultadoParsePdf> {
  const chave = chaveInfo.chave;

  const avisos: string[] = [
    'Dados lidos automaticamente do PDF (DANFE) — confira antes de salvar.',
  ];
  if (!chaveInfo.dvOk) {
    avisos.push('Dígito verificador da chave inválido — confira se o arquivo está correto');
  }

  const modelo = chave.slice(20, 22);
  let tipo: 'nfe' | 'cte';
  if (modelo === '55') tipo = 'nfe';
  else if (modelo === '57') tipo = 'cte';
  else return { ok: false, erro: 'O PDF não parece ser um DANFE de NF-e ou CT-e (modelo desconhecido).' };

  const cnpjEmitente = chave.slice(6, 20);
  const serie = chave.slice(22, 25).replace(/^0+(?=\d)/, '');
  const numero = chave.slice(25, 34).replace(/^0+(?=\d)/, '');
  const ufEmitente = ufDaChave(chave);
  if (!ufEmitente) avisos.push('UF do emitente não identificada pela chave — escolha o gestor manualmente');

  // valor/data/natureza/nome: a IA lê o PDF pelo significado — é o caminho
  // principal, porque DANFEs de emissores diferentes usam rótulos/posições
  // bem variados e a busca por rótulo fixo erra (ou pega o valor errado) em
  // muitos layouts. A regex por rótulo fica só como REDE DE SEGURANÇA, pro
  // caso de a IA estar indisponível (sem ANTHROPIC_API_KEY) ou falhar.
  // A chave de acesso e tudo que se deriva dela (tipo, CNPJ, UF, série,
  // número) NUNCA passam por IA — vêm só de regra fixa, que é infalível.
  let valor: number | null = null;
  let dataEmissao: string | null = null;
  let natureza: string | null = null;
  let emitenteNome: string | null = null;
  let veioDaIa = false;

  if (apiKeyAnthropic) {
    const viaIa = await extrairDanfeComIa(bytes, apiKeyAnthropic);
    if (viaIa) {
      veioDaIa = true;
      if (viaIa.valor !== null) valor = Math.round(viaIa.valor * 100);
      dataEmissao = viaIa.data_emissao;
      natureza = viaIa.natureza_operacao;
      // Até o que a IA devolve passa pela peneira: já veio rótulo de formulário
      // ("NOME / RAZÃO SOCIAL") em resposta de IA.
      emitenteNome = nomeEmitenteConfiavel(viaIa.emitente_nome) ? viaIa.emitente_nome : null;
    }
  }

  // Rede de segurança por rótulo: completa só o que a IA não trouxe (ou tudo,
  // quando não há IA disponível).
  if (valor === null) {
    const valorTexto =
      primeiroGrupo(/VALOR TOTAL DA NOTA\s+([\d.,]+)/i, texto) ??
      primeiroGrupo(/Valor Total:\s*([\d.,]+)/i, texto);
    if (valorTexto) valor = paraCentavosBr(valorTexto);
  }
  if (!dataEmissao) {
    const dataTexto =
      primeiroGrupo(/DATA DA EMISSÃO\s+(\d{2}\/\d{2}\/\d{4})/i, texto) ??
      primeiroGrupo(/Emissão:\s*(\d{2}\/\d{2}\/\d{4})/i, texto);
    if (dataTexto) dataEmissao = dataBrParaIso(dataTexto);
  }
  if (!natureza) {
    natureza = primeiroGrupo(
      new RegExp(`NATUREZA DA OPERAÇÃO\\s+([A-ZÀ-Ü0-9 \\-/]{3,60}?)\\s+${PARADAS_NATUREZA}`, 'i'),
      texto
    );
  }
  if (!emitenteNome) {
    // Nome perto do CNPJ que veio da chave (papel timbrado mostra os dois lados)
    const cnpjFormatado = cnpjEmitente.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
    const idxCnpj = texto.indexOf(cnpjFormatado);
    if (idxCnpj !== -1) {
      const depois = texto.slice(idxCnpj, idxCnpj + 300);
      const antes = texto.slice(Math.max(0, idxCnpj - 150), idxCnpj);
      // A PENEIRA (08/08/2026) vale POR CANDIDATO: esta rede de segurança pega
      // o texto ao redor do CNPJ, e no PDF isso é tanto o nome quanto o
      // endereço, o cabeçalho do DANFE ou o bloco do destinatário. Um candidato
      // reprovado NÃO mata o outro (o de "depois" pode ser o destinatário e o
      // de "antes" o nome certo — visto no e2e). Nenhum confiável → NULO, que
      // o sistema sabe tratar; nome errado não.
      emitenteNome =
        [primeiroNomeEmpresa(depois), ultimoNomeEmpresa(antes)].find((c) =>
          nomeEmitenteConfiavel(c)
        ) ?? null;
    }
  }

  if (veioDaIa) {
    avisos.push('Dados lidos por IA a partir do PDF — confira antes de salvar.');
  }
  if (valor === null) {
    return { ok: false, erro: 'Não foi possível encontrar o valor total da nota no PDF.' };
  }
  if (!dataEmissao) avisos.push('Data de emissão não identificada — confira manualmente');
  if (!emitenteNome) {
    avisos.push('Não foi possível confirmar o nome do emitente automaticamente — confira antes de salvar');
  }

  return {
    ok: true,
    avisos,
    origem: 'texto',
    nome_incerto: !emitenteNome,
    dados: {
      tipo,
      chave_acesso: chave,
      numero: numero || null,
      serie: serie || null,
      emitente_nome: emitenteNome,
      emitente_cnpj: cnpjEmitente,
      uf_emitente: ufEmitente,
      valor,
      natureza_operacao: natureza,
      data_emissao: dataEmissao,
      vencimento: null,
    },
  };
}

// ---- DANFSe (NFS-e nacional) ----

function parseDanfse(texto: string): ResultadoParsePdf {
  // CNPJ do prestador (emitente): primeiro CNPJ que NÃO é o da Barbieri
  // (tomadora do serviço).
  const candidatosCnpj = [...texto.matchAll(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g)].map((m) => m[0]);
  const cnpjPrestador = candidatosCnpj.find(
    (c) => !c.replace(/\D/g, '').startsWith(CNPJ_RAIZ_BARBIERI)
  );
  if (!cnpjPrestador) {
    return { ok: false, erro: 'Não foi possível identificar o CNPJ do prestador no PDF.' };
  }

  // Valor: usamos o VALOR LÍQUIDO da NFS-e (o que efetivamente se paga ao
  // prestador, já descontadas as retenções federais — PIS/COFINS/CSRF etc.).
  // Se não houver líquido no layout, cai pro valor do serviço (bruto).
  const valorLiquidoTexto = primeiroGrupo(
    /Valor L[íi]quido da NFS-?e\s+R\$?\s*([\d.,]+)/i,
    texto
  );
  const valorBrutoTexto =
    primeiroGrupo(/VALOR TOTAL DA NFS-?E\s+Valor do Servi[çc]o\s+R\$?\s*([\d.,]+)/i, texto) ??
    primeiroGrupo(/Valor do Servi[çc]o\s+R\$?\s*([\d.,]+)/i, texto) ??
    primeiroGrupo(/VALOR TOTAL DA NOTA\s*=?\s*R?\$?\s*([\d.,]+)/i, texto);
  const valorTexto = valorLiquidoTexto ?? valorBrutoTexto;
  if (!valorTexto) {
    return { ok: false, erro: 'Não foi possível encontrar o valor da nota no PDF.' };
  }
  const valor = paraCentavosBr(valorTexto);
  if (valor === null) {
    return { ok: false, erro: 'O valor encontrado no PDF não pôde ser lido.' };
  }

  const avisos: string[] = [
    'Dados lidos automaticamente do PDF (NFS-e) — confira antes de salvar.',
  ];
  if (valorLiquidoTexto) {
    avisos.push('Valor = líquido da NFS-e (já com as retenções descontadas).');
  }

  // Número: padrão nacional "Número da NFS-e 20643"; antigos "NÚMERO NOTA ...".
  const numero =
    primeiroGrupo(/N[úu]mero da NFS-?e\s+([\d.]{1,25})/i, texto) ??
    primeiroGrupo(/N[ÚU]MERO\s+NOTA\s+([\d.]{5,25})/i, texto);
  if (!numero) avisos.push('Número da nota não identificado — confira manualmente');

  // Data de emissão: padrão nacional "Data e Hora da emissão da NFS-e DD/MM/AAAA".
  const dataTexto =
    primeiroGrupo(/Data e Hora da emiss[ãa]o da NFS-?e\s+(\d{2}\/\d{2}\/\d{4})/i, texto) ??
    primeiroGrupo(/emitido em\s+(\d{2}\/\d{2}\/\d{4})/i, texto) ??
    primeiroGrupo(/DATA E HORA DA EMISS[ÃA]O\s+(\d{2}\/\d{2}\/\d{4})/i, texto);
  const dataEmissao = dataTexto ? dataBrParaIso(dataTexto) : null;
  if (!dataEmissao) avisos.push('Data de emissão não identificada — confira manualmente');

  // Nome do prestador: no padrão nacional vem em "Nome / Nome Empresarial
  // <NOME> E-mail", dentro do bloco do prestador (antes do "TOMADOR"). Recorta
  // esse bloco pra não capturar o nome do tomador (Barbieri).
  const idxTomador = texto.search(/TOMADOR DO SERVI[ÇC]O/i);
  const blocoPrestador = idxTomador !== -1 ? texto.slice(0, idxTomador) : texto;
  let emitenteNome =
    primeiroGrupo(/Nome\s*\/\s*Nome Empresarial\s+(.+?)\s+E-?mail/i, blocoPrestador) ??
    primeiroGrupo(/Nome Empresarial\s+(.+?)\s+E-?mail/i, blocoPrestador);
  if (emitenteNome) {
    // limpa espaços repetidos
    emitenteNome = emitenteNome.replace(/\s{2,}/g, ' ').trim() || null;
  }
  if (!emitenteNome) {
    // fallback: nome de empresa perto do CNPJ do prestador
    const idxCnpj = texto.indexOf(cnpjPrestador);
    if (idxCnpj !== -1) {
      emitenteNome = primeiroNomeEmpresa(texto.slice(idxCnpj, idxCnpj + 250));
    }
  }
  // Peneira do incidente de 08/08: nome que cheira a lixo NÃO é gravado.
  if (emitenteNome && !nomeEmitenteConfiavel(emitenteNome)) emitenteNome = null;
  if (!emitenteNome) {
    avisos.push('Não foi possível confirmar o nome do prestador automaticamente — confira antes de salvar');
  }

  // UF do prestador (bônus): "Município <cidade> - UF" dentro do bloco do prestador.
  const ufPrestador = primeiroGrupo(
    /Munic[íi]pio\s+.+?\s*-\s*([A-Z]{2})\b/,
    blocoPrestador
  );

  return {
    ok: true,
    avisos,
    origem: 'texto',
    dados: {
      tipo: 'nfse',
      chave_acesso: null,
      numero,
      serie: null,
      emitente_nome: emitenteNome,
      emitente_cnpj: cnpjPrestador.replace(/\D/g, ''),
      uf_emitente: ufPrestador,
      valor,
      natureza_operacao: null,
      data_emissao: dataEmissao,
      vencimento: null,
    },
  };
}

/** Converte o resultado da IA pro formato comum de resultado de parse. */
function resultadoDaIa(dados: NonNullable<Awaited<ReturnType<typeof extrairNfseComIa>>>): ResultadoParsePdf | null {
  if (dados.valor === null) return null; // valor é essencial — sem ele não vale a pena usar
  // Peneira do incidente de 08/08: nem a IA escapa — já veio rótulo de
  // formulário como "nome" em resposta dela.
  if (dados.emitente_nome && !nomeEmitenteConfiavel(dados.emitente_nome)) dados.emitente_nome = null;
  const avisos = ['Dados lidos por IA a partir do PDF (NFS-e) — confira antes de salvar.'];
  if (!dados.emitente_nome) avisos.push('Nome do prestador não identificado — confira manualmente');
  if (!dados.numero) avisos.push('Número da nota não identificado — confira manualmente');
  if (!dados.data_emissao) avisos.push('Data de emissão não identificada — confira manualmente');

  return {
    ok: true,
    avisos,
    origem: 'texto',
    dados: {
      tipo: 'nfse',
      chave_acesso: null,
      numero: dados.numero,
      serie: null,
      emitente_nome: dados.emitente_nome,
      emitente_cnpj: dados.emitente_cnpj,
      // UF do prestador: a IA informa (validada) ou é derivada do CEP
      uf_emitente: dados.uf_emitente,
      valor: Math.round(dados.valor * 100),
      valor_bruto: dados.valor_bruto !== null ? Math.round(dados.valor_bruto * 100) : null,
      natureza_operacao: null,
      data_emissao: dados.data_emissao,
      // Vencimento explícito escrito no documento (Fase 1) — a IA só informa
      // quando está literalmente escrito; nunca calcula.
      vencimento: dados.vencimento,
    },
    placa: dados.placa,
  };
}

// ---- Leitura COMPLETA por IA (a IA lê o documento por conta própria) ----
// Usada em dois momentos: (a) PDF escaneado, sem camada de texto (origem
// 'ocr_ia'); (b) REDE DE SEGURANÇA de qualquer PDF com texto em que o caminho
// padrão falhou — chave não localizada/incompleta, modelo estranho, valor não
// achado, documento não reconhecido (origem 'texto'). A regra do produto é:
// documento legível NUNCA volta como "não lida" — no pior caso os dados vêm
// todos da IA, com aviso claro pra conferir antes de salvar.

async function lerDocumentoInteiroComIa(
  bytes: ArrayBuffer,
  apiKeyAnthropic: string,
  origem: 'texto' | 'ocr_ia'
): Promise<ResultadoParsePdf> {
  const viaIa = await extrairEscaneadoComIa(bytes, apiKeyAnthropic);
  if (!viaIa) {
    return {
      ok: false,
      ia_falhou: true,
      erro:
        origem === 'ocr_ia'
          ? 'O PDF é uma imagem escaneada e a leitura por IA falhou — preencha os dados manualmente.'
          : 'A leitura do PDF falhou (inclusive por IA) — preencha os dados manualmente.',
    };
  }

  const rotuloOrigem =
    origem === 'ocr_ia' ? 'PDF escaneado lido por IA' : 'PDF lido integralmente por IA';

  // Peneira do incidente de 08/08: nome que cheira a lixo NÃO é gravado.
  if (viaIa.emitente_nome && !nomeEmitenteConfiavel(viaIa.emitente_nome)) viaIa.emitente_nome = null;

  // Se a IA enxergou uma chave de acesso E o dígito verificador confere, dá
  // pra tratar como NF-e/CT-e: tipo/CNPJ/UF/série/número saem da CHAVE (regra
  // fixa) — a IA só transcreveu os 44 dígitos, e o DV pega transcrição errada.
  // Sem chave válida, cai pro caminho de NFS-e (todos os campos editáveis).
  if (viaIa.chave_acesso && validarDvChave(viaIa.chave_acesso)) {
    const chave = viaIa.chave_acesso;
    const modelo = chave.slice(20, 22);
    if (modelo === '55' || modelo === '57') {
      if (viaIa.valor === null) {
        return {
          ok: false,
          erro: 'Não foi possível ler o valor da nota no PDF — preencha os dados manualmente.',
        };
      }
      const avisos = [
        `${rotuloOrigem} (inclusive a chave de acesso) — confira TODOS os dados antes de salvar.`,
      ];
      const ufEmitente = ufDaChave(chave);
      if (!ufEmitente) avisos.push('UF do emitente não identificada pela chave — escolha o gestor manualmente');
      return {
        ok: true,
        avisos,
        origem,
        placa: viaIa.placa,
        dados: {
          tipo: modelo === '55' ? 'nfe' : 'cte',
          chave_acesso: chave,
          numero: chave.slice(25, 34).replace(/^0+(?=\d)/, '') || null,
          serie: chave.slice(22, 25).replace(/^0+(?=\d)/, '') || null,
          emitente_nome: viaIa.emitente_nome,
          emitente_cnpj: chave.slice(6, 20),
          uf_emitente: ufEmitente,
          valor: Math.round(viaIa.valor * 100),
          natureza_operacao: viaIa.natureza_operacao,
          data_emissao: viaIa.data_emissao,
          vencimento: null,
        },
      };
    }
  }

  // Sem chave legível/válida: trata como NFS-e (o valor é o mínimo essencial)
  if (viaIa.valor === null) {
    return {
      ok: false,
      erro: 'Não foi possível ler o valor da nota no PDF — preencha os dados manualmente.',
    };
  }
  const avisos = [
    `${rotuloOrigem} (sem chave de acesso legível) — confira TODOS os dados antes de salvar.`,
  ];
  if (!viaIa.emitente_nome) avisos.push('Nome do prestador não identificado — confira manualmente');
  if (!viaIa.numero) avisos.push('Número da nota não identificado — confira manualmente');
  if (!viaIa.data_emissao) avisos.push('Data de emissão não identificada — confira manualmente');
  return {
    ok: true,
    avisos,
    origem,
    placa: viaIa.placa,
    dados: {
      tipo: 'nfse',
      chave_acesso: null,
      numero: viaIa.numero,
      serie: null,
      emitente_nome: viaIa.emitente_nome,
      emitente_cnpj: viaIa.emitente_cnpj,
      uf_emitente: viaIa.uf_emitente,
      valor: Math.round(viaIa.valor * 100),
      valor_bruto: viaIa.valor_bruto !== null ? Math.round(viaIa.valor_bruto * 100) : null,
      natureza_operacao: null,
      data_emissao: viaIa.data_emissao,
      vencimento: viaIa.vencimento,
    },
  };
}

// ---- Ponto de entrada ----

export async function analisarPdfFiscal(
  bytes: ArrayBuffer,
  apiKeyAnthropic?: string,
  opcoes?: {
    /**
     * MODO ECONÔMICO (freio de custo 10/08): garante NO MÁXIMO 1 chamada de
     * IA por documento — o ramo NFS-e usa direto a ferramenta AMPLA (que
     * também tenta chave de acesso) em vez de tentar duas ferramentas, e o
     * DANFE que falha NÃO re-tenta. Usado pelos cadastros AUTOMÁTICOS
     * (email/cron); o preview da UI mantém o comportamento cheio ("documento
     * legível nunca volta não-lida"), onde o admin está olhando e o cache já
     * corta repetição.
     */
    economico?: boolean;
  }
): Promise<ResultadoParsePdf> {
  const economico = opcoes?.economico === true;
  let texto: string;
  try {
    // pdf.js DESTACA (detach) o ArrayBuffer que recebe — depois disso o mesmo
    // buffer não pode mais ser lido (base64 pra IA, hash, R2). Passamos uma
    // CÓPIA pro pdf.js e preservamos `bytes` intacto pro resto do fluxo.
    const pdf = await getDocumentProxy(new Uint8Array(bytes.slice(0)));
    const extraido = await extractText(pdf, { mergePages: true });
    texto = extraido.text;
  } catch {
    return { ok: false, erro: 'Não foi possível ler o conteúdo do PDF.' };
  }

  if (!texto || texto.trim().length < 20) {
    // Sem camada de texto (escaneado): a IA lê a imagem — antes isso era
    // recusado na hora, agora só recusa se a IA estiver indisponível/falhar.
    if (apiKeyAnthropic) {
      return lerDocumentoInteiroComIa(bytes, apiKeyAnthropic, 'ocr_ia');
    }
    return { ok: false, erro: 'O PDF parece estar vazio ou é uma imagem escaneada (sem texto).' };
  }

  // NFS-e primeiro (a DANFSe também contém "NFS-e"; se não checasse antes,
  // poderia cair no ramo de NF-e por engano). A IA lê o PDF pelo significado —
  // é o caminho PRINCIPAL, porque cada prefeitura tem um layout diferente e a
  // regra fixa (parseDanfse, só o padrão nacional) erra na maioria dos
  // municipais. A leitura por regra fica de REDE DE SEGURANÇA, pro caso de a
  // IA estar indisponível ou falhar.
  const ehNfse = /NFS-?e|DANFSe|NOTA FISCAL DE SERVI/i.test(texto);
  if (ehNfse) {
    // MODO ECONÔMICO: regra primeiro (grátis); se falhar, UMA chamada com a
    // ferramenta AMPLA (que também tenta chave de acesso) e acabou.
    if (economico) {
      const viaTexto = parseDanfse(texto);
      if (viaTexto.ok) return { ...viaTexto, texto };
      if (apiKeyAnthropic) {
        const total = await lerDocumentoInteiroComIa(bytes, apiKeyAnthropic, 'texto');
        if (total.ok) return { ...total, texto };
        return { ...total, ia_falhou: true };
      }
      return viaTexto;
    }
    if (apiKeyAnthropic) {
      const viaIa = await extrairNfseComIa(bytes, apiKeyAnthropic);
      const resultadoIa = viaIa ? resultadoDaIa(viaIa) : null;
      if (resultadoIa?.ok) return { ...resultadoIa, texto };
    }
    const viaTexto = parseDanfse(texto);
    if (viaTexto.ok) return { ...viaTexto, texto };
    // Última cartada: leitura completa por IA (ferramenta mais ampla, que
    // também tenta chave de acesso) — documento legível não volta "não lida".
    if (apiKeyAnthropic) {
      const total = await lerDocumentoInteiroComIa(bytes, apiKeyAnthropic, 'texto');
      if (total.ok) return { ...total, texto };
    }
    // erro → form manual. Se HAVIA IA e ela falhou no meio, sinaliza pra quem
    // cadastra sozinho não carimbar "não é nota" durante a pane.
    return !viaTexto.ok && apiKeyAnthropic ? { ...viaTexto, ia_falhou: true } : viaTexto;
  }

  // DANFE de NF-e/CT-e: a chave de acesso vem por regra fixa (busca robusta:
  // rótulo E varredura do texto inteiro, com dígito verificador) e o resto do
  // documento pela IA — ver parseDanfeNfe. Documento com chave VÁLIDA entra
  // aqui mesmo sem o rótulo "CHAVE DE ACESSO" no texto.
  const chaveInfo = buscarChaveNoTexto(texto);
  const pareceDanfe =
    (chaveInfo?.dvOk ?? false) ||
    (/CHAVE\s+DE\s+ACESSO/i.test(texto) && /DANFE|NF-?e|CT-?e/i.test(texto));
  if (pareceDanfe && chaveInfo) {
    const resultado = await parseDanfeNfe(texto, bytes, chaveInfo, apiKeyAnthropic);
    if (resultado.ok) return { ...resultado, texto };
    // Caminho padrão falhou (modelo estranho, valor não achado…) → a IA lê o
    // documento por conta própria em vez de devolver erro. No modo econômico
    // a 2ª tentativa NÃO existe — parseDanfeNfe já gastou a chamada única.
    if (apiKeyAnthropic && !economico) {
      const total = await lerDocumentoInteiroComIa(bytes, apiKeyAnthropic, 'texto');
      if (total.ok) return { ...total, texto };
    }
    return !resultado.ok && apiKeyAnthropic ? { ...resultado, ia_falhou: true } : resultado;
  }

  // Documento não reconhecido pelos padrões (sem chave, sem marcadores de
  // NFS-e/DANFE): a IA lê por conta própria — NUNCA "não lida" de cara.
  if (apiKeyAnthropic) {
    const total = await lerDocumentoInteiroComIa(bytes, apiKeyAnthropic, 'texto');
    if (total.ok) return { ...total, texto };
  }
  return {
    ok: false,
    ia_falhou: !!apiKeyAnthropic,
    erro: 'Não foi possível reconhecer o tipo do documento neste PDF — preencha os dados manualmente.',
  };
}
