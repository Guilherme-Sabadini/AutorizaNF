-- 0025_indices_paginacao.sql — indices pra paginacao das listas (Fase 1)
-- Aditiva: so CREATE INDEX, nenhuma tabela recriada nem coluna alterada.
-- notas: sustenta o ORDER BY criada_em DESC + LIMIT/OFFSET da lista principal
-- (o caso mais comum: abrir a tela Notas sem filtro, com o volume subindo).
CREATE INDEX IF NOT EXISTS idx_notas_criada_em ON notas(criada_em);
-- avisos: nunca sao apagados (so arquivados), entao acumulam pra sempre —
-- este indice mantem o ORDER BY criado_em rapido inclusive com arquivados.
CREATE INDEX IF NOT EXISTS idx_avisos_criado_em ON avisos(criado_em);
