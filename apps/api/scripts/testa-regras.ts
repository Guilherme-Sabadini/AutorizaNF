// Testes do motor de regras (lib/regras.ts) — mesmo padrão do testa-parser:
//   node --experimental-strip-types scripts/testa-regras.ts   (na pasta apps/api)
import {
  regraCasa,
  regraTemCondicao,
  escolherRegra,
  podeAutoAprovar,
  normalizarTextoBusca,
  type Regra,
  type NotaParaRegra,
} from '../src/lib/regras.ts';

let passou = 0;
let falhou = 0;

function teste(nome: string, obtido: unknown, esperado: unknown) {
  if (JSON.stringify(obtido) === JSON.stringify(esperado)) {
    passou++;
  } else {
    falhou++;
    console.error(`FALHOU: ${nome}\n  esperado: ${JSON.stringify(esperado)}\n  obtido:   ${JSON.stringify(obtido)}`);
  }
}

/** Regra base com tudo nulo — cada teste liga só o que quer. */
function regra(parcial: Partial<Regra>): Regra {
  return {
    id: parcial.id ?? 'r1',
    nome: parcial.nome ?? 'Regra',
    ativa: parcial.ativa ?? 1,
    prioridade: parcial.prioridade ?? 100,
    quando_cnpj: parcial.quando_cnpj ?? null,
    quando_descricao: parcial.quando_descricao ?? null,
    quando_categoria: parcial.quando_categoria ?? null,
    quando_valor_min: parcial.quando_valor_min ?? null,
    quando_valor_max: parcial.quando_valor_max ?? null,
    quando_valor_exato: parcial.quando_valor_exato ?? null,
    entao_gestor_id: parcial.entao_gestor_id ?? null,
    entao_categoria: parcial.entao_categoria ?? null,
    entao_vencimento_dias: parcial.entao_vencimento_dias ?? null,
    entao_estoque: parcial.entao_estoque ?? 0,
    entao_auto_aprovar: parcial.entao_auto_aprovar ?? 0,
    entao_auto_teto: parcial.entao_auto_teto ?? null,
  };
}

function nota(parcial: Partial<NotaParaRegra>): NotaParaRegra {
  return {
    cnpj14: parcial.cnpj14 ?? null,
    categoria: parcial.categoria ?? null,
    valor: parcial.valor ?? null,
    descricao: parcial.descricao ?? null,
  };
}

// ---- regraTemCondicao ----
teste('sem condição nenhuma', regraTemCondicao(regra({})), false);
teste('só CNPJ conta como condição', regraTemCondicao(regra({ quando_cnpj: '11222333000181' })), true);
teste('só valor máximo conta', regraTemCondicao(regra({ quando_valor_max: 5000 })), true);

// ---- regraCasa: condições isoladas ----
teste('regra sem condição NUNCA casa', regraCasa(regra({}), nota({ cnpj14: '11222333000181' })), false);
teste('CNPJ igual casa', regraCasa(regra({ quando_cnpj: '11222333000181' }), nota({ cnpj14: '11222333000181' })), true);
teste('CNPJ diferente não casa', regraCasa(regra({ quando_cnpj: '11222333000181' }), nota({ cnpj14: '99888777000100' })), false);
teste('nota sem CNPJ não casa condição de CNPJ', regraCasa(regra({ quando_cnpj: '11222333000181' }), nota({})), false);
teste('categoria igual casa', regraCasa(regra({ quando_categoria: 'energia' }), nota({ categoria: 'energia' })), true);
teste('categoria case-insensitive', regraCasa(regra({ quando_categoria: 'Energia' }), nota({ categoria: 'energia' })), true);
teste('categoria com espaços casa', regraCasa(regra({ quando_categoria: ' energia ' }), nota({ categoria: 'energia' })), true);
teste('categoria diferente não casa', regraCasa(regra({ quando_categoria: 'energia' }), nota({ categoria: 'aluguel' })), false);
teste('nota sem categoria não casa condição de categoria', regraCasa(regra({ quando_categoria: 'energia' }), nota({})), false);

// ---- regraCasa: valor (faixa e exato) ----
teste('faixa: dentro casa', regraCasa(regra({ quando_valor_min: 1000, quando_valor_max: 5000 }), nota({ valor: 3000 })), true);
teste('faixa: nas bordas casa (inclusivas)', regraCasa(regra({ quando_valor_min: 1000, quando_valor_max: 5000 }), nota({ valor: 1000 })), true);
teste('faixa: acima não casa', regraCasa(regra({ quando_valor_min: 1000, quando_valor_max: 5000 }), nota({ valor: 5001 })), false);
teste('faixa: abaixo não casa', regraCasa(regra({ quando_valor_min: 1000 }), nota({ valor: 999 })), false);
teste('só teto: abaixo casa', regraCasa(regra({ quando_valor_max: 5000 }), nota({ valor: 100 })), true);
teste('nota sem valor não casa condição de valor', regraCasa(regra({ quando_valor_max: 5000 }), nota({})), false);
teste('valor EXATO igual casa', regraCasa(regra({ quando_valor_exato: 123456 }), nota({ valor: 123456 })), true);
teste('valor EXATO diferente por 1 centavo não casa', regraCasa(regra({ quando_valor_exato: 123456 }), nota({ valor: 123455 })), false);
teste('exato tem precedência sobre faixa (defensivo)', regraCasa(regra({ quando_valor_exato: 100, quando_valor_min: 900, quando_valor_max: 9000 }), nota({ valor: 100 })), true);

