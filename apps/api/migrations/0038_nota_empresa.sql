-- 0038: marca de qual EMPRESA (tomadora/destinataria) e cada nota importada.
-- Guarda o CNPJ da empresa do grupo que RECEBEU a nota: matriz 07063949000180,
-- filial 07063949000260 ou Blue 22043688000120. Preenchido pela importacao
-- automatica (header X-Empresa-Cnpj), pra depois dar pra FILTRAR por filial.
-- Aditiva: notas antigas ficam com NULL (empresa desconhecida), sem erro.
ALTER TABLE notas ADD COLUMN empresa_cnpj TEXT;
CREATE INDEX IF NOT EXISTS idx_notas_empresa_cnpj ON notas(empresa_cnpj);
