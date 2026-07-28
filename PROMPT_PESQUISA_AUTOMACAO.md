# Prompt para pesquisa: automação, roteamento determinístico e clareza visual

> Cole o bloco abaixo numa sessão NOVA do Claude Code, na pasta
> `C:\Users\Usuario\Downloads\autorizanf`. Ele é de PESQUISA E PROJETO —
> o pesquisador não deve implementar nada.

---

Você vai fazer uma **pesquisa profunda + análise crítica + proposta de projeto**
para o AutorizaNF (sistema interno da Barbieri Transportes, transportadora com
418 veículos, que aprova notas fiscais de despesa com gestores regionais).
**NÃO implemente nada nesta sessão. O entregável é um documento.**

## 0. Antes de qualquer coisa: entenda o sistema de verdade

1. Leia `CLAUDE.md` na raiz (é longo — leia inteiro, é o histórico do projeto e
   contém as regras da casa e o vocabulário).
2. Leia os arquivos-chave do fluxo de aprovação, porque a proposta tem que
   caber neles:
   - `apps/api/src/routes/notas.ts` (procure: `/analisar`, `POST /`,
     `enviar-whatsapp`, `enviar-lote`, `autorizar-admin`, `reabrir`,
     `adicionar-ao-link`)
   - `apps/api/src/routes/importar.ts` (a entrada AUTOMÁTICA — o robô que baixa
     NF-e da Receita; é por aqui que entra a maior parte das notas)
   - `apps/api/src/routes/regras.ts` + `apps/api/src/lib/regras.ts` (motor
     QUANDO→ENTÃO com prioridade e auto-aprovação)
   - `apps/api/src/lib/delegacao.ts`, `apps/api/src/lib/avisos.ts`,
     `apps/api/src/lib/sla.ts`
   - `apps/web/src/pages/Mesa.tsx` (o painel inicial), `Notas.tsx`,
     `Avisos.tsx`, `Lembretes.tsx`
3. **Meça o estado real** com consultas READ-ONLY no banco de PRODUÇÃO
   (só SELECT — nunca UPDATE/DELETE/INSERT):
   ```
   cd apps/api
   npx wrangler d1 execute autorizanf-db --remote --command "SELECT ..." --json
   ```
   Use `PRAGMA table_info(tabela)` para descobrir colunas — não invente nomes.
   Números que a análise PRECISA ter (sem eles a proposta é chute):
   - quantas notas em cada status hoje, e **há quanto tempo** cada uma está
     parada nesse status (distribuição do "tempo em fila": p50, p90, máximo)
   - quantas notas `recebida` (entraram e ninguém mandou pro aprovador ainda) —
     e a idade delas em dias
   - quantas `enviada_gestor` acima de 48h / 7 dias / 15 dias
   - quantas `recusada` que nunca foram corrigidas nem reenviadas
   - volume de entrada por semana nos últimos 3 meses (o "pico de demanda")
   - quantos avisos existem por tipo, quantos estão ABERTOS e a idade deles
     (isso mede fadiga de alarme — ver seção 3)
   - quantas notas foram aprovadas com quanto tempo de espera (use
     `lib/sla.ts` como referência de cálculo)

## 1. As três dores do dono (nas palavras dele)

1. **"Em alta demanda as coisas ficam perdidas. Às vezes algo que não foi
   autorizado eu não vejo e acabo deixando por isso mesmo."**
   → Nota que precisa de ação humana escapa. Não existe garantia de que "nada
   cai no vão". Ele não quer procurar o problema: quer que o problema venha
   até ele, uma coisa por vez, na ordem certa.
2. **"Quero que o sistema meio que já entenda pra quem é a nota, nenhuma regra
   passe por cima da outra."**
   → O roteamento (quem aprova) hoje tem VÁRIAS fontes que competem, a
   precedência está espalhada em código e é invisível pro usuário. Ele quer
   determinismo, previsibilidade e explicação.
3. **"Organizar pra deixar visualmente mais fácil de entender."**
   → O sistema cresceu muito (é rico em dados) e a leitura ficou cara. Ele quer
   hierarquia visual: o que exige ação agora vs o que é contexto.

**Fora de escopo agora:** WhatsApp Cloud API / qualquer canal novo de
mensagem. Assuma o envio atual (link `wa.me` gerado à mão + página fixa do
aprovador). A automação pedida é de **roteamento, vigilância e organização**,
não de canal.

## 2. O problema do roteamento, em detalhe (o que você vai encontrar no código)

Hoje, "pra quem é a nota" pode ser decidido por **7 fontes diferentes**:

