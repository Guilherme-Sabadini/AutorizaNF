# Reforma da área de Custo — ideias (25/07/2026)

> Pesquisa: mecanismos reais de Fleetio, Trimble TMT, Decisiv, Geotab, SAP Ariba,
> Coupa e Oracle + o padrão VMRS (ATA/TMC) + os campos do XML da NF-e que ainda
> não usamos. Cruzado com o mapeamento completo do código atual
> (`lib/custo.ts`, `nota_itens`, `itens_canonicos`, lentes do `/custo`).
> Nada aqui foi implementado — é o cardápio pro Guilherme escolher.

---

## PARTE 0 — Furos REAIS encontrados no que já existe

Encontrados na varredura do código de hoje. Cada um deles pode gerar
comparação errada AGORA, independente de ideia nova:

1. **Item sem NCM some em silêncio** — não entra em nenhuma comparação e
   nenhuma tela avisa que ele ficou de fora.
2. **Unidade minoritária é descartada calada** — se um grupo tem 10 compras em
   "UN" e 3 em "CX", as 3 da caixa simplesmente não contam (nem aparecem como
   ignoradas).
3. **`CJ`/`CONJ`/`CJTO` não estão no mapa de unidades** — conjunto vira um
   balde separado de `JG`/`KIT`, mesmo quando é a mesma coisa.
4. **Nota com 2+ placas perde o modelo** — o histórico de itens usa só
   `n.placa` (singular), então nota multi-placa fica com modelo nulo e sai da
   lente por modelo, enquanto o gasto por modelo usa `placas` rateado.
   Números da mesma tela vêm de contas diferentes.
5. **Troca precipitada ignora nota multi-placa** — descartada inteira.
6. **Preço vira float no meio da conta** — quebra a regra "dinheiro em
   inteiro" do projeto na derivação do preço unitário.
7. **Falha ao gravar `nota_itens` só vira log** — a nota existe sem itens e
   ninguém fica sabendo (o buraco só fecha com "Reconstruir histórico" manual).
8. **"Identidade confirmada" é heurística frágil** — `chaves > 1` pode
   acontecer sem humano nenhum ter confirmado o merge.
9. **CT-e/NFS-e/PDF não têm itens** — entram no gasto por veículo mas não no
   custo por item; os totais das lentes não fecham entre si e nada explica.
10. **Comentários mentindo** (`lib/olho.ts`, migration 0006 dizem que
    `itens_json` não tem quantidade/unidade — tem desde a 0039/0040).

**Ideia zero (a mais barata e talvez a mais valiosa): a lente "O que está
FORA das contas".** Um painel dentro do Custo que lista tudo que o motor NÃO
conseguiu comparar e POR QUÊ: X itens sem NCM, Y compras de unidade
divergente, Z notas multi-placa sem modelo, W notas sem itemização, falhas de
gravação. Sistema que mostra a própria cegueira nunca engana — hoje o número
da tela parece completo e não é. (Inspiração: princípio "no silent caps" de
auditoria — truncamento silencioso lê como cobertura total.)

---

## PARTE 1 — Identidade exata do item ("cada peça tem RG")

### 1.1 A escada de identidade determinística (GTIN → cProd → part number → NCM+nome)

O XML da NF-e carrega um campo que hoje o parser **joga fora**: o
**`cEAN`/GTIN** (código de barras global do produto). Quando vem preenchido de
verdade (não "SEM GTIN"), ele é a identidade PERFEITA entre fornecedores: dois
fornecedores vendendo o filtro com o mesmo GTIN são o MESMO item — casamento
matemático, sem IA, sem fuzzy, sem dúvida.

A escada, do mais forte pro mais fraco:

1. **GTIN igual** → mesmo item, ponto final (identidade nível "ouro").
2. **`cProd` + CNPJ do fornecedor** → o código que o PRÓPRIO fornecedor usa no
   cadastro dele. Mesmo cProd do mesmo CNPJ = mesmo item DAQUELE fornecedor
   (já guardamos `codigo`, mas ele não entra na cadeia de identidade).
   Perfeito pra série de preço por fornecedor: o histórico nunca se perde
   porque o fornecedor mudou a descrição.
3. **Número de peça do fabricante** — o `extrairNumeroPeca` já existe mas é só
   rótulo decorativo. Vira chave: mesmo part number em fornecedores diferentes
   = candidato fortíssimo a mesmo item (com confirmação de 1 toque).
