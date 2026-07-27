// Testes do motor de movimento de preço (lib/custo.ts) — cálculo puro.
// Rodar da pasta apps/api com:
//   node --experimental-strip-types scripts/testa-custo.ts
import { dataDaCompra, precoEQuantidadeEfetivos, derivarItens, frotaParaModelo } from '../src/lib/custo-consulta.ts';
import {
  analisarSeriePreco,
  compararFornecedores,
  frasePreco,
  avaliarItemNaEntrada,
  precoUnitarioCentavos,
  limparNomeProduto,
  unidadeCanonica,
  filtrarArtefatosDeEscala,
  normalizarNomeProduto,
  extrairNumeroPeca,
  compararProdutosEntreFornecedores,
  mudancasDePreco,
  panoramaProdutos,
  panoramaMovimento,
  custoPorVeiculo,
  tetoOutlierTukey,
  ehAquisicaoVeiculo,
  fichaVeiculo,
  chaveProduto,
  rankingFornecedores,
  compararDoisFornecedores,
  normalizarModelo,
  custoPorModelo,
  serieMensal,
  comprasDoProduto,
  classificarPeca,
  trocasPrecipitadas,
  recomprasEmGarantia,
  aplicacoesDivergentes,
  rankingRegional,
  oportunidadesRegionais,
  consolidacaoRegional,
  type ItemHistorico,
  resolverCategoriaItem,
  aplicarFiltros,
  melhorFornecedorPorCategoria,
  sugerirJuncoes,
  gastoPorCategoria,
  itensCarosDoFornecedor,
  calcularPpv,
  detectarMaverick,
  curvaAbc,
  indiceCestaCpi,
  spendCube,
  consolidacaoFornecedor,
  avaliarPrecosAcordados,
  type PrecoAcordado,
  type ItemParaAcordado,
  type CanonicoParaJuntar,
  type RegraCategoriaPeca,
  type VeiculoFrota,
  type PontoPreco,
  type CompraItem,
  type ItemHistorico,
  type NotaVeiculo,
  type ItemVeiculo,
  type NotaFichaVeiculo,
} from '../src/lib/custo.ts';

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

// Datas crescentes só pra ordenar (dia a dia).
function serie(precos: number[]): PontoPreco[] {
  return precos.map((preco, i) => ({
    data: `2026-01-${String(i + 1).padStart(2, '0')}`,
    preco,
  }));
}

// ---------- Histórico insuficiente ----------
console.log('\n--- Insuficiente ---');
verificar('1 ponto: null', analisarSeriePreco(serie([610])) === null);
verificar('0 pontos: null', analisarSeriePreco([]) === null);

// ---------- Estável ----------
console.log('\n--- Estável ---');
{
  const a = analisarSeriePreco(serie([100, 102, 101, 100]))!;
  verificar('Estável: classificação estavel', a.classificacao === 'estavel', a.classificacao);
  verificar('Estável: tendência estavel', a.tendencia === 'estavel', a.tendencia);
  verificar('Estável: variação pequena', Math.abs(a.variacao_pct) < 8, String(a.variacao_pct));
  verificar('Estável: frase null', frasePreco(a, 'Pneu', 'UN') === null);
}

// ---------- Pico (subida isolada) ----------
console.log('\n--- Pico ---');
{
  const a = analisarSeriePreco(serie([100, 100, 100, 140]))!;
  verificar('Pico: classificação pico', a.classificacao === 'pico', a.classificacao);
  verificar('Pico: variação +40%', a.variacao_pct === 40, String(a.variacao_pct));
  verificar('Pico: sem degrau_por_unidade', a.degrau_por_unidade === null, String(a.degrau_por_unidade));
  const f = frasePreco(a, 'Pneu 295/80', 'UN');
  verificar('Pico: frase menciona mais caro', !!f && f.includes('mais caro'), String(f));
}

// ---------- Degrau (subiu e ficou) ----------
console.log('\n--- Degrau ---');
{
  const a = analisarSeriePreco(serie([100, 100, 140, 142]))!;
  verificar('Degrau: classificação degrau', a.classificacao === 'degrau', a.classificacao);
  verificar('Degrau: variação +42%', a.variacao_pct === 42, String(a.variacao_pct));
  verificar('Degrau: degrau_por_unidade 42', a.degrau_por_unidade === 42, String(a.degrau_por_unidade));
  const f = frasePreco(a, 'Filtro', 'PC');
  verificar('Degrau: frase menciona FICOU', !!f && f.includes('FICOU'), String(f));
}

// ---------- Tendência subindo / caindo ----------
console.log('\n--- Tendência ---');
{
  const sobe = analisarSeriePreco(serie([100, 110, 120, 130]))!;
  verificar('Rampa: tendência subindo', sobe.tendencia === 'subindo', sobe.tendencia);

  const cai = analisarSeriePreco(serie([130, 120, 110, 100]))!;
  verificar('Queda: tendência caindo', cai.tendencia === 'caindo', cai.tendencia);
  verificar('Queda: variação negativa', cai.variacao_pct < 0, String(cai.variacao_pct));
}

// ---------- Só 2 pontos: subida vira pico, não degrau ----------
console.log('\n--- 2 pontos ---');
{
  const a = analisarSeriePreco(serie([100, 130]))!;
  verificar('2 pontos subindo: pico (não afirma degrau)', a.classificacao === 'pico', a.classificacao);
}

// ---------- Comparação entre fornecedores ----------
console.log('\n--- Comparação entre fornecedores ---');
{
  const c = compararFornecedores([
    { fornecedor: 'Posto X', cnpj: '111', preco: 645 },
    { fornecedor: 'Posto Y', cnpj: '222', preco: 605 },
    { fornecedor: 'Posto Z', cnpj: '333', preco: 630 },
  ])!;
  verificar('Comparação: mais barato é Y', c.mais_barato.fornecedor === 'Posto Y', c.mais_barato.fornecedor);
  verificar('Comparação: mais caro é X', c.mais_caro.fornecedor === 'Posto X', c.mais_caro.fornecedor);
  verificar('Comparação: economia 7% (645 vs 605)', c.economia_pct === 7, String(c.economia_pct));
  verificar('Comparação: economia por unidade 40', c.economia_por_unidade === 40, String(c.economia_por_unidade));

  verificar('Comparação: 1 fornecedor -> null', compararFornecedores([{ fornecedor: 'A', cnpj: '1', preco: 100 }]) === null);
  verificar(
    'Comparação: todos iguais -> null',
    compararFornecedores([
      { fornecedor: 'A', cnpj: '1', preco: 100 },
      { fornecedor: 'B', cnpj: '2', preco: 100 },
    ]) === null
  );
}

// ---------- A TRÍADE: preço justo + custo futuro + contestação ----------
console.log('\n--- Tríade (avaliarItemNaEntrada) ---');
{
  // Pneu: sempre ~R$450/un (45000c), 4 por compra, ao longo de ~2 meses.
  const historico: CompraItem[] = [
    { data: '2026-01-01', preco: 45000, quantidade: 4 },
    { data: '2026-02-01', preco: 45000, quantidade: 4 },
    { data: '2026-03-01', preco: 46000, quantidade: 4 },
  ];
  // Nota nova: veio R$495/un — 10% acima do justo.
  const a = avaliarItemNaEntrada({
    descricao: 'Pneu 295/80',
    unidade: 'UN',
    preco_atual: 49500,
    quantidade_atual: 4,
    historico,
  })!;
  verificar('Tríade: achado gerado', !!a);
  verificar('Tríade: preço justo 45000 (R$450)', a.preco_justo === 45000, String(a.preco_justo));
  verificar('Tríade: excesso 10%', a.excesso_pct === 10, String(a.excesso_pct));
  verificar('Tríade: excesso por unidade 4500 (R$45)', a.excesso_por_unidade === 4500, String(a.excesso_por_unidade));
  verificar('Tríade: excesso nesta nota 18000 (R$180)', a.excesso_nesta_nota === 18000, String(a.excesso_nesta_nota));
  verificar('Tríade: volume anual estimado 74', a.volume_anual_estimado === 74, String(a.volume_anual_estimado));
  verificar('Tríade: custo futuro 12m 333000 (R$3.330)', a.custo_futuro_12m === 333000, String(a.custo_futuro_12m));
  verificar('Tríade: classificação pico (1ª subida)', a.classificacao === 'pico', a.classificacao);
  verificar('Tríade: contestação cita o produto', a.contestacao.includes('Pneu 295/80'), a.contestacao);
  verificar('Tríade: contestação cita o %', a.contestacao.includes('10%'), a.contestacao);

  // Dentro do preço justo (só +2%) -> não acusa
  const b = avaliarItemNaEntrada({
    descricao: 'Pneu 295/80',
    unidade: 'UN',
    preco_atual: 46000,
    quantidade_atual: 4,
    historico,
  });
  verificar('Tríade: dentro do justo -> null', b === null);

  // Histórico raso (< 3 compras) -> não afirma preço justo
  const c = avaliarItemNaEntrada({
    descricao: 'Pneu',
    unidade: 'UN',
    preco_atual: 99000,
    quantidade_atual: 4,
    historico: [{ data: '2026-01-01', preco: 45000, quantidade: 4 }],
  });
  verificar('Tríade: histórico raso -> null', c === null);
}

// ---------- precoUnitarioCentavos ----------
console.log('\n--- precoUnitarioCentavos ---');
{
  // diesel: 918,56 / 150,5 L = 6,1034/L -> ~610 centavos/un (efetivo)
  const efetivo = precoUnitarioCentavos(91856, 1505000, null)!;
  verificar('Preço unit. efetivo ~610c (R$6,10/L)', Math.round(efetivo) === 610, String(efetivo));
  // sem quantidade -> cai no vUnCom declarado, ARREDONDADO pra centavo
  // INTEIRO na fonte (6103400/10000 = 610.34 → 610; dinheiro sempre inteiro).
  const declarado = precoUnitarioCentavos(null, null, 6103400)!;
  verificar('Preço unit. declarado arredonda pra 610c inteiro', declarado === 610 && Number.isInteger(declarado), String(declarado));
  // sem nada -> null
  verificar('Preço unit. sem dado -> null', precoUnitarioCentavos(null, 0, null) === null);
}

// ---------- Fundação da comparação: limparNomeProduto ----------
console.log('\n--- limparNomeProduto ---');
{
  verificar(
    'Limpa: tira "— Trib aprox R$…"',
    limparNomeProduto('FILTRO COMB — Trib aprox R$: 6,50 Fed') === 'FILTRO COMB',
    limparNomeProduto('FILTRO COMB — Trib aprox R$: 6,50 Fed')
  );
  verificar(
    'Limpa: tira "Valor aprox dos tributos"',
    limparNomeProduto('OLEO 15W40 Valor aprox dos tributos R$ 12,00') === 'OLEO 15W40',
    limparNomeProduto('OLEO 15W40 Valor aprox dos tributos R$ 12,00')
  );
  verificar(
    'Limpa: corta ponto/space solto na ponta',
    limparNomeProduto('ELEMENTO FILTRO OLEO . ') === 'ELEMENTO FILTRO OLEO',
    limparNomeProduto('ELEMENTO FILTRO OLEO . ')
  );
  verificar('Limpa: nome já limpo fica igual', limparNomeProduto('Pneu 295/80 R22.5') === 'Pneu 295/80 R22.5');
  verificar('Limpa: null -> ""', limparNomeProduto(null) === '');
  verificar('Limpa: só lixo -> volta o original (nunca vazio)', limparNomeProduto('Trib aprox R$: 1,00') === 'Trib aprox R$: 1,00');
}

// ---------- Fundação: unidadeCanonica ----------
console.log('\n--- unidadeCanonica ---');
{
  verificar('Unidade: LT -> L', unidadeCanonica('LT') === 'L', String(unidadeCanonica('LT')));
  verificar('Unidade: Litro -> L', unidadeCanonica('Litro') === 'L', String(unidadeCanonica('Litro')));
  verificar('Unidade: PC -> UN', unidadeCanonica('PC') === 'UN', String(unidadeCanonica('PC')));
  verificar('Unidade: PÇ -> UN', unidadeCanonica('PÇ') === 'UN', String(unidadeCanonica('PÇ')));
  verificar('Unidade: UND. -> UN (tira ponto)', unidadeCanonica('UND.') === 'UN', String(unidadeCanonica('UND.')));
  verificar('Unidade: desconhecida fica como veio (maiúscula)', unidadeCanonica('rolo') === 'ROLO', String(unidadeCanonica('rolo')));
  verificar('Unidade: vazia -> null', unidadeCanonica('  ') === null);
  // Reforma Fase 1: conjunto = jogo (CJ ficava fora do mapa e virava balde isolado)
  verificar('Unidade: CJ -> JG', unidadeCanonica('CJ') === 'JG', String(unidadeCanonica('CJ')));
  verificar('Unidade: CONJ -> JG', unidadeCanonica('CONJ') === 'JG', String(unidadeCanonica('CONJ')));
  verificar('Unidade: CJTO -> JG', unidadeCanonica('CJTO') === 'JG', String(unidadeCanonica('CJTO')));
  verificar('Unidade: KIT segue separado', unidadeCanonica('KIT') === 'KIT', String(unidadeCanonica('KIT')));
}

// ---------- Fundação: filtrarArtefatosDeEscala ----------
console.log('\n--- filtrarArtefatosDeEscala ---');
{
  // O caso REAL de produção: R$70,44 e R$704,42 (10×) — o de cima é artefato.
  const limpo = filtrarArtefatosDeEscala([7044, 7044, 70442]);
  verificar('Escala: descarta o 10× (fica só o normal)', limpo.length === 2 && !limpo.includes(70442), JSON.stringify(limpo));
  // Variação real de preço entre fornecedores (dentro de ~5×) NÃO é descartada.
  const ok = filtrarArtefatosDeEscala([100, 120, 145]);
  verificar('Escala: variação de mercado (~1,45×) preservada', ok.length === 3, JSON.stringify(ok));
  // Menos de 2 preços: nada a comparar, devolve como veio.
  verificar('Escala: 1 preço volta igual', filtrarArtefatosDeEscala([500]).length === 1);
  // Tira zeros/negativos/inválidos.
  verificar('Escala: descarta 0 e negativo', JSON.stringify(filtrarArtefatosDeEscala([100, 0, -5, 110])) === JSON.stringify([100, 110]));
}

// ---------- Casamento por nome (o conserto do NCM grosso) ----------
console.log('\n--- normalizarNomeProduto / extrairNumeroPeca ---');
{
  // "2277129 - FILTRO COMB,ELEMENTO ." e "FILTRO COMB,ELEMENTO ." → MESMA chave
  verificar(
    'Normaliza: tira nº de peça do começo + pontuação',
    normalizarNomeProduto('2277129 - FILTRO COMB,ELEMENTO .') === 'FILTRO COMB ELEMENTO',
    normalizarNomeProduto('2277129 - FILTRO COMB,ELEMENTO .')
  );
  verificar(
    'Normaliza: sem nº bate com o com nº',
    normalizarNomeProduto('FILTRO COMB,ELEMENTO .') === normalizarNomeProduto('2277129 - FILTRO COMB,ELEMENTO .')
  );
  verificar(
    'Normaliza: dois números de peça no começo',
    normalizarNomeProduto('1534331 - 1931685 - FILTRO AR MOTOR') === 'FILTRO AR MOTOR',
    normalizarNomeProduto('1534331 - 1931685 - FILTRO AR MOTOR')
  );
  verificar(
    'Normaliza: copo Racor NÃO vira filtro comb.',
    normalizarNomeProduto('COPO FILTRO RACOR') !== normalizarNomeProduto('FILTRO COMB,ELEMENTO'),
  );
  verificar('Peça: extrai 2277129', extrairNumeroPeca('2277129 - FILTRO COMB,ELEMENTO') === '2277129', String(extrairNumeroPeca('2277129 - FILTRO COMB,ELEMENTO')));
  verificar('Peça: sem número → null', extrairNumeroPeca('FILTRO COMB,ELEMENTO') === null);
  verificar('Peça: tamanho 295 (3 díg) NÃO é peça', extrairNumeroPeca('PNEU 295/80 R22.5') === null);
}

