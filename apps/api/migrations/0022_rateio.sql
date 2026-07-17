-- 0022_rateio.sql — Fase 3D: rateio de uma nota por veículo/centro de custo
-- (transportadora divide o custo entre caminhões/setores — ex.: R$ 600 do
-- caminhão ABC1D23, R$ 400 do setor Manutenção). Cada linha é um rótulo livre
-- (placa, setor…) + o valor em CENTAVOS. Sem FK de propósito: o DELETE da nota
-- limpa junto no mesmo batch (evita fragilidade de ordem de FK no D1).
-- Aditiva: só tabela nova + índice.

CREATE TABLE nota_rateio (
  id TEXT PRIMARY KEY,
  nota_id TEXT NOT NULL,
  rotulo TEXT NOT NULL,
  valor_centavos INTEGER NOT NULL,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_nota_rateio_nota ON nota_rateio(nota_id);
