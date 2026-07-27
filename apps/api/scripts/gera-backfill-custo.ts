// Gera o SQL do BACKFILL de produção da reforma do Custo (26/07/2026):
// reconstrói a nota_itens de TODAS as NF-e de XML a partir dos snapshots
// baixados do R2, com as colunas novas (gtin + trio tributável), e reatribui
// os itens canônicos com o MESMO planejador do sistema (escada com GTIN).
//
// É a rota POST /reprocessar-itens executada por fora (sem sessão admin),
// com uma diferença de propósito: reprocessa TODAS as notas-alvo (a rota só
// pega quem não tem descricao_base — nota já migrada nunca ganharia gtin).
//
// Todo texto vai HEX-ENCODADO (CAST(unhex('..') AS TEXT)) porque o --command
// do wrangler no PowerShell corrompe acento (lição da carga da frota).
// Blocos de ~7KB, e o DELETE+INSERTs de cada nota nunca se separam de bloco.
//
//   node --experimental-strip-types scripts/gera-backfill-custo.ts <pasta-backfill>
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocumentoFiscal } from '../src/lib/parser-fiscal.ts';
import { planejarCanonicos, type ItemParaCanonico } from '../src/lib/canonico.ts';

const dir = process.argv[2];
if (!dir) {
  console.error('Uso: node --experimental-strip-types scripts/gera-backfill-custo.ts <pasta-backfill>');
  process.exit(1);
}

const lerResultados = (arquivo: string): Array<Record<string, unknown>> => {
  // Out-File do PowerShell grava UTF-8 COM BOM — tira antes de parsear.
  const bruto = JSON.parse(readFileSync(join(dir, arquivo), 'utf8').replace(/^﻿/, ''));
  return (Array.isArray(bruto) ? bruto[0]?.results : bruto.results) ?? [];
};

const notas = lerResultados('notas-alvo.json') as Array<{
  id: string;
  emitente_cnpj: string | null;
  chave: string;
  criada_em: string;
}>;
const ccRows = lerResultados('cc.json') as Array<{
  emitente_cnpj: string;
  codigo: string;
  item_canonico_id: string;
}>;
const chavesRows = lerResultados('backup-chaves.json') as Array<{
  chave: string;
  item_canonico_id: string;
}>;

const cc = new Map(ccRows.map((r) => [`${r.emitente_cnpj}|${r.codigo}`, r.item_canonico_id]));
const chaves = new Map(chavesRows.map((r) => [r.chave, r.item_canonico_id]));

// Texto sempre em hex (ASCII puro na linha de comando — acento intacto).
const T = (s: string | null | undefined): string =>
  s == null ? 'NULL' : `CAST(unhex('${Buffer.from(String(s), 'utf8').toString('hex')}') AS TEXT)`;
const N = (v: number | null | undefined): string => (v == null ? 'NULL' : String(v));

const grupos: string[][] = []; // cada grupo = statements de UMA nota (indivisível)
const itensParaCanonico: ItemParaCanonico[] = [];
let pulados = 0;
let semItens = 0;
let totalItens = 0;

for (const nota of notas) {
  const caminhoXml = join(dir, 'xml', `${nota.id}.xml`);
  if (!existsSync(caminhoXml)) {
    console.error(`SEM XML: ${nota.id} (${nota.chave})`);
    pulados++;
    continue;
  }
  const r = parseDocumentoFiscal(readFileSync(caminhoXml, 'utf8'));
  // Mesma regra da rota: só apaga+regrava quando o parse RENDE itens — uma
  // falha nunca destrói o que já estava lá.
  if (!r.ok || r.dados.tipo !== 'nfe' || r.dados.itens.length === 0) {
    semItens++;
    continue;
  }
  const stmts = [`DELETE FROM nota_itens WHERE nota_id='${nota.id}'`];
  r.dados.itens.forEach((it, idx) => {
    const id = crypto.randomUUID();
    stmts.push(
      `INSERT INTO nota_itens (id, nota_id, emitente_cnpj, indice, codigo, ncm, descricao, descricao_base, unidade, quantidade_e4, valor_unitario_e6, valor_total, criada_em, gtin, unidade_trib, quantidade_trib_e4, valor_unitario_trib_e6) VALUES ('${id}','${nota.id}',${T(nota.emitente_cnpj)},${idx},${T(it.codigo)},${T(it.ncm)},${T(it.descricao)},${T(it.descricao_base)},${T(it.unidade)},${N(it.quantidade_e4)},${N(it.valor_unitario_e6)},${N(it.valor)},'${nota.criada_em}',${T(it.gtin)},${T(it.unidade_trib)},${N(it.quantidade_trib_e4)},${N(it.valor_unitario_trib_e6)})`
    );
    itensParaCanonico.push({
      id,
      emitente_cnpj: nota.emitente_cnpj,
      codigo: it.codigo ?? null,
      ncm: it.ncm ?? null,
      descricao_base: it.descricao_base ?? null,
      descricao: it.descricao,
      unidade: it.unidade ?? null,
      gtin: it.gtin ?? null,
    });
    totalItens++;
  });
  grupos.push(stmts);
}

// Canônicos: o MESMO planejador do sistema (degrau GTIN incluído), alimentado
// com o estado ATUAL de produção — merges manuais são preservados porque os
// ids dos canônicos existentes não mudam.
const plano = planejarCanonicos(itensParaCanonico, chaves, cc, () => crypto.randomUUID());
const agora = new Date().toISOString();
for (const c of plano.novosCanonicos) {
  grupos.push([
    `INSERT INTO itens_canonicos (id, nome, unidade_canonica, ncm, criado_em, atualizado_em) VALUES ('${c.id}',${T(c.nome)},${T(c.unidade)},${T(c.ncm)},'${agora}','${agora}')`,
  ]);
}
for (const k of plano.novasChaves) {
  grupos.push([
    `INSERT INTO item_canonico_chave (chave, item_canonico_id) VALUES (${T(k.chave)},'${k.id}') ON CONFLICT(chave) DO NOTHING`,
  ]);
}
for (const u of plano.updates) {
  grupos.push([`UPDATE nota_itens SET item_canonico_id='${u.canonicoId}' WHERE id='${u.itemId}'`]);
}

// Empacota em blocos de ~7KB (grupo nunca se divide; grupo gigante vira bloco próprio).
const pastaSql = join(dir, 'sql');
mkdirSync(pastaSql, { recursive: true });
const blocos: string[] = [];
let atual: string[] = [];
let tam = 0;
for (const g of grupos) {
  const pedaco = g.join('; ');
  if (tam > 0 && tam + pedaco.length > 7000) {
    blocos.push(atual.join('; '));
    atual = [];
    tam = 0;
  }
  atual.push(pedaco);
  tam += pedaco.length + 2;
}
if (atual.length > 0) blocos.push(atual.join('; '));
blocos.forEach((b, i) => {
  writeFileSync(join(pastaSql, `bloco-${String(i + 1).padStart(4, '0')}.sql`), b + ';');
});

console.log(
  JSON.stringify(
    {
      notas_alvo: notas.length,
      notas_regravadas: grupos.length ? notas.length - pulados - semItens : 0,
      sem_xml: pulados,
      sem_itens_no_parse: semItens,
      itens_gerados: totalItens,
      canonicos_novos: plano.novosCanonicos.length,
      chaves_novas: plano.novasChaves.length,
      updates_canonico: plano.updates.length,
      blocos: blocos.length,
    },
    null,
    2
  )
);
