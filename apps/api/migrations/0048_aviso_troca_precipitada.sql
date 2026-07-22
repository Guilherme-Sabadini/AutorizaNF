-- 0048 — Etapa 9 do batch (22/07/2026): o aviso novo 'troca_precipitada'
-- (a mesma peça essencial trocada de novo no mesmo caminhão antes da hora)
-- não passa no CHECK de avisos.tipo. O SQLite não altera CHECK — recria a
-- tabela COPIANDO todos os dados (mesmo padrão das 0003/0017/0019/0035).
-- `avisos` não é alvo de nenhuma FK, então a troca é segura; os índices são
-- recriados junto.

CREATE TABLE avisos_novo (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('duplicata','filial','nome_parecido','divergencia','fornecedor_bloqueado','sla_parada','conta_recorrente','lote_concluido','estoque_acao','troca_precipitada')),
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
CREATE INDEX idx_avisos_criado_em ON avisos(criado_em);
