-- 0031_lembretes.sql — Área de Lembretes (privada por usuário).
--
-- Um lembrete simples e PESSOAL: cada linha pertence a um usuario_id e só o
-- dono enxerga (as rotas filtram por usuário). Serve tanto pra tarefa solta
-- ("ligar pro contador dia 20") quanto pra fatura que se repete todo mês
-- ("aluguel dia 10") — o mesmo registro, mudando só o liga/desliga
-- `repete_mensal`.
--
-- Fatia 1: só o CRUD (a tela funciona). O aviso automático (badge no menu
-- quando um lembrete está chegando) entra na Fatia 2, reusando estes campos.

CREATE TABLE lembretes (
  id TEXT PRIMARY KEY,
  -- DONO do lembrete — a área é privada, ninguém vê o do outro
  usuario_id TEXT NOT NULL,
  texto TEXT NOT NULL,
  -- 0 = data única | 1 = repete todo mês (usa dia_mes no lugar de data)
  repete_mensal INTEGER NOT NULL DEFAULT 0,
  -- AAAA-MM-DD (usado quando repete_mensal = 0)
  data TEXT,
  -- 1..31, dia do vencimento (usado quando repete_mensal = 1)
  dia_mes INTEGER,
  -- avisar N dias antes do dia (0 = no próprio dia). Usado na Fatia 2.
  dias_antes INTEGER NOT NULL DEFAULT 0,
  -- data única: 1 = concluído
  concluido INTEGER NOT NULL DEFAULT 0,
  concluido_em TEXT,
  -- mensal: 'AAAA-MM' do último mês marcado como pago (volta a cobrar no mês
  -- seguinte sozinho). NULL = ainda não pago neste ciclo.
  pago_referencia TEXT,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);

CREATE INDEX idx_lembretes_usuario ON lembretes(usuario_id, criado_em);
