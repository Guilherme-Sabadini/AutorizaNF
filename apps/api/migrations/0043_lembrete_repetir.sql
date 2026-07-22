-- 0043 — Etapa 4 do batch (22/07/2026): alerta RECORRENTE no lembrete de data
-- única. "Alerta dia X, avisar a cada N dias após a data" — o aviso repete a
-- cada N dias até o usuário dar o OK (concluir). NULL = sem repetição (como
-- era). Só faz sentido com `data` preenchida e repete_mensal = 0.
ALTER TABLE lembretes ADD COLUMN repetir_cada_dias INTEGER;
