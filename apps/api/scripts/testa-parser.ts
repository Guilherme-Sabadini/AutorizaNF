// Teste do parser fiscal contra as fixtures geradas por gera-fixtures.mjs.
// Rodar da pasta apps/api com:
//   node --experimental-strip-types scripts/testa-parser.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocumentoFiscal, validarDvChave, ufDaChave } from '../src/lib/parser-fiscal.ts';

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
}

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

// ---------- Resumo ----------
console.log('');
console.log(`Resumo: ${passaram} verificações passaram, ${falhas.length} falharam.`);
if (falhas.length > 0) {
  console.error('Falhas:');
  for (const falha of falhas) console.error(` - ${falha}`);
  process.exit(1);
}
process.exit(0);
