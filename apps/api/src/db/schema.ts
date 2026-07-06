// Schema Drizzle do AutorizaNF — espelha fielmente migrations/0001_init.sql
// Valores monetários são INTEGER em CENTAVOS.
import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

// Gestores que autorizam as notas (um por região)
export const gestores = sqliteTable('gestores', {
  id: text('id').primaryKey(),
  nome: text('nome').notNull(),
  regiao: text('regiao', { enum: ['norte', 'sul'] }).notNull(),
  whatsapp: text('whatsapp').notNull(),
  // JSON com a lista de UFs atendidas, ex.: ["PR","SC"]
  ufs: text('ufs').notNull().default('[]'),
  ativo: integer('ativo').notNull().default(1),
  criadoEm: text('criado_em')
    .notNull()
    .default(sql`(datetime('now'))`),
  atualizadoEm: text('atualizado_em')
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
    respondidaEm: text('respondida_em'),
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
export type Nota = typeof notas.$inferSelect;
export type NovaNota = typeof notas.$inferInsert;
export type Token = typeof tokens.$inferSelect;
export type NovoToken = typeof tokens.$inferInsert;
export type EventoAuditoria = typeof eventosAuditoria.$inferSelect;
export type NovoEventoAuditoria = typeof eventosAuditoria.$inferInsert;
export type AdminSessao = typeof adminSessoes.$inferSelect;
export type NovoAdminSessao = typeof adminSessoes.$inferInsert;
