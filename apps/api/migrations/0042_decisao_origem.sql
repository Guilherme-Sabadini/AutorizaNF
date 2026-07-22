-- 0042 — origem da DECISÃO persistida na nota (Etapa 2 do batch 22/07/2026):
-- quem decidiu, pra cor na listagem sem join caro nos eventos.
--   'gestor'            = magic link (/a/:token)
--   'pagina_aprovador'  = página fixa do aprovador (/p/:token)
--   'admin'             = autorizar direto do admin  -> badge CIANO
--   'auto'              = auto-aprovação por regra
--   'estoque'           = fila do estoque
-- NULL = sem decisão (nota aberta, ou reaberta).
ALTER TABLE notas ADD COLUMN decisao_origem TEXT;

-- Backfill: a origem do último evento 'autorizada' de cada nota decidida
-- (evento sem campo origem = autorizou pelo link do gestor).
UPDATE notas SET decisao_origem = COALESCE(
  (SELECT json_extract(e.detalhes, '$.origem') FROM eventos_auditoria e
    WHERE e.nota_id = notas.id AND e.tipo_evento = 'autorizada'
    ORDER BY e.criado_em DESC LIMIT 1), 'gestor')
WHERE status IN ('autorizada', 'enviada_financeiro');
