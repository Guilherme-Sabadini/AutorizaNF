// Leitura automática de PDFs fiscais (Etapa 4, extra): DANFE (representação
// impressa de NF-e/CT-e) e DANFSe (nota de serviço eletrônica nacional).
// Diferente do XML (estrutura fixa e assinada), o PDF é layout de "papel" —
// a extração aqui é MELHOR ESFORÇO: sempre editável na tela antes de salvar,
// nunca tratada como definitiva do jeito que o XML é.
import { extractText, getDocumentProxy } from 'unpdf';
import { ufDaChave, validarDvChave } from './parser-fiscal';
import { extrairNfseComIa } from './ia-extracao';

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
  /** Valor total em CENTAVOS (inteiro) */
  valor: number;
  natureza_operacao: string | null;
  data_emissao: string | null;
}

export type ResultadoParsePdf =
  | { ok: true; dados: DadosDocumentoAmplo; avisos: string[] }
  | { ok: false; erro: string };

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

function parseDanfeNfe(texto: string): ResultadoParsePdf {
  const idxChave = texto.indexOf('CHAVE DE ACESSO');
  if (idxChave === -1) {
    return { ok: false, erro: 'Não foi possível localizar a chave de acesso no PDF.' };
  }
  const janela = texto.slice(idxChave, idxChave + 250);
  const chave = janela.replace(/\D/g, '').slice(0, 44);
  if (chave.length !== 44) {
    return { ok: false, erro: 'A chave de acesso encontrada no PDF está incompleta.' };
  }

  const avisos: string[] = [
    'Dados lidos automaticamente do PDF (DANFE) — confira antes de salvar.',
  ];
  if (!validarDvChave(chave)) {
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

  const valorTexto =
    primeiroGrupo(/VALOR TOTAL DA NOTA\s+([\d.,]+)/i, texto) ??
    primeiroGrupo(/Valor Total:\s*([\d.,]+)/i, texto);
  if (!valorTexto) {
    return { ok: false, erro: 'Não foi possível encontrar o valor total da nota no PDF.' };
  }
  const valor = paraCentavosBr(valorTexto);
  if (valor === null) {
    return { ok: false, erro: 'O valor total encontrado no PDF não pôde ser lido.' };
  }

  const dataTexto =
    primeiroGrupo(/DATA DA EMISSÃO\s+(\d{2}\/\d{2}\/\d{4})/i, texto) ??
    primeiroGrupo(/Emissão:\s*(\d{2}\/\d{2}\/\d{4})/i, texto);
  const dataEmissao = dataTexto ? dataBrParaIso(dataTexto) : null;
  if (!dataEmissao) avisos.push('Data de emissão não identificada — confira manualmente');

  const natureza = primeiroGrupo(
    new RegExp(`NATUREZA DA OPERAÇÃO\\s+([A-ZÀ-Ü0-9 \\-/]{3,60}?)\\s+${PARADAS_NATUREZA}`, 'i'),
    texto
  );

  // Nome do emitente: busca uma linha com sufixo de razão social (LTDA, ME,
  // EIRELI, S/A...) perto do CNPJ que veio da chave — melhor esforço. Alguns
  // DANFEs mostram o nome LOGO DEPOIS do CNPJ do emitente (bloco de endereço
  // no estilo "papel timbrado"), então procuramos os dois lados.
  const cnpjFormatado = cnpjEmitente.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  const idxCnpj = texto.indexOf(cnpjFormatado);
  let emitenteNome: string | null = null;
  if (idxCnpj !== -1) {
    const depois = texto.slice(idxCnpj, idxCnpj + 300);
    const antes = texto.slice(Math.max(0, idxCnpj - 150), idxCnpj);
    emitenteNome = primeiroNomeEmpresa(depois) ?? ultimoNomeEmpresa(antes);
  }
  if (!emitenteNome) {
    avisos.push('Não foi possível confirmar o nome do emitente automaticamente — confira antes de salvar');
  }

  return {
    ok: true,
    avisos,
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
    },
  };
}

// ---- DANFSe (NFS-e nacional) ----

