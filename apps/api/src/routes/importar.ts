// Rota de IMPORTAÇÃO automática (Fatia 2 da integração com o baixador de NFS-e).
//
// Diferente das rotas /api/notas (que exigem sessão de admin no navegador),
// esta é feita pra um SCRIPT rodando sozinho: autentica por uma CHAVE secreta
// (header X-API-Key = env.INGEST_API_KEY), fora do middleware de sessão. Ela
// recebe UM XML por chamada, lê a nota, pula duplicadas/eventos/notas próprias,
// e cadastra como "recebida" com o gestor apenas SUGERIDO — nada é enviado a
// ninguém (o admin tria na tela Notas). Reaproveita os helpers do notas.ts pra
// não duplicar a lógica de dedupe/sugestão/snapshot/enriquecimento.
//
// LIXEIRA (24/07/2026): nada mais é descartado em silêncio. Todo XML filtrado
// (posto, não-destinatário, evento, não reconhecido...) deixa RASTRO na tabela
// `descartes_importacao` + cópia no R2, com dedupe por hash. As categorias
// revisáveis aparecem na tela Lixeira e podem ser RECUPERADAS — o XML re-entra
// pelo MESMO processamento, só que ignorando os filtros (processarXmlImportado
// com ignorarFiltros=true, chamado por routes/descartes.ts).
import { Hono } from 'hono';
import { parseDocumentoFiscal, type DadosDocumentoFiscal } from '../lib/parser-fiscal';
import { parseNfseNacional } from '../lib/parser-nfse-nacional';
import { extrairNfseTextoComIa } from '../lib/ia-extracao';
import type { DadosDocumentoAmplo } from '../lib/parser-pdf';
import { normalizarCnpj, normalizarCnpjValido } from '../lib/cnpj';
import { escolherPlacaComFrota, calcularPlacaAusente } from '../lib/placa';
import { carregarFrota } from '../lib/frota';
import { filtrarNfeCombustivel } from '../lib/filtro-nfe';
import { processarEmailBoletos } from '../lib/email-boletos';
import { criarAviso, gerarAvisoPrecoEntrada, gerarAvisoAcordadoFurado, gerarAvisoFornecedorNovo } from '../lib/avisos';
import {
  autoAprovarSePermitido,
  backfillVencimentos,
  buscarDuplicata,
  sugerirGestor,
  sugerirPorFornecedor,
  buscarPossivelFilial,
  politicaDoFornecedor,
  memorizarFornecedor,
  sha256Hex,
  enriquecerNotaEmBackground,
  gerarEGuardarDanfe,
  carregarRegrasAtivas,
} from './notas';
import { escolherRegra } from '../lib/regras';
import { atribuirCanonicosDeNotas } from '../lib/canonico';
import { stmtInserirNotaItem } from '../lib/nota-itens.ts';
import { executarRodadaDfe } from '../lib/dfe-robo';
import { agendarEnvioSeLigado } from '../lib/janela-envio';
import { type MotivoRoteamento } from '../lib/roteamento';

type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
  TOKEN_SECRET: string;
  PUBLIC_BASE_URL: string;
  /** Chave da importação automática — `npx wrangler secret put INGEST_API_KEY` */
  INGEST_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  /** Certificado A1 (mTLS) pro robô de NF-e na nuvem — [[mtls_certificates]] */
  SEFAZ_CERT?: { fetch: (url: string, init?: RequestInit) => Promise<Response> };
};

const importarRouter = new Hono<{ Bindings: Bindings }>();

const TAMANHO_MAXIMO = 10 * 1024 * 1024; // 10 MB

// Raízes de CNPJ das empresas do grupo que RECEBEM as notas (tomadoras). Uma
// NFS-e cujo EMITENTE (prestador) é uma dessas foi EMITIDA pela própria empresa
// — não é conta a pagar, então é ignorada. Hoje só Barbieri (matriz + filial,
// mesma raiz). A Blue tem raiz própria e entra na Fatia 3 (multi-empresa).
const RAIZES_PROPRIAS = ['07063949'];

