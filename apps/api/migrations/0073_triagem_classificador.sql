-- Fase 2 do 2.0, fatia 2 (04/08/2026) — TRIAGEM do classificador em sombra:
-- o admin confirma/corrige a classe sugerida (vira o gabarito que mede a
-- acurácia) e pode ENSINAR o sistema por CNPJ do beneficiário.
-- Por que CNPJ e não remetente (como o plano cogitava): todo email chega
-- ENCAMINHADO pelas caixas internas da empresa (allowlist), então o remetente
-- é sempre interno — quem identifica o cobrador é o CNPJ impresso no documento.
ALTER TABLE email_anexos ADD COLUMN classe_confirmada TEXT;
ALTER TABLE email_anexos ADD COLUMN confirmado_em TEXT;
-- aprendizado: CNPJ do beneficiário -> classe (1 linha por CNPJ; confirmar de
-- novo sobrescreve). A regra vale ANTES da IA nas próximas classificações.
CREATE TABLE classes_por_cnpj (
  cnpj TEXT PRIMARY KEY,
  classe TEXT NOT NULL,
  criado_em TEXT NOT NULL
);
