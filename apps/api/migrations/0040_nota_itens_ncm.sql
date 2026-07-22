-- 0040 — nota_itens ganha NCM + nome-base (fundação da comparação entre fornecedores).
--
-- Passo 1 do "onde dá pra economizar": pra casar o MESMO produto entre
-- fornecedores diferentes (cada um usa um cProd e um nome próprio) precisamos de
-- uma identidade que valha entre eles — o NCM (classificação fiscal, 8 dígitos,
-- padrão nacional). O parser já lia o item mas JOGAVA FORA o NCM; agora captura.
--
--   ncm            = NCM do produto (det/prod/NCM do XML). Pode ser null (item
--                    sem NCM no XML) — nesse caso o item não entra na comparação.
--   descricao_base = xProd puro (nome do produto SEM o "— Trib aprox…" e afins
--                    que a `descricao` concatena do infAdProd). Nome limpo pra
--                    exibir/casar. NULL = linha ainda não migrada (o backfill do
--                    botão "Reconstruir histórico" preenche relendo o XML).
--
-- Aditivo e não-destrutivo: colunas nulas; o código antigo (GET /:id/custo) não
-- as usa, então dá pra aplicar ANTES do deploy sem quebrar nada.

ALTER TABLE nota_itens ADD COLUMN ncm TEXT;
ALTER TABLE nota_itens ADD COLUMN descricao_base TEXT;

-- Casar o mesmo tipo de produto entre fornecedores (agrupa por NCM).
CREATE INDEX IF NOT EXISTS idx_nota_itens_ncm ON nota_itens (ncm);