| Fonte | Onde vive |
|---|---|
| Histórico do fornecedor (`fornecedores.destinatario_id`, aprendido na 1ª nota) | `sugerirPorFornecedor` |
| Filial (mesma raiz de CNPJ de um fornecedor conhecido) | `buscarPossivelFilial` |
| Regra QUANDO→ENTÃO (`regras.entao_gestor_id`, com prioridade própria) | `lib/regras.ts` |
| UF do emitente → gestor de manutenção (Norte/Sul) | `sugerirGestor` |
| Rota de estoque (flag na nota OU no fornecedor) → fila compartilhada | `rota_estoque` |
| Delegação temporária (suplente cobre período) | `lib/delegacao.ts` |
| Override manual no envio em lote + escolha/edição manual | `enviar-lote`, `PUT /:id` |

A ordem HOJE (confirmada no código): `fornecedor` > `filial` > `regra` > `uf` —
mas com uma exceção costurada à mão: a regra vence quando a origem seria `uf`
(`notas.ts`, procure `origemSugestao === 'uf'`). Depois, no envio, entram
override (que vence delegação) e delegação. E a mesma lógica está **duplicada**
em `notas.ts` e `importar.ts`.

Problemas a criticar e resolver no projeto:
- a precedência **não é declarada num lugar só**; é emergente de `if`s em dois
  arquivos que podem divergir (já divergiram antes);
- o usuário **não vê** por que a nota foi para aquele aprovador, nem o que foi
  sobrescrito;
- não existe detecção de **conflito** (duas regras que casam, regra que briga
  com o padrão do fornecedor, fornecedor com rota de estoque E destinatário);
