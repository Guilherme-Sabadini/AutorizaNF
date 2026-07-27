// Teste do parser fiscal contra as fixtures geradas por gera-fixtures.mjs.
// Rodar da pasta apps/api com:
//   node --experimental-strip-types scripts/testa-parser.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocumentoFiscal, validarDvChave, ufDaChave, buscarChaveNoTexto, escalarDecimal, normalizarGtin } from '../src/lib/parser-fiscal.ts';
import {
  normalizarPlaca,
  extrairPlacaDeTexto,
  extrairPlacaDeTextos,
  extrairPlacasDeTexto,
  extrairPlacasDeTextos,
  escolherPlacaComFrota,
} from '../src/lib/placa.ts';
import { ufPorCep } from '../src/lib/cep.ts';

const pastaFixtures = join(import.meta.dirname, '..', 'fixtures');

let passaram = 0;
const falhas: string[] = [];

function verificar(nome: string, condicao: boolean, detalhe?: string): void {
  if (condicao) {
    passaram++;
    console.log(`ok - ${nome}`);
  } else {
    falhas.push(detalhe ? `${nome} (obtido: ${detalhe})` : nome);
    console.error(`FALHOU - ${nome}${detalhe ? ` (obtido: ${detalhe})` : ''}`);
  }
}

// ---------- Caso 1: NF-e válida ----------
console.log('\n--- NF-e (fixtures/nfe-exemplo.xml) ---');
const xmlNfe = readFileSync(join(pastaFixtures, 'nfe-exemplo.xml'), 'utf8');
const rNfe = parseDocumentoFiscal(xmlNfe);
verificar('NF-e: parse ok', rNfe.ok, rNfe.ok ? undefined : rNfe.erro);
if (rNfe.ok) {
  const d = rNfe.dados;
  verificar('NF-e: chave com 44 dígitos', /^\d{44}$/.test(d.chave_acesso), d.chave_acesso);
  verificar('NF-e: DV da chave válido', validarDvChave(d.chave_acesso));
  verificar('NF-e: sem avisos', rNfe.avisos.length === 0, rNfe.avisos.join('; '));
  verificar("NF-e: tipo 'nfe'", d.tipo === 'nfe', d.tipo);
  verificar(
    'NF-e: emitente correto',
    d.emitente_nome === 'Oficina Diesel Catarinense LTDA',
    String(d.emitente_nome)
  );
  verificar(
    'NF-e: CNPJ preservado como string',
    d.emitente_cnpj === '11222333000181',
    String(d.emitente_cnpj)
  );
  verificar('NF-e: valor 123456 centavos', d.valor === 123456, String(d.valor));
  verificar('NF-e: UF do emitente SC', d.uf_emitente === 'SC', String(d.uf_emitente));
  verificar('NF-e: número 12345', d.numero === '12345', String(d.numero));
  verificar('NF-e: série 1', d.serie === '1', String(d.serie));
  verificar(
    'NF-e: natureza da operação',
    d.natureza_operacao === 'Venda de mercadoria',
    String(d.natureza_operacao)
  );
  verificar(
    'NF-e: data de emissão',
    d.data_emissao === '2026-06-15T10:00:00-03:00',
    String(d.data_emissao)
  );
  verificar('NF-e: ufDaChave devolve SC', ufDaChave(d.chave_acesso) === 'SC');

  // Etapa A: itens, infCpl e placa
  verificar('NF-e: 2 itens extraídos', d.itens_descricoes.length === 2, String(d.itens_descricoes.length));
  verificar(
    'NF-e: item 1 traz xProd + infAdProd',
    d.itens_descricoes[0] === 'Pneu 295/80 R22.5 liso — Aplicado no veiculo placa ABC-1234',
    d.itens_descricoes[0]
  );
  verificar(
    'NF-e: item 2 só xProd',
    d.itens_descricoes[1] === 'Alinhamento e balanceamento',
    d.itens_descricoes[1]
  );
  verificar(
    'NF-e: infCpl extraído',
    d.info_complementar !== null && d.info_complementar.includes('BRA2E19'),
    String(d.info_complementar)
  );
  verificar(
    'NF-e: placa dos itens (formato antigo com hífen)',
    extrairPlacaDeTextos([...d.itens_descricoes, d.info_complementar]) === 'ABC1234',
    String(extrairPlacaDeTextos([...d.itens_descricoes, d.info_complementar]))
  );

  // Etapa B: itens com valor (pra mostrar na tela de aprovação do gestor)
  verificar('NF-e: 2 itens com valor', d.itens.length === 2, String(d.itens.length));
  verificar(
    'NF-e: item 1 com valor 90000 centavos',
    d.itens[0].valor === 90000,
    String(d.itens[0].valor)
  );
  verificar(
    'NF-e: item 2 com valor 33456 centavos',
    d.itens[1].valor === 33456,
    String(d.itens[1].valor)
  );

  // Fase 1: vencimento explícito da duplicata (cobr/dup) — usa a PRIMEIRA
  verificar(
    'NF-e: vencimento da 1ª duplicata (2026-07-15)',
    d.vencimento === '2026-07-15',
    String(d.vencimento)
  );
}

