// Rota de IMPORTAÇÃO automática (Fatia 2 da integração com o baixador de NFS-e).
//
// Diferente das rotas /api/notas (que exigem sessão de admin no navegador),
// esta é feita pra um SCRIPT rodando sozinho: autentica por uma CHAVE secreta
// (header X-API-Key = env.INGEST_API_KEY), fora do middleware de sessão. Ela
// recebe UM XML por chamada, lê a nota, pula duplicadas/eventos/notas próprias,
// e cadastra como "recebida" com o gestor apenas SUGERIDO — nada é enviado a
// ninguém (o admin tria na tela Notas). Reaproveita os helpers do notas.ts pra
// não duplicar a lógica de dedupe/sugestão/snapshot/enriquecimento.
import { Hono } from 'hono';
import { parseDocumentoFiscal, type DadosDocumentoFiscal } from '../lib/parser-fiscal';
import { parseNfseNacional } from '../lib/parser-nfse-nacional';
import { extrairNfseTextoComIa } from '../lib/ia-extracao';
import type { DadosDocumentoAmplo } from '../lib/parser-pdf';
import { normalizarCnpj, normalizarCnpjValido } from '../lib/cnpj';
import { escolherPlacaComFrota } from '../lib/placa';
import { carregarFrota } from '../lib/frota';
import { filtrarNfeCombustivel } from '../lib/filtro-nfe';
import {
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

type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
  TOKEN_SECRET: string;
  PUBLIC_BASE_URL: string;
  /** Chave da importação automática — `npx wrangler secret put INGEST_API_KEY` */
  INGEST_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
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

  const xmlTexto = new TextDecoder().decode(bytes);
  // Descarta cedo o que claramente não é XML (evita gravar lixo).
  if (!xmlTexto.trimStart().startsWith('<')) {
    return c.json({ ok: false, erro: 'O conteúdo não parece ser XML.' }, 400);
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
      return c.json({ ok: true, resultado: 'ignorada', motivo: 'evento' });
    } else if (c.env.ANTHROPIC_API_KEY) {
      const viaIa = await extrairNfseTextoComIa(xmlTexto, c.env.ANTHROPIC_API_KEY);
      if (!viaIa || viaIa.valor === null) {
        return c.json({ ok: false, erro: 'XML não reconhecido como nota fiscal.' }, 422);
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
    } else {
      return c.json({ ok: false, erro: 'XML não reconhecido como nota fiscal.' }, 422);
    }
  }

  // Normaliza o CNPJ do emitente (mesma regra do cadastro manual).
  let emitenteCnpj: string | null = null;
  if (dados.emitente_cnpj) {
    emitenteCnpj = normalizarCnpjValido(dados.emitente_cnpj) ?? normalizarCnpj(dados.emitente_cnpj);
  }

  // Nota EMITIDA pela própria empresa (prestador = Barbieri) não é conta a pagar.
  if (emitenteCnpj && RAIZES_PROPRIAS.some((raiz) => emitenteCnpj!.startsWith(raiz))) {
    return c.json({ ok: true, resultado: 'ignorada', motivo: 'emitida_pela_propria_empresa' });
  }

  const emitenteNome = (dados.emitente_nome || '').trim() || 'Prestador não identificado';
  const tipo = dados.tipo;
  const chaveAcesso = dados.chave_acesso;
  const numero = dados.numero;
  const serie = dados.serie;
  const valor = dados.valor;
  const valorBruto = 'valor_bruto' in dados ? dados.valor_bruto ?? null : null;
  const ufEmitente = dados.uf_emitente;
  const naturezaOperacao = dados.natureza_operacao;
  const dataEmissao = dados.data_emissao;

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
  if (tipo === 'nfe') {
    const tipoOperacao = 'tipo_operacao' in dados ? dados.tipo_operacao : null;
    if (tipoOperacao === '0') {
      return c.json({ ok: true, resultado: 'ignorada', motivo: 'nota_de_entrada' });
    }

    const destinatarioCnpj = 'destinatario_cnpj' in dados ? dados.destinatario_cnpj : null;
    const nossoCnpj = normalizarCnpj(c.req.header('x-empresa-cnpj') ?? '');
    if (nossoCnpj && destinatarioCnpj && destinatarioCnpj.slice(0, 8) !== nossoCnpj.slice(0, 8)) {
      return c.json({
        ok: true,
        resultado: 'ignorada',
        motivo: 'nao_somos_destinatario',
        detalhe: `destinatário ${destinatarioCnpj} (provavelmente só transportamos)`,
      });
    }
  }

  // --- filtro de combustível (Fatia 2 NF-e): só NF-e. Descarta a comprinha de
  // POSTO (diesel/arla/gasolina abaixo do limite); mantém o ESTOQUE (diesel
  // > R$5.500, arla > R$1.000) e qualquer nota não-combustível. Decisão de
  // dinheiro: roda no servidor (testável), não no baixador. ---
  if (tipo === 'nfe') {
    const itensNota = 'itens' in dados ? dados.itens : [];
    const filtro = filtrarNfeCombustivel(itensNota);
    if (filtro.descartar) {
      return c.json({ ok: true, resultado: 'ignorada', motivo: 'combustivel_posto', detalhe: filtro.motivo });
    }
  }

  // --- duplicidade: por chave quando existe; senão CNPJ + número + série ---
  const duplicata = await buscarDuplicata(c.env.DB, {
    chaveAcesso,
    cnpj: emitenteCnpj,
    numero,
    serie,
  });
  if (duplicata) {
    return c.json({ ok: true, resultado: 'duplicada', nota_id: duplicata.id, status: duplicata.status });
  }

  // --- política do fornecedor (categoria/estoque/placa dispensada/resumo) ---
  // Lida ANTES do gestor: a avaliação de regra (abaixo) usa a categoria padrão.
  const politica = await politicaDoFornecedor(c.env.DB, emitenteCnpj);

  // --- gestor SUGERIDO: fornecedor (CNPJ) > filial (mesma raiz) > regra > UF ---
  let gestorId = await sugerirPorFornecedor(c.env.DB, emitenteCnpj);
  if (!gestorId) {
    const filial = await buscarPossivelFilial(c.env.DB, emitenteCnpj);
    if (filial?.destinatario_id) {
      const ativo = await c.env.DB.prepare('SELECT id FROM gestores WHERE id = ? AND ativo = 1')
        .bind(filial.destinatario_id)
        .first();
      if (ativo) gestorId = filial.destinatario_id;
    }
  }
  // Só o que veio de escolha humana registrada (padrão do fornecedor ou do
  // grupo/filial) pode ser APRENDIDO como padrão lá embaixo. O fallback de UF
  // NUNCA — era ele que gravava o gestor de manutenção como "padrão do
  // fornecedor" na 1ª nota via DFe (e o COALESCE do memorizarFornecedor
  // travava esse erro pra sempre; bug diagnosticado em 22/07/2026 — 152
  // fornecedores contaminados em produção).
  const gestorAprendivel = gestorId;

  // Etapa 6: MOTOR DE REGRAS na entrada automática (antes só o cadastro
  // manual/lote avaliava — achado da Etapa 0). PRECEDÊNCIA no automático,
  // combinada com o Guilherme: padrão do fornecedor > REGRA (palavra-chave na
  // descrição, CNPJ, valor…) > UF/manutenção. A regra aqui só SUGERE gestor —
  // auto-aprovação NÃO roda na importação (freios da Fase 4 ficam no fluxo
  // com revisão humana).
  if (!gestorId) {
    const dReg = dados as { itens_descricoes?: string[]; info_complementar?: string | null };
    const regraImportacao = escolherRegra(await carregarRegrasAtivas(c.env.DB), {
      cnpj14: emitenteCnpj,
      categoria: politica?.categoria_padrao ?? null,
      valor,
      descricao: [
        ...(dReg.itens_descricoes ?? []),
        dReg.info_complementar ?? '',
        naturezaOperacao ?? '',
      ].join(' '),
    });
    if (regraImportacao?.entao_gestor_id) {
      const ativo = await c.env.DB.prepare('SELECT id FROM gestores WHERE id = ? AND ativo = 1')
        .bind(regraImportacao.entao_gestor_id)
        .first();
      if (ativo) gestorId = regraImportacao.entao_gestor_id;
    }
  }
  if (!gestorId) gestorId = await sugerirGestor(c.env.DB, ufEmitente);

  // Tipo do gestor sugerido (pra regra do "falta a placa")
  let gestorEhManutencao = false;
  if (gestorId) {
    const g = await c.env.DB.prepare('SELECT tipo FROM gestores WHERE id = ?')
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
  const frota = await carregarFrota(c.env.DB);
  const placa = escolherPlacaComFrota([xmlTexto], frota);
  const placaOrigem: 'regex' | null = placa ? 'regex' : null;
  const placaAusente =
    placa === null && gestorEhManutencao && politica?.placa_dispensada !== 1 ? 1 : 0;

  // Empresa (tomadora) dona da nota: vem do header X-Empresa-Cnpj que o
  // baixador manda (ele sabe de qual pasta/CNPJ o XML saiu). Normaliza; se vier
  // torto/ausente, fica NULL (empresa desconhecida) — não bloqueia o cadastro.
  const empresaCnpj = normalizarCnpjValido(c.req.header('x-empresa-cnpj') || '') ?? null;

  // --- grava arquivo + snapshot no R2 ---
  const id = crypto.randomUUID();
  const agora = new Date().toISOString();
  const arquivoKey = `notas/${id}/documento.xml`;
  await c.env.STORAGE.put(arquivoKey, bytes, { httpMetadata: { contentType: 'application/xml' } });
  const snapshotHash = await sha256Hex(bytes);
  const snapshotKey = `snapshots/${agora.slice(0, 4)}/${id}/original.xml`;
  if (!(await c.env.STORAGE.head(snapshotKey))) {
    await c.env.STORAGE.put(snapshotKey, bytes, { httpMetadata: { contentType: 'application/xml' } });
  }

  // --- insere a nota (status "recebida") ---
  try {
    await c.env.DB.prepare(
      `INSERT INTO notas (
         id, tipo, chave_acesso, numero, serie, emitente_nome, emitente_cnpj, uf_emitente,
         valor, valor_bruto, natureza_operacao, data_emissao, arquivo_r2_key, boleto_r2_key,
         boleto_vencimento, boleto_valor, gestor_id, recorrente, recorrencia, categoria,
         snapshot_hash, snapshot_r2_key, snapshot_criado_em, placa, placas, placa_origem, placa_ausente,
         estoque, rota_estoque, itens_json, resumo_ia, descartada, descartada_em, empresa_cnpj, status, criada_em, atualizada_em
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, 0, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?, ?, ?, ?, 'recebida', ?, ?)`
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
        valor,
        valorBruto,
        naturezaOperacao,
        dataEmissao,
        arquivoKey,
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
        agora,
        agora
      )
      .run();
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : String(erro);
    if (mensagem.includes('UNIQUE')) {
      // Corrida: outra chamada cadastrou a mesma nota. Limpa os órfãos e responde
      // como duplicada (a garantia final é a constraint do banco).
      await c.env.STORAGE.delete(arquivoKey);
      await c.env.STORAGE.delete(snapshotKey);
      const existente = await buscarDuplicata(c.env.DB, { chaveAcesso, cnpj: emitenteCnpj, numero, serie });
      return c.json({ ok: true, resultado: 'duplicada', nota_id: existente?.id ?? null });
    }
    throw erro;
  }

  // --- auditoria: registra que veio da importação automática ---
  await c.env.DB.prepare(
    `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
     VALUES (?, ?, 'upload', ?, ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      id,
      JSON.stringify({ nome_arquivo: nomeArquivo, tipo, origem: 'importacao', leitura: origemLeitura }),
      c.req.header('cf-connecting-ip') ?? null,
      'importacao-automatica',
      agora
    )
    .run();

  // --- nota_itens (fundação do "O Olho" — controle de custo por item) ---
  // Esta é a entrada PRINCIPAL do sistema (DFe). Grava item a item da NF-e na
  // tabela paralela (quantidade/preço unitário/código que o parser agora
  // captura). Só NF-e tem itemização real. Falha aqui NÃO derruba o cadastro —
  // a nota já existe e a nota_itens pode ser reconstruída do snapshot depois.
  const itensParaCusto = 'itens' in dados ? dados.itens : [];
  if (tipo === 'nfe' && itensParaCusto.length > 0) {
    try {
      await c.env.DB.batch(
        itensParaCusto.map((it, idx) =>
          c.env.DB.prepare(
            `INSERT INTO nota_itens
               (id, nota_id, emitente_cnpj, indice, codigo, ncm, descricao,
                descricao_base, unidade, quantidade_e4, valor_unitario_e6,
                valor_total, criada_em)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            crypto.randomUUID(),
            id,
            emitenteCnpj,
            idx,
            it.codigo ?? null,
            it.ncm ?? null,
            it.descricao,
            it.descricao_base ?? null,
            it.unidade ?? null,
            it.quantidade_e4 ?? null,
            it.valor_unitario_e6 ?? null,
            it.valor ?? null,
            agora
          )
        )
      );
      // Etapa 7: atribui o item canônico aos itens recém-gravados.
      await atribuirCanonicosDeNotas(c.env.DB, [id]);
    } catch (erro) {
      console.error('nota_itens (importação): falha ao gravar itens (nota já criada):', erro);
    }
  }

  // "Aprende pelo CNPJ" o destinatário (só na 1ª vez) — não bloqueia. Fornecedor
  // novo cuja sugestão veio só da UF fica com padrão VAZIO (gestorAprendivel
  // null): o cadastro nasce com o nome, e o padrão é decisão do admin.
  try {
    await memorizarFornecedor(c.env.DB, emitenteCnpj, emitenteNome, gestorAprendivel);
  } catch (erro) {
    console.error('Falha ao memorizar fornecedor na importação (ignorada):', erro);
  }

  // Resumo de IA + placa em background (não trava a resposta). Não sobrescreve o
  // resumo padrão do fornecedor (UPDATE ... WHERE resumo_ia IS NULL).
  const enriquecer = enriquecerNotaEmBackground(c.env, id, {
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
  });
  try {
    c.executionCtx.waitUntil(enriquecer);
  } catch {
    void enriquecer;
  }

  // DANFE (documento auxiliar) a partir do XML de NF-e — em background. Gera o
  // PDF que abre bonitinho no celular. montarDanfeNFe devolve null pra CT-e, então
  // isso só age em NF-e. Não trava a resposta nem quebra o cadastro se falhar.
  if (tipo === 'nfe') {
    const gerarDanfe = gerarEGuardarDanfe(c.env, id, xmlTexto).catch((erro) => {
      console.error('Geração do DANFE na importação falhou (não bloqueia):', erro);
      return null;
    });
    try {
      c.executionCtx.waitUntil(gerarDanfe);
    } catch {
      void gerarDanfe;
    }
  }

  return c.json({
    ok: true,
    resultado: descartar ? 'descartada' : 'criada',
    nota_id: id,
    status: 'recebida',
    descartada: descartar,
    tipo,
    emitente_nome: emitenteNome,
    valor,
    gestor_sugerido: gestorId,
  }, 201);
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

export default importarRouter;
