-- 0054 - Livro-razao de NSU (C4 do plano Mesa). Cada NSU que o baixador
-- RECEBEU do webservice vira uma linha - a sequencia e numerada pela Receita,
-- entao BURACO na sequencia = documento que existiu na fila e nao chegou ao
-- disco (perda provada, ou NSU que a propria Receita pulou - o aviso e honesto
-- sobre a ambiguidade). E a autoconferencia contra a fonte, sem depender de
-- terceiro (a KMM nao sabe o que tem). Purga de 120 dias na limpeza diaria
-- (a janela da Receita e 90; sobra folga).

CREATE TABLE nsu_ledger (
  origem TEXT NOT NULL CHECK (origem IN ('nfe', 'nfse')),
  cnpj TEXT NOT NULL,
  nsu INTEGER NOT NULL,
  criado_em TEXT NOT NULL,
  PRIMARY KEY (origem, cnpj, nsu)
);
