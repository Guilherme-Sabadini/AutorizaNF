-- 0034_papel_estoque.sql — adiciona o papel 'estoque' ao CHECK de usuarios.papel.
-- O 'estoque' é um acesso LATERAL (não entra na hierarquia visualizador ->
-- operador -> administrador -> admin_principal): a pessoa do estoque só enxerga
-- e responde a FILA DE ESTOQUE, nada do resto do admin (trava no middleware
-- bloquearEstoque + no index.ts).
--
-- O SQLite não altera um CHECK depois de criado — recria a tabela copiando os
-- dados (mesmo padrão da 0017/0019 com a tabela avisos). A tabela usuarios não é
-- alvo de nenhuma FK (admin_sessoes.usuario_id não tem constraint), então o
-- copy-rename é seguro e não deixa referência órfã.

CREATE TABLE usuarios_novo (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  login TEXT NOT NULL UNIQUE,
  senha_hash TEXT,
  senha_salt TEXT,
  senha_iteracoes INTEGER,
  papel TEXT NOT NULL CHECK (papel IN ('visualizador','operador','administrador','admin_principal','estoque')),
  status TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','inativo')),
  criado_por TEXT,
  ultimo_acesso_em TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO usuarios_novo (id, nome, login, senha_hash, senha_salt, senha_iteracoes, papel, status, criado_por, ultimo_acesso_em, criado_em, atualizado_em)
  SELECT id, nome, login, senha_hash, senha_salt, senha_iteracoes, papel, status, criado_por, ultimo_acesso_em, criado_em, atualizado_em FROM usuarios;

DROP TABLE usuarios;
ALTER TABLE usuarios_novo RENAME TO usuarios;
CREATE UNIQUE INDEX idx_usuarios_login ON usuarios(login);
