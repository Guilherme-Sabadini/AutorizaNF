-- 0058 — Reforma do Custo: MODELO CANÔNICO de veículo. O `marca_modelo` é
-- texto livre da planilha e a comparação por modelo exigia igualdade exata da
-- string normalizada — "FH 460" e "FH460 4X2" fatiavam o MESMO caminhão em
-- grupos diferentes. Agora cada veículo pode apontar pra um nome canônico
-- (SEMPRE gravado já normalizado: maiúsculo, sem acento/pontuação); NULL =
-- continua derivando de marca_modelo, como sempre. A unificação é uma tela
-- (escolhe as grafias → um nome), sem tabela nova nem FK. Aditiva.
ALTER TABLE veiculos ADD COLUMN modelo_canonico TEXT;
