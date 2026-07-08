-- 0011_guias_pagamento.sql — Etapa 2 das melhorias (Guia de Pagamento Blue):
-- (numerada ANTES da unicidade de nota de propósito: a 0012 depende de o
-- usuário excluir 4 duplicatas antigas e não podia travar a fila desta etapa)
--   1. Dados de pagamento OPCIONAIS no fornecedor (Pix e/ou conta bancária) —
--      preenchem o bloco "Dados para pagamento" da guia.
--   2. guias_pagamento: uma guia por geração (número sequencial GP-AAAA-NNNN,
--      PDF no R2). Regerar NUNCA apaga: a anterior vira 'substituida' com o
--      ponteiro pra nova.
--   3. guia_notas: quais notas entraram em cada guia (o detalhe da nota mostra
--      o selo "incluída na guia" e o download).

ALTER TABLE fornecedores ADD COLUMN pix_tipo TEXT;
ALTER TABLE fornecedores ADD COLUMN pix_chave TEXT;
ALTER TABLE fornecedores ADD COLUMN banco_nome TEXT;
ALTER TABLE fornecedores ADD COLUMN banco_agencia TEXT;
ALTER TABLE fornecedores ADD COLUMN banco_conta TEXT;
ALTER TABLE fornecedores ADD COLUMN banco_tipo_conta TEXT;
ALTER TABLE fornecedores ADD COLUMN banco_favorecido_nome TEXT;
ALTER TABLE fornecedores ADD COLUMN banco_favorecido_doc TEXT;

CREATE TABLE guias_pagamento (
  id TEXT PRIMARY KEY,
  numero TEXT NOT NULL UNIQUE,
  fornecedor_cnpj TEXT NOT NULL,
  fornecedor_nome TEXT,
  vencimento TEXT NOT NULL,
  valor_total INTEGER NOT NULL,
  pdf_r2_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa','substituida')),
  substituida_por TEXT REFERENCES guias_pagamento(id),
  criado_em TEXT NOT NULL
);

CREATE TABLE guia_notas (
  guia_id TEXT NOT NULL REFERENCES guias_pagamento(id),
  nota_id TEXT NOT NULL REFERENCES notas(id),
  PRIMARY KEY (guia_id, nota_id)
);

CREATE INDEX idx_guia_notas_nota ON guia_notas(nota_id);
CREATE INDEX idx_guias_cnpj ON guias_pagamento(fornecedor_cnpj);
