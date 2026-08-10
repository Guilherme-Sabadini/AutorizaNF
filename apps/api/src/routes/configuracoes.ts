// Rotas de Configurações gerais (Etapa 4) — protegidas por sessão admin.
// GET devolve tudo já com os padrões; PUT valida e grava só o que veio.
import { Hono } from 'hono';
import {
  lerConfiguracoes,
  normalizarPrefixoGuia,
  TIPOS_AVISO,
  type Configuracoes,
} from '../lib/configuracoes';
import { gastoDeHoje } from '../lib/ia-orcamento';

type Bindings = {
  DB: D1Database;
};

const configuracoesRouter = new Hono<{ Bindings: Bindings }>();

// GET /api/configuracoes — todas as chaves, mescladas com os padrões.
// `ia_gasto_hoje` alimenta o painel "IA hoje" da tela (freio de custo 10/08).
configuracoesRouter.get('/', async (c) => {
  const [config, iaGastoHoje] = await Promise.all([
    lerConfiguracoes(c.env.DB),
    gastoDeHoje(c.env.DB),
  ]);
  return c.json({ ok: true, configuracoes: config, ia_gasto_hoje: iaGastoHoje });
});

// ---------------------------------------------------------------------------
// LINTER DO ROTEAMENTO (item 13 do plano de automação) — inspiração: os
// "errors" do CODEOWNERS do GitHub, que apontam dono inexistente em vez de
// falhar em silêncio.
//
// A auditoria de 26/07/2026 achou À MÃO coisas como fornecedor com rota de
// estoque E destinatário ao mesmo tempo, e nota enviada sem token ativo. Isso
// tem que ser CONTÍNUO: configuração incoerente vira erro visível, não
// silêncio que só aparece quando uma nota some da fila de alguém.
//
// É só LEITURA — nenhum conserto automático (cada caso pede decisão humana).
// ---------------------------------------------------------------------------

type ProblemaRoteamento = {
  tipo: string;
  severidade: 'alta' | 'media';
  titulo: string;
  detalhe: string;
  /** Pra onde ir resolver (rota do front) */
  onde: string;
};

