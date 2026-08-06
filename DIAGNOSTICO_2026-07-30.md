# Diagnóstico AutorizaNF — 30/07/2026

Análise pedida pelo Guilherme: "falhas, coisas inúteis, o que dá pra automatizar,
o que dá pra facilitar, o que gasta tempo na rotina, o que trava, o que não flui".

**Metodologia:** 3 ângulos cruzados —
1. **Dados reais de produção** (consultas SELECT read-only no D1 remoto, 30/07).
2. **Auditoria de UX/fluxo** do frontend (foco: tempo perdido na rotina diária).
3. **Auditoria técnica** do backend (falhas, escala, código morto, riscos).

Nada foi alterado. Produção só foi LIDA.

---

## Retrato de produção (os números que ancoram tudo)

- **577 notas ativas:** 495 autorizadas · 61 esperando aprovação · 5 recebidas · 16 recusadas.
- **575 das 577 SEM categoria** (só 2 têm "aluguel"). Só **3 de 283 fornecedores** têm categoria padrão.
- **283 fornecedores:** 90 com aprovador padrão (32%) · 35 rota estoque · 3 com categoria.
- **Tempo médio de uma nota entrar até ser decidida: 51 horas** (máximo 281h = 11 dias).
  O aprovador decide em minutos → o tempo todo é a nota **esperando você despachar**.
- **Volume em rajadas:** até 111 notas entrando num dia, 75 decisões num dia.
- **Motor de regras PARADO:** 1 regra cadastrada, 0 ativas. Auto-aprovação desligada.
- **Janela de auto-envio LIGADA (200 min)** — mas não fecha o loop do WhatsApp (ver A3).
- **306 decisões via WhatsApp** (magic link) vs **52 via página fixa** `/p/`.
- **Roteamento das notas novas:** POR_UF 39 ≈ PADRÃO_FORNECEDOR 37 → metade cai no genérico.
- **Robô NF-e:** 12 filiais rodando (todas nas últimas horas). Filial 0002 atrasada **1.350 NSUs**.
- **Boleto por email:** só **5 casaram** com nota; 33 PDFs sem linha digitável, 46 ignorados.
- **Sino:** 20 avisos "SLA parada", 13 "ingestão atrasada", 2 "robô mudo" abertos.
- **Guias de pagamento:** 17 ativas, 2 substituídas.

---

## A. Onde você perde mais tempo TODO DIA

### A1. A Mesa (sua tela inicial) não deixa DESPACHAR as notas — só olhar
**O maior gargalo diário.** O bloco "Esperando VOCÊ" mostra as notas, mas as únicas
ações são abrir uma, "triar uma por uma" ou "ver na lista". Pra despachar a fila do dia
você faz: Mesa → Ver na lista → filtrar `recebida` → selecionar todas → Enviar ao gestor
→ modal → confirmar = **~5 telas todo dia**.
- **Fix:** botão **"Enviar N aos aprovadores"** no próprio bloco da Mesa, abrindo o modal
  de confirmação que já existe. Reuso puro do que já está pronto. De 5 passos → 2.
- **Ganho/esforço:** altíssimo / baixo.

### A2. Depois de enviar, o WhatsApp é 1-a-1 e você tem que lembrar de cor quais já mandou
O envio devolve um botão de WhatsApp por aprovador. Abrir um não marca nada — com 3-5
aprovadores você rastreia mentalmente e às vezes duplica ou esquece.
- **Fix:** marcar com ✓ o aprovador cujo WhatsApp já foi aberto ("2 de 4 enviados").
  Zero backend, só estado na tela.
- **Ganho/esforço:** alto / baixo.

### A3. A automação de envio existe, mas não fecha o loop
A janela de auto-envio está ligada (manda sozinha após 200 min), MAS ela só coloca a nota
na fila/página fixa — **não dispara o WhatsApp**. Como 85% dos seus aprovadores decidem
pelo link do WhatsApp (306 vs 52 na página fixa), a automação ajuda pouco: você ainda
precisa mandar a mensagem na mão. Some isso ao A1 e está explicado o **tempo médio de 51h**.
- **Decisão sua:** (a) migrar mais aprovadores pra página fixa `/p/` (aí a janela resolve
  de verdade — eles só olham a "aba" deles); ou (b) aceitar que o WhatsApp é manual e focar
  em tornar o despacho 1-clique (A1). Não dá pra disparar WhatsApp sozinho sem a API paga.

