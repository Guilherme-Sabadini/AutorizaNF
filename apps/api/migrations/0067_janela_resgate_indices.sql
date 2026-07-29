-- 0067 — Faixa 1 do diagnóstico de 28/07 (itens 1 e 4):
--
-- (a) notas.envio_cancelado: o admin que CANCELA a janela de arrependimento
--     ("✕" no chip) precisa ser respeitado pela varredura de resgate nova —
--     sem esta flag, o cron reagendaria a nota cancelada a cada 10 min e o
--     cancelar viraria briga infinita. Reagendar manualmente limpa a flag.
--
-- (b) Índices que faltavam (medidos em produção em 28/07):
--     - tokens(nota_id, criado_em): a Mesa/esperando e o SLA fazem
--       MAX(tokens.criado_em) WHERE nota_id = ? por nota da fila — sem
--       índice era varredura completa da tabela de tokens POR NOTA.
--     - notas(descartada, criada_em): a lista de notas ordena por criada_em
--       com WHERE descartada = 0 — o EXPLAIN mostrava USE TEMP B-TREE FOR
--       ORDER BY (reordenava tudo a cada página).

ALTER TABLE notas ADD COLUMN envio_cancelado INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_tokens_nota ON tokens (nota_id, criado_em);
CREATE INDEX IF NOT EXISTS idx_notas_descartada_criada ON notas (descartada, criada_em);
