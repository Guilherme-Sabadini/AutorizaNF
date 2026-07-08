-- 0010_fornecedores_raiz.sql — Etapa 1.2 das melhorias (filiais):
-- filiais compartilham a RAIZ do CNPJ (8 primeiros caracteres); cada CNPJ
-- completo continua sendo um cadastro próprio de fornecedor. A coluna é
-- GERADA (virtual) a partir do cnpj — sempre consistente, sem código de
-- manutenção — e indexada pra busca por raiz (agrupamento na tela e
-- detecção de "possível filial" na análise).

ALTER TABLE fornecedores ADD COLUMN cnpj_raiz TEXT GENERATED ALWAYS AS (substr(cnpj, 1, 8)) VIRTUAL;

CREATE INDEX idx_fornecedores_raiz ON fornecedores(cnpj_raiz);