### A4. Imprimir o lote do dia pra lançar não tem atalho "de hoje"
Você imprime as notas e lança uma a uma. Hoje: filtrar por data/status → "Baixar organizado".
Fácil esquecer um filtro e imprimir o lote errado.
- **Fix:** um botão na Mesa **"Baixar o lote de hoje (organizado)"** já com a data de hoje.
- **Ganho/esforço:** médio / baixo.

---

## B. Automações que JÁ EXISTEM e você não está usando

### B1. 575 de 577 notas sem categoria → 3 lentes de Custo cegas
As telas "gasto por categoria", "melhor fornecedor por categoria" e "consolidação regional"
não mostram quase nada porque as notas não têm categoria. A causa: só 3 fornecedores têm
"categoria padrão". A ferramenta **"Categorizar o gasto"** (Custo → Panorama) já existe e
classifica em lote, retroagindo nas notas antigas — mas não foi usada.
- **Fix:** posso classificar os maiores fornecedores por você (poucos concentram o gasto —
  no teste anterior, classificar 2 fornecedores pulou o gasto de 23% → 78%). É 1 tarde sua
  na tela, ou eu preparo a lista dos top fornecedores pra você aprovar.

### B2. Só 32% dos fornecedores têm aprovador padrão
Quando chega nota de um fornecedor sem padrão, ela cai no roteamento genérico por UF ou na
sua triagem manual. Metade das notas novas está caindo em POR_UF (o genérico).
- **Fix:** a tela Regras já tem **"Sugestões do seu histórico"** (fornecedor sempre com o
  mesmo aprovador → vira padrão em 1 clique). Combinar com classificar os fornecedores que
  mais aparecem (198 fornecedores distintos entraram só nos últimos 10 dias).

### B3. O motor de regras está parado
Zero regras ativas. Ele automatizaria roteamento e (com teto e kill switch) até auto-aprovaria
fornecedores de confiança. Você recusou auto-aprovação antes — ok — mas as regras de
**roteamento** (sem auto-aprovar) já economizariam triagem sem risco de dinheiro.

