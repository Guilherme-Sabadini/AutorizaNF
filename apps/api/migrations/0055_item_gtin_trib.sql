-- 0055 — Reforma do custo, Fase 1 (verdade nos dados): identidade OURO e
-- preço na unidade granular, direto do XML da NF-e.
--
--  * gtin  — cEAN VALIDADO (dígito verificador conferido no parser). Quando
--            existe, dois fornecedores com o mesmo gtin vendem a MESMA peça:
--            identidade determinística, sem heurística.
--  * unidade_trib / quantidade_trib_e4 / valor_unitario_trib_e6 — o trio
--            TRIBUTÁVEL (uTrib/qTrib/vUnTrib). A SEFAZ rejeita nota em que
--            qCom×vUnCom != qTrib×vUnTrib, então qTrib/qCom é um fator de
--            conversão de embalagem (1 CX = 12 UN) auditado de graça, e
--            vUnTrib é o preço na unidade mais granular — a base certa pra
--            comparar caixa com unidade.
--
-- Aditiva: notas antigas ficam com NULL (o motor cai no comercial, como hoje).
ALTER TABLE nota_itens ADD COLUMN gtin TEXT;
ALTER TABLE nota_itens ADD COLUMN unidade_trib TEXT;
ALTER TABLE nota_itens ADD COLUMN quantidade_trib_e4 INTEGER;
ALTER TABLE nota_itens ADD COLUMN valor_unitario_trib_e6 INTEGER;

-- Busca por GTIN (escada de identidade + futura página do item).
CREATE INDEX IF NOT EXISTS idx_nota_itens_gtin ON nota_itens (gtin) WHERE gtin IS NOT NULL;
