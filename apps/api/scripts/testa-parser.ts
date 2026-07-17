// Teste do parser fiscal contra as fixtures geradas por gera-fixtures.mjs.
// Rodar da pasta apps/api com:
//   node --experimental-strip-types scripts/testa-parser.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocumentoFiscal, validarDvChave, ufDaChave, buscarChaveNoTexto } from '../src/lib/parser-fiscal.ts';
import { normalizarPlaca, extrairPlacaDeTexto, extrairPlacaDeTextos } from '../src/lib/placa.ts';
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

// ---------- Resumo ----------
console.log('');
console.log(`Resumo: ${passaram} verificações passaram, ${falhas.length} falharam.`);
if (falhas.length > 0) {
  console.error('Falhas:');
  for (const falha of falhas) console.error(` - ${falha}`);
  process.exit(1);
}
process.exit(0);