### B4. O botão "Esta nota não é minha" está sendo ignorado pelos aprovadores
8 notas foram RECUSADAS com motivo de roteamento ("Não foi minha autorização", "foi com o
RH", "tratado pelo Elton") em vez de devolvidas. Recusa suja o score do fornecedor; devolução
não. O botão existe nas duas páginas do aprovador, mas eles não usam.
- **Fix:** deixar o "não é minha" mais visível/óbvio na tela do aprovador, e talvez detectar
  motivos de recusa que são roteamento e sugerir devolver.

---

## C. Dados sujos (atrapalham relatórios e score)

### C1. Lixo de teste em produção
~9 notas recusadas com motivo aleatório de teclado ("wefjkefjkajasf", "EGAGAEGWGWEGE",
"effafaefasd"), de 25-27/07. Sujam o histórico, o score do fornecedor e o SLA.
- **Fix:** identificar e reverter/corrigir essas recusas (com sua autorização — é mexer em
  produção).

### C2. Recusas de roteamento contam contra o fornecedor
Ligado ao B4: as ~8 recusas que eram "não é minha" penalizam o score de fornecedores que
não fizeram nada errado.

---

## D. Riscos técnicos (o que trava ou vai travar)

### D1. Filial 0002 do robô cronicamente atrasada (1.350 NSUs)
Notas dessa filial chegam com atraso porque a cota da Receita é dividida com o KMM (já
documentado). A recuperação por consNSU (20/hora) não vence o acúmulo. As outras 11 filiais
estão em dia. **Isso significa que nota da 0002 pode demorar dias pra aparecer no sistema.**
- **Fix:** já existe o resgate por consNSU; vale conferir se está zerando ou só segurando.
  Se não zera, exportar do KMM periodicamente é o plano B.

### D2. Bloqueio de força bruta tem brecha de concorrência (segurança do PIN)
`lib/bloqueio.ts` conta as tentativas erradas com "ler → +1 → gravar" em vez de incremento
atômico. Chutes de PIN em paralelo cada um conta ~1 em vez de N, então cabem muitos mais
que os 5 antes de travar. Vale pro PIN do aprovador (4-6 dígitos) e pra senha admin.
- **Fix:** trocar por `UPDATE ... SET erros = erros + 1` (atômico). Baixo esforço.

### D3. 7 de 9 aprovadores sem PIN
Só Gustavo e Rover têm PIN. Sem PIN, quem tiver o link permanente `/p/` do aprovador aprova
sem senha. Como o link é fixo (derivado), se vazar num grupo de WhatsApp qualquer um aprova.
- **Decisão sua:** definir PIN pros aprovadores que decidem valor (é 1 campo em Configurações).

### D4. Tabela de auditoria cresce sem teto e sem índice
`eventos_auditoria` nunca é limpa (de propósito — é prova) e não tem índice por tipo/data.
O robô gera um evento a cada nota importada, então ela cresce rápido. Vários relatórios
(Autorizados, auto-aprovadas, custo) varrem essa tabela inteira. Hoje é rápido; degrada com
o tempo.
- **Fix:** um índice `(tipo_evento, criado_em)`. 1 migration, baixo esforço.

### D5. Excluir nota deixa vínculos órfãos
`DELETE` de nota não limpa `lote_notas` nem `email_anexos` → "Ver NF" pode quebrar na área
Boletos e a contagem de lote fica inconsistente. Correção: 2 linhas no batch de exclusão.

---

## E. Coisas inúteis / código morto (limpar)

- **`apps/api/src/db/schema.ts`** (222 linhas) — não é importado por ninguém e reflete só a
  1ª migration (7 tabelas) enquanto o banco tem 71 migrations / ~30 tabelas. Parece a fonte
  de verdade do schema mas está congelado — engana quem lê. Remover.
- **`roteamento.ts::motivoDaSugestao`** — função exportada, 0 usos.
- **3 áreas de "conta a pagar" convivendo:** Contas recorrentes, Lembretes e o bloco "Pra
  pagar" da Mesa. Você manteve Contas de propósito, mas Contas e Lembretes são quase a mesma
  coisa (lembrete de vencimento com fornecedor) e ocupam 2 itens de menu. **Decisão sua:**
  fundir ou manter. No mínimo, o rótulo "Programado" em Contas é confuso.

---

## F. Reorganização de UX (economiza tempo, sem mexer em dado)

- **Barra de ações em lote tem 9 botões** competindo (a tela Notas é a mais usada). Agrupar
  os secundários (Gerar DANFEs, Excluir, Gerar guia, Adicionar ao link) atrás de "Mais ações ▾"
  e deixar inline só Enviar / Trocar aprovador / Autorizar direto.
- **No detalhe da nota, a ação principal (mandar) fica ABAIXO do card de custo** → rolagem
  toda vez. Pôr o card de Autorização acima do custo pra nota que ainda não foi decidida.
- **A aba "Autorizados" mostra recusadas também** → o nome engana. "Histórico" ou "Decisões"
  seria mais fiel.

---

## Prioridade sugerida (ganho ÷ esforço)

**Fazer já (alto ganho, baixo esforço, sem decisão de dinheiro):**
1. Botão "Enviar aos aprovadores" na Mesa (A1)
2. Marcar WhatsApp já enviado (A2)
3. Índice em eventos_auditoria (D4) + incremento atômico no bloqueio (D2)
4. Limpar o lixo de teste em produção (C1) — precisa da sua autorização
5. Atalho "baixar lote de hoje" na Mesa (A4)

**Alto ganho, precisa de você junto:**
6. Classificar os maiores fornecedores → categoria + aprovador padrão (B1, B2)
7. Definir PIN dos aprovadores que decidem valor (D3)

**Decisões suas antes de eu mexer:**
- Migrar aprovadores pro fluxo de página fixa `/p/` pra a auto-envio fechar o loop? (A3)
- Ligar regras de roteamento (sem auto-aprovar)? (B3)
- Fundir Contas/Lembretes? (E)
- Filial 0002 do robô: aceitar o atraso ou exportar do KMM periodicamente? (D1)

**Limpeza técnica (quando der):** código morto (E), órfãos no DELETE (D5), consistência
±5% (backend 3.1), escala das lentes de custo (backend 2.2).
