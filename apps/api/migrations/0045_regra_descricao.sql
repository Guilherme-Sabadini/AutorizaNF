-- 0045 — Etapa 6 do batch (22/07/2026): regra por PALAVRA-CHAVE na descrição
-- da nota (itens/serviços + informações complementares). Ex.: descrição contém
-- "rastreador" -> aprovador X. Matching case-insensitive e sem acento (feito
-- no motor, lib/regras.ts — o banco só guarda o texto como digitado).
ALTER TABLE regras ADD COLUMN quando_descricao TEXT;
