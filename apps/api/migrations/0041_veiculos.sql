-- 0041 — cadastro de VEÍCULOS (a frota da empresa). Fonte da verdade da frota;
-- o "custo por veículo" (área Custo) se pendura nela pela PLACA (canônica,
-- maiúscula sem separador — igual a notas.placa, pra casar direto).
--
-- Importada da planilha "Controle de Licenciamento" (aba GERAL). Guarda o que
-- interessa pro custo + identificação: renavam, ano modelo/fab, tipo
-- (Cavalo/Carreta/Utilitário), marca/modelo, chassi, cidade. Licenciamento/IPVA
-- da planilha NÃO entram aqui (fora do escopo de custo).

CREATE TABLE IF NOT EXISTS veiculos (
  id TEXT PRIMARY KEY,
  placa TEXT NOT NULL UNIQUE,
  renavam TEXT,
  ano_modelo INTEGER,
  ano_fabricacao INTEGER,
  tipo TEXT,
  tipo_carreta TEXT,
  marca_modelo TEXT,
  chassi TEXT,
  cidade TEXT,
  ativo INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT
);
