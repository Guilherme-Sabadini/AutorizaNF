-- 0036_rota_estoque.sql — separa "vai pra fila do estoque" (ROTA) de "pede
-- código de estoque" (a flag `estoque`, da Etapa 5, que também vale pra nota
-- que vai pro GESTOR regional). Antes os dois eram a MESMA flag (`estoque`), o
-- que impedia uma nota de gestor de pedir código e obrigava marcar o 📦 só pra
-- rotear. Agora:
--   - fornecedores.rota_estoque = 1  -> "aprovador padrão" do fornecedor é o
--     Estoque (fila compartilhada); as notas dele NÃO vão pro gestor regional.
--   - notas.rota_estoque = 1         -> override por nota (reservado; hoje a
--     rota é decidida pelo fornecedor). Default 0.
-- A flag `estoque` continua existindo e significa SÓ "pedir código de estoque".
-- Aditiva (ADD COLUMN com default) — não recria tabela, não mexe em dados.

ALTER TABLE fornecedores ADD COLUMN rota_estoque INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notas ADD COLUMN rota_estoque INTEGER NOT NULL DEFAULT 0;
