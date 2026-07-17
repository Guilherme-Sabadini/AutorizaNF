-- 0028_nota_danfe.sql — DANFE (documento auxiliar) gerado a partir do XML.
-- Guarda a chave do R2 do PDF do DANFE que o sistema desenha quando a nota
-- entra como XML de NF-e (o XML não abre no celular; o DANFE sim). Nulo pra
-- nota que não é NF-e-XML ou que ainda não teve o DANFE gerado.
-- Aditiva: só ALTER TABLE ADD COLUMN, nenhum dado tocado.
-- (Regra deste projeto: comentário só de LINHA INTEIRA — o migrar.ps1 achata
-- o arquivo numa linha só pra aplicar por --command.)

ALTER TABLE notas ADD COLUMN danfe_r2_key TEXT;
