// Teste das métricas da Etapa D (cálculo puro, sem banco):
//  - lib/sla.ts            (tempo de resposta por gestor)
//  - lib/score-fornecedor  (score de confiabilidade por CNPJ)
// Rodar da pasta apps/api com:
//   node --experimental-strip-types scripts/testa-metricas.ts
import { calcularSla, type EntradaDecidida, type EntradaPendente } from '../src/lib/sla.ts';
import { calcularScoreFornecedor, type NotaDecidida } from '../src/lib/score-fornecedor.ts';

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

// ---------- SLA ----------
console.log('\n--- SLA por gestor (lib/sla) ---');
{
  const decididas: EntradaDecidida[] = [
    // Gestor A: durações 1h, 2h, 60h (uma acima de 48h)
    { gestor_id: 'A', gestor_nome: 'Norte', gestor_tipo: 'manutencao', enviada_em: '2026-07-01T10:00:00Z', respondida_em: '2026-07-01T11:00:00Z' },
    { gestor_id: 'A', gestor_nome: 'Norte', gestor_tipo: 'manutencao', enviada_em: '2026-07-01T10:00:00Z', respondida_em: '2026-07-01T12:00:00Z' },
    { gestor_id: 'A', gestor_nome: 'Norte', gestor_tipo: 'manutencao', enviada_em: '2026-07-01T00:00:00Z', respondida_em: '2026-07-03T12:00:00Z' },
    // Dado inconsistente: resposta ANTES do envio -> ignorado
    { gestor_id: 'A', gestor_nome: 'Norte', gestor_tipo: 'manutencao', enviada_em: '2026-07-02T10:00:00Z', respondida_em: '2026-07-01T10:00:00Z' },
    // Decidida sem envio conhecido -> ignorada na duração
    { gestor_id: 'A', gestor_nome: 'Norte', gestor_tipo: 'manutencao', enviada_em: null, respondida_em: '2026-07-02T10:00:00Z' },
  ];
  const pendentes: EntradaPendente[] = [
    // Gestor B: uma esperando há 50h (atrasada) e uma há 2h
    { gestor_id: 'B', gestor_nome: 'Sul', gestor_tipo: 'manutencao', enviada_em: '2026-07-02T22:00:00Z' },
    { gestor_id: 'B', gestor_nome: 'Sul', gestor_tipo: 'manutencao', enviada_em: '2026-07-04T22:00:00Z' },
  ];
  const agora = Date.parse('2026-07-05T00:00:00Z');
  const r = calcularSla(decididas, pendentes, agora);

  // Gestor B (com atraso) deve vir primeiro na ordenação
  verificar('SLA: gestor com pendente atrasada vem primeiro', r.gestores[0].gestor_id === 'B', r.gestores[0].gestor_id);

  const a = r.gestores.find((g) => g.gestor_id === 'A')!;
  verificar('SLA A: 3 decisões medidas', a.total_decididas === 3, String(a.total_decididas));
  verificar('SLA A: média 21h', a.media_horas === 21, String(a.media_horas));
  verificar('SLA A: mediana 2h', a.mediana_horas === 2, String(a.mediana_horas));
  verificar('SLA A: min 1h', a.min_horas === 1, String(a.min_horas));
  verificar('SLA A: max 60h', a.max_horas === 60, String(a.max_horas));
  verificar('SLA A: 1 acima de 48h', a.acima_48h === 1, String(a.acima_48h));
  verificar('SLA A: sem pendentes', a.pendentes === 0, String(a.pendentes));

  const b = r.gestores.find((g) => g.gestor_id === 'B')!;
  verificar('SLA B: 2 pendentes', b.pendentes === 2, String(b.pendentes));
  verificar('SLA B: 1 pendente atrasada', b.pendentes_atrasadas === 1, String(b.pendentes_atrasadas));
  verificar('SLA B: espera máx 50h', b.espera_max_horas === 50, String(b.espera_max_horas));
  verificar('SLA B: 0 decisões medidas', b.total_decididas === 0, String(b.total_decididas));

  verificar('SLA geral: 3 decisões', r.geral.total_decididas === 3, String(r.geral.total_decididas));
  verificar('SLA geral: média 21h', r.geral.media_horas === 21, String(r.geral.media_horas));
  verificar('SLA geral: 2 pendentes', r.geral.pendentes === 2, String(r.geral.pendentes));
  verificar('SLA geral: 1 pendente atrasada', r.geral.pendentes_atrasadas === 1, String(r.geral.pendentes_atrasadas));
}

// ---------- Score de fornecedor ----------
console.log('\n--- Score de fornecedor (lib/score-fornecedor) ---');

