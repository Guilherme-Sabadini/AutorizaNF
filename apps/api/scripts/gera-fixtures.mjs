// Gera as fixtures de teste (NF-e e CT-e) com chaves de acesso VÁLIDAS.
// Uso: node scripts/gera-fixtures.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Mesma lógica de DV do parser: módulo 11, pesos 2..9 ciclando da DIREITA pra esquerda
function calcularDv(corpo43) {
  let peso = 2;
  let soma = 0;
  for (let i = corpo43.length - 1; i >= 0; i--) {
    soma += Number(corpo43[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return resto === 0 || resto === 1 ? 0 : 11 - resto;
}

// Chave = cUF(2) + AAMM(4) + CNPJ(14) + mod(2) + serie(3) + numero(9) + tpEmis(1) + codigo(8) + DV(1)
function montarChave({ cUF, aamm, cnpj, modelo, serie, numero, tpEmis, codigo }) {
  const corpo =
    cUF +
    aamm +
    cnpj +
    modelo +
    serie.padStart(3, '0') +
    numero.padStart(9, '0') +
    tpEmis +
    codigo.padStart(8, '0');
  if (!/^\d{43}$/.test(corpo)) {
    throw new Error(`Corpo da chave inválido (${corpo.length} caracteres): ${corpo}`);
  }
  return corpo + String(calcularDv(corpo));
}

// NF-e: emitente de SC (42), competência 06/2026, modelo 55
const chaveNfe = montarChave({
  cUF: '42',
  aamm: '2606',
  cnpj: '11222333000181',
  modelo: '55',
  serie: '1',
  numero: '12345',
  tpEmis: '1',
  codigo: '12345678',
});

// CT-e: emitente de MT (51), modelo 57
const chaveCte = montarChave({
  cUF: '51',
  aamm: '2606',
  cnpj: '22333444000155',
  modelo: '57',
  serie: '1',
  numero: '777',
  tpEmis: '1',
  codigo: '87654321',
});

const xmlNfe = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe Id="NFe${chaveNfe}" versao="4.00">
      <ide>
        <cUF>42</cUF>
        <cNF>12345678</cNF>
        <natOp>Venda de mercadoria</natOp>
        <mod>55</mod>
        <serie>1</serie>
        <nNF>12345</nNF>
        <dhEmi>2026-06-15T10:00:00-03:00</dhEmi>
      </ide>
      <emit>
        <CNPJ>11222333000181</CNPJ>
        <xNome>Oficina Diesel Catarinense LTDA</xNome>
        <enderEmit>
          <xMun>Joinville</xMun>
          <UF>SC</UF>
        </enderEmit>
      </emit>
      <det nItem="1">
        <prod>
          <xProd>Pneu 295/80 R22.5 liso</xProd>
          <vProd>900.00</vProd>
        </prod>
        <infAdProd>Aplicado no veiculo placa ABC-1234</infAdProd>
      </det>
      <det nItem="2">
        <prod>
          <xProd>Alinhamento e balanceamento</xProd>
          <vProd>334.56</vProd>
        </prod>
      </det>
      <total>
        <ICMSTot>
          <vNF>1234.56</vNF>
        </ICMSTot>
      </total>
      <cobr>
        <dup>
          <nDup>001</nDup>
          <dVenc>2026-07-15</dVenc>
          <vDup>617.28</vDup>
        </dup>
        <dup>
          <nDup>002</nDup>
          <dVenc>2026-08-15</dVenc>
          <vDup>617.28</vDup>
        </dup>
      </cobr>
      <infAdic>
        <infCpl>Pagamento em 28 dias. Veiculo BRA2E19 atendido no patio.</infCpl>
      </infAdic>
    </infNFe>
  </NFe>
</nfeProc>
`;

const xmlCte = `<?xml version="1.0" encoding="UTF-8"?>
<cteProc xmlns="http://www.portalfiscal.inf.br/cte" versao="4.00">
  <CTe>
    <infCte Id="CTe${chaveCte}" versao="4.00">
      <ide>
        <cUF>51</cUF>
        <natOp>Prestacao de servico de transporte</natOp>
        <mod>57</mod>
        <serie>1</serie>
        <nCT>777</nCT>
        <dhEmi>2026-06-20T08:30:00-04:00</dhEmi>
      </ide>
      <compl>
        <xObs>Coleta agendada. Placa do cavalo: XYZ9B87.</xObs>
      </compl>
      <emit>
        <CNPJ>22333444000155</CNPJ>
        <xNome>Transportes Mato Grosso LTDA</xNome>
        <enderEmit>
          <xMun>Cuiaba</xMun>
          <UF>MT</UF>
        </enderEmit>
      </emit>
      <vPrest>
        <vTPrest>890.10</vTPrest>
        <vRec>890.10</vRec>
      </vPrest>
      <infCTeNorm>
        <infCarga>
          <proPred>PECAS AUTOMOTIVAS</proPred>
        </infCarga>
      </infCTeNorm>
    </infCte>
  </CTe>
</cteProc>
`;

const pastaFixtures = join(import.meta.dirname, '..', 'fixtures');
mkdirSync(pastaFixtures, { recursive: true });
writeFileSync(join(pastaFixtures, 'nfe-exemplo.xml'), xmlNfe, 'utf8');
writeFileSync(join(pastaFixtures, 'cte-exemplo.xml'), xmlCte, 'utf8');

console.log('Fixtures geradas em:', pastaFixtures);
console.log('Chave NF-e:', chaveNfe, `(${chaveNfe.length} dígitos)`);
console.log('Chave CT-e:', chaveCte, `(${chaveCte.length} dígitos)`);
