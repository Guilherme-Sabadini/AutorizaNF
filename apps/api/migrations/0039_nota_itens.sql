-- 0039 — nota_itens: item a item da NF-e (fundação do controle de custo "O Olho").
--
-- Tabela PARALELA ao notas.itens_json (que continua servindo a fila do gestor, o
-- código de estoque e o PDF — não é tocado). Aqui guardamos o que o parser hoje
-- JOGAVA FORA do XML: quantidade, preço unitário, unidade e o código do produto
-- do fornecedor — a matéria-prima pra rastrear PREÇO NO TEMPO e comparar entre
-- fornecedores. Só é preenchida pra NF-e (modelo 55) vinda de XML, onde esses
-- campos existem de verdade (CT-e/NFS-e/PDF não têm itemização com quantidade).
--
-- Sem FK (padrão das tabelas auxiliares do projeto: nota_rateio, nota_anexos…);
-- o DELETE da nota limpa a nota_itens no mesmo batch.
--
-- PRECISÃO (regra do projeto: dinheiro/medida em INTEIRO, sem float):
--   quantidade_e4      = qCom  × 10.000   (qCom tem até 4 casas no schema da NF-e)
--   valor_unitario_e6  = vUnCom × 1.000.000 (vUnCom pode ter muitas casas)
--   valor_total        = vProd em CENTAVOS (o total da linha, exato)
-- O preço efetivo por unidade que o Olho compara é derivado:
--   centavos_por_unidade = valor_total × 10.000 / quantidade_e4

CREATE TABLE IF NOT EXISTS nota_itens (
  id TEXT PRIMARY KEY,
  nota_id TEXT NOT NULL,
  -- desnormalizado da nota pra série temporal de preço SEM JOIN (regra de ouro
  -- de performance: menos viagens ao D1 nos EUA)
  emitente_cnpj TEXT,
  -- posição do item no XML (casa com a ordem do itens_json)
  indice INTEGER NOT NULL,
  -- cProd: código do produto NO FORNECEDOR — a identidade estável pra seguir o
  -- mesmo item ao longo do tempo (a descrição varia, o código costuma repetir)
  codigo TEXT,
  descricao TEXT NOT NULL,
  unidade TEXT,
  quantidade_e4 INTEGER,
  valor_unitario_e6 INTEGER,
  valor_total INTEGER,
  -- cópia de notas.criada_em (UTC ISO) pra ordenar a série temporal sem JOIN
  criada_em TEXT NOT NULL
);

-- Limpeza/leitura por nota
CREATE INDEX IF NOT EXISTS idx_nota_itens_nota ON nota_itens (nota_id);
-- Preço no tempo de um produto de um fornecedor
CREATE INDEX IF NOT EXISTS idx_nota_itens_cnpj_codigo ON nota_itens (emitente_cnpj, codigo);
-- Gasto/tendência por fornecedor ao longo do tempo
CREATE INDEX IF NOT EXISTS idx_nota_itens_cnpj_criada ON nota_itens (emitente_cnpj, criada_em);
