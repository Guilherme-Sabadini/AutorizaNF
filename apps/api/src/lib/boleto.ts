// ---------------------------------------------------------------------------
// LEITOR DE BOLETO (29/07/2026) — 100% determinístico, sem IA.
//
// A linha digitável de um boleto bancário (47 dígitos) carrega o VALOR e o
// VENCIMENTO codificados dentro dela, com dígitos verificadores — dá pra ler
// por regra, com a mesma confiabilidade da chave de acesso da NF-e:
//
//   AAABC.CCCCX DDDDD.DDDDDY EEEEE.EEEEEZ K UUUUVVVVVVVVVV
//   └── 3 campos com DV módulo-10 ──┘   DV  fator  valor(10)
//
//   - fator de vencimento: dias desde 07/10/1997; a série estourou em
//     21/02/2026 (fator 9999) e RECOMEÇOU em 1000 = 22/02/2025 (regra
//     oficial FEBRABAN) — o decodificador testa as duas bases e fica com a
//     data plausível (janela [hoje-2 anos, hoje+10 anos]).
//   - valor: os 10 últimos dígitos JÁ SÃO os centavos (inteiro, regra da casa).
//
// Boleto de arrecadação/convênio (48 dígitos começando com 8 — água, luz,
// tributo) tem valor nas posições 5–15; o vencimento não é padronizado na
// linha, então cai no regex de data do texto.
//
// O CNPJ do BENEFICIÁRIO vem do texto do PDF: qualquer CNPJ que não seja da
// raiz da Barbieri (mesmo truque da DANFSe, ver parser-pdf.ts).
// ---------------------------------------------------------------------------

// COM extensão — o Node com strip-types não resolve sem ela (lição do
// testa-avisos, 08/07); o esbuild do wrangler aceita os dois jeitos.
import { normalizarCnpjValido } from './cnpj.ts';

/** Raiz do CNPJ da Barbieri — CNPJ do texto com esta raiz é o PAGADOR, não o
 *  beneficiário (mesma constante de parser-pdf.ts). */
const CNPJ_RAIZ_BARBIERI = '07063949';

export type BoletoLido = {
  /** centavos, inteiro */
  valor: number;
  /** AAAA-MM-DD ou null (fator 0000 = sem vencimento na linha) */
  vencimento: string | null;
  /** 'bancario' (47) ou 'arrecadacao' (48) */
  tipo: 'bancario' | 'arrecadacao';
  linha_digitavel: string;
};

/** Módulo 10 FEBRABAN (dígitos da direita pra esquerda, pesos 2,1,2,1…). */
export function modulo10(digitos: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = digitos.length - 1; i >= 0; i--) {
    let p = Number(digitos[i]) * peso;
    if (p > 9) p = Math.floor(p / 10) + (p % 10);
    soma += p;
    peso = peso === 2 ? 1 : 2;
  }
  const resto = soma % 10;
  return resto === 0 ? 0 : 10 - resto;
}

/** Módulo 11 do CÓDIGO DE BARRAS (DV geral do boleto) — pesos 2..9 ciclando da
 *  direita pra esquerda; resto 0/10/11 → DV 1. É a trava forte: um amontoado de
 *  dígitos que passa nos 3 DVs de campo por acaso NÃO passa neste checksum de
 *  43 dígitos (foi o que faltava e deixou um DANFE virar "boleto" — 29/07). */
export function modulo11Barra(digitos: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = digitos.length - 1; i >= 0; i--) {
    soma += Number(digitos[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const dv = 11 - (soma % 11);
  return dv === 0 || dv === 10 || dv === 11 ? 1 : dv;
}

function somarDiasYmd(baseYmd: string, dias: number): string {
  const [a, m, d] = baseYmd.split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d + dias));
  return dt.toISOString().slice(0, 10);
}

/** Fator de vencimento → data. Testa a base antiga (07/10/1997) e a nova
 *  (22/02/2025, fator 1000) e devolve a que cai numa janela plausível. */
