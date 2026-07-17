-- 0030_lotes.sql — Estágio 8 (notificação de lote autorizado via link):
--   1. lotes: um registro por gestor a cada envio em lote pelo link (agrupa as
--      notas que foram juntas). Marca "concluido" quando o gestor decide a
--      última nota do lote.
--   2. lote_notas: quais notas entraram em cada lote (SEM FK de propósito —
--      excluir uma nota nunca deve travar; o detalhe/JOIN só ignora a que sumiu).
--   3. avisos: aceitar o tipo novo 'lote_concluido' — SQLite não altera CHECK,
--      então recria a tabela COPIANDO os dados (mesmo padrão da 0029).

CREATE TABLE lotes (
  id TEXT PRIMARY KEY,
  gestor_id TEXT,
  gestor_nome TEXT,
  total_notas INTEGER NOT NULL,
  -- 1 = o gestor já decidiu todas as notas deste lote
  concluido INTEGER NOT NULL DEFAULT 0,
  concluido_em TEXT,
  criado_em TEXT NOT NULL
);

CREATE TABLE lote_notas (
  lote_id TEXT NOT NULL,
  nota_id TEXT NOT NULL,
  PRIMARY KEY (lote_id, nota_id)
);

CREATE INDEX idx_lote_notas_nota ON lote_notas(nota_id);

-- Recria avisos estendendo o CHECK de tipo com 'lote_concluido'
CREATE TABLE avisos_novo (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('duplicata','filial','nome_parecido','divergencia','fornecedor_bloqueado','sla_parada','conta_recorrente','lote_concluido')),
  severidade TEXT NOT NULL DEFAULT 'info' CHECK (severidade IN ('info','atencao')),
  titulo TEXT NOT NULL,
  descricao TEXT,
  payload TEXT,
  chave TEXT,
  lido INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','resolvido','ignorado')),
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);

INSERT INTO avisos_novo (id, tipo, severidade, titulo, descricao, payload, chave, lido, status, criado_em, atualizado_em)
  SELECT id, tipo, severidade, titulo, descricao, payload, chave, lido, status, criado_em, atualizado_em
  FROM avisos;

DROP TABLE avisos;
ALTER TABLE avisos_novo RENAME TO avisos;

CREATE INDEX idx_avisos_status_lido ON avisos(status, lido);
CREATE INDEX idx_avisos_chave ON avisos(chave);
