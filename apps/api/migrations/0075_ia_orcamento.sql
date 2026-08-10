-- 0075 — Orçamento diário de IA (10/08/2026).
-- O Guilherme pediu: "não quero mais a IA lendo todo doc que chega do email".
-- Esta tabela é o contador do gasto: cada chamada à Anthropic registra uma
-- linha por (dia, finalidade, pesada). O TETO diário vale só pras chamadas
-- PESADAS (pesada=1 = arquivo inteiro em base64, onde o token explode);
-- chamada de texto (resumo, categoria) só conta pro painel.
CREATE TABLE IF NOT EXISTS ia_gastos (
  dia TEXT NOT NULL,
  finalidade TEXT NOT NULL,
  pesada INTEGER NOT NULL DEFAULT 0,
  chamadas INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (dia, finalidade, pesada)
);
