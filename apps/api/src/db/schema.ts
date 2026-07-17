// Schema Drizzle do AutorizaNF — espelha fielmente migrations/0001_init.sql
// Valores monetários são INTEGER em CENTAVOS.
import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

// Destinatários que autorizam as notas (tabela historicamente chamada
// `gestores`). `tipo`='manutencao' são os gestores regionais (Norte/Sul,
// roteados por UF); `tipo`='avulso' são aprovadores cadastrados à mão, sem
// região — usados no roteamento por fornecedor. Todos autorizam pelo mesmo
// magic link.
export const gestores = sqliteTable('gestores', {
  id: text('id').primaryKey(),
  nome: text('nome').notNull(),
  tipo: text('tipo', { enum: ['manutencao', 'avulso'] })
    .notNull()
    .default('avulso'),
  // null para avulsos; 'norte'/'sul' para os de manutenção
  regiao: text('regiao', { enum: ['norte', 'sul'] }),
  whatsapp: text('whatsapp').notNull(),
  // JSON com a lista de UFs atendidas, ex.: ["PR","SC"] (só manutenção)
  ufs: text('ufs').notNull().default('[]'),
  // HMAC-SHA256 do PIN (autentica a fila de aprovação pública); null = sem PIN
  pinHash: text('pin_hash'),
  ativo: integer('ativo').notNull().default(1),
  criadoEm: text('criado_em')
    .notNull()
    .default(sql`(datetime('now'))`),
  atualizadoEm: text('atualizado_em')
    .notNull()
    .default(sql`(datetime('now'))`),
});

