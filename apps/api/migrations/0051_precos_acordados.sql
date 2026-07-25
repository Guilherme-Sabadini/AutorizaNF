-- 0051 — Controle de Custo 2.0, Fatia 3 (24/07/2026): "preço acordado".
-- O Guilherme cadastra "combinei R$ X/un pra a peça Y com o fornecedor Z"; na
-- ENTRADA da nota o sistema compara o preço pago com o combinado e, se furou,
-- avisa no sino (tipo 'preco_acordado_furado', já criado no CHECK da 0050).
--
-- Casa por RAIZ do CNPJ (matriz/filial dividem o mesmo acordo) + nome
-- normalizado do produto (normalizarNomeProduto: sem lixo de imposto, sem nº de
-- peça no começo). ncm/numero_peca são cercas extras opcionais. Sem FK.

CREATE TABLE precos_acordados (
  id TEXT PRIMARY KEY,
  cnpj_raiz TEXT NOT NULL,
  descricao TEXT NOT NULL,          -- o que a pessoa digitou (exibição)
  nome_norm TEXT NOT NULL,          -- normalizarNomeProduto(descricao) p/ casar
  ncm TEXT,                         -- opcional (cerca de segurança)
  numero_peca TEXT,                 -- opcional (confirmação forte)
  preco_centavos INTEGER NOT NULL,  -- preço/unidade combinado
  unidade TEXT,                     -- unidadeCanonica (não mistura L com UN)
  vigente_de TEXT,                  -- AAAA-MM-DD opcional (a partir de quando vale)
  observacao TEXT,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);

CREATE INDEX idx_precos_acordados_raiz ON precos_acordados(cnpj_raiz);
