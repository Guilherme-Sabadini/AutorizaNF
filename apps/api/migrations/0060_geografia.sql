-- 0060 — Mapa de fornecedores, Fase 1 (fundação geográfica).
--
--  * notas.emitente_cmun — código IBGE (7 dígitos) do município do emitente,
--    lido de enderEmit/cMun do XML (VALIDADO pela SEFAZ — rejeições 272/273).
--    + emitente_municipio (xMun, pra exibir) + emitente_cep (fallback NFS-e).
--  * fornecedores.cmun/municipio — localização derivada da nota MAIS RECENTE
--    do CNPJ (atualizada no cadastro; editável no futuro).
--  * municipios — os 5.570 do IBGE com lat/lng (seed carregado por FORA, em
--    blocos hex — 5.570 INSERTs não passam pelo migrar.ps1/--command).
--
-- Regra combinada com o Guilherme (26/07): "mesma região" = mesma CIDADE
-- (nível forte), senão mesmo ESTADO. Lat/lng fica pro mapa (bolhas), não pra
-- raio. Aditiva.
ALTER TABLE notas ADD COLUMN emitente_cmun TEXT;
ALTER TABLE notas ADD COLUMN emitente_municipio TEXT;
ALTER TABLE notas ADD COLUMN emitente_cep TEXT;
CREATE INDEX IF NOT EXISTS idx_notas_emitente_cmun ON notas (emitente_cmun) WHERE emitente_cmun IS NOT NULL;

ALTER TABLE fornecedores ADD COLUMN cmun TEXT;
ALTER TABLE fornecedores ADD COLUMN municipio TEXT;

CREATE TABLE IF NOT EXISTS municipios (
  codigo_ibge TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  uf TEXT NOT NULL,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_municipios_uf ON municipios (uf);
