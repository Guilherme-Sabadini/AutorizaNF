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
import {
  lerLinhaDigitavel,
  cnpjsBeneficiario,
  vencimentoDoTexto,
  ehPagadorBarbieri,
  numerosCandidatos,
  valorExplicaNota,
  combinacoesQueSomam,
  type BoletoLido,
} from './boleto';

/** Domínios de remetente aceitos (o encaminhador é a caixa do Guilherme). */
const DOMINIOS_ACEITOS = ['bluetransportes.com.br', 'boletosbluetransportes.com'];
/** Teto do email inteiro (o Email Routing entrega até ~25 MB). */
const MAX_EMAIL_BYTES = 20 * 1024 * 1024;
const MAX_ANEXOS = 15;

type EnvBoletos = {
  DB: D1Database;
  STORAGE: R2Bucket;
};

type IngestorXml = (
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

function remetenteAceito(endereco: string | null | undefined): boolean {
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
  ingerirXml: IngestorXml
): Promise<void> {
  const emailId = crypto.randomUUID();
  const agora = new Date().toISOString();
  const contas = { anexos: 0, casados: 0, pendentes: 0, xml: 0, duplicados: 0 };
  let remetente = meta.from;
  let assunto: string | null = null;
  let status: 'processado' | 'ignorado' | 'erro' = 'processado';
  let detalhe: string | null = null;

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
        if (anexos.length === 0) {
          status = 'ignorado';
          detalhe = 'sem anexos';
        }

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
            });
            resultado = casamento.resultado;
            notaId = casamento.notaId;
            dados = casamento.dados;
            notasJson = casamento.notasJson ?? null;
            if (casamento.resultado.startsWith('casado')) contas.casados++;
            else if (casamento.resultado.startsWith('pendente')) contas.pendentes++;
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
        }
      }
    }
  } catch (erro) {
    status = 'erro';
    detalhe = erro instanceof Error ? erro.message.slice(0, 300) : String(erro).slice(0, 300);
    console.error('processarEmailBoletos falhou:', erro);
  }

  try {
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
  origem: { emailId: string; remetente: string | null; assunto: string | null }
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

  // ---------------- ESCADA DE CASAMENTO (30/07) ----------------
  // Para na PRIMEIRA regra que casa; qualquer ambiguidade vira pendência —
  // o sistema nunca chuta. Degraus, do mais forte pro mais fraco:
  //  1. CNPJ do beneficiário (ou RAIZ — matriz cobra pela filial) + valor exato
  //  2. NÚMERO da nota (assunto/arquivo/texto) + prova de valor (exato/parcela)
  //  3. NÚMERO da nota + CNPJ/raiz do beneficiário = emitente (dupla âncora)
  //  4. SOMA exata: boleto = 2..4 notas ABERTAS do fornecedor (uma combinação só)
  //  5. Nada → pendente com "Casar com nota…" (decisão humana, absoluta)
  const raizes = [...new Set(cnpjs.map((c) => c.slice(0, 8)))];

  // 1º degrau: CNPJ/raiz + valor exato (o caso simples).
  let candidatas = await buscarNotasCandidatas(env.DB, cnpjs, raizes, boleto.valor);
  let viaParcela = false;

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
  });
  return { resultado: 'pendente:ambiguo', notaId: null, dados };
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

/** 2º estágio: notas pelos NÚMEROS candidatos (assunto/arquivo/texto). */
async function buscarNotasPorNumero(db: D1Database, numeros: string[]): Promise<NotaCandidata[]> {
  if (numeros.length === 0) return [];
  const marcadores = numeros.slice(0, 30).map(() => '?').join(',');
  const { results } = await db
    .prepare(
      `SELECT id, numero, emitente_nome, emitente_cnpj, valor, boleto_valor, boleto_vencimento, boleto_r2_key, status
         FROM notas
        WHERE descartada = 0
          AND status IN ('recebida', 'enviada_gestor', 'autorizada')
          AND numero IN (${marcadores})
        ORDER BY criada_em DESC LIMIT 10`
    )
    .bind(...numeros.slice(0, 30))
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
          AND status IN ('recebida', 'enviada_gestor', 'autorizada')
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
  a: { titulo: string; descricao: string; chave: string }
) {
  await criarAviso(env.DB, {
    tipo: 'boleto_pendente',
    severidade: 'atencao',
    titulo: a.titulo,
    descricao: a.descricao,
    chave: a.chave,
  });
}
