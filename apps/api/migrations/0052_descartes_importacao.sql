-- 0052 - Lixeira da importacao (24/07/2026): TUDO que bate na porta automatica
-- (/api/importar) e e filtrado passa a deixar RASTRO - linha nesta tabela +
-- XML guardado no R2 (descartes/{ano}/{id}.xml). Antes o descarte era
-- silencioso: a resposta dizia "ignorada" e o documento sumia da vista, sem
-- lixeira nem como medir quantas notas boas o filtro estava matando.
--
-- revisavel=1 (nao_reconhecido, combustivel_posto) aparece na tela Lixeira e
-- pode ser RECUPERADO (o XML re-entra ignorando os filtros). As demais
-- categorias (evento, propria_empresa, nota_de_entrada, nao_destinatario) sao
-- lixo legitimo em volume - ficam registradas e buscaveis, mas fora da tela.
-- Dedupe por hash SHA-256 do arquivo: reenviar o mesmo XML nao duplica a
-- linha, so incrementa visto_vezes. Sem FK de proposito (nota_id e ponteiro).

CREATE TABLE descartes_importacao (
  id TEXT PRIMARY KEY,
  hash TEXT NOT NULL,
  categoria TEXT NOT NULL CHECK (categoria IN (
    'nao_reconhecido','evento','propria_empresa','nota_de_entrada',
    'nao_destinatario','combustivel_posto'
  )),
  motivo TEXT,
  revisavel INTEGER NOT NULL DEFAULT 0,
  tipo TEXT,
  chave_acesso TEXT,
  numero TEXT,
  serie TEXT,
  emitente_nome TEXT,
  emitente_cnpj TEXT,
  destinatario_cnpj TEXT,
  valor INTEGER,
  data_emissao TEXT,
  empresa_cnpj TEXT,
  nome_arquivo TEXT,
  xml_r2_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'descartado' CHECK (status IN ('descartado','recuperado')),
  nota_id TEXT,
  visto_vezes INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_descartes_imp_hash ON descartes_importacao(hash);
CREATE INDEX idx_descartes_imp_criado ON descartes_importacao(criado_em);
CREATE INDEX idx_descartes_imp_lista ON descartes_importacao(status, revisavel, criado_em);