// ---------- Painel: compararProdutosEntreFornecedores ----------
console.log('\n--- compararProdutosEntreFornecedores ---');
function item(over: Partial<ItemHistorico>): ItemHistorico {
  return {
    cnpj: '1', fornecedor: 'Forn 1', ncm: 'A', codigo: 'P1',
    descricao: 'Produto', unidade: 'UN', quantidade: 4, preco: 1000, data: '2026-01-01',
    ...over,
  };
}
{
  const itens: ItemHistorico[] = [
    // NCM A: forn 1 mais barato (1000), forn 2 mais caro (1150) — mesma unidade
    item({ cnpj: '1', fornecedor: 'Barato', ncm: 'A', preco: 1000, data: '2026-01-01' }),
    item({ cnpj: '1', fornecedor: 'Barato', ncm: 'A', preco: 1000, data: '2026-02-01' }),
    item({ cnpj: '2', fornecedor: 'Caro', ncm: 'A', preco: 1150, data: '2026-01-15' }),
    // NCM B: preço igual nos dois → sem oportunidade
    item({ cnpj: '1', fornecedor: 'X', ncm: 'B', preco: 500 }),
    item({ cnpj: '2', fornecedor: 'Y', ncm: 'B', preco: 500 }),
    // NCM C: unidades diferentes → não compara
    item({ cnpj: '1', fornecedor: 'X', ncm: 'C', unidade: 'L', preco: 400 }),
    item({ cnpj: '2', fornecedor: 'Y', ncm: 'C', unidade: 'UN', preco: 600 }),
    // NCM D: um fornecedor só → não compara
    item({ cnpj: '1', fornecedor: 'X', ncm: 'D', preco: 900 }),
  ];
  const ops = compararProdutosEntreFornecedores(itens);
  const a = ops.find((o) => o.ncm === 'A');
  verificar('Comparar: acha oportunidade no NCM A', !!a);
  verificar('Comparar: mais barato é "Barato" a 1000', !!a && a.mais_barato.fornecedor === 'Barato' && a.mais_barato.preco === 1000, a ? String(a.mais_barato.preco) : 'sem A');
  verificar('Comparar: economia por unidade 150', !!a && a.economia_por_unidade === 150, a ? String(a.economia_por_unidade) : '-');
  verificar('Comparar: economia_pct 15', !!a && a.economia_pct === 15, a ? String(a.economia_pct) : '-');
  verificar('Comparar: NCM B (preço igual) NÃO vira oportunidade', !ops.some((o) => o.ncm === 'B'));
  verificar('Comparar: NCM C (unidades diferentes) NÃO compara', !ops.some((o) => o.ncm === 'C'));
  verificar('Comparar: NCM D (1 fornecedor) NÃO compara', !ops.some((o) => o.ncm === 'D'));
}
{
  // Artefato de escala (10×) dentro de um fornecedor é descartado da mediana.
  const itens: ItemHistorico[] = [
    item({ cnpj: '1', fornecedor: 'A', ncm: 'Z', preco: 1000, data: '2026-01-01' }),
    item({ cnpj: '1', fornecedor: 'A', ncm: 'Z', preco: 1000, data: '2026-02-01' }),
    item({ cnpj: '1', fornecedor: 'A', ncm: 'Z', preco: 10000, data: '2026-03-01' }),
    item({ cnpj: '2', fornecedor: 'B', ncm: 'Z', preco: 1100, data: '2026-01-01' }),
  ];
  const z = compararProdutosEntreFornecedores(itens).find((o) => o.ncm === 'Z');
  const fa = z?.fornecedores.find((f) => f.cnpj === '1');
  verificar('Comparar: artefato 10× fora da mediana do fornecedor (1000)', !!fa && fa.preco === 1000, fa ? String(fa.preco) : 'sem A');
}

{
  // O CONSERTO: mesmo NCM, produtos DIFERENTES (nomes diferentes) → NÃO compara.
  // (o caso real: copo do Racor R$165 × filtro de combustível R$592 no NCM de filtros)
  const familia: ItemHistorico[] = [
    item({ cnpj: '1', fornecedor: 'A', ncm: 'FILT', descricao: 'COPO FILTRO RACOR', preco: 16500 }),
    item({ cnpj: '2', fornecedor: 'B', ncm: 'FILT', descricao: 'FILTRO COMB,ELEMENTO', preco: 59200 }),
  ];
  verificar('Conserto: mesmo NCM, itens DIFERENTES não viram oportunidade',
    compararProdutosEntreFornecedores(familia).length === 0);

  // Mesmo produto, um com nº de peça e outro sem → CASAM (nº tirado do nome).
  const mesmo: ItemHistorico[] = [
    item({ cnpj: '1', fornecedor: 'D Caminho', ncm: 'FILT', descricao: 'FILTRO COMB,ELEMENTO .', preco: 49247 }),
    item({ cnpj: '2', fornecedor: 'Avanty', ncm: 'FILT', descricao: '2277129 - FILTRO COMB,ELEMENTO .', preco: 59263 }),
  ];
  const ops = compararProdutosEntreFornecedores(mesmo);
  verificar('Conserto: mesmo item (com/sem nº de peça) casa', ops.length === 1);
  verificar('Conserto: nº de peça 2277129 exposto', ops[0]?.numero_peca === '2277129', String(ops[0]?.numero_peca));
  verificar('Conserto: mais barato é D Caminho (49247)', ops[0]?.mais_barato.preco === 49247, String(ops[0]?.mais_barato.preco));
}

// ---------- Painel: mudancasDePreco ----------
console.log('\n--- mudancasDePreco ---');
{
  const itens: ItemHistorico[] = [
    item({ codigo: 'DEG', descricao: 'Degrau', preco: 1000, data: '2026-01-01' }),
    item({ codigo: 'DEG', descricao: 'Degrau', preco: 1000, data: '2026-02-01' }),
    item({ codigo: 'DEG', descricao: 'Degrau', preco: 1400, data: '2026-03-01' }),
    item({ codigo: 'DEG', descricao: 'Degrau', preco: 1420, data: '2026-04-01' }),
    item({ codigo: 'EST', descricao: 'Estavel', preco: 500, data: '2026-01-01' }),
    item({ codigo: 'EST', descricao: 'Estavel', preco: 505, data: '2026-02-01' }),
    item({ codigo: 'EST', descricao: 'Estavel', preco: 500, data: '2026-03-01' }),
    item({ codigo: 'CAI', descricao: 'Caindo', preco: 1000, data: '2026-01-01' }),
    item({ codigo: 'CAI', descricao: 'Caindo', preco: 1000, data: '2026-02-01' }),
    item({ codigo: 'CAI', descricao: 'Caindo', preco: 700, data: '2026-03-01' }),
  ];
  const m = mudancasDePreco(itens);
  verificar('Mudança: degrau aparece', m.some((x) => x.descricao === 'Degrau' && x.classificacao === 'degrau'));
  verificar('Mudança: estável NÃO aparece', !m.some((x) => x.descricao === 'Estavel'));
  verificar('Mudança: queda NÃO aparece (foco em subida)', !m.some((x) => x.descricao === 'Caindo'));
  const d = m.find((x) => x.descricao === 'Degrau')!;
  verificar('Mudança: variação 42%', d.variacao_pct === 42, String(d.variacao_pct));
  verificar('Mudança: impacto anual > 0', d.impacto_anual > 0, String(d.impacto_anual));
}

// ---------- Painel: custoPorVeiculo ----------
console.log('\n--- custoPorVeiculo ---');
{
  const agora = Date.parse('2026-07-01T12:00:00Z');
  const notas: NotaVeiculo[] = [
    { id: 'n1', placas: ['ABC1D23'], valor: 100000, data: '2026-06-15T10:00:00Z' }, // período
    { id: 'n2', placas: ['ABC1D23'], valor: 50000, data: '2026-05-20T10:00:00Z' }, // período
    { id: 'n3', placas: ['ABC1D23'], valor: 60000, data: '2026-03-01T10:00:00Z' }, // anterior (90–180d)
    { id: 'n4', placas: ['ABC1D23', 'XYZ4E56'], valor: 200000, data: '2026-06-10T10:00:00Z' }, // divide
    { id: 'n5', placas: ['ABC1D23'], valor: 999999, data: '2025-01-01T10:00:00Z' }, // fora
  ];
  const itensV: ItemVeiculo[] = [
    { nota_id: 'n1', descricao: 'Pneu', valor: 70000 },
    { nota_id: 'n1', descricao: 'Filtro', valor: 30000 },
  ];
  const v = custoPorVeiculo(notas, itensV, { agora, dias: 90 });
  const abc = v.find((x) => x.placa === 'ABC1D23')!;
  verificar('Veículo: total do período (100000+50000+100000=250000)', abc.total === 250000, String(abc.total));
  verificar('Veículo: 3 notas no período', abc.notas === 3, String(abc.notas));
  verificar('Veículo: variação vs anterior 317%', abc.variacao_pct === 317, String(abc.variacao_pct));
  verificar('Veículo: top item Pneu 70000', abc.top_itens[0]?.descricao === 'Pneu' && abc.top_itens[0]?.total === 70000);
  const xyz = v.find((x) => x.placa === 'XYZ4E56')!;
  verificar('Veículo: multi-placa divide igual (100000)', xyz.total === 100000, String(xyz.total));
  verificar('Veículo: ordenado por total (ABC 1º)', v[0].placa === 'ABC1D23');

  const vt = custoPorVeiculo(notas, itensV, { agora, dias: null });
  const abcT = vt.find((x) => x.placa === 'ABC1D23')!;
  verificar('Veículo (tudo): soma tudo (1309999) e variação null',
    abcT.total === 1309999 && abcT.variacao_pct === null, `${abcT.total}/${abcT.variacao_pct}`);
}

// ---------- fichaVeiculo (ficha de UM veículo) ----------
console.log('\n--- fichaVeiculo ---');
{
  const agora = Date.parse('2026-07-01T12:00:00Z');
  const notas: NotaFichaVeiculo[] = [
    { id: 'n1', numero: '101', emitente_nome: 'Posto A', placas: ['ABC1D23'], valor: 100000, data: '2026-06-15T10:00:00Z', data_emissao: '2026-06-14T00:00:00Z' },
    { id: 'n2', numero: '102', emitente_nome: 'Posto B', placas: ['ABC1D23'], valor: 50000, data: '2026-05-20T10:00:00Z', data_emissao: null },
    { id: 'n3', numero: '103', emitente_nome: 'Posto C', placas: ['ABC1D23'], valor: 60000, data: '2026-03-01T10:00:00Z', data_emissao: null }, // anterior (90–180d)
    { id: 'n4', numero: '104', emitente_nome: 'Oficina', placas: ['ABC1D23', 'XYZ4E56'], valor: 200000, data: '2026-06-10T10:00:00Z', data_emissao: null }, // divide → 100000
    { id: 'n5', numero: '105', emitente_nome: 'Velha', placas: ['ABC1D23'], valor: 999999, data: '2025-01-01T10:00:00Z', data_emissao: null }, // fora
    { id: 'n6', numero: '106', emitente_nome: 'Outro', placas: ['ZZZ9Z99'], valor: 500000, data: '2026-06-01T10:00:00Z', data_emissao: null }, // outra placa
  ];
  const itensV: ItemVeiculo[] = [
    { nota_id: 'n1', descricao: 'Pneu', valor: 70000 },
    { nota_id: 'n1', descricao: 'Filtro', valor: 30000 },
    { nota_id: 'n4', descricao: 'Pneu', valor: 40000 }, // multi-placa → 20000 pro ABC
  ];

  const f = fichaVeiculo('ABC1D23', notas, itensV, { agora, dias: 90 });
  verificar('Ficha: total do período (100000+50000+100000=250000)', f.total === 250000, String(f.total));
  verificar('Ficha: total anterior (60000)', f.total_anterior === 60000, String(f.total_anterior));
  verificar('Ficha: 3 notas no período', f.notas_no_periodo === 3 && f.notas.length === 3, String(f.notas_no_periodo));
  verificar('Ficha: variação vs anterior 317%', f.variacao_pct === 317, String(f.variacao_pct));
  verificar('Ficha: notas da mais recente pra antiga (n1 primeiro)', f.notas[0]?.id === 'n1', f.notas.map((n) => n.id).join(','));
  const compart = f.notas.find((n) => n.id === 'n4')!;
  verificar('Ficha: multi-placa marcada compartilhada + valor rateado (100000)',
    compart.compartilhada === true && compart.n_placas === 2 && compart.valor_atribuido === 100000,
    `${compart.compartilhada}/${compart.valor_atribuido}`);
  verificar('Ficha: item multi-placa rateado no top (Pneu 70000+20000=90000)',
    f.top_itens[0]?.descricao === 'Pneu' && f.top_itens[0]?.total === 90000,
    `${f.top_itens[0]?.descricao}/${f.top_itens[0]?.total}`);
  verificar('Ficha: nota de outra placa (n6) NÃO entra', !f.notas.some((n) => n.id === 'n6'));

  const ft = fichaVeiculo('ABC1D23', notas, itensV, { agora, dias: null });
  verificar('Ficha (tudo): soma tudo (1309999), variação null e sem anterior',
    ft.total === 1309999 && ft.variacao_pct === null && ft.total_anterior === 0,
    `${ft.total}/${ft.variacao_pct}/${ft.total_anterior}`);

  const vazio = fichaVeiculo('SEMNOTA0', notas, itensV, { agora, dias: 90 });
  verificar('Ficha: placa sem notas → zerada',
    vazio.total === 0 && vazio.notas.length === 0 && vazio.variacao_pct === null);
}

// ===========================================================================
// ETAPA 8 — relatórios de custo
// ===========================================================================

// Helper: uma linha de nota_itens já derivada.
function ih(p: Partial<ItemHistorico> & { cnpj: string; preco: number }): ItemHistorico {
  return {
    cnpj: p.cnpj,
    fornecedor: p.fornecedor ?? `Forn ${p.cnpj}`,
    canonico_id: p.canonico_id ?? null,
    nota_id: p.nota_id ?? null,
    ncm: 'ncm' in p ? (p.ncm ?? null) : '87089990',
    codigo: p.codigo ?? 'C1',
    descricao: p.descricao ?? 'PNEU 295',
    unidade: p.unidade ?? 'UN',
    quantidade: p.quantidade ?? 10,
    preco: p.preco,
    data: p.data ?? '2026-05-01',
    categoria_confirmada: p.categoria_confirmada ?? null,
    modelo: p.modelo ?? null,
  };
}

console.log('\n--- Etapa 8: chave de produto (canônico > NCM+nome) ---');
{
  const comCanonico = ih({ cnpj: '1', preco: 100, canonico_id: 'k1', descricao: 'PNEU 295 LISO' });
  const outroNome = ih({ cnpj: '2', preco: 200, canonico_id: 'k1', descricao: 'PNEU RADIAL 295' });
  verificar('Chave: canônico manda (nomes diferentes, mesma chave)',
    chaveProduto(comCanonico) === chaveProduto(outroNome), String(chaveProduto(outroNome)));
  verificar('Chave: canônico usa prefixo c:', chaveProduto(comCanonico) === 'c:k1');

  const semCanonico = ih({ cnpj: '1', preco: 100 });
  verificar('Chave: sem canônico cai em n:NCM|nome',
    chaveProduto(semCanonico)?.startsWith('n:87089990|') === true, String(chaveProduto(semCanonico)));
  verificar('Chave: sem canônico e sem NCM → null',
    chaveProduto(ih({ cnpj: '1', preco: 1, ncm: null })) === null);

  // Canônicos DIFERENTES não juntam, mesmo com nome idêntico (separar manual vale).
  const separados = [
    ih({ cnpj: '1', preco: 100, canonico_id: 'a' }),
    ih({ cnpj: '2', preco: 300, canonico_id: 'b' }),
  ];
  verificar('Comparação: canônicos diferentes NÃO viram oportunidade',
    compararProdutosEntreFornecedores(separados).length === 0);

  // Mesmo canônico com nomes diferentes JUNTA (o merge manual vale).
  const juntos = [
    ih({ cnpj: '1', preco: 100, canonico_id: 'k1', descricao: 'FILTRO COMB' }),
    ih({ cnpj: '2', preco: 150, canonico_id: 'k1', descricao: 'ELEMENTO FILTRANTE COMBUSTIVEL' }),
  ];
  const op = compararProdutosEntreFornecedores(juntos);
  verificar('Comparação: mesmo canônico junta nomes diferentes',
    op.length === 1 && op[0].chave === 'c:k1' && op[0].economia_pct === 50,
    `${op.length}/${op[0]?.chave}/${op[0]?.economia_pct}`);
}