4. **NCM + nome normalizado** (o que existe hoje) vira o ÚLTIMO degrau, não o
   primeiro.

Cada item canônico guarda **de onde veio a identidade** (gtin / cprod /
part number / nome) e a tela mostra o selo. Comparação entre itens "ouro"
nunca mais dispara "será que é a mesma peça?".

*Inspiração: item master do SAP/Coupa + matching determinístico-primeiro da
literatura de entity resolution.*

### 1.2 A unidade tributável do XML — conversão caixa↔unidade DE GRAÇA

A descoberta mais valiosa da pesquisa: o XML da NF-e tem DOIS conjuntos de
unidade por item — o **comercial** (`uCom`/`qCom`/`vUnCom`: "CX, 2, R$ 240")
e o **tributável** (`uTrib`/`qTrib`/`vUnTrib`: "UN, 24, R$ 20"). A SEFAZ
**obriga** que `qCom×vUnCom = qTrib×vUnTrib` (rejeita a nota se não bater).

Consequência: **o fator de conversão vem pronto e auditado pela SEFAZ** —
`qTrib/qCom` = 12 unidades por caixa — e o `vUnTrib` já é o preço na unidade
mais granular. Hoje o parser ignora os três campos.

O que muda: o histórico de preço passa a ser gravado **nas duas unidades**, e
a comparação usa SEMPRE a tributável quando existe. "R$ 240 a caixa" e
"R$ 22 a unidade" viram R$ 20 vs R$ 22 — comparáveis — e o sistema descobre
sozinho que o fornecedor da caixa é mais barato (hoje ele parece 10× mais
caro ou é descartado). Além disso, cada par (uCom→uTrib) observado alimenta
uma **tabela de conversão aprendida** ("neste item, 1 CX = 12 UN"), que passa
a converter até notas antigas que só têm a unidade comercial.

*Inspiração: UoM conversion dos ERPs — mas aqui sem cadastrar nada à mão,
porque a NF-e brasileira já entrega o fator.*

### 1.3 Taxonomia hierárquica estilo VMRS (sistema → conjunto → componente)

O padrão VMRS (criado pela American Trucking Associations, usado por toda
frota pesada dos EUA) codifica manutenção em 3 níveis: **sistema** (013 =
freios), **conjunto** (freio dianteiro) e **componente** (lona de freio
dianteiro). O gênio do desenho: a granularidade é **opcional** — classifica
só o sistema quando não dá pra mais, e os relatórios agregam por prefixo
naturalmente.

Hoje a `categorias_peca` é uma lista chapada de 16 categorias por
palavra-chave. Virar árvore de 2–3 níveis (nossa numeração, inspirada no
VMRS, adaptada à frota da Barbieri) destrava:

- "quanto gastei com FREIO na frota inteira" vs "lona dianteira no modelo X"
  — mesma árvore, alturas diferentes;
- o benchmark externo: os benchmarks da Decisiv/TMC são publicados POR
  sistema VMRS — se um dia quiser comparar com o mercado, a chave já existe;
- a IA classifica no nível que tiver certeza (sistema é fácil; componente
  exige confiança) — nunca chuta fino errado, degrada pra grosso certo.

E o **NCM entra como "VMRS grátis"**: ele é hierárquico por prefixo
(4011 = pneus novos; 8708.30 = partes de freios) e JÁ VEM em todo item de
NF-e. Mapear NCM-4/NCM-6 → nossa árvore dá classificação automática inicial
de quase tudo, com a IA só refinando.

### 1.4 Fila de casamento com embeddings + confirmação de 1 toque

O `sugerirJuncoes` de hoje usa distância de edição (Levenshtein), que erra
"PASTILHA FREIO DIANT" ≈ "JG PASTILHAS FREIO DIANTEIRO" (palavras
reordenadas/abreviadas). O estado da prática:

1. **blocking** — só compara candidatos do mesmo NCM (corta o custo);
2. **embeddings semânticos** (Workers AI tem modelo de embedding; a conta já
   usa Workers AI pro Whisper) por cima do fuzzy — pega sinônimo e abreviação;