/** Comparação de chave em tempo ~constante (evita vazar tamanho/prefixo). */
function chavesConferem(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Autenticação por chave — TODAS as rotas deste router.
importarRouter.use('*', async (c, next) => {
  const esperada = c.env.INGEST_API_KEY;
  if (!esperada) {
    return c.json({ ok: false, erro: 'Importação não configurada no servidor.' }, 503);
  }
  const enviada = c.req.header('x-api-key');
  if (!enviada || !chavesConferem(enviada, esperada)) {
    return c.json({ ok: false, erro: 'Chave de importação inválida.' }, 401);
  }
  await next();
});

// ---------------------------------------------------------------------------
// Lixeira da importação — registro de TODO descarte (migration 0052)
// ---------------------------------------------------------------------------

export type CategoriaDescarte =
  | 'nao_reconhecido'
  | 'evento'
  | 'propria_empresa'
  | 'nota_de_entrada'
  | 'nao_destinatario'
  | 'combustivel_posto';

/** Categorias que valem revisão humana na tela Lixeira. As demais são lixo
 *  legítimo em volume — registradas, mas fora da tela por padrão.
 *  D-3 do plano Mesa (25/07): combustivel_posto SAIU da lista — eram ~350
 *  itens/semana virando pilha; agora o cron manda UM resumo semanal em R$ no
 *  sino (gerarResumoDescartes) e a Lixeira "Todas" continua com tudo +
 *  Recuperar. Revisável mesmo, só o raro: XML que ninguém conseguiu ler. */
const CATEGORIAS_REVISAVEIS: CategoriaDescarte[] = ['nao_reconhecido'];

type InfoDescarte = {
  categoria: CategoriaDescarte;
  motivo: string | null;
  tipo?: string | null;
  chave_acesso?: string | null;
  numero?: string | null;
  serie?: string | null;
  emitente_nome?: string | null;
  emitente_cnpj?: string | null;
  destinatario_cnpj?: string | null;
  valor?: number | null;
  data_emissao?: string | null;
  empresa_cnpj?: string | null;
  nome_arquivo?: string | null;
};

/**
 * Grava o rastro de um descarte: linha em `descartes_importacao` + XML no R2.
 * Dedupe por hash do arquivo (reenvio só incrementa visto_vezes). NUNCA lança —
 * falha aqui não pode derrubar a importação; devolve o id da linha (nova ou
 * existente) ou null quando não conseguiu registrar.
 */
async function registrarDescarte(
  env: Bindings,
  bytes: ArrayBuffer,
  info: InfoDescarte
): Promise<string | null> {
  try {
    const hash = await sha256Hex(bytes);
    const agora = new Date().toISOString();

    const existente = await env.DB.prepare('SELECT id FROM descartes_importacao WHERE hash = ?')
      .bind(hash)
      .first<{ id: string }>();
    if (existente) {
      await env.DB.prepare(
        'UPDATE descartes_importacao SET visto_vezes = visto_vezes + 1, atualizado_em = ? WHERE id = ?'
      )
        .bind(agora, existente.id)
        .run();
      return existente.id;
    }

    const id = crypto.randomUUID();
    const r2Key = `descartes/${agora.slice(0, 4)}/${id}.xml`;
    await env.STORAGE.put(r2Key, bytes, { httpMetadata: { contentType: 'application/xml' } });

    try {
      await env.DB.prepare(
        `INSERT INTO descartes_importacao (
           id, hash, categoria, motivo, revisavel, tipo, chave_acesso, numero, serie,
           emitente_nome, emitente_cnpj, destinatario_cnpj, valor, data_emissao,
           empresa_cnpj, nome_arquivo, xml_r2_key, status, nota_id, visto_vezes,
           criado_em, atualizado_em
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'descartado', NULL, 1, ?, ?)`
      )
        .bind(
          id,
          hash,
          info.categoria,
          info.motivo,
          CATEGORIAS_REVISAVEIS.includes(info.categoria) ? 1 : 0,
          info.tipo ?? null,
          info.chave_acesso ?? null,
          info.numero ?? null,
          info.serie ?? null,
          info.emitente_nome ?? null,
          info.emitente_cnpj ?? null,
          info.destinatario_cnpj ?? null,
          info.valor ?? null,
          info.data_emissao ?? null,
          info.empresa_cnpj ?? null,
          info.nome_arquivo ?? null,
          r2Key,
          agora,
          agora
        )
        .run();
    } catch (erro) {
      const mensagem = erro instanceof Error ? erro.message : String(erro);
      if (mensagem.includes('UNIQUE')) {
        // Corrida: outra chamada registrou o mesmo arquivo. Limpa o órfão do R2
        // e devolve a linha que ganhou.
        await env.STORAGE.delete(r2Key);
        const outro = await env.DB.prepare('SELECT id FROM descartes_importacao WHERE hash = ?')
          .bind(hash)
          .first<{ id: string }>();
        return outro?.id ?? null;
      }
      throw erro;
    }
    return id;
  } catch (erro) {
    console.error('registrarDescarte falhou (a importação segue normal):', erro);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Núcleo do processamento — compartilhado entre o POST /api/importar e a
// RECUPERAÇÃO da lixeira (routes/descartes.ts, com ignorarFiltros=true).
// ---------------------------------------------------------------------------

export type OpcoesImportacao = {
  nomeArquivo: string;
  /** Header X-Empresa-Cnpj cru (CNPJ da caixa/certificado de onde o XML saiu). */
  empresaCnpjHeader: string | null;
  ip: string | null;
  userAgent: string;
  /** Agenda trabalho em background sem travar a resposta. */
  waitUntil: (p: Promise<unknown>) => void;
  /** true = recuperação da lixeira: pula os filtros de descarte. */
  ignorarFiltros?: boolean;
  /**
   * Lista branca do EMAIL (29/07): exige que o destinatário da nota seja da
   * raiz do grupo (RAIZES_PROPRIAS) mesmo SEM o header X-Empresa-Cnpj — o
   * caminho do email não tem certificado pra dizer "quem somos", então a
   * régua é a raiz. Nota endereçada a outro CNPJ → lixeira (nao_destinatario).
   */
  exigirDestinatarioGrupo?: boolean;
};

export type ResultadoImportacao =
  | { resultado: 'erro'; http: 400 | 422; erro: string; descarte_id?: string | null }
  /** XML real que não conseguimos ler — ficou GUARDADO na lixeira (revisável). */
  | { resultado: 'guardado_lixeira'; motivo: string; descarte_id: string }
  | { resultado: 'ignorada'; motivo: string; detalhe?: string; descarte_id?: string | null }
  | { resultado: 'duplicada'; nota_id: string | null; status?: string }
  | {
      resultado: 'criada';
      nota_id: string;
      descartada: boolean;
      /** C1: true = a nota entrou JÁ autorizada por regra (kill switch ligado) */
      auto_aprovada: boolean;
      tipo: string;
      emitente_nome: string;
      valor: number | null;
      gestor_sugerido: string | null;
    };

export async function processarXmlImportado(
  env: Bindings,
  bytes: ArrayBuffer,
  opts: OpcoesImportacao
): Promise<ResultadoImportacao> {
  const nomeArquivo = opts.nomeArquivo;
  const ignorarFiltros = opts.ignorarFiltros === true;

  const xmlTexto = new TextDecoder().decode(bytes);
  // Descarta cedo o que claramente não é XML (evita gravar lixo).
  if (!xmlTexto.trimStart().startsWith('<')) {
    return { resultado: 'erro', http: 400, erro: 'O conteúdo não parece ser XML.' };
  }

  // --- lê a nota: NF-e/CT-e por estrutura > NFS-e nacional por estrutura >
  //     NFS-e municipal por IA (reserva). ---
  let dados: DadosDocumentoFiscal | DadosDocumentoAmplo;
  let origemLeitura: 'xml' | 'nfse-nacional' | 'ia';

  const nfeCte = parseDocumentoFiscal(xmlTexto);
  if (nfeCte.ok) {
    dados = nfeCte.dados;
    origemLeitura = 'xml';
  } else {
    const nfse = parseNfseNacional(xmlTexto);
    if (nfse.ok) {
      dados = nfse.dados;
      origemLeitura = 'nfse-nacional';
    } else if (nfse.motivo === 'evento') {
      // Evento (cancelamento/substituição): reconhecido e ignorado de propósito.
      const descarteId = ignorarFiltros
        ? null
        : await registrarDescarte(env, bytes, {
            categoria: 'evento',
            motivo: 'evento de NFS-e (cancelamento/substituicao)',
            empresa_cnpj: normalizarCnpjValido(opts.empresaCnpjHeader ?? '') ?? null,
            nome_arquivo: nomeArquivo,
          });
      return { resultado: 'ignorada', motivo: 'evento', descarte_id: descarteId };
    } else {
      // Não bateu NENHUMA estrutura conhecida. Tenta a IA; se nem ela ler, o
      // documento NÃO se perde: fica guardado na lixeira como revisável.
      let viaIa: Awaited<ReturnType<typeof extrairNfseTextoComIa>> = null;
      if (env.ANTHROPIC_API_KEY) {
        viaIa = await extrairNfseTextoComIa(xmlTexto, env.ANTHROPIC_API_KEY);
      }
      if (!viaIa || viaIa.valor === null) {
        const descarteId = ignorarFiltros
          ? null
          : await registrarDescarte(env, bytes, {
              categoria: 'nao_reconhecido',
              motivo: env.ANTHROPIC_API_KEY
                ? 'XML nao reconhecido (nem por estrutura, nem pela IA)'
                : 'XML nao reconhecido (IA indisponivel no servidor)',
              empresa_cnpj: normalizarCnpjValido(opts.empresaCnpjHeader ?? '') ?? null,
              nome_arquivo: nomeArquivo,
            });
        if (descarteId) {
          return {
            resultado: 'guardado_lixeira',
            motivo: 'nao_reconhecido',
            descarte_id: descarteId,
          };
        }
        // Sem registro (lixeira falhou ou recuperação): devolve o erro antigo —
        // o enviador guarda o arquivo na quarentena dele.
        return { resultado: 'erro', http: 422, erro: 'XML não reconhecido como nota fiscal.' };
      }
      dados = {
        tipo: 'nfse',
        chave_acesso: null,
        numero: viaIa.numero,
        serie: null,
        emitente_nome: viaIa.emitente_nome,
        emitente_cnpj: viaIa.emitente_cnpj,
        uf_emitente: viaIa.uf_emitente,
        valor: Math.round(viaIa.valor * 100),
        valor_bruto: viaIa.valor_bruto !== null ? Math.round(viaIa.valor_bruto * 100) : null,
        natureza_operacao: null,
        data_emissao: viaIa.data_emissao,
        vencimento: viaIa.vencimento,
      };
      origemLeitura = 'ia';
    }
  }

  // Normaliza o CNPJ do emitente (mesma regra do cadastro manual).
  let emitenteCnpj: string | null = null;
  if (dados.emitente_cnpj) {
    emitenteCnpj = normalizarCnpjValido(dados.emitente_cnpj) ?? normalizarCnpj(dados.emitente_cnpj);
  }

  const emitenteNome = (dados.emitente_nome || '').trim() || 'Prestador não identificado';
  const tipo = dados.tipo;
  const chaveAcesso = dados.chave_acesso;
  const numero = dados.numero;
  const serie = dados.serie;
  const valor = dados.valor;
  const valorBruto = 'valor_bruto' in dados ? dados.valor_bruto ?? null : null;
  const ufEmitente = dados.uf_emitente;
  // Mapa de fornecedores (Fase 1): cMun validado pela SEFAZ + nome + CEP.
  const emitenteCmun = 'emitente_cmun' in dados ? (dados.emitente_cmun ?? null) : null;
  const emitenteMunicipio = 'emitente_municipio' in dados ? (dados.emitente_municipio ?? null) : null;
  const emitenteCep = 'emitente_cep' in dados ? (dados.emitente_cep ?? null) : null;
  const naturezaOperacao = dados.natureza_operacao;
  const dataEmissao = dados.data_emissao;
  const empresaCnpjNormalizado = normalizarCnpjValido(opts.empresaCnpjHeader ?? '') ?? null;
  // Vencimento declarado no PRÓPRIO documento (dVenc da 1ª duplicata da NF-e,
  // ou o que a IA leu na NFS-e). Trilha A do plano Mesa (achado B1): antes era
  // jogado fora — o INSERT gravava NULL e 80% das autorizadas ficavam sem
  // vencimento, cegando a fila a pagar. Só aceita AAAA-MM-DD.
  const vencimentoDoc =
    'vencimento' in dados && typeof dados.vencimento === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dados.vencimento)
      ? dados.vencimento
      : null;

  // Campos comuns do registro de descarte (quando algum filtro pegar).
  const baseDescarte = {
    tipo,
    chave_acesso: chaveAcesso,
    numero,
    serie,
    emitente_nome: emitenteNome,
    emitente_cnpj: emitenteCnpj,
    valor,
    data_emissao: dataEmissao,
    empresa_cnpj: empresaCnpjNormalizado,
    nome_arquivo: nomeArquivo,
  };

  // Nota EMITIDA pela própria empresa (prestador = Barbieri) não é conta a pagar.
  if (!ignorarFiltros && emitenteCnpj && RAIZES_PROPRIAS.some((raiz) => emitenteCnpj!.startsWith(raiz))) {
    const descarteId = await registrarDescarte(env, bytes, {
      ...baseDescarte,
      categoria: 'propria_empresa',
      motivo: 'emitente e do proprio grupo (raiz propria)',
    });
    return { resultado: 'ignorada', motivo: 'emitida_pela_propria_empresa', descarte_id: descarteId };
  }

  // --- filtro "é NOSSA compra?" (só NF-e; CT-e e NFS-e não têm esses campos) ---
  // Duas coisas que o XML afirma e não dependem de interpretação:
  //
  //  1. tpNF = 0 (ENTRADA): o EMITENTE está recebendo mercadoria (devolução,
  //     retorno, remessa de volta). Não é conta a pagar nossa.
  //  2. destinatário ≠ nós: a distribuição da SEFAZ entrega no nosso DFe toda
  //     nota em que o nosso CNPJ aparece — inclusive quando somos só o
  //     TRANSPORTADOR da carga de outra empresa. Nesse caso o `dest/CNPJ` é o
  //     do cliente, não o nosso. Comparamos com o CNPJ da CAIXA em que a nota
  //     caiu (header X-Empresa-Cnpj, que o baixador manda = CNPJ do
  //     certificado), aceitando qualquer unidade do MESMO grupo (mesma raiz),
  //     pra nota endereçada a uma filial não ser barrada à toa.
  //
  // Sem o header (upload manual antigo) o item 2 não roda — não dá pra saber
  // quem "somos" naquele envio, e barrar no escuro seria pior que deixar passar.
  if (!ignorarFiltros && tipo === 'nfe') {
    const tipoOperacao = 'tipo_operacao' in dados ? dados.tipo_operacao : null;
    if (tipoOperacao === '0') {
      const descarteId = await registrarDescarte(env, bytes, {
        ...baseDescarte,
        categoria: 'nota_de_entrada',
        motivo: 'tpNF=0 (nota de ENTRADA do emitente - devolucao/retorno)',
      });
      return { resultado: 'ignorada', motivo: 'nota_de_entrada', descarte_id: descarteId };
    }

    const destinatarioCnpj = 'destinatario_cnpj' in dados ? dados.destinatario_cnpj : null;

    // Lista branca do EMAIL: destinatário precisa ser da raiz do grupo.
    // (O caminho do robô já cobre isso pelo header do certificado, abaixo.)
    if (
      opts.exigirDestinatarioGrupo &&
      destinatarioCnpj &&
      !RAIZES_PROPRIAS.some((raiz) => destinatarioCnpj.startsWith(raiz))
    ) {
      const descarteId = await registrarDescarte(env, bytes, {
        ...baseDescarte,
        categoria: 'nao_destinatario',
        motivo: `destinatario ${destinatarioCnpj} fora do grupo (chegou por email)`,
        destinatario_cnpj: destinatarioCnpj,
      });
      return {
        resultado: 'ignorada',
        motivo: 'nao_somos_destinatario',
        detalhe: `destinatário ${destinatarioCnpj} não é do grupo`,
        descarte_id: descarteId,
      };
    }

    const nossoCnpj = normalizarCnpj(opts.empresaCnpjHeader ?? '');
    if (nossoCnpj && destinatarioCnpj && destinatarioCnpj.slice(0, 8) !== nossoCnpj.slice(0, 8)) {
      const descarteId = await registrarDescarte(env, bytes, {
        ...baseDescarte,
        categoria: 'nao_destinatario',
        motivo: `destinatario ${destinatarioCnpj} (provavelmente so transportamos)`,
        destinatario_cnpj: destinatarioCnpj,
      });
      return {
        resultado: 'ignorada',
        motivo: 'nao_somos_destinatario',
        detalhe: `destinatário ${destinatarioCnpj} (provavelmente só transportamos)`,
        descarte_id: descarteId,
      };
    }
  }

  // --- filtro de combustível (Fatia 2 NF-e): só NF-e. Descarta a comprinha de
  // POSTO (diesel/arla/gasolina abaixo do limite); mantém o ESTOQUE (diesel
  // > R$5.500, arla > R$1.000) e qualquer nota não-combustível. Decisão de
  // dinheiro: roda no servidor (testável), não no baixador. ---
  if (!ignorarFiltros && tipo === 'nfe') {
    const itensNota = 'itens' in dados ? dados.itens : [];
    const filtro = filtrarNfeCombustivel(itensNota, emitenteNome);
    if (filtro.descartar) {
      const descarteId = await registrarDescarte(env, bytes, {
        ...baseDescarte,
        categoria: 'combustivel_posto',
        motivo: filtro.motivo,
      });
      return {
        resultado: 'ignorada',
        motivo: 'combustivel_posto',
        detalhe: filtro.motivo,
        descarte_id: descarteId,
      };
    }
  }

  // --- duplicidade: por chave quando existe; senão CNPJ + número + série ---
  const duplicata = await buscarDuplicata(env.DB, {
    chaveAcesso,
    cnpj: emitenteCnpj,
    numero,
    serie,
  });
  if (duplicata) {
    return { resultado: 'duplicada', nota_id: duplicata.id, status: duplicata.status };
  }

  // --- política do fornecedor (categoria/estoque/placa dispensada/resumo) ---
  // Lida ANTES do gestor: a avaliação de regra (abaixo) usa a categoria padrão.
  const politica = await politicaDoFornecedor(env.DB, emitenteCnpj);

  // --- gestor SUGERIDO: fornecedor (CNPJ) > filial (mesma raiz) > regra > UF ---
  let gestorId = await sugerirPorFornecedor(env.DB, emitenteCnpj);
  // Item 3 — carimbo de proveniência: guarda POR QUE foi pra essa pessoa.
  let motivoRoteamento: MotivoRoteamento | null = gestorId ? 'PADRAO_FORNECEDOR' : null;
  let motivoRef: string | null = null;
  if (!gestorId) {
    const filial = await buscarPossivelFilial(env.DB, emitenteCnpj);
    if (filial?.destinatario_id) {
      const ativo = await env.DB.prepare('SELECT id FROM gestores WHERE id = ? AND ativo = 1')
        .bind(filial.destinatario_id)
        .first();
      if (ativo) {
        gestorId = filial.destinatario_id;
        motivoRoteamento = 'FILIAL';
        motivoRef = filial.cnpj ?? null;
      }
    }
  }
  // Só o que veio de escolha humana registrada (padrão do fornecedor ou do
  // grupo/filial) pode ser APRENDIDO como padrão lá embaixo. O fallback de UF
  // NUNCA — era ele que gravava o gestor de manutenção como "padrão do
  // fornecedor" na 1ª nota via DFe (e o COALESCE do memorizarFornecedor
  // travava esse erro pra sempre; bug diagnosticado em 22/07/2026 — 152
  // fornecedores contaminados em produção).
  const gestorAprendivel = gestorId;

  // Etapa 6 + C1 do plano Mesa: MOTOR DE REGRAS na entrada automática.
  // PRECEDÊNCIA de aprovador (unificada com o /analisar em 25/07): padrão do
  // fornecedor > filial > REGRA > UF — a regra só preenche o vazio. A regra é
  // avaliada SEMPRE (com a categoria da POLÍTICA — o duplo-check anti-cascata é
  // inerente aqui, não há categoria digitada) porque ela também alimenta a
  // AUTO-aprovação lá embaixo, com os MESMOS 5 freios do cadastro manual.
  const dReg = dados as { itens_descricoes?: string[]; info_complementar?: string | null };
  const regraCasada = escolherRegra(await carregarRegrasAtivas(env.DB), {
    cnpj14: emitenteCnpj,
    categoria: politica?.categoria_padrao ?? null,
    valor,
    descricao: [
      ...(dReg.itens_descricoes ?? []),
      dReg.info_complementar ?? '',
      naturezaOperacao ?? '',
    ].join(' '),
  });
  if (!gestorId && regraCasada?.entao_gestor_id) {
    const ativo = await env.DB.prepare('SELECT id FROM gestores WHERE id = ? AND ativo = 1')
      .bind(regraCasada.entao_gestor_id)
      .first();
    if (ativo) {
      gestorId = regraCasada.entao_gestor_id;
      motivoRoteamento = 'REGRA';
      motivoRef = regraCasada.nome;
    }
  }
  if (!gestorId) {
    gestorId = await sugerirGestor(env.DB, ufEmitente);
    if (gestorId) {
      motivoRoteamento = 'POR_UF';
      motivoRef = ufEmitente ?? null;
    }
  }
  // EXCLUSIVIDADE rota de estoque × aprovador (0036): fornecedor marcado como
  // "Estoque (fila compartilhada)" manda a nota pra fila do estoque e ela NÃO
  // leva gestor. Antes só o MOTIVO era reescrito e o gestor_id resolvido pela
  // cadeia (fornecedor > filial > regra > UF) ficava gravado — o estoque
  // autorizava e a coluna Aprovador seguia mostrando o gestor da UF, como se
  // ele tivesse decidido (bug relatado em 28/07/2026).
  if (politica?.rota_estoque === 1) {
    motivoRoteamento = 'ROTA_ESTOQUE';
    motivoRef = null;
    gestorId = null;
  }

  // Tipo do gestor sugerido (pra regra do "falta a placa")
  let gestorEhManutencao = false;
  if (gestorId) {
    const g = await env.DB.prepare('SELECT tipo FROM gestores WHERE id = ?')
      .bind(gestorId)
      .first<{ tipo: string }>();
    gestorEhManutencao = g?.tipo === 'manutencao';
  }

  // (política já lida acima, antes do gestor)
  const categoria = politica?.categoria_padrao ?? null;
  const rotaEstoque = politica?.rota_estoque === 1 ? 1 : 0;
  const resumoInicial = politica?.resumo_padrao?.trim() || null;
  // Descarte por fornecedor (0037): fornecedor marcado -> a nota entra JA
  // ARQUIVADA (descartada=1), fora da fila principal, mas recuperavel.
  const descartar = politica?.descartar_importacao === 1;

  // --- placa: regex sobre o texto do XML, PREFERINDO a que está na frota
  // cadastrada (fonte da verdade — resolve "pescou a sequência errada"). A IA de
  // reforço roda no background. ---
  const frota = await carregarFrota(env.DB);
  const placa = escolherPlacaComFrota([xmlTexto], frota);
  const placaOrigem: 'regex' | null = placa ? 'regex' : null;
  const placaAusente = calcularPlacaAusente({
    temPlaca: placa !== null,
    gestorEhManutencao,
    placaDispensada: politica?.placa_dispensada === 1,
  });

  // Empresa (tomadora) dona da nota: vem do header X-Empresa-Cnpj que o
  // baixador manda (ele sabe de qual pasta/CNPJ o XML saiu). Normaliza; se vier
  // torto/ausente, fica NULL (empresa desconhecida) — não bloqueia o cadastro.
  const empresaCnpj = empresaCnpjNormalizado;

  // --- grava arquivo + snapshot no R2 ---
  const id = crypto.randomUUID();
  const agora = new Date().toISOString();
  const arquivoKey = `notas/${id}/documento.xml`;
  await env.STORAGE.put(arquivoKey, bytes, { httpMetadata: { contentType: 'application/xml' } });
  const snapshotHash = await sha256Hex(bytes);
  const snapshotKey = `snapshots/${agora.slice(0, 4)}/${id}/original.xml`;
  if (!(await env.STORAGE.head(snapshotKey))) {
    await env.STORAGE.put(snapshotKey, bytes, { httpMetadata: { contentType: 'application/xml' } });
  }

  // --- insere a nota (status "recebida") ---
  try {
    await env.DB.prepare(
      `INSERT INTO notas (
         id, tipo, chave_acesso, numero, serie, emitente_nome, emitente_cnpj, uf_emitente,
         emitente_cmun, emitente_municipio, emitente_cep,
         valor, valor_bruto, natureza_operacao, data_emissao, arquivo_r2_key, boleto_r2_key,
         boleto_vencimento, boleto_valor, gestor_id, recorrente, recorrencia, categoria,
         snapshot_hash, snapshot_r2_key, snapshot_criado_em, placa, placas, placa_origem, placa_ausente,
         estoque, rota_estoque, itens_json, resumo_ia, descartada, descartada_em, empresa_cnpj,
         motivo_roteamento, motivo_roteamento_ref, status, criada_em, atualizada_em
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?, 0, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?, ?, ?, ?, ?, ?, 'recebida', ?, ?)`
    )
      .bind(
        id,
        tipo,
        chaveAcesso,
        numero,
        serie,
        emitenteNome,
        emitenteCnpj,
        ufEmitente,
        emitenteCmun,
        emitenteMunicipio,
        emitenteCep,
        valor,
        valorBruto,
        naturezaOperacao,
        dataEmissao,
        arquivoKey,
        vencimentoDoc,
        gestorId,
        categoria,
        snapshotHash,
        snapshotKey,
        agora,
        placa,
        placa ? JSON.stringify([placa]) : null,
        placaOrigem,
        placaAusente,
        rotaEstoque,
        resumoInicial,
        descartar ? 1 : 0,
        descartar ? agora : null,
        empresaCnpj,
        // Item 3 — carimbo de proveniência: por que foi pra essa pessoa
        motivoRoteamento,
        motivoRef,
        agora,
        agora
      )
      .run();
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : String(erro);
    if (mensagem.includes('UNIQUE')) {
      // Corrida: outra chamada cadastrou a mesma nota. Limpa os órfãos e responde
      // como duplicada (a garantia final é a constraint do banco).
      await env.STORAGE.delete(arquivoKey);
      await env.STORAGE.delete(snapshotKey);
      const existente = await buscarDuplicata(env.DB, { chaveAcesso, cnpj: emitenteCnpj, numero, serie });
      return { resultado: 'duplicada', nota_id: existente?.id ?? null };
    }
    throw erro;
  }

  // --- auditoria: registra que veio da importação automática ---
  await env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, ?, 'upload', ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      id,
      JSON.stringify({
        nome_arquivo: nomeArquivo,
        tipo,
        origem: ignorarFiltros ? 'recuperacao_lixeira' : 'importacao',
        leitura: origemLeitura,
      }),
      opts.ip,
      opts.userAgent,
      agora
    )
    .run();

  // --- C1 do plano Mesa: AUTO-aprovação na entrada automática, com os MESMOS
  // 5 freios do cadastro manual (código único em autoAprovarSePermitido —
  // teto/opt-in/kill switch/exceções/auditoria condicionada). Fora dela: nota
  // descartada (fornecedor filtrado) e nota da fila do estoque (quem decide lá
  // é o pessoal do estoque). Em produção o kill switch nasce DESLIGADO — ligar
  // é decisão explícita na tela Regras (D-4). ---
  let autoAprovada = false;
  if (regraCasada && !descartar && rotaEstoque === 0) {
    try {
      await env.DB.prepare(
        `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
         VALUES (?, ?, 'regra_aplicada', ?, ?, ?, ?)`
      )
        .bind(
          crypto.randomUUID(),
          id,
          JSON.stringify({ regra_id: regraCasada.id, regra_nome: regraCasada.nome, origem: 'importacao' }),
          opts.ip,
          opts.userAgent,
          agora
        )
        .run();
    } catch (erro) {
      console.error('Auditoria da regra na importação falhou (segue):', erro);
    }
    autoAprovada = await autoAprovarSePermitido(env, {
      notaId: id,
      regra: regraCasada,
      valor,
      boletoValor: null,
      emitenteCnpj,
      numero,
      politica,
      ip: opts.ip,
      userAgent: opts.userAgent,
    });
  }

  // Item 1 — janela de arrependimento: a importação automática é a porta de
  // entrada principal, então é aqui que a janela mais rende (nota entra de
  // madrugada e já sai pro aprovador sozinha).
  if (!autoAprovada) {
    await agendarEnvioSeLigado(env.DB, {
      notaId: id,
      gestorId: rotaEstoque === 1 ? null : gestorId,
      rotaEstoque: rotaEstoque === 1,
      emitenteCnpj,
    });
  }

  // --- nota_itens (fundação do "O Olho" — controle de custo por item) ---
  // Esta é a entrada PRINCIPAL do sistema (DFe). Grava item a item da NF-e na
  // tabela paralela (quantidade/preço unitário/código que o parser agora
  // captura). Só NF-e tem itemização real. Falha aqui NÃO derruba o cadastro —
  // a nota já existe e a nota_itens pode ser reconstruída do snapshot depois.
  const itensParaCusto = 'itens' in dados ? dados.itens : [];
  if (tipo === 'nfe' && itensParaCusto.length > 0) {
    try {
      await env.DB.batch(
        itensParaCusto.map((it, idx) =>
          stmtInserirNotaItem(env.DB, { notaId: id, emitenteCnpj, criadaEm: agora }, it, idx)
        )
      );
      // Etapa 7: atribui o item canônico aos itens recém-gravados.
      await atribuirCanonicosDeNotas(env.DB, [id]);
    } catch (erro) {
      console.error('nota_itens (importação): falha ao gravar itens (nota já criada):', erro);
      // Monitor de gravação (0056) — mesmo aviso do cadastro manual; criarAviso
      // nunca lança, então a importação segue intacta.
      await criarAviso(env.DB, {
        tipo: 'itens_nao_gravados',
        severidade: 'atencao',
        titulo: 'Itens da nota não entraram no histórico de custo',
        descricao:
          'A nota foi importada normalmente, mas os itens não foram gravados no controle de custo. Rode "Reconstruir histórico" (área Custo → Itens) pra completar.',
        chave: `itens_nao_gravados:${id}`,
        payload: { nota_id: id },
      });
    }

    // Custo 2.0 (Fatia 2): defesa na entrada — se algum item veio acima do preço
    // padrão do próprio histórico, cai um aviso no sino. Em background, nunca
    // trava a importação; só APONTA (regra da casa).
    opts.waitUntil(
      Promise.all([
        gerarAvisoPrecoEntrada(env.DB, id).catch(() => false),
        gerarAvisoAcordadoFurado(env.DB, id).catch(() => false),
      ])
    );
  }

  // Custo 2.0 (Fatia 6): primeira nota deste CNPJ → aviso "fornecedor novo".
  // Vale pra qualquer tipo (não só NF-e com itens). Background, nunca trava.
  opts.waitUntil(gerarAvisoFornecedorNovo(env.DB, id).catch(() => false));

  // "Aprende pelo CNPJ" o destinatário (só na 1ª vez) — não bloqueia. Fornecedor
  // novo cuja sugestão veio só da UF fica com padrão VAZIO (gestorAprendivel
  // null): o cadastro nasce com o nome, e o padrão é decisão do admin.
  try {
    // Fornecedor de rota de estoque nunca aprende gestor (os dois são
    // exclusivos): senão a ficha ficaria com rota_estoque=1 E destinatário.
    await memorizarFornecedor(
      env.DB,
      emitenteCnpj,
      emitenteNome,
      rotaEstoque === 1 ? null : gestorAprendivel,
      {
        cmun: emitenteCmun,
        municipio: emitenteMunicipio,
      }
    );
  } catch (erro) {
    console.error('Falha ao memorizar fornecedor na importação (ignorada):', erro);
  }

  // Resumo de IA + placa em background (não trava a resposta). Não sobrescreve o
  // resumo padrão do fornecedor (UPDATE ... WHERE resumo_ia IS NULL).
  opts.waitUntil(
    enriquecerNotaEmBackground(env, id, {
      tipo,
      emitenteNome,
      emitenteCnpj,
      valor,
      naturezaOperacao,
      dataEmissao,
      gestorEhManutencao,
      placaJaEncontrada: placa !== null,
      itensDescricoes: [],
      infoComplementar: null,
      textoDocumento: xmlTexto,
    })
  );

  // DANFE (documento auxiliar) a partir do XML de NF-e — em background. Gera o
  // PDF que abre bonitinho no celular. montarDanfeNFe devolve null pra CT-e, então
  // isso só age em NF-e. Não trava a resposta nem quebra o cadastro se falhar.
  if (tipo === 'nfe') {
    opts.waitUntil(
      gerarEGuardarDanfe(env, id, xmlTexto).catch((erro) => {
        console.error('Geração do DANFE na importação falhou (não bloqueia):', erro);
        return null;
      })
    );
  }

  return {
    resultado: 'criada',
    nota_id: id,
    descartada: descartar,
    auto_aprovada: autoAprovada,
    tipo,
    emitente_nome: emitenteNome,
    valor,
    gestor_sugerido: gestorId,
  };
}

importarRouter.post('/', async (c) => {
  // Aceita DUAS formas de envio (o script usa a 1ª, mais simples/robusta):
  //  1) XML cru no corpo (Content-Type application/xml ou octet-stream) — o
  //     nome do arquivo pode vir no header X-Nome-Arquivo (opcional);
  //  2) multipart/form-data no campo 'arquivo' (curl, testes manuais).
  const contentType = (c.req.header('content-type') || '').toLowerCase();
  let bytes: ArrayBuffer;
  let nomeArquivo = c.req.header('x-nome-arquivo') || 'importado.xml';

  if (contentType.includes('multipart/form-data')) {
    let corpo: Record<string, string | File>;
    try {
      corpo = await c.req.parseBody();
    } catch {
      return c.json({ ok: false, erro: "Envie o XML no campo 'arquivo' (multipart)." }, 400);
    }
    const arquivo = corpo['arquivo'];
    if (!(arquivo instanceof File)) {
      return c.json({ ok: false, erro: "Envie o XML no campo 'arquivo'." }, 400);
    }
    if (arquivo.size > TAMANHO_MAXIMO) {
      return c.json({ ok: false, erro: 'Arquivo muito grande — o limite é 10 MB.' }, 400);
    }
    bytes = await arquivo.arrayBuffer();
    nomeArquivo = arquivo.name || nomeArquivo;
  } else {
    // Corpo cru: os bytes do XML direto.
    bytes = await c.req.arrayBuffer();
    if (bytes.byteLength === 0) {
      return c.json({ ok: false, erro: 'Corpo vazio — envie o XML no corpo da requisição.' }, 400);
    }
    if (bytes.byteLength > TAMANHO_MAXIMO) {
      return c.json({ ok: false, erro: 'Arquivo muito grande — o limite é 10 MB.' }, 400);
    }
  }

  const r = await processarXmlImportado(c.env, bytes, {
    nomeArquivo,
    empresaCnpjHeader: c.req.header('x-empresa-cnpj') ?? null,
    ip: c.req.header('cf-connecting-ip') ?? null,
    userAgent: 'importacao-automatica',
    waitUntil: (p) => {
      try {
        c.executionCtx.waitUntil(p);
      } catch {
        void p;
      }
    },
  });

  switch (r.resultado) {
    case 'erro':
      return c.json({ ok: false, erro: r.erro, descarte_id: r.descarte_id ?? undefined }, r.http);
    case 'guardado_lixeira':
      // O documento NÃO se perdeu: está na lixeira, revisável. Responde como
      // "descartada" (2xx) pro enviador avançar sem quarentena — a custódia
      // agora é do servidor.
      return c.json({ ok: true, resultado: 'descartada', motivo: r.motivo, descarte_id: r.descarte_id });
    case 'ignorada':
      return c.json({
        ok: true,
        resultado: 'ignorada',
        motivo: r.motivo,
        detalhe: r.detalhe,
        descarte_id: r.descarte_id ?? undefined,
      });
    case 'duplicada':
      return c.json({ ok: true, resultado: 'duplicada', nota_id: r.nota_id, status: r.status });
    case 'criada':
      return c.json(
        {
          ok: true,
          resultado: r.descartada ? 'descartada' : 'criada',
          nota_id: r.nota_id,
          status: r.auto_aprovada ? 'autorizada' : 'recebida',
          descartada: r.descartada,
          auto_aprovada: r.auto_aprovada,
          tipo: r.tipo,
          emitente_nome: r.emitente_nome,
          valor: r.valor,
          gestor_sugerido: r.gestor_sugerido,
        },
        201
      );
  }
});

// POST /api/importar/rodada (C3 do plano Mesa) — o baixador local reporta cada
// rodada por CNPJ: até onde leu (ultimo_nsu), o fim da fila da Receita
// (max_nsu), quantos salvou e se tomou 656. É a matéria-prima dos alarmes
// "robô mudo" e "filial sem conseguir baixar" (cron das 03:00). Falha aqui
// NUNCA derruba o robô — quem chama trata como melhor esforço.
importarRouter.post('/rodada', async (c) => {
  let corpo: {
    origem?: unknown;
    cnpj?: unknown;
    ultimo_nsu?: unknown;
    max_nsu?: unknown;
    novos?: unknown;
    bloqueado_656?: unknown;
  };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const origem = corpo.origem === 'nfse' ? 'nfse' : corpo.origem === 'nfe' ? 'nfe' : null;
  const cnpj = typeof corpo.cnpj === 'string' ? corpo.cnpj.replace(/\D/g, '') : '';
  if (!origem || cnpj.length !== 14) {
    return c.json({ ok: false, erro: "Informe origem ('nfe'|'nfse') e cnpj (14 dígitos)." }, 400);
  }
  const inteiro = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : null;

  await c.env.DB.prepare(
    `INSERT INTO robo_rodadas (id, origem, cnpj, ultimo_nsu, max_nsu, novos, bloqueado_656, criado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      origem,
      cnpj,
      inteiro(corpo.ultimo_nsu),
      inteiro(corpo.max_nsu),
      inteiro(corpo.novos) ?? 0,
      corpo.bloqueado_656 === true ? 1 : 0,
      new Date().toISOString()
    )
    .run();
  return c.json({ ok: true });
});

// POST /api/importar/nsus (C4 do plano Mesa) — o baixador manda os NSUs que
// RECEBEU (da rodada, ou o backfill único do que já está no disco). Vira o
// livro-razão: buraco na sequência = documento que não chegou. INSERT OR
// IGNORE (reenviar não duplica). Até 2000 por chamada; multi-VALUES de 20
// linhas (80 parâmetros < limite de 100 do D1) em batches de até 50 comandos.
importarRouter.post('/nsus', async (c) => {
  let corpo: { origem?: unknown; cnpj?: unknown; nsus?: unknown };
  try {
    corpo = await c.req.json();
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }
  const origem = corpo.origem === 'nfse' ? 'nfse' : corpo.origem === 'nfe' ? 'nfe' : null;
  const cnpj = typeof corpo.cnpj === 'string' ? corpo.cnpj.replace(/\D/g, '') : '';
  const brutos = Array.isArray(corpo.nsus) ? corpo.nsus : [];
  if (!origem || cnpj.length !== 14 || brutos.length === 0 || brutos.length > 2000) {
    return c.json(
      { ok: false, erro: "Informe origem ('nfe'|'nfse'), cnpj (14 dígitos) e nsus (1 a 2000 números)." },
      400
    );
  }
  const nsus = [...new Set(
    brutos
      .map((n) => (typeof n === 'number' && Number.isFinite(n) ? Math.floor(n) : null))
      .filter((n): n is number => n !== null && n > 0)
  )];
  if (nsus.length === 0) return c.json({ ok: false, erro: 'Nenhum NSU válido.' }, 400);

  const agora = new Date().toISOString();
  const POR_STMT = 20;
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < nsus.length; i += POR_STMT) {
    const bloco = nsus.slice(i, i + POR_STMT);
    const values = bloco.map(() => '(?, ?, ?, ?)').join(', ');
    stmts.push(
      c.env.DB.prepare(
        `INSERT OR IGNORE INTO nsu_ledger (origem, cnpj, nsu, criado_em) VALUES ${values}`
      ).bind(...bloco.flatMap((n) => [origem, cnpj, n, agora]))
    );
  }
  for (let i = 0; i < stmts.length; i += 50) {
    await c.env.DB.batch(stmts.slice(i, i + 50));
  }
  return c.json({ ok: true, recebidos: nsus.length });
});

// POST /api/importar/backfill-vencimentos — o MESMO backfill do admin, pela
// porta da chave de importação (Trilha A, achado B1): é reparo de dado que a
// própria importação deixou de gravar, então vive no mesmo domínio de
// confiança da chave. Idempotente; repetir com ?cursor= até terminar=true.
importarRouter.post('/backfill-vencimentos', async (c) => {
  const r = await backfillVencimentos(
    c.env,
    c.req.query('cursor') ?? null,
    c.req.header('cf-connecting-ip') ?? null
  );
  return c.json({ ok: true, ...r });
});

// POST /api/importar/danfse — recebe o DANFSe OFICIAL (PDF) que o baixador
// pegou da Receita e o associa à nota pela CHAVE. Guarda no R2 e grava em
// notas.danfe_r2_key (a mesma coluna do "documento visual"; pra NF-e ela é o
// DANFE gerado, pra NFS-e passa a ser o DANFSe oficial). Idempotente: reenviar
// o mesmo PDF só sobrescreve. O Worker não consegue buscar esse PDF sozinho
// (precisa de certificado/mTLS), por isso quem empurra é a máquina local.
importarRouter.post('/danfse', async (c) => {
  const chave = (c.req.header('x-chave') || '').replace(/\D/g, '');
  if (chave.length < 44) {
    return c.json({ ok: false, erro: 'Informe a chave da nota no header X-Chave.' }, 400);
  }

  const contentType = (c.req.header('content-type') || '').toLowerCase();
  if (!contentType.includes('application/pdf') && !contentType.includes('octet-stream')) {
    return c.json({ ok: false, erro: 'Envie o PDF no corpo (Content-Type application/pdf).' }, 400);
  }
  const bytes = await c.req.arrayBuffer();
  if (bytes.byteLength < 1000) {
    return c.json({ ok: false, erro: 'PDF vazio ou muito pequeno.' }, 400);
  }
  if (bytes.byteLength > TAMANHO_MAXIMO) {
    return c.json({ ok: false, erro: 'PDF muito grande — o limite é 10 MB.' }, 400);
  }
  // Confere a assinatura %PDF (evita gravar lixo com content-type mentiroso).
  const assinatura = new TextDecoder().decode(bytes.slice(0, 5));
  if (!assinatura.startsWith('%PDF')) {
    return c.json({ ok: false, erro: 'O conteúdo não é um PDF.' }, 400);
  }

  const nota = await c.env.DB.prepare(
    'SELECT id, data_emissao, danfe_r2_key FROM notas WHERE chave_acesso = ?'
  )
    .bind(chave)
    .first<{ id: string; data_emissao: string | null; danfe_r2_key: string | null }>();
  if (!nota) {
    return c.json({ ok: false, erro: 'Nota não encontrada por essa chave.' }, 404);
  }

  const agora = new Date().toISOString();
  const ano = (nota.data_emissao ?? agora).slice(0, 4);
  const chaveR2 = `danfe/${ano}/${nota.id}.pdf`;
  await c.env.STORAGE.put(chaveR2, bytes, { httpMetadata: { contentType: 'application/pdf' } });
  await c.env.DB.prepare('UPDATE notas SET danfe_r2_key = ?, atualizada_em = ? WHERE id = ?')
    .bind(chaveR2, agora, nota.id)
    .run();

  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, ?, 'danfe_gerado', ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      nota.id,
      JSON.stringify({ origem: 'oficial', fonte: 'danfse-adn' }),
      c.req.header('cf-connecting-ip') ?? null,
      'importacao-automatica',
      agora
    )
    .run();

  return c.json({ ok: true, nota_id: nota.id, substituido: nota.danfe_r2_key !== null });
});

// ---------------------------------------------------------------------------
// Robô de NF-e NA NUVEM (27/07/2026) — a rodada da distribuição DFe roda no
// cron horário (index.ts) e também pode ser disparada aqui, com a mesma chave
// de importação (útil pra teste e pra "puxar agora" sem esperar a hora).
// ---------------------------------------------------------------------------

/** Monta o callback de ingestão da rodada DFe: cada procNFe baixado entra
 *  pelo MESMO processarXmlImportado do POST /api/importar. */
export function ingestorDfe(
  env: Bindings,
  waitUntil: (p: Promise<unknown>) => void
): (bytes: ArrayBuffer, nomeArquivo: string, cnpjEmpresa: string) => Promise<{ resultado: string }> {
  return (bytes, nomeArquivo, cnpjEmpresa) =>
    processarXmlImportado(env, bytes, {
      nomeArquivo,
      empresaCnpjHeader: cnpjEmpresa,
      ip: null,
      userAgent: 'dfe-robo-nuvem',
      waitUntil,
    });
}

// Diagnóstico temporário do canal com a SEFAZ (mTLS vs rede): compara a mesma
// chamada com e sem o certificado. Protegido pela mesma chave de importação.
importarRouter.get('/teste-sefaz', async (c) => {
  const url = 'https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx';
  const resultado: Record<string, unknown> = {};
  // 1) GET simples SEM certificado (fetch normal) — mede alcance de rede
  try {
    const r1 = await fetch(url, { method: 'GET' });
    resultado.sem_cert = { status: r1.status, corpo: (await r1.text()).slice(0, 200) };
  } catch (e) {
    resultado.sem_cert = { erro: String(e) };
  }
  // 2) GET simples COM certificado (binding mTLS)
  try {
    if (!c.env.SEFAZ_CERT) throw new Error('binding ausente');
    const r2 = await c.env.SEFAZ_CERT.fetch(url, { method: 'GET' });
    resultado.com_cert = { status: r2.status, corpo: (await r2.text()).slice(0, 200) };
  } catch (e) {
    resultado.com_cert = { erro: String(e) };
  }
  return c.json({ ok: true, ...resultado });
});

importarRouter.post('/rodada-dfe', async (c) => {
  const waitUntil = (p: Promise<unknown>) => {
    try {
      c.executionCtx.waitUntil(p);
    } catch {
      void p;
    }
  };
  const resumos = await executarRodadaDfe(c.env, ingestorDfe(c.env, waitUntil));
  return c.json({ ok: true, cnpjs: resumos.length, resumos });
});

// POST /api/importar/email-teste — simula a chegada de um email no
// boletos@ (Email Routing não tem gatilho local): corpo = MIME cru, headers
// x-mail-from / x-mail-to. Mesma chave X-API-Key do robô. Serve pro e2e local
// e pra reprocessar um email problemático em produção sem esperar reenvio.
importarRouter.post('/email-teste', async (c) => {
  const raw = await c.req.arrayBuffer();
  if (raw.byteLength === 0) return c.json({ ok: false, erro: 'Envie o MIME cru no corpo.' }, 400);
  const waitUntil = (p: Promise<unknown>) => {
    try {
      c.executionCtx.waitUntil(p);
    } catch {
      void p;
    }
  };
  await processarEmailBoletos(
    c.env,
    raw,
    {
      from: c.req.header('x-mail-from') ?? 'teste@bluetransportes.com.br',
      to: c.req.header('x-mail-to') ?? 'boletos@boletosbluetransportes.com',
    },
    (bytes, nomeArquivo) =>
      processarXmlImportado(c.env, bytes, {
        nomeArquivo,
        empresaCnpjHeader: null,
        ip: null,
        userAgent: 'boleto-email',
        exigirDestinatarioGrupo: true,
        waitUntil,
      }).then((r) => ({
        resultado: r.resultado,
        nota_id: 'nota_id' in r ? r.nota_id : null,
      }))
  );
  const registro = await c.env.DB.prepare(
    'SELECT * FROM emails_recebidos ORDER BY criado_em DESC LIMIT 1'
  ).first();
  return c.json({ ok: true, email: registro });
});

export default importarRouter;
