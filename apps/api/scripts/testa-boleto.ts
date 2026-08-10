// Testes do leitor de boleto (lib/boleto.ts) — decodificação determinística
// da linha digitável. Rodar: node --experimental-strip-types scripts/testa-boleto.ts
import {
  modulo10,
  modulo11Barra,
  dataDoFator,
  lerLinhaDigitavel,
  cnpjsBeneficiario,
  vencimentoDoTexto,
  numerosCandidatos,
  valorExplicaNota,
  combinacoesQueSomam,
} from '../src/lib/boleto.ts';

let passou = 0;
let falhou = 0;
function ok(cond: boolean, nome: string) {
  if (cond) {
    passou++;
    console.log(`ok - ${nome}`);
  } else {
    falhou++;
    console.error(`FALHOU - ${nome}`);
  }
}

// ---- módulo 10 (casos conferidos à mão: pesos 2,1,2,1… da direita) ----
ok(modulo10('9') === 1, 'mod10("9") = 1 (9*2=18→9, dv 10-9)');
ok(modulo10('1') === 8, 'mod10("1") = 8');
ok(modulo10('12') === 5, 'mod10("12") = 5');
ok(modulo10('0') === 0, 'mod10("0") = 0 (resto 0 → dv 0)');

// ---- fator de vencimento (hoje fixo em 29/07/2026 pros testes) ----
const HOJE = new Date('2026-07-29T12:00:00Z');
// base nova: 22/02/2025 = fator 1000 → 1529 = +529 dias = 05/08/2026
ok(dataDoFator(1529, HOJE) === '2026-08-05', 'fator 1529 (base nova) = 05/08/2026');
ok(dataDoFator(1000, HOJE) === '2025-02-22', 'fator 1000 = 22/02/2025 (início da base nova)');
ok(dataDoFator(0, HOJE) === null, 'fator 0000 = sem vencimento');
// fator que não cai em janela plausível em nenhuma base → null
ok(dataDoFator(9000, HOJE) === null, 'fator implausível nas duas bases → null');

// ---- monta uma linha digitável bancária VÁLIDA (DVs pelo próprio mod10,
// que foi validado à mão acima) ----
function linhaBancaria(fator: string, valorCentavos: number): string {
  const c1 = '001912345';
  const c2 = '1234567890';
  const c3 = '0987654321';
  const valor = String(valorCentavos).padStart(10, '0');
  // DV geral (módulo 11) sobre o código de barras SEM a posição do próprio DV:
  // banco+moeda + fator + valor + livre1 + livre2 + livre3
  const semDv = c1.slice(0, 4) + fator + valor + c1.slice(4, 9) + c2 + c3;
  const dvGeral = String(modulo11Barra(semDv));
  return (
    c1 + String(modulo10(c1)) +
    c2 + String(modulo10(c2)) +
    c3 + String(modulo10(c3)) +
    dvGeral +
    fator + valor
  );
}

const linhaOk = linhaBancaria('1529', 184045);
ok(linhaOk.length === 47, 'linha montada tem 47 dígitos');

const lido = lerLinhaDigitavel(`Pague até o vencimento\n${linhaOk}\nBanco do Brasil`, HOJE);
ok(lido !== null, 'linha válida é encontrada no texto');
ok(lido?.valor === 184045, 'valor = 184045 centavos (R$ 1.840,45)');
ok(lido?.vencimento === '2026-08-05', 'vencimento decodificado do fator');
ok(lido?.tipo === 'bancario', 'tipo bancário');

// com pontos e espaços no meio (como o PDF imprime)
const formatada = `${linhaOk.slice(0, 5)}.${linhaOk.slice(5, 10)} ${linhaOk.slice(10, 15)}.${linhaOk.slice(15, 21)} ${linhaOk.slice(21, 26)}.${linhaOk.slice(26, 32)} ${linhaOk.slice(32, 33)} ${linhaOk.slice(33)}`;
const lido2 = lerLinhaDigitavel(`Linha digitável: ${formatada}`, HOJE);
ok(lido2?.valor === 184045, 'linha com pontos/espaços também decodifica');

// DV errado → não aceita (evita casar lixo numérico)
const linhaQuebrada = linhaOk.slice(0, 9) + String((Number(linhaOk[9]) + 1) % 10) + linhaOk.slice(10);
ok(lerLinhaDigitavel(linhaQuebrada, HOJE) === null, 'DV de campo errado → rejeita');