3. score alto casa sozinho COM SELO "automático"; score médio entra numa
   **fila de 1 toque** ("é a mesma peça? SIM / NÃO"), estilo Tinder, que o
   Guilherme limpa em 2 minutos por semana;
4. cada SIM/NÃO fica gravado e **nunca é perguntado de novo** (inclusive o
   NÃO: par negado vira "nunca mais sugira") — e conserta o furo 8: só
   confirmação humana marca `identidade_confirmada`.

*Inspiração: Decisiv vende exatamente isso como produto ("VMRS encoding
automático" de linha de fatura); pipelines de entity resolution com
feedback humano chegam a 93–98% de acerto no top-3.*

### 1.5 A "página do item" — cada peça vira um ativo com ficha própria

O pedido central do Guilherme, levado às últimas consequências: cada item
canônico ganha uma **rota própria** (`/custo/item/:id`), como a ficha do
veículo, com:

- **gráfico da série de preço** (na unidade tributável) com cada compra
  plotada — fornecedor, nota, quantidade, veículo — tipo cotação de ação;
- mediana/mín/máx dos últimos 12 meses + **preço de referência vigente**;
- tabela por fornecedor (mediana, última compra, nº de compras, % vs melhor);
- em quais **modelos/veículos** a peça foi aplicada (ver 2.1);
- alertas ligados ao item (preço fora, troca precipitada, garantia);
- os "apelidos" (descrições cruas de cada fornecedor) que apontam pra ele —
  auditável: dá pra ver exatamente o que foi fundido e desfazer.

Tudo que existe hoje espalhado em lentes vira navegável a partir da peça.

---

## PARTE 2 — Comparação justa por modelo/ano (o problema que o Guilherme apontou)

### 2.1 Tabela de APLICAÇÃO peça×veículo aprendida do histórico (a ideia central)

O problema real: a mesma "pastilha de freio" custa diferente pro Actros 2651
e pro FH 460 — e o booleano `compativel_entre_anos` por CATEGORIA é grosso
demais (assume que todo filtro serve em tudo).

A indústria resolve com "catálogo de aplicação" (que peça serve em que
veículo) — mas ninguém vai cadastrar isso à mão. O pulo do gato: **o
histórico JÁ É o catálogo**. Cada compra liga item→placa→modelo/ano. Então o
sistema constrói sozinho a tabela `item_aplicacao`:

> "o item X já foi comprado 14× para FH 460 2019–2022, 2× para Actros 2651"

E a regra de comparação vira: **só compara preço dentro do mesmo grupo de
aplicação**, com escada de fallback explícita e SEMPRE declarada na tela:

1. mesma peça + mesmo modelo + mesma faixa de ano → comparação "exata";
2. mesma peça + mesmo modelo (anos diferentes) → "conferir ano";
3. mesma peça, modelos diferentes → só compara se a peça for marcada
   **universal** (ver 2.3) — senão mostra separado, lado a lado, sem julgar.

Bônus automático: se o item X sempre foi de FH e aparece numa nota de
Actros, alerta **"peça fora da aplicação conhecida"** — pega erro de placa NA
nota, peça errada comprada, ou fraude. Três verificações pelo preço de uma.

### 2.2 Modelo canônico (a mesma cirurgia dos itens, aplicada à frota)

`marca_modelo` é texto livre da planilha e a comparação exige igualdade exata
da string — "FH 460" ≠ "FH460 4X2" fatia o mesmo caminhão em grupos. Mesma
solução dos itens canônicos: entidade **`modelos`** (marca, família, versão,
geração/faixa de anos), os 418 veículos apontando pra ela, tela de fusão
igual à de Itens Canônicos (é uma tarde de trabalho de curadoria, 418 linhas,
e nunca mais). A partir daí "coorte" vira conceito de verdade: **família +
geração**, não string.

### 2.3 "Universal vs específica" decidido POR PEÇA, com estatística

Em vez do booleano por categoria, cada item canônico ganha um campo
`abrangencia` com três valores — `universal` / `por_modelo` / `indefinida` —
resolvido assim:

- se o histórico mostra o item comprado pra 3+ modelos com preços que NÃO
  diferem estatisticamente entre modelos → sugere `universal`;
- se os preços diferem por modelo de forma consistente → `por_modelo`;
- pouco dado → `indefinida` (compara só no modo mais conservador).

O admin pode bater o martelo à mão (e o martelo manual sempre vence). É o
`compativel_entre_anos` refinado: por peça, baseado em evidência, e auditável.

### 2.4 Coorte de veículo como régua de gasto (Geotab/Decisiv)

Na lente de veículo: o custo do caminhão comparado **contra a mediana da
própria coorte** (mesma família+geração da frota Barbieri) — "este FH 460
2020 gastou R$ 18k/ano em manutenção; a mediana dos 12 FH 460 2019–2021 é
R$ 11k". Gatilho de atenção usado no mercado: **20% acima da coorte por 3
meses seguidos** = candidato a investigação (ou troca). Sem coorte, comparar
um cavalo 2015 com um 2023 é injusto; com coorte, o outlier salta.

### 2.5 Custo por km (quando houver odômetro)

Toda a indústria mede custo/milha, e nada disso existe sem leitura de km. Não
precisa de telemetria pra começar: um campo **"km no dia"** opcional na nota
(ou na aprovação do gestor de manutenção — ele geralmente sabe), ou
importação periódica de uma planilha de hodômetros. Com 2 leituras por
veículo já dá custo/km grosseiro; a curva do mercado mostra inflexão de custo
por volta do **ano 7** de vida — dá pra plotar a curva da Barbieri e achar o
ponto de troca ideal de cada família. (Deixar desenhado desde já: toda conta
de gasto guarda a janela de km quando existir.)

---

## PARTE 3 — Alertas que não mentem (anti-bug estrutural)

### 3.1 Selo de confiança em TODO número (nenhum número órfão)

Regra de design pra área inteira: **nenhum número aparece sem procedência**.
Cada comparação/mediana/economia carrega um selo clicável:

> "baseado em 14 compras · identidade OURO (GTIN) · unidade convertida
> CX→UN (fator do XML) · coorte FH 460 2019–2022"

E clicar no número abre **as notas que o compõem**. Se a base é fraca (3
compras, identidade por nome, unidade divergente), o selo é amarelo e a
economia projetada nem aparece. O usuário nunca mais age em cima de um número
que o sistema não sabe defender. (Já existe embrião disso no
`alerta_identidade` ok/conferir/suspeita — a ideia é promover a TODA métrica
da área, com o porquê por extenso.)

### 3.2 PPV com causa etiquetada (SAP/Oracle, adaptado)

O clássico dos ERPs: `variação = (referência − pago) × quantidade`, com
tolerância em faixas — verde passa calado, amarelo avisa, vermelho pede olho
humano. O refinamento que os grandes fazem e nós não: **etiquetar a CAUSA
provável** de cada variação, automaticamente:

- "fornecedor diferente do habitual" (maverick — já temos a lente);
- "quantidade menor → perdeu preço de volume" (detectável: preço unitário
  cai com qCom no histórico);
- "a CATEGORIA inteira subiu" → não é o fornecedor, é o mercado (ver 3.3);
- "primeiro preço deste item nesta coorte" → sem referência, só registra.

Alerta sem causa treina o usuário a ignorar alerta. Alerta com causa já
chega com a resposta pronta pra negociação.

### 3.3 Índice de inflação interno ("IPCA da Barbieri")

Com histórico por item, dá pra calcular a inflação da PRÓPRIA cesta de
compras: por categoria da árvore (freios, pneus, lubrificantes), a variação
mensal da mediana dos itens com compra recorrente. Serve pra:

- separar "o fornecedor me subiu" de "tudo subiu" (a etiqueta do 3.2);
- reajustar os `precos_acordados` com base em dado ("aceito reajuste de 4%
  porque minha cesta de freios subiu 4%, não os 12% que você pediu");
- um gráfico de topo na área: a linha de inflação interna vs o gasto.

*Inspiração direta: o benchmark trimestral Decisiv/TMC faz isso com dados de
7 milhões de veículos; nós fazemos com os dados da casa.*

### 3.4 Recuperação de garantia (a feature que paga a reforma — Trimble TMT)

O mecanismo que clientes do TMT reportam recuperar milhões/ano: peça
instalada fica registrada com **data + veículo**; quando a MESMA peça
reaparece pro MESMO veículo dentro do prazo de garantia, o sistema grita
**"essa peça está em garantia — abra reclamação em vez de pagar de novo"**.

Já temos 90% da infra: `troca_precipitada` já detecta recompra dentro do
`intervalo_dias`. Falta: campo `garantia_dias` por item canônico (ou por
categoria, com override), e o alerta mudar de "compra precipitada?" pra
"NÃO PAGUE — cobre a garantia", aparecendo pro admin E pro gestor na
aprovação. É a única lente da área que em vez de informar economia possível,
**bloqueia dinheiro saindo**.

### 3.5 Motor puro com testes de propriedade + monitor de completude

Anti-bug de engenharia (o `lib/custo.ts` já é puro e testável, dá pra elevar):

- **testes de propriedade** no motor: "a soma dos rateios = valor da nota",
  "conversão de unidade ida-e-volta = identidade", "mediana de inteiros é
  inteiro ou meio-inteiro documentado", "nenhum item entra em 2 grupos" —
  centenas de casos gerados, não 5 exemplos à mão;
- **dinheiro inteiro de ponta a ponta**: comparação em milésimos de centavo
  (a coluna `_e6` já existe; a conta é que vaza pra float) — conserta o furo 6;
- **invariante de completude checada de verdade**: Σ(itens em grupos) +
  Σ(excluídos com motivo) = Σ(itens do período). Se não fechar, é bug e o
  sistema se auto-denuncia num aviso — em vez de mostrar número furado;
- **gravação de `nota_itens` monitorada**: falha vira aviso no sino + item na
  lente "fora das contas" (conserta o furo 7), com re-tentativa no cron.

### 3.6 Rateio inteligente multi-placa

Consertar os furos 4/5/12 com upgrade: o histórico de itens passa a expandir
`placas` (uma linha de custo por placa), o rateio usa `nota_rateio` quando o
admin preencheu (a tabela existe e é ignorada!) e divisão igual só como
fallback — e, com a tabela de aplicação do 2.1, o sistema pode até SUGERIR o
rateio ("este item só se aplica a carreta → 100% pra placa da carreta").

---

## PARTE 4 — Ordem de ataque sugerida

Se fosse pra fasear (cada fase testável, padrão do projeto):

1. **Fase 1 — Verdade nos dados** (fundação, sem tela nova): capturar
   GTIN + uTrib/qTrib/vUnTrib no parser, escada de identidade, dinheiro
   inteiro, multi-placa expandido, CJ no mapa de unidades, monitor de
   gravação. É a fase que conserta as comparações erradas de hoje.
2. **Fase 2 — Lente "fora das contas" + selo de confiança** (transparência):
   barata, e muda a confiança na área inteira.
3. **Fase 3 — Página do item + fila de casamento com embeddings**: o "cada
   item com histórico próprio" que o Guilherme pediu, navegável.
4. **Fase 4 — Aplicação peça×veículo + modelo canônico + coorte**: a
   comparação justa por modelo/ano.
5. **Fase 5 — Garantia + PPV etiquetado + índice interno**: as lentes que
   pagam a conta.
6. **Fase 6 — Árvore VMRS-like + custo/km**: estrutura de longo prazo.

---

## Fontes principais da pesquisa

- VMRS: TMC/ATA (tmc.trucking.org) — code keys 31/32/33, hierarquia 3/6/9 dígitos.
- Decisiv: benchmark trimestral de peças/mão de obra por sistema VMRS com dados
  reais de 7M+ ativos; VMRS encoding automático de linha de fatura.
- Trimble TMT: warranty recovery (alerta de peça em garantia por data+veículo).
- Fleetio: item master de peças, custo por milha, comparação por fornecedor.
- Geotab: benchmark por coorte de frota similar.
- SAP (tolerance key PE) / Oracle (price tolerance): faixas de tolerância com
  regime "passa / avisa / trava".
- Coupa Community Intelligence: benchmark comunitário → prescrição acionável.
- NF-e: `cEAN` (GTIN), `uCom/qCom/vUnCom` vs `uTrib/qTrib/vUnTrib`, invariante
  `qCom×vUnCom = qTrib×vUnTrib` (rejeição 630) → fator de conversão auditado.
- Entity resolution: blocking por NCM + fuzzy + embeddings + confirmação humana
  (93–98% top-3 na literatura).
- Curva de custo por idade: inflexão ~ano 7; gatilho de troca = custo/km 20%
  acima da coorte por 3 meses.