console.log('\n--- Etapa 8: ranking de fornecedores ---');
{
  const itens = [
    // Produto X: forn 1 a R$1,00 e forn 2 a R$1,50 (50% mais caro)
    ih({ cnpj: '1', preco: 100, canonico_id: 'x', quantidade: 100, data: '2026-01-10' }),
    ih({ cnpj: '1', preco: 100, canonico_id: 'x', quantidade: 100, data: '2026-06-10' }),
    ih({ cnpj: '2', preco: 150, canonico_id: 'x', quantidade: 100, data: '2026-01-10' }),
    ih({ cnpj: '2', preco: 150, canonico_id: 'x', quantidade: 100, data: '2026-06-10' }),
    // Produto Y: só o forn 3 tem (não entra na comparação, mas conta no gasto)
    ih({ cnpj: '3', preco: 500, canonico_id: 'y', quantidade: 2 }),
  ];
  const r = rankingFornecedores(itens);
  const f1 = r.find((x) => x.cnpj === '1')!;
  const f2 = r.find((x) => x.cnpj === '2')!;
  const f3 = r.find((x) => x.cnpj === '3')!;
  verificar('Ranking: quem cobra mais caro vem primeiro', r[0].cnpj === '2', r[0].cnpj);
  verificar('Ranking: mais barato tem sobrepreço zero', f1.sobrepreco_anual === 0, String(f1.sobrepreco_anual));
  verificar('Ranking: mais caro tem sobrepreço > 0', f2.sobrepreco_anual > 0, String(f2.sobrepreco_anual));
  verificar('Ranking: índice do mais barato = 100', f1.indice_preco === 100, String(f1.indice_preco));
  verificar('Ranking: índice do mais caro = 150', f2.indice_preco === 150, String(f2.indice_preco));
  verificar('Ranking: conta vezes mais barato/caro',
    f1.vezes_mais_barato === 1 && f2.vezes_mais_caro === 1,
    `${f1.vezes_mais_barato}/${f2.vezes_mais_caro}`);
  verificar('Ranking: gasto conta item sem comparação (500×2)', f3.gasto_total === 1000, String(f3.gasto_total));
  verificar('Ranking: sem produto comparável → índice null', f3.indice_preco === null, String(f3.indice_preco));
}

console.log('\n--- Etapa 8: comparador de dois fornecedores ---');
{
  const itens = [
    ih({ cnpj: '1', preco: 100, canonico_id: 'x', quantidade: 50, data: '2026-01-10' }),
    ih({ cnpj: '1', preco: 100, canonico_id: 'x', quantidade: 50, data: '2026-06-10' }),
    ih({ cnpj: '2', preco: 125, canonico_id: 'x', quantidade: 50, data: '2026-01-10' }),
    ih({ cnpj: '2', preco: 125, canonico_id: 'x', quantidade: 50, data: '2026-06-10' }),
    ih({ cnpj: '2', preco: 900, canonico_id: 'so-do-2' }),
  ];
  const c = compararDoisFornecedores(itens, '1', '2');
  verificar('Comparador: só o item em comum entra', c.itens_em_comum === 1, String(c.itens_em_comum));
  verificar('Comparador: diferença 25%', c.linhas[0].diferenca_pct === 25, String(c.linhas[0].diferenca_pct));
  verificar('Comparador: vencedor é o A', c.linhas[0].vencedor === 'a' && c.vitorias_a === 1);
  verificar('Comparador: economia anual > 0', c.economia_anual > 0, String(c.economia_anual));

  const semNada = compararDoisFornecedores(itens, '1', '9');
  verificar('Comparador: sem item em comum avisa', semNada.sem_itens_em_comum === true && semNada.linhas.length === 0);
  verificar('Comparador: mesmo fornecedor dos dois lados avisa',
    compararDoisFornecedores(itens, '1', '1').sem_itens_em_comum === true);

  // Unidade diferente não compara (litro × unidade).
  const unidades = [
    ih({ cnpj: '1', preco: 100, canonico_id: 'u', unidade: 'L' }),
    ih({ cnpj: '2', preco: 900, canonico_id: 'u', unidade: 'UN' }),
  ];
  verificar('Comparador: unidade diferente não vira linha',
    compararDoisFornecedores(unidades, '1', '2').itens_em_comum === 0);
}

console.log('\n--- Etapa 8: modelo de veículo ---');
{
  verificar('Modelo: as 4 grafias do NIJU viram a mesma chave',
    normalizarModelo('NIJU / NJSRFR 3E') === normalizarModelo('SR/NIJU NJSRFR 3E') &&
      normalizarModelo('SR / NIJU NJSRFR 3E') === normalizarModelo('SR/NIJU / NJSRFR 3E') &&
      normalizarModelo('NIJU / NJSRFR 3E') === 'NIJU NJSRFR 3E',
    normalizarModelo('SR/NIJU / NJSRFR 3E'));
  verificar('Modelo: DAF com sufixo SSC continua separado',
    normalizarModelo('DAF/XF FTS 480') !== normalizarModelo('DAF/XF FTS 480 SSC'));
  verificar('Modelo: vazio vira vazio', normalizarModelo(null) === '');

  const agora = Date.parse('2026-07-15T12:00:00Z');
  const dia = (d: number) => new Date(agora - d * 24 * 60 * 60 * 1000).toISOString();
  const notasM: NotaVeiculo[] = [
    { id: 'n1', placas: ['AAA1A11'], valor: 100000, data: dia(5) },
    { id: 'n2', placas: ['BBB2B22'], valor: 300000, data: dia(10) },
    { id: 'n3', placas: ['CCC3C33'], valor: 60000, data: dia(10) },
  ];
  const itensM: ItemVeiculo[] = [
    { nota_id: 'n1', descricao: 'Pneu', valor: 100000 },
    { nota_id: 'n2', descricao: 'Pneu', valor: 300000 },
  ];
  const frota: VeiculoFrota[] = [
    { placa: 'AAA1A11', marca_modelo: 'SR/NIJU NJSRFR 3E', ano_modelo: 2020, tipo: 'Carreta' },
    { placa: 'BBB2B22', marca_modelo: 'NIJU / NJSRFR 3E', ano_modelo: 2022, tipo: 'Carreta' },
    { placa: 'DDD4D44', marca_modelo: 'NIJU / NJSRFR 3E', ano_modelo: 2019, tipo: 'Carreta' },
    { placa: 'CCC3C33', marca_modelo: 'DAF/XF FTS 480', ano_modelo: 2021, tipo: 'Cavalo' },
  ];
  const modelos = custoPorModelo(notasM, itensM, frota, { agora, dias: 90 });
  const niju = modelos.find((m) => m.modelo === 'NIJU NJSRFR 3E')!;
  verificar('Modelo: junta as grafias num grupo só (400000)', niju.total === 400000, String(niju.total));
  verificar('Modelo: conta 3 na frota mas 2 com gasto',
    niju.veiculos === 3 && niju.veiculos_com_gasto === 2, `${niju.veiculos}/${niju.veiculos_com_gasto}`);
  verificar('Modelo: média por veículo QUE gastou (200000)',
    niju.media_por_veiculo === 200000, String(niju.media_por_veiculo));
  verificar('Modelo: anos ordenados', niju.anos.join(',') === '2019,2020,2022', niju.anos.join(','));
  verificar('Modelo: top item somado (400000)', niju.top_itens[0]?.total === 400000, String(niju.top_itens[0]?.total));
  verificar('Modelo: placas ordenadas pelo gasto', niju.placas[0]?.placa === 'BBB2B22', niju.placas[0]?.placa);
  verificar('Modelo: maior gasto total primeiro', modelos[0].modelo === 'NIJU NJSRFR 3E', modelos[0].modelo);
  verificar('Modelo: veículo sem modelo no cadastro não quebra',
    custoPorModelo(notasM, itensM, [{ placa: 'AAA1A11', marca_modelo: null, ano_modelo: null, tipo: null }],
      { agora, dias: 90 }).length === 0);
}

console.log('\n--- Etapa 8: série mensal (gráfico) ---');
{
  const agora = Date.parse('2026-07-15T12:00:00Z');
  const s = serieMensal(
    [
      { data: '2026-07-10T12:00:00Z', valor: 1000 },
      { data: '2026-07-11T12:00:00Z', valor: 500 },
      { data: '2026-05-02T12:00:00Z', valor: 300 },
      { data: '2020-01-01T12:00:00Z', valor: 999999 }, // fora da janela
    ],
    { agora, meses: 6 }
  );
  verificar('Série: 6 meses sem buraco', s.length === 6, String(s.length));
  verificar('Série: último mês é o atual', s[5].mes === '2026-07', s[5].mes);
  verificar('Série: soma do mês (1500) e contagem (2)', s[5].total === 1500 && s[5].notas === 2,
    `${s[5].total}/${s[5].notas}`);
  verificar('Série: mês sem nota vira 0', s[4].mes === '2026-06' && s[4].total === 0, `${s[4].mes}/${s[4].total}`);
  verificar('Série: ponto fora da janela é ignorado',
    s.reduce((t, p) => t + p.total, 0) === 1800, String(s.reduce((t, p) => t + p.total, 0)));
  // Fuso BR: 01/07 00h30 UTC = 30/06 21h30 no Brasil → conta em JUNHO.
  const fuso = serieMensal([{ data: '2026-07-01T00:30:00Z', valor: 700 }], { agora, meses: 3 });
  verificar('Série: usa o fuso do Brasil (vira mês anterior)',
    fuso.find((p) => p.mes === '2026-06')?.total === 700,
    JSON.stringify(fuso));
}

console.log('\n--- Etapa 8: drill-down das compras ---');
{
  const itens = [
    ih({ cnpj: '1', preco: 100, canonico_id: 'x', nota_id: 'n1', data: '2026-01-05', quantidade: 3 }),
    ih({ cnpj: '1', preco: 110, canonico_id: 'x', nota_id: 'n2', data: '2026-03-05', quantidade: 2 }),
    ih({ cnpj: '1', preco: 10000, canonico_id: 'x', nota_id: 'n3', data: '2026-04-05' }), // artefato 100×
    ih({ cnpj: '2', preco: 150, canonico_id: 'x', nota_id: 'n4', data: '2026-02-05' }),
  ];
  const compras = comprasDoProduto(itens, 'c:x');
  verificar('Drill-down: traz as 4 compras', compras.length === 4, String(compras.length));
  verificar('Drill-down: mais recente primeiro', compras[0].nota_id === 'n3', String(compras[0].nota_id));
  verificar('Drill-down: marca o artefato de escala como suspeito',
    compras.find((c) => c.nota_id === 'n3')?.suspeito === true &&
      compras.find((c) => c.nota_id === 'n1')?.suspeito === false);
  verificar('Drill-down: total da linha = preço × qtd (300)',
    compras.find((c) => c.nota_id === 'n1')?.total === 300,
    String(compras.find((c) => c.nota_id === 'n1')?.total));

  const porFornecedor = comprasDoProduto(itens, 'f:1::C1');
  verificar('Drill-down: chave f: filtra pelo fornecedor+código',
    porFornecedor.length === 3 && porFornecedor.every((c) => c.cnpj === '1'), String(porFornecedor.length));
  verificar('Drill-down: chave inexistente → vazio', comprasDoProduto(itens, 'c:zzz').length === 0);
}

console.log('\n--- Etapa 8: classificar peça por categoria ---');
{
  const regras = [
    { categoria: 'filtros', palavras: ['FILTRO'], compativel_entre_anos: true },
    { categoria: 'ar-condicionado', palavras: ['FILTRO DE AR CONDICIONADO'], compativel_entre_anos: false },
    { categoria: 'baterias', palavras: ['BATERIA'], compativel_entre_anos: true },
  ];
  verificar('Categoria: casa a palavra simples',
    classificarPeca('FILTRO DE OLEO', regras) === 'filtros', String(classificarPeca('FILTRO DE OLEO', regras)));
  verificar('Categoria: a palavra mais específica ganha',
    classificarPeca('Filtro de ar condicionado cabine', regras) === 'ar-condicionado',
    String(classificarPeca('Filtro de ar condicionado cabine', regras)));
  verificar('Categoria: ignora acento e caixa',
    classificarPeca('bateria 150ah', regras) === 'baterias');
  verificar('Categoria: nada casa → null', classificarPeca('PARAFUSO M8', regras) === null);
  verificar('Categoria: nome vazio → null', classificarPeca('', regras) === null);
}

console.log('\n--- Etapa 9: troca precipitada de peça essencial ---');
{
  const agora = Date.parse('2026-07-22T12:00:00Z');
  const dia = (d: number) => new Date(agora - d * 24 * 60 * 60 * 1000).toISOString();
  const base = {
    placa: 'ABC1D23',
    produto: 'c:filtro',
    descricao: 'FILTRO RACOR',
    categoria: 'filtros',
    intervalo_dias: 120,
    categoria_confirmada: true,
    valor: 15000,
  };
  const compras = [
    { ...base, nota_id: 'n1', numero: '100', data: dia(150) },
    { ...base, nota_id: 'n2', numero: '200', data: dia(120) }, // 30 dias depois: PRECIPITADA
    { ...base, nota_id: 'n3', numero: '300', data: dia(5) }, // 115 dias: quase no prazo, ainda precipitada
    // Outra placa, dentro do prazo — não acusa
    { ...base, placa: 'XYZ9Z99', nota_id: 'n4', numero: '400', data: dia(300) },
    { ...base, placa: 'XYZ9Z99', nota_id: 'n5', numero: '500', data: dia(10) },
  ];
  const t = trocasPrecipitadas(compras, { agora, dentroDeDias: null });
  verificar('Troca: acusa as 2 repetições da placa ABC (e nenhuma da XYZ)',
    t.length === 2 && t.every((x) => x.placa === 'ABC1D23'), `${t.length}/${t.map((x) => x.placa).join(',')}`);
  verificar('Troca: a mais gritante (30 dias) vem primeiro',
    t[0].dias_entre === 30 && t[0].antecipacao_dias === 90, `${t[0].dias_entre}/${t[0].antecipacao_dias}`);
  verificar('Troca: aponta as duas notas do par', t[0].anterior.numero === '100' && t[0].atual.numero === '200',
    `${t[0].anterior.numero}/${t[0].atual.numero}`);
  verificar('Troca: frase explica em português com placa, dias e esperado',
    t[0].frase.includes('ABC1D23') && t[0].frase.includes('30 dias') && t[0].frase.includes('120 dias'),
    t[0].frase);

  // Mesma manutenção lançada em 2 notas no mesmo dia: NÃO é troca precipitada.
  const mesmoDia = trocasPrecipitadas(
    [
      { ...base, nota_id: 'a', numero: '1', data: dia(10) },
      { ...base, nota_id: 'b', numero: '2', data: dia(10) },
    ],
    { agora, dentroDeDias: null }
  );
  verificar('Troca: duas notas do mesmo dia não acusam', mesmoDia.length === 0, String(mesmoDia.length));

  // Sem intervalo configurado (peça não essencial) → nunca acusa.
  const semIntervalo = trocasPrecipitadas(
    [
      { ...base, intervalo_dias: 0, nota_id: 'a', numero: '1', data: dia(60) },
      { ...base, intervalo_dias: 0, nota_id: 'b', numero: '2', data: dia(50) },
    ],
    { agora, dentroDeDias: null }
  );
  verificar('Troca: peça sem intervalo esperado não acusa', semIntervalo.length === 0);

  // Janela: repetição antiga fica de fora do recorte de 1 ano.
  const antiga = trocasPrecipitadas(
    [
      { ...base, nota_id: 'a', numero: '1', data: dia(800) },
      { ...base, nota_id: 'b', numero: '2', data: dia(780) },
    ],
    { agora, dentroDeDias: 365 }
  );
  verificar('Troca: repetição fora da janela de 1 ano é ignorada', antiga.length === 0);

  // Produtos diferentes na mesma placa não se misturam.
  const outros = trocasPrecipitadas(
    [
      { ...base, produto: 'c:filtro', nota_id: 'a', numero: '1', data: dia(40) },
      { ...base, produto: 'c:bateria', descricao: 'BATERIA', nota_id: 'b', numero: '2', data: dia(20) },
    ],
    { agora, dentroDeDias: null }
  );
  verificar('Troca: peças diferentes na mesma placa não viram par', outros.length === 0);

  // Categoria só SUGERIDA marca o achado como não confirmado (a tela avisa).
  const sugerida = trocasPrecipitadas(
    [
      { ...base, categoria_confirmada: false, nota_id: 'a', numero: '1', data: dia(60) },
      { ...base, categoria_confirmada: false, nota_id: 'b', numero: '2', data: dia(30) },
    ],
    { agora, dentroDeDias: null }
  );
  verificar('Troca: marca quando a categoria é só sugestão',
    sugerida.length === 1 && sugerida[0].categoria_confirmada === false);
}

