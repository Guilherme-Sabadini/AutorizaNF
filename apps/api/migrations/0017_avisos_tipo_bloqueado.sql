-- 0017_avisos_tipo_bloqueado.sql — Fase 1: o aviso novo 'fornecedor_bloqueado'
-- não passa no CHECK de avisos.tipo (migration 0013, lista fixa de 4 tipos).
-- O SQLite não permite alterar um CHECK — a saída é recriar a tabela COPIANDO
-- TODOS os dados (mesmo padrão da 0003 com gestores). `avisos` não é
-- referenciada por nenhuma FK, então a troca é segura; os índices são
-- recriados porque morrem junto com a tabela antiga.

CREATE TABLE avisos_novo (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('duplicata','filial','nome_parecido','divergencia','fornecedor_bloqueado')),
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
