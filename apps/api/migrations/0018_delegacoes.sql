-- 0018_delegacoes.sql — Fase 2 (delegação temporária): um gestor de licença/
-- férias delega a aprovação a um SUPLENTE por um período. No envio ao gestor,
-- se houver delegação vigente, a nota é reatribuída ao suplente (auditado) —
-- o link, o PIN e a fila do suplente passam a valer, reusando o que já existe.
-- Sem FK de propósito: o resolver (lib/delegacao.ts) exige suplente ATIVO via
-- JOIN, então uma delegação órfã (suplente excluído) é simplesmente ignorada,
-- sem travar a exclusão de um destinatário. Aditiva: só cria tabela e índice.

CREATE TABLE delegacoes (
  id TEXT PRIMARY KEY,
  gestor_id TEXT NOT NULL,
  suplente_id TEXT NOT NULL,
  inicio TEXT NOT NULL,
  fim TEXT NOT NULL,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_delegacoes_gestor ON delegacoes(gestor_id, inicio, fim);