// texto sem linha nenhuma
ok(lerLinhaDigitavel('DANFE documento auxiliar 1234 5678', HOJE) === null, 'texto sem linha → null');

// ---- DV GERAL (módulo 11) — a trava contra o DANFE lido como boleto (29/07) ----
// A reconstrução do código de barras segue o layout FEBRABAN (banco+moeda,
// DV geral, fator+valor, 3 campos livres), então o gerador sintético produz
// uma linha que decodifica corretamente.
const comDvGeral = linhaBancaria('1529', 102400);
ok(lerLinhaDigitavel(comDvGeral, HOJE)?.valor === 102400, 'linha com DV geral válido decodifica');

// mesma linha com os 3 DVs de campo certos mas DV GERAL (pos 32) trocado → rejeita
const dvGeralErrado =
  comDvGeral.slice(0, 32) + String((Number(comDvGeral[32]) + 1) % 10) + comDvGeral.slice(33);
ok(lerLinhaDigitavel(dvGeralErrado, HOJE) === null, 'DV geral errado → rejeita (mata o falso-positivo)');

// "sopa" de números de um DANFE (chave de acesso + protocolo + valores) NÃO
// pode virar boleto — foi o bug do R$ 4.425.501,00.
const danfeSoup =
  'CHAVE DE ACESSO 3526 0712 3456 7800 0199 5500 1000 0004 1395 1123 4567 89 ' +
  'PROTOCOLO 135260001234567 VALOR TOTAL 4.139,51 0442550100 99887766554433221100';
ok(lerLinhaDigitavel(danfeSoup, HOJE) === null, 'sopa de números do DANFE não vira boleto');

// ---- arrecadação (48, começa com 8) ----
function linhaArrecadacao(valorCentavos: number): string {
  const valor = String(valorCentavos).padStart(11, '0');
  const barras = ('826' + '0' + valor + '0'.repeat(44 - 4 - 11)).slice(0, 44);
  let linha = '';
  for (let b = 0; b < 4; b++) {
    const bloco = barras.slice(b * 11, b * 11 + 11);
    linha += bloco + String(modulo10(bloco));
  }
  return linha;
}
const arr = lerLinhaDigitavel(linhaArrecadacao(55000), HOJE);
ok(arr?.tipo === 'arrecadacao' && arr.valor === 55000, 'arrecadação 48 dígitos decodifica o valor');

// ---- CNPJ do beneficiário ----
const textoCnpj = 'Beneficiário: ARALDI TRUCK 04.849.745/0001-80 Pagador BARBIERI 07.063.949/0002-60';
const cnpjs = cnpjsBeneficiario(textoCnpj);
ok(cnpjs.length === 1 && cnpjs[0] === '04849745000180', 'CNPJ da Barbieri excluído, beneficiário fica');

// CNPJ com DV inválido (ou pedaço da linha digitável) NÃO vira beneficiário
const textoArmadilha = `Linha: ${linhaOk} Beneficiário CNPJ 22.333.444/0001-55 e válido 22.333.444/0001-81`;
const cnpjs2 = cnpjsBeneficiario(textoArmadilha);
ok(
  cnpjs2.length === 1 && cnpjs2[0] === '22333444000181',
  'DV inválido e pedaço da linha digitável são rejeitados (pego no e2e)'
);

// ---- lista branca do pagador (29/07) ----
import { ehPagadorBarbieri } from '../src/lib/boleto.ts';
ok(ehPagadorBarbieri('Pagador: BARBIERI TRANSPORTES LTDA'), 'nome BARBIERI prova o pagador');
ok(ehPagadorBarbieri('Sacado: BLUE TRANSPORTES'), 'nome BLUE TRANSPORTES prova');
ok(ehPagadorBarbieri('Pagador CNPJ 07.063.949/0002-60'), 'CNPJ da raiz prova (pontuado)');
ok(ehPagadorBarbieri('pagador 07063949000260'), 'CNPJ da raiz prova (liso)');
ok(!ehPagadorBarbieri('Pagador: OUTRA EMPRESA LTDA CNPJ 11.222.333/0001-81'), 'sem Barbieri → falha');

