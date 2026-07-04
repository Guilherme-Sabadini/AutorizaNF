-- 0001_init.sql — fundação do AutorizaNF
CREATE TABLE gestores (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  regiao TEXT NOT NULL CHECK (regiao IN ('norte','sul')),
  whatsapp TEXT NOT NULL,
  ufs TEXT NOT NULL DEFAULT '[]',
  ativo INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE notas (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('nfe','cte','nfse')),
  chave_acesso TEXT UNIQUE,
  numero TEXT,
  serie TEXT,
  emitente_nome TEXT,
  emitente_cnpj TEXT,
  uf_emitente TEXT,
  valor INTEGER,
  natureza_operacao TEXT,
  data_emissao TEXT,
  arquivo_r2_key TEXT,
  boleto_r2_key TEXT,
  boleto_vencimento TEXT,
  boleto_valor INTEGER,
  gestor_id TEXT REFERENCES gestores(id),
  status TEXT NOT NULL DEFAULT 'recebida' CHECK (status IN ('recebida','enviada_gestor','autorizada','recusada','enviada_financeiro')),
  motivo_recusa TEXT,
  respondida_em TEXT,
  criada_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizada_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE tokens (
  id TEXT PRIMARY KEY,
  nota_id TEXT NOT NULL REFERENCES notas(id),
  token_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','consumido','invalidado','expirado')),
  expira_em TEXT NOT NULL,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  consumido_em TEXT
);

CREATE TABLE eventos_auditoria (
  id TEXT PRIMARY KEY,
  nota_id TEXT REFERENCES notas(id),
  tipo_evento TEXT NOT NULL,
  detalhes TEXT,
  ip TEXT,
  user_agent TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_notas_status ON notas(status);
CREATE INDEX idx_notas_chave ON notas(chave_acesso);
CREATE INDEX idx_notas_boleto_venc ON notas(boleto_vencimento);
CREATE INDEX idx_tokens_hash ON tokens(token_hash);
CREATE INDEX idx_eventos_nota ON eventos_auditoria(nota_id);

INSERT INTO gestores (id, nome, regiao, whatsapp, ufs) VALUES
  ('gestor-norte', 'Gestor Norte', 'norte', '5500000000001',
   '["AC","AM","AP","PA","RO","RR","TO","MA","PI","CE","RN","PB","PE","AL","SE","BA","MT","MS","GO","DF"]'),
  ('gestor-sul', 'Gestor Sul', 'sul', '5500000000002',
   '["PR","SC","RS","SP","RJ","MG","ES"]');
