# Plano — Mapa do Brasil + Inteligência Regional de Fornecedores (26/07/2026)

> Pedido do Guilherme: mapa de todo o Brasil com cada fornecedor e região,
> ranking dos melhores por região, e o sistema apontando fornecedores
> PRÓXIMOS da mesma região que poderíamos ter escolhido pra gastar menos.
>
> Referências pesquisadas: SAP Ariba/Coupa/Jaggaer (spend cube e consolidação
> regional), BCG (tail spend), Decisiv SRM + FleetNet (escolha de fornecedor
> próximo qualificado em frota), Michelin ONCall (rede por raio com roll time),
> fuel optimizers Comdata/WEX (preço por posto na rota), ANP (preço público de
> diesel por município), IBGE (malhas e municípios), marketplaces (ranking
> bayesiano). Fontes completas no fim.

---

## O que JÁ temos (inventário de 26/07)

- **100% das 460 notas têm `uf_emitente`** (18 UFs) — a UF vem da chave de
  acesso, dado estrutural.
- **255 fornecedores**, itens canônicos com histórico de preço por fornecedor
  (pós-backfill: 90% dos itens com preço na unidade granular, 281 com GTIN).
- **Score de fornecedor 0–100** (recusa/ressalva/reincidência/outlier) com
  mínimo de 3 notas.
- Ranking de preço por item (`panoramaProdutos`), PPV etiquetado, página do
  item, `raizCnpj` (matriz+filial = mesma negociação).
- `lib/cep.ts` (CEP→UF) e IA de NFS-e extraindo cidade/CEP.
- **O que FALTA na fundação:** o parser só captura a UF — o **município** do
  emitente não. E sem município não há "próximo", só "mesmo estado".

**A descoberta que destrava tudo:** o XML da NF-e traz `emit/enderEmit/cMun`
— o **código IBGE de 7 dígitos do município do emitente, VALIDADO pela SEFAZ**
(rejeições 272/273 garantem que existe e bate com a UF). É dado auditado, não
texto solto. E o pipeline de backfill por snapshot que já construímos
re-preenche o histórico inteiro num passe.

---

## FASE 1 — Fundação geográfica (sem tela nova)

1. **Parser captura o endereço do emitente**: `cMun` (IBGE), `xMun` (nome),
   `CEP` de `enderEmit`. Colunas novas em `notas`:
   `emitente_cmun`, `emitente_municipio`, `emitente_cep` (migration aditiva).
   NFS-e: fallback CEP→município (faixa) e cidade extraída pela IA.
2. **Seed dos 5.570 municípios** com lat/lng no D1: tabela `municipios`
   (`codigo_ibge, nome, uf, latitude, longitude`) a partir do CSV MIT
   `kelvins/municipios-brasileiros` (~300 KB, migration de seed gerada por
   script — cuidado com acento: gravar via arquivo de blocos hex, lição do
   backfill).
3. **Backfill**: estender o `gera-backfill-custo.ts`/rota de reprocesso pra
   gravar o cMun das notas antigas a partir dos snapshots (mesmo pipeline
   provado hoje — 216 notas em 5 min).
4. **Fornecedor ganha localização derivada**: `fornecedores.cmun` = o cMun da
   nota MAIS RECENTE do CNPJ (atualizado no cadastro de nota; editável na
   tela do fornecedor pra caso raro de emissor com endereço de matriz).

*Resultado: todo fornecedor com ponto no mapa e distância calculável
(haversine entre centroides — precisão de ~km, suficiente pra decisão de
compra).*

## FASE 2 — O MAPA (tela nova no grupo Fornecedores do Custo)

**Choropleth SVG do Brasil por UF, sem lib e sem serviço externo** (perfil do
projeto: os gráficos já são SVG puro; nada de tiles do Google/Mapbox):

- Malha oficial do IBGE (API de malhas v3, GeoJSON por UF) convertida **no
  build** em 27 `<path>` com projeção equiretangular — asset estático de
  ~100–300 KB, tema claro/escuro sob controle, zero dependência nova.
- **Camadas do mapa** (alternáveis):
  - 🔥 **Gasto por UF** (mapa de calor; filtro por categoria e período);
  - 📍 **Fornecedores** (bolha por município, área ∝ gasto; cor = faixa do
    score; clique abre o fornecedor);
  - 🏆 **Ranking regional** (a UF colorida pelo nº de fornecedores "ouro");
  - ⚠️ **Oportunidade** (quanto a UF deixou na mesa — ver Fase 4).
- **Drill-down por UF**: clicou no estado → painel lateral com os
  fornecedores daquela UF ranqueados (Fase 3), gasto por categoria, HHI de
  concentração (Fase 5) e as oportunidades da região.
- Padrão do sistema: filtros de período/categoria reaproveitados, selo de
  confiança em todo número, paginação server-side se crescer.

## FASE 3 — Ranking "os melhores da região"

Score regional composto, no padrão dos marketplaces + Decisiv Service
Excellence:

```
ranking_regional = w1×preço_relativo + w2×confiabilidade + w3×volume/recência
```

- **Preço relativo**: mediana do fornecedor nos itens canônicos ÷ mediana
  REGIONAL dos mesmos itens (só itens que 2+ fornecedores da região vendem —
  senão não há comparação; o selo declara a base).
