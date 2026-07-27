// Parser autocontido de documentos fiscais eletrônicos (NF-e / CT-e) em XML.
// Não depende de nada do projeto — só do fast-xml-parser.
// Regras da seção 5 da especificação: parse TOLERANTE (campo não-essencial
// ausente vira null), essenciais (chave, emitente, valor) ausentes viram erro.
import { XMLParser, XMLValidator } from 'fast-xml-parser';

// Tabela IBGE: código numérico da UF (2 primeiros dígitos da chave) -> sigla
const UF_POR_CODIGO_IBGE: Record<string, string> = {
  '11': 'RO',
  '12': 'AC',
  '13': 'AM',
  '14': 'RR',
  '15': 'PA',
  '16': 'AP',
  '17': 'TO',
  '21': 'MA',
  '22': 'PI',
  '23': 'CE',
  '24': 'RN',
  '25': 'PB',
  '26': 'PE',
  '27': 'AL',
  '28': 'SE',
  '29': 'BA',
  '31': 'MG',
  '32': 'ES',
  '33': 'RJ',
  '35': 'SP',
  '41': 'PR',
  '42': 'SC',
  '43': 'RS',
  '50': 'MS',
  '51': 'MT',
  '52': 'GO',
  '53': 'DF',
};

/** Um item/serviço da nota, com valor pra ordenar os principais (Etapa B). */
export interface ItemNota {
  descricao: string;
  /** Em CENTAVOS; null quando o XML não trouxe (melhor esforço). */
  valor: number | null;
  /** cProd — código do produto no fornecedor (identidade estável no tempo). */
  codigo?: string | null;
  /** NCM — classificação fiscal (8 dígitos). Identidade do TIPO de produto que
   * vale ENTRE fornecedores (cada um usa um cProd/nome diferente, mas o NCM é
   * padrão). É a chave certa pra "onde dá pra economizar". */
  ncm?: string | null;
  /** xProd puro (nome do produto SEM o infAdProd/lixo de imposto que a
   * `descricao` concatena) — usado pra casar/exibir no controle de custo. */
  descricao_base?: string | null;
  /** uCom — unidade comercial (LT, UN, PC…). */
  unidade?: string | null;
  /** qCom × 10.000 (até 4 casas), inteiro. null quando não veio. */
  quantidade_e4?: number | null;
  /** vUnCom × 1.000.000, inteiro. null quando não veio. */
  valor_unitario_e6?: number | null;
  /** cEAN — GTIN (código de barras global). Só entra VALIDADO (8/12/13/14
   * dígitos + dígito verificador conferido); "SEM GTIN"/inválido vira null.
   * Quando existe, é identidade de item nível OURO entre fornecedores. */
  gtin?: string | null;
  /** uTrib — unidade TRIBUTÁVEL (a mais granular; a SEFAZ garante
   * qCom×vUnCom = qTrib×vUnTrib, então o fator de conversão CX→UN vem
   * auditado de graça). null quando igual/ausente. */
  unidade_trib?: string | null;
  /** qTrib × 10.000, inteiro. */
  quantidade_trib_e4?: number | null;
  /** vUnTrib × 1.000.000, inteiro — o preço na unidade mais granular,
   * a base certa pra comparar preço entre embalagens diferentes. */
  valor_unitario_trib_e6?: number | null;
}

/**
 * Normaliza e VALIDA um GTIN (cEAN do XML): só dígitos, comprimento 8/12/13/14
 * e dígito verificador (mod 10, pesos 3/1 da direita pra esquerda) conferido.
 * "SEM GTIN", zeros e qualquer coisa inválida viram null — GTIN errado como
 * identidade é pior que nenhum.
 */
export function normalizarGtin(v: string | null | undefined): string | null {
  if (!v) return null;
  const d = v.trim();
  if (!/^\d{8}$|^\d{12,14}$/.test(d)) return null;
  if (/^0+$/.test(d)) return null;
  let soma = 0;
  for (let i = 0; i < d.length - 1; i++) {
    const digito = d.charCodeAt(d.length - 2 - i) - 48; // da direita pra esquerda, sem o DV
    soma += digito * (i % 2 === 0 ? 3 : 1);
  }
  const dv = (10 - (soma % 10)) % 10;
  if (dv !== d.charCodeAt(d.length - 1) - 48) return null;
  return d;
}

