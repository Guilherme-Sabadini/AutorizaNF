-- 0004 — PIN do gestor: autentica a fila de aprovação na página pública.
-- Guardamos só o HMAC-SHA256 do PIN (com SESSION_SECRET), nunca o PIN em si —
-- mesmo padrão dos tokens do magic link e da sessão admin. NULL = sem PIN
-- definido (nesse caso a página pública mantém o comportamento antigo: mostra
-- só a nota do link, sem fila e sem senha).
ALTER TABLE gestores ADD COLUMN pin_hash TEXT;