- **Confiabilidade**: o score 0–100 existente, ajustado por **média
  bayesiana** — `(C×média_da_região + Σ) / (C + n)`, C≈3 (coerente com o
  mínimo atual). Fornecedor com 1 nota boa não desbanca quem tem 30.
- **Volume/recência**: log(notas nos últimos 12 meses).
- **Granularidade adaptativa** (a régua sobe sozinha quando falta amostra):
  município → UF → macro-região (Norte/Sul, a divisão que os gestores já
  usam). Abaixo do mínimo, mostra "poucos dados" — NUNCA posição no escuro.
- Pesos w1/w2/w3 configuráveis em Configurações (default 50/35/15).

## FASE 4 — "Podia ter comprado mais perto/mais barato" (o coração do pedido)

Motor de **oportunidade retroativa** — pra cada compra do período:

1. Acha os fornecedores da MESMA REGIÃO (mesma UF, ou raio de X km via
   haversine — X configurável, default 150 km) que vendem o MESMO item
   canônico (identidade GTIN/escada, nunca chute);
2. Se a mediana de algum vizinho é ≥5% mais barata (com 3+ compras dele no
   item), a compra ganha uma **oportunidade**: "pagou R$ 24/UN na Oficina A
   (Chapecó); a Oficina B a 40 km (Xanxerê) vende por R$ 19 — R$ 250 a mais
   nesta nota";
3. Agregação: **lente "Oportunidades da região"** (soma por UF/fornecedor/
   item, alimenta a camada ⚠️ do mapa) + faixa no detalhe da nota + entrada
   futura no aviso de preço (a defesa na entrada passa a considerar vizinhos,
   não só o próprio histórico do fornecedor).
4. Salvaguardas anti-mentira (regras da casa): só item canônico com
   identidade firme; unidade granular (tributável); mediana com N mínimo;
   filtro de artefato de escala; distância declarada no selo; frete/urgência
   não aparecem na nota — o sistema APONTA, quem decide é o Guilherme.

## FASE 5 — Consolidação regional (spend cube + tail spend)

- **HHI (índice de concentração) por categoria×UF**: pulverizado demais =
  poder de negociação desperdiçado ("6 fornecedores de manutenção em SC, o
  líder tem só 30% — consolidar"); concentrado demais = risco de dependência.
- **Cauda regional cruzada com o canônico**: fornecedores de cauda (80/20)
  que vendem itens que o fornecedor-âncora da MESMA região já vende — a lista
  pronta de "quem dá pra absorver" (o que o Ariba faz com ML, aqui sai da
  escada de identidade).

## FASE 6 — Benchmark externo de diesel (ANP)

O maior custo de transportadora tem preço público semanal: a ANP publica CSV
com preço médio por município/UF (S-10 e S-500). Cron semanal baixa as
últimas semanas → tabela `anp_precos` → comparação com as notas de
combustível: **"seu diesel em MT saiu 4% acima da média ANP de MT na mesma
semana"** — benchmark de mercado de verdade, por região, de graça. (Fallback
UF quando o município não está na amostra de ~567 da ANP.)

---

## Ordem, esforço e dependências

| Fase | Entrega | Migrations | Esforço |
|---|---|---|---|
| 1 | cMun no parser + municípios + backfill | 2 (colunas + seed) | 1 sessão |
| 2 | Mapa (choropleth + bolhas + drill-down) | 0 | 1–2 sessões |
| 3 | Ranking regional bayesiano | 0 | 1 sessão |
| 4 | Oportunidades da região | 0–1 (cache opcional) | 1–2 sessões |
| 5 | HHI + cauda regional | 0 | ½ sessão |
| 6 | Benchmark ANP | 1 (`anp_precos`) | 1 sessão |

Dependências: 2–6 dependem da Fase 1. 3 e 4 se reforçam (o ranking usa o
preço relativo; a oportunidade usa o ranking pra sugerir o vizinho). Padrão de
sempre: uma fase por vez, testável, migration remota antes do deploy, revisão
adversarial nas fases 3–4 (são as que afirmam dinheiro).

## Decisões pro Guilherme antes de começar

1. **Raio de "mesma região"**: 150 km é um bom default? (configurável)
2. **Ranking público na tela do fornecedor** ou só na área Custo?
3. **Pesos do ranking** (50% preço / 35% confiabilidade / 15% volume) ok?
4. Fase 6 (ANP) interessa já, ou depois do mapa?

## Fontes principais

Spend cube/consolidação: SAP Ariba, Coupa, PLANERGY, Sievo, BCG (tail spend).
Frota: Decisiv SRM (+FleetNet), Michelin ONCall (raio + roll time), fuel
optimizers Comdata/WEX. Dados públicos: ANP (série semanal por município),
IBGE (API de malhas v3 — GeoJSON/SVG por UF), kelvins/municipios-brasileiros
(5.570 municípios com lat/lng, MIT), MOC 7.0 da NF-e (enderEmit/cMun validado
pela SEFAZ). Técnicas: haversine + bounding box, projeção equiretangular em
SVG puro, média bayesiana (Algolia/Wikipedia) pra ranking com pouca amostra.
