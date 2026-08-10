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

// ---- 08/08/2026: o incidente do diesel (IA sem crédito -> nome lixo) ----
import { nomeEmitenteConfiavel, textoIndicaPostoDeCombustivel } from '../src/lib/filtro-nfe.ts';

// os nomes REAIS que entraram no banco e cegaram o filtro
teste('lixo: pedaco de endereco', nomeEmitenteConfiavel('UZA, 0 - LOTE 76 BAIRRO/DISTRITO S'), false);
teste('lixo: cabecalho do DANFE', nomeEmitenteConfiavel('iar da Nota Fiscal Eletrônica NOME'), false);
teste('lixo: rotulo de formulario', nomeEmitenteConfiavel('NOME / RAZÃO SOCIAL'), false);
teste('lixo: bloco do destinatario', nomeEmitenteConfiavel('DESTINATÁRIO / REMETENTE'), false);
teste('lixo: comeca em minuscula (fragmento cortado)', nomeEmitenteConfiavel('omercio de pecas ltda'), false);
teste('lixo: quase so numero/pontuacao', nomeEmitenteConfiavel('0 - 76/12 - 000'), false);
teste('lixo: curto demais', nomeEmitenteConfiavel('LT'), false);
teste('lixo: vazio/nulo', nomeEmitenteConfiavel(null), false);
teste('lixo: natureza da operacao', nomeEmitenteConfiavel('NATUREZA DA OPERACAO'), false);

// ...e os nomes de VERDADE, que não podem ser derrubados pela peneira
teste('bom: nome comum', nomeEmitenteConfiavel('PRATAO COMERCIO DE PECAS LTDA'), true);
teste('bom: com acento e ponto', nomeEmitenteConfiavel('RAÍZEN S.A.'), true);
teste('bom: com numero no nome', nomeEmitenteConfiavel('AUTO POSTO 3 IRMAOS LTDA'), true);
teste('bom: nome com hifen', nomeEmitenteConfiavel('J F TRUCK - POSTO DE MOLAS LTDA'), true);
teste('bom: EIRELI', nomeEmitenteConfiavel('MIRIAN VILHENA AUTO POSTO COM.COMB.LUB'), true);

// rede por TEXTO do PDF — funciona mesmo com o nome ilegível. Os dois textos
// abaixo são RECORTES REAIS dos DANFEs que entraram no incidente (notar o
// "BARBIERI TRANSPORTES" do destinatário no meio — a 1ª versão da função tinha
// um veto por "TRANSPORTES" que a anulava exatamente nesses documentos).
const danfeMarajoReal = `Recebemos de REDE DE POSTOS MARAJO CUIABA LTDA (REDE DE POSTOS MARAJO CUIABA)
os produtos e/ou servicos constantes na Nota Fiscal Eletronica indicada ao lado.
Destinatario: BARBIERI TRANSPORTES S A. Valor total: 2.240,84
OLEO DIESEL B S10 COMUM`;
teste('DANFE real da Marajo (com Barbieri no texto) -> posto', textoIndicaPostoDeCombustivel(danfeMarajoReal), true);
const danfePosto7Real = `Recebemos de POSTO 7 NOVA GRANADA LTDA os produtos e/ou servicos
Dest/Reme: BARBIERI TRANSPORTES S/A
OLEO DIESEL B S500`;
teste('DANFE real do Posto 7 -> posto', textoIndicaPostoDeCombustivel(danfePosto7Real), true);
teste(
  'texto de posto com nome ilegivel -> ainda pega',
  textoIndicaPostoDeCombustivel('iar da Nota Fiscal\nREDE K COMBUSTIVEIS\nOLEO DIESEL S500'),
  true,
);
// ...e o que NÃO pode virar posto
teste(
  'oficina de molas com diesel citado -> NAO e posto',
  textoIndicaPostoDeCombustivel('J F TRUCK POSTO DE MOLAS LTDA\nOLEO DIESEL S10'),
  false,
);
teste(
  'peca sem produto de combustivel -> NAO e posto',
  textoIndicaPostoDeCombustivel('AUTO POSTO SILVA LTDA\nPASTILHA DE FREIO\nFILTRO DE OLEO'),
  false,
);
teste(
  'combustivel sem marca de posto (distribuidora) -> NAO e posto',
  textoIndicaPostoDeCombustivel('VIBRA ENERGIA S.A\nOLEO DIESEL B S10'),
  false,
);
teste('texto vazio -> nao e posto', textoIndicaPostoDeCombustivel(null), false);
// (a exceção de ESTOQUE por valor — posto detectado mas > R$ 5.500 entra — fica
// no CHAMADOR, que conhece o valor; a função só diz "o texto é de posto?")