// Confiável: 3 autorizadas, sem ressalva, valores estáveis -> 100
{
  const s = calcularScoreFornecedor([
    { status: 'autorizada', valor: 10000, numero: '1', ressalva: null, criada_em: '2026-01-01' },
    { status: 'enviada_financeiro', valor: 10000, numero: '2', ressalva: null, criada_em: '2026-02-01' },
    { status: 'autorizada', valor: 10000, numero: '3', ressalva: null, criada_em: '2026-03-01' },
  ])!;
  verificar('Score confiável: 100', s.score === 100, String(s.score));
  verificar('Score confiável: faixa confiavel', s.faixa === 'confiavel', s.faixa);
  verificar('Score confiável: 0 recusadas', s.recusadas === 0, String(s.recusadas));
}

// Histórico insuficiente: menos de 3 decididas -> null
{
  const s = calcularScoreFornecedor([
    { status: 'autorizada', valor: 10000, numero: '1', ressalva: null, criada_em: '2026-01-01' },
    { status: 'recusada', valor: 10000, numero: '2', ressalva: null, criada_em: '2026-02-01' },
  ]);
  verificar('Score <3 decididas: null', s === null, String(s));
}

// Recusas: 2 de 4 recusadas (números/valores distintos -> sem reincidência/outlier)
{
  const s = calcularScoreFornecedor([
    { status: 'autorizada', valor: 10000, numero: '1', ressalva: null, criada_em: '2026-01-01' },
    { status: 'recusada', valor: 12000, numero: '2', ressalva: null, criada_em: '2026-02-01' },
    { status: 'autorizada', valor: 11000, numero: '3', ressalva: null, criada_em: '2026-03-01' },
    { status: 'recusada', valor: 13000, numero: '4', ressalva: null, criada_em: '2026-04-01' },
  ])!;
  verificar('Score recusa: penalidade 25', s.penalidades.recusa === 25, String(s.penalidades.recusa));
  verificar('Score recusa: 2 recusadas', s.recusadas === 2, String(s.recusadas));
  verificar('Score recusa: sem reincidência', s.reincidencias === 0, String(s.reincidencias));
  verificar('Score recusa: sem outlier', s.outliers === 0, String(s.outliers));
  verificar('Score recusa: score 75', s.score === 75, String(s.score));
  verificar('Score recusa: faixa atencao', s.faixa === 'atencao', s.faixa);
}

// Ressalva: 1 de 4 com ressalva -> penalidade 5, score 95
{
  const s = calcularScoreFornecedor([
    { status: 'autorizada', valor: 10000, numero: '1', ressalva: 'faltou detalhe', criada_em: '2026-01-01' },
    { status: 'autorizada', valor: 10000, numero: '2', ressalva: null, criada_em: '2026-02-01' },
    { status: 'autorizada', valor: 10000, numero: '3', ressalva: null, criada_em: '2026-03-01' },
    { status: 'autorizada', valor: 10000, numero: '4', ressalva: '   ', criada_em: '2026-04-01' },
  ])!;
  verificar('Score ressalva: 1 com ressalva (ignora só-espaço)', s.com_ressalva === 1, String(s.com_ressalva));
  verificar('Score ressalva: penalidade 5', s.penalidades.ressalva === 5, String(s.penalidades.ressalva));
  verificar('Score ressalva: score 95', s.score === 95, String(s.score));
}

// Reincidência: nota repete uma recusada anterior (mesmo número)
{
  const s = calcularScoreFornecedor([
    { status: 'recusada', valor: 5000, numero: '10', ressalva: null, criada_em: '2026-01-01' },
    { status: 'autorizada', valor: 5000, numero: '10', ressalva: null, criada_em: '2026-02-01' },
    { status: 'autorizada', valor: 9000, numero: '20', ressalva: null, criada_em: '2026-03-01' },
  ])!;
  verificar('Score reincidência: 1 reincidência', s.reincidencias === 1, String(s.reincidencias));
  verificar('Score reincidência: penalidade 10', s.penalidades.reincidencia === 10, String(s.penalidades.reincidencia));
  verificar('Score reincidência: recusa 17', s.penalidades.recusa === 17, String(s.penalidades.recusa));
  verificar('Score reincidência: score 73', s.score === 73, String(s.score));
}

// Outlier: um valor muito acima da mediana do fornecedor
{
  const s = calcularScoreFornecedor([
    { status: 'autorizada', valor: 10000, numero: '1', ressalva: null, criada_em: '2026-01-01' },
    { status: 'autorizada', valor: 10000, numero: '2', ressalva: null, criada_em: '2026-02-01' },
    { status: 'autorizada', valor: 10000, numero: '3', ressalva: null, criada_em: '2026-03-01' },
    { status: 'autorizada', valor: 50000, numero: '4', ressalva: null, criada_em: '2026-04-01' },
  ])!;
  verificar('Score outlier: 1 outlier', s.outliers === 1, String(s.outliers));
  verificar('Score outlier: penalidade 5', s.penalidades.outlier === 5, String(s.penalidades.outlier));
  verificar('Score outlier: score 95', s.score === 95, String(s.score));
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
