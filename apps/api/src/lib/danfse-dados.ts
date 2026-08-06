// ---------------------------------------------------------------------------
// DADOS DO DANFSe (06/08/2026) — extrai do XML da NFS-e tudo que o documento
// auxiliar OFICIAL mostra, campo a campo.
//
// POR QUE existe: o robô baixa o XML da NFS-e pela distribuição do ADN, mas o
// DANFSe (o PDF oficial) vem de OUTRO endpoint, que limita as consultas e vive
// caindo. Resultado: dezenas de NFS-e no sistema sem PDF nenhum — não dava pra
// ver nem imprimir. Como o XML tem os campos, o sistema DESENHA o documento
// auxiliar **no mesmo layout do portal** (ver lib/danfse-pdf.ts).
//
// A ordem e os nomes dos campos aqui seguem o DANFSe v1.0 oficial (conferido
// contra um PDF real do portal, extraindo texto e coordenadas). Campo que o
// XML não traz fica null e o desenho imprime "-", igual ao oficial faz.
//
// Cobre os DOIS schemas: nacional (`infNFSe`) e municipal ABRASF
// (`Nfse > InfNfse`). Só leitura do XML — sem IA, sem rede.
// ---------------------------------------------------------------------------

import { XMLParser } from 'fast-xml-parser';
import { objeto, texto, valorParaCentavos } from './parser-fiscal.ts';

export type ParteDanfse = {
  nome: string | null;
  fantasia: string | null;
  documento: string | null;
  inscricaoMunicipal: string | null;
  telefone: string | null;
  email: string | null;
  endereco: string | null;
  municipio: string | null;
  uf: string | null;
  cep: string | null;
};

export type DanfseDados = {
  chave: string | null;
  numero: string | null;
  competencia: string | null;
  emissaoNfse: string | null;
  numeroDps: string | null;
  serieDps: string | null;
  emissaoDps: string | null;
  /** Nome do município emissor — vira "PREFEITURA MUNICIPAL DE ..." no topo */
  municipioEmissor: string | null;

  prestador: ParteDanfse;
  /** "Optante"/"Não optante" na data de competência */
  simplesNacional: string | null;
  regimeApuracaoSN: string | null;

  tomador: ParteDanfse;

  servico: {
    codigoTribNacional: string | null;
    codigoTribMunicipal: string | null;
    localPrestacao: string | null;
    paisPrestacao: string | null;
    descricao: string | null;
  };

  issqn: {
    tributacao: string | null;
    paisResultado: string | null;
    municipioIncidencia: string | null;
    regimeEspecial: string | null;
    tipoImunidade: string | null;
    suspensao: string | null;
    processoSuspensao: string | null;
    beneficioMunicipal: string | null;
    /** centavos */
    valorServico: number | null;
    descontoIncondicionado: number | null;
    deducoes: number | null;
    calculoBM: number | null;
    bc: number | null;
    /** já em texto, ex.: "5,00%" */
    aliquota: string | null;
    retencao: string | null;
    apurado: number | null;
  };

  federal: {
    irrf: number | null;
    contribuicaoPrevidenciaria: number | null;
    contribuicoesSociais: number | null;
    descricaoContribSociais: string | null;
    pis: number | null;
    cofins: number | null;
  };

  total: {
    valorServico: number | null;
    descontoCondicionado: number | null;
    descontoIncondicionado: number | null;
    issqnRetido: number | null;
    totalRetencoesFederais: number | null;
    pisCofinsProprio: number | null;
    valorLiquido: number | null;
  };

  totaisTributos: {
    federais: number | null;
    estaduais: number | null;
    municipais: number | null;
  };

  informacoes: {
    infCont: string | null;
    nbs: string | null;
  };
};

// --- tabelas de código → texto (as mesmas legendas que o portal imprime) ---

const SIMPLES_NACIONAL: Record<string, string> = {
  '1': 'Não optante',
  '2': 'Optante - MEI',
  '3': 'Optante - ME/EPP',
};

const REGIME_APURACAO_SN: Record<string, string> = {
  '1': 'Regime de apuração dos tributos federais e municipal pelo SN',
  '2': 'Regime de apuração dos tributos federais pelo SN e ISSQN por fora do SN',
  '3': 'Regime de apuração dos tributos federais e municipal por fora do SN',
};

const TRIBUTACAO_ISSQN: Record<string, string> = {
  '1': 'Operação Tributável',
  '2': 'Exportação de serviço',
  '3': 'Não Incidência',
  '4': 'Imunidade',
};