export function dataDoFator(fator: number, hoje: Date = new Date()): string | null {
  if (!Number.isInteger(fator) || fator <= 0) return null;
  const candidatas: string[] = [];
  if (fator >= 1000) {
    candidatas.push(somarDiasYmd('2025-02-22', fator - 1000)); // base nova primeiro (estamos em 2026)
  }
  candidatas.push(somarDiasYmd('1997-10-07', fator));
  const min = new Date(hoje.getTime() - 2 * 365 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const max = new Date(hoje.getTime() + 10 * 365 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  for (const c of candidatas) {
    if (c >= min && c <= max) return c;
  }
  return null;
}

/** Acha e decodifica a PRIMEIRA linha digitável válida no texto. */
/**
 * Teto de plausibilidade do valor de UM boleto/guia: R$ 1.000.000,00.
 *
 * Não é chute — é medição em produção (06/08/2026). Entre os boletos que
 * CASARAM com uma nota (ou seja, valor conferido contra o documento), o maior
 * era **R$ 4.981,23** e a média R$ 912,52. Já entre os NÃO casados apareciam
 * valores de até **R$ 946.480.300,14**, média de R$ 63 milhões: são leituras
 * falsas, em que um pedaço qualquer de número virou "linha digitável" e os 10
 * últimos dígitos viraram "valor".
 *
 * Um valor acima do teto não é rejeitado em silêncio — o boleto simplesmente
 * não é dado por LIDO, e cai na fila pra conferência humana com o arquivo à
 * mão. Melhor dizer "não consegui ler" do que informar R$ 946 milhões.
 */
export const VALOR_MAXIMO_PLAUSIVEL = 100_000_000; // centavos

/** O valor lido faz sentido pra um boleto/guia único? */
export function valorPlausivel(centavos: number | null | undefined): boolean {
  return typeof centavos === 'number' && centavos > 0 && centavos <= VALOR_MAXIMO_PLAUSIVEL;
}

export function lerLinhaDigitavel(texto: string, hoje: Date = new Date()): BoletoLido | null {
  // Varre janelas de dígitos tolerando pontos/espaços/quebras entre grupos.
  const candidatos = texto.match(/[\d][\d .\-\n\r]{40,80}[\d]/g) ?? [];
  for (const bruto of candidatos) {
    const d = bruto.replace(/\D/g, '');
    // dentro da janela pode haver 47/48 dígitos exatos ou colados a outros
    // números — testa cada recorte possível
    for (const tam of [47, 48]) {
      for (let i = 0; i + tam <= d.length; i++) {
        const lin = d.slice(i, i + tam);
        const lido = tam === 47 ? decodificarBancario(lin, hoje) : decodificarArrecadacao(lin);
        // Valor fora da faixa plausível = a "linha" era coincidência de
        // números soltos. Segue procurando em vez de dar por lido.
        if (lido && valorPlausivel(lido.valor)) return lido;
      }
    }
  }
  return null;
}

function decodificarBancario(lin: string, hoje: Date): BoletoLido | null {
  if (lin.length !== 47) return null;
  // Campos: 1 = pos 0..9 (9 dígitos + DV), 2 = 10..20 (10+DV), 3 = 21..31 (10+DV)
  const c1 = lin.slice(0, 10);
  const c2 = lin.slice(10, 21);
  const c3 = lin.slice(21, 32);
  if (modulo10(c1.slice(0, 9)) !== Number(c1[9])) return null;
  if (modulo10(c2.slice(0, 10)) !== Number(c2[10])) return null;
  if (modulo10(c3.slice(0, 10)) !== Number(c3[10])) return null;

  // DV GERAL (módulo 11 do código de barras). Reconstrói as 44 posições do
  // código de barras a partir da linha digitável e confere o DV da posição 5.
  // Sem isso, um pedaço de 44+ dígitos de um DANFE passava nos 3 DVs de campo
  // por coincidência e virava um "boleto" de valor absurdo.
  const barras =
    lin.slice(0, 4) + //   banco (3) + moeda (1)
    lin[32] + //           DV geral
    lin.slice(33, 47) + // fator (4) + valor (10)
    lin.slice(4, 9) + //   campo livre 1
    lin.slice(10, 20) + // campo livre 2
    lin.slice(21, 31); //  campo livre 3
  const dvGeral = Number(barras[4]);
  if (modulo11Barra(barras.slice(0, 4) + barras.slice(5)) !== dvGeral) return null;

  const fator = Number(lin.slice(33, 37));
  const valor = Number(lin.slice(37, 47)); // 10 dígitos = centavos, inteiro
  if (!Number.isFinite(valor) || valor <= 0) return null; // boleto sem valor na linha: raro, ignora

  return {
    valor,
    vencimento: dataDoFator(fator, hoje),
    tipo: 'bancario',
    linha_digitavel: lin,
  };
}

function decodificarArrecadacao(lin: string): BoletoLido | null {
  if (lin.length !== 48 || lin[0] !== '8') return null;
  // 4 blocos de 12 (11 + DV módulo 10 ou 11 conforme o identificador de valor;
  // validamos o caso comum módulo 10: identificador 6 ou 8).
  const idValor = lin[2];
  if (idValor === '6' || idValor === '8') {
    for (let b = 0; b < 4; b++) {
      const bloco = lin.slice(b * 12, b * 12 + 12);
      if (modulo10(bloco.slice(0, 11)) !== Number(bloco[11])) return null;
    }
  }
  // Valor: posições 5..15 do código SEM os DVs de bloco. Reconstrói o código
  // de barras (44) removendo o 12º dígito de cada bloco.
  const barras = [0, 1, 2, 3].map((b) => lin.slice(b * 12, b * 12 + 11)).join('');
  const valor = Number(barras.slice(4, 15));
  if (!Number.isFinite(valor) || valor <= 0) return null;
  return { valor, vencimento: null, tipo: 'arrecadacao', linha_digitavel: lin };
}

export type GuiaTributo = {
  /** identificador curto do tipo (vira o sufixo do resultado 'guia:<tipo>') */
  tipo: 'gnre' | 'darf' | 'das' | 'gps' | 'fgts' | 'dae' | 'gare';
  /** nome por extenso pra tela/aviso */
  rotulo: string;
};

/**
 * Guia de TRIBUTO não é boleto de fornecedor (04/08/2026 — o "rateio certo"
 * da área Boletos). GNRE/DARF etc. têm código de barras de ARRECADAÇÃO e o
 * CNPJ da Barbieri impresso (como contribuinte) — sem esta checagem, entravam
 * no casamento de boleto: passavam na lista branca do pagador, podiam casar
 * com nota por número/chave e sujavam o balde de pendências. Detecção por
 * TEXTO PADRONIZADO do layout (determinística, sem IA); nomes por extenso
 * têm prioridade e a sigla solta só vale quando é inconfundível (GNRE, DARF,
 * GARE — "DAS"/"GPS"/"DAE" soltos são palavras comuns demais).
 */
export function identificarGuiaTributo(texto: string): GuiaTributo | null {
  if (/GNRE|GUIA\s+NACIONAL\s+DE\s+RECOLHIMENTO/i.test(texto)) {
    return { tipo: 'gnre', rotulo: 'GNRE (tributo estadual)' };
  }
  if (/DOCUMENTO\s+DE\s+ARRECADA[ÇC][ÃA]O\s+DE\s+RECEITAS\s+FEDERAIS|\bDARF\b/i.test(texto)) {
    return { tipo: 'darf', rotulo: 'DARF (tributo federal)' };
  }
  if (/DOCUMENTO\s+DE\s+ARRECADA[ÇC][ÃA]O\s+DO\s+SIMPLES\s+NACIONAL/i.test(texto)) {
    return { tipo: 'das', rotulo: 'DAS (Simples Nacional)' };
  }
  if (/GUIA\s+DA\s+PREVID[ÊE]NCIA\s+SOCIAL/i.test(texto)) {
    return { tipo: 'gps', rotulo: 'GPS (Previdência)' };
  }
  if (/GUIA\s+DE\s+RECOLHIMENTO\s+DO\s+FGTS|\bGRF\b.*\bFGTS\b|\bFGTS\b.*\bGRF\b/is.test(texto)) {
    return { tipo: 'fgts', rotulo: 'FGTS (GRF)' };
  }
  if (/DOCUMENTO\s+DE\s+ARRECADA[ÇC][ÃA]O\s+ESTADUAL/i.test(texto)) {
    return { tipo: 'dae', rotulo: 'DAE (tributo estadual)' };
  }
  if (/\bGARE\b/i.test(texto)) {
    return { tipo: 'gare', rotulo: 'GARE (tributo de SP)' };
  }
  // "GUIA DE ARRECADAÇÃO" por extenso (10/08 — caso real: GA do Banrisul/RS,
  // ICMS de R$ 4.001,63, que escapou da lista e virou "nota" na fila do
  // gestor). Por extenso é inconfundível — nenhuma NF usa esse título.
  if (/GUIA\s+DE\s+ARRECADA[ÇC][ÃA]O/i.test(texto)) {
    return { tipo: 'dae', rotulo: 'Guia de arrecadação estadual' };
  }
  return null;
}

/**
 * O boleto é PRA Barbieri/Blue pagar? (filtro de lista branca, 29/07 —
 * decisão do Guilherme: "nada que não seja boleto para a Barbieri deve
 * entrar"). Prova aceita: CNPJ da raiz do grupo impresso no PDF (como
 * pagador/sacado) OU o nome escrito (BARBIERI / BLUE TRANSPORTES).
 */
export function ehPagadorBarbieri(texto: string): boolean {
  // CNPJ da raiz em qualquer grafia (pontuado ou liso)
  const cnpjs = texto.match(/(?<!\d)\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)/g) ?? [];
  for (const bruto of cnpjs) {
    if (bruto.replace(/\D/g, '').startsWith(CNPJ_RAIZ_BARBIERI)) return true;
  }
  return /BARBIERI|BLUE\s*TRANSPORTES/i.test(texto);
}

/** CNPJs candidatos a BENEFICIÁRIO no texto (fora a raiz da Barbieri).
 *  Fronteira de dígito + DÍGITO VERIFICADOR obrigatório: sem isso, um pedaço
 *  de 14 dígitos da própria linha digitável virava "CNPJ" (pego no e2e). */
export function cnpjsBeneficiario(texto: string): string[] {
  const achados = texto.match(/(?<!\d)\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)/g) ?? [];
  const unicos = new Set<string>();
  for (const bruto of achados) {
    const c = normalizarCnpjValido(bruto);
    if (c && !c.startsWith(CNPJ_RAIZ_BARBIERI)) unicos.add(c);
  }
  return [...unicos];
}

