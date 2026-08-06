-- Fase 2 do AutorizaNF 2.0 (04/08/2026) — CLASSIFICADOR DE DOCUMENTOS, modo
-- SOMBRA: a IA olha o anexo que a regra não resolveu (scan, foto, PDF mudo) e
-- registra o que ACHA que é (classe + confiança + campos lidos) SEM AGIR.
-- O plano manda rodar em sombra primeiro pra medir a taxa de acerto antes de
-- ligar qualquer ação. Aditiva: nada existente muda.
ALTER TABLE email_anexos ADD COLUMN classe_sugerida TEXT;
ALTER TABLE email_anexos ADD COLUMN confianca INTEGER;
-- JSON {cnpj, valor_centavos, vencimento, tributo, descricao} lido pela IA
ALTER TABLE email_anexos ADD COLUMN campos_ia TEXT;
