-- 0066 — CARIMBO DE PROVENIENCIA do roteamento (item 3 do plano de automacao):
-- POR QUE esta nota foi pra ESTA pessoa. Ate aqui isso existia so na resposta
-- do preview (`origem_sugestao`) e EVAPORAVA no cadastro — depois ninguem mais
-- sabia dizer. Inspiracao: CODEOWNERS do GitHub (mostra a LINHA que decidiu) e
-- o `reason` tipado do LaunchDarkly; a licao do Salesforce e "nao confie no
-- log, materialize a proveniencia na linha".
--
-- Vira selo na nota ("Foi pro Sanio porque: historico do fornecedor") e
-- destrava a pergunta inversa: "quais notas foram pro Rover POR CAUSA da
-- regra 7?".
--   PADRAO_FORNECEDOR = destinatario declarado no cadastro do CNPJ
--   HISTORICO         = aprendido pela 1a nota do fornecedor (COALESCE)
--   FILIAL            = padrao de outra unidade da mesma raiz de CNPJ
--   POR_UF            = gestor de manutencao que atende a UF
--   REGRA             = regra do motor casou (ref = id da regra)
--   MANUAL            = o admin escolheu na mao (preview, edicao, lote)
--   OVERRIDE_LOTE     = escolha pontual no envio em lote
--   DELEGACAO         = suplente vigente assumiu no envio (ref = id)
--   DEVOLVIDA         = o proprio aprovador indicou o correto ("nao e minha")
--   ROTA_ESTOQUE      = fila compartilhada do estoque
-- NULL = nota anterior a esta migration (a tela diz "nao registrado").
ALTER TABLE notas ADD COLUMN motivo_roteamento TEXT;

-- Referencia do motivo quando ele aponta pra algo: id da regra, id da
-- delegacao, CNPJ da filial, nome de quem devolveu. Texto livre curto.
ALTER TABLE notas ADD COLUMN motivo_roteamento_ref TEXT;
