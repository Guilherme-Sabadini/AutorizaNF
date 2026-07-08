-- 0012_unicidade_nota.sql — Etapa 1.1 das melhorias (unicidade de nota):
-- NF-e/CT-e já são únicas pela chave de acesso (UNIQUE desde a 0001).
-- Pra nota SEM chave (NFS-e/manual), a identidade é CNPJ do emitente +
-- número + série (série vazia conta como igual — sem isso o SQLite trataria
-- NULL como sempre-diferente e a trava não pegaria nada).
--
-- ⚠️ PRÉ-REQUISITO: zero duplicatas no banco. Em 08/07/2026 havia 4 pares
-- duplicados em produção (METAORA 20643; THERMO DALLA 41/43/44) — o índice
-- NÃO pode ser criado antes de o usuário excluir um lado de cada par pela
-- tela da nota (o migrar.ps1 vai falhar nesta migration enquanto houver
-- duplicata; nada depois dela é aplicado).

CREATE UNIQUE INDEX idx_notas_unicas_sem_chave
ON notas(emitente_cnpj, numero, COALESCE(serie, ''))
WHERE chave_acesso IS NULL AND emitente_cnpj IS NOT NULL AND numero IS NOT NULL;