// ---------- Caso 2: CT-e válido ----------
console.log('\n--- CT-e (fixtures/cte-exemplo.xml) ---');
const xmlCte = readFileSync(join(pastaFixtures, 'cte-exemplo.xml'), 'utf8');
const rCte = parseDocumentoFiscal(xmlCte);
verificar('CT-e: parse ok', rCte.ok, rCte.ok ? undefined : rCte.erro);
if (rCte.ok) {
  const d = rCte.dados;
  verificar('CT-e: chave com 44 dígitos', /^\d{44}$/.test(d.chave_acesso), d.chave_acesso);
  verificar('CT-e: DV da chave válido', validarDvChave(d.chave_acesso));
  verificar('CT-e: sem avisos', rCte.avisos.length === 0, rCte.avisos.join('; '));
  verificar("CT-e: tipo 'cte'", d.tipo === 'cte', d.tipo);
  verificar(
    'CT-e: emitente correto',
    d.emitente_nome === 'Transportes Mato Grosso LTDA',
    String(d.emitente_nome)
  );
  verificar('CT-e: valor 89010 centavos', d.valor === 89010, String(d.valor));
  verificar('CT-e: UF do emitente MT', d.uf_emitente === 'MT', String(d.uf_emitente));
  verificar('CT-e: número 777', d.numero === '777', String(d.numero));
  verificar('CT-e: ufDaChave devolve MT', ufDaChave(d.chave_acesso) === 'MT');

  // Etapa A: produto predominante, xObs e placa Mercosul
  verificar(
    'CT-e: produto predominante vira item',
    d.itens_descricoes.length === 1 && d.itens_descricoes[0] === 'PECAS AUTOMOTIVAS',
    d.itens_descricoes.join('; ')
  );
  verificar(
    'CT-e: xObs extraído',
    d.info_complementar !== null && d.info_complementar.includes('XYZ9B87'),
    String(d.info_complementar)
  );
  verificar(
    'CT-e: placa Mercosul do xObs',
    extrairPlacaDeTexto(d.info_complementar) === 'XYZ9B87',
    String(extrairPlacaDeTexto(d.info_complementar))
  );

  // Etapa B: CT-e não quebra valor por item — o item único usa o valor total
  verificar(
    'CT-e: item único com valor = valor total (89010 centavos)',
    d.itens.length === 1 && d.itens[0].valor === 89010,
    d.itens.map((i) => `${i.descricao}:${i.valor}`).join('; ')
  );

  // Fase 1: CT-e não tem duplicata — vencimento sempre null (nunca inventado)
  verificar('CT-e: vencimento null (sem cobr/dup)', d.vencimento === null, String(d.vencimento));
}

