// Testes do orçamento diário de IA (lib/ia-orcamento.ts — freio de custo 10/08):
//   node --experimental-strip-types scripts/testa-orcamento.ts   (em apps/api)
//
// D1 falso em memória: implementa só o que o módulo usa (INSERT ON CONFLICT
// incrementando e os dois SELECTs de soma), mais um modo "quebrado" pra provar
// o fail-open (erro de banco nunca trava o funil).
import {
  registrarGastoIa,
  orcamentoIaDisponivel,
  gastoDeHoje,
} from '../src/lib/ia-orcamento.ts';

let passou = 0;
let falhou = 0;
function ok(cond: boolean, nome: string) {
  if (cond) passou++;
  else {
    falhou++;
    console.error('FALHOU:', nome);
  }
}

/** D1 falso: contadores por (dia|finalidade|pesada). */
function fakeDb(opts?: { quebrado?: boolean }) {
  const linhas = new Map<string, number>();
  const db = {
    prepare(sql: string) {
      const s = sql.replace(/\s+/g, ' ').trim();
      return {
        bind(...args: unknown[]) {
          return {
            async run() {
              if (opts?.quebrado) throw new Error('banco quebrado (simulado)');
              if (s.startsWith('INSERT INTO ia_gastos')) {
                const chave = `${args[0]}|${args[1]}|${args[2]}`;
                linhas.set(chave, (linhas.get(chave) ?? 0) + 1);
              }
              return { meta: { changes: 1 } };
            },
            async first() {
              if (opts?.quebrado) throw new Error('banco quebrado (simulado)');
              const dia = args[0] as string;
              let pesadas = 0;
              let texto = 0;
              for (const [chave, n] of linhas) {
                const [d, , p] = chave.split('|');
                if (d !== dia) continue;
                if (p === '1') pesadas += n;
                else texto += n;
              }
              // A query do PAINEL também contém "pesada = 1" (dentro do CASE
              // WHEN) — distingue pelo CASE primeiro.
              if (s.includes('CASE WHEN')) return { pesadas, texto };
              return { usadas: pesadas };
            },
          };
        },
      };
    },
  };
  return { db: db as unknown as D1Database, linhas };
}

// ---- registrar + somar ----
{
  const { db } = fakeDb();
  await registrarGastoIa(db, 'extracao_email', true);
  await registrarGastoIa(db, 'extracao_email', true);
  await registrarGastoIa(db, 'classificador', true);
  await registrarGastoIa(db, 'resumo', false);
  await registrarGastoIa(db, 'resumo', false);
  await registrarGastoIa(db, 'categoria_fornecedor', false);
  const g = await gastoDeHoje(db);
  ok(g.pesadas === 3, 'gastoDeHoje soma as 3 pesadas');
  ok(g.texto === 3, 'gastoDeHoje soma as 3 de texto');
}

// ---- o teto vale SÓ pras pesadas ----
{
  const { db } = fakeDb();
  await registrarGastoIa(db, 'resumo', false);
  await registrarGastoIa(db, 'resumo', false);
  await registrarGastoIa(db, 'resumo', false);
  ok(await orcamentoIaDisponivel(db, 2), '3 chamadas de TEXTO não encostam no teto de 2');
  await registrarGastoIa(db, 'extracao_email', true);
  ok(await orcamentoIaDisponivel(db, 2), '1 pesada de 2 → ainda cabe');
  await registrarGastoIa(db, 'extracao_email', true);
  ok(!(await orcamentoIaDisponivel(db, 2)), '2 pesadas de 2 → teto ESTOUROU');
  ok(await orcamentoIaDisponivel(db, 3), 'com teto 3 as mesmas 2 pesadas ainda cabem');
}

// ---- teto no limite exato (< estrito) ----
{
  const { db } = fakeDb();
  ok(await orcamentoIaDisponivel(db, 1), 'zerado, teto 1 → cabe');
  await registrarGastoIa(db, 'manual', true);
  ok(!(await orcamentoIaDisponivel(db, 1)), '1 de 1 → não cabe mais');
}

// ---- fail-open: banco quebrado nunca trava o funil ----
{
  const { db } = fakeDb({ quebrado: true });
  await registrarGastoIa(db, 'extracao_email', true); // não lança
  ok(true, 'registrar com banco quebrado não lança');
  ok(await orcamentoIaDisponivel(db, 1), 'consultar com banco quebrado → true (fail-open)');
  const g = await gastoDeHoje(db);
  ok(g.pesadas === 0 && g.texto === 0, 'painel com banco quebrado → zeros');
}

console.log(`\nOrçamento de IA: ${passou} passaram, ${falhou} falharam.`);
if (falhou > 0) process.exit(1);
