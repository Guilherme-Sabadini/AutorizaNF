// ---------------------------------------------------------------------------
// DANFSe — cópia fiel do documento auxiliar OFICIAL do portal nacional.
//
// A geometria daqui NÃO foi inventada: veio da leitura de um DANFSe REAL
// baixado do portal (NFS-e 6048, Marabá/PA), extraindo texto com coordenadas,
// as réguas horizontais e as imagens. Por isso os números "quebrados" abaixo —
// são os do documento oficial, e mudá-los desalinha a cópia.
//
//   página A4 595,28 x 841,89 · quadro externo (5,5)-(590,837), traço 1
//   4 colunas: 10,7717 | 152,5039 | 294,2362 | 435,9685 | 577,7008
//   texto começa 3,43 depois da coluna → 14,2 | 155,9 | 297,6 | 439,4
//   rótulo 7pt, valor 8pt, título de seção 8pt — tudo preto, fonte sem serifa
//   (o oficial usa Microsoft Sans Serif + Arial; Helvetica é métricamente par)
//
// O que NÃO dá pra copiar: o brasão da prefeitura (varia por município e não
// vem no XML) e a linha da secretaria municipal. O resto — inclusive a marca
// "NFS-e" do padrão nacional e o QR de consulta — é reproduzido.
// ---------------------------------------------------------------------------

import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import qrcode from 'qrcode-generator';
import type { DanfseDados, ParteDanfse } from './danfse-dados.ts';
import { LOGO_DANFSE_PNG_BASE64 } from './logo-danfse.ts';

const PRETO = rgb(0, 0, 0);
const A4 = { largura: 595.28, altura: 841.89 };

/** Divisas das 4 colunas (as réguas horizontais vão de uma à outra). */
const COL = [10.7717, 152.5039, 294.2362, 435.9685, 577.7008];
/** Onde o texto de cada coluna começa. */
const TX = [14.2, 155.9, 297.6, 439.4];
const CENTRO = 294.24;

const TAM_ROTULO = 7;
const TAM_VALOR = 8;
const TAM_TITULO = 8;
/** rótulo → valor logo abaixo */
const SALTO_VALOR = 8.8;
/** valor → rótulo da linha seguinte */
const SALTO_LINHA = 12.4;
/** régua → primeiro conteúdo do bloco */
const APOS_REGUA = 6.7;
/** entre linhas de texto corrido (descrição do serviço) */
const SALTO_TEXTO = 9.05;

/** URL do QR, igual à do portal (consulta pública pela chave). */
const URL_CONSULTA = 'https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=';

/** O oficial imprime "-" onde não há informação — a cópia faz igual. */
const TRACO = '-';

function dinheiro(centavos: number | null | undefined): string {
  if (centavos === null || centavos === undefined) return TRACO;
  return `R$ ${(centavos / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function data(iso: string | null): string {
  if (!iso) return TRACO;
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

function dataHora(iso: string | null): string {
  if (!iso) return TRACO;
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}:\d{2}))?/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}${m[4] ? ` ${m[4]}` : ''}`;
}

function docFmt(v: string | null): string {
  if (!v) return TRACO;
  const d = v.replace(/\D/g, '');
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  return v;
}

/** Telefone como o portal imprime: (94) 8425-2734. */
function telFmt(v: string | null): string {
  if (!v) return TRACO;
  const d = v.replace(/\D/g, '');
  if (d.length === 11) return d.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3');
  if (d.length === 10) return d.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3');
  return v;
}

function cepFmt(v: string | null): string {
  if (!v) return TRACO;
  const d = v.replace(/\D/g, '');
  return d.length === 8 ? d.replace(/(\d{5})(\d{3})/, '$1-$2') : v;
}

function municipioFmt(p: ParteDanfse): string {
  const partes = [p.municipio, p.uf].filter(Boolean);
  return partes.length > 0 ? partes.join(' - ') : TRACO;
}

/** Texto ou "-": nunca deixa campo em branco, igual ao oficial. */
function ou(v: string | null | undefined): string {
  const t = (v ?? '').trim();
  return t === '' ? TRACO : t;
}

/**
 * pdf-lib com fonte padrão escreve Latin-1 (acento passa, travessão não).
 * Converte a pontuação "bonita" no equivalente ASCII antes de trocar o resto
 * por '?' — senão um travessão vira "?" no meio da frase impressa.
 */
