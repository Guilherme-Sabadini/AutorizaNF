-- 0033_lembrete_fornecedor.sql — Fatia 3 dos Lembretes: casar a fatura que se
-- repete todo mês com a nota REAL quando ela chega.
--
-- Um lembrete pode (opcionalmente) apontar pra um fornecedor. Guardamos o
-- CNPJ, não o id do cadastro: o CNPJ é o que a NOTA carrega (emitente_cnpj) e
-- é o mesmo casamento que o resto do sistema já usa (score, mediana, política
-- do fornecedor). Assim o lembrete não quebra se o cadastro do fornecedor for
-- fundido/recriado — e a busca da nota do mês é um WHERE direto no índice
-- idx_notas_emitente_cnpj (que já existe desde a 0005).
--
-- NULL = lembrete solto, sem fornecedor (o comportamento de sempre).
--
-- Nada aqui RESOLVE lembrete sozinho: a chegada da nota é só um aviso na tela
-- ("✅ Nota chegou"). Marcar como pago continua sendo decisão do dono.

ALTER TABLE lembretes ADD COLUMN fornecedor_cnpj TEXT;
