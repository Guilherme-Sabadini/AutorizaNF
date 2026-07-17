-- 0024_regras.sql — Fase 4: motor de regras (QUANDO -> ENTAO).
-- QUANDO (condicoes em AND; so as preenchidas contam; precisa ter ao menos 1):
--   fornecedor (CNPJ 14 digitos), categoria, faixa de valor (min/max) OU valor
--   EXATO (se exato preenchido, a faixa fica nula — validado na rota).
-- ENTAO (acoes; ao menos 1): define aprovador, define categoria, define
--   vencimento (emissao + N dias), liga pedido de codigo de estoque, e
--   AUTO-APROVA ate um TETO DURO (centavos) — o teto e obrigatorio quando
--   auto_aprovar=1 (freio 1). A auto-aprovacao ainda depende do kill switch
--   global (configuracoes.auto_aprovacao_ativa, default DESLIGADO — freio 4)
--   e e sempre auditada (freio 3). Prioridade menor = avaliada primeiro;
--   a PRIMEIRA regra que casa e aplicada (sem cascata).
-- Aditiva: so tabela nova + indice.

CREATE TABLE regras (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  ativa INTEGER NOT NULL DEFAULT 1,
  prioridade INTEGER NOT NULL DEFAULT 100,
  quando_cnpj TEXT,
  quando_categoria TEXT,
  quando_valor_min INTEGER,
  quando_valor_max INTEGER,
  quando_valor_exato INTEGER,
  entao_gestor_id TEXT,
  entao_categoria TEXT,
  entao_vencimento_dias INTEGER CHECK (entao_vencimento_dias IS NULL OR (entao_vencimento_dias >= 0 AND entao_vencimento_dias <= 365)),
  entao_estoque INTEGER NOT NULL DEFAULT 0,
  entao_auto_aprovar INTEGER NOT NULL DEFAULT 0,
  entao_auto_teto INTEGER,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);

CREATE INDEX idx_regras_ativa ON regras(ativa, prioridade);