const RETENCAO_ISSQN: Record<string, string> = {
  '1': 'Não Retido',
  '2': 'Retido pelo Tomador',
  '3': 'Retido pelo Intermediário',
};

const REGIME_ESPECIAL: Record<string, string> = {
  '0': 'Nenhum',
  '1': 'Ato Cooperado',
  '2': 'Estimativa',
  '3': 'Microempresa Municipal',
  '4': 'Notário ou Registrador',
  '5': 'Profissional Autônomo',
  '6': 'Sociedade de Profissionais',
};

const SUSPENSAO: Record<string, string> = {
  '1': 'Decisão judicial',
  '2': 'Processo administrativo',
};

const CST_PIS_COFINS: Record<string, string> = {
  '00': '0 - PIS/COFINS/CSLL Não Retidos',
  '01': '1 - PIS/COFINS/CSLL Retidos',
};

function legenda(tabela: Record<string, string>, codigo: string | null): string | null {
  if (!codigo) return null;
  return tabela[codigo] ?? tabela[codigo.padStart(2, '0')] ?? null;
}

/** Percentual do XML ("5.00") no formato do portal ("5,00%"). */
function percentual(v: string | null): string | null {
  if (!v) return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return `${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}%`;
}

/** Junta logradouro, número, complemento e bairro numa linha só. */
function montarEndereco(end: Record<string, unknown> | null): string | null {
  if (!end) return null;
  const partes = [texto(end['xLgr']), texto(end['nro']), texto(end['xCpl']), texto(end['xBairro'])].filter(
    (p): p is string => !!p
  );
  return partes.length > 0 ? partes.join(', ') : null;
}

/** O endereço vem partido entre `end` e o `endNac` aninhado — junta os dois. */
function juntarEndereco(
  ...blocos: (Record<string, unknown> | null)[]
): Record<string, unknown> | null {
  const validos = blocos.filter((b): b is Record<string, unknown> => !!b);
  if (validos.length === 0) return null;
  return Object.assign({}, ...validos.reverse()) as Record<string, unknown>;
}

function documentoDe(bloco: Record<string, unknown> | null): string | null {
  if (!bloco) return null;
  return texto(bloco['CNPJ']) ?? texto(bloco['CPF']) ?? texto(bloco['NIF']) ?? null;
}

