// danfe-dados.ts — extrai do XML da NF-e (modelo 55) TODOS os campos que o
// DANFE (Documento Auxiliar da NF-e) mostra, no estilo danfeonline. É separado
// do parser-fiscal (que guarda só o essencial da aprovação) pra não inchar
// aquele contrato. Reusa os helpers de navegação do parser-fiscal e o mesmo
// XMLParser. Tudo é melhor esforço: campo ausente vira null, nunca lança.
//
// O DANFE é documento AUXILIAR (não é o documento fiscal legal — esse é o
// próprio XML autorizado); aqui a gente só o RE-DESENHA a partir do XML.

import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { texto, objeto, lista, valorParaCentavos } from './parser-fiscal.ts';

export interface EnderecoDanfe {
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  municipio: string | null;
  uf: string | null;
  cep: string | null;
  fone: string | null;
}

export interface PessoaDanfe {
  nome: string | null;
  cnpjCpf: string | null;
  ie: string | null;
  /** Só o emitente costuma ter; null nos demais */
  inscricaoMunicipal: string | null;
  endereco: EnderecoDanfe;
}

export interface ItemDanfe {
  codigo: string | null;
  descricao: string | null;
  /** Texto livre por item (infAdProd) — mostrado em fonte menor sob a descrição */
  infAdProd: string | null;
  ncm: string | null;
  cst: string | null;
  cfop: string | null;
  unidade: string | null;
  quantidade: string | null;
  /** centavos */
  valorUnitario: number | null;
  /** centavos */
  valorTotal: number | null;
  /** centavos */
  desconto: number | null;
  /** centavos */
  baseIcms: number | null;
  /** centavos */
  valorIcms: number | null;
  /** centavos */
  valorIpi: number | null;
  aliqIcms: string | null;
  aliqIpi: string | null;
}

export interface TotaisDanfe {
  baseIcms: number | null;
  valorIcms: number | null;
  baseIcmsSt: number | null;
  valorIcmsSt: number | null;
  importacao: number | null;
  icmsUfRemet: number | null;
  fcpUfDest: number | null;
  pis: number | null;
  valorProdutos: number | null;
  valorFrete: number | null;
  valorSeguro: number | null;
  desconto: number | null;
  outras: number | null;
  valorIpi: number | null;
  icmsUfDest: number | null;
  totTrib: number | null;
  cofins: number | null;
  valorTotal: number | null;
}

export interface TransporteDanfe {
  /** modFrete: 0=emitente,1=dest,2=terceiros,3/4=próprio,9=sem frete */
  modFrete: string | null;
  transportadorNome: string | null;
  transportadorCnpjCpf: string | null;
  transportadorIe: string | null;
  transportadorEndereco: string | null;
  transportadorMunicipio: string | null;
  transportadorUf: string | null;
  codigoAntt: string | null;
  placa: string | null;
  ufVeiculo: string | null;
  quantidade: string | null;
  especie: string | null;
  marca: string | null;
  numeracao: string | null;
  pesoBruto: string | null;
  pesoLiquido: string | null;
}

export interface DadosDanfeNFe {
  chave: string;
  numero: string | null;
  serie: string | null;
  /** tpNF: '0' = entrada, '1' = saída */
  tipoOperacao: string | null;
  naturezaOperacao: string | null;
  dataEmissao: string | null;
  dataSaidaEntrada: string | null;
  horaSaidaEntrada: string | null;
  protocolo: string | null;
  dataProtocolo: string | null;
  emitente: PessoaDanfe;
  destinatario: PessoaDanfe;
  /** Local de entrega (<entrega>) — null quando o XML não traz */
  localEntrega: PessoaDanfe | null;
  itens: ItemDanfe[];
  totais: TotaisDanfe;
  transporte: TransporteDanfe;
  infoComplementar: string | null;
  infoFisco: string | null;
}

function endereco(no: unknown): EnderecoDanfe {
  const e = objeto(no);
  return {
    logradouro: texto(e?.['xLgr']),
    numero: texto(e?.['nro']),
    complemento: texto(e?.['xCpl']),
    bairro: texto(e?.['xBairro']),
    municipio: texto(e?.['xMun']),
    uf: texto(e?.['UF']),
    cep: texto(e?.['CEP']),
    fone: texto(e?.['fone']),
  };
}