- não existe **simulação** ("se eu criar essa regra, o que muda nas notas que
  já existem?").

## 3. O que pesquisar (busque de verdade na web, cite as fontes)

Traga **mecanismos**, não marketing: como a coisa funciona, por que funciona, e
o que dá pra transplantar para um Worker + D1 + React de um usuário só.

**A. Determinismo e precedência de regras (o coração do pedido 2)**
- **DMN (Decision Model and Notation)** e suas *hit policies*
  (UNIQUE, FIRST, PRIORITY, ANY, COLLECT) — é a formalização exata de "nenhuma
  regra passa por cima da outra"; o que cada política garante e como
  ferramentas (Camunda) detectam **sobreposição** de regras em tabela de decisão.
- **Especificidade em vez de ordem**: cascata do CSS (specificity + `!important`
  + o painel "Computed" do DevTools que mostra a regra vencedora e as riscadas),
  AWS IAM (explicit deny > allow, policy evaluation logic + IAM Policy
  Simulator), Open Policy Agent/Rego, Kubernetes admission control.
- **Atribuição em CRM/ITSM**: Salesforce Lead/Case Assignment Rules (ordem +
  "first match wins"), Omni-Channel Routing (skills, capacidade),
  ServiceNow Assignment Rules + Flow Designer, Zendesk triggers (ordem
  importa) e skills-based routing, Jira automation (ordem de regras e
  conflitos), HubSpot workflows.
- **Aprovação em compras**: SAP release strategy, Coupa approval chains
  (chains × limites × delegação), Ariba approval flow, matriz de Delegation of
  Authority (DoA), four-eyes principle, escalonamento por valor.
- Pergunta central para responder: **um motor de decisão declarativo único
  (tabela de decisão com hit policy explícita e detecção de sobreposição) é
  melhor que a cascata de `if`s atual? Como fica a migração sem perder o que
  já funciona?**

**B. "Nada cai no vão" (o coração do pedido 1)**
- **Kanban**: WIP limits, *aging chart* (idade do item na coluna), CFD
  (cumulative flow diagram), "blocked" explícito; Toyota **andon** e o
  princípio de *stop the line*.
- **Escalonamento**: políticas de escalonamento do PagerDuty/Opsgenie (níveis,
  timeout, reatribuição automática, ack obrigatório) — traduzir para
  escalonamento **interno** (sem canal novo): o que acontece quando ninguém
  responde em X tempo?
- **Triagem que garante cobertura**: fila de trabalho médica/triagem, Little's
  Law, aging/starvation (a nota velha nunca deve ser "pulada" pela nova).
- **Zero-inbox aplicado a trabalho**: Gmail Priority Inbox, Superhuman,
  Hey.com (screener / "imbox"), snooze com retorno garantido; a diferença entre
  "lido" e "resolvido"; **ack vs resolve**.
- **Fadiga de alarme** (crítico: o sistema já tem **19 tipos de aviso** no
  sino): literatura de *alert/alarm fatigue* (ECRI, hospitais, SRE), o conceito
  de **"dark cockpit"** da Airbus (nada aceso = nada exige ação; só acende o
  que precisa de mão humana), *actionable alerts*, tiering
  (crítico/atenção/informativo), agrupamento e **digest** em vez de item a
  item, supressão de duplicado, e o teste "se este alerta disparar, qual é a
  ação exata que a pessoa toma?".
- Pergunta central: **como provar que nenhuma nota fica esquecida?** Existe uma
  invariante mensurável (ex.: "toda nota tem um próximo passo com prazo e um
  responsável, ou está num estado final") que o sistema possa verificar e
  denunciar sozinho?

**C. Clareza visual sob alta demanda (o pedido 3)**
- Mantra de Shneiderman (overview first → zoom/filter → details on demand),
  Nielsen (visibility of system status), Tufte (data-ink, small multiples),
  *information scent*.
- Painéis operacionais que funcionam sob pressão: dashboards de SRE
  ("single pane of glass", 4 golden signals), *blotters* de mesa de operações /
  Bloomberg terminal, andon board de fábrica, torre de controle logística.
- Padrões de **fila de trabalho** (work queue) em produto: inbox de
  Linear/Height/Todoist, "Meu dia", agrupamento por urgência × esforço,
  batch review (aprovar em lote com segurança), keyboard-first.
- **Progressive disclosure** e a diferença entre painel de **ação** e painel de
  **análise** (o AutorizaNF tem uma área "Custo" enorme de análise e uma "Mesa"
  de ação — critique se a fronteira está no lugar).
- Pergunta central: **se o dono abrir o sistema com 80 notas na semana, qual é
  a UMA tela que responde "o que eu faço agora, em que ordem, e o que está
  atrasado"?**

**D. Automação adicional (o que mais dá pra tirar da mão dele)**
- O que os sistemas grandes automatizam com segurança em contas a pagar:
  *touchless invoice processing* (taxa de faturas que passam sem toque humano),
  three-way match, tolerâncias, auto-aprovação por limite + exceções, straight
  through processing (STP) — e as métricas que eles usam (% touchless, custo
  por fatura, tempo de ciclo, exception rate).
- Aprendizado a partir do comportamento: como sistemas aprendem regras
  observando decisões repetidas ("você aprovou 12 notas desse fornecedor sem
  ressalva — quer criar uma regra?"), *suggested automation* (Jira/Zendesk
  fazem isso), e os riscos disso (automatizar um viés/erro).
- Sistema já tem auto-aprovação com teto, kill switch e 5 freios (leia no
  CLAUDE.md antes de propor qualquer coisa nessa área).

## 4. Formato do entregável

Escreva **um arquivo markdown** na raiz:
`PLANO_AUTOMACAO_ORGANIZACAO_<AAAA-MM-DD>.md`, com:

1. **Diagnóstico com números** — o que a medição do banco mostrou; onde as
   notas realmente estão paradas e por quanto tempo; quantos avisos abertos e
   se há sinal de fadiga de alarme. Sem enfeite: se estiver bom, diga que está
   bom.
2. **Crítica honesta do que existe** — inclusive do que foi construído
   recentemente (a Mesa, o sino com 19 tipos, a área de Custo com 20+ lentes,
   os Lembretes, o motor de regras). O que é redundante, o que compete pela
   mesma atenção, o que ninguém vai olhar, o que deveria morrer. Não poupe.
3. **Referências pesquisadas** — o mecanismo de cada uma, em 2–4 linhas, com
   link, e a frase "o que isso resolve aqui".
4. **A proposta**, em três blocos, cada item com: o que é, por que resolve a
   dor, esforço (P/M/G), risco, e o que ele precisa decidir:
   - **Roteamento determinístico e explicável** (uma fonte de verdade da
     precedência, detecção de conflito, simulação, e o "por que este
     aprovador?" visível na nota);
   - **Rede de segurança** (nenhuma nota esquecida: invariantes, escalonamento,
     aging, e a poda do que hoje é ruído);
   - **Uma tela que organiza o dia** (o que mostrar, em que ordem, o que sai
     da frente).
5. **O que NÃO fazer** — ideias que você considerou e descartou, com o motivo.
   (Isso vale tanto quanto a proposta.)
6. **Perguntas de decisão pro dono** — no máximo 5, cada uma com a sua
   recomendação e o trade-off em uma linha.
7. **Ordem de ataque sugerida** em fatias testáveis, no padrão do projeto (uma
   por vez, cada uma com como testar).

## 5. Regras de qualidade (o dono é exigente nisso)

- **Não traga nada fácil e ruim.** Ideia genérica ("faça um dashboard") sem
  mecanismo por trás vai ser rejeitada. Cada proposta precisa dizer COMO
  funciona e por que não mente.
- **Meça antes de propor.** Se você não olhou o número, diga que não olhou.
- **Respeite as regras da casa** (estão no CLAUDE.md): dinheiro em centavos
  inteiros; nunca afirmar em cima de dado fraco (declarar amostra/base);
  transição de status sempre atômica; o sistema APONTA, o dono decide; nada de
  bloquear o fluxo por causa de alerta; migrations aditivas quando possível.
- **Nada de WhatsApp API** e nada que dependa de serviço pago novo. Vale
  Workers AI (já habilitado) e cron (já existe, 03:00 UTC).
- **Português informal** na escrita, explicando pra quem não é programador —
  mas com precisão técnica nos detalhes de implementação.
- Se durante a pesquisa você achar um **bug ou inconsistência** no sistema
  atual, registre numa seção separada "Achados de integridade" com a prova
  (consulta ou arquivo:linha) — mas **não corrija**.
