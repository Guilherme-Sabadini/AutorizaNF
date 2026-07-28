-- 0065 — tipo 'envio_agendado' na Central de Avisos: a janela de
-- arrependimento (item 1, migration 0064) venceu e as notas foram pro
-- aprovador SOZINHAS. UM aviso por rodada do cron (nao um por nota) — o admin
-- precisa saber o que saiu da mesa dele sem clique.
-- O SQLite nao altera CHECK — recria a tabela COPIANDO os dados. Baseada na
-- 0063, a versao MAIS RECENTE do CHECK (conferido).

CREATE TABLE avisos_novo (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN (
    'duplicata','filial','nome_parecido','divergencia','fornecedor_bloqueado',
    'sla_parada','conta_recorrente','lote_concluido','estoque_acao','troca_precipitada',
    'preco_acima_padrao','preco_acordado_furado','quase_duplicata','fornecedor_novo',
    'dado_pagamento_mudou','possivel_picote','benford_suspeito',
    'robo_mudo','ingestao_atrasada','resumo_descartes','recorrente_sem_nota',
    'itens_nao_gravados','aplicacao_divergente','nota_devolvida','envio_agendado'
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