function limpar(t: string): string {
  return t
    .replace(/[‐-―]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, '...')
    .replace(/ /g, ' ')
    .replace(/[^\x00-\xFF]/g, '?');
}

export async function gerarPdfDanfse(d: DanfseDados): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const fonte = await pdf.embedFont(StandardFonts.Helvetica);
  let pagina = pdf.addPage([A4.largura, A4.altura]);

  const escrever = (
    s: string,
    x: number,
    y: number,
    tam = TAM_VALOR,
    max: number | null = null
  ) => {
    let valor = limpar(s);
    if (max) {
      while (valor.length > 1 && fonte.widthOfTextAtSize(valor, tam) > max) valor = valor.slice(0, -1);
    }
    pagina.drawText(valor, { x, y, size: tam, font: fonte, color: PRETO });
  };

  const escreverCentrado = (s: string, centro: number, y: number, tam: number) => {
    const t = limpar(s);
    escrever(t, centro - fonte.widthOfTextAtSize(t, tam) / 2, y, tam);
  };

  /** Régua horizontal de uma divisa de coluna à outra (como no oficial). */
  const regua = (y: number, deCol = 0, ateCol = 4) => {
    pagina.drawLine({
      start: { x: COL[deCol], y },
      end: { x: COL[ateCol], y },
      thickness: 0.5,
      color: PRETO,
    });
  };

  /** Quebra o texto em linhas que cabem na largura dada. */
  const quebrar = (texto: string, tam: number, largura: number): string[] => {
    const linhas: string[] = [];
    for (const paragrafo of limpar(texto).split(/\r?\n/)) {
      let atual = '';
      for (const palavra of paragrafo.split(/\s+/)) {
        const teste = atual ? `${atual} ${palavra}` : palavra;
        if (fonte.widthOfTextAtSize(teste, tam) > largura && atual) {
          linhas.push(atual);
          atual = palavra;
        } else {
          atual = teste;
        }
      }
      if (atual) linhas.push(atual);
    }
    return linhas;
  };

  // Largura útil de cada coluna (o oficial corta o que não cabe e continua na
  // linha de baixo, dentro da própria coluna).
  const largura = (col: number) => COL[col + 1] - TX[col] - 3;

  let y = 0;

  /**
   * Uma linha de campos: até 4 rótulos e seus valores.
   *
   * Detalhe copiado do oficial: um campo NÃO se limita à própria coluna — ele
   * se espalha até a próxima coluna PREENCHIDA da mesma linha. É por isso que
   * "Nome / Nome Empresarial" (coluna 0) usa o espaço da coluna 1 quando ela
   * está vazia, e o nome inteiro do prestador cabe.
   */
  const linhaCampos = (
    campos: ({ rotulo: string; valor: string; maxLinhas?: number } | null)[],
    saltoLinha = SALTO_LINHA
  ) => {
    const larguraDoCampo = (i: number) => {
      let fim = COL[4];
      for (let j = i + 1; j < campos.length; j++) {
        if (campos[j]) {
          fim = COL[j];
          break;
        }
      }
      return fim - TX[i] - 3;
    };

    let extras = 0;
    campos.forEach((c, i) => {
      if (!c) return;
      const larg = larguraDoCampo(i);
      escrever(c.rotulo, TX[i], y, TAM_ROTULO, larg);
      const todas = quebrar(c.valor, TAM_VALOR, larg);
      const teto = c.maxLinhas ?? 1;
      const linhas = todas.slice(0, teto);
      // O oficial corta com reticências quando nem assim cabe.
      if (todas.length > teto && linhas.length > 0) {
        let ultima = linhas[linhas.length - 1];
        while (ultima.length > 1 && fonte.widthOfTextAtSize(ultima + '...', TAM_VALOR) > larg) {
          ultima = ultima.slice(0, -1);
        }
        linhas[linhas.length - 1] = ultima + '...';
      }
      linhas.forEach((l, n) => escrever(l, TX[i], y - SALTO_VALOR - n * SALTO_TEXTO, TAM_VALOR));
      extras = Math.max(extras, linhas.length - 1);
    });
    y -= SALTO_VALOR + extras * SALTO_TEXTO + saltoLinha;
  };

  // ---------------- cabeçalho ----------------
  pagina.drawRectangle({
    x: 5,
    y: 5,
    width: 585,
    height: 832,
    borderColor: PRETO,
    borderWidth: 1,
  });

  const logo = await pdf.embedPng(
    Uint8Array.from(atob(LOGO_DANFSE_PNG_BASE64), (c) => c.charCodeAt(0))
  );
  pagina.drawImage(logo, { x: 14.2, y: 806.8, width: 113.4, height: 22.7 });

  escrever('DANFSe v1.0', 223.3, 819.2, 9);
  escrever('Documento Auxiliar da NFS-e', 189.8, 809, 9);

  // O brasão da prefeitura não é reproduzido (varia por município e não vem no
  // XML); o nome do município, sim.
  if (d.municipioEmissor) {
    escrever('PREFEITURA MUNICIPAL DE', TX[3], 826.1, TAM_VALOR, largura(3));
    escrever(d.municipioEmissor.toUpperCase(), TX[3], 817.1, TAM_VALOR, largura(3));
  }

  regua(800.8, 0, 3);
  regua(800.8, 3, 4);

  // ---------------- identificação ----------------
  escrever('Chave de Acesso da NFS-e', TX[0], 789.8, TAM_ROTULO);
  escrever(ou(d.chave), TX[0], 781, TAM_VALOR);

  y = 768.6;
  linhaCampos([
    { rotulo: 'Número da NFS-e', valor: ou(d.numero) },
    { rotulo: 'Competência da NFS-e', valor: data(d.competencia) },
    { rotulo: 'Data e Hora da emissão da NFS-e', valor: dataHora(d.emissaoNfse) },
    null,
  ]);
  linhaCampos([
    { rotulo: 'Número da DPS', valor: ou(d.numeroDps) },
    { rotulo: 'Série da DPS', valor: ou(d.serieDps) },
    { rotulo: 'Data e Hora da emissão da DPS', valor: dataHora(d.emissaoDps) },
    null,
  ]);

  // QR de consulta pública + a explicação ao lado, como no oficial.
  if (d.chave) {
    const q = qrcode(0, 'M');
    q.addData(URL_CONSULTA + d.chave);
    q.make();
    const n = q.getModuleCount();
    const lado = 50 / n;
    // Desenha FAIXAS contínuas em vez de um quadradinho por módulo: um QR de
    // 41x41 daria ~1700 retângulos e estourava a CPU do Worker quando o
    // backfill processava várias notas na mesma chamada.
    for (let l = 0; l < n; l++) {
      let inicio = -1;
      for (let c = 0; c <= n; c++) {
        const escuro = c < n && q.isDark(l, c);
        if (escuro && inicio < 0) inicio = c;
        if (!escuro && inicio >= 0) {
          pagina.drawRectangle({
            x: 481.8 + inicio * lado,
            y: 746 + 50 - (l + 1) * lado,
            width: (c - inicio) * lado,
            height: lado,
            color: PRETO,
          });
          inicio = -1;
        }
      }
    }
  }
  escrever('A autenticidade desta NFS-e pode ser verificada', TX[3], 738.3, 6);
  escrever('pela leitura deste código QR ou pela consulta da', TX[3], 731.5, 6);
  escrever('chave de acesso no portal nacional da NFS-e', TX[3], 724.7, 6);

  regua(718.98);

  // ---------------- emitente / prestador ----------------
  y = 712.3;
  escrever('EMITENTE DA NFS-e', TX[0], 711.4, TAM_TITULO);
  escrever('Prestador do Serviço', TX[0], 702.3, TAM_TITULO);
  linhaCampos([
    null,
    { rotulo: 'CNPJ / CPF / NIF', valor: docFmt(d.prestador.documento) },
    { rotulo: 'Inscrição Municipal', valor: ou(d.prestador.inscricaoMunicipal) },
    { rotulo: 'Telefone', valor: telFmt(d.prestador.telefone) },
  ], 13.6);
  linhaCampos([
    { rotulo: 'Nome / Nome Empresarial', valor: ou(d.prestador.nome) },
    null,
    { rotulo: 'E-mail', valor: ou(d.prestador.email) },
    null,
  ]);
  linhaCampos([
    { rotulo: 'Endereço', valor: ou(d.prestador.endereco) },
    null,
    { rotulo: 'Município', valor: municipioFmt(d.prestador) },
    { rotulo: 'CEP', valor: cepFmt(d.prestador.cep) },
  ]);
  linhaCampos([
    { rotulo: 'Simples Nacional na Data de Competência', valor: ou(d.simplesNacional) },
    null,
    { rotulo: 'Regime de Apuração Tributária pelo SN', valor: ou(d.regimeApuracaoSN) },
    null,
  ]);

  regua(632.43);

  // ---------------- tomador ----------------
  y = 625.7;
  escrever('TOMADOR DO SERVIÇO', TX[0], 624.8, TAM_TITULO);
  linhaCampos([
    null,
    { rotulo: 'CNPJ / CPF / NIF', valor: docFmt(d.tomador.documento) },
    { rotulo: 'Inscrição Municipal', valor: ou(d.tomador.inscricaoMunicipal) },
    { rotulo: 'Telefone', valor: telFmt(d.tomador.telefone) },
  ]);
  linhaCampos([
    { rotulo: 'Nome / Nome Empresarial', valor: ou(d.tomador.nome) },
    null,
    { rotulo: 'E-mail', valor: ou(d.tomador.email) },
    null,
  ]);
  linhaCampos([
    { rotulo: 'Endereço', valor: ou(d.tomador.endereco) },
    null,
    { rotulo: 'Município', valor: municipioFmt(d.tomador) },
    { rotulo: 'CEP', valor: cepFmt(d.tomador.cep) },
  ]);

  regua(568.24);
  escrever('INTERMEDIÁRIO DO SERVIÇO NÃO IDENTIFICADO NA NFS-e', 178.1, 560.6, TAM_TITULO);
  regua(558.68);

  // ---------------- serviço prestado ----------------
  escrever('SERVIÇO PRESTADO', TX[0], 551.1, TAM_TITULO);
  y = 536.2;
  linhaCampos([
    { rotulo: 'Código de Tributação Nacional', valor: ou(d.servico.codigoTribNacional), maxLinhas: 2 },
    { rotulo: 'Código de Tributação Municipal', valor: ou(d.servico.codigoTribMunicipal), maxLinhas: 2 },
    { rotulo: 'Local da Prestação', valor: ou(d.servico.localPrestacao) },
    { rotulo: 'País da Prestação', valor: ou(d.servico.paisPrestacao) },
  ]);

  escrever('Descrição do Serviço', TX[0], y, TAM_ROTULO);
  y -= SALTO_VALOR;
  for (const linha of quebrar(ou(d.servico.descricao), TAM_VALOR, COL[4] - TX[0] - 3).slice(0, 8)) {
    escrever(linha, TX[0], y, TAM_VALOR);
    y -= SALTO_TEXTO;
  }

  regua(472.81);

  // ---------------- tributação municipal ----------------
  escrever('TRIBUTAÇÃO MUNICIPAL', TX[0], 465.2, TAM_TITULO);
  y = 452.8;
  linhaCampos([
    { rotulo: 'Tributação do ISSQN', valor: ou(d.issqn.tributacao) },
    { rotulo: 'País Resultado da Prestação do Serviço', valor: ou(d.issqn.paisResultado) },
    { rotulo: 'Município de Incidência do ISSQN', valor: ou(d.issqn.municipioIncidencia) },
    { rotulo: 'Regime Especial de Tributação', valor: ou(d.issqn.regimeEspecial) },
  ]);
  linhaCampos([
    { rotulo: 'Tipo de Imunidade', valor: ou(d.issqn.tipoImunidade) },
    { rotulo: 'Suspensão da Exigibilidade do ISSQN', valor: ou(d.issqn.suspensao) },
    { rotulo: 'Número Processo Suspensão', valor: ou(d.issqn.processoSuspensao) },
    { rotulo: 'Benefício Municipal', valor: ou(d.issqn.beneficioMunicipal) },
  ]);
  linhaCampos([
    { rotulo: 'Valor do Serviço', valor: dinheiro(d.issqn.valorServico) },
    { rotulo: 'Desconto Incondicionado', valor: dinheiro(d.issqn.descontoIncondicionado) },
    { rotulo: 'Total Deduções/Reduções', valor: dinheiro(d.issqn.deducoes) },
    { rotulo: 'Cálculo do BM', valor: dinheiro(d.issqn.calculoBM) },
  ]);
  linhaCampos([
    { rotulo: 'BC ISSQN', valor: dinheiro(d.issqn.bc) },
    { rotulo: 'Alíquota Aplicada', valor: ou(d.issqn.aliquota) },
    { rotulo: 'Retenção do ISSQN', valor: ou(d.issqn.retencao) },
    { rotulo: 'ISSQN Apurado', valor: dinheiro(d.issqn.apurado) },
  ]);

  regua(374.08);

  // ---------------- tributação federal ----------------
  escrever('TRIBUTAÇÃO FEDERAL', TX[0], 366.5, TAM_TITULO);
  y = 354.1;
  linhaCampos([
    { rotulo: 'IRRF', valor: dinheiro(d.federal.irrf) },
    { rotulo: 'Contribuição Previdenciária - Retida', valor: dinheiro(d.federal.contribuicaoPrevidenciaria) },
    { rotulo: 'Contribuições Sociais - Retidas', valor: dinheiro(d.federal.contribuicoesSociais) },
    { rotulo: 'Descrição Contrib. Sociais - Retidas', valor: ou(d.federal.descricaoContribSociais) },
  ]);
  linhaCampos([
    { rotulo: 'PIS - Débito Apuração Própria', valor: dinheiro(d.federal.pis) },
    { rotulo: 'COFINS - Débito Apuração Própria', valor: dinheiro(d.federal.cofins) },
    null,
    null,
  ]);

  regua(317.82);

  // ---------------- valor total ----------------
  escrever('VALOR TOTAL DA NFS-E', TX[0], 310.2, TAM_TITULO);
  y = 297.8;
  linhaCampos([
    { rotulo: 'Valor do Serviço', valor: dinheiro(d.total.valorServico) },
    { rotulo: 'Desconto Condicionado', valor: dinheiro(d.total.descontoCondicionado) },
    { rotulo: 'Desconto Incondicionado', valor: dinheiro(d.total.descontoIncondicionado) },
    { rotulo: 'ISSQN Retido', valor: dinheiro(d.total.issqnRetido) },
  ]);
  linhaCampos([
    { rotulo: 'Total das Retenções Federais', valor: dinheiro(d.total.totalRetencoesFederais) },
    { rotulo: 'PIS/COFINS - Débito Apur. Própria', valor: dinheiro(d.total.pisCofinsProprio) },
    null,
    { rotulo: 'Valor Líquido da NFS-e', valor: dinheiro(d.total.valorLiquido) },
  ]);

  regua(261.55);

  // ---------------- totais aproximados dos tributos ----------------
  // Este bloco é o único em 3 colunas centralizadas, não nas 4 do resto.
  escrever('TOTAIS APROXIMADOS DOS TRIBUTOS', TX[0], 253.9, TAM_TITULO);
  // Os rótulos usam o x EXATO do oficial; os valores ficam centrados no
  // mesmo eixo (largura varia com o número, então centrar é o certo aqui).
  const rotulosX = [91.1, 278.2, 465.9];
  const centros = [103.7, 292.7, 481.8];
  ['Federais', 'Estaduais', 'Municipais'].forEach((r, i) =>
    escrever(r, rotulosX[i], 241.5, TAM_ROTULO)
  );
  [d.totaisTributos.federais, d.totaisTributos.estaduais, d.totaisTributos.municipais].forEach(
    (v, i) => escreverCentrado(dinheiro(v), centros[i], 232.7, TAM_VALOR)
  );

  regua(226.52);

  // ---------------- informações complementares ----------------
  escrever('INFORMAÇÕES COMPLEMENTARES', TX[0], 218.9, TAM_TITULO);
  // "Inf Cont:" e "NBS:" ficam na MESMA linha no oficial, um emendado no
  // outro (rótulo, valor, rótulo, valor). Só cai pra linha de baixo quando a
  // informação complementar é comprida e precisa quebrar.
  y = 205.5;
  let fimDaLinha = TX[0];
  if (d.informacoes.infCont) {
    escrever('Inf Cont:', TX[0], y, TAM_ROTULO);
    const linhas = quebrar(d.informacoes.infCont, TAM_VALOR, COL[4] - 44 - 3).slice(0, 12);
    linhas.forEach((l, i) => escrever(l, 44, y - i * SALTO_TEXTO, TAM_VALOR));
    y -= (linhas.length - 1) * SALTO_TEXTO;
    const ultima = limpar(linhas[linhas.length - 1] ?? '');
    fimDaLinha = 44 + fonte.widthOfTextAtSize(ultima, TAM_VALOR) + 7.7;
  }
  if (d.informacoes.nbs) {
    escrever('NBS:', fimDaLinha, y, TAM_ROTULO);
    escrever(d.informacoes.nbs, fimDaLinha + fonte.widthOfTextAtSize('NBS:', TAM_ROTULO) + 3, y, TAM_VALOR);
  }

  return pdf.save();
}