// ---------- Caso extra: lib de placa (Etapa A3) ----------
console.log('\n--- Placa (lib/placa) ---');
verificar("normalizarPlaca('abc-1234') = ABC1234", normalizarPlaca('abc-1234') === 'ABC1234');
verificar("normalizarPlaca('ABC1D23') = ABC1D23", normalizarPlaca('ABC1D23') === 'ABC1D23');
verificar("normalizarPlaca('ABC 1234') = ABC1234", normalizarPlaca('ABC 1234') === 'ABC1234');
verificar("normalizarPlaca('AB1234') = null (curta)", normalizarPlaca('AB1234') === null);
verificar("normalizarPlaca('ABCD1234') = null (longa)", normalizarPlaca('ABCD1234') === null);
verificar("normalizarPlaca(null) = null", normalizarPlaca(null) === null);
verificar(
  'extrairPlacaDeTexto: acha no meio do texto',
  extrairPlacaDeTexto('manutencao preventiva PLACA: BRA2E19 realizada') === 'BRA2E19'
);
verificar(
  'extrairPlacaDeTexto: formato antigo sem hífen',
  extrairPlacaDeTexto('veiculo abc1234 liberado') === 'ABC1234'
);
verificar(
  'extrairPlacaDeTexto: NÃO aceita espaço como separador (data por extenso)',
  extrairPlacaDeTexto('vencimento JUN 2026 parcela unica') === null
);
verificar(
  'extrairPlacaDeTexto: não pesca dentro da chave de acesso',
  extrairPlacaDeTexto('chave 42260611222333000181550010000123451123456788') === null
);
verificar(
  'extrairPlacaDeTexto: não pesca dentro de código maior',
  extrairPlacaDeTexto('codigo XABC1234Z da peca') === null
);
verificar('extrairPlacaDeTexto: texto sem placa', extrairPlacaDeTexto('troca de oleo e filtros') === null);
verificar('extrairPlacaDeTexto: null', extrairPlacaDeTexto(null) === null);
verificar(
  'extrairPlacaDeTexto: Mercosul COM hífen (caso real RLP-7i69)',
  extrairPlacaDeTexto('servico de guincho placa RLP-7i69 ate a oficina') === 'RLP7I69',
  String(extrairPlacaDeTexto('servico de guincho placa RLP-7i69 ate a oficina'))
);
verificar(
  'extrairPlacaDeTexto: Mercosul colado continua ok',
  extrairPlacaDeTexto('veiculo RLP7I69 liberado') === 'RLP7I69'
);
verificar("normalizarPlaca('RLP-7i69') = RLP7I69", normalizarPlaca('RLP-7i69') === 'RLP7I69');

// ---------- Placa preferindo a FROTA cadastrada ----------
verificar(
  'extrairPlacasDeTexto: acha várias no texto (ordem, sem repetir)',
  JSON.stringify(extrairPlacasDeTexto('placas ABC1D23 e xyz-4567 e ABC1D23')) ===
    JSON.stringify(['ABC1D23', 'XYZ4567']),
  JSON.stringify(extrairPlacasDeTexto('placas ABC1D23 e xyz-4567 e ABC1D23'))
);
verificar(
  'extrairPlacasDeTextos: junta de vários textos sem repetir',
  JSON.stringify(extrairPlacasDeTextos(['veiculo ABC1234', 'reboque ABC1234 e QWE9R88'])) ===
    JSON.stringify(['ABC1234', 'QWE9R88'])
);
verificar(
  'escolherPlacaComFrota: prefere a da frota mesmo não sendo a 1ª',
  escolherPlacaComFrota(['guincho de XYZ9Z99 para ABC1D23'], new Set(['ABC1D23'])) === 'ABC1D23'
);
verificar(
  'escolherPlacaComFrota: sem match na frota → 1ª candidata',
  escolherPlacaComFrota(['guincho de XYZ9Z99 para QWE1R23'], new Set(['ABC1D23'])) === 'XYZ9Z99'
);
verificar(
  'escolherPlacaComFrota: frota vazia → 1ª candidata (comportamento de antes)',
  escolherPlacaComFrota(['veiculo BRA2E19 liberado'], new Set()) === 'BRA2E19'
);
verificar(
  'escolherPlacaComFrota: texto sem placa → null',
  escolherPlacaComFrota(['troca de oleo e filtros'], new Set(['ABC1D23'])) === null
);

