-- 0013_avisos.sql — Etapa 3 das melhorias (Central de Avisos / sininho):
-- avisos gerados pelo backend no momento do evento (duplicata barrada,
-- possível filial, fornecedores com nomes parecidos, divergência de CNPJ em
-- nota manual). Resolver/ignorar ARQUIVA (status) — nunca apaga (auditoria).

CREATE TABLE avisos (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('duplicata','filial','nome_parecido','divergencia')),
  severidade TEXT NOT NULL DEFAULT 'info' CHECK (severidade IN ('info','atencao')),
  titulo TEXT NOT NULL,
  descricao TEXT,
  -- JSON: ids relevantes + comparação lado a lado pro botão "Comparar"
  payload TEXT,
  -- dedupe: enquanto existir um aviso ABERTO com a mesma chave, não recria
  -- (ex.: a mesma duplicata barrada 3 vezes vira UM aviso)
  chave TEXT,
  lido INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','resolvido','ignorado')),
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);

CREATE INDEX idx_avisos_status_lido ON avisos(status, lido);
CREATE INDEX idx_avisos_chave ON avisos(chave);
