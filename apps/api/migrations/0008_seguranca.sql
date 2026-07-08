-- 0008_seguranca.sql — Etapa 0 das melhorias (07/2026):
--   1. _migrations: controle de quais migrations já foram aplicadas
--      (scripts/migrar.ps1 lê esta tabela e aplica só as pendentes).
--      Como 0001..0008 já estão aplicadas quando esta roda, elas entram
--      registradas aqui mesmo — o script assume a partir da 0009.
--   2. tentativas_login: contador PERSISTIDO de erros de PIN (gestor) e de
--      senha (admin) — 5 erros seguidos bloqueiam por 15 min (lib/bloqueio.ts).
--      O rate limit em memória dos Workers não segura isso sozinho (cada
--      isolate tem a própria memória e vive pouco).
--   3. analises_cache: resultado da leitura de PDF por IA, por SHA-256 do
--      arquivo — o cadastro reaproveita a análise do preview SEM confiar em
--      dados vindos do navegador (corta a 2ª chamada de IA por DANFE).

CREATE TABLE IF NOT EXISTS _migrations (
  nome TEXT PRIMARY KEY,
  aplicada_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE tentativas_login (
  -- 'pin:<gestor_id>' ou 'admin:<ip>'
  chave TEXT PRIMARY KEY,
  erros INTEGER NOT NULL DEFAULT 0,
  bloqueado_ate TEXT,
  atualizado_em TEXT NOT NULL
);

CREATE TABLE analises_cache (
  -- SHA-256 (hex) dos bytes do arquivo — mesmo cálculo do snapshot_hash
  hash TEXT PRIMARY KEY,
  resultado_json TEXT NOT NULL,
  criado_em TEXT NOT NULL
);

-- Baseline: tudo até aqui já estava aplicado em produção antes do controle existir
INSERT OR IGNORE INTO _migrations (nome) VALUES
  ('0001_init.sql'),
  ('0002_admin_sessoes.sql'),
  ('0003_destinatarios_fornecedores_recorrencia.sql'),
  ('0004_gestor_pin.sql'),
  ('0005_snapshot_resumo_placa.sql'),
  ('0006_itens_nota.sql'),
  ('0007_ressalva.sql'),
  ('0008_seguranca.sql');
