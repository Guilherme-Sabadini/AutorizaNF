-- 0005 — Etapa A (Experiência do Gestor 2.0): pipeline de entrada inteligente.
--
-- 1) Snapshot imutável (prova de auditoria): SHA-256 dos bytes originais,
--    calculado NO SERVIDOR no momento do cadastro, + cópia write-once no R2
--    em snapshots/{ano}/{nota_id}/original.{ext}. Nota antiga (de antes desta
--    migration) fica com os campos nulos — sem erro, o detalhe só não mostra
--    o bloco de snapshot.
-- 2) Resumo de IA: uma frase curta gerada em background depois do cadastro.
--    Enquanto não existe (ou se a IA falhar), o frontend usa o fallback
--    "{Emitente} — R$ {valor}".
-- 3) Placa do veículo: extraída por regex dos itens/infCpl do XML (ou do texto
--    do PDF) e, se o regex não achar, sugerida pela IA na mesma chamada do
--    resumo. placa_ausente=1 marca nota SEM placa roteada pra gestor de
--    manutenção (Norte/Sul) — aviso, nunca bloqueio.

ALTER TABLE notas ADD COLUMN snapshot_hash TEXT;
ALTER TABLE notas ADD COLUMN snapshot_r2_key TEXT;
ALTER TABLE notas ADD COLUMN snapshot_criado_em TEXT;

ALTER TABLE notas ADD COLUMN resumo_ia TEXT;

-- Placa canônica: maiúsculas, sem hífen, 7 caracteres (ABC1234 ou ABC1D23).
ALTER TABLE notas ADD COLUMN placa TEXT;
-- De onde veio: 'regex' | 'ia' | 'manual' (null = sem placa)
ALTER TABLE notas ADD COLUMN placa_origem TEXT;
ALTER TABLE notas ADD COLUMN placa_ausente INTEGER NOT NULL DEFAULT 0;

-- Agregações por fornecedor (mediana histórica do resumo de IA agora; alerta
-- de recusa anterior e score de fornecedor nas etapas C/D).
CREATE INDEX idx_notas_emitente_cnpj ON notas(emitente_cnpj);
