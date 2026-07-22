// Testes de "O Olho" (lib/olho.ts) — cálculo puro, sem banco.
// Rodar da pasta apps/api com:
//   node --experimental-strip-types scripts/testa-olho.ts
import { avaliarNota, type EntradaOlho } from '../src/lib/olho.ts';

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

// Base "limpa": preenche o que cada teste não sobrescreve.
function base(over: Partial<EntradaOlho> = {}): EntradaOlho {
  return {
    valor: 10000,
    valor_bruto: null,
    itens: [],
    mediana_centavos: null,
    historico: [],
    ...over,
  };
}

function tem(r: { achados: { codigo: string }[] }, codigo: string): boolean {
  return r.achados.some((a) => a.codigo === codigo);
}

// Datas recentes ancoradas em "hoje" pros detectores por janela.
const hoje = new Date();
function diasAtras(n: number): string {
  return new Date(hoje.getTime() - n * 86400000).toISOString();
}

// ---------- Nota limpa ----------
console.log('\n--- Nota limpa ---');
{
  const r = avaliarNota(base());
  verificar('Limpa: sem achados', r.achados.length === 0, String(r.achados.length));
  verificar('Limpa: faixa ok', r.faixa === 'ok', r.faixa);
  verificar('Limpa: 0 pontos', r.pontos === 0, String(r.pontos));
}

// ---------- 1. Fora da mediana ----------
console.log('\n--- Fora da mediana ---');
{
  // +100% acima -> suspeita
  const r = avaliarNota(base({ valor: 20000, mediana_centavos: 10000 }));
  verificar('Mediana +100%: achado', tem(r, 'fora_da_mediana'));
  const a = r.achados.find((x) => x.codigo === 'fora_da_mediana')!;
  verificar('Mediana +100%: suspeita', a.severidade === 'suspeita', a.severidade);
  verificar('Mediana +100%: reais em jogo 100,00', a.reais_em_jogo === 10000, String(a.reais_em_jogo));

  // +40% acima -> observar (leve)
  const r2 = avaliarNota(base({ valor: 14000, mediana_centavos: 10000 }));
  const a2 = r2.achados.find((x) => x.codigo === 'fora_da_mediana')!;
  verificar('Mediana +40%: observar', a2 && a2.severidade === 'observar', a2?.severidade);

  // +10% acima -> nada
  const r3 = avaliarNota(base({ valor: 11000, mediana_centavos: 10000 }));
  verificar('Mediana +10%: sem achado', !tem(r3, 'fora_da_mediana'));

  // abaixo da mediana -> nada
  const r4 = avaliarNota(base({ valor: 5000, mediana_centavos: 10000 }));
  verificar('Abaixo da mediana: sem achado', !tem(r4, 'fora_da_mediana'));
}

// ---------- 2. Soma dos itens diverge ----------
console.log('\n--- Soma dos itens ---');
{
  const r = avaliarNota(
    base({ valor: 10000, itens: [{ descricao: 'A', valor: 3000 }, { descricao: 'B', valor: 4000 }] })
  );
  verificar('Itens não fecham: achado', tem(r, 'soma_itens_diverge'));
  const a = r.achados.find((x) => x.codigo === 'soma_itens_diverge')!;
  verificar('Itens não fecham: diferença 30,00', a.reais_em_jogo === 3000, String(a.reais_em_jogo));

  // soma bate (dentro da tolerância) -> nada
  const r2 = avaliarNota(
    base({ valor: 10000, itens: [{ descricao: 'A', valor: 6000 }, { descricao: 'B', valor: 4050 }] })
  );
  verificar('Itens fecham (folga R$1): sem achado', !tem(r2, 'soma_itens_diverge'));

  // item sem valor -> não afirma
  const r3 = avaliarNota(
    base({ valor: 10000, itens: [{ descricao: 'A', valor: null }, { descricao: 'B', valor: 4000 }] })
  );
  verificar('Item sem valor: sem achado', !tem(r3, 'soma_itens_diverge'));
}

// ---------- 3. Retenção incoerente ----------
console.log('\n--- Retenção ---');
{
  // bruto <= líquido -> incoerente
  const r = avaliarNota(base({ valor: 10000, valor_bruto: 9000 }));
  verificar('Bruto < líquido: achado', tem(r, 'retencao_incoerente'));

  // bruto > líquido (retenção normal) -> nada
  const r2 = avaliarNota(base({ valor: 9200, valor_bruto: 10000 }));
  verificar('Bruto > líquido: sem achado', !tem(r2, 'retencao_incoerente'));

  // sem bruto -> nada
  const r3 = avaliarNota(base({ valor: 10000, valor_bruto: null }));
  verificar('Sem bruto: sem achado', !tem(r3, 'retencao_incoerente'));
}

// ---------- 4. Valor redondo ----------
console.log('\n--- Valor redondo ---');
{
  const historicoComCentavos = [
    { valor: 10345, criada_em: '2026-05-01', status: 'autorizada' },
    { valor: 9876, criada_em: '2026-05-10', status: 'autorizada' },
    { valor: 11233, criada_em: '2026-05-20', status: 'autorizada' },
  ];
  // veio redondo (R$ 100,00) e o fornecedor sempre tem centavos
  const r = avaliarNota(base({ valor: 10000, historico: historicoComCentavos }));
  verificar('Redondo c/ histórico de centavos: achado', tem(r, 'valor_redondo'));

  // veio com centavos -> nada
  const r2 = avaliarNota(base({ valor: 10099, historico: historicoComCentavos }));
  verificar('Com centavos: sem achado', !tem(r2, 'valor_redondo'));

  // sem histórico suficiente -> nada
  const r3 = avaliarNota(base({ valor: 10000, historico: [] }));
  verificar('Redondo sem histórico: sem achado', !tem(r3, 'valor_redondo'));
}

// ---------- 5. Picotagem ----------
console.log('\n--- Picotagem ---');
{
  const r = avaliarNota(
    base({
      valor: 10000,
      historico: [
        { valor: 8000, criada_em: diasAtras(1), status: 'autorizada' },
        { valor: 7000, criada_em: diasAtras(3), status: 'recebida' },
      ],
    })
  );
  verificar('3 notas na semana: achado', tem(r, 'picotagem'));

  // só 1 anterior (total 2) -> nada
  const r2 = avaliarNota(
    base({ valor: 10000, historico: [{ valor: 8000, criada_em: diasAtras(1), status: 'autorizada' }] })
  );
  verificar('2 notas na semana: sem achado', !tem(r2, 'picotagem'));
}

// ---------- Placar acumulado + ordenação ----------
console.log('\n--- Placar ---');
{
  // Nota muito ruim: acima da mediana (suspeita) + itens não fecham (suspeita)
  const r = avaliarNota(
    base({
      valor: 20000,
      mediana_centavos: 10000,
      itens: [{ descricao: 'A', valor: 5000 }],
    })
  );
  verificar('Placar: faixa suspeita', r.faixa === 'suspeita', r.faixa);
  verificar('Placar: primeiro achado é suspeita', r.achados[0].severidade === 'suspeita', r.achados[0]?.severidade);
  verificar('Placar: pontos >= 50', r.pontos >= 50, String(r.pontos));
  verificar('Placar: teto 100', r.pontos <= 100, String(r.pontos));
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
