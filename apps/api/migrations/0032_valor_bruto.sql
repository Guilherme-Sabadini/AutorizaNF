-- 0032_valor_bruto.sql — Valor bruto x líquido nas NFS-e.
--
-- Contexto: numa NFS-e o valor BRUTO (dos serviços) pode ser maior que o
-- LÍQUIDO (o que a empresa realmente paga, após retenções de ISS/IR/INSS/
-- PIS/COFINS…). O que importa pro pagamento e pro aprovador é o LÍQUIDO.
--
-- Decisão: `notas.valor` continua sendo o CANÔNICO = LÍQUIDO (o que já corre
-- em fila a pagar, guia, score, tela do gestor). Não muda nada dos dados
-- existentes. Só adicionamos `valor_bruto` — preenchido SOMENTE quando existe
-- retenção (bruto > líquido). NULL = sem retenção / não se aplica (NF-e/CT-e).
-- Assim: valor_bruto != NULL  <=>  há retenção (o admin vê; o gestor não).

ALTER TABLE notas ADD COLUMN valor_bruto INTEGER;
