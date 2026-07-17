-- 0020_nota_anotacoes.sql — Fase 3B: anotações internas do admin na nota.
--  - notas.tags: etiquetas livres (JSON array de strings), além da categoria
--    estruturada. Ex.: ["urgente","conferir com o motorista"].
--  - nota_comentarios: thread de observações internas do time fiscal, separada
--    da ressalva/motivo do gestor. Sem FK de propósito (o DELETE da nota limpa
--    os comentários no mesmo batch; evita fragilidade de ordem de FK no D1).
-- Aditiva: só ADD COLUMN e tabela nova — nenhum dado tocado.

ALTER TABLE notas ADD COLUMN tags TEXT;

CREATE TABLE nota_comentarios (
  id TEXT PRIMARY KEY,
  nota_id TEXT NOT NULL,
  texto TEXT NOT NULL,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_nota_comentarios_nota ON nota_comentarios(nota_id, criado_em);
