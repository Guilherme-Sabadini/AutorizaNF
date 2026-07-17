-- 0029_conta_recorrente_alerta.sql — Estágio 7 (notificações de contas
-- recorrentes no sino):
--   1. conta_recorrente_alerta: configuração de lembrete por conta recorrente
--      (quantos dias antes começar, quantas vezes avisar, vencimento do próximo
--      mês opcional, e o estado "programado" que desliga os avisos).
--   2. avisos: aceitar o tipo novo 'conta_recorrente' — o SQLite não altera
--      CHECK, então recria a tabela COPIANDO os dados (mesmo padrão da 0019).

CREATE TABLE conta_recorrente_alerta (
  -- 1:1 com a nota recorrente
  nota_id TEXT PRIMARY KEY REFERENCES notas(id),
  -- começa a avisar N dias antes do vencimento
  dias_antes INTEGER NOT NULL DEFAULT 3,
  -- quantos avisos no total (1 por dia a partir de dias_antes)
  repeticoes INTEGER NOT NULL DEFAULT 1,
  -- vencimento do PRÓXIMO mês, escolhido à mão (opcional). NULL = projeta pela
  -- periodicidade da nota.
  proximo_vencimento TEXT,
  -- 1 = conta já programada no banco → o sino PARA de avisar sobre ela
  programado INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);

-- Recria avisos estendendo o CHECK de tipo com 'conta_recorrente'
CREATE TABLE avisos_novo (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('duplicata','filial','nome_parecido','divergencia','fornecedor_bloqueado','sla_parada','conta_recorrente')),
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