console.log('\n--- Garantia automática (0057): recompra dentro da garantia ---');
{
  const agora = Date.parse('2026-07-22T12:00:00Z');
  const dia = (d: number) => new Date(agora - d * 24 * 60 * 60 * 1000).toISOString();
  const base = {
    placa: 'ABC1D23',
    produto: 'c:turbina',
    descricao: 'TURBINA',
    categoria: 'motor',
    intervalo_dias: 0, // não essencial — SÓ garantia
    garantia_dias: 90,
    categoria_confirmada: true,
    valor: 800000,
  };

  // Recompra 40 dias depois com garantia de 90 → EM GARANTIA (restavam 50).
  const g = recomprasEmGarantia(
    [
      { ...base, nota_id: 'g1', numero: '10', data: dia(60) },
      { ...base, nota_id: 'g2', numero: '20', data: dia(20) },
    ],
    { agora, dentroDeDias: null }
  );
  verificar('Garantia: acusa recompra dentro do prazo', g.length === 1, String(g.length));
  verificar('Garantia: dias_entre 40 / restavam 50',
    g[0]?.dias_entre === 40 && g[0]?.restavam_dias === 50, `${g[0]?.dias_entre}/${g[0]?.restavam_dias}`);
  verificar('Garantia: valor em jogo = recompra', g[0]?.valor_em_jogo === 800000, String(g[0]?.valor_em_jogo));
  verificar('Garantia: frase manda acionar a garantia com a NF anterior',
    !!g[0] && g[0].frase.includes('garantia') && g[0].frase.includes('NF 10'), g[0]?.frase);

  // Recompra DEPOIS do prazo → nada (garantia venceu).
  const vencida = recomprasEmGarantia(
    [
      { ...base, nota_id: 'a', numero: '1', data: dia(200) },
      { ...base, nota_id: 'b', numero: '2', data: dia(50) },
    ],
    { agora, dentroDeDias: null }
  );
  verificar('Garantia: recompra depois do prazo não acusa', vencida.length === 0, String(vencida.length));

  // Categoria sem garantia_dias → nunca acusa (mesmo dentro de 90 dias).
  const semGarantia = recomprasEmGarantia(
    [
      { ...base, garantia_dias: null, nota_id: 'a', numero: '1', data: dia(60) },
      { ...base, garantia_dias: null, nota_id: 'b', numero: '2', data: dia(20) },
    ],
    { agora, dentroDeDias: null }
  );
  verificar('Garantia: categoria sem prazo não acusa', semGarantia.length === 0);

  // Mesma manutenção em duas notas no mesmo dia → não é recompra.
  const mesmoDiaG = recomprasEmGarantia(
    [
      { ...base, nota_id: 'a', numero: '1', data: dia(10) },
      { ...base, nota_id: 'b', numero: '2', data: dia(10) },
    ],
    { agora, dentroDeDias: null }
  );
  verificar('Garantia: mesmo dia não acusa', mesmoDiaG.length === 0);

  // Peça só com garantia (intervalo 0) NÃO entra na troca precipitada.
  const trocasSoGarantia = trocasPrecipitadas(
    [
      { ...base, nota_id: 'a', numero: '1', data: dia(60) },
      { ...base, nota_id: 'b', numero: '2', data: dia(20) },
    ],
    { agora, dentroDeDias: null }
  );
  verificar('Garantia: intervalo 0 fica fora da troca precipitada', trocasSoGarantia.length === 0);

  // Ordenação: mais dinheiro em jogo primeiro.
  const ordenado = recomprasEmGarantia(
    [
      { ...base, produto: 'c:a', valor: 10000, nota_id: 'a1', numero: '1', data: dia(60) },
      { ...base, produto: 'c:a', valor: 10000, nota_id: 'a2', numero: '2', data: dia(20) },
      { ...base, produto: 'c:b', valor: 900000, nota_id: 'b1', numero: '3', data: dia(60) },
      { ...base, produto: 'c:b', valor: 900000, nota_id: 'b2', numero: '4', data: dia(20) },
    ],
    { agora, dentroDeDias: null }
  );
  verificar('Garantia: mais dinheiro em jogo primeiro',
    ordenado.length === 2 && ordenado[0].valor_em_jogo === 900000, `${ordenado.length}/${ordenado[0]?.valor_em_jogo}`);
}

console.log('\n--- Aplicação divergente (0059): peça fora da aplicação conhecida ---');
{
  const agora = Date.parse('2026-07-26T12:00:00Z');
  const dia = (d: number) => new Date(agora - d * 24 * 60 * 60 * 1000).toISOString();
  const base = (extra: Partial<ItemHistorico>): ItemHistorico => ({
    cnpj: '111', fornecedor: 'F', canonico_id: 'c1', nota_id: 'n?', ncm: '1', codigo: 'X',
    descricao: 'PASTILHA FREIO', unidade: 'JG', quantidade: 1, preco: 50000,
    data: dia(100), modelo: 'VOLVO FH 460', ano: 2020, placa: 'AAA1A11',
    status: 'autorizada', categoria_confirmada: null, identidade_confirmada: false, uf: null,
    ...extra,
  });

  // 3 compras sempre FH 460 + 1 recente pra ACTROS → acusa.
  const acusa = aplicacoesDivergentes([
    base({ nota_id: 'a', data: dia(200) }),
    base({ nota_id: 'b', data: dia(150) }),
    base({ nota_id: 'c', data: dia(100) }),
    base({ nota_id: 'd', data: dia(5), modelo: 'MB ACTROS 2651', placa: 'BBB2B22' }),
  ], { agora });
  verificar('Aplicação: acusa modelo novo', acusa.length === 1, String(acusa.length));
  verificar('Aplicação: aponta o modelo novo e os conhecidos',
    acusa[0]?.modelo_novo === 'MB ACTROS 2651' && acusa[0]?.modelos_conhecidos.join() === 'VOLVO FH 460',
    JSON.stringify(acusa[0]));
  verificar('Aplicação: frase cita a placa', !!acusa[0] && acusa[0].frase.includes('BBB2B22'), acusa[0]?.frase);

  // Compra nova no MESMO modelo → nada.
  const mesmo = aplicacoesDivergentes([
    base({ nota_id: 'a', data: dia(200) }),
    base({ nota_id: 'b', data: dia(150) }),
    base({ nota_id: 'c', data: dia(100) }),
    base({ nota_id: 'd', data: dia(5) }),
  ], { agora });
  verificar('Aplicação: mesmo modelo não acusa', mesmo.length === 0, String(mesmo.length));

  // Histórico curto (2 compras) → não estabelece aplicação, não acusa.
  const curto = aplicacoesDivergentes([
    base({ nota_id: 'a', data: dia(200) }),
    base({ nota_id: 'b', data: dia(150) }),
    base({ nota_id: 'd', data: dia(5), modelo: 'MB ACTROS 2651' }),
  ], { agora });
  verificar('Aplicação: histórico curto não acusa', curto.length === 0, String(curto.length));

  // Item comprado pra 3+ modelos = universal → nunca acusa.
  const universal = aplicacoesDivergentes([
    base({ nota_id: 'a', data: dia(200), modelo: 'M1' }),
    base({ nota_id: 'b', data: dia(180), modelo: 'M2' }),
    base({ nota_id: 'c', data: dia(160), modelo: 'M3' }),
    base({ nota_id: 'x', data: dia(140), modelo: 'M1' }),
    base({ nota_id: 'd', data: dia(5), modelo: 'M4' }),
  ], { agora });
  verificar('Aplicação: peça universal (3+ modelos) não acusa', universal.length === 0, String(universal.length));

  // Compra divergente ANTIGA (fora da janela de 30 dias) → não acusa.
  const antiga = aplicacoesDivergentes([
    base({ nota_id: 'a', data: dia(300) }),
    base({ nota_id: 'b', data: dia(250) }),
    base({ nota_id: 'c', data: dia(200) }),
    base({ nota_id: 'd', data: dia(90), modelo: 'MB ACTROS 2651' }),
  ], { agora });
  verificar('Aplicação: divergência antiga não acusa', antiga.length === 0, String(antiga.length));

  // Sem canônico ou sem modelo → fora.
  const semDados = aplicacoesDivergentes([
    base({ nota_id: 'a', data: dia(200), canonico_id: null }),
    base({ nota_id: 'd', data: dia(5), modelo: null }),
  ], { agora });
  verificar('Aplicação: sem canônico/modelo fica fora', semDados.length === 0, String(semDados.length));

  // Duas notas novas pro MESMO modelo novo → UM achado só (dedupe).
  const dedupe = aplicacoesDivergentes([
    base({ nota_id: 'a', data: dia(200) }),
    base({ nota_id: 'b', data: dia(150) }),
    base({ nota_id: 'c', data: dia(100) }),
    base({ nota_id: 'd', data: dia(6), modelo: 'MB ACTROS 2651' }),
    base({ nota_id: 'e', data: dia(5), modelo: 'MB ACTROS 2651' }),
  ], { agora });
  verificar('Aplicação: um achado por modelo novo', dedupe.length === 1, String(dedupe.length));
}

// ---------- Fatia 2: categoria do item + filtros em memória ----------
console.log('\n--- Categoria do item e filtros (Fatia 2) ---');
{
  const regras: RegraCategoriaPeca[] = [
    { categoria: 'filtros', palavras: ['filtro'], compativel_entre_anos: true },
    { categoria: 'pneus', palavras: ['pneu'], compativel_entre_anos: false },
  ];

  // resolverCategoriaItem: confirmada manda sobre a sugestão.
  const conf = resolverCategoriaItem({ categoria_confirmada: 'Pneus', descricao: 'FILTRO DE OLEO' }, regras);
  verificar('Categoria: confirmada vence a sugestão', conf.categoria === 'pneus' && conf.confirmada === true);
  const sug = resolverCategoriaItem({ categoria_confirmada: null, descricao: 'FILTRO DE OLEO' }, regras);
  verificar('Categoria: sem confirmada, sugere por nome', sug.categoria === 'filtros' && sug.confirmada === false);
  const nada = resolverCategoriaItem({ categoria_confirmada: null, descricao: 'PARAFUSO' }, regras);
  verificar('Categoria: nada casa → null', nada.categoria === null && nada.confirmada === false);

  const it = (over: Partial<ItemHistorico>): ItemHistorico => ({
    cnpj: '111', fornecedor: 'F', ncm: '1', codigo: null, descricao: 'FILTRO',
    unidade: 'UN', quantidade: 1, preco: 100, data: '2026-07-20', status: 'autorizada',
    ...over,
  });
  const A = it({ cnpj: '111', descricao: 'FILTRO', placa: 'ABC1D23', modelo: 'NIJU X', ano: 2020, data: '2026-07-20' });
  const B = it({ cnpj: '222', descricao: 'PNEU', placa: 'XYZ4E56', modelo: 'NIJU X', ano: 2022, data: '2026-07-19', status: 'recusada' });
  const C = it({ cnpj: '111', descricao: 'FILTRO', placa: 'DEF4G56', modelo: 'VOLVO', ano: 2019, data: '2026-01-01' });
  const todos = [A, B, C];
  const agora = Date.parse('2026-07-22T00:00:00Z');

  verificar('Filtro: recusada fica de fora por padrão',
    aplicarFiltros(todos, {}, regras, agora).length === 2);
  verificar('Filtro: incluirRecusada traz tudo',
    aplicarFiltros(todos, { incluirRecusada: true }, regras, agora).length === 3);
  verificar('Filtro: por CNPJ (ignora pontuação)',
    aplicarFiltros(todos, { cnpj: '11.1' }, regras, agora).length === 2);
  verificar('Filtro: por categoria sugerida',
    aplicarFiltros(todos, { categoria: 'filtros' }, regras, agora).length === 2);
  verificar('Filtro: por modelo (normaliza a entrada)',
    aplicarFiltros(todos, { modelo: 'niju-x' }, regras, agora).length === 1);
  verificar('Filtro: por janela de dias',
    aplicarFiltros(todos, { dias: 7 }, regras, agora).length === 1);
  verificar('Filtro: por placa',
    aplicarFiltros(todos, { placa: 'abc1d23' }, regras, agora).length === 1);
}

// ---------- Fatia 5: melhor fornecedor por categoria (F1) ----------
console.log('\n--- Melhor fornecedor por categoria (F1) ---');
{
  const regras: RegraCategoriaPeca[] = [
    { categoria: 'filtros', palavras: ['filtro'], compativel_entre_anos: true },
  ];
  const itens: ItemHistorico[] = [
    // Categoria "filtros": mesmo produto (ncm FIL) de 2 fornecedores; Barato < Caro.
    item({ cnpj: '1', fornecedor: 'Barato', ncm: 'FIL', descricao: 'FILTRO OLEO', preco: 1000, data: '2026-05-01' }),
    item({ cnpj: '1', fornecedor: 'Barato', ncm: 'FIL', descricao: 'FILTRO OLEO', preco: 1000, data: '2026-06-01' }),
    item({ cnpj: '2', fornecedor: 'Caro', ncm: 'FIL', descricao: 'FILTRO OLEO', preco: 1300, data: '2026-05-15' }),
    item({ cnpj: '2', fornecedor: 'Caro', ncm: 'FIL', descricao: 'FILTRO OLEO', preco: 1300, data: '2026-06-15' }),
    // Sem categoria (nenhuma palavra casa) → ignorado.
    item({ cnpj: '3', fornecedor: 'Outro', ncm: 'XX', descricao: 'PARAFUSO', preco: 50 }),
  ];
  const cats = melhorFornecedorPorCategoria(itens, regras);
  const filtros = cats.find((x) => x.categoria === 'filtros');
  verificar('Melhor/categoria: só agrupa item com categoria', cats.length === 1 && !!filtros);
  verificar('Melhor/categoria: aponta o mais barato', filtros?.melhor?.fornecedor === 'Barato');
  verificar('Melhor/categoria: 2 fornecedores comparáveis', (filtros?.comparaveis ?? 0) === 2);
}

// ---------- Panoramas: NADA some em silêncio (modo "Tudo" da tela) ----------
console.log('\n--- panoramaProdutos (ver tudo) ---');
{
  const itens: ItemHistorico[] = [
    // A: dá pra economizar (1000 x 1150)
    item({ cnpj: '1', fornecedor: 'Barato', ncm: 'A', preco: 1000 }),
    item({ cnpj: '2', fornecedor: 'Caro', ncm: 'A', preco: 1150 }),
    // B: os dois cobram igual → EMPATE (antes sumia)
    item({ cnpj: '1', fornecedor: 'X', ncm: 'B', preco: 500 }),
    item({ cnpj: '2', fornecedor: 'Y', ncm: 'B', preco: 500 }),
    // D: um fornecedor só → SEM COMPARAÇÃO (antes sumia)
    item({ cnpj: '1', fornecedor: 'Único', ncm: 'D', preco: 700 }),
  ];
  const todos = panoramaProdutos(itens);
  const a = todos.find((l) => l.ncm === 'A');
  const b = todos.find((l) => l.ncm === 'B');
  const d = todos.find((l) => l.ncm === 'D');

  verificar('Panorama: os 3 grupos aparecem (nada some)', todos.length === 3);
  verificar('Panorama: A é oportunidade', a?.estado === 'oportunidade');
  verificar('Panorama: B é empate', b?.estado === 'empate');
  verificar('Panorama: empate não inventa economia', b?.economia_anual === 0 && b?.economia_pct === 0);
  verificar('Panorama: empate explica o motivo', !!b?.motivo && b.motivo.includes('mesmo preço'));
  verificar('Panorama: D é sem_comparacao', d?.estado === 'sem_comparacao');
  verificar('Panorama: sem_comparacao explica o motivo', !!d?.motivo && d.motivo.includes('Só '));
  verificar('Panorama: oportunidade vem primeiro', todos[0]?.estado === 'oportunidade');
  verificar(
    'Panorama: a lente enxuta é subconjunto do panorama',
    compararProdutosEntreFornecedores(itens).length ===
      todos.filter((l) => l.estado === 'oportunidade').length,
  );
}