// ---- 10/08/2026 (2º round do incidente): posto que escapava + carga em PDF ----
import { pdfIndicaCargaTransportada } from '../src/lib/filtro-nfe.ts';
import { normalizarCnpjValido } from '../src/lib/cnpj.ts';

// A NOSSA empresa nunca é emitente de compra — o regex de emergência pegava o
// "DEST/REME: BARBIERI..." do canhoto como nome do emitente e o filtro de
// posto ficava cego (7 comprinhas de posto entraram assim).
teste('nome nosso nunca e emitente (S/A)', nomeEmitenteConfiavel('BARBIERI TRANSPORTES S/A'), false);
teste('nome nosso nunca e emitente (SA)', nomeEmitenteConfiavel('BARBIERI TRANSPORTES SA'), false);
teste('nome nosso nunca e emitente (espaco no meio)', nomeEmitenteConfiavel('BARBIERI TRANSPORTES S /A'), false);
teste('Blue tambem e nosso', nomeEmitenteConfiavel('BLUE TRANSPORTES LTDA'), false);

// Recorte REAL do Posto Sol da Dutra: "DIESEL ORIGINAL IPIRANGA" não casava
// com os padrões antigos (OLEO DIESEL / DIESEL S10) e a comprinha entrou.
const danfePostoSolReal = `POSTO SOL DA DUTRA LTDA ROD PRESIDENTE DUTRA KM, 304 - PARAISO
DADOS DOS PRODUTOS / SERVIÇOS 4 820101012 DIESEL ORIGINAL IPIRANGA 76,90 27101921
CÓD. PROD. CÓD. ANP DESCRIÇÃO DO PRODUTO/SERVIÇO`;
teste('DANFE real Posto Sol (DIESEL ORIGINAL) -> posto', textoIndicaPostoDeCombustivel(danfePostoSolReal), true);

// Recorte REAL do W L VISANI (posto de estrada SEM a palavra posto no nome):
// a coluna "CÓD. ANP" é a assinatura de bomba que nenhuma nota de peça tem.
const danfeVisaniReal = `W L VISANI LTDA RODOVIA BR 158 SN - KM 143, SN - ZONA RURAL
32 BIOAR ARLA 32 GRANEL - L T 4,88 31021010 000 5929 L 10,018 2,79
CÓD. PROD. CÓD. ANP DESCRIÇÃO DO PRODUTO/SERVIÇO PLACA: UDA0G20 KM: 63437 MOTORISTA: CARLOS`;
teste('DANFE real W L Visani (sem "posto" no nome, com COD ANP) -> posto', textoIndicaPostoDeCombustivel(danfeVisaniReal), true);
// ...mas nota de peças que cita diesel SEM marca de posto/ANP continua entrando
teste(
  'peca com "filtro diesel" sem marca de posto -> NAO e posto',
  textoIndicaPostoDeCombustivel('PRATAO COMERCIO DE PECAS LTDA\nFILTRO DIESEL MOTOR MB'),
  false,
);