// ---- vencimento por texto (fallback da arrecadação) ----
ok(vencimentoDoTexto('Vencimento: 05/08/2026') === '2026-08-05', 'vencimento dd/mm/aaaa no texto');
ok(vencimentoDoTexto('sem data aqui') === null, 'texto sem vencimento → null');
ok(vencimentoDoTexto('Vencimento: 99/99/2026') === null, 'data inválida → null');

// ---- 2º estágio de casamento (caso REAL do 1º email de produção) ----
const nums = numerosCandidatos([
  "ENC: NF-e '000135953' - 'PERIM ITUPEVA'",
  'bl-135953-1-18-06-2026-13-38-14.pdf',
]);
ok(nums.includes('135953'), 'número da nota extraído do assunto/arquivo (zeros à esquerda caem)');
ok(!nums.includes('06'), 'pedaço curto de data não vira candidato');

ok(valorExplicaNota(290124, 290124) === 'exato', 'valor igual = exato');
ok(valorExplicaNota(96708, 290124) === 'parcela', 'R$ 967,08 = R$ 2.901,24 ÷ 3 → parcela (caso PERIM)');
ok(valorExplicaNota(96709, 290124) === null, '1 centavo de diferença → NÃO explica (sem tolerância)');
ok(valorExplicaNota(100, 290124) === null, 'divisor com N>24 → coincidência, não parcela');
ok(valorExplicaNota(96708, null) === null, 'nota sem valor → null');

// ---- Fase 6: links de fatura no corpo do email (06/08) ----
import { extrairLinksUteis, dominioDoLink } from '../src/lib/links-email.ts';
const corpoFatura = `Prezado cliente, sua fatura ENERGISA está disponível.
Acesse: https://portal.energisa.com.br/fatura/2facil?doc=123456
<img src="https://tracking.mailer.com/pixel.png">
Siga-nos no https://facebook.com/energisa e https://instagram.com/energisa
Para descadastrar clique em https://mailer.com/unsubscribe?id=99`;
const linksFat = extrairLinksUteis(corpoFatura);
ok(linksFat[0] === 'https://portal.energisa.com.br/fatura/2facil?doc=123456', 'o link da FATURA vem primeiro');
ok(!linksFat.some((l) => l.includes('facebook') || l.includes('instagram')), 'rede social fora');
ok(!linksFat.some((l) => l.includes('pixel.png')), 'imagem/rastreador fora');
ok(!linksFat.some((l) => l.includes('unsubscribe')), 'link de descadastro fora');
ok(extrairLinksUteis('') .length === 0, 'corpo vazio → nenhum link');
ok(extrairLinksUteis('sem link nenhum aqui').length === 0, 'texto sem link → nenhum');
ok(extrairLinksUteis(corpoFatura + '\n' + corpoFatura).length === linksFat.length, 'link repetido não duplica');
ok(
  extrairLinksUteis('veja em https://portal.x.com.br/fatura, obrigado')[0] === 'https://portal.x.com.br/fatura',
  'pontuação colada no fim do link é removida'
);
ok(dominioDoLink('https://www.portal.energisa.com.br/x?a=1') === 'portal.energisa.com.br', 'domínio sem www');
ok(dominioDoLink('nao-e-url') === 'link', 'não-URL vira rótulo neutro');

// ---- Fase 6 fatia 2: SEGURANÇA do "servidor segue link" (anti-SSRF) ----
import { urlSegura, acharPdfNoHtml, baixarDocumentoDoLink } from '../src/lib/links-email.ts';
ok(urlSegura('https://portal.energisa.com.br/fatura'), 'https de domínio público passa');
ok(!urlSegura('http://portal.energisa.com.br/fatura'), 'http (sem s) NÃO passa');
ok(!urlSegura('https://localhost/x'), 'localhost NÃO passa');
ok(!urlSegura('https://127.0.0.1/x'), 'IP de loopback NÃO passa');
ok(!urlSegura('https://192.168.0.10/x'), 'IP de rede interna NÃO passa');
ok(!urlSegura('https://169.254.169.254/latest/meta-data'), 'IP de metadados da nuvem NÃO passa');
ok(!urlSegura('https://servidor-interno/x'), 'host sem domínio público NÃO passa');
ok(!urlSegura('file:///c:/senha.txt'), 'file:// NÃO passa');

