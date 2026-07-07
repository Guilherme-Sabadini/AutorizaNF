-- 0006 — Itens/serviços da nota na tela de aprovação (pedido do usuário,
-- 08/07/2026): mostrar pro gestor a placa (quando presente, não só quando
-- falta) e a lista de itens/serviços da NF-e/CT-e, ordenada do mais caro pro
-- mais barato, com "ver mais" quando tiver muitos.
--
-- Guardado como JSON simples (array de {descricao, valor_centavos}) — sem
-- tabela relacional por enquanto. Se um dia precisar filtrar/relatar por
-- item (a ideia original da Etapa C de "tabela nota_itens"), aí sim vale
-- migrar pra uma tabela de verdade.

ALTER TABLE notas ADD COLUMN itens_json TEXT;
