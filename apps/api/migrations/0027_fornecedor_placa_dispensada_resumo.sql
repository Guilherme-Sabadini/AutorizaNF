-- 0027_fornecedor_placa_dispensada_resumo.sql — Item 3 (07/2026):
-- INVERTE a regra da placa. Antes era opt-IN: a nota só ganhava o aviso
-- "falta a placa" quando o gestor era de manutenção OU o fornecedor tinha
-- placa_obrigatoria=1. Agora é opt-OUT: TODA nota sem placa avisa, a menos
-- que o fornecedor esteja explicitamente DISPENSADO (placa_dispensada=1) —
-- pra fornecedores que nunca têm veículo (energia, aluguel, seguro...).
-- Aditiva: só ALTER TABLE ADD COLUMN, nenhum dado tocado. A coluna antiga
-- placa_obrigatoria vira LEGADO (não é mais lida por nenhuma regra) — fica
-- na tabela pra não precisar recriar (mais seguro no D1); pode ser removida
-- num futuro copy-rename se incomodar.
-- (Regra deste projeto: comentário só de LINHA INTEIRA — o migrar.ps1 achata
-- o arquivo numa linha só pra aplicar por --command.)

ALTER TABLE fornecedores ADD COLUMN placa_dispensada INTEGER NOT NULL DEFAULT 0;

-- Item 6 — RESUMO PADRÃO do fornecedor: um texto fixo que o admin escreve no
-- cadastro e que passa a ser o resumo de TODA nota nova deste fornecedor (o
-- que o gestor vê no topo do card). Útil pra fornecedor de serviço periódico
-- e idêntico (ex.: METAORA só faz "checklist mensal"). Quando definido,
-- pré-preenche o resumo_ia da nota no cadastro (a IA não sobrescreve) e o
-- admin ainda pode ajustar por nota (item 4). Separado de `observacoes`, que
-- segue sendo anotação interna. NULL = sem resumo padrão (usa a IA).
ALTER TABLE fornecedores ADD COLUMN resumo_padrao TEXT;