export function montarDanfseNfse(xmlTexto: string): DanfseDados | null {
  if (!xmlTexto || !xmlTexto.trim()) return null;
  let doc: Record<string, unknown>;
  try {
    doc = new XMLParser({
      ignoreAttributes: false,
      parseTagValue: false,
      parseAttributeValue: false,
      removeNSPrefix: true,
      trimValues: true,
    }).parse(xmlTexto) as Record<string, unknown>;
  } catch {
    return null;
  }

  const nfseProc = objeto(doc['nfseProc']);
  const nfse = objeto(nfseProc?.['NFSe'] ?? doc['NFSe']);
  const infNFSe = objeto(nfse?.['infNFSe']);
  if (!infNFSe) return lerAbrasf(doc);

  const dps = objeto(infNFSe['DPS']);
  const infDPS = objeto(dps?.['infDPS']);

  const localEmissao = texto(infNFSe['xLocEmi']);

  // PRESTADOR: o <emit> do infNFSe. O regime tributário fica no <prest> do DPS.
  const emit = objeto(infNFSe['emit']);
  const prest = objeto(infDPS?.['prest']);
  const regTrib = objeto(prest?.['regTrib']);
  const prestador: ParteDanfse = {
    nome: texto(emit?.['xNome']),
    fantasia: texto(emit?.['xFant']),
    documento: documentoDe(emit),
    inscricaoMunicipal: texto(emit?.['IM']) ?? texto(prest?.['IM']),
    telefone: texto(emit?.['fone']) ?? texto(prest?.['fone']),
    email: texto(emit?.['email']) ?? texto(prest?.['email']),
    endereco: montarEndereco(juntarEndereco(objeto(emit?.['enderNac']), objeto(emit?.['end']))),
    municipio: null,
    uf: null,
    cep: null,
  };
  const endEmit = juntarEndereco(objeto(emit?.['enderNac']), objeto(emit?.['end']));
  prestador.municipio = (endEmit ? texto(endEmit['xMun']) : null) ?? localEmissao;
  prestador.uf = endEmit ? texto(endEmit['UF']) : null;
  prestador.cep = endEmit ? texto(endEmit['CEP']) : null;

  // TOMADOR: dentro do DPS (na prática, a Barbieri).
  const toma = objeto(infDPS?.['toma']);
  const endToma = juntarEndereco(objeto(toma?.['end']), objeto(objeto(toma?.['end'])?.['endNac']));
  const tomador: ParteDanfse = {
    nome: texto(toma?.['xNome']),
    fantasia: texto(toma?.['xFant']),
    documento: documentoDe(toma),
    inscricaoMunicipal: texto(toma?.['IM']),
    telefone: texto(toma?.['fone']),
    email: texto(toma?.['email']),
    endereco: montarEndereco(endToma),
    municipio: endToma ? texto(endToma['xMun']) : null,
    uf: endToma ? texto(endToma['UF']) : null,
    cep: endToma ? texto(endToma['CEP']) : null,
  };

  // SERVIÇO
  const serv = objeto(infDPS?.['serv']);
  const cServ = objeto(serv?.['cServ']);
  const valoresDps = objeto(infDPS?.['valores']);
  const vServPrest = objeto(valoresDps?.['vServPrest']);
  const trib = objeto(valoresDps?.['trib'] ?? infDPS?.['trib']);
  const tribMun = objeto(trib?.['tribMun']);
  const tribFed = objeto(trib?.['tribFed']);
  const piscofins = objeto(tribFed?.['piscofins']);
  const totTrib = objeto(trib?.['totTrib']);
  const vTotTrib = objeto(totTrib?.['vTotTrib']);

  // VALORES oficiais (já processados pelo fisco), no infNFSe
  const valores = objeto(infNFSe['valores']);

  const chaveBruta = texto(infNFSe['@_Id']);
  const chave = chaveBruta ? chaveBruta.replace(/\D/g, '') || null : null;

  const codigoNacional = texto(cServ?.['cTribNac']);
  const descricaoNacional = texto(infNFSe['xTribNac']);

  const valorServico =
    valorParaCentavos(texto(vServPrest?.['vServ'])) ?? valorParaCentavos(texto(valores?.['vServ']));

  return {
    chave,
    numero: texto(infNFSe['nNFSe']) ?? texto(infNFSe['nDFSe']),
    competencia: texto(infDPS?.['dCompet']),
    emissaoNfse: texto(infNFSe['dhProc']) ?? texto(infDPS?.['dhEmi']),
    numeroDps: texto(infDPS?.['nDPS']),
    serieDps: texto(infDPS?.['serie']),
    emissaoDps: texto(infDPS?.['dhEmi']),
    municipioEmissor: localEmissao,

    prestador,
    simplesNacional: legenda(SIMPLES_NACIONAL, texto(regTrib?.['opSimpNac'])),
    regimeApuracaoSN: legenda(REGIME_APURACAO_SN, texto(regTrib?.['regApTribSN'])),

    tomador,

    servico: {
      codigoTribNacional: [codigoNacional, descricaoNacional].filter(Boolean).join(' - ') || null,
      codigoTribMunicipal: texto(cServ?.['cTribMun']),
      localPrestacao: texto(infNFSe['xLocPrestacao']),
      paisPrestacao: texto(serv?.['locPrest'] ? objeto(serv['locPrest'])?.['cPaisPrestacao'] : null),
      descricao: texto(cServ?.['xDescServ']),
    },

    issqn: {
      tributacao: legenda(TRIBUTACAO_ISSQN, texto(tribMun?.['tribISSQN'])),
      paisResultado: texto(tribMun?.['cPaisResult']),
      municipioIncidencia: texto(infNFSe['xLocIncid']),
      regimeEspecial: legenda(REGIME_ESPECIAL, texto(regTrib?.['regEspTrib'])),
      tipoImunidade: texto(tribMun?.['tpImunidade']),
      suspensao: legenda(SUSPENSAO, texto(tribMun?.['tpSuspensao'])) ?? 'Não',
      processoSuspensao: texto(tribMun?.['nProcesso']),
      beneficioMunicipal: texto(tribMun?.['nBM']),
      valorServico,
      descontoIncondicionado: valorParaCentavos(texto(valoresDps?.['vDescIncond'])),
      deducoes: valorParaCentavos(texto(valoresDps?.['vDedRed'])),
      calculoBM: valorParaCentavos(texto(tribMun?.['vBM'])),
      bc: valorParaCentavos(texto(valores?.['vBC'])),
      aliquota: percentual(texto(valores?.['pAliqAplic']) ?? texto(tribMun?.['pAliq'])),
      retencao: legenda(RETENCAO_ISSQN, texto(tribMun?.['tpRetISSQN'])),
      apurado: valorParaCentavos(texto(valores?.['vISSQN'])),
    },

    federal: {
      irrf: valorParaCentavos(texto(tribFed?.['vRetIRRF'])),
      contribuicaoPrevidenciaria: valorParaCentavos(texto(tribFed?.['vRetCP'])),
      contribuicoesSociais: valorParaCentavos(texto(tribFed?.['vRetPisCofins'])),
      descricaoContribSociais: legenda(CST_PIS_COFINS, texto(piscofins?.['CST'])),
      pis: valorParaCentavos(texto(piscofins?.['vPis'])),
      cofins: valorParaCentavos(texto(piscofins?.['vCofins'])),
    },

    total: {
      valorServico,
      descontoCondicionado: valorParaCentavos(texto(valoresDps?.['vDescCond'])),
      descontoIncondicionado: valorParaCentavos(texto(valoresDps?.['vDescIncond'])),
      issqnRetido: valorParaCentavos(texto(valores?.['vISSQNRet'])),
      totalRetencoesFederais: valorParaCentavos(texto(valores?.['vTotalRet'])),
      // NÃO é a soma de PIS+COFINS: o oficial imprime "-" aqui mesmo quando
      // os dois têm valor. Só o campo explícito do XML vale.
      pisCofinsProprio: valorParaCentavos(texto(valores?.['vPisCofinsProprio'])),
      valorLiquido: valorParaCentavos(texto(valores?.['vLiq'])),
    },

    totaisTributos: {
      federais: valorParaCentavos(texto(vTotTrib?.['vTotTribFed'])),
      estaduais: valorParaCentavos(texto(vTotTrib?.['vTotTribEst'])),
      municipais: valorParaCentavos(texto(vTotTrib?.['vTotTribMun'])),
    },

    informacoes: {
      infCont: texto(infNFSe['xOutInf']) ?? texto(infDPS?.['infCpl']),
      nbs: texto(cServ?.['cNBS']),
    },
  };
}