/**
 * Números candidatos a "número da nota" — extraídos do ASSUNTO do email, do
 * NOME DO ARQUIVO e do texto do boleto (o 1º email real de produção provou
 * que o número está sempre por perto: "NF-e '000135953'" no assunto,
 * "bl-135953-1-..." no arquivo). Zeros à esquerda caem (a nota grava sem).
 */
export function numerosCandidatos(textos: (string | null | undefined)[]): string[] {
  const unicos = new Set<string>();
  for (const t of textos) {
    if (!t) continue;
    for (const bruto of t.match(/\d{4,12}/g) ?? []) {
      const semZeros = bruto.replace(/^0+/, '');
      if (semZeros.length >= 2) unicos.add(semZeros);
    }
  }
  return [...unicos].slice(0, 30);
}

/**
 * O valor do boleto "explica" o valor da nota? 'exato' quando é igual;
 * 'parcela' quando divide em N parcelas idênticas (2..24) — caso real do 1º
 * email de produção: boleto R$ 967,08 = nota R$ 2.901,24 ÷ 3. Centavos
 * inteiros, divisão exata, sem tolerância — coincidência não passa.
 */
export function valorExplicaNota(
  boletoCentavos: number,
  notaCentavos: number | null
): 'exato' | 'parcela' | null {
  if (notaCentavos === null || boletoCentavos <= 0) return null;
  if (boletoCentavos === notaCentavos) return 'exato';
  if (notaCentavos % boletoCentavos === 0) {
    const n = notaCentavos / boletoCentavos;
    if (n >= 2 && n <= 24) return 'parcela';
  }
  return null;
}

