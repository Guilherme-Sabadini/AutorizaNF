-- 0007 — Etapa C1: aprovar com ressalva.
--
-- A spec falava num status 'autorizada_com_ressalva', mas um status novo
-- bateria no CHECK de notas.status e exigiria RECRIAR a tabela no D1 (custoso
-- e arriscado — a tabela é referenciada por tokens e eventos_auditoria).
-- Em vez disso: o status continua 'autorizada' (a nota conta normal na fila
-- "A pagar" e no repasse ao financeiro) e a observação vai numa coluna nova.
-- ressalva != NULL é o que marca "autorizada com ressalva" (badge no admin).
ALTER TABLE notas ADD COLUMN ressalva TEXT;