// achar o PDF dentro da página do portal
const htmlPortal = `<html><body>
 <a href="/logo.png">logo</a>
 <a href="/docs/fatura-8899.pdf?token=abc">Baixar fatura</a>
</body></html>`;
ok(
  acharPdfNoHtml(htmlPortal, 'https://portal.x.com.br/area/') === 'https://portal.x.com.br/docs/fatura-8899.pdf?token=abc',
  'acha o .pdf na página e resolve o caminho relativo'
);
ok(
  acharPdfNoHtml('<a href="/ver?id=9">Baixar boleto</a>', 'https://portal.x.com.br/') === 'https://portal.x.com.br/ver?id=9',
  'acha link de "Baixar boleto" mesmo sem .pdf na URL'
);
ok(acharPdfNoHtml('<p>nada aqui</p>', 'https://x.com.br/') === null, 'página sem link de PDF → null');
ok(
  acharPdfNoHtml('<a href="https://127.0.0.1/x.pdf">baixar</a>', 'https://x.com.br/') === null,
  'PDF apontando pra IP interno é RECUSADO (SSRF)'
);

// download: usa um fetch FALSO (não vai à internet no teste)
{
  const pdfFalso = new TextEncoder().encode('%PDF-1.4 conteudo').buffer;
  const buscar = (async () =>
    new Response(pdfFalso, { headers: { 'content-type': 'application/pdf' } })) as unknown as typeof fetch;
  const r = await baixarDocumentoDoLink('https://portal.x.com.br/f.pdf', buscar);
  ok(r.ok === true, 'content-type PDF + assinatura %PDF → baixa');
}
{
  // servidor mente no content-type: diz PDF mas manda HTML
  const html = new TextEncoder().encode('<html>login</html>').buffer;
  const buscar = (async () =>
    new Response(html, { headers: { 'content-type': 'application/pdf' } })) as unknown as typeof fetch;
  const r = await baixarDocumentoDoLink('https://portal.x.com.br/f.pdf', buscar);
  ok(r.ok === false && r.motivo === 'nao_e_pdf', 'content-type mentiroso é pego pela assinatura');
}
{
  const buscar = (async () => new Response('erro', { status: 403 })) as unknown as typeof fetch;
  const r = await baixarDocumentoDoLink('https://portal.x.com.br/f', buscar);
  ok(r.ok === false && r.motivo === 'http_erro', 'portal que recusa (403) → http_erro');
}
{
  const buscar = (async () => {
    throw new Error('timeout');
  }) as unknown as typeof fetch;
  const r = await baixarDocumentoDoLink('https://portal.x.com.br/f', buscar);
  ok(r.ok === false && r.motivo === 'nao_respondeu', 'site fora do ar → nao_respondeu');
}
{
  const r = await baixarDocumentoDoLink('https://192.168.1.1/f.pdf');
  ok(r.ok === false && r.motivo === 'url_insegura', 'IP interno nem chega a ser buscado');
}

// ---- travas de CONTEÚDO (06/08: o funil passou a aceitar QUALQUER remetente,
//      então é o conteúdo que protege — estes casos viraram a linha de frente) ----
// documento de terceiro que NÃO menciona a Barbieri não vira nota nem boleto
ok(
  !ehPagadorBarbieri('NOTA FISCAL Prestador ACME LTDA Tomador OUTRA EMPRESA SA CNPJ 11.222.333/0001-81'),
  'documento sem Barbieri NÃO passa (trava do funil aberto)'
);
ok(
  ehPagadorBarbieri('Tomador: BARBIERI TRANSPORTES S/A CNPJ 07.063.949/0001-80'),
  'documento COM a Barbieri passa'
);
// CNPJ parecido mas de outra empresa não engana (raiz diferente)
ok(
  !ehPagadorBarbieri('Pagador OUTRA LTDA CNPJ 07.063.940/0001-80'),
  'CNPJ de raiz parecida (07063940) não passa por Barbieri'
);

