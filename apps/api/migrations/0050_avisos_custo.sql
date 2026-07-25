-- 0050 — Controle de Custo 2.0 (24/07/2026): a Central de Avisos ganha os tipos
-- da defesa na entrada e do olho forense. O SQLite não altera CHECK — recria a
-- tabela COPIANDO todos os dados (mesmo padrão das 0003/0017/0019/0035/0048).
-- `avisos` não é alvo de nenhuma FK, então a troca é segura; os índices são
-- recriados junto.
--
-- Já inclui de uma vez TODOS os tipos das Fatias 2, 3 e 6 do plano, pra não ter
-- que recriar a tabela a cada fatia. Só o 'preco_acima_padrao' (Fatia 2) é
-- gerado por enquanto; os demais entram quando as fatias forem implementadas.

CREATE TABLE avisos_novo (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN (
    'duplicata','filial','nome_parecido','divergencia','fornecedor_bloqueado',
    'sla_parada','conta_recorrente','lote_concluido','estoque_acao','troca_precipitada',
    'preco_acima_padrao','preco_acordado_furado','quase_duplicata','fornecedor_novo',
    'dado_pagamento_mudou','possivel_picote','benford_suspeito'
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
