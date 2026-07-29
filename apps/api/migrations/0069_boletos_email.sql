-- 0069 — BOLETO POR EMAIL (29/07/2026, decisão do Guilherme na conversa):
-- o endereço boletos@boletosbluetransportes.com entrega o email direto no
-- Worker (Email Routing), que lê os anexos, casa o boleto com a nota pelo
-- CNPJ + valor e preenche o vencimento. Email NUNCA decide nada.
--
-- (a) emails_recebidos: auditoria de TODO email que chegou (inclusive os
--     ignorados) — nada é processado sem rastro, mesma filosofia da lixeira.
-- (b) email_anexos: dedupe por hash SHA-256 do anexo — fornecedor que manda
--     o mesmo boleto 2x (ou por 2 listas) não processa duas vezes.
-- (c) avisos: CHECK estendido com os 2 tipos novos (7ª recriação, baseada na
--     0068, a versão MAIS RECENTE — conferido):
--       boleto_casado   (nível LOG — "entrou sozinho", vai pra aba Atividade)
--       boleto_pendente (nível ATENÇÃO — sem nota correspondente / ambíguo /
--                        ilegível: precisa do admin)

CREATE TABLE emails_recebidos (
  id TEXT PRIMARY KEY,
  remetente TEXT,
  assunto TEXT,
  anexos_total INTEGER NOT NULL DEFAULT 0,
  casados INTEGER NOT NULL DEFAULT 0,
  pendentes INTEGER NOT NULL DEFAULT 0,
  xml_ingeridos INTEGER NOT NULL DEFAULT 0,
  duplicados INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'processado' CHECK (status IN ('processado','ignorado','erro')),
  detalhe TEXT,
  criado_em TEXT NOT NULL
);
CREATE INDEX idx_emails_recebidos_criado ON emails_recebidos(criado_em);

CREATE TABLE email_anexos (
  hash TEXT PRIMARY KEY,
  email_id TEXT NOT NULL,
  nome TEXT,
  resultado TEXT,
  nota_id TEXT,
  criado_em TEXT NOT NULL
);

CREATE TABLE avisos_novo (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN (
    'duplicata','filial','nome_parecido','divergencia','fornecedor_bloqueado',
    'sla_parada','conta_recorrente','lote_concluido','estoque_acao','troca_precipitada',
    'preco_acima_padrao','preco_acordado_furado','quase_duplicata','fornecedor_novo',
    'dado_pagamento_mudou','possivel_picote','benford_suspeito',
    'robo_mudo','ingestao_atrasada','resumo_descartes','recorrente_sem_nota',
    'itens_nao_gravados','aplicacao_divergente','nota_devolvida','envio_agendado',
    'boleto_casado','boleto_pendente'
  )),
  severidade TEXT NOT NULL DEFAULT 'info' CHECK (severidade IN ('info','atencao','critico')),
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