console.log('\n--- panoramaMovimento (sobe, cai, neutro, curto) ---');
{
  const subiu: ItemHistorico[] = [
    item({ cnpj: '9', codigo: 'S1', preco: 1000, data: '2026-01-01' }),
    item({ cnpj: '9', codigo: 'S1', preco: 1000, data: '2026-02-01' }),
    item({ cnpj: '9', codigo: 'S1', preco: 1300, data: '2026-03-01' }),
  ];
  const caiu: ItemHistorico[] = [
    item({ cnpj: '8', codigo: 'C1', preco: 1000, data: '2026-01-01' }),
    item({ cnpj: '8', codigo: 'C1', preco: 1000, data: '2026-02-01' }),
    item({ cnpj: '8', codigo: 'C1', preco: 700, data: '2026-03-01' }),
  ];
  const parado: ItemHistorico[] = [
    item({ cnpj: '7', codigo: 'N1', preco: 900, data: '2026-01-01' }),
    item({ cnpj: '7', codigo: 'N1', preco: 900, data: '2026-02-01' }),
  ];
  const uma: ItemHistorico[] = [item({ cnpj: '6', codigo: 'U1', preco: 400, data: '2026-01-01' })];

  const todos = panoramaMovimento([...subiu, ...caiu, ...parado, ...uma]);
  const s1 = todos.find((l) => l.chave.endsWith('S1'));
  const c1 = todos.find((l) => l.chave.endsWith('C1'));
  const n1 = todos.find((l) => l.chave.endsWith('N1'));
  const u1 = todos.find((l) => l.chave.endsWith('U1'));

  verificar('Movimento: os 4 produtos aparecem', todos.length === 4);
  verificar('Movimento: subida marcada', s1?.estado === 'subiu' && s1.variacao_pct > 0);
  verificar('Movimento: QUEDA aparece (antes sumia)', c1?.estado === 'caiu');
  verificar('Movimento: queda tem variação NEGATIVA', (c1?.variacao_pct ?? 0) < 0);
  verificar('Movimento: queda tem impacto negativo (você economiza)', (c1?.impacto_anual ?? 0) < 0);
  verificar('Movimento: preço parado é neutro', n1?.estado === 'neutro');
  verificar('Movimento: neutro explica que não mudou', !!n1?.motivo && n1.motivo.includes('Mesmo preço'));
  verificar('Movimento: uma compra só é histórico curto', u1?.estado === 'historico_curto');
  verificar('Movimento: histórico curto não inventa preço anterior', u1?.preco_anterior === null);
  verificar('Movimento: subida vem antes da queda na ordem', (todos.indexOf(s1!) < todos.indexOf(c1!)));
  verificar(
    'Movimento: a lente enxuta só traz subida',
    mudancasDePreco([...subiu, ...caiu, ...parado, ...uma]).every((m) => m.variacao_pct > 0),
  );
  // limiar configurável: com 40% a subida de 30% vira neutro
  const frouxo = panoramaMovimento(subiu, 40).find((l) => l.chave.endsWith('S1'));
  verificar('Movimento: limiar maior joga a subida pra neutro', frouxo?.estado === 'neutro');
}

// ---------- Auditoria de 23/07/2026: as regras que faziam a tela mentir ------
// Cada bloco abaixo nasceu de um caso REAL encontrado em produção. Se algum
// quebrar, a área Custo voltou a afirmar coisa que os dados não sustentam.
{
  console.log('');
  console.log('--- Auditoria: histórico falso dentro de UMA nota ---');

  // Caso PNEUFER: duas linhas do mesmo código na MESMA nota, preços muito
  // diferentes. Antes virava "subiu 757%"; é uma compra só.
  const mesmaNota: ItemHistorico[] = [
    item({ cnpj: '9', codigo: 'CH', nota_id: 'nf-1', descricao: 'CHUMBO 150', preco: 210, data: '2026-05-01' }),
    item({ cnpj: '9', codigo: 'CH', nota_id: 'nf-1', descricao: 'CHUMBO 150', preco: 1800, data: '2026-05-01' }),
  ];
  const umaNota = panoramaMovimento(mesmaNota)[0];
  verificar('Nota única: 2 linhas da mesma nota NÃO viram movimento de preço', umaNota?.estado === 'historico_curto');
  verificar('Nota única: conta 1 compra (notas), não 2 linhas', umaNota?.compras === 1 && umaNota.linhas === 2);
  verificar('Nota única: o motivo explica que veio tudo na mesma nota', !!umaNota?.motivo.includes('MESMA nota'));

  // Caso IMPÉRIO: o fornecedor usa o mesmo cProd pra produtos DIFERENTES.
  const codigoBagunçado: ItemHistorico[] = [
    item({ cnpj: '9', codigo: '0001', nota_id: 'nf-2', descricao: 'BOMBA DE OLEO', preco: 203963, data: '2026-05-02' }),
    item({ cnpj: '9', codigo: '0001', nota_id: 'nf-2', descricao: 'TRAVA ROSCA', preco: 6854, data: '2026-05-02' }),
  ];
  const bagunca = panoramaMovimento(codigoBagunçado)[0];
  verificar('Código repetido: vira estado próprio, não variação', bagunca?.estado === 'codigo_reutilizado');
  verificar('Código repetido: não inventa preço anterior', bagunca?.preco_anterior === null);

  // Duas NOTAS distintas continuam sendo movimento de verdade.
  const duasNotas: ItemHistorico[] = [
    item({ cnpj: '9', codigo: 'OK', nota_id: 'nf-3', preco: 1000, data: '2026-05-01' }),
    item({ cnpj: '9', codigo: 'OK', nota_id: 'nf-4', preco: 1500, data: '2026-06-01' }),
  ];
  verificar('Duas notas continuam virando movimento', panoramaMovimento(duasNotas)[0]?.estado === 'subiu');
}

{
  console.log('');
  console.log('--- Auditoria: matriz e filial são a MESMA empresa ---');
  const matrizFilial: ItemHistorico[] = [
    item({ cnpj: '17988730000145', fornecedor: 'ALIS', nota_id: 'a1', preco: 1000, data: '2026-05-01' }),
    item({ cnpj: '17988730000307', fornecedor: 'ALIS', nota_id: 'a2', preco: 1000, data: '2026-06-01' }),
  ];
  const grupo = panoramaProdutos(matrizFilial)[0];
  verificar('Matriz+filial: uma empresa só na comparação', grupo?.fornecedores.length === 1);
  verificar('Matriz+filial: a tela sabe que são 2 unidades', grupo?.fornecedores[0].unidades === 2);
  verificar('Matriz+filial: não inventa oportunidade', grupo?.estado === 'sem_comparacao');
  verificar('Matriz+filial: ranking traz uma linha só', rankingFornecedores(matrizFilial).length === 1);
  verificar(
    'Matriz+filial: comparador recusa e explica',
    compararDoisFornecedores(matrizFilial, '17988730000145', '17988730000307').mesma_empresa === true,
  );
}

{
  console.log('');
  console.log('--- Auditoria: economia anual só com repetição de compra ---');
  const compraUnica: ItemHistorico[] = [
    item({ cnpj: '11111111000101', fornecedor: 'Barato', nota_id: 'u1', ncm: 'X', descricao: 'FILTRO', preco: 1000, quantidade: 1, data: '2026-05-01' }),
    item({ cnpj: '22222222000102', fornecedor: 'Caro', nota_id: 'u2', ncm: 'X', descricao: 'FILTRO', preco: 1200, quantidade: 1, data: '2026-05-01' }),
  ];
  const solto = panoramaProdutos(compraUnica)[0];
  verificar('Compra única: aponta a oportunidade', solto?.estado === 'oportunidade');
  verificar('Compra única: NÃO projeta o ano (era ×12 no chute)', solto?.economia_anual === 0);
  verificar('Compra única: marca a projeção como não confiável', solto?.projecao_confiavel === false);
  verificar('Compra única: a diferença por unidade continua afirmada', solto?.economia_por_unidade === 200);

  const repetida: ItemHistorico[] = [
    ...compraUnica,
    item({ cnpj: '22222222000102', fornecedor: 'Caro', nota_id: 'u3', ncm: 'X', descricao: 'FILTRO', preco: 1200, quantidade: 1, data: '2026-06-01' }),
  ];
  const comHistorico = panoramaProdutos(repetida)[0];
  verificar('Com repetição: volta a projetar o ano', comHistorico?.economia_anual > 0);
  verificar('Com repetição: projeção marcada como confiável', comHistorico?.projecao_confiavel === true);
}

{
  console.log('');
  console.log('--- Auditoria: diferença grande demais pra ser a mesma peça ---');
  const duvidoso: ItemHistorico[] = [
    item({ cnpj: '11111111000101', fornecedor: 'A', nota_id: 'd1', ncm: 'Y', descricao: 'ELEMENTO FILTRO OLEO', preco: 15789, quantidade: 1, data: '2026-05-01' }),
    item({ cnpj: '22222222000102', fornecedor: 'B', nota_id: 'd2', ncm: 'Y', descricao: 'ELEMENTO FILTRO OLEO', preco: 42709, quantidade: 1, data: '2026-05-01' }),
    item({ cnpj: '22222222000102', fornecedor: 'B', nota_id: 'd3', ncm: 'Y', descricao: 'ELEMENTO FILTRO OLEO', preco: 42709, quantidade: 1, data: '2026-06-01' }),
  ];
  const linhaDuvidosa = panoramaProdutos(duvidoso)[0];
  verificar('Suspeita: 170% de diferença acende o alerta', linhaDuvidosa?.suspeita_item_diferente === true);
  verificar('Suspeita: fica FORA da conta de economia', linhaDuvidosa?.economia_anual === 0);
  verificar('Suspeita: o motivo manda conferir a peça', !!linhaDuvidosa?.motivo.includes('Confira'));
  verificar(
    'Suspeita: some da lente enxuta (não é achado confiável)',
    compararProdutosEntreFornecedores(duvidoso).length === 0,
  );
  verificar(
    'Suspeita: não contamina o índice de preço do fornecedor',
    rankingFornecedores(duvidoso).every((f) => f.indice_preco === null),
  );

  // Identidade confirmada por uma pessoa (merge manual) dispensa a suspeita.
  const confirmado = duvidoso.map((i) => ({
    ...i,
    canonico_id: 'canon-1',
    identidade_confirmada: true,
  }));
  verificar(
    'Suspeita: some quando alguém já confirmou que é a mesma peça',
    panoramaProdutos(confirmado)[0]?.suspeita_item_diferente === false,
  );
}

{
  console.log('');
  console.log('--- Auditoria: a data da compra é a EMISSÃO, não o cadastro ---');
  verificar(
    'Data: usa a emissão quando existe',
    dataDaCompra('2026-06-10', '2026-07-13T10:00:00Z') === '2026-06-10',
  );
  verificar('Data: sem emissão, cai no cadastro', dataDaCompra(null, '2026-07-13T10:00:00Z') === '2026-07-13T10:00:00Z');
  verificar('Data: emissão vazia cai no cadastro', dataDaCompra('  ', '2026-07-13T10:00:00Z') === '2026-07-13T10:00:00Z');
  verificar('Data: emissão inválida cai no cadastro', dataDaCompra('31/02/2026', '2026-07-13T10:00:00Z') === '2026-07-13T10:00:00Z');
  verificar(
    'Data: emissão no FUTURO (erro de digitação) cai no cadastro',
    dataDaCompra('2027-01-01', '2026-07-13T10:00:00Z') === '2026-07-13T10:00:00Z',
  );
  // Duas notas importadas no MESMO dia, emitidas em meses diferentes: a ordem da
  // série tem que ser a da emissão (antes era a da importação).
  const porEmissao: ItemHistorico[] = [
    item({ cnpj: '5', codigo: 'E1', nota_id: 'e1', preco: 2000, data: dataDaCompra('2026-06-01', '2026-07-13T10:00:00Z') }),
    item({ cnpj: '5', codigo: 'E1', nota_id: 'e2', preco: 1000, data: dataDaCompra('2026-07-05', '2026-07-13T09:00:00Z') }),
  ];
  const movimentoEmissao = panoramaMovimento(porEmissao)[0];
  verificar('Data: a compra mais recente é a de emissão mais nova', movimentoEmissao?.preco_atual === 1000);
  verificar('Data: e o preço caiu (não subiu)', movimentoEmissao?.estado === 'caiu');
}

{
  console.log('');
  console.log('--- Sugestão de junção de itens canônicos ---');
  const canon = (o: Partial<CanonicoParaJuntar>): CanonicoParaJuntar => ({
    id: 'x', nome: 'PECA', ncm: 'A', unidade: 'UN', fornecedores: ['1'], compras: 1, ...o,
  });
  // Mesmo número de peça em fornecedores diferentes = alta confiança.
  const porPeca = sugerirJuncoes([
    canon({ id: 'a', nome: '2277129 FILTRO COMB', fornecedores: ['111'] }),
    canon({ id: 'b', nome: 'FILTRO COMB 2277129', fornecedores: ['222'] }),
    canon({ id: 'c', nome: 'OUTRA COISA', fornecedores: ['333'] }),
  ]);
  verificar('Junção: acha o par pelo número de peça', porPeca.length === 1 && porPeca[0].itens.length === 2);
  verificar('Junção: número de peça é confiança alta', porPeca[0].confianca === 'alta');
  verificar('Junção: guarda o número de peça no motivo', porPeca[0].numero_peca === '2277129');

  // Nome quase igual, mesma unidade, fornecedores diferentes = média.
  const porNome = sugerirJuncoes([
    canon({ id: 'a', nome: 'CORREIA DENTADA', ncm: 'A', fornecedores: ['111'] }),
    canon({ id: 'b', nome: 'CORREIA DENTADA', ncm: 'B', fornecedores: ['222'] }),
  ]);
  verificar('Junção: nome igual com NCM diferente vira sugestão média', porNome.length === 1 && porNome[0].confianca === 'media');

  // Não sugere quando juntar NÃO cria comparação (mesmo fornecedor).
  const mesmoForn = sugerirJuncoes([
    canon({ id: 'a', nome: '999999 PECA', fornecedores: ['111'] }),
    canon({ id: 'b', nome: 'PECA 999999', fornecedores: ['111'] }),
  ]);
  verificar('Junção: ignora par do mesmo fornecedor (não rende comparação)', mesmoForn.length === 0);

  // Unidade diferente não junta (litro × peça).
  const unidadeDif = sugerirJuncoes([
    canon({ id: 'a', nome: 'OLEO 15W40', unidade: 'L', fornecedores: ['111'] }),
    canon({ id: 'b', nome: 'OLEO 15W40', unidade: 'UN', fornecedores: ['222'] }),
  ]);
  verificar('Junção: não junta unidades diferentes', unidadeDif.length === 0);

  // Um canônico entra em no máximo uma sugestão (peça ganha do nome).
  const semDup = sugerirJuncoes([
    canon({ id: 'a', nome: '555555 CORREIA', fornecedores: ['111'] }),
    canon({ id: 'b', nome: 'CORREIA 555555', fornecedores: ['222'] }),
    canon({ id: 'c', nome: 'CORREIA', fornecedores: ['333'] }),
  ]);
  const totalItens = semDup.reduce((s, g) => s + g.itens.length, 0);
  const idsUnicos = new Set(semDup.flatMap((g) => g.itens.map((i) => i.id)));
  verificar('Junção: nenhum canônico aparece em 2 sugestões', totalItens === idsUnicos.size);
}

{
  console.log('');
  console.log('--- Gasto por categoria de peça (onde o dinheiro vai) ---');
  const regrasCat: RegraCategoriaPeca[] = [
    { categoria: 'freios', palavras: ['FREIO', 'PASTILHA'], compativel_entre_anos: true },
    { categoria: 'filtros', palavras: ['FILTRO'], compativel_entre_anos: true },
  ];
  const agora = Date.parse('2026-07-23T12:00:00Z');
  const d = (iso: string) => iso;
  const gastoItens: ItemHistorico[] = [
    // freios no período atual (últimos 90 dias) — confirmado
    item({ descricao: 'PASTILHA FREIO', preco: 10000, quantidade: 2, data: d('2026-07-10'), categoria_confirmada: 'freios' }),
    // filtro no período atual — só sugerido
    item({ descricao: 'FILTRO OLEO', preco: 5000, quantidade: 1, data: d('2026-07-01') }),
    // freios no período ANTERIOR (91-180 dias atrás de 23/07 = fev-abr) — variação
    item({ descricao: 'FREIO LONA', preco: 4000, quantidade: 1, data: d('2026-03-01'), categoria_confirmada: 'freios' }),
    // item sem categoria nenhuma no período atual
    item({ descricao: 'PARAFUSO EXOTICO', preco: 3000, quantidade: 1, data: d('2026-07-05') }),
  ];
  const g = gastoPorCategoria(gastoItens, regrasCat, { agora, dias: 90 });
  const freios = g.categorias.find((x) => x.categoria === 'freios');
  const filtros = g.categorias.find((x) => x.categoria === 'filtros');
  const naoClass = g.categorias.find((x) => x.categoria === 'não classificado');
  verificar('Gasto/cat: soma freios do período (2×100)', freios?.total === 20000);
  verificar('Gasto/cat: compara com o período anterior', freios?.variacao_pct === 400);
  verificar('Gasto/cat: freios 100% confirmado', freios?.confirmada_pct === 100);
  verificar('Gasto/cat: filtro sugerido conta mas confirmada_pct=0', filtros?.total === 5000 && filtros.confirmada_pct === 0);
  verificar('Gasto/cat: item sem categoria vira "não classificado" (não some)', naoClass?.total === 3000);
  verificar('Gasto/cat: total do período soma tudo', g.total === 28000);
  verificar('Gasto/cat: % do total bate', freios?.pct === Math.round((20000 / 28000) * 100));
  // Recusada fica de fora.
  const comRecusada = gastoPorCategoria(
    [...gastoItens, item({ descricao: 'FREIO CARO', preco: 99999, quantidade: 1, data: d('2026-07-11'), status: 'recusada', categoria_confirmada: 'freios' })],
    regrasCat,
    { agora, dias: 90 },
  );
  verificar('Gasto/cat: nota recusada não entra', comRecusada.total === 28000);
}

