-- 0070 — Ações da área Boletos (29/07/2026, pedido do Guilherme):
-- ver o PDF, excluir inútil, reprocessar ("puxar de volta") e descartar
-- BLOQUEANDO o fornecedor (CNPJ do beneficiário nunca mais incomoda).
--
-- (a) email_anexos ganha o ARQUIVO (r2_key — agora todo anexo é guardado no
--     R2, não só o casado) e os dados lidos do boleto (cnpj/valor/venc), que
--     alimentam a tela e a ação de bloquear.
-- (b) boleto_bloqueios: CNPJs de beneficiário bloqueados — boleto novo desse
--     CNPJ vai direto pros descartados, sem aviso.

ALTER TABLE email_anexos ADD COLUMN r2_key TEXT;
ALTER TABLE email_anexos ADD COLUMN cnpj_beneficiario TEXT;
ALTER TABLE email_anexos ADD COLUMN valor_centavos INTEGER;
ALTER TABLE email_anexos ADD COLUMN vencimento TEXT;

CREATE TABLE boleto_bloqueios (
  cnpj TEXT PRIMARY KEY,
  nome TEXT,
  criado_em TEXT NOT NULL
);
