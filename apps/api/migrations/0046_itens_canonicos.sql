-- 0046 — Etapa 7 do batch (22/07/2026): ITEM CANÔNICO — a MESMA peça entre
-- fornecedores diferentes (cada um usa um código e um nome próprio). Fundação
-- do módulo de Custo (Etapas 8/9). Modelo aprovado pelo Guilherme.
--
-- Dois níveis de identidade:
--   - dentro do fornecedor: emitente_cnpj + codigo (já no nota_itens, sólido)
--   - entre fornecedores:   item canônico, agrupando as peças iguais
--
-- Auto (conservador): a chave `ncm | nome_normalizado | unidade_canonica`
-- agrupa; item novo com chave conhecida cai no mesmo canônico. Merge/split
-- manual do usuário SOBREVIVEM porque a chave é remapeada (item_canonico_chave).
-- Sem FK (padrão das auxiliares); o DELETE da nota limpa nota_itens no batch.

CREATE TABLE IF NOT EXISTS itens_canonicos (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,            -- nome de exibição (editável)
  unidade_canonica TEXT,        -- L / UN / KG / CX... só compara dentro da mesma
  ncm TEXT,                     -- NCM de referência (família)
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);

-- Chave automática -> canônico. É o que faz um MERGE do usuário sobreviver:
-- ao juntar B em A, as chaves de B passam a apontar pra A, e item novo com
-- a chave de B cai direto em A.
CREATE TABLE IF NOT EXISTS item_canonico_chave (
  chave TEXT PRIMARY KEY,       -- ncm|nome_normalizado|unidade_canonica
  item_canonico_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ic_chave_item ON item_canonico_chave (item_canonico_id);

-- Liga cada linha de item ao seu canônico.
ALTER TABLE nota_itens ADD COLUMN item_canonico_id TEXT;
CREATE INDEX IF NOT EXISTS idx_nota_itens_canonico ON nota_itens (item_canonico_id);
