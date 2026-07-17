// Parser estruturado da NFS-e NACIONAL (padrão nacional da RFB, namespace
// http://www.sped.fazenda.gov.br/nfse — a que vem pela distribuição do ADN).
//
// Diferente do parser-fiscal (NF-e/CT-e) e da leitura por IA (NFS-e MUNICIPAL,
// cujo layout varia por prefeitura): a NFS-e nacional tem schema FIXO, então dá
// pra ler direto da estrutura — grátis, determinístico e mais confiável que IA.
// Usado pela rota de importação automática (routes/importar.ts). Reaproveita os
// helpers do parser-fiscal (mesmo XMLParser, mesmas funções texto/objeto/valor).
import { XMLParser } from 'fast-xml-parser';
import { objeto, texto, valorParaCentavos, UFS_VALIDAS } from './parser-fiscal.ts';
import type { DadosDocumentoAmplo } from './parser-pdf.ts';

export type ResultadoNfseNacional =
  | { ok: true; dados: DadosDocumentoAmplo; avisos: string[] }
  // 'evento' = XML de EVENTO (cancelamento/substituição), não é nota a pagar;
  // 'nao_nfse' = não é NFS-e nacional (tenta outro parser); 'sem_valor' =
  // estrutura de NFS-e mas sem valor líquido legível.
  | { ok: false; motivo: 'evento' | 'nao_nfse' | 'sem_valor'; erro: string };

// Extrai a chave de acesso do atributo Id (ex.: Id="NFS<50 dígitos>"). A chave
// da NFS-e nacional tem 50 dígitos (a NF-e tem 44) e usa DV próprio — como vem
// do XML oficial do governo, é autoritativa e não é revalidada aqui.
function chaveDeId(id: string | null): string | null {
  if (!id) return null;
  const digitos = id.replace(/\D/g, '');
  return digitos.length >= 44 ? digitos : null;
}

/**
 * Faz o parse de um XML de NFS-e nacional. Devolve os campos no mesmo contrato
 * das outras leituras (DadosDocumentoAmplo). O `<emit>` da NFS-e nacional é
 * SEMPRE o prestador (emitente da nota) — é o que a Barbieri (tomadora) paga.
 */
export function parseNfseNacional(xmlTexto: string): ResultadoNfseNacional {
  if (!xmlTexto || xmlTexto.trim() === '') {
    return { ok: false, motivo: 'nao_nfse', erro: 'Arquivo vazio.' };
  }

  let doc: Record<string, unknown>;
  try {
    doc = new XMLParser({
      ignoreAttributes: false, // precisamos do Id do infNFSe (traz a chave)
      parseTagValue: false, // tudo string: preserva zeros à esquerda (CNPJ etc.)
      parseAttributeValue: false,
      removeNSPrefix: true,
      trimValues: true,
    }).parse(xmlTexto) as Record<string, unknown>;
  } catch {
    return { ok: false, motivo: 'nao_nfse', erro: 'XML inválido.' };
  }

  // EVENTO (cancelamento/substituição): raiz <evento> — não é nota a pagar.
  if (objeto(doc['evento'])) {
    return { ok: false, motivo: 'evento', erro: 'Documento de evento (não é nota).' };
  }

  // Nota: raiz <NFSe> (às vezes dentro de <nfseProc>).
  const nfseProc = objeto(doc['nfseProc']);
  const nfse = objeto(nfseProc?.['NFSe'] ?? doc['NFSe']);
  const infNFSe = objeto(nfse?.['infNFSe']);
  if (!infNFSe) {
    return { ok: false, motivo: 'nao_nfse', erro: 'Não é uma NFS-e nacional.' };
  }

  const dps = objeto(infNFSe['DPS']);
  const infDPS = objeto(dps?.['infDPS']);

  // Chave de acesso: os dígitos do atributo Id do infNFSe (50 dígitos).
  const chaveAcesso = chaveDeId(texto(infNFSe['@_Id']));

  // Emitente = PRESTADOR (o <emit> da NFS-e nacional).
  const emit = objeto(infNFSe['emit']);
  const emitenteCnpj = texto(emit?.['CNPJ']);
  const emitenteNome = texto(emit?.['xNome']);
  const enderNac = objeto(emit?.['enderNac']);
  const ufBruta = texto(enderNac?.['UF']);
  const ufEmitente = ufBruta && UFS_VALIDAS.has(ufBruta.toUpperCase()) ? ufBruta.toUpperCase() : null;

  // Número: nNFSe (número oficial da NFS-e nacional); fallback nDFSe.
  const numero = texto(infNFSe['nNFSe']) ?? texto(infNFSe['nDFSe']);
  // NFS-e nacional não tem "série" como a NF-e; guardamos a do DPS se houver.
  const serie = texto(infDPS?.['serie']);

  // Valores: vLiq = LÍQUIDO (o que se paga). vTotalRet = total retido.
  const valores = objeto(infNFSe['valores']);
  const vLiq = valorParaCentavos(texto(valores?.['vLiq']));
  const vTotalRet = valorParaCentavos(texto(valores?.['vTotalRet'])) ?? 0;
  if (vLiq === null || vLiq <= 0) {
    return { ok: false, motivo: 'sem_valor', erro: 'NFS-e sem valor líquido legível.' };
  }
  // Bruto (dos serviços, antes das retenções) = líquido + retido — só guardamos
  // quando há retenção (bruto > líquido), igual à regra do resto do sistema.
  const valorBruto = vTotalRet > 0 ? vLiq + vTotalRet : null;

  // Data de emissão: dhEmi do DPS (emissão do documento) > dhProc do infNFSe.
  const dataEmissao = texto(infDPS?.['dhEmi']) ?? texto(infNFSe['dhProc']);

  // Natureza: descrição da tributação nacional (informativo).
  const naturezaOperacao = texto(infNFSe['xTribNac']);

  const avisos: string[] = ['Lida da estrutura da NFS-e nacional.'];
  if (!emitenteNome) avisos.push('Nome do prestador não encontrado — confira.');
  if (!emitenteCnpj) avisos.push('CNPJ do prestador não encontrado — confira.');

  return {
    ok: true,
    avisos,
    dados: {
      tipo: 'nfse',
      chave_acesso: chaveAcesso,
      numero,
      serie,
      emitente_nome: emitenteNome,
      emitente_cnpj: emitenteCnpj,
      uf_emitente: ufEmitente,
      valor: vLiq,
      valor_bruto: valorBruto,
      natureza_operacao: naturezaOperacao,
      data_emissao: dataEmissao,
      vencimento: null,
    },
  };
}
