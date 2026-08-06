-- Nota com natureza de operação de GARANTIA nunca é paga (decisão do Guilherme
-- 30/07/2026). Coluna GERADA virtual (mesmo padrão do fornecedores.cnpj_raiz na
-- 0010): deriva SEMPRE da natureza_operacao — editar a natureza corrige a flag
-- sozinho, e nenhum INSERT precisa conhecer a coluna. LIKE do SQLite é
-- case-insensitive em ASCII ("GARANTIA"/"Garantia" casam; a palavra não tem acento).
ALTER TABLE notas ADD COLUMN garantia INTEGER GENERATED ALWAYS AS (
  CASE WHEN natureza_operacao LIKE '%garantia%' THEN 1 ELSE 0 END
) VIRTUAL;
