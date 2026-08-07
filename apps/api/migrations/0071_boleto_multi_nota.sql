-- 0071 (30/07/2026) — boleto casando com VÁRIAS notas (um boleto pra NFE+NFS
-- do mesmo fornecedor) + casamento MANUAL. A lista completa das notas casadas
-- fica no anexo como JSON [{id, numero}] — `nota_id` continua sendo a
-- primeira (compatibilidade com a tela e o "Ver NF").
ALTER TABLE email_anexos ADD COLUMN notas_json TEXT;
