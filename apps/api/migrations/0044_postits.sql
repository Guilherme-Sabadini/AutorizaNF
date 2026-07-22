-- 0044 — Etapa 5 do batch (22/07/2026): POST-ITS fixáveis na tela. Notas
-- pessoais que flutuam por cima da interface inteira (overlay global),
-- arrastáveis; posição/texto/estado persistem por USUÁRIO (privado, igual
-- aos lembretes). x/y em porcentagem da janela (0–100) pra posição fazer
-- sentido em qualquer tamanho de tela.
CREATE TABLE IF NOT EXISTS postits (
  id TEXT PRIMARY KEY,
  usuario_id TEXT NOT NULL,
  texto TEXT NOT NULL DEFAULT '',
  cor TEXT NOT NULL DEFAULT 'amarelo',
  x REAL NOT NULL DEFAULT 70,
  y REAL NOT NULL DEFAULT 70,
  arquivado INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_postits_usuario ON postits (usuario_id, arquivado);