{
  console.log('');
  console.log('--- Onde o fornecedor cobra mais (munição de negociação) ---');
  const uni = (n: number) => ({ ncm: 'Z', unidade: 'UN', quantidade: 1, data: '2026-07-01' as string, ...({} as object), preco: n });
  const negoc: ItemHistorico[] = [
    // FILTRO: A barato (100), B caro (150), com repetição pra projetar
    item({ cnpj: '11111111000101', fornecedor: 'A', nota_id: 'n1', descricao: 'FILTRO', ...uni(10000) }),
    item({ cnpj: '11111111000101', fornecedor: 'A', nota_id: 'n2', descricao: 'FILTRO', ...uni(10000) }),
    item({ cnpj: '22222222000102', fornecedor: 'B CARO', nota_id: 'n3', descricao: 'FILTRO', ...uni(15000) }),
    item({ cnpj: '22222222000102', fornecedor: 'B CARO', nota_id: 'n4', descricao: 'FILTRO', ...uni(15000) }),
    // CORREIA: B é o mais barato aqui (não deve virar item caro pra B)
    item({ cnpj: '33333333000103', fornecedor: 'C', nota_id: 'n5', descricao: 'CORREIA', ...uni(8000) }),
    item({ cnpj: '22222222000102', fornecedor: 'B CARO', nota_id: 'n6', descricao: 'CORREIA', ...uni(5000) }),
  ];
  const dB = itensCarosDoFornecedor(negoc, '22222222000102');
  verificar('Fornecedor caro: aparece o item em que ele cobra mais', dB.itens.some((i) => i.descricao === 'FILTRO'));
  verificar('Fornecedor caro: NÃO aparece o item em que ele é o mais barato', !dB.itens.some((i) => i.descricao === 'CORREIA'));
  const filtroB = dB.itens.find((i) => i.descricao === 'FILTRO');
  verificar('Fornecedor caro: diferença 50%', filtroB?.diferenca_pct === 50);
  verificar('Fornecedor caro: aponta quem é o mais barato', filtroB?.menor_fornecedor === 'A');
  verificar('Fornecedor caro: casa por RAIZ (filial conta junto)', itensCarosDoFornecedor(negoc, '22222222000199').itens.length === dB.itens.length);
  // Fornecedor que só tem o mais barato → nada a cobrar dele.
  verificar('Fornecedor barato: sem itens caros', itensCarosDoFornecedor(negoc, '11111111000101').itens.length === 0);
}

// ---------- Capex (aquisição de veículo) vs opex ----------
{
  console.log('\n--- ehAquisicaoVeiculo (NCM 8701-8706) ---');
  verificar('Caminhão trator 8701 = capex', ehAquisicaoVeiculo('87012100') === true);
  verificar('Caminhão 8704 = capex', ehAquisicaoVeiculo('87042390') === true);
  verificar('Chassi 8706 = capex', ehAquisicaoVeiculo('8706') === true);
  verificar('Autopeça 8708 NÃO é capex', ehAquisicaoVeiculo('87089990') === false);
  verificar('Pneu 4011 NÃO é capex', ehAquisicaoVeiculo('40111000') === false);
  verificar('Diesel 2710 NÃO é capex', ehAquisicaoVeiculo('27101921') === false);
  verificar('NCM nulo não quebra', ehAquisicaoVeiculo(null) === false);
  verificar('NCM curto não quebra', ehAquisicaoVeiculo('87') === false);

  const agora = Date.parse('2026-07-24T12:00:00Z');
  const gastoItens: ItemHistorico[] = [
    item({ ncm: '87012100', descricao: 'CAMINHAO VOLVO', preco: 90000000, quantidade: 1, data: '2026-07-10', nota_id: 'cap1' }),
    item({ ncm: '87012100', descricao: 'CAMINHAO VOLVO', preco: 90000000, quantidade: 1, data: '2026-07-10', nota_id: 'cap1' }),
    item({ ncm: '40111000', descricao: 'PNEU', preco: 200000, quantidade: 2, data: '2026-07-11', nota_id: 'n2' }),
  ];
  const g = gastoPorCategoria(gastoItens, [], { agora, dias: 90 });
  verificar('Capex fora das categorias (total só do pneu)', g.total === 400000, String(g.total));
  verificar('Capex somado à parte (2×R$900k)', g.capex.total === 180000000, String(g.capex.total));
  verificar('Capex conta 2 itens', g.capex.itens === 2, String(g.capex.itens));
  verificar('Capex conta 1 nota', g.capex.notas === 1, String(g.capex.notas));
  verificar('Nenhuma categoria vira o valor do caminhão', g.categorias.every((c) => c.total <= 400000));
}

// ---------- "Gasto alto" robusto (outlier de Tukey) ----------
{
  console.log('\n--- tetoOutlierTukey (não gritar lobo) ---');
  verificar('Menos de 5 pontos → null (sem curva)', tetoOutlierTukey([100, 200, 300, 400]) === null);
  // Frota uniforme ~R$6k: NINGUÉM é outlier (o bug antigo do 2×mediana marcava todos).
  const uniforme = [600000, 610000, 590000, 620000, 605000, 595000, 615000];
  const teto = tetoOutlierTukey(uniforme)!;
  verificar('Frota uniforme: teto acima de todos', uniforme.every((x) => x <= teto), String(teto));
  // Um veículo dispara → é outlier.
  const comOutlier = [100000, 120000, 110000, 130000, 90000, 105000, 5000000];
  const teto2 = tetoOutlierTukey(comOutlier)!;
  verificar('Outlier real fica acima do teto', 5000000 > teto2 && 130000 < teto2, String(teto2));

  const agora = Date.parse('2026-07-24T12:00:00Z');
  const notasV = [100000, 120000, 110000, 130000, 90000, 105000, 5000000].map((v, i) => ({
    id: `n${i}`, placas: [`PL${i}A0${i}0`], valor: v, data: '2026-07-15',
  }));
  const vs = custoPorVeiculo(notasV, [], { agora, dias: 90 });
  const altos = vs.filter((v) => v.alto);
  verificar('custoPorVeiculo: só o outlier é "alto"', altos.length === 1 && altos[0].total === 5000000, String(altos.length));
  const poucos = custoPorVeiculo(
    [{ id: 'a', placas: ['AAA1A11'], valor: 999999, data: '2026-07-15' }],
    [], { agora, dias: 90 }
  );
  verificar('Frota de 1 veículo: ninguém é "alto"', poucos.every((v) => !v.alto));

  // Capex sai do custo por veículo (não vira gasto da placa).
  const comCapex = custoPorVeiculo(
    [{ id: 'truck', placas: ['RSS1360'], valor: 360000000, data: '2026-07-10' },
     { id: 'm1', placas: ['ABC1D23'], valor: 500000, data: '2026-07-11' }],
    [], { agora, dias: 90, capexNotaIds: new Set(['truck']) }
  );
  verificar('Capex excluído do custo por veículo', comCapex.every((v) => v.placa !== 'RSS1360') && comCapex.length === 1);
}

// ---------- Grau de identidade (mesmo item? faixas) ----------
{
  console.log('\n--- alerta_identidade (mín. diferenças: mesmo × não-mesmo) ---');
  const base = { ncm: 'Z', descricao: 'FILTRO', unidade: 'UN', quantidade: 1, data: '2026-01-01' };
  // 20% de diferença → normal, é oportunidade "ok".
  const ok = panoramaProdutos([
    item({ ...base, cnpj: '11111111000101', fornecedor: 'A', preco: 1000 }),
    item({ ...base, cnpj: '22222222000102', fornecedor: 'B', preco: 1200 }),
  ])[0];
  verificar('20%: alerta ok, conta como economia', ok.alerta_identidade === 'ok' && !ok.suspeita_item_diferente);
  // 60% → faixa "conferir": CONTA, mas com aviso.
  const conf = panoramaProdutos([
    item({ ...base, cnpj: '11111111000101', fornecedor: 'A', preco: 1000 }),
    item({ ...base, cnpj: '22222222000102', fornecedor: 'B', preco: 1600 }),
  ])[0];
  verificar('60%: alerta conferir', conf.alerta_identidade === 'conferir');
  verificar('60%: ainda CONTA (não é suspeita)', conf.suspeita_item_diferente === false);
  verificar('60%: motivo pede confirmar', /confirme que é a mesma peça/i.test(conf.motivo));
  // 170% → suspeita: fora da conta.
  const susp = panoramaProdutos([
    item({ ...base, cnpj: '11111111000101', fornecedor: 'A', preco: 1000 }),
    item({ ...base, cnpj: '22222222000102', fornecedor: 'B', preco: 2700 }),
  ])[0];
  verificar('170%: alerta suspeita', susp.alerta_identidade === 'suspeita');
  verificar('170%: fora da conta', susp.suspeita_item_diferente === true && susp.economia_anual === 0);
  // 1500% (16×) → erro de quantidade: fora da conta, mensagem específica.
  const erro = panoramaProdutos([
    item({ ...base, cnpj: '11111111000101', fornecedor: 'A', preco: 1000 }),
    item({ ...base, cnpj: '22222222000102', fornecedor: 'B', preco: 16000 }),
  ])[0];
  verificar('1500%: alerta erro_quantidade', erro.alerta_identidade === 'erro_quantidade');
  verificar('1500%: fora da conta', erro.suspeita_item_diferente === true);
  verificar('1500%: motivo fala em quantidade', /quantidade/i.test(erro.motivo));
  // compararProdutos (lente enxuta) mantém 'conferir', tira suspeita/erro.
  const enxuta = compararProdutosEntreFornecedores([
    item({ ...base, cnpj: '11111111000101', fornecedor: 'A', preco: 1000 }),
    item({ ...base, cnpj: '22222222000102', fornecedor: 'B', preco: 1600 }),
    item({ ncm: 'Y', descricao: 'BOMBA', unidade: 'UN', quantidade: 1, data: '2026-01-01', cnpj: '33333333000103', fornecedor: 'C', preco: 1000 }),
    item({ ncm: 'Y', descricao: 'BOMBA', unidade: 'UN', quantidade: 1, data: '2026-01-01', cnpj: '44444444000104', fornecedor: 'D', preco: 3000 }),
  ]);
  verificar('Lente enxuta mantém "conferir" (60%) e tira "suspeita" (200%)', enxuta.length === 1 && enxuta[0].descricao === 'FILTRO');
}

// ===========================================================================
// FATIA 1 — PPV + Maverick
// ===========================================================================
console.log('\n--- Fatia 1: PPV (variação de preço de compra) ---');
{
  // Produto com histórico: 3 compras do MESMO fornecedor, a última 30% mais cara.
  // Padrão = mediana(100,100,130) = 100; a 3ª paga R$0,30/un a mais × 10 un = 300.
  const itens = [
    ih({ cnpj: '11111111000101', canonico_id: 'ppv1', preco: 100, quantidade: 10, nota_id: 'n1', data: '2026-01-05' }),
    ih({ cnpj: '11111111000101', canonico_id: 'ppv1', preco: 100, quantidade: 10, nota_id: 'n2', data: '2026-02-05' }),
    ih({ cnpj: '11111111000101', canonico_id: 'ppv1', preco: 130, quantidade: 10, nota_id: 'n3', data: '2026-03-10' }),
    // Produto com histórico raso (2 compras) → fica FORA (sem base pra padrão).
    ih({ cnpj: '33333333000103', canonico_id: 'curto', preco: 500, quantidade: 1, nota_id: 'c1', data: '2026-01-01' }),
    ih({ cnpj: '33333333000103', canonico_id: 'curto', preco: 900, quantidade: 1, nota_id: 'c2', data: '2026-02-01' }),
  ];
  const r = calcularPpv(itens);
  verificar('PPV: total pago acima do padrão = R$3,00 (300c)', r.total_acima === 300, String(r.total_acima));
  verificar('PPV: líquido = 300 (nada abaixo)', r.total_liquido === 300 && r.total_abaixo === 0, `${r.total_liquido}/${r.total_abaixo}`);
  verificar('PPV: 1 produto analisado, 1 sem base (histórico raso)', r.produtos_analisados === 1 && r.produtos_sem_base === 1, `${r.produtos_analisados}/${r.produtos_sem_base}`);
  verificar('PPV: 1 ofensor, excesso 10%, ppv 300, 3 notas',
    r.ofensores.length === 1 && r.ofensores[0].excesso_pct === 10 && r.ofensores[0].ppv === 300 && r.ofensores[0].compras === 3,
    `${r.ofensores.length}/${r.ofensores[0]?.excesso_pct}/${r.ofensores[0]?.ppv}/${r.ofensores[0]?.compras}`);
  verificar('PPV: série tem 3 meses e março concentra o excesso',
    r.serie.length === 3 && r.serie.find((m) => m.mes === '2026-03')?.acima === 300,
    JSON.stringify(r.serie));

  // Produto SUSPEITO (diferença > 100% entre fornecedores = peça diferente) fica
  // fora do PPV — a dispersão não é preço, é identidade errada.
  const suspeito = [
    ih({ cnpj: '11111111000101', canonico_id: 's', preco: 100, quantidade: 5, nota_id: 'a', data: '2026-01-01' }),
    ih({ cnpj: '11111111000101', canonico_id: 's', preco: 100, quantidade: 5, nota_id: 'b', data: '2026-02-01' }),
    ih({ cnpj: '22222222000102', canonico_id: 's', preco: 400, quantidade: 5, nota_id: 'd', data: '2026-03-01' }),
  ];
  verificar('PPV: produto suspeito (diferença absurda) fica fora', calcularPpv(suspeito).produtos_analisados === 0, String(calcularPpv(suspeito).produtos_analisados));

  // ---- PPV ETIQUETADO: a causa provável de cada ofensor ----
  // 1 fornecedor, 1 pico isolado, histórico curto pros diagnósticos → sem causa.
  verificar('PPV causa: pico isolado = sem_causa', r.ofensores[0]?.causa === 'sem_causa', String(r.ofensores[0]?.causa));

  // MERCADO: metade antiga a 100, metade recente a 120 (+20% pra todo mundo).
  // Quem comprou DEPOIS da alta paga acima do padrão — mas a etiqueta explica
  // que foi o mercado, não o fornecedor (a rima do PPV etiquetado do SAP).
  const mercado = calcularPpv([
    ih({ cnpj: '11111111000101', canonico_id: 'm', preco: 100, quantidade: 1, nota_id: 'a', data: '2026-01-01' }),
    ih({ cnpj: '11111111000101', canonico_id: 'm', preco: 100, quantidade: 1, nota_id: 'b', data: '2026-02-01' }),
    ih({ cnpj: '22222222000102', canonico_id: 'm', preco: 120, quantidade: 1, nota_id: 'c', data: '2026-05-01' }),
    ih({ cnpj: '22222222000102', canonico_id: 'm', preco: 120, quantidade: 1, nota_id: 'd', data: '2026-06-01' }),
  ]);
  verificar('PPV causa: item que subiu pra todos = mercado',
    mercado.ofensores.length === 1 && mercado.ofensores[0].causa === 'mercado',
    JSON.stringify(mercado.ofensores.map((o) => o.causa)));

  // VOLUME: quem compra 10 paga 90, quem compra 1 paga 120 (datas intercaladas
  // pra NÃO parecer mercado). O ofensor é quem compra pouco.
  const volume = calcularPpv([
    ih({ cnpj: '11111111000101', canonico_id: 'v', preco: 120, quantidade: 1, nota_id: 'a', data: '2026-01-01' }),
    ih({ cnpj: '22222222000102', canonico_id: 'v', preco: 90, quantidade: 10, nota_id: 'b', data: '2026-02-01' }),
    ih({ cnpj: '11111111000101', canonico_id: 'v', preco: 120, quantidade: 1, nota_id: 'c', data: '2026-03-01' }),
    ih({ cnpj: '22222222000102', canonico_id: 'v', preco: 90, quantidade: 10, nota_id: 'd', data: '2026-04-01' }),
  ]);
  verificar('PPV causa: compra pequena mais cara = volume',
    volume.ofensores.length === 1 && volume.ofensores[0].causa === 'volume',
    `${volume.ofensores.length}/${volume.ofensores[0]?.causa}`);

  // FORNECEDOR: mesmo item, mesma quantidade, B sempre 30% mais caro que A.
  const forn = calcularPpv([
    ih({ cnpj: '11111111000101', canonico_id: 'f', preco: 100, quantidade: 1, nota_id: 'a', data: '2026-01-01' }),
    ih({ cnpj: '22222222000102', canonico_id: 'f', preco: 130, quantidade: 1, nota_id: 'b', data: '2026-02-01' }),
    ih({ cnpj: '11111111000101', canonico_id: 'f', preco: 100, quantidade: 1, nota_id: 'c', data: '2026-03-01' }),
    ih({ cnpj: '22222222000102', canonico_id: 'f', preco: 130, quantidade: 1, nota_id: 'd', data: '2026-04-01' }),
  ]);
  verificar('PPV causa: fornecedor estruturalmente mais caro = fornecedor',
    forn.ofensores.length === 1 && forn.ofensores[0].causa === 'fornecedor',
    `${forn.ofensores.length}/${forn.ofensores[0]?.causa}`);
  verificar('PPV causa: frase de diagnóstico vem preenchida',
    forn.ofensores[0]?.causa_frase.length > 10, forn.ofensores[0]?.causa_frase);
}

