-- 0015_estoque.sql — Etapa 5 das melhorias (código de estoque digital):
-- os aprovadores de estoque (Thales/Vinicius) escreviam o código do item À MÃO
-- na nota impressa. Agora o gestor digita na tela de aprovação e o PDF baixado
-- sai com uma página extra com os códigos.
--   fornecedores.estoque   1 = TODAS as notas deste fornecedor pedem códigos
--   notas.estoque          1 = esta nota pede códigos (independe do fornecedor)
--   notas.codigos_itens    JSON preenchido na aprovação:
--     { "itens": ["4512", null, "FILTRO-AR-889"],  -- alinhado com itens_json
--       "geral": null,                             -- código único (nota sem itens)
--       "por": "gestor", "em": "2026-07-08T..." }

ALTER TABLE fornecedores ADD COLUMN estoque INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notas ADD COLUMN estoque INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notas ADD COLUMN codigos_itens TEXT;
