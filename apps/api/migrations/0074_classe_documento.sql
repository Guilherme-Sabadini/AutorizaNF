-- FASE 3 do AutorizaNF 2.0 (06/08/2026) — a CLASSE do documento.
-- Nem tudo que entra é "nota fiscal de compra": conta de luz/telefone/água é
-- FATURA (não tem aprovador, você confere e paga) e GNRE/DARF é GUIA.
--
-- Decisão P1 (aprovada pelo Guilherme): coluna ADITIVA em `notas`, não
-- recriação do CHECK — `notas` é o coração do banco (eventos e tokens têm FK
-- pra ela) e recriar seria a migration mais arriscada possível. `tipo`
-- continua sendo o valor técnico (nfe/cte/nfse); a INTERFACE exibe pela classe.
-- Sem CHECK de propósito: a validação fica na aplicação (mesmo padrão de
-- categoria/recorrencia), assim adicionar uma classe nova não exige migration.
ALTER TABLE notas ADD COLUMN classe TEXT NOT NULL DEFAULT 'nota';

-- Como o sistema APRENDE (o plano: "a 1ª CPFL você confirma; da 2ª em diante
-- entra direto"): a classe padrão fica no FORNECEDOR. NULL = nota normal.
ALTER TABLE fornecedores ADD COLUMN classe_padrao TEXT;

-- A lista de Faturas filtra por classe; o índice parcial mantém barato.
CREATE INDEX IF NOT EXISTS idx_notas_classe ON notas(classe) WHERE classe != 'nota';