// ---------- Caso extra: CEP -> UF (faixas dos Correios) ----------
console.log('\n--- CEP -> UF (lib/cep) ---');
verificar("ufPorCep('89803-604') = SC (Chapecó)", ufPorCep('89803-604') === 'SC', String(ufPorCep('89803-604')));
verificar("ufPorCep('89803604') = SC (sem hífen)", ufPorCep('89803604') === 'SC');
verificar("ufPorCep('01310-100') = SP", ufPorCep('01310-100') === 'SP');
verificar("ufPorCep('69900-000') = AC", ufPorCep('69900-000') === 'AC');
verificar("ufPorCep('69300-000') = RR", ufPorCep('69300-000') === 'RR');
verificar("ufPorCep('73700-000') = GO (faixa alta do DF é GO)", ufPorCep('73700-000') === 'GO');
verificar("ufPorCep('70040-010') = DF", ufPorCep('70040-010') === 'DF');
verificar("ufPorCep('123') = null (curto)", ufPorCep('123') === null);
verificar('ufPorCep(null) = null', ufPorCep(null) === null);

// ---------- Caso 3: entradas inválidas ----------
console.log('\n--- Casos negativos ---');
const rLixo = parseDocumentoFiscal('isto não é um xml de jeito nenhum {]');
verificar('Texto lixo: parse falha (ok=false)', !rLixo.ok);
if (!rLixo.ok) {
  verificar('Texto lixo: mensagem amigável presente', rLixo.erro.length > 0, rLixo.erro);
}

const rXmlGenerico = parseDocumentoFiscal('<coisa><outra>1</outra></coisa>');
verificar('XML genérico (não fiscal): parse falha (ok=false)', !rXmlGenerico.ok);

const rVazio = parseDocumentoFiscal('');
verificar('String vazia: parse falha (ok=false)', !rVazio.ok);

// ---------- Caso 4: DV alterado -> aceita com aviso ----------
console.log('\n--- DV alterado ---');
const casamento = xmlNfe.match(/Id="NFe(\d{44})"/);
verificar('NF-e: chave localizada no XML da fixture', casamento !== null);
if (casamento) {
  const chave = casamento[1] as string;
  const dvErrado = String((Number(chave[43]) + 1) % 10);
  const chaveErrada = chave.slice(0, 43) + dvErrado;
  const xmlDvErrado = xmlNfe.replace(`NFe${chave}`, `NFe${chaveErrada}`);

  verificar('Chave adulterada: validarDvChave = false', !validarDvChave(chaveErrada));

  const rDv = parseDocumentoFiscal(xmlDvErrado);
  verificar('DV errado: parse ainda ok (não bloqueia)', rDv.ok, rDv.ok ? undefined : rDv.erro);
  if (rDv.ok) {
    verificar(
      'DV errado: aviso de dígito verificador presente',
      rDv.avisos.some((aviso) => aviso.toLowerCase().includes('verificador')),
      rDv.avisos.join('; ') || '(sem avisos)'
    );
  }
}

// ---------- Caso 5: busca robusta da chave em texto de PDF ----------
console.log('\n--- buscarChaveNoTexto (leitura de PDF) ---');
if (casamento) {
  const chaveValida = casamento[1] as string;
  const dvErrado = String((Number(chaveValida[43]) + 1) % 10);
  const chaveDvErrado = chaveValida.slice(0, 43) + dvErrado;
  // Agrupada em blocos de 4, como o DANFE imprime embaixo do código de barras
  const chaveAgrupada = chaveValida.replace(/(\d{4})(?=\d)/g, '$1 ');

  const r1 = buscarChaveNoTexto(`DANFE documento auxiliar CHAVE DE ACESSO ${chaveValida} PROTOCOLO 123`);
  verificar('chave após o rótulo: acha e DV ok', r1?.chave === chaveValida && r1?.dvOk === true);

  const r2 = buscarChaveNoTexto(`CHAVE  DE\nACESSO ${chaveValida}`);
  verificar('rótulo com espaço duplo/quebra de linha: acha', r2?.chave === chaveValida);

  const r3 = buscarChaveNoTexto(`Consulte pela chave: ${chaveAgrupada} no site da SEFAZ`);
  verificar('SEM rótulo, dígitos agrupados de 4 em 4: acha pela varredura', r3?.chave === chaveValida && r3?.dvOk === true);

  const r4 = buscarChaveNoTexto(`CHAVE DE ACESSO PROTOCOLO 135240001234567 ${chaveValida}`);
  verificar('números (protocolo) entre o rótulo e a chave: desliza e acha a válida', r4?.chave === chaveValida && r4?.dvOk === true);

  const r5 = buscarChaveNoTexto('Documento sem chave nenhuma, só texto R$ 1.234,56');
  verificar('texto sem chave: null', r5 === null);

  const r6 = buscarChaveNoTexto(`CHAVE DE ACESSO ${chaveDvErrado}`);
  verificar('DV errado: devolve a chave com dvOk=false (usa e avisa)', r6?.chave === chaveDvErrado && r6?.dvOk === false);
}