// Dados extraídos do XML — nomes idênticos ao contrato da API
export interface DadosDocumentoFiscal {
  tipo: 'nfe' | 'cte';
  chave_acesso: string;
  numero: string | null;
  serie: string | null;
  emitente_nome: string;
  emitente_cnpj: string | null;
  uf_emitente: string | null;
  /** enderEmit/cMun — código IBGE (7 dígitos) do MUNICÍPIO do emitente,
   * VALIDADO pela SEFAZ (rejeições 272/273). A fundação do mapa de
   * fornecedores: localização auditada, não texto solto. */
  emitente_cmun: string | null;
  /** enderEmit/xMun — nome do município (pra exibir sem lookup). */
  emitente_municipio: string | null;
  /** enderEmit/CEP — 8 dígitos; fallback de localização pra NFS-e. */
  emitente_cep: string | null;
  /** Valor total em CENTAVOS (inteiro) */
  valor: number;
  natureza_operacao: string | null;
  data_emissao: string | null;
  /**
   * Descrições dos itens (Etapa A): NF-e = det/prod/xProd (+ infAdProd,
   * quando houver); CT-e = produto predominante da carga. Usadas no resumo
   * de IA e na busca de placa — melhor esforço, lista vazia se não houver.
   */
  itens_descricoes: string[];
  /**
   * Itens/serviços com valor (Etapa B — tela de aprovação): mesmas descrições
   * de `itens_descricoes`, cada uma com o valor do item em centavos (NF-e:
   * det/prod/vProd; CT-e: não quebra por item, usa o valor total do
   * documento). `valor: null` quando o XML não trouxe. Lista vazia se não
   * houver itens.
   */
  itens: ItemNota[];
  /**
   * Informações complementares (Etapa A): NF-e = infAdic/infCpl (+ infAdFisco);
   * CT-e = compl/xObs. É onde placa costuma aparecer. null se não houver.
   */
  info_complementar: string | null;
  /**
   * Vencimento EXPLÍCITO do documento (Fase 1): dVenc da primeira duplicata
   * da NF-e (cobr/dup), formato AAAA-MM-DD. Nunca é calculado/deduzido —
   * se o XML não traz duplicata com vencimento, fica null (CT-e é sempre null).
   */
  vencimento: string | null;
  /**
   * `ide/tpNF` da NF-e: '0' = ENTRADA (o emitente está RECEBENDO mercadoria —
   * devolução, retorno, remessa de volta) e '1' = SAÍDA (o emitente está
   * vendendo/enviando pra gente, que é o caso de conta a pagar). CT-e e NFS-e
   * não têm esse campo → null. Vem cru do XML, sem interpretação.
   */
  tipo_operacao: '0' | '1' | null;
  /**
   * CNPJ do DESTINATÁRIO (`dest/CNPJ`) — quem a nota nomeia como quem recebe.
   * É o que separa "compramos" de "só transportamos": quando somos apenas o
   * transportador, o destinatário é o cliente, não a gente. null pra CT-e,
   * NFS-e ou destinatário pessoa física (CPF).
   */
  destinatario_cnpj: string | null;
}

export type ResultadoParse =
  | { ok: true; dados: DadosDocumentoFiscal; avisos: string[] }
  | { ok: false; erro: string };

/** As 27 siglas válidas — pra validar UF vinda de IA ou digitação. */
export const UFS_VALIDAS: ReadonlySet<string> = new Set(Object.values(UF_POR_CODIGO_IBGE));

/** Sigla da UF a partir dos 2 primeiros dígitos da chave (tabela IBGE). */
export function ufDaChave(chave: string): string | null {
  if (!/^\d{44}$/.test(chave)) return null;
  return UF_POR_CODIGO_IBGE[chave.slice(0, 2)] ?? null;
}

/**
 * Valida o dígito verificador (posição 44) da chave de acesso:
 * módulo 11 sobre os 43 primeiros dígitos, pesos 2 a 9 ciclando da
 * DIREITA para a esquerda; resto = soma % 11; dv = (resto 0 ou 1) ? 0 : 11 - resto.
 */
