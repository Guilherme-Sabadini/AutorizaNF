-- 0057 — Reforma do Custo: GARANTIA AUTOMÁTICA (inspirada no warranty
-- recovery do Trimble TMT). Cada categoria de peça pode ter um prazo de
-- garantia em dias; quando a MESMA peça é comprada de novo pra MESMA placa
-- dentro desse prazo, o sistema grita "NÃO PAGUE — acione a garantia" (aviso
-- no sino + destaque na lente Trocas). NULL = categoria sem controle de
-- garantia (comportamento de hoje). Aditiva.
ALTER TABLE categorias_peca ADD COLUMN garantia_dias INTEGER;