console.log('\n--- Fatia 1: Maverick (compra fora do padrão) ---');
{
  // A (barato) vende a R$1,00; B (caro) a R$1,30. Comprou 10 un do B → vazou
  // (130−100)×10 = 300c. Diferença 30% (&lt;45%) → "ok", entra na conta.
  const itens = [
    ih({ cnpj: '11111111000101', fornecedor: 'A Barato', canonico_id: 'q', preco: 100, quantidade: 100, nota_id: 'a1', data: '2026-01-10' }),
    ih({ cnpj: '11111111000101', fornecedor: 'A Barato', canonico_id: 'q', preco: 100, quantidade: 100, nota_id: 'a2', data: '2026-02-10' }),
    ih({ cnpj: '22222222000102', fornecedor: 'B Caro', canonico_id: 'q', preco: 130, quantidade: 10, nota_id: 'b1', data: '2026-03-15' }),
  ];
  const r = detectarMaverick(itens);
  verificar('Maverick: vazado total = R$3,00 (300c)', r.total_vazado === 300, String(r.total_vazado));
  verificar('Maverick: 1 ofensor (B), excesso 30%, 10 un',
    r.ofensores.length === 1 && r.ofensores[0].fornecedor === 'B Caro' && r.ofensores[0].excesso_pct === 30 && r.ofensores[0].unidades === 10,
    `${r.ofensores.length}/${r.ofensores[0]?.excesso_pct}/${r.ofensores[0]?.unidades}`);
  verificar('Maverick: aponta o mais barato (A)', r.ofensores[0]?.mais_barato_fornecedor === 'A Barato', r.ofensores[0]?.mais_barato_fornecedor);
  verificar('Maverick: série soma o mesmo total do vazamento',
    r.serie.reduce((s, m) => s + m.vazado, 0) === r.total_vazado, JSON.stringify(r.serie));

  // Matriz e filial da MESMA empresa NÃO viram maverick (raiz igual).
  const mesmaEmpresa = [
    ih({ cnpj: '11111111000101', fornecedor: 'ALIS matriz', canonico_id: 'z', preco: 100, quantidade: 10, nota_id: 'm1', data: '2026-01-01' }),
    ih({ cnpj: '11111111000188', fornecedor: 'ALIS filial', canonico_id: 'z', preco: 200, quantidade: 10, nota_id: 'm2', data: '2026-02-01' }),
  ];
  verificar('Maverick: matriz×filial da mesma empresa não vaza', detectarMaverick(mesmaEmpresa).total_vazado === 0, String(detectarMaverick(mesmaEmpresa).total_vazado));
}

console.log('\n--- Fatia 3: preço ACORDADO (combinado) x pago ---');
{
  const acordo = (over: Partial<PrecoAcordado> = {}): PrecoAcordado => ({
    id: 'a1',
    descricao: 'FILTRO COMB',
    nome_norm: normalizarNomeProduto('FILTRO COMB'),
    ncm: null,
    numero_peca: null,
    preco_centavos: 1000, // R$10,00/un combinado
    unidade: 'UN',
    vigente_de: null,
    ...over,
  });
  const item = (over: Partial<ItemParaAcordado> = {}): ItemParaAcordado => ({
    descricao: 'FILTRO COMB',
    ncm: null,
    unidade: 'UN',
    preco_atual: 1000,
    quantidade_atual: 10,
    ...over,
  });

  // Pagou R$11 (10% acima do combinado R$10) → furo de (1100−1000)×10 = 1000c.
  const f1 = avaliarPrecosAcordados([item({ preco_atual: 1100 })], [acordo()]);
  verificar('Acordado: furo detectado', f1.length === 1, String(f1.length));
  verificar('Acordado: excesso 10% e R$10 nesta nota (1000c)',
    f1[0]?.excesso_pct === 10 && f1[0]?.excesso_nesta_nota === 1000,
    `${f1[0]?.excesso_pct}/${f1[0]?.excesso_nesta_nota}`);

  // Dentro da tolerância (2%) NÃO acusa.
  verificar('Acordado: 1% acima fica dentro da tolerância',
    avaliarPrecosAcordados([item({ preco_atual: 1010 })], [acordo()]).length === 0, 'ok');

  // Preço igual/abaixo do combinado nunca é furo.
  verificar('Acordado: pagou o combinado → sem furo',
    avaliarPrecosAcordados([item({ preco_atual: 1000 })], [acordo()]).length === 0, 'ok');

  // Nome diferente não casa (conservador).
  verificar('Acordado: item de outro nome não casa',
    avaliarPrecosAcordados([item({ descricao: 'PNEU 295', preco_atual: 9999 })], [acordo()]).length === 0, 'ok');

  // Unidade canônica diferente (L x UN) não compara.
  verificar('Acordado: unidade diferente não compara',
    avaliarPrecosAcordados([item({ unidade: 'L', preco_atual: 5000 })], [acordo({ unidade: 'UN' })]).length === 0, 'ok');

  // Número de peça: se ambos têm e diferem, não casa.
  verificar('Acordado: nº de peça diferente não casa',
    avaliarPrecosAcordados(
      [item({ descricao: '2277129 FILTRO COMB', preco_atual: 5000 })],
      [acordo({ descricao: '9999999 FILTRO COMB', numero_peca: '9999999' })]
    ).length === 0, 'ok');

  // vigente_de no futuro: acordo ainda não vale pra essa data.
  verificar('Acordado: acordo futuro não vale ainda',
    avaliarPrecosAcordados([item({ preco_atual: 2000 })], [acordo({ vigente_de: '2026-12-01' })], { data: '2026-07-01' }).length === 0, 'ok');

  // Entre dois acordos que casam, usa o MENOR (mais protege).
  verificar('Acordado: usa o menor preço combinado',
    avaliarPrecosAcordados([item({ preco_atual: 1200 })], [acordo({ id: 'x', preco_centavos: 1500 }), acordo({ id: 'y', preco_centavos: 1000 })])[0]?.preco_acordado === 1000,
    'ok');
}

console.log('\n--- Fatia 4: curva ABC ---');
{
  // 3 itens: 80, 15, 5 (de 100). A = 80 (80%), B = 15 (95%), C = 5.
  const r = curvaAbc([
    { chave: 'a', rotulo: 'A', gasto: 8000 },
    { chave: 'b', rotulo: 'B', gasto: 1500 },
    { chave: 'c', rotulo: 'C', gasto: 500 },
  ]);
  verificar('ABC: total = 10000', r.total === 10000, String(r.total));
  verificar('ABC: 1º item é classe A (80%)', r.itens[0].classe === 'A' && r.itens[0].acumulado_pct === 80, `${r.itens[0].classe}/${r.itens[0].acumulado_pct}`);
  verificar('ABC: 2º item é B (acum 95%)', r.itens[1].classe === 'B' && r.itens[1].acumulado_pct === 95, `${r.itens[1].classe}/${r.itens[1].acumulado_pct}`);
  verificar('ABC: 3º item é C', r.itens[2].classe === 'C', r.itens[2].classe);
  verificar('ABC: contagem A/B/C = 1/1/1', r.contagem.A === 1 && r.contagem.B === 1 && r.contagem.C === 1, JSON.stringify(r.contagem));
  verificar('ABC: ordena do maior pro menor', r.itens[0].gasto === 8000 && r.itens[2].gasto === 500, 'ok');
  verificar('ABC: ignora gasto <= 0', curvaAbc([{ chave: 'x', rotulo: 'X', gasto: 0 }]).itens.length === 0, 'ok');

  // Item dominante (sozinho > 80%) é sempre A, não C.
  const dom = curvaAbc([
    { chave: 'g', rotulo: 'Gigante', gasto: 9980 },
    { chave: 'p', rotulo: 'Pequeno', gasto: 20 },
  ]);
  verificar('ABC: item dominante (99,8%) é classe A', dom.itens[0].classe === 'A', dom.itens[0].classe);
}

console.log('\n--- Fatia 4: índice de preço da cesta (CPI) ---');
{
  const AGORA = Date.parse('2026-03-20T12:00:00Z');
  // Produto X (canônico cx): jan R$1,00 ×10 un; mar R$1,10 ×5 un (subiu 10%).
  // Produto Y (canônico cy): jan R$2,00 ×1;  mar R$2,00 ×1 (estável).
  // Laspeyres com pesos da base (X:10, Y:1): mar = (110×10+200×1)/(100×10+200×1)
  //   = 1300/1200 = 108,33 → 108,3.
  const itensCpi: ItemHistorico[] = [
    ih({ canonico_id: 'cx', preco: 100, quantidade: 10, nota_id: 'x1', data: '2026-01-15' }),
    ih({ canonico_id: 'cy', preco: 200, quantidade: 1, nota_id: 'y1', data: '2026-01-15' }),
    ih({ canonico_id: 'cx', preco: 110, quantidade: 5, nota_id: 'x2', data: '2026-03-10' }),
    ih({ canonico_id: 'cy', preco: 200, quantidade: 1, nota_id: 'y2', data: '2026-03-10' }),
  ];
  const cpi = indiceCestaCpi(itensCpi, { agora: AGORA, meses: 4 });
  verificar('CPI: base é 2026-01', cpi.base_mes === '2026-01', String(cpi.base_mes));
  verificar('CPI: índice atual ~108,3 (peso do X domina)', cpi.indice_atual === 108.3, String(cpi.indice_atual));
  verificar('CPI: variação +8,3%', cpi.variacao_pct === 8.3, String(cpi.variacao_pct));
  verificar('CPI: base sempre 100', cpi.serie.find((p) => p.mes === '2026-01')?.indice === 100, JSON.stringify(cpi.serie.find((p) => p.mes === '2026-01')));
  verificar('CPI: puxador é o X (+10%)', cpi.puxadores[0]?.variacao_pct === 10, JSON.stringify(cpi.puxadores[0]));

  // Sem dado → tudo null, não quebra.
  const vazio = indiceCestaCpi([], { agora: AGORA, meses: 3 });
  verificar('CPI: sem dado devolve base null', vazio.base_mes === null && vazio.indice_atual === null, 'ok');
}

console.log('\n--- Fatia 4: cubo de gastos (cross-tab) ---');
{
  const itensCubo: ItemHistorico[] = [
    ih({ cnpj: '11111111000101', fornecedor: 'A', categoria_confirmada: 'motor', preco: 100, quantidade: 10 }),
    ih({ cnpj: '22222222000102', fornecedor: 'B', categoria_confirmada: 'motor', preco: 50, quantidade: 10 }),
    ih({ cnpj: '11111111000101', fornecedor: 'A', categoria_confirmada: 'pneu', preco: 200, quantidade: 5 }),
  ];
  const cubo = spendCube(itensCubo, 'categoria', 'fornecedor');
  verificar('Cubo: total = 2500', cubo.total === 2500, String(cubo.total));
  const motor = cubo.linhas.find((l) => l.rotulo === 'motor');
  verificar('Cubo: linha motor total 1500', motor?.total === 1500, String(motor?.total));
  verificar('Cubo: célula motor×A = 1000', motor?.celulas.find((c) => c.coluna === 'A')?.gasto === 1000, JSON.stringify(motor?.celulas));
  verificar('Cubo: linha pneu×B = 0', cubo.linhas.find((l) => l.rotulo === 'pneu')?.celulas.find((c) => c.coluna === 'B')?.gasto === 0, 'ok');
}

console.log('\n--- Fatia 4: consolidação por categoria ---');
{
  const itensCons: ItemHistorico[] = [
    ih({ cnpj: '11111111000101', fornecedor: 'A', categoria_confirmada: 'motor', preco: 100, quantidade: 10, nota_id: 'a' }),
    ih({ cnpj: '22222222000102', fornecedor: 'B', categoria_confirmada: 'motor', preco: 50, quantidade: 5, nota_id: 'b' }),
    ih({ cnpj: '11111111000101', fornecedor: 'A', categoria_confirmada: 'pneu', preco: 200, quantidade: 5, nota_id: 'c' }),
  ];
  const cons = consolidacaoFornecedor(itensCons);
  const motor = cons.find((x) => x.categoria === 'motor');
  verificar('Consolidação: motor tem 2 fornecedores', motor?.fornecedores === 2, String(motor?.fornecedores));
  verificar('Consolidação: motor gasto = 1250', motor?.gasto_total === 1250, String(motor?.gasto_total));
  verificar('Consolidação: líder da motor é A (gasta mais)', motor?.lider === 'A', String(motor?.lider));
  verificar('Consolidação: concentração 100% (só 2 forn)', motor?.concentracao_pct === 100, String(motor?.concentracao_pct));
  verificar('Consolidação: economia_anual é número >= 0', typeof motor?.economia_anual === 'number' && (motor?.economia_anual ?? -1) >= 0, String(motor?.economia_anual));
}

// ---------- precoEQuantidadeEfetivos (trio tributável, reforma Fase 1) ----------
console.log('\n--- precoEQuantidadeEfetivos (comercial × tributável) ---');
{
  // Caso clássico: 2 CX de 12 a R$240/CX = 24 UN a R$20/UN (total R$480).
  const cx = precoEQuantidadeEfetivos({
    valor_total: 48000, quantidade_e4: 20000, valor_unitario_e6: 240000000,
    unidade_trib: 'UN', quantidade_trib_e4: 240000, valor_unitario_trib_e6: 20000000,
  });
  verificar('Trib: preço vira R$20/UN (2000 centavos)', cx.preco === 2000, String(cx.preco));
  verificar('Trib: quantidade vira 24', cx.quantidade === 24, String(cx.quantidade));
  verificar('Trib: unidade vira UN', cx.unidade === 'UN', String(cx.unidade));

  // Sem o trio (nota antiga): cai no comercial, exatamente como antes.
  const antigo = precoEQuantidadeEfetivos({
    valor_total: 48000, quantidade_e4: 20000, valor_unitario_e6: 240000000,
    unidade_trib: null, quantidade_trib_e4: null, valor_unitario_trib_e6: null,
  });
  verificar('Sem trib: preço comercial R$240 (24000 centavos)', antigo.preco === 24000, String(antigo.preco));
  verificar('Sem trib: quantidade 2', antigo.quantidade === 2, String(antigo.quantidade));
  verificar('Sem trib: unidade null (o chamador usa a comercial)', antigo.unidade === null, String(antigo.unidade));

  // Trio incompleto (qTrib zero/nulo) NUNCA divide por zero — cai no comercial.
  const zerado = precoEQuantidadeEfetivos({
    valor_total: 48000, quantidade_e4: 20000, valor_unitario_e6: 240000000,
    unidade_trib: 'UN', quantidade_trib_e4: 0, valor_unitario_trib_e6: 20000000,
  });
  verificar('qTrib 0: cai no comercial', zerado.preco === 24000, String(zerado.preco));
}

