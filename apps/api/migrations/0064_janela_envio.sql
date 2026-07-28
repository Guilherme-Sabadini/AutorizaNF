-- 0064 — JANELA DE ARREPENDIMENTO (item 1 do plano de automacao): a nota nova
-- entra ja AGENDADA pra ir ao aprovador daqui a N minutos, e nesse meio tempo
-- o admin pode cancelar, mudar o destino ou mandar na hora.
--
-- Por que resolve o gargalo medido: a nota espera mediana de 2 DIAS (p90 7)
-- na mesa do admin ate ele clicar "enviar", enquanto o aprovador decide em 29
-- minutos. Com a janela, as notas saem sozinhas e cada CANCELAMENTO vira a
-- medicao do erro do roteamento automatico, em producao e com risco zero.
--
-- DESVIO CONSCIENTE da ideia original: a ideia falava num status novo
-- ('agendada_para_envio'). Aqui a nota continua 'recebida' e o agendamento e
-- so a coluna abaixo — status novo exigiria recriar a tabela `notas` (CHECK)
-- e revisar TODO filtro de status do sistema, sem ganho nenhum: "recebida com
-- enviar_em" ja diz tudo, e nota agendada continua aparecendo/editavel como
-- qualquer recebida.
--   enviar_em NULL  = sem agendamento (fluxo manual de sempre)
--   enviar_em <= agora = o cron manda na proxima passada
ALTER TABLE notas ADD COLUMN enviar_em TEXT;

-- O cron varre por (enviar_em, status) a cada 10 minutos: indice parcial so
-- das notas agendadas (a esmagadora maioria fica NULL e nem entra no indice).
CREATE INDEX IF NOT EXISTS idx_notas_enviar_em ON notas(enviar_em)
  WHERE enviar_em IS NOT NULL;
