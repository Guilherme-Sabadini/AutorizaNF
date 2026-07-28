// Testes das partes PURAS do robô de NF-e na nuvem (lib/dfe-robo.ts):
// envelope SOAP, parse da resposta da distribuição, gunzip base64 e data.
//   node --experimental-strip-types scripts/testa-dfe.ts   (na pasta apps/api)
import { gzipSync } from 'node:zlib';
import {
  montarSoapDfe,
  parseRetDist,
  gunzipBase64,
  dataDoDocumento,
  DATA_MINIMA_DFE,
  LIMITE_CONSNSU,
} from '../src/lib/dfe-robo.ts';

let passou = 0;
let falhou = 0;

function teste(nome: string, obtido: unknown, esperado: unknown) {
  if (JSON.stringify(obtido) === JSON.stringify(esperado)) {
    passou++;
  } else {
    falhou++;
    console.error(
      `FALHOU: ${nome}\n  esperado: ${JSON.stringify(esperado)}\n  obtido:   ${JSON.stringify(obtido)}`
    );
  }
}

// ---- Envelope SOAP ----
const soapDist = montarSoapDfe('07063949000260', 'dist', 476789);
teste('dist: CNPJ no envelope', soapDist.includes('<CNPJ>07063949000260</CNPJ>'), true);
teste('dist: ultNSU com 15 dígitos', soapDist.includes('<ultNSU>000000000476789</ultNSU>'), true);
teste('dist: modo distNSU', soapDist.includes('<distNSU>'), true);
teste('dist: sem consNSU', soapDist.includes('<consNSU>'), false);
teste('dist: producao', soapDist.includes('<tpAmb>1</tpAmb>'), true);

const soapCons = montarSoapDfe('07063949000260', 'cons', 476790);
teste('cons: NSU com 15 dígitos', soapCons.includes('<NSU>000000000476790</NSU>'), true);
teste('cons: modo consNSU', soapCons.includes('<consNSU>'), true);
teste('cons: sem distNSU', soapCons.includes('<distNSU>'), false);

// ---- Parse da resposta ----
const b64Doc = gzipSync(
  Buffer.from('<procNFe xmlns="http://www.portalfiscal.inf.br/nfe"><dhEmi>2026-07-25T14:00:00-03:00</dhEmi></procNFe>')
).toString('base64');

const resposta138 = `<?xml version="1.0"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body>
<nfeDistDFeInteresseResponse><nfeDistDFeInteresseResult>
<retDistDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">
<tpAmb>1</tpAmb><verAplic>1.6.0</verAplic><cStat>138</cStat><xMotivo>Documento(s) localizado(s)</xMotivo>
<dhResp>2026-07-27T15:00:00-03:00</dhResp><ultNSU>000000000476791</ultNSU><maxNSU>000000000477215</maxNSU>
<loteDistDFeInt><docZip NSU="000000000476790" schema="resNFe_v1.01.xsd">${b64Doc}</docZip>
<docZip NSU="000000000476791" schema="procNFe_v4.00.xsd">${b64Doc}</docZip></loteDistDFeInt>
</retDistDFeInt></nfeDistDFeInteresseResult></nfeDistDFeInteresseResponse></soap:Body></soap:Envelope>`;

const r138 = parseRetDist(resposta138);
teste('138: cStat', r138?.cStat, '138');
teste('138: ultNSU', r138?.ultNSU, 476791);
teste('138: maxNSU', r138?.maxNSU, 477215);
teste('138: 2 docs', r138?.docs.length, 2);
teste('138: NSU do 1º doc', r138?.docs[0]?.nsu, 476790);
teste('138: schema do 2º doc', r138?.docs[1]?.schema, 'procNFe_v4.00.xsd');

const resposta656 = `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body>
<retDistDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">
<cStat>656</cStat><xMotivo>Rejeicao: Consumo Indevido</xMotivo>
<ultNSU>000000000477215</ultNSU><maxNSU>000000000000000</maxNSU>
</retDistDFeInt></soap:Body></soap:Envelope>`;
const r656 = parseRetDist(resposta656);
teste('656: cStat', r656?.cStat, '656');
teste('656: ponteiro do servidor', r656?.ultNSU, 477215);
teste('656: sem docs', r656?.docs.length, 0);

teste('resposta sem retDistDFeInt → null', parseRetDist('<html>erro</html>'), null);

// Com prefixo de namespace nos elementos (tolerância)
const comPrefixo = `<x><nfe:retDistDFeInt versao="1.01"><nfe:cStat>137</nfe:cStat><nfe:xMotivo>Nenhum documento localizado</nfe:xMotivo><nfe:ultNSU>10</nfe:ultNSU><nfe:maxNSU>10</nfe:maxNSU></nfe:retDistDFeInt></x>`;
const rPrefixo = parseRetDist(comPrefixo);
teste('prefixo ns: cStat 137', rPrefixo?.cStat, '137');
teste('prefixo ns: ultNSU', rPrefixo?.ultNSU, 10);

// ---- Gunzip + data ----
const conteudo = await gunzipBase64(b64Doc);
const texto = new TextDecoder().decode(conteudo);
teste('gunzip: round-trip', texto.includes('<dhEmi>2026-07-25T14:00:00-03:00</dhEmi>'), true);
teste('data: dhEmi', dataDoDocumento(texto), '2026-07-25');
teste('data: dhEvento (fallback)', dataDoDocumento('<a><dhEvento>2026-07-01T00:00:00-03:00</dhEvento></a>'), '2026-07-01');
teste('data: sem data → null', dataDoDocumento('<a><b>x</b></a>'), null);

// ---- Constantes que o resto do sistema assume ----
teste('corte de data igual ao robô local', DATA_MINIMA_DFE, '2026-07-13');
teste('teto de consNSU = 20/hora (regra medida na SEFAZ)', LIMITE_CONSNSU, 20);

console.log(`\n${passou} passou / ${falhou} falhou`);
process.exit(falhou > 0 ? 1 : 0);
