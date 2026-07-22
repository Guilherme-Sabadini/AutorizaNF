-- 0047 — Etapa 8 do batch (22/07/2026): CATEGORIA DE PEÇA + compatibilidade
-- entre anos do mesmo modelo de veículo.
--
-- Por que existe: na aba "por modelo de veículo" a pergunta é "essa peça que
-- comprei pro caminhão 2020 serve no 2022?". Isso NÃO dá pra deduzir da nota —
-- depende do tipo de peça. Filtro/bateria/óleo costumam servir entre anos da
-- mesma geração; motor/injeção/câmbio são específicos por ano.
--
-- Regra da casa: o sistema SUGERE (classifica o item pela palavra-chave) e o
-- usuário CONFIRMA (a tabela é editável na tela). Nada aqui decide compra.
-- Sem FK (padrão das auxiliares deste projeto).

CREATE TABLE IF NOT EXISTS categorias_peca (
  id TEXT PRIMARY KEY,
  -- nome da categoria (minúsculo, único) — ex.: filtros, baterias, motor
  categoria TEXT NOT NULL,
  -- palavras que identificam a categoria no NOME do item, separadas por vírgula
  palavras_chave TEXT NOT NULL DEFAULT '',
  -- 1 = costuma servir entre anos da mesma geração; 0 = específica por ano/motor
  compativel_entre_anos INTEGER NOT NULL DEFAULT 0,
  -- 1 = peça essencial de manutenção (a Etapa 9 usa junto com intervalo_dias)
  essencial INTEGER NOT NULL DEFAULT 0,
  -- intervalo de troca esperado em DIAS (o sistema não tem hodômetro/km)
  intervalo_dias INTEGER,
  observacao TEXT,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_categorias_peca_nome
  ON categorias_peca (categoria COLLATE NOCASE);

-- Seeds: ponto de partida pesquisado, TODOS editáveis na tela (nome, palavras,
-- compatibilidade, essencial e intervalo). Sem acento de propósito — o
-- migrar.ps1 manda o SQL como argumento de linha de comando no Windows, e a
-- classificação já ignora acento/caixa dos dois lados.
INSERT OR IGNORE INTO categorias_peca
  (id, categoria, palavras_chave, compativel_entre_anos, essencial, intervalo_dias, observacao, criado_em, atualizado_em)
VALUES
  ('cp-filtros',    'filtros',          'FILTRO,ELEMENTO FILTRANTE,RACOR',       1, 1, 90,  'Filtro de combustivel/oleo ~90 dias; Racor ~120; ar ~180. Ajuste pela sua operacao.', datetime('now'), datetime('now')),
  ('cp-oleos',      'oleos',            'OLEO,LUBRIFICANTE,GRAXA,ARLA',          1, 1, 90,  'Oleo de motor diesel ~25.000 km (~90 dias na media da frota).', datetime('now'), datetime('now')),
  ('cp-baterias',   'baterias',         'BATERIA',                               1, 1, 540, 'Bateria dura de 1 a 2 anos.', datetime('now'), datetime('now')),
  ('cp-correias',   'correias',         'CORREIA,TENSOR',                        1, 0, NULL, '', datetime('now'), datetime('now')),
  ('cp-lampadas',   'lampadas',         'LAMPADA,FAROL,LANTERNA',                1, 0, NULL, '', datetime('now'), datetime('now')),
  ('cp-mangueiras', 'mangueiras',       'MANGUEIRA,TUBO,ABRACADEIRA',            1, 0, NULL, '', datetime('now'), datetime('now')),
  ('cp-pneus',      'pneus',            'PNEU,RECAPAGEM,CAMARA',                 1, 1, 360, 'Pneu/recapagem: intervalo muito dependente de rota e carga.', datetime('now'), datetime('now')),
  ('cp-freios',     'freios',           'FREIO,LONA,PASTILHA,TAMBOR,DISCO',      1, 1, 270, '', datetime('now'), datetime('now')),
  ('cp-motor',      'motor',            'MOTOR,PISTAO,BIELA,VIRABREQUIM,CABECOTE', 0, 0, NULL, 'Especifico por ano/motor - nao assumir que serve entre anos.', datetime('now'), datetime('now')),
  ('cp-injecao',    'injecao',          'BICO,INJETOR,BOMBA INJETORA,COMMON RAIL', 0, 0, NULL, 'Especifico por ano/motor.', datetime('now'), datetime('now')),
  ('cp-eletronica', 'eletronica',       'ECM,SENSOR,MODULO,CENTRAL,CHICOTE',     0, 0, NULL, 'Especifico por ano/versao.', datetime('now'), datetime('now')),
  ('cp-cambio',     'cambio',           'CAMBIO,TRANSMISSAO,CARDA,CARDAN,DIFERENCIAL', 0, 0, NULL, 'Nao intercambia entre tracoes diferentes (4x2 x tracado).', datetime('now'), datetime('now')),
  ('cp-embreagem',  'embreagem',        'EMBREAGEM,PLATO,DISCO DE EMBREAGEM,ATUADOR', 0, 0, NULL, 'Especifico por ano/cambio.', datetime('now'), datetime('now')),
  ('cp-cabine',     'cabine e lataria', 'CABINE,PARALAMA,PARACHOQUE,CAPO,PORTA,RETROVISOR', 0, 0, NULL, 'Especifico por ano/cabine.', datetime('now'), datetime('now')),
  ('cp-suspensao',  'suspensao',        'MOLA,AMORTECEDOR,FEIXE,BOLSA DE AR,PIVO', 1, 0, NULL, '', datetime('now'), datetime('now'));

-- Categoria CONFIRMADA de um item canônico (o "eu confirmo" do usuário).
-- NULL = ainda não confirmada; a tela mostra a sugestão por palavra-chave.
ALTER TABLE itens_canonicos ADD COLUMN categoria_peca TEXT;
CREATE INDEX IF NOT EXISTS idx_itens_canonicos_categoria
  ON itens_canonicos (categoria_peca);