// Fornecedores: ligam um CNPJ ao destinatário padrão. Preenchido
// automaticamente (aprende ao salvar uma nota) e editável na tela Fornecedores.
export const fornecedores = sqliteTable(
  'fornecedores',
  {
    id: text('id').primaryKey(),
    cnpj: text('cnpj').notNull().unique(),
    nome: text('nome'),
    destinatarioId: text('destinatario_id').references(() => gestores.id),
    // Perfil com política (migration 0016 — Fase 1): apelido/observações
    // livres, estado do cadastro e os padrões que pré-classificam as notas.
    apelido: text('apelido'),
    observacoes: text('observacoes'),
    estado: text('estado', { enum: ['ativo', 'inativo', 'bloqueado'] })
      .notNull()
      .default('ativo'),
    // Nome de uma categoria da tabela `categorias` — a nota já entra classificada
    categoriaPadrao: text('categoria_padrao'),
    // Condição de pagamento em dias (1–365) — pré-preenche o vencimento
    prazoPagamentoDias: integer('prazo_pagamento_dias'),
    formaPagamento: text('forma_pagamento', { enum: ['boleto', 'pix', 'transferencia'] }),
    // LEGADO (migration 0016): era opt-in do aviso de placa. Desde a 0027 a
    // regra virou opt-out e esta coluna não é mais lida por nenhuma regra.
    placaObrigatoria: integer('placa_obrigatoria').notNull().default(0),
    // 1 = fornecedor DISPENSADO do aviso de placa (migration 0027 — invertido:
    // o padrão passou a ser "toda nota sem placa avisa"). Ex.: energia, aluguel.
    placaDispensada: integer('placa_dispensada').notNull().default(0),
    // Item 6 (migration 0027): resumo padrão que vira o resumo de toda nota nova
    // deste fornecedor (o que o gestor vê). NULL = sem padrão (usa a IA).
    resumoPadrao: text('resumo_padrao'),
    criadoEm: text('criado_em')
      .notNull()
      .default(sql`(datetime('now'))`),
    atualizadoEm: text('atualizado_em')
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (tabela) => [index('idx_fornecedores_cnpj').on(tabela.cnpj)]
);

// Categorias de nota/conta (migration 0016): lista EDITÁVEL que alimenta os
// selects de categoria. A nota/fornecedor guarda o NOME (texto), não o id.
export const categorias = sqliteTable('categorias', {
  id: text('id').primaryKey(),
  nome: text('nome').notNull().unique(),
  criadoEm: text('criado_em')
    .notNull()
    .default(sql`(datetime('now'))`),
});

// Notas fiscais recebidas para autorização
export const notas = sqliteTable(
  'notas',
  {
    id: text('id').primaryKey(),
    tipo: text('tipo', { enum: ['nfe', 'cte', 'nfse'] }).notNull(),
    chaveAcesso: text('chave_acesso').unique(),
    numero: text('numero'),
    serie: text('serie'),
    emitenteNome: text('emitente_nome'),
    emitenteCnpj: text('emitente_cnpj'),
    ufEmitente: text('uf_emitente'),
    // Valor da nota em centavos
    valor: integer('valor'),
    naturezaOperacao: text('natureza_operacao'),
    dataEmissao: text('data_emissao'),
    arquivoR2Key: text('arquivo_r2_key'),
    boletoR2Key: text('boleto_r2_key'),
    boletoVencimento: text('boleto_vencimento'),
    // Valor do boleto em centavos
    boletoValor: integer('boleto_valor'),
    gestorId: text('gestor_id').references(() => gestores.id),
    status: text('status', {
      enum: ['recebida', 'enviada_gestor', 'autorizada', 'recusada', 'enviada_financeiro'],
    })
      .notNull()
      .default('recebida'),
    motivoRecusa: text('motivo_recusa'),
    // Observação do gestor ao "autorizar com ressalva" (Etapa C1). NULL =
    // autorização normal; texto = autorizada com ressalva (status segue 'autorizada').
    ressalva: text('ressalva'),
    respondidaEm: text('respondida_em'),
    // Conta recorrente (Etapa 5): recorrente=1 liga os lembretes de vencimento.
    recorrente: integer('recorrente').notNull().default(0),
    // Periodicidade: mensal | bimestral | trimestral | semestral | anual
    recorrencia: text('recorrencia'),
    // Categoria da conta: energia | aluguel | seguro | gnre | outros (null = nota comum)
    categoria: text('categoria'),
    // Snapshot imutável (Etapa A): SHA-256 dos bytes originais (hex) + cópia
    // write-once no R2 em snapshots/{ano}/{nota_id}/original.{ext}. Nulos em
    // notas de antes da migration 0005.
    snapshotHash: text('snapshot_hash'),
    snapshotR2Key: text('snapshot_r2_key'),
    snapshotCriadoEm: text('snapshot_criado_em'),
    // Frase curta gerada por IA em background (Etapa A); null = usar fallback
    resumoIa: text('resumo_ia'),
    // Placa canônica (maiúscula, sem hífen): ABC1234 ou ABC1D23
    placa: text('placa'),
    // De onde a placa veio: 'regex' | 'ia' | 'manual' (null = sem placa)
    placaOrigem: text('placa_origem', { enum: ['regex', 'ia', 'manual'] }),
    // 1 = nota sem placa roteada pra gestor de manutenção (aviso, não bloqueio)
    placaAusente: integer('placa_ausente').notNull().default(0),
    // JSON: [{descricao, valor}] dos itens/serviços da nota (Etapa B), valor
    // em centavos ou null. Null = sem itens (NFS-e manual, PDF, etc.)
    itensJson: text('itens_json'),
    criadaEm: text('criada_em')
      .notNull()
      .default(sql`(datetime('now'))`),
    atualizadaEm: text('atualizada_em')
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (tabela) => [
    index('idx_notas_status').on(tabela.status),
    index('idx_notas_chave').on(tabela.chaveAcesso),
    index('idx_notas_boleto_venc').on(tabela.boletoVencimento),
    index('idx_notas_recorrente').on(tabela.recorrente),
    index('idx_notas_emitente_cnpj').on(tabela.emitenteCnpj),
  ]
);

// Tokens de uso único enviados ao gestor (guardamos só o hash)
export const tokens = sqliteTable(
  'tokens',
  {
    id: text('id').primaryKey(),
    notaId: text('nota_id')
      .notNull()
      .references(() => notas.id),
    tokenHash: text('token_hash').notNull(),
    status: text('status', { enum: ['ativo', 'consumido', 'invalidado', 'expirado'] })
      .notNull()
      .default('ativo'),
    expiraEm: text('expira_em').notNull(),
    criadoEm: text('criado_em')
      .notNull()
      .default(sql`(datetime('now'))`),
    consumidoEm: text('consumido_em'),
  },
  (tabela) => [index('idx_tokens_hash').on(tabela.tokenHash)]
);

// Trilha de auditoria de tudo que acontece com as notas
export const eventosAuditoria = sqliteTable(
  'eventos_auditoria',
  {
    id: text('id').primaryKey(),
    notaId: text('nota_id').references(() => notas.id),
    tipoEvento: text('tipo_evento').notNull(),
    detalhes: text('detalhes'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    criadoEm: text('criado_em')
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (tabela) => [index('idx_eventos_nota').on(tabela.notaId)]
);

// Sessões da área admin (Etapa 4: senha + cookie). Guardamos só o hash da
// sessão — igual ao padrão já usado pra tokens do magic link.
export const adminSessoes = sqliteTable(
  'admin_sessoes',
  {
    id: text('id').primaryKey(),
    sessaoHash: text('sessao_hash').notNull(),
    criadoEm: text('criado_em')
      .notNull()
      .default(sql`(datetime('now'))`),
    expiraEm: text('expira_em').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
  },
  (tabela) => [index('idx_admin_sessoes_hash').on(tabela.sessaoHash)]
);

// Tipos inferidos para uso nas rotas e serviços
export type Gestor = typeof gestores.$inferSelect;
export type NovoGestor = typeof gestores.$inferInsert;
export type Fornecedor = typeof fornecedores.$inferSelect;
export type NovoFornecedor = typeof fornecedores.$inferInsert;
export type Nota = typeof notas.$inferSelect;
export type NovaNota = typeof notas.$inferInsert;
export type Token = typeof tokens.$inferSelect;
export type NovoToken = typeof tokens.$inferInsert;
export type EventoAuditoria = typeof eventosAuditoria.$inferSelect;
export type NovoEventoAuditoria = typeof eventosAuditoria.$inferInsert;
export type AdminSessao = typeof adminSessoes.$inferSelect;
export type NovoAdminSessao = typeof adminSessoes.$inferInsert;