// CARGA TRANSPORTADA em PDF — recorte REAL do DANFE da JBS de R$ 298 mil que
// foi parar na fila do gestor: destinatário SEARA (cliente), Barbieri só no
// quadro do transportador.
const danfeJbsCargaReal = `SEARA ALIMENTOS LTDA OSASCO INDUSTRIAL ANHANGUERA 06276190 SP
AV DAS COMUNICACOES - 333 02.914.460/0281-60 CÁLCULO DO IMPOSTO TRANSPORTADOR/VOLUMES TRANSPORTADOS
298.854,17 BARBIERI TRANSPORTES SA ROD BR 163364 MT SN VARZEA GRANDE MT 07.063.949/0008-56 139083600
FATURA DESTINATÁRIO / REMETENTE DESCRIÇÃO DO PRODUTO / SERVIÇO CÓDIGO UND COM QTDE COM NCM/SH
NATUREZA DA OPERAÇÃO VENDA PROD DO ESTABELEC 02.916.265/0047-42 JBS SA RECORTE BOV CONG`;
teste(
  'DANFE real da JBS (Barbieri so transportadora) -> carga',
  pdfIndicaCargaTransportada(danfeJbsCargaReal, '02916265004742', { cnpjValido: normalizarCnpjValido }),
  true,
);
// COMPRA de verdade (recorte real do Posto 44): nosso CNPJ/nome logo depois
// do marcador de destinatário -> NUNCA acusa carga.
const danfeCompraReal = `RECEBEMOS DE POSTO 44 INTERNACIONAL COMERCIO DE COMBUSTIVEIS LTDA OS PRODUTOS
DEST/REME: BARBIERI TRANSPORTES SA VALOR TOTAL: 1.892,03
DESTINATÁRIO / REMETENTE NOME/RAZÃO SOCIAL: BARBIERI TRANSPORTES SA CNPJ/CPF: 07.063.949/0011-51`;
teste(
  'DANFE de compra (Barbieri no destinatario) -> NAO e carga',
  pdfIndicaCargaTransportada(danfeCompraReal, '41876743000107', { cnpjValido: normalizarCnpjValido }),
  false,
);
// Canhoto com "DE ST/REME:" (espaço no meio, emissor real) também confirma compra
const canhotoEspacado = `DE ST/REME: BARBIERI TRANSPORTES S/A VALOR TOTAL: 393,15
DESTINATÁRIO / REMETENTE NOME/RAZÃO SOCIAL: BARBIERI TRANSPORTES S/A CNPJ/CPF: 07.063.949/0002-60`;
teste(
  'canhoto "DE ST/REME" -> NAO e carga',
  pdfIndicaCargaTransportada(canhotoEspacado, '06012414000460', { cnpjValido: normalizarCnpjValido }),
  false,
);
// NFS-e / fatura (sem marcador de destinatário de DANFE) -> a regra não opina
teste(
  'NFS-e sem marcador -> NAO e carga',
  pdfIndicaCargaTransportada('NOTA FISCAL DE SERVICO ELETRONICA PRESTADOR X TOMADOR BARBIERI 07.063.949/0001-80', null, { cnpjValido: normalizarCnpjValido }),
  false,
);
// Sem TERCEIRO CNPJ (só emitente + nós, e nós LONGE do marcador) -> na
// dúvida, NAO acusa — falso negativo é preferível a derrubar compra legítima.
teste(
  'sem terceiro CNPJ -> NAO e carga',
  pdfIndicaCargaTransportada(
    `DESTINATÁRIO / REMETENTE DESCRIÇÃO DO PRODUTO ${'X '.repeat(200)} 07.063.949/0008-56 e o emitente 02.916.265/0047-42`,
    '02916265004742',
    { cnpjValido: normalizarCnpjValido },
  ),
  false,
);

console.log(`
Filtro NF-e: ${passou} passaram, ${falhou} falharam.`);
if (falhou > 0) process.exit(1);
