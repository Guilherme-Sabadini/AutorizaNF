-- 0053 - Alarmes de ingestao (C3 do plano Mesa) + recorrente sem nota (C5).
--
-- 1. robo_rodadas: cada rodada dos baixadores locais (NF-e/NFS-e) vira uma
--    linha - o servidor passa a SABER quando cada robo falou pela ultima vez,
--    quantos 656 tomou e o tamanho da fila da Receita (max_nsu - ultimo_nsu).
--    E o que alimenta os alarmes "robo mudo" e "filial sem conseguir baixar".
--    Linhas com 30+ dias sao purgadas pelo cron (lib/limpeza.ts).
--
-- 2. avisos: recria a tabela (SQLite nao altera CHECK - padrao das
--    0003/0017/0019/0035/0048/0050) pra aceitar 4 tipos novos:
--    robo_mudo, ingestao_atrasada, resumo_descartes, recorrente_sem_nota.

CREATE TABLE robo_rodadas (
  id TEXT PRIMARY KEY,
  origem TEXT NOT NULL CHECK (origem IN ('nfe', 'nfse')),
  cnpj TEXT NOT NULL,
  ultimo_nsu INTEGER,
  max_nsu INTEGER,
  novos INTEGER NOT NULL DEFAULT 0,
  bloqueado_656 INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL
);

CREATE INDEX idx_robo_rodadas_busca ON robo_rodadas(origem, cnpj, criado_em);
CREATE INDEX idx_robo_rodadas_criado ON robo_rodadas(criado_em);

CREATE TABLE avisos_novo (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN (
    'duplicata','filial','nome_parecido','divergencia','fornecedor_bloqueado',
    'sla_parada','conta_recorrente','lote_concluido','estoque_acao','troca_precipitada',
    'preco_acima_padrao','preco_acordado_furado','quase_duplicata','fornecedor_novo',
    'dado_pagamento_mudou','possivel_picote','benford_suspeito',
    'robo_mudo','ingestao_atrasada','resumo_descartes','recorrente_sem_nota'
  )),
  severidade TEXT NOT NULL DEFAULT 'info' CHECK (severidade IN ('info','atencao')),
  titulo TEXT NOT NULL,
  descricao TEXT,
  payload TEXT,
  chave TEXT,
  lido INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','resolvido','ignorado')),
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);

INSERT INTO avisos_novo (id, tipo, severidade, titulo, descricao, payload, chave, lido, status, criado_em, atualizado_em)
  SELECT id, tipo, severidade, titulo, descricao, payload, chave, lido, status, criado_em, atualizado_em
  FROM avisos;

DROP TABLE avisos;
ALTER TABLE avisos_novo RENAME TO avisos;

CREATE INDEX idx_avisos_status_lido ON avisos(status, lido);
CREATE INDEX idx_avisos_chave ON avisos(chave);
CREATE INDEX idx_avisos_criado_em ON avisos(criado_em);