// ---------- escalarDecimal (fundação do controle de custo) ----------
console.log('\n--- escalarDecimal ---');
verificar('escalarDecimal 2.5 casas4 = 25000', escalarDecimal('2.5', 4) === 25000, String(escalarDecimal('2.5', 4)));
verificar('escalarDecimal 6.1034 casas6 = 6103400', escalarDecimal('6.1034', 6) === 6103400, String(escalarDecimal('6.1034', 6)));
verificar('escalarDecimal 1.0000 casas4 = 10000', escalarDecimal('1.0000', 4) === 10000, String(escalarDecimal('1.0000', 4)));
verificar('escalarDecimal null = null', escalarDecimal(null, 4) === null);
verificar('escalarDecimal texto inválido = null', escalarDecimal('abc', 4) === null);

// ---------- NF-e: captura de quantidade/preço unitário/código (0039) ----------
console.log('\n--- NF-e: itens ricos (qtd, preço unitário, código) ---');
{
  const xmlRico = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe><infNFe Id="NFe42260611222333000181550010000123451123456788" versao="4.00">
    <ide><natOp>Venda</natOp><mod>55</mod><serie>2</serie><nNF>987</nNF>
      <tpNF>1</tpNF><dhEmi>2026-06-15T10:00:00-03:00</dhEmi></ide>
    <emit><CNPJ>11222333000181</CNPJ><xNome>Oficina Diesel Catarinense LTDA</xNome></emit>
    <dest><CNPJ>07063949000102</CNPJ><xNome>Barbieri Transportes SA</xNome></dest>
    <det nItem="1"><prod><cProd>P001</cProd><xProd>Pneu 295/80 R22.5</xProd><NCM>40112010</NCM>
        <uCom>UN</uCom><qCom>2.0000</qCom><vUnCom>450.00</vUnCom><vProd>900.00</vProd></prod></det>
    <det nItem="2"><prod><cProd>DIESEL</cProd><xProd>Oleo Diesel S10</xProd><NCM>27101921</NCM>
        <uCom>LT</uCom><qCom>150.5000</qCom><vUnCom>6.1034</vUnCom><vProd>918.56</vProd></prod></det>
    <det nItem="3"><prod><cProd>F10</cProd><xProd>FILTRO COMB</xProd><NCM>84212300</NCM>
        <uCom>PC</uCom><qCom>1.0000</qCom><vUnCom>65.00</vUnCom><vProd>65.00</vProd></prod>
        <infAdProd>Trib aprox R$: 6,50 Fed</infAdProd></det>
    <total><ICMSTot><vProd>1883.56</vProd><vNF>1883.56</vNF></ICMSTot></total>
  </infNFe></NFe>
</nfeProc>`;
  const r = parseDocumentoFiscal(xmlRico);
  verificar('NF-e rica: parse ok', r.ok, r.ok ? undefined : r.erro);
  if (r.ok) {
    const it = r.dados.itens;
    verificar('Rica: 3 itens', it.length === 3, String(it.length));
    // item 1: pneu, 2 UN a 450,00
    verificar('Rica item1: código P001', it[0].codigo === 'P001', String(it[0].codigo));
    verificar('Rica item1: unidade UN', it[0].unidade === 'UN', String(it[0].unidade));
    verificar('Rica item1: quantidade_e4 20000 (2.0)', it[0].quantidade_e4 === 20000, String(it[0].quantidade_e4));
    verificar('Rica item1: valor_unitario_e6 450000000', it[0].valor_unitario_e6 === 450000000, String(it[0].valor_unitario_e6));
    verificar('Rica item1: valor total 90000 centavos', it[0].valor === 90000, String(it[0].valor));
    // NCM + nome-base (fundação da comparação entre fornecedores)
    verificar('Rica item1: NCM 40112010', it[0].ncm === '40112010', String(it[0].ncm));
    verificar('Rica item1: descricao_base = xProd', it[0].descricao_base === 'Pneu 295/80 R22.5', String(it[0].descricao_base));
    // item 2: diesel, 150,5 LT a 6,1034 (casas que o vProd não guarda)
    verificar('Rica item2: código DIESEL', it[1].codigo === 'DIESEL', String(it[1].codigo));
    verificar('Rica item2: quantidade_e4 1505000 (150.5)', it[1].quantidade_e4 === 1505000, String(it[1].quantidade_e4));
    verificar('Rica item2: valor_unitario_e6 6103400 (6.1034)', it[1].valor_unitario_e6 === 6103400, String(it[1].valor_unitario_e6));
    verificar('Rica item2: valor total 91856 centavos', it[1].valor === 91856, String(it[1].valor));
    verificar('Rica item2: NCM 27101921', it[1].ncm === '27101921', String(it[1].ncm));
    // item 3: infAdProd tem "Trib aprox" → descricao CHEIA junta o lixo, mas
    // descricao_base (xProd puro) fica LIMPO.
    verificar('Rica item3: descricao cheia junta o infAdProd', it[2].descricao === 'FILTRO COMB — Trib aprox R$: 6,50 Fed', it[2].descricao);
    verificar('Rica item3: descricao_base limpa = FILTRO COMB', it[2].descricao_base === 'FILTRO COMB', String(it[2].descricao_base));
    verificar('Rica item3: NCM 84212300', it[2].ncm === '84212300', String(it[2].ncm));
  }
}

// ---------- GTIN + unidade tributável (reforma do custo, Fase 1) ----------
console.log('\n--- GTIN (cEAN) e trio tributável (uTrib/qTrib/vUnTrib) ---');
{
  // normalizarGtin: só aceita GTIN com dígito verificador conferido.
  verificar('GTIN-13 válido passa', normalizarGtin('7894900011517') === '7894900011517');
  verificar('GTIN-13 com DV errado vira null', normalizarGtin('7894900011518') === null);
  verificar('GTIN-8 válido passa', normalizarGtin('40170725') === '40170725');
  verificar('"SEM GTIN" vira null', normalizarGtin('SEM GTIN') === null);
  verificar('GTIN só de zeros vira null', normalizarGtin('0000000000000') === null);
  verificar('comprimento errado (10) vira null', normalizarGtin('1234567890') === null);
  verificar('null/vazio viram null', normalizarGtin(null) === null && normalizarGtin('') === null);

  // XML com o caso clássico: vendido em CAIXA, tributado em UNIDADE. A SEFAZ
  // garante qCom×vUnCom = qTrib×vUnTrib (2×240 = 24×20) — o fator de conversão
  // de embalagem vem auditado no próprio documento.
  const xmlTrib = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe><infNFe Id="NFe42260611222333000181550010000123451123456788" versao="4.00">
    <ide><natOp>Venda</natOp><mod>55</mod><serie>2</serie><nNF>988</nNF>
      <tpNF>1</tpNF><dhEmi>2026-06-16T10:00:00-03:00</dhEmi></ide>
    <emit><CNPJ>11222333000181</CNPJ><xNome>Distribuidora de Pecas LTDA</xNome>
      <enderEmit><xLgr>Rua A</xLgr><nro>10</nro><xBairro>Centro</xBairro>
        <cMun>4204202</cMun><xMun>Chapecó</xMun><UF>SC</UF><CEP>89801-000</CEP></enderEmit></emit>
    <dest><CNPJ>07063949000102</CNPJ><xNome>Barbieri Transportes SA</xNome></dest>
    <det nItem="1"><prod><cProd>FL500</cProd><cEAN>7894900011517</cEAN><xProd>Filtro Lubrificante</xProd><NCM>84212300</NCM>
        <uCom>CX</uCom><qCom>2.0000</qCom><vUnCom>240.00</vUnCom><vProd>480.00</vProd>
        <cEANTrib>7894900011517</cEANTrib><uTrib>UN</uTrib><qTrib>24.0000</qTrib><vUnTrib>20.00</vUnTrib></prod></det>
    <det nItem="2"><prod><cProd>X1</cProd><cEAN>SEM GTIN</cEAN><xProd>Peca sem codigo de barras</xProd><NCM>40112010</NCM>
        <uCom>UN</uCom><qCom>1.0000</qCom><vUnCom>100.00</vUnCom><vProd>100.00</vProd></prod></det>
    <total><ICMSTot><vProd>580.00</vProd><vNF>580.00</vNF></ICMSTot></total>
  </infNFe></NFe>
</nfeProc>`;
  const rt = parseDocumentoFiscal(xmlTrib);
  verificar('Trib: parse ok', rt.ok, rt.ok ? undefined : rt.erro);
  if (rt.ok) {
    const it = rt.dados.itens;
    verificar('Trib item1: gtin validado capturado', it[0].gtin === '7894900011517', String(it[0].gtin));
    verificar('Trib item1: unidade comercial CX', it[0].unidade === 'CX', String(it[0].unidade));
    verificar('Trib item1: unidade_trib UN', it[0].unidade_trib === 'UN', String(it[0].unidade_trib));
    verificar('Trib item1: quantidade_trib_e4 240000 (24)', it[0].quantidade_trib_e4 === 240000, String(it[0].quantidade_trib_e4));
    verificar('Trib item1: valor_unitario_trib_e6 20000000 (R$20)', it[0].valor_unitario_trib_e6 === 20000000, String(it[0].valor_unitario_trib_e6));
    // Invariante da SEFAZ preservada nos inteiros: qCom×vUnCom = qTrib×vUnTrib
    const ladoCom = (it[0].quantidade_e4 ?? 0) * (it[0].valor_unitario_e6 ?? 0);
    const ladoTrib = (it[0].quantidade_trib_e4 ?? 0) * (it[0].valor_unitario_trib_e6 ?? 0);
    verificar('Trib item1: invariante qCom×vUnCom = qTrib×vUnTrib', ladoCom === ladoTrib, `${ladoCom} vs ${ladoTrib}`);
    verificar('Trib item2: "SEM GTIN" vira gtin null', it[1].gtin === null, String(it[1].gtin));
    verificar('Trib item2: sem uTrib → unidade_trib null', it[1].unidade_trib === null, String(it[1].unidade_trib));
    // Mapa de fornecedores (Fase 1): endereço do emitente
    verificar('Geo: cMun IBGE capturado', rt.dados.emitente_cmun === '4204202', String(rt.dados.emitente_cmun));
    verificar('Geo: município com acento', rt.dados.emitente_municipio === 'Chapecó', String(rt.dados.emitente_municipio));
    verificar('Geo: CEP normalizado (8 dígitos, sem hífen)', rt.dados.emitente_cep === '89801000', String(rt.dados.emitente_cep));
  }

  // XML SEM enderEmit (o xmlRico dos outros testes): campos geo viram null.
  const semEnder = parseDocumentoFiscal(xmlTrib.replace(/<enderEmit>[\s\S]*?<\/enderEmit>/, ''));
  verificar('Geo: sem enderEmit → tudo null',
    semEnder.ok && semEnder.dados.emitente_cmun === null && semEnder.dados.emitente_municipio === null && semEnder.dados.emitente_cep === null,
    semEnder.ok ? `${semEnder.dados.emitente_cmun}/${semEnder.dados.emitente_cep}` : semEnder.erro);
}

