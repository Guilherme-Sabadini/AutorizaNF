-- 0009_normaliza_cnpj.sql — correção de DADOS (Etapa 0.6):
-- normaliza CNPJs já gravados com pontuação (NFS-e digitada à mão gravava
-- "12.345.678/0001-95" em vez de "12345678000195"), o que quebrava o score de
-- fornecedor, a mediana histórica do resumo de IA e o alerta de recusa
-- anterior — todos comparam emitente_cnpj por igualdade.
--
-- ⚠️ RODAR SÓ DEPOIS de conferir o SELECT de detecção (ver PROGRESSO_MELHORIAS.md):
--    se houver um CNPJ pontuado E o mesmo CNPJ limpo em fornecedores (UNIQUE),
--    o UPDATE colide — resolver o duplicado à mão antes.

UPDATE notas
SET emitente_cnpj = UPPER(REPLACE(REPLACE(REPLACE(REPLACE(emitente_cnpj, '.', ''), '/', ''), '-', ''), ' ', ''))
WHERE emitente_cnpj IS NOT NULL
  AND emitente_cnpj != UPPER(REPLACE(REPLACE(REPLACE(REPLACE(emitente_cnpj, '.', ''), '/', ''), '-', ''), ' ', ''));

-- fornecedores.cnpj já nasce limpo (a rota sempre normalizou), mas por via das dúvidas:
UPDATE fornecedores
SET cnpj = UPPER(REPLACE(REPLACE(REPLACE(REPLACE(cnpj, '.', ''), '/', ''), '-', ''), ' ', ''))
WHERE cnpj != UPPER(REPLACE(REPLACE(REPLACE(REPLACE(cnpj, '.', ''), '/', ''), '-', ''), ' ', ''));
