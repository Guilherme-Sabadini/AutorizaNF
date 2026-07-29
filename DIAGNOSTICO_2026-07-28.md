# DIAGNÓSTICO AutorizaNF — 28/07/2026

> Auditoria completa pedida pelo Guilherme: erros de automação, de conexão
> entre as partes, de design, de lentidão/fluidez e falhas em deixar o
> processo rápido. **Tudo abaixo tem evidência medida** (consulta só-leitura
> no D1 de produção, medição de latência real, auditoria de contraste/alvo
> no navegador com o app local). Nada foi alterado nesta rodada — decisão do
> Guilherme: só o relatório; execução em sessão futura.

## Decisões do Guilherme JÁ TOMADAS nesta conversa (valem pra execução)

1. **Pagamento acontece FORA do sistema** (guia + banco). O passo "enviar ao
   financeiro" não serve → **guia gerada = notas marcadas como pagas** e saem
   da fila "pra pagar"; botão "Marcar como paga" pro avulso sem guia; o
   "enviar ao financeiro" some da interface.
2. **Vencimento do boleto chega separado** (email/WhatsApp depois da nota).
   Não investir em extração — **pedir a data no momento certo** (campo rápido
   na fila de pagamento + modal da guia).
3. **Botão "não é minha"**: é recente, deixar como está e **observar** o uso.
   Não mexer na hierarquia visual por ora.
4. **Área do Estoque ganha o "não é minha"** (mesma saída dos aprovadores) —
   aprovado.
5. **Sino**: desligar os tipos que nunca renderam ação — **fornecedor_novo,
   divergencia, filial** — e transformar aviso que pede decisão em tarefa
   (só sai resolvendo, aparece na Mesa).
6. **WhatsApp continua manual** (sem Cloud API); só melhorar o "avisar"
   (lista pronta, um botão por aprovador).

---

## FAIXA 1 — barato, ganho imediato

### 1. Janela de arrependimento não reagenda (bug de automação)
- Ligada em produção (`janela_envio_min = 200`), mas `agendarEnvioSeLigado`
  só é chamada no **cadastro** (`POST /notas`) e na **importação DFe**.
- Nota que VOLTA pra `recebida` (devolvida "não é minha", reaberta, edição
  que troca aprovador) ou que ganha aprovador depois **nunca é agendada**.
- **Produção (28/07):** 42 notas `recebida`, só **7 agendadas**; 12 paradas
  há 2+ dias, **5 há 8–15 dias** — não saem sozinhas nunca.
- Conserto: reagendar nos pontos de retorno (devolução, reabertura,
  PUT que define gestor, aplicar-lote) + varredura de resgate no cron de
  10 min (`recebida` + gestor + sem `enviar_em` + fornecedor ok → agenda).

### 2. Smart Placement (lentidão medida)
- Worker roda perto do usuário (BR), banco D1 fica em ENAM (Nova Jersey).
- Medido: `/api/health` (sem banco) **105 ms**; `/api/health/db` (1 consulta)
  **235 ms** → **~130 ms por ida ao banco**.
- Conserto: `[placement] mode = "smart"` no `wrangler.toml` (1 linha).
  O Cloudflare passa a rodar o Worker perto do banco; para o admin (muitas
  consultas por request) é ganho direto.

### 3. Tela branca em URL desconhecida (bug pré-existente, documentado 28/07)
- Sem rota `*` no `App.tsx`: URL que não casa (ex.: `/a-pagar` antigo) dá
  loop "Maximum update depth exceeded" e tela branca.
- Conserto: rota catch-all com "página não encontrada" + link pra Mesa.

### 4. Índices faltando (lentidão futura, custo zero)
- `tokens` **não tem índice por `nota_id`** — a Mesa/esperando faz
  `MAX(tokens.criado_em) WHERE nota_id = n.id` por nota da fila (varredura
  de 324 tokens × 53 notas hoje; cresce quadrático).
- Lista de notas: `EXPLAIN QUERY PLAN` mostra **USE TEMP B-TREE FOR ORDER
  BY** (ordena tudo a cada página). Índice `(descartada, criada_em)` resolve.
- Conserto: migration só de `CREATE INDEX IF NOT EXISTS` (padrão da 0025).

### 5. Contraste e tipografia abaixo do padrão da casa (DESIGN.md exige 4,5:1)
- Medido no navegador: rótulos `--texto-medio` = rgb(107,116,128) →
  **4,18:1** (em TODAS as telas); selos "sem placa" = rgb(168,176,189) →
  **2,19:1** (é o cinza-400 que a limpeza de 08/07 devia ter matado);
  "(a régua do setor é 70–80%)" na Mesa → 2,19:1.
- Lista de notas: **83 textos em 12px + 17 em 11px** numa tela só; valores
  de dinheiro e prazos em 11px.
- Conserto: escurecer os tokens de texto secundário no `index.css` e varrer
  os `text-gray-400`/12px de dado importante.

### 6. Fila "pra pagar" que nunca esvazia (conexão quebrada + decisão tomada)
- **400 autorizadas, ZERO "enviada_financeiro"** — o passo nunca foi usado.
- Gerar guia (18 geradas — o fluxo real) NÃO tira a nota da fila.
- **61% das autorizadas (243/400) sem vencimento** → semáforo cego.
- Conserto (decisões 1 e 2 acima): guia marca pagas; botão manual pro resto;
  campo de vencimento rápido na fila e no modal da guia; aposentar o
  "enviar ao financeiro" da UI (rota pode ficar, escondida).

