-- 0002_admin_sessoes.sql — Etapa 4: sessões da área admin (senha + cookie)
CREATE TABLE admin_sessoes (
  id TEXT PRIMARY KEY,
  sessao_hash TEXT NOT NULL,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  expira_em TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT
);

CREATE INDEX idx_admin_sessoes_hash ON admin_sessoes(sessao_hash);
