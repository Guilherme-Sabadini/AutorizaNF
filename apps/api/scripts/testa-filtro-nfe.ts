// Testes do filtro de NF-e de combustível (lib/filtro-nfe.ts):
//   node --experimental-strip-types scripts/testa-filtro-nfe.ts   (em apps/api)
import {
  filtrarNfeCombustivel,
  classificarItem,
  emitenteEhPosto,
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

// ---- emitente POSTO (regra 24/07/2026): descarta pelo emitente ----
const descComEmit = (
  itens: { descricao: string; valor: number | null }[],
  emit: string | null | undefined,
) => filtrarNfeCombustivel(itens, emit).descartar;

teste('emitenteEhPosto: AUTO POSTO', emitenteEhPosto('AUTO POSTO M FRUTAL LTDA'), true);
teste('emitenteEhPosto: POSTO X', emitenteEhPosto('POSTO AMIGAOZAO DE ITUPEVA'), true);
teste('emitenteEhPosto: REDE DE POSTOS', emitenteEhPosto('REDE DE POSTOS MARAJO CUIABA LTDA'), true);
teste('emitenteEhPosto: minusculo/acentuado', emitenteEhPosto('Auto Pôsto Silva'), true);
teste('emitenteEhPosto: NAO pega COMPOSTO', emitenteEhPosto('ADUBOS COMPOSTO ORGANICO LTDA'), false);
teste('emitenteEhPosto: distribuidora Raizen -> false', emitenteEhPosto('RAIZEN S.A.'), false);
teste('emitenteEhPosto: Vibra -> false', emitenteEhPosto('VIBRA ENERGIA S.A'), false);
teste('emitenteEhPosto: vazio/nulo', emitenteEhPosto(null), false);

// posto vaza HOJE por ter peca junto -> com o emitente, DESCARTA
teste(
  'posto com peca (chave) + emitente posto -> DESCARTA',
  descComEmit([{ descricao: 'CHAVE COMBINADA 13MM', valor: 1199 }], 'AUTO POSTO M FRUTAL LTDA'),
  true,
);
teste(
  'posto gasolina + oleo + emitente posto -> DESCARTA',
  descComEmit(
    [
      { descricao: 'GASOLINA COMUM', valor: 3304 },
      { descricao: 'PETRONAS SPRINTA T300', valor: 2790 },
    ],
    'POSTO AMIGAOZAO DE ITUPEVA',
  ),
  true,
);
// distribuidora de estoque (nao e posto) continua entrando
teste(
  'diesel estoque Raizen (nao posto) -> ENTRA',
  descComEmit([{ descricao: 'OLEO DIESEL B S10', valor: 2955875 }], 'RAIZEN S.A.'),
  false,
);
// peca de verdade (fornecedor nao-posto) continua entrando
teste(
  'peca fornecedor nao-posto -> ENTRA',
  descComEmit([{ descricao: 'FILTRO DE OLEO', valor: 12000 }], 'PRATAO COMERCIO DE PECAS'),
  false,
);

// ---- 07/08/2026: os buracos achados revisando as notas de produção ----
import { naturezaEhCargaTransportada } from '../src/lib/filtro-nfe.ts';

// POSTO pelo nome — os que estavam ENTRANDO por só olharem "POSTO"
teste('COMBUSTIVEIS no nome = posto', emitenteEhPosto('RODOBRAS COMBUSTIVEIS LTDA'), true);
teste('REDE K COMBUSTIVEIS = posto', emitenteEhPosto('REDE K COMBUSTIVEIS LTDA'), true);
teste('AUTO POSTO = posto', emitenteEhPosto('AUTO POSTO PRIMAVERA EIRELI'), true);
teste('AUTO POSTO com sufixo = posto', emitenteEhPosto('MIRIAN VILHENA AUTO POSTO COM.COMB.LUB'), true);

// ⚠️ o que NÃO pode ser derrubado (fornecedor de verdade da frota)
teste('POSTO DE MOLAS NAO e posto de combustivel', !emitenteEhPosto('J F TRUCK POSTO DE MOLAS LTDA'), true);
teste('BORRACHARIA nao e posto', !emitenteEhPosto('BORRACHARIA DO POSTO LTDA'), true);
teste('DISTRIBUIDORA passa pela regra de VALOR', !emitenteEhPosto('DISTRIBUIDORA DE COMBUSTIVEIS VIBRA'), true);
teste('COMPOSTO nao vira POSTO', !emitenteEhPosto('COMPOSTO QUIMICO INDUSTRIAL'), true);
teste('IMPOSTO nao vira POSTO', !emitenteEhPosto('IMPOSTO SOBRE SERVICOS LTDA'), true);

// CARGA TRANSPORTADA pela natureza — os valores reais que estavam vivos
teste('venda exportacao = carga', naturezaEhCargaTransportada('7101 VENDA EXPORTACAO'), true);
teste('exportacao = carga', naturezaEhCargaTransportada('EXPORTACAO'), true);
teste('transferencia entre estabelecimentos = carga', naturezaEhCargaTransportada('TRANSF. DE PROD.DO ESTABELECIMENTO'), true);
teste('remessa em bonificacao = carga', naturezaEhCargaTransportada('REMESSA EM BONIFICACAO, DOACAO OU BRINDE'), true);
teste('armazenagem = carga', naturezaEhCargaTransportada('ARMAZENAMENTO, DEPOSITO, GUARDA DE BENS'), true);

// ...e o que CONTINUA entrando (compra de verdade)
teste('VENDA simples e compra nossa', !naturezaEhCargaTransportada('VENDA'), true);
teste('venda de mercadoria e compra nossa', !naturezaEhCargaTransportada('VENDA DE MERCADORIA/SERVICO'), true);
teste('venda de merc. adquirida de terceiro entra (caminhao da DICAVE)', !naturezaEhCargaTransportada('Venda Merc. Adq. Rec. Terc'), true);
teste('remessa pra conserto entra', !naturezaEhCargaTransportada('REMESSA DE MERCADORIA OU BEM PARA CONSERTO'), true);
teste('remessa de garantia entra (a nota de garantia tem tratamento proprio)', !naturezaEhCargaTransportada('REMESSA - GARANTIA'), true);
teste('sem natureza nao vira carga', !naturezaEhCargaTransportada(null), true);

console.log(`
Filtro NF-e: ${passou} passaram, ${falhou} falharam.`);
if (falhou > 0) process.exit(1);
