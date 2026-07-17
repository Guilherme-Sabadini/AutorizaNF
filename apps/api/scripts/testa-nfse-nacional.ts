// Testes do parser estruturado da NFS-e nacional (lib/parser-nfse-nacional.ts):
//   node --experimental-strip-types scripts/testa-nfse-nacional.ts   (em apps/api)
import { parseNfseNacional } from '../src/lib/parser-nfse-nacional.ts';

let passou = 0;
let falhou = 0;

function teste(nome: string, obtido: unknown, esperado: unknown) {
  if (JSON.stringify(obtido) === JSON.stringify(esperado)) {
    passou++;
  } else {
    falhou++;
    console.error(`FALHOU: ${nome}\n  esperado: ${JSON.stringify(esperado)}\n  obtido:   ${JSON.stringify(obtido)}`);
  }
}

// Chave real de uma NFS-e nacional (DV válido) — a mesma do exemplo baixado.
const CHAVE = '35095022237122304000131000000000000123071454993844';

// NFS-e nacional SEM retenção (vLiq = 140,00; vTotalRet = 0)
const NFSE_SEM_RET = `<?xml version="1.0" encoding="utf-8"?><NFSe versao="1.00" xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${CHAVE}"><nNFSe>12</nNFSe><nDFSe>12400</nDFSe><xTribNac>Outros serviços de transporte</xTribNac><dhProc>2023-07-17T11:42:43-03:00</dhProc><emit><CNPJ>37122304000131</CNPJ><xNome>WELLINGTON FERREIRA DE SOUZA</xNome><enderNac><cMun>3509502</cMun><UF>SP</UF><CEP>13069003</CEP></enderNac></emit><valores><vTotalRet>0.00</vTotalRet><vLiq>140.00</vLiq></valores><DPS versao="1.00"><infDPS Id="DPS35..."><dhEmi>2023-07-14T09:00:00-03:00</dhEmi><serie>900</serie><nDPS>1</nDPS></infDPS></DPS></infNFSe></NFSe>`;

// NFS-e nacional COM retenção (vLiq = 920,00; vTotalRet = 80,00 -> bruto 1000,00)
const NFSE_COM_RET = `<?xml version="1.0" encoding="utf-8"?><NFSe versao="1.00" xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${CHAVE}"><nNFSe>77</nNFSe><dhProc>2026-02-10T10:00:00-03:00</dhProc><emit><CNPJ>12345678000195</CNPJ><xNome>OFICINA EXEMPLO LTDA</xNome><enderNac><UF>SC</UF></enderNac></emit><valores><vTotalRet>80.00</vTotalRet><vLiq>920.00</vLiq></valores><DPS><infDPS><dhEmi>2026-02-09T08:00:00-03:00</dhEmi></infDPS></DPS></infNFSe></NFSe>`;

// EVENTO (cancelamento) — raiz <evento>
const EVENTO = `<?xml version="1.0" encoding="utf-8"?><evento versao="1.00" xmlns="http://www.sped.fazenda.gov.br/nfse"><infEvento Id="EVT123"><nSeqEvento>0</nSeqEvento></infEvento></evento>`;

// NF-e (não é NFS-e nacional)
const NAO_NFSE = `<?xml version="1.0"?><nfeProc><NFe><infNFe Id="NFe123"></infNFe></NFe></nfeProc>`;

// ---- NFS-e sem retenção ----
const r1 = parseNfseNacional(NFSE_SEM_RET);
teste('sem retenção: ok', r1.ok, true);
if (r1.ok) {
  teste('chave extraída e validada', r1.dados.chave_acesso, CHAVE);
  teste('tipo nfse', r1.dados.tipo, 'nfse');
  teste('emitente = prestador (nome)', r1.dados.emitente_nome, 'WELLINGTON FERREIRA DE SOUZA');
  teste('emitente CNPJ (14 dígitos)', r1.dados.emitente_cnpj, '37122304000131');
  teste('UF do prestador', r1.dados.uf_emitente, 'SP');
  teste('número = nNFSe', r1.dados.numero, '12');
  teste('valor líquido em centavos', r1.dados.valor, 14000);
  teste('sem retenção -> valor_bruto null', r1.dados.valor_bruto, null);
  teste('data de emissão = dhEmi do DPS', r1.dados.data_emissao, '2023-07-14T09:00:00-03:00');
}

// ---- NFS-e com retenção ----
const r2 = parseNfseNacional(NFSE_COM_RET);
teste('com retenção: ok', r2.ok, true);
if (r2.ok) {
  teste('valor = líquido (920,00)', r2.dados.valor, 92000);
  teste('valor_bruto = líquido + retido (1000,00)', r2.dados.valor_bruto, 100000);
  teste('UF SC', r2.dados.uf_emitente, 'SC');
}

// ---- EVENTO ----
const r3 = parseNfseNacional(EVENTO);
teste('evento: não ok', r3.ok, false);
if (!r3.ok) teste('evento: motivo evento', r3.motivo, 'evento');

// ---- não é NFS-e ----
const r4 = parseNfseNacional(NAO_NFSE);
teste('nf-e: não ok', r4.ok, false);
if (!r4.ok) teste('nf-e: motivo nao_nfse', r4.motivo, 'nao_nfse');

// ---- lixo ----
const r5 = parseNfseNacional('isto não é xml');
teste('lixo: não ok', r5.ok, false);

console.log(`\nNFS-e nacional: ${passou} passaram, ${falhou} falharam.`);
if (falhou > 0) process.exit(1);