export function validarDvChave(chave: string): boolean {
  if (!/^\d{44}$/.test(chave)) return false;
  const corpo = chave.slice(0, 43);
  let peso = 2;
  let soma = 0;
  for (let i = corpo.length - 1; i >= 0; i--) {
    soma += Number(corpo[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  const dv = resto === 0 || resto === 1 ? 0 : 11 - resto;
  return dv === Number(chave[43]);
}

/**
 * Procura a chave de acesso (44 dígitos) num TEXTO SOLTO (usado na leitura de
 * PDF), em duas passadas: (1) janela logo após o rótulo "CHAVE DE ACESSO"
 * (tolerante a espaços múltiplos/quebras de linha, deslizando pela janela
 * caso outros números — protocolo etc. — venham antes da chave); (2) o texto
 * INTEIRO, aceitando os 44 dígitos agrupados ("1234 5678 …", como o DANFE
 * imprime). Prefere sempre um candidato com dígito verificador VÁLIDO e
 * modelo conhecido (55/57); sem nenhum válido, devolve o primeiro candidato
 * do rótulo (o chamador usa e avisa).
 */
export function buscarChaveNoTexto(texto: string): { chave: string; dvOk: boolean } | null {
  const candidatos: string[] = [];

  const mRotulo = texto.match(/CHAVE\s+DE\s+ACESSO/i);
  if (mRotulo && mRotulo.index !== undefined) {
    const digitos = texto.slice(mRotulo.index, mRotulo.index + 250).replace(/\D/g, '');
    for (let i = 0; i + 44 <= digitos.length && i <= 20; i++) {
      candidatos.push(digitos.slice(i, i + 44));
    }
  }

  // Texto inteiro: 44 dígitos possivelmente separados por espaço/ponto/hífen
  for (const m of texto.matchAll(/(?:\d[ .\-]?){43}\d/g)) {
    const digitos = m[0].replace(/\D/g, '');
    if (digitos.length === 44) candidatos.push(digitos);
  }

  for (const c of candidatos) {
    const modelo = c.slice(20, 22);
    if ((modelo === '55' || modelo === '57') && validarDvChave(c)) {
      return { chave: c, dvOk: true };
    }
  }
  return candidatos.length > 0
    ? { chave: candidatos[0], dvOk: validarDvChave(candidatos[0]) }
    : null;
}

// ---- Helpers internos (o parser pode devolver objeto, array ou string) ----

function primeiro(no: unknown): unknown {
  return Array.isArray(no) ? no[0] : no;
}

/** Lê um nó como texto; nó com atributos vira objeto com '#text'. */
export function texto(no: unknown): string | null {
  const n = primeiro(no);
  if (typeof n === 'string') {
    const limpo = n.trim();
    return limpo === '' ? null : limpo;
  }
  if (typeof n === 'number' || typeof n === 'bigint') return String(n);
  if (n && typeof n === 'object' && '#text' in (n as Record<string, unknown>)) {
    return texto((n as Record<string, unknown>)['#text']);
  }
  return null;
}

export function objeto(no: unknown): Record<string, unknown> | null {
  const n = primeiro(no);
  return n && typeof n === 'object' && !Array.isArray(n)
    ? (n as Record<string, unknown>)
    : null;
}

/** Nó que pode ser único ou repetido (ex.: det da NF-e) sempre como array. */
export function lista(no: unknown): unknown[] {
  if (no === undefined || no === null) return [];
  return Array.isArray(no) ? no : [no];
}

/** "1234.56" -> 123456 centavos (Math.round(parseFloat(v) * 100)). */
export function valorParaCentavos(v: string | null): number | null {
  if (v === null) return null;
  const numero = parseFloat(v);
  if (Number.isNaN(numero)) return null;
  return Math.round(numero * 100);
}

/**
 * Escala um decimal em texto pra INTEIRO com N casas preservadas, sem float:
 * escalarDecimal("2.5", 4) -> 25000 ; escalarDecimal("6.1034", 6) -> 6103400.
 * Usado pra guardar quantidade (qCom, 4 casas) e preço unitário (vUnCom) como
 * inteiro (a regra do projeto é nunca guardar dinheiro/medida como float).
 */
export function escalarDecimal(v: string | null, casas: number): number | null {
  if (v === null) return null;
  const numero = parseFloat(v);
  if (Number.isNaN(numero)) return null;
  return Math.round(numero * 10 ** casas);
}

/**
 * Faz o parse de um XML de NF-e ou CT-e.
 * Aceita as raízes nfeProc>NFe>infNFe, NFe>infNFe, cteProc>CTe>infCte e CTe>infCte.
 */
export function parseDocumentoFiscal(xmlTexto: string): ResultadoParse {
  if (!xmlTexto || xmlTexto.trim() === '') {
    return { ok: false, erro: 'O arquivo está vazio ou não pôde ser lido.' };
  }
  if (XMLValidator.validate(xmlTexto) !== true) {
    return { ok: false, erro: 'O arquivo não é um XML válido de NF-e ou CT-e.' };
  }

  let doc: Record<string, unknown>;
  try {
    doc = new XMLParser({
      ignoreAttributes: false, // precisamos do atributo Id do infNFe/infCte
      parseTagValue: false, // tudo como string: preserva zeros à esquerda (CNPJ, número)
      parseAttributeValue: false,
      removeNSPrefix: true, // tolera XML com prefixo de namespace (ex.: nfe:infNFe)
      trimValues: true,
    }).parse(xmlTexto) as Record<string, unknown>;
  } catch {
    return { ok: false, erro: 'O arquivo não é um XML válido de NF-e ou CT-e.' };
  }

  // Localiza o miolo do documento nas quatro estruturas aceitas
  const nfeProc = objeto(doc['nfeProc']);
  const nfeRaiz = objeto(nfeProc?.['NFe'] ?? doc['NFe']);
  const infNFe = objeto(nfeRaiz?.['infNFe']);
  const cteProc = objeto(doc['cteProc']);
  const cteRaiz = objeto(cteProc?.['CTe'] ?? doc['CTe']);
  const infCte = objeto(cteRaiz?.['infCte']);

  const inf = infNFe ?? infCte;
  if (!inf) {
    return {
      ok: false,
      erro: 'O XML não parece ser uma NF-e ou CT-e (estrutura não reconhecida).',
    };
  }

  // Chave de acesso: atributo Id sem o prefixo "NFe"/"CTe" — essencial
  const idBruto = texto(inf['@_Id'] ?? inf['@_id']);
  const chave = idBruto ? idBruto.replace(/^(NFe|CTe)/i, '') : '';
  if (!/^\d{44}$/.test(chave)) {
    return {
      ok: false,
      erro: 'Chave de acesso não encontrada no XML (ou em formato inválido).',
    };
  }

  const avisos: string[] = [];
  if (!validarDvChave(chave)) {
    avisos.push('Dígito verificador da chave inválido — confira se o arquivo está correto');
  }

  // Tipo do documento: posições 21-22 da chave (modelo); fallback: raiz do XML
  const modelo = chave.slice(20, 22);
  let tipo: 'nfe' | 'cte';
  if (modelo === '55') tipo = 'nfe';
  else if (modelo === '57') tipo = 'cte';
  else tipo = infNFe ? 'nfe' : 'cte';

  const ide = objeto(inf['ide']);
  const emit = objeto(inf['emit']);
  const dest = objeto(inf['dest']);

  // Natureza da operação (entrada/saída) e destinatário — só NF-e tem.
  const tpNfBruto = infNFe ? texto(ide?.['tpNF']) : null;
  const tipoOperacao: '0' | '1' | null =
    tpNfBruto === '0' ? '0' : tpNfBruto === '1' ? '1' : null;
  const destinatarioCnpj = infNFe ? (texto(dest?.['CNPJ']) ?? '').replace(/\D/g, '') || null : null;

  // Emitente — essencial
  const emitenteNome = texto(emit?.['xNome']);
  if (!emitenteNome) {
    return { ok: false, erro: 'Nome do emitente não encontrado no XML.' };
  }

  // Valor — essencial. NF-e: total/ICMSTot/vNF; CT-e: vPrest/vTPrest (fallback vRec)
  let valorStr: string | null;
  if (infNFe) {
    valorStr = texto(objeto(objeto(inf['total'])?.['ICMSTot'])?.['vNF']);
  } else {
    const vPrest = objeto(inf['vPrest']);
    valorStr = texto(vPrest?.['vTPrest']) ?? texto(vPrest?.['vRec']);
  }
  const valor = valorParaCentavos(valorStr);
  if (valor === null) {
    return { ok: false, erro: 'Valor do documento não encontrado no XML.' };
  }

  // UF: 2 primeiros dígitos da chave (IBGE); fallback emit/enderEmit/UF; senão null
  const ufEmitente = ufDaChave(chave) ?? texto(objeto(emit?.['enderEmit'])?.['UF']);

  // Itens e informações complementares (Etapa A) — tudo melhor esforço:
  // ausência vira lista vazia/null, nunca erro.
  const itensDescricoes: string[] = [];
  const itens: ItemNota[] = [];
  let infoComplementar: string | null = null;
  let vencimento: string | null = null;
  if (infNFe) {
    // NF-e: um <det> por item; a descrição é prod/xProd e o infAdProd (texto
    // livre por item) costuma trazer placa/observações — vai junto. O valor
    // do item (prod/vProd) só entra em `itens` (Etapa B), não na descrição.
    for (const det of lista(inf['det'])) {
      const detObj = objeto(det);
      if (!detObj) continue;
      const prod = objeto(detObj['prod']);
      const xProd = texto(prod?.['xProd']);
      const infAdProd = texto(detObj['infAdProd']);
      const descricao = [xProd, infAdProd].filter(Boolean).join(' — ');
      if (descricao) {
        itensDescricoes.push(descricao);
        // Além da descrição e do valor total (Etapa B), captura o que faltava pro
        // controle de custo: código do produto, unidade, quantidade e preço
        // unitário (antes descartados). São a matéria-prima do "O Olho".
        itens.push({
          descricao,
          valor: valorParaCentavos(texto(prod?.['vProd'])),
          codigo: texto(prod?.['cProd']),
          ncm: texto(prod?.['NCM']),
          // xProd sozinho já vem sem o infAdProd (onde mora o "Trib aprox…") — a
          // limpeza fina fica no custo.ts (limparNomeProduto) pro Passo 2.
          descricao_base: xProd,
          unidade: texto(prod?.['uCom']),
          quantidade_e4: escalarDecimal(texto(prod?.['qCom']), 4),
          valor_unitario_e6: escalarDecimal(texto(prod?.['vUnCom']), 6),
          // Identidade OURO + preço na unidade granular (reforma do custo):
          // cEAN validado com DV; uTrib/qTrib/vUnTrib só quando o XML traz.
          gtin: normalizarGtin(texto(prod?.['cEAN'])) ?? normalizarGtin(texto(prod?.['cEANTrib'])),
          unidade_trib: texto(prod?.['uTrib']),
          quantidade_trib_e4: escalarDecimal(texto(prod?.['qTrib']), 4),
          valor_unitario_trib_e6: escalarDecimal(texto(prod?.['vUnTrib']), 6),
        });
      }
    }
    const infAdic = objeto(inf['infAdic']);
    const partes = [texto(infAdic?.['infCpl']), texto(infAdic?.['infAdFisco'])].filter(
      (p): p is string => p !== null
    );
    infoComplementar = partes.length > 0 ? partes.join('\n') : null;

    // Vencimento explícito (Fase 1): dVenc da PRIMEIRA duplicata da cobrança
    // (cobr/dup pode repetir — nota parcelada usa a 1ª parcela). Só aceita o
    // formato AAAA-MM-DD do schema da NF-e; qualquer outra coisa é ignorada.
    for (const dup of lista(objeto(inf['cobr'])?.['dup'])) {
      const dVenc = texto(objeto(dup)?.['dVenc']);
      if (dVenc && /^\d{4}-\d{2}-\d{2}$/.test(dVenc)) {
        vencimento = dVenc;
        break;
      }
    }
  } else {
    // CT-e: não tem itens; o análogo é o produto predominante da carga, e as
    // observações livres ficam em compl/xObs. Não quebra valor por item — o
    // item único usa o valor total do serviço (já calculado acima).
    const proPred = texto(
      objeto(objeto(inf['infCTeNorm'])?.['infCarga'])?.['proPred']
    );
    if (proPred) {
      itensDescricoes.push(proPred);
      itens.push({ descricao: proPred, valor });
    }
    infoComplementar = texto(objeto(inf['compl'])?.['xObs']);
  }

  const dados: DadosDocumentoFiscal = {
    tipo,
    chave_acesso: chave,
    numero: texto(ide?.['nNF']) ?? texto(ide?.['nCT']),
    serie: texto(ide?.['serie']),
    emitente_nome: emitenteNome,
    emitente_cnpj: texto(emit?.['CNPJ']),
    uf_emitente: ufEmitente,
    // Endereço do emitente (Mapa de fornecedores, Fase 1): cMun só entra com
    // 7 dígitos exatos; CEP só com 8 — qualquer outra coisa vira null.
    emitente_cmun: (() => {
      const v = texto(objeto(emit?.['enderEmit'])?.['cMun']);
      return v && /^\d{7}$/.test(v) ? v : null;
    })(),
    emitente_municipio: texto(objeto(emit?.['enderEmit'])?.['xMun']),
    emitente_cep: (() => {
      const v = (texto(objeto(emit?.['enderEmit'])?.['CEP']) ?? '').replace(/\D/g, '');
      return /^\d{8}$/.test(v) ? v : null;
    })(),
    valor,
    natureza_operacao: texto(ide?.['natOp']),
    tipo_operacao: tipoOperacao,
    destinatario_cnpj: destinatarioCnpj,
    data_emissao: texto(ide?.['dhEmi']),
    itens_descricoes: itensDescricoes,
    itens,
    info_complementar: infoComplementar,
    vencimento,
  };

  return { ok: true, dados, avisos };
}
