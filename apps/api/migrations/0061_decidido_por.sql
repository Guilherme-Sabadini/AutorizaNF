-- 0061 — QUEM decidiu, com nome (item 9.1 do IDEIAS_AUTOMACAO_2026-07-27):
-- `decisao_origem` (0042) diz o CANAL ('gestor'|'pagina_aprovador'|'admin'|
-- 'auto'|'estoque'); esta coluna guarda a PESSOA por nome, congelada no
-- momento da decisao (snapshot: renomear o gestor depois nao reescreve a
-- historia). NULL = sem decisao, ou decisao antiga sem registro de nome.
--   gestor / pagina_aprovador -> nome do aprovador
--   estoque / admin           -> nome do usuario logado
--   auto                      -> nome da regra que auto-aprovou
ALTER TABLE notas ADD COLUMN decidido_por TEXT;

-- Backfill 1: eventos que ja gravavam o nome em detalhes.por (estoque).
UPDATE notas SET decidido_por = (
  SELECT json_extract(e.detalhes, '$.por') FROM eventos_auditoria e
   WHERE e.nota_id = notas.id AND e.tipo_evento IN ('autorizada', 'recusada')
     AND json_extract(e.detalhes, '$.por') IS NOT NULL
   ORDER BY e.criado_em DESC LIMIT 1)
WHERE decidido_por IS NULL;

-- Backfill 2: auto-aprovacao -> nome da regra registrada no evento.
UPDATE notas SET decidido_por = (
  SELECT json_extract(e.detalhes, '$.regra_nome') FROM eventos_auditoria e
   WHERE e.nota_id = notas.id AND e.tipo_evento = 'autorizada'
     AND json_extract(e.detalhes, '$.regra_nome') IS NOT NULL
   ORDER BY e.criado_em DESC LIMIT 1)
WHERE decidido_por IS NULL AND decisao_origem = 'auto';

-- Backfill 3: decisao do aprovador (link ou pagina fixa) -> nome do gestor
-- da nota. Aproximacao honesta: e o aprovador dono da fila naquele canal.
UPDATE notas SET decidido_por = (
  SELECT g.nome FROM gestores g WHERE g.id = notas.gestor_id)
WHERE decidido_por IS NULL
  AND decisao_origem IN ('gestor', 'pagina_aprovador')
  AND gestor_id IS NOT NULL;