// ---------- Modelo honesto em nota multi-placa (reforma Fase 1) ----------
console.log('\n--- derivarItens: modelo/ano com multi-placa ---');
{
  const frota = frotaParaModelo([
    { placa: 'AAA1A11', marca_modelo: 'VOLVO / FH 460 6X2T', ano_modelo: 2020 },
    { placa: 'BBB2B22', marca_modelo: 'VOLVO / FH 460 6X2T', ano_modelo: 2022 },
    { placa: 'CCC3C33', marca_modelo: 'SR/NIJU NJSRFR 3E', ano_modelo: 2021 },
    { placa: 'DDD4D44', marca_modelo: 'VOLVO / FH 460 6X2T', ano_modelo: 2020 },
  ]);
  const linha = (extra: Record<string, unknown>) => ({
    nota_id: 'n1', item_canonico_id: null, emitente_cnpj: '111', ncm: '1', codigo: 'X',
    descricao: 'Peca', descricao_base: 'Peca', unidade: 'UN', quantidade_e4: 10000,
    valor_unitario_e6: 100000000, unidade_trib: null, quantidade_trib_e4: null,
    valor_unitario_trib_e6: null, valor_total: 10000, criada_em: '2026-07-01T12:00:00Z',
    data_emissao: null, emitente_nome: 'F', uf_emitente: null, placa: 'AAA1A11',
    placas: null, status: 'autorizada', categoria_peca: null,
    marca_modelo: 'VOLVO / FH 460 6X2T', ano_modelo: 2020, chaves_do_canonico: 1,
    ...extra,
  });

  // 1 placa: comportamento do JOIN, como sempre
  const uma = derivarItens([linha({}) as never], frota);
  verificar('1 placa: modelo do JOIN', uma[0].modelo === 'VOLVO FH 460 6X2T', String(uma[0].modelo));

  // 2 placas do MESMO modelo e mesmo ano: modelo E ano valem
  const iguais = derivarItens([linha({ placas: '["AAA1A11","DDD4D44"]' }) as never], frota);
  verificar('2 placas mesmo modelo: modelo vale', iguais[0].modelo === 'VOLVO FH 460 6X2T', String(iguais[0].modelo));
  verificar('2 placas mesmo modelo/ano: ano vale', iguais[0].ano === 2020, String(iguais[0].ano));

  // 2 placas mesmo modelo, ANOS diferentes: modelo vale, ano null
  const anosDif = derivarItens([linha({ placas: '["AAA1A11","BBB2B22"]' }) as never], frota);
  verificar('anos diferentes: modelo vale', anosDif[0].modelo === 'VOLVO FH 460 6X2T', String(anosDif[0].modelo));
  verificar('anos diferentes: ano null', anosDif[0].ano === null, String(anosDif[0].ano));

  // cavalo + carreta (modelos diferentes): NÃO chuta — modelo/ano null
  const mistos = derivarItens([linha({ placas: '["AAA1A11","CCC3C33"]' }) as never], frota);
  verificar('modelos diferentes: modelo null (antes chutava a 1ª placa)', mistos[0].modelo === null, String(mistos[0].modelo));
  verificar('modelos diferentes: ano null', mistos[0].ano === null, String(mistos[0].ano));

  // placa fora da frota no meio: null (não dá pra provar que é o mesmo modelo)
  const forasteira = derivarItens([linha({ placas: '["AAA1A11","ZZZ9Z99"]' }) as never], frota);
  verificar('placa fora da frota: modelo null', forasteira[0].modelo === null, String(forasteira[0].modelo));

  // sem o mapa da frota (chamador antigo): segue o JOIN
  const semFrota = derivarItens([linha({ placas: '["AAA1A11","CCC3C33"]' }) as never]);
  verificar('sem frota: comportamento antigo (JOIN)', semFrota[0].modelo === 'VOLVO FH 460 6X2T', String(semFrota[0].modelo));

  // JSON de placas quebrado: segue o JOIN, nunca lança
  const quebrado = derivarItens([linha({ placas: '{nao é array' }) as never], frota);
  verificar('placas JSON quebrado: cai no JOIN', quebrado[0].modelo === 'VOLVO FH 460 6X2T', String(quebrado[0].modelo));
}

// ---------- Consolidação regional: HHI + cauda (Mapa, Fase 5) ----------
console.log('\n--- consolidacaoRegional (HHI + cauda 80/20) ---');
{
  const g = (uf: string, cnpj: string, fornecedor: string, valor: number, categoria = 'manutencao') => ({
    uf, categoria, cnpj, fornecedor, valor,
  });

  // PULVERIZADO: 5 fornecedores parecidos em SC → HHI baixo.
  const pulv = consolidacaoRegional([
    g('SC', '11111111000101', 'A', 25000),
    g('SC', '22222222000102', 'B', 22000),
    g('SC', '33333333000103', 'C', 20000),
    g('SC', '44444444000104', 'D', 18000),
    g('SC', '55555555000105', 'E', 15000),
  ]);
  verificar('Consolidação: 1 grupo (SC/manutencao)', pulv.length === 1, String(pulv.length));
  verificar('Consolidação: 5 fornecedores contados', pulv[0]?.fornecedores === 5, String(pulv[0]?.fornecedores));
  verificar('Consolidação: HHI baixo → pulverizado',
    pulv[0]?.situacao === 'pulverizado' && pulv[0].hhi < 0.25, `${pulv[0]?.situacao}/${pulv[0]?.hhi}`);
  verificar('Consolidação: cauda existe e é a ponta magra',
    (pulv[0]?.cauda.length ?? 0) >= 1 && pulv[0].cauda.every((x) => x.total <= 20000),
    JSON.stringify(pulv[0]?.cauda.map((x) => x.total)));
  verificar('Consolidação: frase de pulverizado fala em juntar', !!pulv[0] && /juntar|diluído/.test(pulv[0].frase), pulv[0]?.frase);

  // CONCENTRADO: um fornecedor com quase tudo → alerta de dependência.
  const conc = consolidacaoRegional([
    g('MT', '11111111000101', 'DOMINANTE', 90000),
    g('MT', '22222222000102', 'PEQUENO', 10000),
  ]);
  verificar('Consolidação: HHI alto → concentrado',
    conc[0]?.situacao === 'concentrado' && conc[0].lider_pct === 90, `${conc[0]?.situacao}/${conc[0]?.lider_pct}`);
  verificar('Consolidação: frase de concentrado alerta dependência',
    !!conc[0] && /dependência|reserva/.test(conc[0].frase), conc[0]?.frase);

  // Fornecedor ÚNICO na região não gera grupo (não há o que consolidar).
  const unico = consolidacaoRegional([g('PR', '11111111000101', 'SOZINHO', 50000)]);
  verificar('Consolidação: fornecedor único não vira grupo', unico.length === 0, String(unico.length));

  // Matriz + filial = MESMO fornecedor (raiz) → não conta como 2.
  const mesmaRaiz = consolidacaoRegional([
    g('RS', '11111111000101', 'MATRIZ', 50000),
    g('RS', '11111111000278', 'FILIAL', 50000),
  ]);
  verificar('Consolidação: matriz+filial contam como 1', mesmaRaiz.length === 0, String(mesmaRaiz.length));

  // Cruzamento cauda × líder: item que os DOIS vendem vira "absorvível".
  const itensCruz: ItemHistorico[] = [
    { cnpj: '11111111000101', fornecedor: 'A', canonico_id: 'c-x', nota_id: 'n1', ncm: '1', codigo: 'X',
      descricao: 'FILTRO X', unidade: 'UN', quantidade: 1, preco: 1000, data: '2026-06-01', uf: 'SC',
      placa: null, status: 'autorizada', modelo: null, ano: null, categoria_confirmada: null, identidade_confirmada: false },
    { cnpj: '55555555000105', fornecedor: 'E', canonico_id: 'c-x', nota_id: 'n2', ncm: '1', codigo: 'X',
      descricao: 'FILTRO X', unidade: 'UN', quantidade: 1, preco: 1200, data: '2026-06-02', uf: 'SC',
      placa: null, status: 'autorizada', modelo: null, ano: null, categoria_confirmada: null, identidade_confirmada: false },
  ];
  const cruz = consolidacaoRegional(
    [
      g('SC', '11111111000101', 'A', 25000),
      g('SC', '22222222000102', 'B', 22000),
      g('SC', '33333333000103', 'C', 20000),
      g('SC', '44444444000104', 'D', 18000),
      g('SC', '55555555000105', 'E', 15000),
    ],
    itensCruz
  );
  verificar('Consolidação: acha item da cauda que o líder também vende',
    cruz[0]?.itens_absorviveis.some((i) => i.canonico_id === 'c-x'),
    JSON.stringify(cruz[0]?.itens_absorviveis));
}

// ---------- Oportunidades regionais (Mapa, Fase 4) ----------
console.log('\n--- oportunidadesRegionais (mesma cidade → mesmo estado) ---');
{
  const it = (p: Partial<ItemHistorico>): ItemHistorico => ({
    cnpj: '11111111000101', fornecedor: 'CARO LTDA', canonico_id: 'c-filtro', nota_id: 'n1',
    ncm: '84212300', codigo: 'F1', descricao: 'FILTRO OLEO', unidade: 'UN', quantidade: 10,
    preco: 10000, data: '2026-06-01', uf: 'SC', cmun: '4204202', municipio: 'Chapecó',
    placa: null, status: 'autorizada', modelo: null, ano: null,
    categoria_confirmada: null, identidade_confirmada: false,
    ...p,
  });

  // MESMA CIDADE: caro a 100,00 × vizinho a 80,00 (3 compras) → oportunidade.
  const cidade = oportunidadesRegionais([
    it({ nota_id: 'a1', preco: 10000, quantidade: 10 }),
    it({ nota_id: 'a2', preco: 10000, quantidade: 10 }),
    it({ cnpj: '22222222000102', fornecedor: 'BARATO ME', nota_id: 'b1', preco: 8000, quantidade: 5 }),
    it({ cnpj: '22222222000102', fornecedor: 'BARATO ME', nota_id: 'b2', preco: 8000, quantidade: 5 }),
    it({ cnpj: '22222222000102', fornecedor: 'BARATO ME', nota_id: 'b3', preco: 8000, quantidade: 5 }),
  ]);
  verificar('Oportunidade: acha o caso na mesma cidade', cidade.length === 1 && cidade[0].nivel === 'cidade',
    JSON.stringify(cidade.map((o) => o.nivel)));
  verificar('Oportunidade: economia = (100−80)×20 un = R$400 (40000c)',
    cidade[0]?.economia === 40000, String(cidade[0]?.economia));
  verificar('Oportunidade: 25% mais caro', cidade[0]?.economia_pct === 25, String(cidade[0]?.economia_pct));
  verificar('Oportunidade: aponta o vizinho e a cidade',
    cidade[0]?.fornecedor_vizinho === 'BARATO ME' && cidade[0].frase.includes('MESMA cidade'), cidade[0]?.frase);

  // MESMO ESTADO (cidades diferentes) → nível estado.
  const estado = oportunidadesRegionais([
    it({ nota_id: 'a1', preco: 10000, quantidade: 10 }),
    it({ nota_id: 'a2', preco: 10000, quantidade: 10 }),
    it({ cnpj: '33333333000103', fornecedor: 'BARATO XANXERE', cmun: '4219701', municipio: 'Xanxerê', nota_id: 'b1', preco: 8000, quantidade: 5 }),
    it({ cnpj: '33333333000103', fornecedor: 'BARATO XANXERE', cmun: '4219701', municipio: 'Xanxerê', nota_id: 'b2', preco: 8000, quantidade: 5 }),
    it({ cnpj: '33333333000103', fornecedor: 'BARATO XANXERE', cmun: '4219701', municipio: 'Xanxerê', nota_id: 'b3', preco: 8000, quantidade: 5 }),
  ]);
  verificar('Oportunidade: cidades diferentes → nível estado',
    estado.length === 1 && estado[0].nivel === 'estado', JSON.stringify(estado.map((o) => o.nivel)));
  verificar('Oportunidade: frase cita MESMO estado', !!estado[0] && estado[0].frase.includes('MESMO estado'), estado[0]?.frase);

  // UF DIFERENTE não é região → nada.
  const outraUf = oportunidadesRegionais([
    it({ nota_id: 'a1' }), it({ nota_id: 'a2' }),
    it({ cnpj: '44444444000104', uf: 'SP', cmun: '3550308', municipio: 'São Paulo', nota_id: 'b1', preco: 5000 }),
    it({ cnpj: '44444444000104', uf: 'SP', cmun: '3550308', municipio: 'São Paulo', nota_id: 'b2', preco: 5000 }),
    it({ cnpj: '44444444000104', uf: 'SP', cmun: '3550308', municipio: 'São Paulo', nota_id: 'b3', preco: 5000 }),
  ]);
  verificar('Oportunidade: fornecedor de outra UF não conta', outraUf.length === 0, String(outraUf.length));

  // Vizinho com histórico curto (2 compras) → não serve de referência.
  const curto = oportunidadesRegionais([
    it({ nota_id: 'a1' }), it({ nota_id: 'a2' }),
    it({ cnpj: '22222222000102', nota_id: 'b1', preco: 8000 }),
    it({ cnpj: '22222222000102', nota_id: 'b2', preco: 8000 }),
  ]);
  verificar('Oportunidade: vizinho com 2 compras não vira referência', curto.length === 0, String(curto.length));

  // Diferença pequena (3%) fica de fora.
  const quase = oportunidadesRegionais([
    it({ nota_id: 'a1', preco: 10000 }), it({ nota_id: 'a2', preco: 10000 }),
    it({ cnpj: '22222222000102', nota_id: 'b1', preco: 9700 }),
    it({ cnpj: '22222222000102', nota_id: 'b2', preco: 9700 }),
    it({ cnpj: '22222222000102', nota_id: 'b3', preco: 9700 }),
  ]);
  verificar('Oportunidade: 3% de diferença não acusa', quase.length === 0, String(quase.length));

  // Unidades diferentes NUNCA se comparam (CX × UN).
  const unidades = oportunidadesRegionais([
    it({ nota_id: 'a1', unidade: 'CX', preco: 24000 }), it({ nota_id: 'a2', unidade: 'CX', preco: 24000 }),
    it({ cnpj: '22222222000102', nota_id: 'b1', unidade: 'UN', preco: 2000 }),
    it({ cnpj: '22222222000102', nota_id: 'b2', unidade: 'UN', preco: 2000 }),
    it({ cnpj: '22222222000102', nota_id: 'b3', unidade: 'UN', preco: 2000 }),
  ]);
  verificar('Oportunidade: unidade diferente não compara', unidades.length === 0, String(unidades.length));

  // Item SEM canônico (identidade fraca) fica fora.
  const semCanonico = oportunidadesRegionais([
    it({ canonico_id: null, nota_id: 'a1' }), it({ canonico_id: null, nota_id: 'a2' }),
    it({ canonico_id: null, cnpj: '22222222000102', nota_id: 'b1', preco: 8000 }),
    it({ canonico_id: null, cnpj: '22222222000102', nota_id: 'b2', preco: 8000 }),
    it({ canonico_id: null, cnpj: '22222222000102', nota_id: 'b3', preco: 8000 }),
  ]);
  verificar('Oportunidade: item sem canônico fica fora', semCanonico.length === 0, String(semCanonico.length));

  // Matriz e filial (mesma raiz) são o MESMO fornecedor — não competem.
  const filial = oportunidadesRegionais([
    it({ nota_id: 'a1' }), it({ nota_id: 'a2' }),
    it({ cnpj: '11111111000278', nota_id: 'b1', preco: 8000 }),
    it({ cnpj: '11111111000278', nota_id: 'b2', preco: 8000 }),
    it({ cnpj: '11111111000278', nota_id: 'b3', preco: 8000 }),
  ]);
  verificar('Oportunidade: matriz × filial não competem', filial.length === 0, String(filial.length));

  // Cidade tem PRIORIDADE: com vizinho na cidade, não duplica no estado.
  verificar('Oportunidade: cidade não duplica como estado', cidade.length === 1, String(cidade.length));
}

// ---------- Ranking regional bayesiano (Mapa, Fase 3) ----------
console.log('\n--- rankingRegional (bayesiano) ---');
{
  // Barato, confiável e com volume → nota alta e sem ressalva.
  const bom = rankingRegional(
    { precos_relativos: [0.85, 0.9, 0.88], score: 95, decididas: 20, notas_12m: 20 },
    75
  );
  verificar('Ranking: bom fornecedor ≥ 80 sem selo', bom.nota >= 80 && !bom.poucos_dados, JSON.stringify(bom));

  // Caro em relação aos vizinhos → preço derruba a nota.
  const caro = rankingRegional(
    { precos_relativos: [1.2, 1.25, 1.3], score: 95, decididas: 20, notas_12m: 20 },
    75
  );
  verificar('Ranking: 20%+ mais caro → preco_score 0', caro.preco_score === 0, String(caro.preco_score));
  verificar('Ranking: caro fica bem abaixo do bom', caro.nota < bom.nota - 25, `${caro.nota} vs ${bom.nota}`);

  // BAYESIANA: 1 nota perfeita não desbanca 30 notas boas.
  const novato = rankingRegional({ precos_relativos: [], score: null, decididas: 1, notas_12m: 1 }, 75);
  const veterano = rankingRegional({ precos_relativos: [], score: 90, decididas: 30, notas_12m: 20 }, 75);
  verificar('Ranking: novato puxado pro prior (~75), não pra 100',
    novato.confiabilidade >= 70 && novato.confiabilidade <= 80, String(novato.confiabilidade));
  verificar('Ranking: veterano bom > novato', veterano.nota > novato.nota, `${veterano.nota} vs ${novato.nota}`);
  verificar('Ranking: sem comparação de preço → poucos_dados', novato.poucos_dados === true);

  // Sem ratios suficientes (<3) o preço não conta (nunca no escuro).
  const semBase = rankingRegional({ precos_relativos: [0.5, 0.5], score: 80, decididas: 5, notas_12m: 5 }, 75);
  verificar('Ranking: 2 ratios não bastam pro preço', semBase.preco_score === null);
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
