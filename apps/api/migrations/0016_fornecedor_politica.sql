-- 0016_fornecedor_politica.sql — Fase 1 (contas a pagar guiado por padrões):
-- o fornecedor ganha um PERFIL com política própria (categoria padrão, prazo
-- de pagamento, forma de pagamento, placa obrigatória, estado) + apelido e
-- observações livres, e nasce a lista EDITÁVEL de categorias.
-- Aditiva: só ALTER TABLE ADD COLUMN e uma tabela nova — nenhum dado tocado.
-- (Regra deste projeto: comentário só de LINHA INTEIRA — o migrar.ps1 achata
-- o arquivo numa linha só pra aplicar por --command. Acentos nos seeds vão
-- por char() pra não depender da codificação do console do Windows.)

ALTER TABLE fornecedores ADD COLUMN apelido TEXT;
ALTER TABLE fornecedores ADD COLUMN observacoes TEXT;
ALTER TABLE fornecedores ADD COLUMN estado TEXT NOT NULL DEFAULT 'ativo' CHECK (estado IN ('ativo','inativo','bloqueado'));
ALTER TABLE fornecedores ADD COLUMN categoria_padrao TEXT;
ALTER TABLE fornecedores ADD COLUMN prazo_pagamento_dias INTEGER CHECK (prazo_pagamento_dias IS NULL OR (prazo_pagamento_dias >= 1 AND prazo_pagamento_dias <= 365));
ALTER TABLE fornecedores ADD COLUMN forma_pagamento TEXT CHECK (forma_pagamento IS NULL OR forma_pagamento IN ('boleto','pix','transferencia'));
ALTER TABLE fornecedores ADD COLUMN placa_obrigatoria INTEGER NOT NULL DEFAULT 0;

-- Lista editável de categorias de nota/conta. Os nomes ficam em minúsculas
-- (igual às categorias antigas 'energia'/'aluguel'/... já gravadas em notas);
-- a interface capitaliza na exibição. NOCASE evita duplicar por maiúsculas.
CREATE TABLE categorias (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL UNIQUE COLLATE NOCASE,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Seeds: as 4 novas da Fase 1 + as 5 que as contas recorrentes já usavam.
-- char(231)=c-cedilha, char(227)=a-til, char(237)=i-agudo.
INSERT INTO categorias (id, nome) VALUES (lower(hex(randomblob(16))), 'manuten' || char(231) || char(227) || 'o');
INSERT INTO categorias (id, nome) VALUES (lower(hex(randomblob(16))), 'combust' || char(237) || 'vel');
INSERT INTO categorias (id, nome) VALUES (lower(hex(randomblob(16))), 'estoque');
INSERT INTO categorias (id, nome) VALUES (lower(hex(randomblob(16))), 'recapagem');
INSERT INTO categorias (id, nome) VALUES (lower(hex(randomblob(16))), 'energia');
INSERT INTO categorias (id, nome) VALUES (lower(hex(randomblob(16))), 'aluguel');
INSERT INTO categorias (id, nome) VALUES (lower(hex(randomblob(16))), 'seguro');
INSERT INTO categorias (id, nome) VALUES (lower(hex(randomblob(16))), 'gnre');
INSERT INTO categorias (id, nome) VALUES (lower(hex(randomblob(16))), 'outros');