/**
 * PADRÃO MUNICIPAL (ABRASF 2.x) — a maioria das prefeituras emitia (e várias
 * ainda emitem) neste schema, com nomes de tag totalmente diferentes do
 * nacional: `Nfse > InfNfse` com Numero/ValoresNfse/PrestadorServico e o
 * serviço dentro de `DeclaracaoPrestacaoServico`. Devolve null quando o XML
 * também não é ABRASF.
 */
function lerAbrasf(doc: Record<string, unknown>): DanfseDados | null {
  const comp = objeto(doc['CompNfse']);
  const nfse = objeto(comp?.['Nfse'] ?? doc['Nfse']);
  const inf = objeto(nfse?.['InfNfse']);
  if (!inf) return null;

  const valoresNfse = objeto(inf['ValoresNfse']);
  const decl = objeto(
    objeto(inf['DeclaracaoPrestacaoServico'])?.['InfDeclaracaoPrestacaoServico'] ??
      inf['DeclaracaoPrestacaoServico']
  );
  const servico = objeto(decl?.['Servico']);
  const valoresServico = objeto(servico?.['Valores']);

  const prestBloco = objeto(inf['PrestadorServico']);
  const prestId = objeto(prestBloco?.['IdentificacaoPrestador']);
  const prestEnd = objeto(prestBloco?.['Endereco']);
  const prestContato = objeto(prestBloco?.['Contato']);

  const tomaBloco = objeto(decl?.['Tomador'] ?? inf['TomadorServico']);
  const tomaId = objeto(tomaBloco?.['IdentificacaoTomador']);
  const tomaEnd = objeto(tomaBloco?.['Endereco']);
  const tomaContato = objeto(tomaBloco?.['Contato']);

  /** No ABRASF o documento vem aninhado: Identificacao > CpfCnpj > Cnpj/Cpf. */
  const docDe = (id: Record<string, unknown> | null): string | null => {
    const cpfCnpj = objeto(id?.['CpfCnpj']);
    return texto(cpfCnpj?.['Cnpj']) ?? texto(cpfCnpj?.['Cpf']) ?? null;
  };

  /** O logradouro fica na tag `Endereco` DENTRO do bloco `Endereco`. */
  const enderecoDe = (end: Record<string, unknown> | null): string | null => {
    if (!end) return null;
    const partes = [
      texto(end['Endereco']),
      texto(end['Numero']),
      texto(end['Complemento']),
      texto(end['Bairro']),
    ].filter((p): p is string => !!p);
    return partes.length > 0 ? partes.join(', ') : null;
  };

  const parte = (
    bloco: Record<string, unknown> | null,
    id: Record<string, unknown> | null,
    end: Record<string, unknown> | null,
    contato: Record<string, unknown> | null
  ): ParteDanfse => ({
    nome: texto(bloco?.['RazaoSocial']),
    fantasia: texto(bloco?.['NomeFantasia']),
    documento: docDe(id),
    inscricaoMunicipal: texto(id?.['InscricaoMunicipal']),
    telefone: texto(contato?.['Telefone']),
    email: texto(contato?.['Email']),
    endereco: enderecoDe(end),
    // O ABRASF só traz o código IBGE do município, nunca o nome — melhor
    // deixar vazio que imprimir número onde se espera cidade.
    municipio: end ? texto(end['xMun']) : null,
    uf: end ? texto(end['Uf']) : null,
    cep: end ? texto(end['Cep']) : null,
  });

  const valorServico =
    valorParaCentavos(texto(valoresServico?.['ValorServicos'])) ??
    valorParaCentavos(texto(valoresNfse?.['BaseCalculo']));

  const retidoFederal = ['ValorPis', 'ValorCofins', 'ValorInss', 'ValorIr', 'ValorCsll', 'OutrasRetencoes']
    .map((t) => valorParaCentavos(texto(valoresServico?.[t])))
    .filter((c): c is number => c !== null)
    .reduce((a, b) => a + b, 0);

  return {
    chave: texto(inf['ChaveAcessoNacional']) ?? texto(inf['ChaveAcesso']),
    numero: texto(inf['Numero']),
    competencia: texto(decl?.['Competencia']),
    emissaoNfse: texto(inf['DataEmissao']),
    numeroDps: null,
    serieDps: null,
    emissaoDps: null,
    municipioEmissor: null,

    prestador: parte(prestBloco, prestId, prestEnd, prestContato),
    simplesNacional: null,
    regimeApuracaoSN: null,

    tomador: parte(tomaBloco, tomaId, tomaEnd, tomaContato),

    servico: {
      codigoTribNacional: texto(servico?.['ItemListaServico']),
      codigoTribMunicipal: texto(servico?.['CodigoTributacaoMunicipio']),
      localPrestacao: null,
      paisPrestacao: null,
      descricao: texto(servico?.['Discriminacao']),
    },

    issqn: {
      tributacao: null,
      paisResultado: null,
      municipioIncidencia: null,
      regimeEspecial: null,
      tipoImunidade: null,
      suspensao: null,
      processoSuspensao: null,
      beneficioMunicipal: null,
      valorServico,
      descontoIncondicionado: valorParaCentavos(texto(valoresServico?.['DescontoIncondicionado'])),
      deducoes: valorParaCentavos(texto(valoresServico?.['ValorDeducoes'])),
      calculoBM: null,
      bc: valorParaCentavos(texto(valoresNfse?.['BaseCalculo'])),
      aliquota: percentual(texto(valoresNfse?.['Aliquota']) ?? texto(valoresServico?.['Aliquota'])),
      retencao: texto(valoresServico?.['IssRetido']) === '1' ? 'Retido pelo Tomador' : 'Não Retido',
      apurado:
        valorParaCentavos(texto(valoresNfse?.['ValorIss'])) ??
        valorParaCentavos(texto(valoresServico?.['ValorIss'])),
    },

    federal: {
      irrf: valorParaCentavos(texto(valoresServico?.['ValorIr'])),
      contribuicaoPrevidenciaria: valorParaCentavos(texto(valoresServico?.['ValorInss'])),
      contribuicoesSociais: valorParaCentavos(texto(valoresServico?.['ValorCsll'])),
      descricaoContribSociais: null,
      pis: valorParaCentavos(texto(valoresServico?.['ValorPis'])),
      cofins: valorParaCentavos(texto(valoresServico?.['ValorCofins'])),
    },

    total: {
      valorServico,
      descontoCondicionado: valorParaCentavos(texto(valoresServico?.['DescontoCondicionado'])),
      descontoIncondicionado: valorParaCentavos(texto(valoresServico?.['DescontoIncondicionado'])),
      issqnRetido:
        texto(valoresServico?.['IssRetido']) === '1'
          ? valorParaCentavos(texto(valoresServico?.['ValorIss']))
          : null,
      totalRetencoesFederais: retidoFederal > 0 ? retidoFederal : null,
      pisCofinsProprio: null,
      valorLiquido: valorParaCentavos(texto(valoresNfse?.['ValorLiquidoNfse'])) ?? valorServico,
    },

    totaisTributos: { federais: null, estaduais: null, municipais: null },

    informacoes: {
      infCont: texto(inf['OutrasInformacoes']),
      nbs: null,
    },
  };
}