configuracoesRouter.get('/linter-roteamento', async (c) => {
  const problemas: ProblemaRoteamento[] = [];

  const [regrasRes, gestoresRes, fornRes, delegRes, notasSemToken, categoriasRes] =
    await c.env.DB.batch([
      c.env.DB.prepare(
        `SELECT r.id, r.nome, r.entao_gestor_id, r.entao_categoria, g.nome AS gestor_nome, g.ativo AS gestor_ativo
           FROM regras r LEFT JOIN gestores g ON g.id = r.entao_gestor_id
          WHERE r.ativa = 1`
      ),
      c.env.DB.prepare(`SELECT id, nome, tipo, ufs, ativo FROM gestores`),
      c.env.DB.prepare(
        `SELECT f.id, f.nome, f.cnpj, f.destinatario_id, f.rota_estoque, g.nome AS dest_nome, g.ativo AS dest_ativo
           FROM fornecedores f LEFT JOIN gestores g ON g.id = f.destinatario_id
          WHERE f.destinatario_id IS NOT NULL OR f.rota_estoque = 1`
      ),
      c.env.DB.prepare(
        `SELECT d.id, d.gestor_id, d.suplente_id, d.fim, gs.nome AS suplente_nome, gs.ativo AS suplente_ativo
           FROM delegacoes d LEFT JOIN gestores gs ON gs.id = d.suplente_id
          WHERE d.fim >= date('now')`
      ),
      c.env.DB.prepare(
        `SELECT n.id, n.numero, n.emitente_nome, g.nome AS gestor_nome
           FROM notas n LEFT JOIN gestores g ON g.id = n.gestor_id
          WHERE n.status = 'enviada_gestor' AND n.descartada = 0
            AND NOT EXISTS (SELECT 1 FROM tokens t WHERE t.nota_id = n.id AND t.status = 'ativo')
          LIMIT 20`
      ),
      c.env.DB.prepare(`SELECT nome FROM categorias`),
    ]);

  // 1. Regra ativa apontando pra aprovador inativo/inexistente — a regra
  //    "funciona" mas o destino dela é fantasma (o cadastro simplesmente
  //    ignora o aprovador e a nota cai na UF, sem ninguém perceber).
  for (const r of (regrasRes.results ?? []) as {
    id: string;
    nome: string;
    entao_gestor_id: string | null;
    entao_categoria: string | null;
    gestor_nome: string | null;
    gestor_ativo: number | null;
  }[]) {
    if (r.entao_gestor_id && (r.gestor_nome === null || r.gestor_ativo !== 1)) {
      problemas.push({
        tipo: 'regra_aprovador_invalido',
        severidade: 'alta',
        titulo: `Regra “${r.nome}” aponta pra aprovador ${r.gestor_nome ? 'INATIVO' : 'que não existe mais'}`,
        detalhe: r.gestor_nome
          ? `O aprovador ${r.gestor_nome} está desativado — a regra não consegue rotear e a nota cai no fallback de UF.`
          : 'O aprovador foi excluído. Edite a regra e escolha outro.',
        onde: '/regras',
      });
    }
  }
  const categoriasSet = new Set(
    ((categoriasRes.results ?? []) as { nome: string }[]).map((x) => x.nome.trim().toLowerCase())
  );
  for (const r of (regrasRes.results ?? []) as { nome: string; entao_categoria: string | null }[]) {
    if (r.entao_categoria && !categoriasSet.has(r.entao_categoria.trim().toLowerCase())) {
      problemas.push({
        tipo: 'regra_categoria_invalida',
        severidade: 'media',
        titulo: `Regra “${r.nome}” classifica numa categoria que não existe mais`,
        detalhe: `A categoria “${r.entao_categoria}” foi excluída — a classificação não vai acontecer.`,
        onde: '/regras',
      });
    }
  }

  // 2. UFs: órfã (ninguém de manutenção atende) e duplicada (2+ atendem).
  const porUf = new Map<string, string[]>();
  for (const g of (gestoresRes.results ?? []) as {
    nome: string;
    tipo: string;
    ufs: string | null;
    ativo: number;
  }[]) {
    if (g.tipo !== 'manutencao' || g.ativo !== 1) continue;
    try {
      const ufs = JSON.parse(g.ufs ?? '[]');
      if (Array.isArray(ufs)) {
        for (const uf of ufs) porUf.set(String(uf), [...(porUf.get(String(uf)) ?? []), g.nome]);
      }
    } catch {
      // ufs corrompido: reporta como problema
      problemas.push({
        tipo: 'gestor_ufs_corrompido',
        severidade: 'media',
        titulo: `As UFs do gestor ${g.nome} estão ilegíveis`,
        detalhe: 'O campo de UFs não é uma lista válida — reabra e salve as UFs dele.',
        onde: '/configuracoes',
      });
    }
  }
  const TODAS_UFS = [
    'AC','AL','AM','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT','PA','PB','PE','PI','PR',
    'RJ','RN','RO','RR','RS','SC','SE','SP','TO',
  ];
  const orfas = TODAS_UFS.filter((uf) => !porUf.has(uf));
  if (orfas.length > 0) {
    problemas.push({
      tipo: 'uf_orfa',
      severidade: 'alta',
      titulo: `${orfas.length} UF(s) sem gestor de manutenção`,
      detalhe: `Nota de ${orfas.join(', ')} entra sem aprovador sugerido e fica parada na sua triagem.`,
      onde: '/configuracoes',
    });
  }
  const duplicadas = [...porUf.entries()].filter(([, nomes]) => nomes.length > 1);
  if (duplicadas.length > 0) {
    problemas.push({
      tipo: 'uf_duplicada',
      severidade: 'media',
      titulo: `${duplicadas.length} UF(s) atendidas por mais de um gestor`,
      detalhe: duplicadas
        .map(([uf, nomes]) => `${uf}: ${nomes.join(' e ')}`)
        .join(' · ')
        .slice(0, 300),
      onde: '/configuracoes',
    });
  }

  // 3. Fornecedor com rota de estoque E destinatário (são exclusivos — foi
  //    exatamente o caso legado que a auditoria de 26/07 limpou à mão).
  for (const f of (fornRes.results ?? []) as {
    id: string;
    nome: string;
    destinatario_id: string | null;
    rota_estoque: number;
    dest_nome: string | null;
    dest_ativo: number | null;
  }[]) {
    if (f.rota_estoque === 1 && f.destinatario_id) {
      problemas.push({
        tipo: 'fornecedor_rota_e_destinatario',
        severidade: 'media',
        titulo: `${f.nome} tem rota de Estoque E aprovador padrão ao mesmo tempo`,
        detalhe: `A rota de estoque vence, então o aprovador ${f.dest_nome ?? '(?)'} nunca é usado. Abra a ficha e escolha um dos dois.`,
        onde: `/fornecedores/${f.id}`,
      });
    }
    if (f.destinatario_id && (f.dest_nome === null || f.dest_ativo !== 1)) {
      problemas.push({
        tipo: 'fornecedor_aprovador_invalido',
        severidade: 'alta',
        titulo: `${f.nome} aponta pra aprovador ${f.dest_nome ? 'INATIVO' : 'inexistente'}`,
        detalhe: 'As notas novas desse CNPJ não vão pra ninguém — escolha outro aprovador padrão.',
        onde: `/fornecedores/${f.id}`,
      });
    }
  }

  // 4. Delegação vigente com suplente inativo (o resolver ignora — a
  //    delegação existe no papel e não acontece na prática).
  for (const d of (delegRes.results ?? []) as {
    suplente_nome: string | null;
    suplente_ativo: number | null;
    fim: string;
  }[]) {
    if (d.suplente_nome === null || d.suplente_ativo !== 1) {
      problemas.push({
        tipo: 'delegacao_suplente_invalido',
        severidade: 'media',
        titulo: 'Delegação vigente com suplente inativo',
        detalhe: `A delegação até ${d.fim} aponta pra um suplente ${d.suplente_nome ? 'desativado' : 'excluído'} — ela é ignorada no envio.`,
        onde: '/configuracoes',
      });
    }
  }

  // 5. Nota "enviada ao gestor" sem link ativo — ela aparece esperando
  //    resposta, mas o gestor não tem como responder pelo WhatsApp.
  const semToken = (notasSemToken.results ?? []) as {
    id: string;
    numero: string | null;
    emitente_nome: string | null;
    gestor_nome: string | null;
  }[];
  if (semToken.length > 0) {
    problemas.push({
      tipo: 'nota_sem_link',
      severidade: 'media',
      titulo: `${semToken.length} nota(s) aguardando aprovador SEM link ativo`,
      detalhe:
        semToken
          .slice(0, 3)
          .map((n) => `${n.emitente_nome ?? '?'} NF ${n.numero ?? 's/nº'} (${n.gestor_nome ?? 'sem aprovador'})`)
          .join(' · ') +
        '. Elas aparecem na página fixa do aprovador, mas o link do WhatsApp não existe/expirou — reenvie se precisar.',
      onde: '/notas?status=enviada_gestor',
    });
  }

  return c.json({
    ok: true,
    total: problemas.length,
    altas: problemas.filter((p) => p.severidade === 'alta').length,
    problemas,
  });
});

