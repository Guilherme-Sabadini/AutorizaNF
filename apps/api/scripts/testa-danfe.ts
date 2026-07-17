// Testes do extrator de dados do DANFE (lib/danfe-dados.ts). Rodar na apps/api:
//   node --experimental-strip-types scripts/testa-danfe.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { montarDanfeNFe } from '../src/lib/danfe-dados.ts';
import { code128cPattern, _CODE128_TABLE } from '../src/lib/codigo-barras.ts';
import { gerarPdfDanfe } from '../src/lib/danfe-pdf.ts';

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

// ---- XML rico (cobre TODOS os campos do DANFE) ----
const XML_RICO = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe><infNFe Id="NFe42260611222333000181550010000123451123456788" versao="4.00">
    <ide><natOp>Venda de mercadoria</natOp><mod>55</mod><serie>2</serie><nNF>987</nNF>
      <tpNF>1</tpNF><dhEmi>2026-06-15T10:00:00-03:00</dhEmi><dhSaiEnt>2026-06-16T08:00:00-03:00</dhSaiEnt></ide>
    <emit><CNPJ>11222333000181</CNPJ><xNome>Oficina Diesel Catarinense LTDA</xNome><IE>123456789</IE><IM>987654</IM>
      <enderEmit><xLgr>Rua das Oficinas</xLgr><nro>100</nro><xBairro>Centro</xBairro>
        <xMun>Joinville</xMun><UF>SC</UF><CEP>89201000</CEP><fone>4733334444</fone></enderEmit></emit>
    <dest><CNPJ>07063949000102</CNPJ><xNome>Barbieri Transportes SA</xNome><IE>ISENTO</IE>
      <enderDest><xLgr>Av Industrial</xLgr><nro>200</nro><xBairro>Distrito</xBairro>
        <xMun>Chapeco</xMun><UF>SC</UF><CEP>89800000</CEP><fone>4999998888</fone></enderDest></dest>
    <entrega><CNPJ>07063949000102</CNPJ><xLgr>Rua Entrega</xLgr><nro>50</nro><xBairro>Industrial</xBairro>
      <xMun>Chapeco</xMun><UF>SC</UF><CEP>89800111</CEP></entrega>
    <det nItem="1"><prod><cProd>P001</cProd><xProd>Pneu 295/80 R22.5</xProd><NCM>40111000</NCM>
        <CFOP>5102</CFOP><uCom>UN</uCom><qCom>2.0000</qCom><vUnCom>450.00</vUnCom><vProd>900.00</vProd><vDesc>0.00</vDesc></prod>
      <imposto><ICMS><ICMS00><CST>00</CST><vBC>900.00</vBC><pICMS>18.00</pICMS><vICMS>162.00</vICMS></ICMS00></ICMS>
        <IPI><IPITrib><pIPI>5.00</pIPI><vIPI>45.00</vIPI></IPITrib></IPI></imposto>
      <infAdProd>Trib aprox R$: 54.29 Fed. Retido na compra: ICMS ST=0,00</infAdProd></det>
    <det nItem="2"><prod><cProd>S001</cProd><xProd>Alinhamento e balanceamento</xProd><NCM>00000000</NCM>
        <CFOP>5933</CFOP><uCom>SV</uCom><qCom>1.0000</qCom><vUnCom>334.56</vUnCom><vProd>334.56</vProd></prod>
      <imposto><ICMS><ICMSSN102><CSOSN>102</CSOSN></ICMSSN102></ICMS></imposto></det>
    <total><ICMSTot><vBC>900.00</vBC><vICMS>162.00</vICMS><vBCST>0.00</vBCST><vST>0.00</vST>
        <vII>0.00</vII><vICMSUFRemet>0.00</vICMSUFRemet><vFCPUFDest>0.00</vFCPUFDest><vPIS>20.37</vPIS>
        <vProd>1234.56</vProd><vFrete>0.00</vFrete><vSeg>0.00</vSeg><vDesc>0.00</vDesc>
        <vOutro>0.00</vOutro><vIPI>45.00</vIPI><vICMSUFDest>0.00</vICMSUFDest><vTotTrib>250.00</vTotTrib>
        <vCOFINS>93.75</vCOFINS><vNF>1279.56</vNF></ICMSTot></total>
    <transp><modFrete>1</modFrete><transporta><CNPJ>99888777000166</CNPJ><xNome>Transportadora X LTDA</xNome></transporta>
      <veicTransp><placa>ABC1D23</placa><UF>SC</UF></veicTransp>
      <vol><qVol>2</qVol><esp>Volume</esp><pesoB>50.000</pesoB><pesoL>48.000</pesoL></vol></transp>
    <infAdic><infCpl>Observacao livre da nota</infCpl><infAdFisco>Informacao ao fisco</infAdFisco></infAdic>
  </infNFe></NFe>
  <protNFe><infProt><nProt>142260000123456</nProt><dhRecbto>2026-06-15T10:05:00-03:00</dhRecbto></infProt></protNFe>
