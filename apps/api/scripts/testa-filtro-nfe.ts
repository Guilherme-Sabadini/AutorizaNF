// Testes do filtro de NF-e de combustível (lib/filtro-nfe.ts):
//   node --experimental-strip-types scripts/testa-filtro-nfe.ts   (em apps/api)
import {
  filtrarNfeCombustivel,
  classificarItem,
  LIMITE_DIESEL_CENTAVOS,
  LIMITE_ARLA_CENTAVOS,
} from '../src/lib/filtro-nfe.ts';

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

// helper: só o campo descartar
const desc = (itens: { descricao: string; valor: number | null }[]) =>
  filtrarNfeCombustivel(itens).descartar;

// ---- classificação ----
teste('classifica ARLA', classificarItem('ARLA GRANEL'), 'arla');
teste('classifica DIESEL', classificarItem('OLEO DIESEL B S500(Bomba:0 Bico:15)'), 'diesel');
teste('classifica diesel minusculo/acentuado', classificarItem('Óleo Diesel S10'), 'diesel');
teste('classifica GASOLINA', classificarItem('GASOLINA COMUM'), 'gasolina');
teste('classifica outro (laranja)', classificarItem('LARANJA PERA RIO GRANEL'), 'outro');
teste('classifica outro (peca)', classificarItem('PASTILHA DE FREIO'), 'outro');

// ---- exemplos REAIS que baixaram (todos de posto, todos descartam) ----
teste('arla posto R$80,67 -> descarta', desc([{ descricao: 'ARLA GRANEL', valor: 8067 }]), true);
teste('diesel S500 R$68,19 -> descarta', desc([{ descricao: 'OLEO DIESEL B S500', valor: 6819 }]), true);
teste('diesel S10 R$2722,15 -> descarta', desc([{ descricao: 'OLEO DIESEL B S10 COMUM', valor: 272215 }]), true);
teste('diesel S10 R$3627,18 -> descarta', desc([{ descricao: 'OLEO DIESEL B S10 COMUM', valor: 362718 }]), true);
teste(
  'diesel 2238 + arla 103 (posto misto) -> descarta',
  desc([
    { descricao: 'OLEO DIESEL B S10', valor: 223839 },
    { descricao: 'ARLA 32 GRANEL', valor: 10364 },
  ]),
  true,
);
teste('laranja R$9840 (nao-combustivel) -> ENTRA', desc([{ descricao: 'LARANJA PERA RIO', valor: 984000 }]), false);

// ---- exceções de ESTOQUE (entram) ----
teste('diesel estoque R$6.000 (>5.500) -> ENTRA', desc([{ descricao: 'OLEO DIESEL S10', valor: 600000 }]), false);
teste('arla estoque R$1.500 (>1.000) -> ENTRA', desc([{ descricao: 'ARLA 32', valor: 150000 }]), false);
teste(
  'diesel estoque somando 2 itens (>5.500) -> ENTRA',
  desc([
    { descricao: 'OLEO DIESEL S10', valor: 300000 },
    { descricao: 'OLEO DIESEL S500', valor: 300000 },
  ]),
  false,
);

// ---- limites exatos (regra é "superior a", ou seja > estrito) ----
teste('diesel EXATO no limite 5.500 -> descarta (nao e > )', desc([{ descricao: 'DIESEL', valor: LIMITE_DIESEL_CENTAVOS }]), true);
teste('diesel 1 centavo acima -> ENTRA', desc([{ descricao: 'DIESEL', valor: LIMITE_DIESEL_CENTAVOS + 1 }]), false);
teste('arla EXATO no limite 1.000 -> descarta', desc([{ descricao: 'ARLA', valor: LIMITE_ARLA_CENTAVOS }]), true);
teste('arla 1 centavo acima -> ENTRA', desc([{ descricao: 'ARLA', valor: LIMITE_ARLA_CENTAVOS + 1 }]), false);

// ---- gasolina nunca é exceção ----
teste('gasolina R$100 -> descarta', desc([{ descricao: 'GASOLINA COMUM', valor: 10000 }]), true);
teste('gasolina R$10.000 (nao tem excecao) -> descarta', desc([{ descricao: 'GASOLINA ADITIVADA', valor: 1000000 }]), true);
teste(
  'gasolina + diesel de estoque -> ENTRA (pela regra do diesel)',
  desc([
    { descricao: 'GASOLINA', valor: 20000 },
    { descricao: 'OLEO DIESEL S10', valor: 600000 },
  ]),
  false,
);

// ---- nota mista com item nao-combustivel sempre entra ----
teste(
  'diesel posto + peca (item nao-combustivel) -> ENTRA',
  desc([
    { descricao: 'OLEO DIESEL S10', valor: 5000 },
    { descricao: 'FILTRO DE OLEO', valor: 12000 },
  ]),
  false,
);

// ---- borda: sem itens -> mantida por seguranca ----
teste('sem itens -> nao descarta (seguranca)', desc([]), false);
teste('valor null nao quebra', desc([{ descricao: 'DIESEL', valor: null }]), true);

console.log(`\nFiltro NF-e: ${passou} passaram, ${falhou} falharam.`);
if (falhou > 0) process.exit(1);
