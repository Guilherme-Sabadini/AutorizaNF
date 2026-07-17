-- 0021_multiplas_placas.sql — Fase 3C: uma nota pode cobrir VÁRIOS veículos
-- (nota de serviço que atende 2 caminhões). A lista canônica de placas fica em
-- notas.placas (JSON array, ex.: ["ABC1D23","XYZ4E56"]); notas.placa continua
-- existindo como a PRIMEIRA placa (mantida em sincronia pelo backend), pra todo
-- leitor single-placa que já existe seguir funcionando sem mudança.
-- Backfill: quem já tem placa vira uma lista de um item só. Aditiva.

ALTER TABLE notas ADD COLUMN placas TEXT;

UPDATE notas SET placas = json_array(placa) WHERE placa IS NOT NULL;