function parseDanfse(texto: string): ResultadoParsePdf {
  const candidatosCnpj = [...texto.matchAll(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g)].map((m) => m[0]);
  const cnpjPrestador = candidatosCnpj.find(
    (c) => !c.replace(/\D/g, '').startsWith(CNPJ_RAIZ_BARBIERI)
  );
  if (!cnpjPrestador) {
    return { ok: false, erro: 'Não foi possível identificar o CNPJ do prestador no PDF.' };
  }

  const valorTexto = primeiroGrupo(/VALOR TOTAL DA NOTA\s*=?\s*([\d.,]+)/i, texto);
  if (!valorTexto) {
    return { ok: false, erro: 'Não foi possível encontrar o valor total da nota no PDF.' };
  }
  const valor = paraCentavosBr(valorTexto);
  if (valor === null) {
    return { ok: false, erro: 'O valor total encontrado no PDF não pôde ser lido.' };
  }

  const avisos: string[] = [
    'Dados lidos automaticamente do PDF (NFS-e) — confira antes de salvar.',
  ];

  const numero = primeiroGrupo(/N[ÚU]MERO\s+NOTA\s+([\d.]{5,25})/i, texto);
  if (!numero) avisos.push('Número da nota não identificado — confira manualmente');

  const dataTexto =
    primeiroGrupo(/emitido em\s+(\d{2}\/\d{2}\/\d{4})/i, texto) ??
    primeiroGrupo(/DATA E HORA DA EMISSÃO\s+(\d{2}\/\d{2}\/\d{4})/i, texto);
  const dataEmissao = dataTexto ? dataBrParaIso(dataTexto) : null;
  if (!dataEmissao) avisos.push('Data de emissão não identificada — confira manualmente');

  // Nome do prestador: o texto solto do PDF junta rótulos de tabela (ex.:
  // "INSCRIÇÃO MUNICIPAL PRESTADOR DE SERVIÇOS") bem antes do nome de
  // verdade — por isso recortamos a partir do rótulo "PRESTADOR DE
  // SERVIÇOS" (quando presente) antes de procurar o nome, senão a busca
  // pega o rótulo junto.
  const idxCnpj = texto.indexOf(cnpjPrestador);
  const idxRotuloPrestador = texto.lastIndexOf('PRESTADOR DE SERVIÇOS', idxCnpj);
  const inicioJanela =
    idxRotuloPrestador !== -1
      ? idxRotuloPrestador + 'PRESTADOR DE SERVIÇOS'.length
      : Math.max(0, idxCnpj - 100);
  const janelaNome = texto.slice(inicioJanela, idxCnpj);
  const emitenteNome = primeiroNomeEmpresa(janelaNome);
  if (!emitenteNome) {
    avisos.push('Não foi possível confirmar o nome do prestador automaticamente — confira antes de salvar');
  }

  return {
    ok: true,
    avisos,
    dados: {
      tipo: 'nfse',
      chave_acesso: null,
      numero,
      serie: null,
      emitente_nome: emitenteNome,
      emitente_cnpj: cnpjPrestador.replace(/\D/g, ''),
      uf_emitente: null, // NFS-e: gestor continua sendo escolhido manualmente
      valor,
      natureza_operacao: null,
      data_emissao: dataEmissao,
    },
  };
}

/** Converte o resultado da IA pro formato comum de resultado de parse. */
function resultadoDaIa(dados: NonNullable<Awaited<ReturnType<typeof extrairNfseComIa>>>): ResultadoParsePdf | null {
  if (dados.valor === null) return null; // valor é essencial — sem ele não vale a pena usar
  const avisos = ['Dados lidos automaticamente por IA (layout de NFS-e não reconhecido pelos padrões comuns) — confira antes de salvar.'];
  if (!dados.emitente_nome) avisos.push('Nome do prestador não identificado — confira manualmente');
  if (!dados.numero) avisos.push('Número da nota não identificado — confira manualmente');
  if (!dados.data_emissao) avisos.push('Data de emissão não identificada — confira manualmente');

  return {
    ok: true,
    avisos,
    dados: {
      tipo: 'nfse',
      chave_acesso: null,
      numero: dados.numero,
      serie: null,
      emitente_nome: dados.emitente_nome,
      emitente_cnpj: dados.emitente_cnpj,
      uf_emitente: null,
      valor: Math.round(dados.valor * 100),
      natureza_operacao: null,
      data_emissao: dados.data_emissao,
    },
  };
}

// ---- Ponto de entrada ----

export async function analisarPdfFiscal(
  bytes: ArrayBuffer,
  apiKeyAnthropic?: string
): Promise<ResultadoParsePdf> {
  let texto: string;
  try {
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    const extraido = await extractText(pdf, { mergePages: true });
    texto = extraido.text;
  } catch {
    return { ok: false, erro: 'Não foi possível ler o conteúdo do PDF.' };
  }

  if (!texto || texto.trim().length < 20) {
    return { ok: false, erro: 'O PDF parece estar vazio ou é uma imagem escaneada (sem texto).' };
  }

  // DANFE de NF-e/CT-e: a chave de acesso é padrão NACIONAL (SEFAZ) — sempre
  // no mesmo formato não importa a empresa/estado, então esse caminho é
  // confiável por regra fixa, sem precisar de IA.
  const pareceDanfe = texto.includes('CHAVE DE ACESSO') && /DANFE|NF-e|CT-e/i.test(texto);
  if (pareceDanfe) return parseDanfeNfe(texto);

  // NFS-e: não tem padrão nacional único — cada prefeitura tem seu layout.
  // Priorizamos a IA (entende o documento pelo significado, não por rótulo
  // exato); se não tiver chave configurada ou a chamada falhar, caímos pra
  // busca de texto (só cobre o padrão nacional novo de DANFSe).
  if (apiKeyAnthropic) {
    const viaIa = await extrairNfseComIa(bytes, apiKeyAnthropic);
    const resultadoIa = viaIa ? resultadoDaIa(viaIa) : null;
    if (resultadoIa) return resultadoIa;
  }

  const pareceNfse = /NFS-e|NOTA FISCAL DE SERVI/i.test(texto);
  if (pareceNfse) return parseDanfse(texto);

  return {
    ok: false,
    erro: 'Não foi possível reconhecer o tipo do documento neste PDF — preencha os dados manualmente.',
  };
}