// ---- guia de tributo (GNRE/DARF etc — o "rateio certo", 04/08) ----
import { identificarGuiaTributo } from '../src/lib/boleto.ts';
ok(
  identificarGuiaTributo('GNRE Guia Nacional de Recolhimento de Tributos Estaduais CONTRIBUINTE BARBIERI 07.063.949/0002-60')?.tipo === 'gnre',
  'GNRE reconhecida (sigla + nome)'
);
ok(
  identificarGuiaTributo('GUIA NACIONAL DE RECOLHIMENTO DE TRIBUTOS ESTADUAIS - ICMS ST')?.tipo === 'gnre',
  'GNRE reconhecida só pelo nome por extenso'
);
ok(
  identificarGuiaTributo('DARF Documento de Arrecadacao de Receitas Federais periodo 07/2026')?.tipo === 'darf',
  'DARF reconhecido'
);
ok(
  identificarGuiaTributo('Documento de Arrecadação do Simples Nacional DAS-MEI')?.tipo === 'das',
  'DAS reconhecido pelo nome por extenso'
);
ok(
  identificarGuiaTributo('Guia da Previdência Social - GPS competência 07/2026')?.tipo === 'gps',
  'GPS reconhecida pelo nome por extenso'
);
ok(
  identificarGuiaTributo('cobrança das mercadorias entregues, GPS do veículo rastreado') === null,
  '"das"/"GPS" soltos em frase comum NÃO viram guia'
);
ok(
  identificarGuiaTributo(`Boleto de cobrança BANCO DO BRASIL beneficiário ARALDI TRUCK ${linhaOk}`) === null,
  'boleto de fornecedor comum não é guia'
);
ok(
  identificarGuiaTributo('DANFE Documento Auxiliar da Nota Fiscal Eletronica') === null,
  'DANFE não é guia'
);
// 10/08 — caso real: GA do Banrisul/RS (ICMS R$ 4.001,63) escapou da lista e
// virou "nota" na fila do gestor. "GUIA DE ARRECADAÇÃO" por extenso pega.
ok(
  identificarGuiaTributo(
    'ESTADO DO RIO GRANDE DO SUL SECRETARIA DA FAZENDA GUIA DE ARRECADAÇÃO - GA CONTRIBUINTE BARBIERI TRANSPS S/A'
  )?.tipo === 'dae',
  'GUIA DE ARRECADAÇÃO por extenso (GA do RS) é guia'
);
ok(
  identificarGuiaTributo('Guia de Arrecadacao Estadual - pagamento ate 21/08')?.tipo === 'dae',
  'guia de arrecadacao sem acento também pega'
);
// ---- combinações que somam (boleto pra NFE + NFS-e — 30/07) ----
const c1v = combinacoesQueSomam([100, 250, 350], 350 + 100);
ok(c1v.length === 1, 'soma única: 100+350=450 acha 1 combinação');
ok(
  c1v[0].slice().sort().join(',') === '0,2',
  'a combinação aponta os índices certos (100 e 350)'
);
// duas combinações possíveis (200+300 e 500... não: [200,300,500], alvo 500 →
// {200+300} e... 500 sozinho NÃO conta (mínimo 2 itens); então única.
ok(combinacoesQueSomam([200, 300, 500], 500).length === 1, 'item único não conta (mínimo 2 notas)');
// ambíguo de verdade: 100+400 e 200+300 somam 500 → 2 combinações → não casa
ok(combinacoesQueSomam([100, 400, 200, 300], 500).length === 2, 'duas combinações = ambíguo (2)');
// nenhum subconjunto soma
ok(combinacoesQueSomam([100, 200], 999).length === 0, 'sem combinação → vazio');
// valor igual ao alvo sozinho não vira combinação de 1
ok(combinacoesQueSomam([500, 9], 500).length === 0, 'valor igual ao alvo sozinho não casa (é o 1º estágio)');
// maxTam: 5 notas de 100 somam 500 mas o teto é 4 → não acha
ok(combinacoesQueSomam([100, 100, 100, 100, 100], 500).length === 0, 'mais de 4 notas não entra (teto)');
// 4 notas exatas dentro do teto
ok(combinacoesQueSomam([100, 100, 100, 200], 500).length === 1, '4 notas dentro do teto casam');
// caso NORS hipotético: NFE 993494 + NFS-e 150000 num boleto de 1143494
ok(
  combinacoesQueSomam([993494, 150000, 21900], 1143494).length === 1,
  'NFE + NFS-e do mesmo fornecedor somando o boleto → casa'
);

console.log(`\n${passou} passou / ${falhou} falhou`);
if (falhou > 0) process.exit(1);
