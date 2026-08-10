// ---------------------------------------------------------------------------
// BOLETO POR EMAIL (29/07/2026) — o processador do que chega em
// boletos@boletosbluetransportes.com (Email Routing → email() no index.ts).
//
// Filosofia (mesma do robô da SEFAZ): recebe TUDO, filtra AQUI dentro, nada
// se perde sem rastro (emails_recebidos) e nada entra duas vezes (hash por
// anexo em email_anexos).
//
// REGRA DE OURO: email NUNCA decide nada. Este código só (1) preenche
// vencimento/valor do boleto numa nota casada por CNPJ+valor, (2) anexa o PDF
// do boleto na nota, (3) ingere XML pelo MESMO funil do robô, (4) avisa no
// sino. Não aprova, não paga, não muda valor de nota.
//
// Remetente: só processa email vindo do domínio da empresa (o encaminhamento
// automático do Outlook do Guilherme) — o resto é registrado como 'ignorado'
// e nada é aberto.
// ---------------------------------------------------------------------------

import PostalMime from 'postal-mime';
import { criarAviso } from './avisos';
import { lerConfiguracoes } from './configuracoes';
import { extrairTextoPdf } from './parser-pdf';
import { extrairLinksUteis, dominioDoLink } from './links-email.ts';
import { buscarChaveNoTexto } from './parser-fiscal';
import { type CriadorDeFatura } from './ia-classificador';
import {
  lerLinhaDigitavel,
  cnpjsBeneficiario,
  vencimentoDoTexto,
  ehPagadorBarbieri,
  numerosCandidatos,
  valorExplicaNota,
  identificarGuiaTributo,
  combinacoesQueSomam,
  type BoletoLido,
} from './boleto';

/**
 * ⚠️ ABERTURA DO FUNIL (06/08/2026 — decisão do Guilherme: "aceitar todos e
 * confiar nas travas de conteúdo").
 *
 * Até aqui só passava email vindo de @bluetransportes.com.br, porque o desenho
 * pressupunha ENCAMINHAMENTO. Só que os fornecedores passaram a mandar DIRETO
 * pro boletos@: medido em produção, **1.740 emails de 328 remetentes foram
 * descartados sem abrir entre 29/07 e 06/08** — entre eles ENERGISA, Correios,
 * VIBRA e Rede Marajó, ou seja, justamente as faturas e guias que o Guilherme
 * quer no sistema.
 *
 * Agora o remetente NÃO barra mais nada (segue registrado em
 * emails_recebidos pra auditoria). Quem protege é o CONTEÚDO, e essas travas
 * continuam todas de pé:
 *   - boleto só passa com o pagador PROVADO Barbieri/Blue (ehPagadorBarbieri)
 *     e com o DV geral da linha digitável conferido (módulo 11);
 *   - XML só vira nota se o DESTINATÁRIO for da raiz do grupo;
 *   - PDF só vira nota se o documento PROVAR que é nosso (trava nova abaixo);
 *   - fornecedor bloqueado, palavras de descarte e auto-descarte seguem valendo.
 * Nada disso vira pagamento sozinho — boleto só preenche vencimento em nota que
 * já existe, e nota nova nasce 'recebida' pro fluxo normal de aprovação.
 */
const DOMINIOS_ACEITOS: string[] = [];
/** Teto do email inteiro (o Email Routing entrega até ~25 MB). */
const MAX_EMAIL_BYTES = 20 * 1024 * 1024;
const MAX_ANEXOS = 15;
/** Teto do texto do corpo lido (item F): email encaminhado arrasta a cadeia
 *  inteira; 20k cobre um boleto colado no topo sem varrer rodapé infinito. */
const MAX_CORPO = 20_000;

type EnvBoletos = {
  DB: D1Database;
  STORAGE: R2Bucket;
  /** Fase 2 (modo sombra): sem a chave, o classificador simplesmente não roda. */
  ANTHROPIC_API_KEY?: string;
};

type IngestorXml = (
  bytes: ArrayBuffer,
  nomeArquivo: string
) => Promise<{ resultado: string; nota_id?: string | null }>;

/**
 * Ingestor de PDF de NOTA FISCAL (06/08/2026 — pedido do Guilherme: "tudo que
 * entrar pelo email tem que pegar o PDF da NFS-e/NF-e e colocar no sistema,
 * pra eu ver e imprimir normal"). Lê o PDF e cadastra pela MESMA esteira do
 * XML — o arquivo recebido vira o documento da nota, então abre e imprime
 * igual às outras.
 */
type IngestorPdfNota = (
  bytes: ArrayBuffer,
  nomeArquivo: string
) => Promise<{ resultado: string; nota_id?: string | null }>;

function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  return crypto.subtle.digest('SHA-256', bytes).then((h) =>
    [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('')
  );
}

/** O que a leitura tirou do boleto — gravado no anexo pra tela e pras ações. */
export type DadosBoletoLidos = {
  cnpj: string | null;
  valor: number | null;
  vencimento: string | null;
};

/** O anexo é XML? Extensão .xml OU mime de xml DE VERDADE. ⚠️ Não usar
 *  includes('xml') no mime: o do Excel é
 *  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" —
 *  contém "xml" e um .xlsx entrava como XML (caso real de produção, 29/07:
 *  "Vales do dia 29-07.xlsx" → xml:erro). */
export function pareceXml(nome: string, mime?: string | null): boolean {
  if (nome.toLowerCase().endsWith('.xml')) return true;
  const m = (mime ?? '').toLowerCase().split(';')[0].trim();
  return m === 'text/xml' || m === 'application/xml';
}

/** O anexo é PDF? Extensão .pdf OU mime exato. */
export function parecePdf(nome: string, mime?: string | null): boolean {
  if (nome.toLowerCase().endsWith('.pdf')) return true;
  const m = (mime ?? '').toLowerCase().split(';')[0].trim();
  return m === 'application/pdf';
}

/** Content-type pelo nome (o mimeType do email nem sempre vem certo). */
export function contentTypeDoNome(nome: string, mime?: string | null): string {
  const n = nome.toLowerCase();
  if (n.endsWith('.pdf')) return 'application/pdf';
  if (n.endsWith('.png')) return 'image/png';
  if (n.endsWith('.jpg') || n.endsWith('.jpeg')) return 'image/jpeg';
  if (n.endsWith('.xml')) return 'text/xml';
  return mime && mime.includes('/') ? mime : 'application/octet-stream';
}

/** Assunto bate alguma palavra da lista de descarte? A lista é EDITÁVEL em
 *  Configurações (padrão: acerto, reembolso — recibos de motorista). */
export function assuntoNaListaDeDescarte(assunto: string | null, palavras: string[]): boolean {
  if (!assunto || palavras.length === 0) return false;
  const a = assunto.toLowerCase();
  return palavras.some((p) => p && a.includes(p));
}

/** Lista vazia = ninguém é barrado por remetente (ver comentário acima). Se um
 *  dia for preciso voltar a restringir, é só repovoar DOMINIOS_ACEITOS. */
function remetenteAceito(endereco: string | null | undefined): boolean {
  if (DOMINIOS_ACEITOS.length === 0) return true;
  if (!endereco) return false;
  const dominio = endereco.toLowerCase().split('@')[1] ?? '';
  return DOMINIOS_ACEITOS.includes(dominio);
}