</nfeProc>`;

const d = montarDanfeNFe(XML_RICO);
teste('rico: não é null', d !== null, true);
teste('rico: chave', d?.chave, '42260611222333000181550010000123451123456788');
teste('rico: numero', d?.numero, '987');
teste('rico: serie', d?.serie, '2');
teste('rico: tipoOperacao (saída)', d?.tipoOperacao, '1');
teste('rico: natureza', d?.naturezaOperacao, 'Venda de mercadoria');
teste('rico: data emissão', d?.dataEmissao, '2026-06-15T10:00:00-03:00');
teste('rico: data saída', d?.dataSaidaEntrada, '2026-06-16T08:00:00-03:00');
teste('rico: protocolo', d?.protocolo, '142260000123456');
teste('rico: data protocolo', d?.dataProtocolo, '2026-06-15T10:05:00-03:00');
// Emitente
teste('rico: emitente nome', d?.emitente.nome, 'Oficina Diesel Catarinense LTDA');
teste('rico: emitente CNPJ', d?.emitente.cnpjCpf, '11222333000181');
teste('rico: emitente IE', d?.emitente.ie, '123456789');
teste('rico: emitente município', d?.emitente.endereco.municipio, 'Joinville');
teste('rico: emitente CEP', d?.emitente.endereco.cep, '89201000');
teste('rico: emitente fone', d?.emitente.endereco.fone, '4733334444');
// Destinatário
teste('rico: dest nome', d?.destinatario.nome, 'Barbieri Transportes SA');
teste('rico: dest CNPJ', d?.destinatario.cnpjCpf, '07063949000102');
teste('rico: dest município', d?.destinatario.endereco.municipio, 'Chapeco');
// Itens
teste('rico: 2 itens', d?.itens.length, 2);
teste('rico: item1 código', d?.itens[0].codigo, 'P001');
teste('rico: item1 descrição', d?.itens[0].descricao, 'Pneu 295/80 R22.5');
teste('rico: item1 NCM', d?.itens[0].ncm, '40111000');
teste('rico: item1 CST', d?.itens[0].cst, '00');
teste('rico: item1 CFOP', d?.itens[0].cfop, '5102');
teste('rico: item1 unidade', d?.itens[0].unidade, 'UN');
teste('rico: item1 quantidade', d?.itens[0].quantidade, '2.0000');
teste('rico: item1 vUnit (centavos)', d?.itens[0].valorUnitario, 45000);
teste('rico: item1 vTotal (centavos)', d?.itens[0].valorTotal, 90000);
teste('rico: item1 baseIcms', d?.itens[0].baseIcms, 90000);
teste('rico: item1 vIcms', d?.itens[0].valorIcms, 16200);
teste('rico: item1 vIpi', d?.itens[0].valorIpi, 4500);
teste('rico: item1 alíq ICMS', d?.itens[0].aliqIcms, '18.00');
teste('rico: item2 CSOSN vira CST', d?.itens[1].cst, '102');
teste('rico: item2 CFOP', d?.itens[1].cfop, '5933');
teste('rico: item2 vTotal', d?.itens[1].valorTotal, 33456);
teste('rico: item2 sem ICMS (null)', d?.itens[1].valorIcms, null);
// Totais
teste('rico: total produtos', d?.totais.valorProdutos, 123456);
teste('rico: total IPI', d?.totais.valorIpi, 4500);
teste('rico: total nota', d?.totais.valorTotal, 127956);
teste('rico: total ICMS', d?.totais.valorIcms, 16200);
// Transporte
teste('rico: modFrete', d?.transporte.modFrete, '1');
teste('rico: transportador', d?.transporte.transportadorNome, 'Transportadora X LTDA');
teste('rico: placa', d?.transporte.placa, 'ABC1D23');
teste('rico: uf veículo', d?.transporte.ufVeiculo, 'SC');
teste('rico: peso bruto', d?.transporte.pesoBruto, '50.000');
// Dados adicionais
teste('rico: info complementar', d?.infoComplementar, 'Observacao livre da nota');
teste('rico: info fisco', d?.infoFisco, 'Informacao ao fisco');
// Campos novos (estilo danfeonline)
teste('rico: inscrição municipal', d?.emitente.inscricaoMunicipal, '987654');
teste('rico: fone destinatário', d?.destinatario.endereco.fone, '4999998888');
teste('rico: hora saída (do dhSaiEnt)', d?.horaSaidaEntrada, '08:00:00');
teste('rico: PIS total', d?.totais.pis, 2037);
teste('rico: COFINS total', d?.totais.cofins, 9375);
teste('rico: trib. aproximado total', d?.totais.totTrib, 25000);
teste('rico: item1 infAdProd', d?.itens[0].infAdProd, 'Trib aprox R$: 54.29 Fed. Retido na compra: ICMS ST=0,00');
teste('rico: item1 desconto', d?.itens[0].desconto, 0);
teste('rico: local de entrega não é null', d?.localEntrega !== null, true);
teste('rico: entrega CNPJ', d?.localEntrega?.cnpjCpf, '07063949000102');
teste('rico: entrega município', d?.localEntrega?.endereco.municipio, 'Chapeco');

// ---- Fixture real (mínima): básicos OK, ausentes viram null, sem crash ----
const aqui = dirname(fileURLToPath(import.meta.url));
const xmlFixture = readFileSync(join(aqui, '..', 'fixtures', 'nfe-exemplo.xml'), 'utf8');
const f = montarDanfeNFe(xmlFixture);
teste('fixture: não é null', f !== null, true);
teste('fixture: numero', f?.numero, '12345');
teste('fixture: natureza', f?.naturezaOperacao, 'Venda de mercadoria');
teste('fixture: emitente nome', f?.emitente.nome, 'Oficina Diesel Catarinense LTDA');
teste('fixture: 2 itens', f?.itens.length, 2);
teste('fixture: item1 vTotal', f?.itens[0].valorTotal, 90000);
teste('fixture: item1 NCM ausente = null', f?.itens[0].ncm, null);
teste('fixture: total nota', f?.totais.valorTotal, 123456);
teste('fixture: destinatário ausente = null', f?.destinatario.nome, null);
teste('fixture: protocolo ausente = null', f?.protocolo, null);
teste('fixture: placa ausente = null', f?.transporte.placa, null);
teste(
  'fixture: info complementar',
  f?.infoComplementar,
  'Pagamento em 28 dias. Veiculo BRA2E19 atendido no patio.'
);

// ---- Não-NF-e / lixo -> null (cai no fallback sem DANFE) ----
teste('não-NFe (só uma tag) = null', montarDanfeNFe('<foo>bar</foo>'), null);
teste('vazio = null', montarDanfeNFe(''), null);
teste('XML inválido = null', montarDanfeNFe('<a><b></a>'), null);

// ---- Código de barras Code128-C (lib/codigo-barras.ts) ----
// Integridade da tabela: pega erro de transcrição (o mais provável).
teste('tabela tem 107 entradas', _CODE128_TABLE.length, 107);
const somaModulos = (p: string) => [...p].reduce((s, c) => s + Number(c), 0);
const forasDe11 = _CODE128_TABLE.slice(0, 106).filter((p) => somaModulos(p) !== 11).length;
teste('entradas 0..105 somam 11 módulos', forasDe11, 0);
teste('stop (106) soma 13 módulos', somaModulos(_CODE128_TABLE[106]), 13);
teste('todas as entradas 0..105 têm 6 elementos', _CODE128_TABLE.slice(0, 106).every((p) => p.length === 6), true);

// Vetores determinísticos (Start C + dados + DV + Stop) — validam a codificação
// ponta a ponta (lookup, peso do DV, término).
// '00': Start=105, dado [0] pos1, DV=(105+0)%103=2 -> 105,0,2,106
teste("code128c('00')", code128cPattern('00'), '211232' + '212222' + '222221' + '2331112');
// '1234': dados [12,34] pos1/2, DV=(105+12+68)%103=82 -> 105,12,34,82,106
teste("code128c('1234')", code128cPattern('1234'), '211232' + '112232' + '131123' + '121241' + '2331112');
teste('code128c rejeita ímpar', code128cPattern('123'), null);
teste('code128c rejeita não-dígito', code128cPattern('12ab'), null);

// Chave de 44 dígitos: estrutura (24 símbolos de 6 + stop de 7 = 151 elementos)
const chave44 = '42260611222333000181550010000123451123456788';
const patChave = code128cPattern(chave44);
teste('chave: pattern não é null', patChave !== null, true);
teste('chave: 151 elementos', patChave?.length, 151);
teste('chave: 277 módulos totais', patChave ? somaModulos(patChave) : 0, 277);
teste('chave: começa com Start C', patChave?.slice(0, 6), '211232');
teste('chave: termina com Stop', patChave?.slice(-7), '2331112');

// ---- Gera um DANFE de inspeção (PDF válido, não-vazio) a partir do XML rico ----
if (d) {
  const bytes = await gerarPdfDanfe(d, { geradoEm: '2026-07-13T13:54:29-03:00' });
  teste('PDF: assinatura %PDF', new TextDecoder().decode(bytes.slice(0, 4)), '%PDF');
  teste('PDF: tem tamanho razoável (>2KB)', bytes.length > 2000, true);
  const destino = join(tmpdir(), 'autorizanf-danfe-exemplo.pdf');
  writeFileSync(destino, bytes);
  console.log(`\nDANFE de inspeção salvo em: ${destino}`);
}

console.log(`\n${passou} passou / ${falhou} falhou`);
if (falhou > 0) process.exit(1);