/**
 * Combinações de 2..maxTam valores que somam EXATAMENTE o alvo (centavos
 * inteiros, sem tolerância) — o caso "um boleto pra NFE + NFS do mesmo
 * fornecedor". Devolve os ÍNDICES de cada combinação; para de procurar ao
 * achar `maxCombos` (só precisamos saber se a solução é ÚNICA — 2+ = ambíguo,
 * o sistema não chuta). Busca com poda: valores ordenados, corta o ramo
 * quando a soma passa do alvo.
 */
export function combinacoesQueSomam(
  valores: number[],
  alvo: number,
  maxTam = 4,
  maxCombos = 2
): number[][] {
  const ordem = valores
    .map((v, i) => ({ v, i }))
    .filter((x) => Number.isInteger(x.v) && x.v > 0 && x.v < alvo)
    .sort((a, b) => a.v - b.v);
  const achadas: number[][] = [];
  const atual: number[] = [];

  function busca(inicio: number, soma: number) {
    if (achadas.length >= maxCombos) return;
    for (let k = inicio; k < ordem.length; k++) {
      const nova = soma + ordem[k].v;
      if (nova > alvo) return; // ordenado: os próximos só crescem
      atual.push(ordem[k].i);
      if (nova === alvo) {
        if (atual.length >= 2) achadas.push([...atual]);
      } else if (atual.length < maxTam) {
        busca(k + 1, nova);
      }
      atual.pop();
      if (achadas.length >= maxCombos) return;
    }
  }

  busca(0, 0);
  return achadas;
}

/** Data "vencimento dd/mm/aaaa" solta no texto (fallback da arrecadação). */
export function vencimentoDoTexto(texto: string): string | null {
  const m = texto.match(/venc[a-zç]*\s*[:.]?\s*(\d{2})\/(\d{2})\/(\d{4})/i);
  if (!m) return null;
  const [, d, mes, a] = m;
  const dia = Number(d), mm = Number(mes), ano = Number(a);
  if (mm < 1 || mm > 12 || dia < 1 || dia > 31 || ano < 2020 || ano > 2100) return null;
  return `${a}-${mes}-${d}`;
}
