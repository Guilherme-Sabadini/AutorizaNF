// Gera o SQL da FUNDAÇÃO GEOGRÁFICA (Mapa de fornecedores, Fase 1):
//  1. seed dos 5.570 municípios (kelvins/municipios-brasileiros, MIT) com
//     lat/lng — UF derivada dos 2 primeiros dígitos do código IBGE;
//  2. backfill de notas.emitente_cmun/municipio/cep lendo os snapshots XML
//     já baixados (mesma pasta do backfill do custo);
//  3. fornecedores.cmun/municipio pela nota MAIS RECENTE de cada CNPJ.
// Texto sempre HEX (CAST(unhex()..)) — o --command corrompe acento.
//   node --experimental-strip-types scripts/gera-seed-geo.ts <pasta-backfill>
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocumentoFiscal } from '../src/lib/parser-fiscal.ts';

const dir = process.argv[2];
if (!dir) { console.error('informe a pasta'); process.exit(1); }

const UF_POR_CODIGO: Record<string, string> = {
  '11': 'RO', '12': 'AC', '13': 'AM', '14': 'RR', '15': 'PA', '16': 'AP', '17': 'TO',
  '21': 'MA', '22': 'PI', '23': 'CE', '24': 'RN', '25': 'PB', '26': 'PE', '27': 'AL',
  '28': 'SE', '29': 'BA', '31': 'MG', '32': 'ES', '33': 'RJ', '35': 'SP', '41': 'PR',
  '42': 'SC', '43': 'RS', '50': 'MS', '51': 'MT', '52': 'GO', '53': 'DF',
};
const T = (s: string | null | undefined): string =>
  s == null ? 'NULL' : `CAST(unhex('${Buffer.from(String(s), 'utf8').toString('hex')}') AS TEXT)`;

const grupos: string[][] = [];

// ---- 1. municípios ----
const linhas = readFileSync(join(dir, 'municipios.csv'), 'utf8').replace(/^﻿/, '').split('\n');
let municipios = 0;
for (const linha of linhas.slice(1)) {
  const c = linha.trim().split(',');
  if (c.length < 4) continue;
  const [codigo, nome, lat, lng] = c;
  const uf = UF_POR_CODIGO[codigo.slice(0, 2)];
  if (!uf || !/^\d{7}$/.test(codigo)) continue;
  grupos.push([
    `INSERT OR REPLACE INTO municipios (codigo_ibge, nome, uf, latitude, longitude) VALUES ('${codigo}',${T(nome)},'${uf}',${Number(lat)},${Number(lng)})`,
  ]);
  municipios++;
}

// ---- 2. notas (dos snapshots) + 3. fornecedores ----
let notasGeo = 0;
const porCnpj = new Map<string, { criada_em: string; cmun: string; municipio: string | null }>();
const alvoBruto = JSON.parse(readFileSync(join(dir, 'notas-alvo.json'), 'utf8').replace(/^﻿/, ''));
const notas = (alvoBruto[0]?.results ?? []) as Array<{ id: string; emitente_cnpj: string | null; criada_em: string }>;
for (const nota of notas) {
  const caminho = join(dir, 'xml', `${nota.id}.xml`);
  if (!existsSync(caminho)) continue;
  const r = parseDocumentoFiscal(readFileSync(caminho, 'utf8'));
  if (!r.ok || !r.dados.emitente_cmun) continue;
  grupos.push([
    `UPDATE notas SET emitente_cmun='${r.dados.emitente_cmun}', emitente_municipio=${T(r.dados.emitente_municipio)}, emitente_cep=${r.dados.emitente_cep ? `'${r.dados.emitente_cep}'` : 'NULL'} WHERE id='${nota.id}'`,
  ]);
  notasGeo++;
  if (nota.emitente_cnpj) {
    const atual = porCnpj.get(nota.emitente_cnpj);
    if (!atual || nota.criada_em > atual.criada_em) {
      porCnpj.set(nota.emitente_cnpj, {
        criada_em: nota.criada_em,
        cmun: r.dados.emitente_cmun,
        municipio: r.dados.emitente_municipio,
      });
    }
  }
}
for (const [cnpj, loc] of porCnpj) {
  grupos.push([
    `UPDATE fornecedores SET cmun='${loc.cmun}', municipio=${T(loc.municipio)} WHERE cnpj='${cnpj}'`,
  ]);
}

// ---- empacota (~7KB, grupo indivisível) ----
const pastaSql = join(dir, 'sql-geo');
mkdirSync(pastaSql, { recursive: true });
const blocos: string[] = [];
let atual: string[] = [];
let tam = 0;
for (const g of grupos) {
  const pedaco = g.join('; ');
  if (tam > 0 && tam + pedaco.length > 7000) { blocos.push(atual.join('; ')); atual = []; tam = 0; }
  atual.push(pedaco);
  tam += pedaco.length + 2;
}
if (atual.length > 0) blocos.push(atual.join('; '));
blocos.forEach((b, i) => writeFileSync(join(pastaSql, `geo-${String(i + 1).padStart(4, '0')}.sql`), b + ';'));

console.log(JSON.stringify({ municipios, notas_com_geo: notasGeo, fornecedores: porCnpj.size, blocos: blocos.length }));
