-- 0003 — Etapa 5: destinatários genéricos, fornecedores (roteamento por CNPJ)
-- e contas recorrentes.
--
-- 1) Generaliza a tabela `gestores` em "destinatários/aprovadores":
--    - novo campo `tipo`: 'manutencao' (Norte/Sul, roteados por UF) ou
--      'avulso' (aprovadores cadastrados à mão, sem UF).
--    - `regiao` passa a aceitar NULL (avulsos não têm região).
--    Precisamos RECRIAR a tabela (o CHECK antigo exigia regiao NOT NULL).
--    Como o D1 força as chaves estrangeiras no fim do lote (e não respeita
--    defer_foreign_keys), primeiro soltamos temporariamente a referência
--    notas.gestor_id (guardando os vínculos), recriamos, e restauramos.

-- Guarda os vínculos nota -> gestor atuais
CREATE TABLE _bkp_nota_gestor AS
  SELECT id AS nota_id, gestor_id FROM notas WHERE gestor_id IS NOT NULL;

-- Solta a FK temporariamente (nenhuma nota aponta pra gestores durante o DROP)
UPDATE notas SET gestor_id = NULL;

-- Recria gestores com `tipo` e `regiao` nullable; os atuais viram 'manutencao'
CREATE TABLE gestores_novo (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'avulso' CHECK (tipo IN ('manutencao','avulso')),
  regiao TEXT CHECK (regiao IS NULL OR regiao IN ('norte','sul')),
  whatsapp TEXT NOT NULL,
  ufs TEXT NOT NULL DEFAULT '[]',
  ativo INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO gestores_novo (id, nome, tipo, regiao, whatsapp, ufs, ativo, criado_em, atualizado_em)
  SELECT id, nome, 'manutencao', regiao, whatsapp, ufs, ativo, criado_em, atualizado_em
  FROM gestores;
DROP TABLE gestores;
ALTER TABLE gestores_novo RENAME TO gestores;

-- Restaura os vínculos nota -> gestor
UPDATE notas
  SET gestor_id = (SELECT b.gestor_id FROM _bkp_nota_gestor b WHERE b.nota_id = notas.id)
  WHERE id IN (SELECT nota_id FROM _bkp_nota_gestor);
DROP TABLE _bkp_nota_gestor;

-- 2) Fornecedores: liga um CNPJ ao destinatário padrão. É o "histórico" que
--    aprende sozinho (upsert por CNPJ ao salvar uma nota) e também editável
--    na tela de Fornecedores.
CREATE TABLE fornecedores (
  id TEXT PRIMARY KEY,
  cnpj TEXT NOT NULL UNIQUE,
  nome TEXT,
  destinatario_id TEXT REFERENCES gestores(id),
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_fornecedores_cnpj ON fornecedores(cnpj);

-- 3) Contas recorrentes: campos na própria nota.
ALTER TABLE notas ADD COLUMN recorrente INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notas ADD COLUMN recorrencia TEXT;
ALTER TABLE notas ADD COLUMN categoria TEXT;

CREATE INDEX idx_notas_recorrente ON notas(recorrente);