## FAIXA 2 — médio esforço, alto ganho

### 7. "Não é minha" na Área do Estoque (aprovado pelo Guilherme)
- O Estoque é o **maior aprovador do sistema**: 109 autorizações (vs 21 da
  página fixa e ~6 recusas do magic link). E não tem saída pra nota que caiu
  errada — só Autorizar/Recusar.
- Conserto: mesmo componente `NaoEMinha` (destino = aprovador ativo ou
  devolver pra triagem), com a mesma máquina de `lib/devolucao.ts` adaptada
  pra fila do estoque (a devolução com destino tira `rota_estoque` da nota?
  — decidir na implementação: provavelmente `rota_estoque=0` + gestor_id
  destino + motivo DEVOLVIDA).

### 8. Cinco telas fora do cache (fluidez)
- `FornecedorDetalhe` (17 fetches manuais), `AreaEstoque`,
  `ContasRecorrentes`, `ItensCanonicos`, `LoteDetalhe` usam
  useState/useEffect em vez do React Query do resto do app.
- Efeito medido: revisitar o mesmo fornecedor refaz TODAS as 5 requisições
  (zero cache); ainda repedem `gestores`/`categorias` que o app já tem.
- (Obs.: requisições duplicadas na MESMA visita que aparecem no dev são
  StrictMode, não existem em produção — o problema real é revisita fria.)
- Conserto: migrar pra hooks de `hooks/queries.ts` (padrão já existente).

### 9. Sino morto de fadiga (decisão 5 tomada)
- **257 avisos abertos, ~100% lidos, 0 resolvidos.** Tipos dominantes:
  estoque_acao 149 (log, ok), lote_concluido 29 (log), sla_parada 24,
  fornecedor_novo 23, divergencia 12, filial 5.
- Conserto: desligar fornecedor_novo/divergencia/filial por config default;
  aviso acionável (sla_parada, duplicata, preço acima, bloqueado…) vira
  TAREFA na Mesa — só sai com "resolver", não com "lido".

### 10. Recusadas invisíveis (conexão)
- 15 recusadas paradas (1 há 15 dias, R$ 4.711,08). Nenhum bloco da Mesa as
  mostra — recusa é trabalho (corrigir e reenviar, ou arquivar).
- Conserto: bloco "Recusadas — corrigir ou arquivar" na Mesa (com o motivo).

### 11. Cobrança com escalonamento (automação passiva hoje)
- 53 notas na mão de aprovador, 14 há 2–7 dias; os 24 avisos `sla_parada`
  foram lidos e ignorados.
- Conserto: régua de escalonamento — 48h lembra (como hoje) → 4d a Mesa
  oferece "assumir/reencaminhar" em 1 clique → 7d severidade crítica.
  (Sem WhatsApp automático — decisão 6.)

## FAIXA 3 — estrutural

### 12. POST /notas: 959 linhas, ~28 idas ao banco em série, 1 batch só
- A ~130 ms por ida (sem smart placement), cadastro leva segundos; lote
  multiplica por 3 concorrentes. Agrupar leituras em 1 batch inicial e
  escritas em 2–3 batches. (Smart placement já corta o grosso; este item é
  a segunda metade.)

### 13. Lista de notas no limite (design)
- 13 colunas a 1280px, letra 11–12px dominante, 98 alvos <40px (menu 32px).
  Rever densidade COM o Guilherme olhando (não mexer às cegas).

### 14. Motor de regras parado (1 regra, auto-aprovação OFF, 0 delegações)
- O backtest já existe. Ideia: tela "sugestões de regra" a partir do
  histórico real ("você aprovou 100% das 22 notas ≤R$500 deste fornecedor
  — criar regra com teto?"). Só sugestão, criação continua manual.

### 15. Miudezas encontradas de passagem
- Mesa dispara 8 requests na abertura (inclui `health` + `sessao` duplicados
  do arranque otimista) — dá pra juntar linter+esperando+mesa numa rota.
- `estoque_acao`/`lote_concluido` seguem certos como log (item 6 de 28/07).
- 33 das 42 `recebida` estão sem `motivo_roteamento` (anteriores ao carimbo
  ou robô sem regra) — cosmético.

---

## Evidências-chave (pra não re-medir)
- Latência: health 105 ms / health-db 235 ms (3 amostras cada, 28/07).
- Produção 28/07: 400 autorizada · 53 enviada_gestor · 42 recebida (7 com
  enviar_em) · 15 recusada · 0 enviada_financeiro · 18 guias · 1 regra ·
  0 delegações · 257 avisos abertos.
- Decisões por origem: estoque 109 aut / admin 87 / página fixa 21+14rec /
  magic link ~6 rec. `nota_devolvida`: **0 eventos**.
- Recusas de roteamento: 10 de 34 ("Não foi minha autorização", "foi com
  Rh", "Tratado pelo Elton"...).
- Contraste: 4,18:1 (texto-medio), 2,19:1 (gray-400 sobrevivente).
- Query plan lista de notas: TEMP B-TREE no ORDER BY; tokens sem índice
  por nota_id.
