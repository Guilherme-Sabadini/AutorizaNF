-- 0049 — Categoria de peça "combustivel" (23/07/2026)
--
-- PROBLEMA: "OLEO DIESEL B S10" e "ARLA" caíam na categoria `oleos`, que está
-- marcada como peça ESSENCIAL com intervalo de 90 dias. Resultado: abastecer o
-- mesmo caminhão duas vezes no mês virava alerta de "trocou a peça antes da
-- hora" na aba Frota. Abastecimento não é troca de peça.
--
-- SOLUÇÃO: categoria própria `combustivel`, NÃO essencial (fora do alerta de
-- troca precoce), mas seguindo normalmente na comparação de preço entre
-- fornecedores — que é onde o diesel realmente pesa no bolso.
--
-- A classificação escolhe a palavra-chave MAIS LONGA que casa, então em
-- "OLEO DIESEL B S10" o "DIESEL" (6 letras) vence o "OLEO" (4) e o item cai em
-- combustível. ARLA sai da lista de `oleos` pelo mesmo motivo.
--
-- Sem acento nos textos (o migrar.ps1 manda o SQL como argumento de linha de
-- comando no Windows) — mesmo padrão da 0047.

INSERT OR IGNORE INTO categorias_peca
  (id, categoria, palavras_chave, compativel_entre_anos, essencial, intervalo_dias, observacao, criado_em, atualizado_em)
VALUES (
  'cp-combustivel',
  'combustivel',
  'DIESEL,ARLA,GASOLINA,ETANOL,ALCOOL,GNV,COMBUSTIVEL',
  1,
  0,
  NULL,
  'Abastecimento - nao e troca de peca, fica fora do alerta de troca precoce. Segue na comparacao de preco entre fornecedores.',
  datetime('now'),
  datetime('now')
);

-- Tira ARLA de "oleos" (o diesel ja sai sozinho pela palavra mais longa).
UPDATE categorias_peca
   SET palavras_chave = 'OLEO,LUBRIFICANTE,GRAXA',
       atualizado_em = datetime('now')
 WHERE categoria = 'oleos';