export type NotaCandidata = {
  id: string;
  numero: string | null;
  emitente_nome: string | null;
  emitente_cnpj: string | null;
  valor: number | null;
  boleto_valor: number | null;
  boleto_vencimento: string | null;
  boleto_r2_key: string | null;
  status: string;
};

/**
 * Processa UM email recebido. Nunca lança — qualquer erro vira registro
 * 'erro' em emails_recebidos (e o email original continua na caixa do
 * Guilherme, então nada é perdido de verdade).
 */
export async function processarEmailBoletos(
  env: EnvBoletos,
  raw: ArrayBuffer,
  meta: { from: string; to: string },
  ingerirXml: IngestorXml,
  opcoes?: {
    waitUntil?: (p: Promise<unknown>) => void;
    ingerirPdfNota?: IngestorPdfNota;
    /** fatura/guia lida com confiança alta vira nota sozinha (06/08) */
    criarFatura?: CriadorDeFatura;
  }
): Promise<void> {
  const emailId = crypto.randomUUID();
  const agora = new Date().toISOString();
  const contas = { anexos: 0, casados: 0, pendentes: 0, xml: 0, duplicados: 0 };
  let remetente = meta.from;
  let assunto: string | null = null;
  let status: 'processado' | 'ignorado' | 'erro' = 'processado';
  let detalhe: string | null = null;

  // O registro do email entra ANTES do laço de anexos (10/08). Antes ele só
  // era gravado no FIM — se o handler estourasse tempo/CPU no meio (15 anexos
  // × parse de PDF), os anexos já inseridos ficavam ÓRFÃOS (sem linha em
  // emails_recebidos): apareciam na tela mas toda ação dava 404. Agora a
  // linha nasce primeiro e o fecho só ATUALIZA os contadores/status.
  let registrado = false;
  try {
    await env.DB.prepare(
      `INSERT INTO emails_recebidos (id, remetente, assunto, anexos_total, casados, pendentes,
                                     xml_ingeridos, duplicados, status, detalhe, criado_em)
       VALUES (?, ?, NULL, 0, 0, 0, 0, 0, 'processado', 'processando…', ?)`
    )
      .bind(emailId, remetente, agora)
      .run();
    registrado = true;
  } catch (erro) {
    console.error('Registro inicial do email falhou (segue):', erro);
  }

  try {
    if (raw.byteLength > MAX_EMAIL_BYTES) {
      status = 'ignorado';
      detalhe = `email de ${Math.round(raw.byteLength / 1024 / 1024)} MB — acima do teto`;
    } else {
      const parsed = await PostalMime.parse(raw);
      assunto = parsed.subject ?? null;
      remetente = parsed.from?.address ?? meta.from;

      // Allowlist: SÓ o ENVELOPE (meta.from) conta — o cabeçalho "From" de
      // dentro do email é escrito por quem manda e é trivialmente forjável
      // (provado no e2e: um email com From falso interno passava pela versão
      // que aceitava o cabeçalho). O envelope passa pelo SPF do Cloudflare.
      // Por isso a regra do Outlook precisa ser ENCAMINHAR (o envelope vira o
      // da caixa do Guilherme), nunca "redirecionar" (que preserva o envelope
      // do fornecedor e seria bloqueado aqui).
      if (!remetenteAceito(meta.from)) {
        status = 'ignorado';
        detalhe = 'remetente fora da lista da empresa';
      } else {
        const anexos = (parsed.attachments ?? []).slice(0, MAX_ANEXOS);
        contas.anexos = anexos.length;
        // Item F: se um PDF anexado já casar o boleto, não relê o corpo (seria o
        // MESMO boleto, colado no corpo E no PDF). A decisão "sem anexos =
        // ignorado" fica pra DEPOIS de tentar o corpo (boleto pode vir só nele).
        let boletoJaCasou = false;

        for (const anexo of anexos) {
          const bytes =
            anexo.content instanceof ArrayBuffer
              ? anexo.content
              : new TextEncoder().encode(String(anexo.content)).buffer;
          const nome = anexo.filename ?? 'anexo';
          const hash = await sha256Hex(bytes as ArrayBuffer);

          // Dedupe: anexo já visto (mesmo boleto por 2 listas, reenvio…)
          const jaVisto = await env.DB.prepare('SELECT hash FROM email_anexos WHERE hash = ?')
            .bind(hash)
            .first();
          if (jaVisto) {
            contas.duplicados++;
            continue;
          }

          let resultado = 'ignorado';
          let notaId: string | null = null;
          let dados: DadosBoletoLidos | null = null;
          let notasJson: string | null = null;
          const ehXml = pareceXml(nome, anexo.mimeType);
          const ehPdf = parecePdf(nome, anexo.mimeType);

          // 0070: TODO anexo (≤10 MB) fica guardado no R2 — é o que permite
          // "ver o boleto", reprocessar ("puxar de volta") e auditar depois.
          let r2Key: string | null = null;
          if ((bytes as ArrayBuffer).byteLength <= 10 * 1024 * 1024) {
            r2Key = `emails/${emailId}/${hash.slice(0, 8)}-${nome.replace(/[^\w.\-]/g, '_').slice(0, 80)}`;
            try {
              await env.STORAGE.put(r2Key, bytes as ArrayBuffer, {
                httpMetadata: { contentType: contentTypeDoNome(nome, anexo.mimeType) },
              });
            } catch {
              r2Key = null; // sem arquivo guardado, o resto segue normal
            }
          }

          if (ehXml) {
            // XML entra pelo MESMO funil do robô da SEFAZ (dedupe por chave
            // de acesso, quarentena, lixeira — tudo já existe lá). Guarda o
            // nota_id (quando virou nota) pra tela conseguir mostrar o DANFE.
            const r = await ingerirXml(bytes as ArrayBuffer, nome);
            resultado = `xml:${r.resultado}`;
            notaId = r.nota_id ?? null;
            contas.xml++;
          } else if (ehPdf) {
            const casamento = await casarBoletoPdf(env, bytes as ArrayBuffer, nome, {
              emailId,
              remetente,
              assunto,
              hash,
            });
            resultado = casamento.resultado;
            notaId = casamento.notaId;
            dados = casamento.dados;
            // Boleto 2.0: a escada pode casar com VÁRIAS notas (NF-e + NFS-e do
            // mesmo fornecedor somando o boleto) — a lista completa fica aqui.
            notasJson = casamento.notasJson ?? null;
            if (casamento.resultado.startsWith('casado')) {
              contas.casados++;
              boletoJaCasou = true;
            } else if (casamento.resultado.startsWith('pendente')) contas.pendentes++;

            // 06/08 — NOTA FISCAL EM PDF: o PDF não é boleto nem guia; pode ser
            // a própria nota (NFS-e municipal, DANFE). Antes ela só ficava
            // listada na área Boletos e NUNCA entrava no sistema — então não
            // dava pra ver nem imprimir junto das outras. Agora vai pela MESMA
            // esteira do XML (filtros, dedupe, gestor, filial) e o PDF recebido
            // vira o documento da nota. Falha aqui nunca derruba o email.
            if (resultado === 'pdf_sem_linha_digitavel' && opcoes?.ingerirPdfNota) {
              try {
                const r = await opcoes.ingerirPdfNota(bytes as ArrayBuffer, nome);
                if (r.resultado === 'criada' || r.resultado === 'duplicada') {
                  resultado = `nota:${r.resultado}`;
                  notaId = r.nota_id ?? null;
                }
              } catch (erro) {
                console.error('Ingestão de PDF de nota falhou (segue):', erro);
              }
            }
          }

          await env.DB.prepare(
            `INSERT OR IGNORE INTO email_anexos
               (hash, email_id, nome, resultado, nota_id, r2_key,
                cnpj_beneficiario, valor_centavos, vencimento, notas_json, criado_em)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(
              hash,
              emailId,
              nome,
              resultado,
              notaId,
              r2Key,
              dados?.cnpj ?? null,
              dados?.valor ?? null,
              dados?.vencimento ?? null,
              notasJson,
              agora
            )
            .run();

          // 10/08 — FREIO DE CUSTO: o bloco de "modo sombra" que morava aqui
          // (classificarDocumentoComIa em waitUntil pra TODO anexo não
          // resolvido, foto inclusive) foi REMOVIDO a pedido do Guilherme —
          // "não quero mais a IA lendo todo doc que chega do email". Foto e
          // scan agora ficam nos Descartados sem gastar nada; PDF de nota
          // passa pelo ingestorPdfNota (regra primeiro, IA única e orçada); o
          // botão "Ler com IA" na área Boletos gasta só no clique.
        }

        // Item F: LINHA DIGITÁVEL NO CORPO do email (boleto sem PDF anexado).
        // Só age em casamento EXATO de 1 nota — o corpo de um email encaminhado
        // arrasta números demais, então NÃO cria pendência (evita ruído).
        if (!boletoJaCasou) {
          const corpo = (parsed.text ?? '').slice(0, MAX_CORPO);
          const rc = await casarBoletoCorpo(env, corpo, { emailId, remetente, assunto });
          if (rc) {
            boletoJaCasou = true;
            contas.casados++;
            // Anexo SINTÉTICO pra tela/auditoria — dedup pela própria linha
            // digitável (o mesmo boleto reencaminhado não recasa).
            await env.DB.prepare(
              `INSERT OR IGNORE INTO email_anexos
                 (hash, email_id, nome, resultado, nota_id, r2_key,
                  cnpj_beneficiario, valor_centavos, vencimento, criado_em)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
              .bind(
                rc.linhaHash,
                emailId,
                '(linha digitável no corpo do email)',
                rc.resultado,
                rc.notaId,
                rc.r2Key,
                rc.dados?.cnpj ?? null,
                rc.dados?.valor ?? null,
                rc.dados?.vencimento ?? null,
                agora
              )
              .run();
          }
        }

        // FASE 6 (06/08) — FATURA/NOTA ATRÁS DE LINK. Medido em produção: a
        // maioria dos emails de concessionária e de vários fornecedores chega
        // SEM anexo, só com "clique aqui pra ver sua fatura" (ENERGISA,
        // Correios, Rede Marajó, TruckPag, Reticar…). Antes esses emails eram
        // descartados como "sem anexos" e o link se perdia. Agora o corpo é
        // guardado e os links ficam registrados — dá pra abrir com 1 clique na
        // tela, e é o degrau necessário pra um dia baixar sozinho.
        if (anexos.length === 0 && !boletoJaCasou) {
          const corpoLinks = (parsed.text ?? '') || (parsed.html ?? '');
          const links = extrairLinksUteis(corpoLinks);
          if (links.length > 0) {
            const hashLink = await sha256Hex(
              new TextEncoder().encode(`${assunto ?? ''}|${links[0]}`).buffer as ArrayBuffer
            );
            const jaVisto = await env.DB.prepare('SELECT hash FROM email_anexos WHERE hash = ?')
              .bind(hashLink)
              .first();
            if (!jaVisto) {
              let r2Key: string | null = `emails/${emailId}/links.txt`;
              try {
                await env.STORAGE.put(r2Key, `${corpoLinks}\n\n--- LINKS ---\n${links.join('\n')}`, {
                  httpMetadata: { contentType: 'text/plain; charset=utf-8' },
                });
              } catch {
                r2Key = null;
              }
              await env.DB.prepare(
                `INSERT OR IGNORE INTO email_anexos
                   (hash, email_id, nome, resultado, nota_id, r2_key,
                    cnpj_beneficiario, valor_centavos, vencimento, criado_em, campos_ia)
                 VALUES (?, ?, ?, 'link:pendente', NULL, ?, NULL, NULL, NULL, ?, ?)`
              )
                .bind(
                  hashLink,
                  emailId,
                  `(link) ${dominioDoLink(links[0])}`,
                  r2Key,
                  agora,
                  JSON.stringify({ links: links.slice(0, 5) })
                )
                .run();
              contas.pendentes++;
            }
          } else {
            status = 'ignorado';
            detalhe = 'sem anexos';
          }
        }
      }
    }
  } catch (erro) {
    status = 'erro';
    detalhe = erro instanceof Error ? erro.message.slice(0, 300) : String(erro).slice(0, 300);
    console.error('processarEmailBoletos falhou:', erro);
  }

  try {
    if (registrado) {
      await env.DB.prepare(
        `UPDATE emails_recebidos SET remetente = ?, assunto = ?, anexos_total = ?,
                casados = ?, pendentes = ?, xml_ingeridos = ?, duplicados = ?,
                status = ?, detalhe = ?
          WHERE id = ?`
      )
        .bind(
          remetente,
          assunto,
          contas.anexos,
          contas.casados,
          contas.pendentes,
          contas.xml,
          contas.duplicados,
          status,
          detalhe,
          emailId
        )
        .run();
    } else {
      await env.DB.prepare(
        `INSERT INTO emails_recebidos (id, remetente, assunto, anexos_total, casados, pendentes,
                                       xml_ingeridos, duplicados, status, detalhe, criado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          emailId,
          remetente,
          assunto,
          contas.anexos,
          contas.casados,
          contas.pendentes,
          contas.xml,
          contas.duplicados,
          status,
          detalhe,
          agora
        )
        .run();
    }
  } catch (erro) {
    console.error('Registro do email falhou:', erro);
  }
}

/** Lê um PDF: se tiver linha digitável, tenta casar com a nota.
 *  EXPORTADA: a rota "reprocessar" da área Boletos roda o arquivo guardado
 *  no R2 por aqui de novo (ex.: a nota chegou DEPOIS do boleto). */
export async function casarBoletoPdf(
  env: EnvBoletos,
  bytes: ArrayBuffer,
  nome: string,
  origem: {
    emailId: string;
    remetente: string | null;
    assunto: string | null;
    /** SHA-256 do anexo — vai no payload do aviso pendente, é o que permite
     *  arquivar o aviso CERTO quando este anexo (e só ele) for resolvido. */
    hash?: string | null;
  }
): Promise<{
  resultado: string;
  notaId: string | null;
  dados: DadosBoletoLidos | null;
  /** JSON [{id, numero}] quando o boleto casou com nota(s) */
  notasJson?: string;
}> {
  // ASSUNTO na lista de descarte (editável em Configurações; padrão
  // acerto/reembolso = recibo de motorista — as 7 pendências de produção de
  // 29/07 eram todas isso). Descarta direto, sem aviso — o e-mail original
  // segue na caixa de quem mandou.
  const cfg = await lerConfiguracoes(env.DB);
  if (assuntoNaListaDeDescarte(origem.assunto, cfg.boletos_assuntos_descarte)) {
    return { resultado: 'descartado_auto:assunto', notaId: null, dados: null };
  }

  // PDF sem camada de texto (scan/foto) = na prática é comprovante de
  // descarga/chapa ou recibo — NUNCA foi boleto de fornecedor em produção
  // (medido 30/07: 5 de 5 eram comprovantes). Vai pros DESCARTADOS, sem
  // aviso no sino; se um dia um boleto escaneado real aparecer, ele fica lá
  // visível e o "Reprocessar" recupera.
  const texto = await extrairTextoPdf(bytes).catch(() => null);
  if (!texto) {
    return { resultado: 'descartado_auto:ilegivel', notaId: null, dados: null };
  }

  // DANFE (nota impressa) não é boleto — mesmo que o Guilherme receba um DANFE
  // de garantia no email de boletos, ele "por lógica não tem boleto". Reconhece
  // pelo texto e nem tenta ler linha digitável (evita falso-positivo no meio
  // dos números do documento).
  if (/DANFE|DOCUMENTO AUXILIAR DA NOTA FISCAL/i.test(texto)) {
    return { resultado: 'pdf_sem_linha_digitavel', notaId: null, dados: null };
  }

  // GUIA DE TRIBUTO (GNRE/DARF/DAS/GPS/FGTS/DAE/GARE) — o "rateio certo"
  // (04/08/2026): tem código de arrecadação e o CNPJ da Barbieri como
  // CONTRIBUINTE, então sem esta parada entrava no casamento de boleto e
  // sujava as pendências (podia até casar com nota por número). Vai pro balde
  // próprio da tela + aviso no sino (guia é dinheiro a pagar — não pode
  // passar batida). A área Tributos completa é a Fase 4 do plano 2.0.
  const guia = identificarGuiaTributo(texto);
  if (guia) {
    const linhaGuia = lerLinhaDigitavel(texto);
    const dadosGuia: DadosBoletoLidos = {
      cnpj: null, // o CNPJ impresso é o da Barbieri (contribuinte) ou o do fisco — nenhum é "beneficiário"
      valor: linhaGuia?.valor ?? null,
      vencimento: linhaGuia?.vencimento ?? vencimentoDoTexto(texto),
    };
    const valorTxtGuia =
      dadosGuia.valor !== null ? ` de R$ ${(dadosGuia.valor / 100).toFixed(2).replace('.', ',')}` : '';
    await avisoPendente(env, {
      titulo: `${guia.rotulo}${valorTxtGuia} chegou por email`,
      descricao: `Guia de tributo recebida em boletos@ (assunto: "${origem.assunto ?? 'sem assunto'}")${dadosGuia.vencimento ? `, vence ${dadosGuia.vencimento.split('-').reverse().join('/')}` : ''}. Está na área Boletos, seção "Guias de tributo" — é pagamento, não deixa passar.`,
      chave: `boleto_pendente:guia:${origem.emailId}:${nome}`,
      hash: origem.hash,
    });
    return { resultado: `guia:${guia.tipo}`, notaId: null, dados: dadosGuia };
  }

  const boleto = lerLinhaDigitavel(texto);
  if (!boleto) {
    // PDF sem linha digitável = não é boleto (nota, DANFE, contrato…) — não é
    // pendência; fica só no registro do email.
    return { resultado: 'pdf_sem_linha_digitavel', notaId: null, dados: null };
  }

  // LISTA BRANCA do pagador (29/07, decisão do Guilherme): só passa boleto
  // comprovadamente PRA Barbieri/Blue pagar — CNPJ da raiz do grupo OU o nome
  // impresso no PDF. Sem prova → descartado com registro, sem aviso.
  if (!ehPagadorBarbieri(texto)) {
    return { resultado: 'descartado_auto:nao_barbieri', notaId: null, dados: null };
  }

  const vencimento = boleto.vencimento ?? vencimentoDoTexto(texto);
  const cnpjs = cnpjsBeneficiario(texto);
  const dados: DadosBoletoLidos = { cnpj: cnpjs[0] ?? null, valor: boleto.valor, vencimento };

  // 0070 — fornecedor BLOQUEADO pelo Guilherme ("descartar e não receber
  // mais deste"): boleto vai direto pros descartados, sem aviso nenhum.
  if (cnpjs.length > 0) {
    const marcadores = cnpjs.slice(0, 20).map(() => '?').join(',');
    const bloqueado = await env.DB.prepare(
      `SELECT cnpj FROM boleto_bloqueios WHERE cnpj IN (${marcadores}) LIMIT 1`
    )
      .bind(...cnpjs.slice(0, 20))
      .first<{ cnpj: string }>();
    if (bloqueado) return { resultado: 'bloqueado', notaId: null, dados };
  }

  // ---------------- ESCADA DE CASAMENTO (30/07 + 06/08) ----------------
  // Para na PRIMEIRA regra que casa; qualquer ambiguidade vira pendência —
  // o sistema nunca chuta. Degraus, do mais forte pro mais fraco:
  //  0. CHAVE DE ACESSO impressa no boleto (44 díg, DV ok) = identidade EXATA
  //  1. CNPJ do beneficiário (ou RAIZ — matriz cobra pela filial) + valor exato
  //  2. NÚMERO da nota (assunto/arquivo/texto) + prova de valor (exato/parcela)
  //  3. NÚMERO da nota + CNPJ/raiz do beneficiário = emitente (dupla âncora)
  //  4. SOMA exata: boleto = 2..4 notas ABERTAS do fornecedor (uma combinação só)
  //  5. Nada → pendente com "Casar com nota…" (decisão humana, absoluta)
  const raizes = [...new Set(cnpjs.map((c) => c.slice(0, 8)))];
  let candidatas: NotaCandidata[] = [];
  let viaParcela = false;

  // 0º degrau: a chave é identidade exata — vence tudo, e mata parcela e
  // cobrança terceirizada sem depender do valor.
  const chave = buscarChaveNoTexto(texto);
  if (chave?.dvOk) {
    const porChave = await buscarNotaPorChave(env.DB, chave.chave);
    if (porChave) candidatas = [porChave];
  }

  // 1º degrau: CNPJ/raiz do beneficiário + valor exato (o caso simples).
  if (candidatas.length === 0) {
    candidatas = await buscarNotasCandidatas(env.DB, cnpjs, raizes, boleto.valor);
  }

  // 2º/3º degraus (aprendidos com casos REAIS de produção, 29-30/07): boleto
  // PARCELADO (valor = nota ÷ N), cobrança TERCEIRIZADA, e parcela com
  // ARREDONDAMENTO (R$ 9.934,94 ÷ 3 não dá centavo exato — caso NORS 338148).
  if (candidatas.length === 0) {
    const numeros = numerosCandidatos([origem.assunto, nome, texto]);
    const porNumero = await buscarNotasPorNumero(env.DB, numeros);
    // Prova matemática: valor igual OU divide em N parcelas EXATAS…
    const explicadas = porNumero.filter(
      (n) =>
        valorExplicaNota(boleto.valor, n.valor) !== null ||
        valorExplicaNota(boleto.valor, n.boleto_valor) === 'exato'
    );
    // …OU DUPLA ÂNCORA: o NÚMERO da nota está no arquivo/assunto E o CNPJ (ou
    // a raiz) do BENEFICIÁRIO é o EMITENTE — duas provas independentes.
    // Nunca grava boleto_valor nesse caminho (o valor não foi provado igual).
    const duplaAncora =
      explicadas.length > 0
        ? []
        : porNumero.filter(
            (n) =>
              n.emitente_cnpj !== null &&
              (cnpjs.includes(n.emitente_cnpj) ||
                raizes.includes(n.emitente_cnpj.slice(0, 8)))
          );
    if (explicadas.length >= 1) {
      candidatas = explicadas;
      viaParcela = explicadas.some((n) => valorExplicaNota(boleto.valor, n.valor) === 'parcela');
    } else if (duplaAncora.length >= 1) {
      candidatas = duplaAncora;
      viaParcela = true; // trata como parcela: vencimento + PDF sim, boleto_valor não
    }
  }

  // 4º degrau — SOMA: um boleto pras DUAS (ou mais) notas do fornecedor
  // (NFE + NFS-e do mesmo serviço, por exemplo). Só notas ABERTAS e ainda sem
  // boleto anexado; só casa se existir EXATAMENTE UMA combinação que some o
  // valor — 2+ combinações = ambíguo, cai na pendência.
  if (candidatas.length === 0 && raizes.length > 0) {
    const abertas = await buscarNotasAbertasDaRaiz(env.DB, raizes);
    const combos = combinacoesQueSomam(
      abertas.map((n) => n.valor ?? 0),
      boleto.valor
    );
    if (combos.length === 1) {
      const notas = combos[0].map((i) => abertas[i]);
      const r = await aplicarCasamento(env, {
        notas,
        bytes,
        nome,
        vencimento,
        valorBoleto: boleto.valor,
        remetente: origem.remetente,
        gravarValor: false, // o valor do boleto é a SOMA, não o valor de cada nota
      });
      return { resultado: 'casado:soma', notaId: r.notaId, dados, notasJson: r.notasJson };
    }
  }

  if (candidatas.length === 1) {
    const nota = candidatas[0];
    const parcela = viaParcela || valorExplicaNota(boleto.valor, nota.valor) === 'parcela';
    const r = await aplicarCasamento(env, {
      notas: [nota],
      bytes,
      nome,
      vencimento,
      valorBoleto: boleto.valor,
      remetente: origem.remetente,
      gravarValor: !parcela,
    });
    return {
      resultado: parcela ? 'casado:parcela' : 'casado',
      notaId: r.notaId,
      dados,
      notasJson: r.notasJson,
    };
  }

  const valorTxt = `R$ ${(boleto.valor / 100).toFixed(2).replace('.', ',')}`;
  if (candidatas.length === 0) {
    await avisoPendente(env, {
      titulo: `Boleto de ${valorTxt} sem nota correspondente`,
      descricao: `Chegou por email (assunto: "${origem.assunto ?? 'sem assunto'}")${vencimento ? `, vence ${vencimento.split('-').reverse().join('/')}` : ''}${cnpjs.length > 0 ? `, CNPJ ${cnpjs[0]}` : ''} — nenhuma nota casa pelas regras automáticas. Na área Boletos dá pra CASAR NA MÃO ("Casar com nota…") ou reprocessar quando a nota chegar.`,
      chave: `boleto_pendente:sem_nota:${origem.emailId}:${nome}`,
      hash: origem.hash,
    });
    return { resultado: 'pendente:sem_nota', notaId: null, dados };
  }

  await avisoPendente(env, {
    titulo: `Boleto de ${valorTxt} pode ser de ${candidatas.length} notas`,
    descricao: `O boleto casa com mais de uma nota (${candidatas
      .slice(0, 3)
      .map((n) => `NF ${n.numero ?? 's/nº'} · ${n.emitente_nome ?? ''}`)
      .join(' | ')}). Na área Boletos, use "Casar com nota…" pra apontar a certa — não escolhi sozinho de propósito.`,
    chave: `boleto_pendente:ambiguo:${origem.emailId}:${nome}`,
    hash: origem.hash,
  });
  return { resultado: 'pendente:ambiguo', notaId: null, dados };
}

/**
 * Item F — casa o boleto lido do CORPO do email. Devolve dados SÓ quando casa
 * EXATAMENTE uma nota (senão null — corpo é ruidoso e não gera pendência).
 * Dedup pela própria linha digitável ANTES de casar (reencaminho não reprocessa).
 * Salva um .txt do corpo no R2 pra trilha de auditoria.
 */
async function casarBoletoCorpo(
  env: EnvBoletos,
  texto: string,
  origem: { emailId: string; remetente: string | null; assunto: string | null }
): Promise<{ resultado: string; notaId: string; dados: DadosBoletoLidos; linhaHash: string; r2Key: string | null } | null> {
  if (!texto.trim()) return null;

  const cfg = await lerConfiguracoes(env.DB);
  if (assuntoNaListaDeDescarte(origem.assunto, cfg.boletos_assuntos_descarte)) return null;

  const boleto = lerLinhaDigitavel(texto);
  if (!boleto) return null;

  // Dedup pela linha: o mesmo boleto reencaminhado (corpo repetido) não recasa.
  const linhaHash = await sha256Hex(
    new TextEncoder().encode(boleto.linha_digitavel).buffer as ArrayBuffer
  );
  const jaVisto = await env.DB.prepare('SELECT hash FROM email_anexos WHERE hash = ?')
    .bind(linhaHash)
    .first();
  if (jaVisto) return null;

  const cnpjs = cnpjsBeneficiario(texto);
  // Fornecedor bloqueado: nem casa (mesma regra do PDF).
  if (cnpjs.length > 0) {
    const marcadores = cnpjs.slice(0, 20).map(() => '?').join(',');
    const bloqueado = await env.DB.prepare(
      `SELECT cnpj FROM boleto_bloqueios WHERE cnpj IN (${marcadores}) LIMIT 1`
    )
      .bind(...cnpjs.slice(0, 20))
      .first<{ cnpj: string }>();
    if (bloqueado) return null;
  }

  // Mesma escada do PDF: chave > CNPJ+valor > número (prova matemática).
  let candidatas: NotaCandidata[] = [];
  let viaParcela = false;
  const chave = buscarChaveNoTexto(texto);
  if (chave?.dvOk) {
    const porChave = await buscarNotaPorChave(env.DB, chave.chave);
    if (porChave) candidatas = [porChave];
  }
  if (candidatas.length === 0) {
    const raizesCorpo = [...new Set(cnpjs.map((x) => x.slice(0, 8)))];
    candidatas = await buscarNotasCandidatas(env.DB, cnpjs, raizesCorpo, boleto.valor);
  }
  if (candidatas.length === 0) {
    const numeros = numerosCandidatos([origem.assunto, texto]);
    const porNumero = await buscarNotasPorNumero(env.DB, numeros);
    const explicadas = porNumero.filter(
      (n) =>
        valorExplicaNota(boleto.valor, n.valor) !== null ||
        valorExplicaNota(boleto.valor, n.boleto_valor) === 'exato'
    );
    if (explicadas.length >= 1) {
      candidatas = explicadas;
      viaParcela = explicadas.some((n) => valorExplicaNota(boleto.valor, n.valor) === 'parcela');
    }
  }
  // Só age em casamento ÚNICO (0 ou 2+ = não mexe, não registra).
  if (candidatas.length !== 1) return null;

  const nota = candidatas[0];
  const parcela = viaParcela || valorExplicaNota(boleto.valor, nota.valor) === 'parcela';
  const vencimento = boleto.vencimento ?? vencimentoDoTexto(texto);
  const dados: DadosBoletoLidos = { cnpj: cnpjs[0] ?? null, valor: boleto.valor, vencimento };

  // Guarda o corpo como .txt pra auditoria (o "Ver" da tela mostra o texto).
  let r2Key: string | null = `emails/${origem.emailId}/corpo-${linhaHash.slice(0, 8)}.txt`;
  try {
    await env.STORAGE.put(r2Key, texto, {
      httpMetadata: { contentType: 'text/plain; charset=utf-8' },
    });
  } catch {
    r2Key = null;
  }

  // Sem bytes: o boleto veio como LINHA DIGITÁVEL no corpo, não como PDF.
  await aplicarCasamento(env, {
    notas: [nota],
    bytes: null,
    nome: '(corpo do email)',
    vencimento,
    valorBoleto: boleto.valor,
    remetente: origem.remetente,
    gravarValor: !parcela,
  });
  return { resultado: parcela ? 'casado:parcela' : 'casado', notaId: nota.id, dados, linhaHash, r2Key };
}


/** 0º estágio (item D): nota pela CHAVE DE ACESSO (única, DV já conferido). */
async function buscarNotaPorChave(db: D1Database, chave: string): Promise<NotaCandidata | null> {
  return db
    .prepare(
      `SELECT id, numero, emitente_nome, valor, boleto_valor, boleto_vencimento, boleto_r2_key, status
         FROM notas
        WHERE chave_acesso = ?
          AND descartada = 0
          AND garantia = 0
          AND status IN ('recebida', 'enviada_gestor', 'autorizada', 'enviada_financeiro')
        LIMIT 1`
    )
    .bind(chave)
    .first<NotaCandidata>();
}

/** Arquiva o aviso "boleto pendente" DESTE anexo (quando ele casa/some).
 *  Por HASH no payload — arquivar por email (o desenho antigo, `chave LIKE
 *  %emailId%`) derrubava os avisos dos OUTROS boletos do mesmo email, e os
 *  avisos criados sem payload nunca eram arquivados por ninguém (produção
 *  chegou a 157 avisos abertos pra 134 pendências reais). */
export async function arquivarAvisoPendenteDoAnexo(db: D1Database, hash: string): Promise<void> {
  await db
    .prepare(
      `UPDATE avisos SET status = 'ignorado', lido = 1
        WHERE tipo = 'boleto_pendente' AND status = 'aberto'
          AND json_extract(payload, '$.hash') = ?`
    )
    .bind(hash)
    .run();
}

/**
 * Item A — AUTO-REPROCESSO: roda no cron diário (03:00) e recasa sozinho os
 * boletos que ficaram "sem nota" porque chegaram ANTES da nota (o robô da SEFAZ
 * atrasa). Guarda-corpos: só pendentes com arquivo salvo (r2_key) dos últimos
 * 60 dias, PRÉ-FILTRA barato por CNPJ+valor (sem baixar o PDF) e só então baixa
 * e relê; teto de leituras pesadas por rodada. Ao casar, arquiva o aviso antigo.
 * NUNCA roda dentro do robô — só no cron.
 */
/**
 * REAVALIA as pendências antigas com as regras de HOJE (06/08/2026).
 *
 * O problema que isso resolve: as regras de descarte (palavras do assunto,
 * classificação da IA) só rodavam na ENTRADA. Um comprovante de descarga que
 * chegou antes da palavra "pagamento de descarga" existir na lista ficava na
 * fila pra sempre — e a fila de trabalho enchia de coisa que o sistema já
 * sabia descartar. Medido: dos 45 "boletos ilegíveis", só 3 eram boleto.
 *
 * Aqui não há leitura de arquivo nem IA: só reaplica o que já está gravado
 * (assunto + classe que a IA já deu). Barato, e roda todo dia no cron.
 * Nada é apagado — o anexo vai pros descartados e volta com "Reprocessar".
 */
export async function reavaliarPendenciasAntigas(
  env: EnvBoletos
): Promise<{ olhados: number; arquivados: number }> {
  const cfg = await lerConfiguracoes(env.DB);
  const palavras = cfg.boletos_assuntos_descarte;

  const { results } = await env.DB.prepare(
    // Mais novas primeiro: sem ORDER BY, o LIMIT devolvia sempre as MESMAS
    // 200 linhas (ordem de rowid) e as pendências novas nunca eram olhadas.
    `SELECT a.hash, a.classe_sugerida, a.confianca, e.assunto
       FROM email_anexos a
       LEFT JOIN emails_recebidos e ON e.id = a.email_id
      WHERE a.resultado LIKE 'pendente%'
      ORDER BY a.criado_em DESC
      LIMIT 200`
  ).all<{ hash: string; classe_sugerida: string | null; confianca: number | null; assunto: string | null }>();

  const olhados = results?.length ?? 0;
  const paraArquivar: { hash: string; motivo: string }[] = [];

  for (const a of results ?? []) {
    // 1) o assunto entrou na lista de descarte depois que este anexo chegou
    if (assuntoNaListaDeDescarte(a.assunto, palavras)) {
      paraArquivar.push({ hash: a.hash, motivo: 'descartado_auto:assunto' });
      continue;
    }
    // 2) a IA já disse que não é boleto (mesma régua da fila de trabalho)
    if (
      a.classe_sugerida &&
      ['comprovante', 'os', 'outro'].includes(a.classe_sugerida) &&
      (a.confianca ?? 0) >= 85
    ) {
      paraArquivar.push({ hash: a.hash, motivo: `descartado_auto:${a.classe_sugerida}` });
    }
  }

  if (paraArquivar.length > 0) {
    await env.DB.batch(
      paraArquivar.map((p) =>
        env.DB.prepare(
          // Guardado por `resultado LIKE 'pendente%'`: se alguém casou o
          // boleto no meio do caminho, a corrida não desfaz o casamento.
          `UPDATE email_anexos SET resultado = ? WHERE hash = ? AND resultado LIKE 'pendente%'`
        ).bind(p.motivo, p.hash)
      )
    );
    // O aviso do sino some junto — pendência resolvida não pode continuar cobrando.
    for (const p of paraArquivar) {
      await env.DB.prepare(
        `UPDATE avisos SET status = 'ignorado', lido = 1
          WHERE status = 'aberto' AND tipo = 'boleto_pendente'
            AND json_extract(payload, '$.hash') = ?`
      )
        .bind(p.hash)
        .run()
        .catch(() => undefined);
    }
  }

  return { olhados, arquivados: paraArquivar.length };
}

export async function reprocessarOrfaos(env: EnvBoletos): Promise<{ baixados: number; casados: number }> {
  const TETO_LEITURAS = 10;
  const limite = new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT a.hash, a.email_id, a.nome, a.r2_key, a.cnpj_beneficiario, a.valor_centavos,
            e.remetente, e.assunto
       FROM email_anexos a JOIN emails_recebidos e ON e.id = a.email_id
      WHERE a.resultado = 'pendente:sem_nota'
        AND a.r2_key IS NOT NULL
        AND a.cnpj_beneficiario IS NOT NULL
        AND a.valor_centavos IS NOT NULL
        AND a.criado_em >= ?
      ORDER BY a.criado_em DESC
      LIMIT 60`
  )
    .bind(limite)
    .all<{
      hash: string;
      email_id: string;
      nome: string | null;
      r2_key: string;
      cnpj_beneficiario: string;
      valor_centavos: number;
      remetente: string | null;
      assunto: string | null;
    }>();

  let baixados = 0;
  let casados = 0;
  for (const a of results ?? []) {
    if (baixados >= TETO_LEITURAS) break;
    // Pré-filtro BARATO: existe AGORA uma nota que case por CNPJ+valor? Se não,
    // nem baixa o PDF (leitura de PDF é cara). Isso deixa a rodada leve.
    const cand = await buscarNotasCandidatas(
      env.DB,
      [a.cnpj_beneficiario],
      [a.cnpj_beneficiario.slice(0, 8)],
      a.valor_centavos
    );
    if (cand.length === 0) continue;

    const obj = await env.STORAGE.get(a.r2_key);
    if (!obj) continue;
    baixados++;
    const bytes = await obj.arrayBuffer();
    const r = await casarBoletoPdf(env, bytes, a.nome ?? 'anexo', {
      emailId: a.email_id,
      remetente: a.remetente,
      assunto: a.assunto,
      hash: a.hash,
    });
    // notas_json entra aqui TAMBÉM (a rota manual de reprocesso já gravava —
    // dois caminhos que fazem a mesma coisa não podem divergir: casamento por
    // SOMA sem a lista mostrava só a 1ª nota na tela). E o UPDATE é guardado
    // pelo resultado antigo: corrida com um casamento manual não sobrescreve.
    await env.DB.prepare(
      `UPDATE email_anexos SET resultado = ?, nota_id = ?, notas_json = ?,
              cnpj_beneficiario = COALESCE(?, cnpj_beneficiario),
              valor_centavos = COALESCE(?, valor_centavos),
              vencimento = COALESCE(?, vencimento)
        WHERE hash = ? AND resultado = 'pendente:sem_nota'`
    )
      .bind(r.resultado, r.notaId, r.notasJson ?? null, r.dados?.cnpj ?? null, r.dados?.valor ?? null, r.dados?.vencimento ?? null, a.hash)
      .run();
    if (r.resultado.startsWith('casado') || r.resultado.startsWith('descartado')) {
      if (r.resultado.startsWith('casado')) casados++;
      // Saiu da fila (casou OU as regras de hoje descartam) → o aviso DESTE
      // anexo sai da caixa junto, senão vira cobrança órfã no sino.
      await arquivarAvisoPendenteDoAnexo(env.DB, a.hash);
    }
  }
  return { baixados, casados };
}

/**
 * APLICA o casamento (o único lugar que escreve) — usado pela escada
 * automática E pelo "Casar com nota…" manual. Pra CADA nota: vencimento e PDF
 * entram só se estavam vazios (COALESCE — nunca sobrescreve o que o admin
 * pôs); `boleto_valor` SÓ quando `gravarValor` (nota única com valor provado
 * igual — parcela/soma/manual nunca, senão a fila "pra pagar" mentiria).
 * Auditado nota a nota.
 */
export async function aplicarCasamento(
  env: EnvBoletos,
  opts: {
    notas: NotaCandidata[];
    /** bytes do PDF do boleto (null = sem arquivo guardado, só dados) */
    bytes: ArrayBuffer | null;
    nome: string;
    vencimento: string | null;
    valorBoleto: number | null;
    remetente: string | null;
    gravarValor: boolean;
    /** true = escolhido pelo humano na tela (auditoria diz isso) */
    manual?: boolean;
  }
): Promise<{ notaId: string; notasJson: string }> {
  const agora = new Date().toISOString();
  const lote: D1PreparedStatement[] = [];

  for (const nota of opts.notas) {
    let r2Key: string | null = null;
    if (opts.bytes) {
      // um objeto POR nota (cada nota aponta o próprio boleto_r2_key)
      r2Key = `boletos-email/${nota.id}/${Date.now()}-${opts.nome.replace(/[^\w.\-]/g, '_')}`;
      await env.STORAGE.put(r2Key, opts.bytes, {
        httpMetadata: { contentType: 'application/pdf' },
      });
    }
    lote.push(
      env.DB.prepare(
        `UPDATE notas SET
            boleto_vencimento = COALESCE(boleto_vencimento, ?),
            boleto_valor = COALESCE(boleto_valor, ?),
            boleto_r2_key = COALESCE(boleto_r2_key, ?),
            atualizada_em = ?
          WHERE id = ? AND descartada = 0`
      ).bind(
        opts.vencimento,
        opts.gravarValor && opts.notas.length === 1 ? opts.valorBoleto : null,
        r2Key,
        agora,
        nota.id
      ),
      env.DB.prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         VALUES (?, ?, 'nota_editada', ?, NULL, ?, ?)`
      ).bind(
        crypto.randomUUID(),
        nota.id,
        JSON.stringify({
          origem: opts.manual ? 'boleto_email_manual' : 'boleto_email',
          remetente: opts.remetente,
          boleto_valor: opts.valorBoleto,
          boleto_vencimento: opts.vencimento,
          notas_do_boleto: opts.notas.map((n) => n.numero ?? 's/nº'),
          ja_tinha_vencimento: nota.boleto_vencimento !== null,
          arquivo: opts.nome,
        }),
        opts.manual ? 'boleto-email-manual' : 'boleto-email',
        agora
      )
    );
  }
  await env.DB.batch(lote);

  // Aviso no sino só no automático (manual foi o próprio Guilherme).
  if (!opts.manual) {
    if (opts.notas.length === 1) {
      await avisoCasado(
        env,
        opts.notas[0],
        opts.vencimento,
        opts.gravarValor ? null : opts.valorBoleto
      );
    } else {
      const lista = opts.notas.map((n) => `NF ${n.numero ?? 's/nº'}`).join(' + ');
      await criarAviso(env.DB, {
        tipo: 'boleto_casado',
        severidade: 'info',
        titulo: `Boleto de R$ ${((opts.valorBoleto ?? 0) / 100).toFixed(2).replace('.', ',')} casou com ${opts.notas.length} notas (${lista})${opts.vencimento ? ` — vence ${opts.vencimento.split('-').reverse().join('/')}` : ''}`,
        descricao:
          'O valor do boleto é a SOMA exata dessas notas do mesmo fornecedor. Vencimento e PDF entraram em cada uma; o valor de cada nota não foi alterado.',
        payload: { nota_id: opts.notas[0].id },
        chave: `boleto_casado:soma:${opts.notas.map((n) => n.id).join(':')}`.slice(0, 200),
      });
    }
  }

  return {
    notaId: opts.notas[0].id,
    notasJson: JSON.stringify(opts.notas.map((n) => ({ id: n.id, numero: n.numero }))),
  };
}

/** 4º degrau: notas ABERTAS (sem boleto anexado) das raízes do beneficiário. */
async function buscarNotasAbertasDaRaiz(
  db: D1Database,
  raizes: string[]
): Promise<NotaCandidata[]> {
  const marcadores = raizes.slice(0, 10).map(() => `substr(emitente_cnpj, 1, 8) = ?`).join(' OR ');
  const { results } = await db
    .prepare(
      `SELECT id, numero, emitente_nome, emitente_cnpj, valor, boleto_valor, boleto_vencimento, boleto_r2_key, status
         FROM notas
        WHERE descartada = 0
          AND status IN ('recebida', 'enviada_gestor', 'autorizada')
          AND boleto_r2_key IS NULL
          AND valor IS NOT NULL
          AND (${marcadores})
        ORDER BY criada_em DESC LIMIT 30`
    )
    .bind(...raizes.slice(0, 10))
    .all<NotaCandidata>();
  return results ?? [];
}

/** 2º estágio: notas pelos NÚMEROS candidatos (assunto/arquivo/texto).
 *  Casa também quando UM lado tem zero à esquerda e o outro não —
 *  `numerosCandidatos` já tira o zero da entrada; aqui a comparação por
 *  `CAST(numero AS INTEGER)` cobre o número gravado com zeros na nota. */
async function buscarNotasPorNumero(db: D1Database, numeros: string[]): Promise<NotaCandidata[]> {
  if (numeros.length === 0) return [];
  const lista = numeros.slice(0, 30);
  const marcadores = lista.map(() => '?').join(',');
  // Só compara por inteiro os candidatos puramente numéricos (evita CAST de
  // número de NFS-e alfanumérico virar match torto).
  const numsInt = lista.filter((n) => /^\d+$/.test(n)).map((n) => parseInt(n, 10));
  const marcadoresNum = numsInt.length > 0 ? numsInt.map(() => '?').join(',') : 'NULL';
  const { results } = await db
    .prepare(
      `SELECT id, numero, emitente_nome, emitente_cnpj, valor, boleto_valor, boleto_vencimento, boleto_r2_key, status
         FROM notas
        WHERE descartada = 0
          AND garantia = 0
          AND status IN ('recebida', 'enviada_gestor', 'autorizada', 'enviada_financeiro')
          AND (numero IN (${marcadores})
               OR (numero GLOB '[0-9]*' AND CAST(numero AS INTEGER) IN (${marcadoresNum})))
        ORDER BY criada_em DESC LIMIT 10`
    )
    .bind(...lista, ...numsInt)
    .all<NotaCandidata>();
  return results ?? [];
}

async function buscarNotasCandidatas(
  db: D1Database,
  cnpjs: string[],
  raizes: string[],
  valorCentavos: number
): Promise<NotaCandidata[]> {
  if (cnpjs.length === 0) return [];
  const marcCnpj = cnpjs.slice(0, 20).map(() => '?').join(',');
  // Raiz também (30/07): matriz cobrando pela filial / NFE e NFS-e de CNPJs
  // irmãos. CNPJ exato tem PRIORIDADE: se casar exato E por raiz, o ORDER BY
  // põe o exato primeiro e a regra do "1 candidato" segue estrita.
  const marcRaiz = raizes.slice(0, 10).map(() => `substr(emitente_cnpj, 1, 8) = ?`).join(' OR ');
  const { results } = await db
    .prepare(
      `SELECT id, numero, emitente_nome, emitente_cnpj, valor, boleto_valor, boleto_vencimento, boleto_r2_key, status
         FROM notas
        WHERE descartada = 0
          -- nota de GARANTIA nunca se paga: não pode casar com boleto (30/07)
          AND garantia = 0
          -- 'enviada_financeiro' entra: o boleto às vezes chega DEPOIS do
          -- pagamento ser encaminhado, e mesmo assim o PDF deve ficar na nota
          AND status IN ('recebida', 'enviada_gestor', 'autorizada', 'enviada_financeiro')
          AND (emitente_cnpj IN (${marcCnpj}) OR ${marcRaiz})
          AND (valor = ? OR boleto_valor = ?)
        ORDER BY (emitente_cnpj IN (${marcCnpj})) DESC, criada_em DESC LIMIT 5`
    )
    .bind(
      ...cnpjs.slice(0, 20),
      ...raizes.slice(0, 10),
      valorCentavos,
      valorCentavos,
      ...cnpjs.slice(0, 20)
    )
    .all<NotaCandidata>();
  const linhas = results ?? [];
  // Estrita: com CNPJ EXATO casando, os por-raiz saem da conta (não viram
  // ambiguidade artificial).
  const exatas = linhas.filter((n) => n.emitente_cnpj !== null && cnpjs.includes(n.emitente_cnpj));
  return exatas.length > 0 ? exatas : linhas;
}

async function avisoCasado(
  env: EnvBoletos,
  nota: NotaCandidata,
  vencimento: string | null,
  valorParcela: number | null
) {
  const parcelaTxt =
    valorParcela !== null && nota.valor
      ? ` (parcela de R$ ${(valorParcela / 100).toFixed(2).replace('.', ',')} — 1 de ${Math.round(nota.valor / valorParcela)})`
      : '';
  await criarAviso(env.DB, {
    tipo: 'boleto_casado',
    severidade: 'info',
    titulo: `Boleto casado com NF ${nota.numero ?? 's/nº'} · ${nota.emitente_nome ?? ''}${vencimento ? ` — vence ${vencimento.split('-').reverse().join('/')}` : ''}${parcelaTxt}`,
    descricao:
      'Chegou por email, foi lido pela linha digitável e anexado na nota. O vencimento só foi preenchido se estava vazio.',
    payload: { nota_id: nota.id },
    chave: `boleto_casado:${nota.id}:${vencimento ?? 'sem-venc'}`,
  });
}

async function avisoPendente(
  env: EnvBoletos,
  a: { titulo: string; descricao: string; chave: string; hash?: string | null }
) {
  await criarAviso(env.DB, {
    tipo: 'boleto_pendente',
    severidade: 'atencao',
    titulo: a.titulo,
    descricao: a.descricao,
    // O hash do anexo é a IDENTIDADE do aviso: sem ele, nenhum arquivamento
    // automático consegue apontar o aviso certo (era o furo que deixava 157
    // avisos abertos pra 134 pendências reais — 10/08).
    payload: a.hash ? { hash: a.hash } : undefined,
    chave: a.chave,
  });
}
