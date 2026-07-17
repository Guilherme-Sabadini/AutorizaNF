-- 0037_descarte_fornecedor.sql — filtro de descarte por fornecedor.
-- Um fornecedor pode ser marcado "descartar_importacao": as NFS-e novas dele
-- entram JA ARQUIVADAS (notas.descartada=1), fora da fila principal, mas ficam
-- recuperaveis numa area "Descartadas" (nada e apagado). Serve pra cortar ruido
-- de fornecedor que nao interessa (estacionamento, descarga, pedagio...).
-- Aditiva: so ALTER/CREATE INDEX, nenhum dado tocado.
-- (Regra do projeto: comentario so de LINHA INTEIRA — o migrar.ps1 achata o SQL
-- numa linha so pra aplicar por --command.)

ALTER TABLE fornecedores ADD COLUMN descartar_importacao INTEGER NOT NULL DEFAULT 0;

ALTER TABLE notas ADD COLUMN descartada INTEGER NOT NULL DEFAULT 0;

ALTER TABLE notas ADD COLUMN descartada_em TEXT;

CREATE INDEX IF NOT EXISTS idx_notas_descartada ON notas(descartada);
