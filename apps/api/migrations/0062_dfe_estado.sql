-- 0062 - estado do robo de NF-e NA NUVEM (distribuicao DFe rodando no proprio
-- Worker, cron horario). Substitui os arquivos ultimo-nsu-<cnpj>.txt /
-- recuperar-<cnpj>.txt / bloqueado-ate-<cnpj>.txt do notebook.
--
-- SEM SEED de proposito: tabela vazia = robo da nuvem DESLIGADO (a rodada nao
-- faz nada sem linhas). O corte e feito a mao no cutover: semear os 11 CNPJs
-- com os valores atuais dos txt locais e desativar a tarefa agendada local --
-- assim nunca ha dois consumidores nossos brigando pela mesma cota.
CREATE TABLE IF NOT EXISTS dfe_estado (
  cnpj TEXT PRIMARY KEY,              -- 14 digitos, filial destinataria
  ativo INTEGER NOT NULL DEFAULT 1,   -- 0 = pausa este CNPJ (sem apagar estado)
  ultimo_nsu INTEGER NOT NULL DEFAULT 0,
  alvo_recuperacao INTEGER,           -- NULL = sem trecho pendente; senao, o
                                      -- ponteiro do servidor visto no 656 (o
                                      -- trecho ultimo_nsu+1..alvo foi consumido
                                      -- pela cota compartilhada/KMM e volta so
                                      -- por consNSU)
  bloqueado_ate TEXT,                 -- ISO; janela de ~1h apos um 656
  atualizado_em TEXT
);
