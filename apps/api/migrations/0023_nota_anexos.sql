-- 0023_nota_anexos.sql — Fase 3E: anexos extras da nota (Ordens de Serviço,
-- comprovantes, fotos). O admin anexa; o GESTOR vê os anexos pelo link (mesma
-- proteção do documento: token + passe pós-PIN). Anexo tipo 'os' pode ganhar
-- um RESUMO por IA (lida em background com a placa) exibido ao gestor.
-- Sem FK de propósito: o DELETE da nota limpa as linhas no mesmo batch e os
-- objetos do R2 logo depois. Aditiva: só tabela nova + índice.

CREATE TABLE nota_anexos (
  id TEXT PRIMARY KEY,
  nota_id TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'outro' CHECK (tipo IN ('os','outro')),
  nome TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  content_type TEXT,
  tamanho INTEGER NOT NULL,
  resumo_ia TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_nota_anexos_nota ON nota_anexos(nota_id, criado_em);
