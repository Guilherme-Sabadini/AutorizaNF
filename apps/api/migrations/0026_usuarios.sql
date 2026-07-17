-- 0026_usuarios.sql — usuarios nomeados + papeis (RBAC). Aditiva: cria a tabela
-- usuarios, adiciona usuario_id em admin_sessoes e semeia o admin principal
-- (bootstrap; entra pela senha mestre de emergencia ate definir a propria senha).
CREATE TABLE usuarios (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  login TEXT NOT NULL UNIQUE,
  senha_hash TEXT,
  senha_salt TEXT,
  senha_iteracoes INTEGER,
  papel TEXT NOT NULL CHECK (papel IN ('visualizador','operador','administrador','admin_principal')),
  status TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','inativo')),
  criado_por TEXT,
  ultimo_acesso_em TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX idx_usuarios_login ON usuarios(login);
INSERT INTO usuarios (id, nome, login, papel, status) VALUES ('admin-principal', 'Administrador Principal', 'admin', 'admin_principal', 'ativo');
ALTER TABLE admin_sessoes ADD COLUMN usuario_id TEXT;