/** CNPJ ou CPF (o schema traz um OU outro). */
function cnpjCpf(no: Record<string, unknown> | null): string | null {
  return texto(no?.['CNPJ']) ?? texto(no?.['CPF']);
}

/**
 * Monta os dados do DANFE a partir do XML da NF-e. Devolve null quando o XML
 * não é uma NF-e (modelo 55) reconhecível — o chamador cai no fallback (sem
 * DANFE). Nunca lança.
 */
export function montarDanfeNFe(xmlTexto: string): DadosDanfeNFe | null {
  if (!xmlTexto || xmlTexto.trim() === '') return null;
  if (XMLValidator.validate(xmlTexto) !== true) return null;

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

  const nfeProc = objeto(doc['nfeProc']);
  const nfeRaiz = objeto(nfeProc?.['NFe'] ?? doc['NFe']);
  const inf = objeto(nfeRaiz?.['infNFe']);
  if (!inf) return null; // não é NF-e (pode ser CT-e — DACTE fica pra depois)

  const idBruto = texto(inf['@_Id'] ?? inf['@_id']);
  const chave = idBruto ? idBruto.replace(/^NFe/i, '') : '';
  if (!/^\d{44}$/.test(chave)) return null;

  const ide = objeto(inf['ide']);
  const emit = objeto(inf['emit']);
  const dest = objeto(inf['dest']);
  const entrega = objeto(inf['entrega']);
  const total = objeto(inf['total']);
  const icmsTot = objeto(total?.['ICMSTot']);
  const transp = objeto(inf['transp']);
  const infProt = objeto(objeto(nfeProc?.['protNFe'])?.['infProt']);

  // Itens (det/prod + imposto)
  const itens: ItemDanfe[] = [];
  for (const det of lista(inf['det'])) {
    const detObj = objeto(det);
    if (!detObj) continue;
    const prod = objeto(detObj['prod']);
    if (!prod) continue;
    const imposto = objeto(detObj['imposto']);
    const icmsGrupo = objeto(imposto?.['ICMS']);
    const icmsInterno = icmsGrupo ? objeto(Object.values(icmsGrupo)[0]) : null;
    const ipiGrupo = objeto(imposto?.['IPI']);
    const ipiTrib = ipiGrupo ? objeto(ipiGrupo['IPITrib']) : null;
    itens.push({
      codigo: texto(prod['cProd']),
      descricao: texto(prod['xProd']),
      infAdProd: texto(detObj['infAdProd']),
      ncm: texto(prod['NCM']),
      cst: texto(icmsInterno?.['CST']) ?? texto(icmsInterno?.['CSOSN']),
      cfop: texto(prod['CFOP']),
      unidade: texto(prod['uCom']),
      quantidade: texto(prod['qCom']),
      valorUnitario: valorParaCentavos(texto(prod['vUnCom'])),
      valorTotal: valorParaCentavos(texto(prod['vProd'])),
      desconto: valorParaCentavos(texto(prod['vDesc'])),
      baseIcms: valorParaCentavos(texto(icmsInterno?.['vBC'])),
      valorIcms: valorParaCentavos(texto(icmsInterno?.['vICMS'])),
      valorIpi: valorParaCentavos(texto(ipiTrib?.['vIPI'])),
      aliqIcms: texto(icmsInterno?.['pICMS']),
      aliqIpi: texto(ipiTrib?.['pIPI']),
    });
  }

  const veicTransp = objeto(transp?.['veicTransp']);
  const vol = objeto(transp?.['vol']);
  const transporta = objeto(transp?.['transporta']);
  const enderTransp = transporta?.['enderTransp'];
  const infAdic = objeto(inf['infAdic']);

  const pessoaEntrega: PessoaDanfe | null = entrega
    ? {
        nome: texto(entrega['xNome']),
        cnpjCpf: cnpjCpf(entrega),
        ie: texto(entrega['IE']),
        inscricaoMunicipal: null,
        endereco: endereco(entrega),
      }
    : null;

  return {
    chave,
    numero: texto(ide?.['nNF']),
    serie: texto(ide?.['serie']),
    tipoOperacao: texto(ide?.['tpNF']),
    naturezaOperacao: texto(ide?.['natOp']),
    dataEmissao: texto(ide?.['dhEmi']) ?? texto(ide?.['dEmi']),
    dataSaidaEntrada: texto(ide?.['dhSaiEnt']) ?? texto(ide?.['dSaiEnt']),
    horaSaidaEntrada: (() => {
      const d = texto(ide?.['dhSaiEnt']);
      // dhSaiEnt no formato ISO tem a hora após o 'T'
      const m = d?.match(/T(\d{2}:\d{2}:\d{2})/);
      return m ? m[1] : texto(ide?.['hSaiEnt']);
    })(),
    protocolo: texto(infProt?.['nProt']),
    dataProtocolo: texto(infProt?.['dhRecbto']),
    emitente: {
      nome: texto(emit?.['xNome']),
      cnpjCpf: cnpjCpf(emit),
      ie: texto(emit?.['IE']),
      inscricaoMunicipal: texto(emit?.['IM']),
      endereco: endereco(emit?.['enderEmit']),
    },
    destinatario: {
      nome: texto(dest?.['xNome']),
      cnpjCpf: cnpjCpf(dest),
      ie: texto(dest?.['IE']),
      inscricaoMunicipal: null,
      endereco: endereco(dest?.['enderDest']),
    },
    localEntrega: pessoaEntrega,
    itens,
    totais: {
      baseIcms: valorParaCentavos(texto(icmsTot?.['vBC'])),
      valorIcms: valorParaCentavos(texto(icmsTot?.['vICMS'])),
      baseIcmsSt: valorParaCentavos(texto(icmsTot?.['vBCST'])),
      valorIcmsSt: valorParaCentavos(texto(icmsTot?.['vST'])),
      importacao: valorParaCentavos(texto(icmsTot?.['vII'])),
      icmsUfRemet: valorParaCentavos(texto(icmsTot?.['vICMSUFRemet'])),
      fcpUfDest: valorParaCentavos(texto(icmsTot?.['vFCPUFDest'])),
      pis: valorParaCentavos(texto(icmsTot?.['vPIS'])),
      valorProdutos: valorParaCentavos(texto(icmsTot?.['vProd'])),
      valorFrete: valorParaCentavos(texto(icmsTot?.['vFrete'])),
      valorSeguro: valorParaCentavos(texto(icmsTot?.['vSeg'])),
      desconto: valorParaCentavos(texto(icmsTot?.['vDesc'])),
      outras: valorParaCentavos(texto(icmsTot?.['vOutro'])),
      valorIpi: valorParaCentavos(texto(icmsTot?.['vIPI'])),
      icmsUfDest: valorParaCentavos(texto(icmsTot?.['vICMSUFDest'])),
      totTrib: valorParaCentavos(texto(icmsTot?.['vTotTrib'])),
      cofins: valorParaCentavos(texto(icmsTot?.['vCOFINS'])),
      valorTotal: valorParaCentavos(texto(icmsTot?.['vNF'])),
    },
    transporte: {
      modFrete: texto(transp?.['modFrete']),
      transportadorNome: texto(transporta?.['xNome']),
      transportadorCnpjCpf: cnpjCpf(transporta),
      transportadorIe: texto(transporta?.['IE']),
      transportadorEndereco: texto(transporta?.['xEnder']) ?? texto(objeto(enderTransp)?.['xLgr']),
      transportadorMunicipio: texto(transporta?.['xMun']) ?? texto(objeto(enderTransp)?.['xMun']),
      transportadorUf: texto(transporta?.['UF']) ?? texto(objeto(enderTransp)?.['UF']),
      codigoAntt: texto(veicTransp?.['RNTC']),
      placa: texto(veicTransp?.['placa']),
      ufVeiculo: texto(veicTransp?.['UF']),
      quantidade: texto(vol?.['qVol']),
      especie: texto(vol?.['esp']),
      marca: texto(vol?.['marca']),
      numeracao: texto(vol?.['nVol']),
      pesoBruto: texto(vol?.['pesoB']),
      pesoLiquido: texto(vol?.['pesoL']),
    },
    infoComplementar: texto(infAdic?.['infCpl']),
    infoFisco: texto(infAdic?.['infAdFisco']),
  };
}