// PUT /api/configuracoes — atualização parcial (só as chaves enviadas)
configuracoesRouter.put('/', async (c) => {
  let corpo: Record<string, unknown>;
  try {
    const lido = await c.req.json();
    if (!lido || typeof lido !== 'object' || Array.isArray(lido)) throw new Error('não é objeto');
    corpo = lido as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, erro: 'Envie os dados em JSON.' }, 400);
  }

  const aGravar: { chave: string; valor: unknown }[] = [];

  if ('guia_prefixo' in corpo) {
    const p = normalizarPrefixoGuia(corpo.guia_prefixo);
    if (!p) {
      return c.json(
        { ok: false, erro: 'Prefixo da guia inválido — use de 1 a 8 letras/números (ex.: GP).' },
        400
      );
    }
    aGravar.push({ chave: 'guia_prefixo', valor: p });
  }

  if ('guia_vencimento_dias' in corpo) {
    const v = corpo.guia_vencimento_dias;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 180) {
      return c.json(
        { ok: false, erro: 'Vencimento padrão inválido — informe um número de 0 a 180 dias.' },
        400
      );
    }
    aGravar.push({ chave: 'guia_vencimento_dias', valor: v });
  }

  // Prazo do aprovador em horas (Trilha B da Mesa) — 1 a 720h (30 dias)
  if ('prazo_aprovador_horas' in corpo) {
    const v = corpo.prazo_aprovador_horas;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 720) {
      return c.json(
        { ok: false, erro: 'Prazo do aprovador inválido — informe horas de 1 a 720.' },
        400
      );
    }
    aGravar.push({ chave: 'prazo_aprovador_horas', valor: v });
  }

  // Janela de arrependimento (item 1) — 0 (desligada) a 1440 min (24h)
  if ('janela_envio_min' in corpo) {
    const v = corpo.janela_envio_min;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 1440) {
      return c.json(
        { ok: false, erro: 'Janela de envio inválida — informe minutos de 0 (desligada) a 1440.' },
        400
      );
    }
    aGravar.push({ chave: 'janela_envio_min', valor: v });
  }

  // Boletos por email (29/07): palavras de ASSUNTO que descartam direto.
  // Minúsculas, 3–40 chars, até 30 palavras — mesma régua da leitura.
  if ('boletos_assuntos_descarte' in corpo) {
    const v = corpo.boletos_assuntos_descarte;
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {
      return c.json({ ok: false, erro: 'Envie a lista de palavras como array de textos.' }, 400);
    }
    const limpa = (v as string[])
      .map((x) => x.trim().toLowerCase())
      .filter((x) => x.length >= 3 && x.length <= 40);
    if (limpa.length > 30) {
      return c.json({ ok: false, erro: 'No máximo 30 palavras na lista de descarte.' }, 400);
    }
    aGravar.push({ chave: 'boletos_assuntos_descarte', valor: [...new Set(limpa)] });
  }

  // Kill switch da auto-aprovação (Fase 4, freio 4) — booleano estrito
  if ('auto_aprovacao_ativa' in corpo) {
    const v = corpo.auto_aprovacao_ativa;
    if (typeof v !== 'boolean') {
      return c.json({ ok: false, erro: 'auto_aprovacao_ativa deve ser true ou false.' }, 400);
    }
    aGravar.push({ chave: 'auto_aprovacao_ativa', valor: v });
  }

  if ('auto_descarte_comprovante' in corpo) {
    const v = corpo.auto_descarte_comprovante;
    if (typeof v !== 'boolean') {
      return c.json({ ok: false, erro: 'auto_descarte_comprovante deve ser true ou false.' }, 400);
    }
    aGravar.push({ chave: 'auto_descarte_comprovante', valor: v });
  }

  if ('fatura_automatica' in corpo) {
    const v = corpo.fatura_automatica;
    if (typeof v !== 'boolean') {
      return c.json({ ok: false, erro: 'fatura_automatica deve ser true ou false.' }, 400);
    }
    aGravar.push({ chave: 'fatura_automatica', valor: v });
  }

  // Freio de custo da IA (10/08)
  if ('ia_email_automatica' in corpo) {
    const v = corpo.ia_email_automatica;
    if (typeof v !== 'boolean') {
      return c.json({ ok: false, erro: 'ia_email_automatica deve ser true ou false.' }, 400);
    }
    aGravar.push({ chave: 'ia_email_automatica', valor: v });
  }
  if ('ia_teto_diario' in corpo) {
    const v = corpo.ia_teto_diario;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 500) {
      return c.json(
        { ok: false, erro: 'Teto diário de IA inválido — informe um número de 1 a 500.' },
        400
      );
    }
    aGravar.push({ chave: 'ia_teto_diario', valor: v });
  }

  if ('avisos_ativos' in corpo) {
    const v = corpo.avisos_ativos;
    if (!v || typeof v !== 'object' || Array.isArray(v)) {
      return c.json({ ok: false, erro: 'avisos_ativos deve ser um objeto de booleanos.' }, 400);
    }
    const obj = v as Record<string, unknown>;
    const ativos: Record<string, boolean> = {};
    for (const tipo of TIPOS_AVISO) {
      const b = obj[tipo];
      if (b !== undefined && typeof b !== 'boolean') {
        return c.json({ ok: false, erro: `avisos_ativos.${tipo} deve ser true ou false.` }, 400);
      }
      ativos[tipo] = b === undefined ? true : b;
    }
    aGravar.push({ chave: 'avisos_ativos', valor: ativos });
  }

  if (aGravar.length === 0) {
    return c.json({ ok: false, erro: 'Nada pra salvar.' }, 400);
  }

  const agora = new Date().toISOString();
  await c.env.DB.batch([
    ...aGravar.map((item) =>
      c.env.DB.prepare(
        `INSERT INTO configuracoes (chave, valor, atualizado_em) VALUES (?, ?, ?)
         ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = excluded.atualizado_em`
      ).bind(item.chave, JSON.stringify(item.valor), agora)
    ),
    c.env.DB.prepare(
      `INSERT INTO eventos_auditoria (id, nota_id, tipo_evento, detalhes, ip, user_agent, criado_em)
       VALUES (?, NULL, 'config_alterada', ?, ?, ?, ?)`
    ).bind(
      crypto.randomUUID(),
      JSON.stringify({ chaves: aGravar.map((a) => a.chave) }),
      c.req.header('cf-connecting-ip') ?? null,
      c.req.header('user-agent') ?? null,
      agora
    ),
  ]);

  const config: Configuracoes = await lerConfiguracoes(c.env.DB);
  return c.json({ ok: true, configuracoes: config });
});

export default configuracoesRouter;
