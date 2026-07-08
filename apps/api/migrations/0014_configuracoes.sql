-- 0014_configuracoes.sql — Etapa 4 das melhorias (Configurações ampliadas):
-- guarda ajustes gerais do sistema como chave/valor (valor em JSON). Hoje:
--   guia_prefixo          "GP"      (prefixo do número da guia: GP-2026-0001)
--   guia_vencimento_dias  7         (vencimento sugerido = hoje + N dias)
--   avisos_ativos         {...}     (liga/desliga cada tipo de aviso do sino)
-- Linha ausente = valor padrão (lib/configuracoes.ts). Nada é obrigatório.

CREATE TABLE configuracoes (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);