// ---- regraCasa: combinação em AND ----
const combinada = regra({ quando_cnpj: '11222333000181', quando_categoria: 'energia', quando_valor_max: 200000 });
teste('AND: tudo casa', regraCasa(combinada, nota({ cnpj14: '11222333000181', categoria: 'energia', valor: 150000 })), true);
teste('AND: falha um (valor) e não casa', regraCasa(combinada, nota({ cnpj14: '11222333000181', categoria: 'energia', valor: 250000 })), false);
teste('AND: falha um (categoria) e não casa', regraCasa(combinada, nota({ cnpj14: '11222333000181', categoria: 'aluguel', valor: 150000 })), false);

// ---- Etapa 6: regra por palavra-chave na descrição ----
teste('normaliza sem acento e caixa', normalizarTextoBusca('Rastreadór'), 'RASTREADOR');
teste('normaliza colapsa espaços', normalizarTextoBusca('  ar   condicionado '), 'AR CONDICIONADO');
const rDesc = regra({ quando_descricao: 'rastreador' });
teste('descrição contém a palavra casa', regraCasa(rDesc, nota({ descricao: 'Instalação de RASTREADOR veicular' })), true);
teste('descrição sem a palavra não casa', regraCasa(rDesc, nota({ descricao: 'Troca de óleo e filtros' })), false);
teste('descrição ausente não casa', regraCasa(rDesc, nota({})), false);
teste('descrição ignora acento (rastreadór)', regraCasa(regra({ quando_descricao: 'rastreadór' }), nota({ descricao: 'kit RASTREADOR' })), true);
teste('descrição casa no meio da palavra também (substring)', regraCasa(regra({ quando_descricao: 'pneu' }), nota({ descricao: 'pneus 295' })), true);
teste('descrição conta como condição', regraTemCondicao(regra({ quando_descricao: 'x' })), true);
// AND: CNPJ + descrição juntos
const rComb2 = regra({ quando_cnpj: '11222333000181', quando_descricao: 'rastreador' });
teste('AND CNPJ+descrição: os dois batem', regraCasa(rComb2, nota({ cnpj14: '11222333000181', descricao: 'RASTREADOR' })), true);
teste('AND CNPJ+descrição: descrição falha', regraCasa(rComb2, nota({ cnpj14: '11222333000181', descricao: 'bateria' })), false);

// ---- escolherRegra: prioridade e ativa ----
const r1 = regra({ id: 'a', nome: 'B geral', prioridade: 50, quando_valor_max: 999999 });
const r2 = regra({ id: 'b', nome: 'A específica', prioridade: 10, quando_cnpj: '11222333000181' });
const r3 = regra({ id: 'c', nome: 'Inativa', prioridade: 1, ativa: 0, quando_valor_max: 999999 });
teste('prioridade menor vence', escolherRegra([r1, r2], nota({ cnpj14: '11222333000181', valor: 100 }))?.id, 'b');
teste('inativa é ignorada mesmo com prioridade 1', escolherRegra([r1, r2, r3], nota({ cnpj14: '99888777000100', valor: 100 }))?.id, 'a');
teste('nenhuma casa → null', escolherRegra([r2], nota({ cnpj14: '99888777000100' })), null);
teste('empate de prioridade desempata por nome', escolherRegra([
  regra({ id: 'x', nome: 'Zebra', prioridade: 5, quando_valor_max: 999 }),
  regra({ id: 'y', nome: 'Antes', prioridade: 5, quando_valor_max: 999 }),
], nota({ valor: 100 }))?.id, 'y');

// ---- podeAutoAprovar (freios 1 e 2) ----
teste('sem opt-in da regra não auto-aprova', podeAutoAprovar(regra({ entao_auto_teto: 10000 }), 500), false);
teste('opt-in sem teto NÃO auto-aprova (teto duro obrigatório)', podeAutoAprovar(regra({ entao_auto_aprovar: 1 }), 500), false);
teste('teto zero não auto-aprova', podeAutoAprovar(regra({ entao_auto_aprovar: 1, entao_auto_teto: 0 }), 0), false);
teste('dentro do teto auto-aprova', podeAutoAprovar(regra({ entao_auto_aprovar: 1, entao_auto_teto: 10000 }), 9999), true);
teste('no teto exato auto-aprova', podeAutoAprovar(regra({ entao_auto_aprovar: 1, entao_auto_teto: 10000 }), 10000), true);
teste('acima do teto NÃO auto-aprova', podeAutoAprovar(regra({ entao_auto_aprovar: 1, entao_auto_teto: 10000 }), 10001), false);
teste('nota sem valor NÃO auto-aprova', podeAutoAprovar(regra({ entao_auto_aprovar: 1, entao_auto_teto: 10000 }), null), false);
teste('valor zero NÃO auto-aprova', podeAutoAprovar(regra({ entao_auto_aprovar: 1, entao_auto_teto: 10000 }), 0), false);

console.log(`\n${passou} passou / ${falhou} falhou`);
if (falhou > 0) process.exit(1);