// ---------- Entrada × saída e destinatário (filtro da porta de entrada) ----------
console.log('\n--- tpNF (entrada × saída) e destinatário ---');
{
  const monta = (tpNF: string, destCnpj: string | null) => `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">
  <NFe><infNFe Id="NFe42260611222333000181550010000123451123456788" versao="4.00">
    <ide><natOp>Venda</natOp><mod>55</mod><serie>2</serie><nNF>987</nNF>
      <tpNF>${tpNF}</tpNF><dhEmi>2026-06-15T10:00:00-03:00</dhEmi></ide>
    <emit><CNPJ>11222333000181</CNPJ><xNome>Fornecedor Teste LTDA</xNome></emit>
    ${destCnpj ? `<dest><CNPJ>${destCnpj}</CNPJ><xNome>Destino</xNome></dest>` : '<dest><CPF>12345678909</CPF><xNome>Pessoa Fisica</xNome></dest>'}
    <det nItem="1"><prod><cProd>P1</cProd><xProd>Peca</xProd><NCM>40112010</NCM>
        <uCom>UN</uCom><qCom>1.0000</qCom><vUnCom>100.00</vUnCom><vProd>100.00</vProd></prod></det>
    <total><ICMSTot><vProd>100.00</vProd><vNF>100.00</vNF></ICMSTot></total>
  </infNFe></NFe>
</nfeProc>`;

  const saida = parseDocumentoFiscal(monta('1', '07063949000180'));
  verificar('tpNF: saída lida como "1"', saida.ok && saida.dados.tipo_operacao === '1',
    saida.ok ? String(saida.dados.tipo_operacao) : saida.erro);
  verificar('Destinatário: CNPJ lido do dest',
    saida.ok && saida.dados.destinatario_cnpj === '07063949000180',
    saida.ok ? String(saida.dados.destinatario_cnpj) : '');

  const entrada = parseDocumentoFiscal(monta('0', '07063949000180'));
  verificar('tpNF: entrada lida como "0"', entrada.ok && entrada.dados.tipo_operacao === '0',
    entrada.ok ? String(entrada.dados.tipo_operacao) : entrada.erro);

  const outroDest = parseDocumentoFiscal(monta('1', '99888777000166'));
  verificar('Destinatário: nota de outra empresa (só transportamos) traz o CNPJ dela',
    outroDest.ok && outroDest.dados.destinatario_cnpj === '99888777000166',
    outroDest.ok ? String(outroDest.dados.destinatario_cnpj) : '');
  verificar('Destinatário: raiz diferente da nossa (07063949) — é o que o filtro barra',
    outroDest.ok && outroDest.dados.destinatario_cnpj!.slice(0, 8) !== '07063949');

  const pessoaFisica = parseDocumentoFiscal(monta('1', null));
  verificar('Destinatário: pessoa física (CPF) vira null, não quebra',
    pessoaFisica.ok && pessoaFisica.dados.destinatario_cnpj === null,
    pessoaFisica.ok ? String(pessoaFisica.dados.destinatario_cnpj) : '');

  // CT-e não tem tpNF nem dest — os dois campos ficam null (não filtramos CT-e).
  const cte = parseDocumentoFiscal(xmlCte);
  verificar('CT-e: tipo_operacao null (não tem tpNF)', cte.ok && cte.dados.tipo_operacao === null,
    cte.ok ? String(cte.dados.tipo_operacao) : cte.erro);
  verificar('CT-e: destinatario_cnpj null', cte.ok && cte.dados.destinatario_cnpj === null,
    cte.ok ? String(cte.dados.destinatario_cnpj) : '');

  // A fixture principal continua íntegra (não quebrei a leitura de sempre).
  verificar('Fixture NF-e de sempre: segue com tpNF/dest lidos',
    rNfe.ok && rNfe.dados.tipo_operacao !== undefined && rNfe.dados.destinatario_cnpj !== undefined);
}

// ---------- Resumo ----------
console.log('');
console.log(`Resumo: ${passaram} verificações passaram, ${falhas.length} falharam.`);
if (falhas.length > 0) {
  console.error('Falhas:');
  for (const falha of falhas) console.error(` - ${falha}`);
  process.exit(1);
}
process.exit(0);
