# Ideias novas — automação, organização e "nada se perde" (27/07/2026)

---

# ✅ DECISÕES DO GUILHERME (27/07/2026) — LEIA ISTO PRIMEIRO

**STATUS (28/07/2026): TODOS os 10 itens decididos estão NO AR** — 9.1, 9.2/9.3,
9.4, 5, 1, 2, 3, 4, 8, 6 e o 13 (linter) de brinde — só o 7 foi RECUSADO por
ele. Restam apenas os menores nunca citados (9–12 e 14: escalonamento, digest,
snooze, painel de métricas) e duas pontas: a tela "DevTools" do item 3 e o
placar por regra do item 4. Detalhe de cada entrega no CLAUDE.md.

| Item | Decisão |
|---|---|
| 1. Janela de arrependimento (⏱ vai em 30 min) | ✅ **FEITO** (27/07) — no ar, mas nasce DESLIGADA |
| 2. Lista "estou esperando" | ✅ **FEITO** (27/07) |
| 3. Carimbo de proveniência ("→ Rover, regra 7") | ✅ **FEITO** (27/07) — falta a tela "DevTools" das candidatas |
| 4. Backtest de regra antes de ligar | ✅ **FEITO** (27/07) — falta o placar por regra |
| 5. Botão "não é minha" no aprovador | ✅ **FEITO** (27/07) com a melhoria |
| 6. Podar o sino (3 níveis + aba Atividade) | ✅ **FEITO** (28/07) — autorizado na sessão; caixa foi de 248 → 72 |
| 7. Congelar dado bancário do fornecedor | ❌ **"não necessário"** — decisão do dono. Registrado que eu havia classificado como severidade alta (vetor BEC); ele dispensou. Provável razão de contexto: ele é o único que mexe no cadastro e controla o pagamento manualmente, fora do sistema. **Não implementar.** |
| 8. Modo triagem card-único pro admin | ✅ **FEITO** (28/07) — explicado antes, como ele pediu |
| 9–14 (escalonamento, digest, snooze, plano consumível, linter, painel) | *(não citados — pendentes)* |

## Melhoria pedida no item 5 ("não é minha")

Quando o aprovador clica em **"não é minha"**, abre:
1. um seletor para **ELE MESMO indicar o aprovador correto** → ao escolher, a
   nota **vai automaticamente por link para o novo aprovador**, sem passar pelo
   Guilherme;
2. a opção **"Sem conhecimento"** (não sei de quem é) → aí sim volta pra
   triagem do admin.

*Por que é forte: hoje 3 das 9 recusas em produção são erro de roteamento
("não foi minha autorização", "autorização foi com Rh"). Quem sabe de quem é a
nota costuma ser o próprio aprovador errado — deixar ele redirecionar tira o
Guilherme do meio em vez de criar mais uma fila pra ele.*

---

# 🎯 ESPECIFICAÇÃO DA IDEIA DO GUILHERME — automatizar a escolha do aprovador

> Palavras dele: *"quero alguma forma de automatizar, pra não ficar perdendo
> tempo em ter que ficar mudando aprovador por aprovador antes de mandar a
> nota"*. É o gargalo medido: mediana de **2 dias** entre a nota entrar e ele
> mandar (contra 29 min de decisão do aprovador).

## 9.1 Rastreabilidade honesta de QUEM aprovou (requisito de base) — ✅ FEITO (27/07/2026, no ar)

> Entregue com a migration 0061 (`notas.decidido_por`, nome congelado na hora
> da decisão) nos 5 caminhos + frase pronta na lista e no detalhe. Detalhes no
> CLAUDE.md. **Próximo da fila: 9.2 + 9.3.**

*"o aprovador do sistema deve ser sério: se foi aprovada pelo estoque deve
constar como aprovada pelo estoque; se for aprovada pelo Sassa deve constar
aprovada pelo Sassa."*

- A nota deve mostrar, sem ambiguidade, **quem de fato decidiu** — pessoa
  nomeada ou "Estoque (fila compartilhada)" — e não só o `decisao_origem`
  técnico que existe hoje (`gestor` / `estoque` / `admin` / `auto` /
  `pagina_aprovador`).
- Vale para todos os caminhos: magic link, página fixa `/p/`, fila do estoque,
  `autorizar-admin` e auto-aprovação por regra.
- Casa com o item 3 (proveniência), mas é sobre a **DECISÃO**, não sobre o
  roteamento. São dois carimbos diferentes na mesma nota:
  **"foi PRA ele porque X"** e **"foi ELE que decidiu"**.

## 9.2 Dois seletores por linha na tela de notas: "aprovador" e "aprovador padrão" — ✅ FEITO (27/07/2026, no ar, junto com o 9.3)

> `components/CelulaAprovador.tsx` + rota `POST /api/fornecedores/padrao-por-cnpj`
> (cria a ficha do fornecedor se o CNPJ não tiver). Detalhes no CLAUDE.md.
> **Próximo da fila: 9.4 (ações em lote).**

Ao lado de cada nota, na revisão:

| Ação | Efeito |
|---|---|
| escolher **aprovador** | vale **só para aquela nota** — **não** altera o fornecedor (desvio pontual) |
| escolher **aprovador padrão** | altera o **fornecedor** — a partir daí toda nota dele já vem com esse aprovador |

*Isto resolve de frente a limitação atual: hoje o sistema aprende o
destinatário **só na primeira nota** do fornecedor (`COALESCE` em
`memorizarFornecedor`, decisão de 10/07 pra desvio pontual não reprogramar o
padrão) — e mudar o padrão de verdade obriga a abrir a ficha do fornecedor.
Com os dois seletores, a intenção fica **explícita na hora**, sem ambiguidade
e sem sair da tela.*

## 9.3 Selos de confiança ao lado do aprovador sugerido — ✅ FEITO (27/07/2026, no ar)

> ✅ verde (padrão declarado) e 🔵 azul (padrão observado: maioria do
> histórico, mínimo 2 notas decididas e sem empate) com o tooltip da
> evidência e o convite "virar padrão do fornecedor?". Interpretação da
> tabela abaixo confirmada na implementação.

| Selo | Significado | Origem do dado |
|---|---|---|
| **✅ verde** | este aprovador **já é o padrão FORMAL** do fornecedor | `fornecedores.destinatario_id` |
| **🔵 azul pequeno** | não é padrão formal, mas o **histórico** mostra que é ele na **maioria** das notas desse fornecedor | contagem de notas decididas por aprovador naquele CNPJ |
| **tooltip** (passar o mouse) | **"20 notas aprovadas de X"** — a evidência, só quando ele é maioria | mesma contagem |

*Interpretação minha, confirmar: **verde = padrão declarado**, **azul = padrão
observado** (o sistema notou, mas ninguém declarou). O azul é, de fato, um
convite pra promover a padrão com um clique — e amarra com a "fila de sugestões"
da pesquisa de autonomia ("6 notas, todas pro Rover, virar padrão?").*

## 9.4 Ações em LOTE na tela de notas — ✅ FEITO (27/07/2026, no ar)

> `POST /api/notas/plano-lote` + `/aplicar-lote` (o apply executa o plano
> exibido: cada item volta com o status da tela e nota que mudou no meio é
> pulada e reportada) + `components/ModalPlanoLote.tsx`. Ações: trocar
> aprovador (pontual × padrão) e autorizar direto. Detalhes no CLAUDE.md.
> **Próximo da fila: item 5 ("não é minha" com redirecionamento).**

*"quero poder selecionar várias de uma vez nas notas pra várias opções: pra
trocar o destinatário de várias de uma vez, pra autorizar direto de uma vez, e
outras opções que já existem no sistema devem poder ser usadas de uma vez."*

- Seleção múltipla (já existe checkbox por linha na tela Notas) passando a
  alimentar **todas** as ações em massa, não só "enviar ao gestor":
  - trocar destinatário (com a mesma distinção pontual × padrão do 9.2);
  - **autorizar direto** (`autorizar-admin`) em lote;
  - e as demais ações já existentes que hoje são uma-a-uma.
- ⚠️ **Cuidado obrigatório** (vale como requisito, não como ressalva): ação em
  lote não pode **esconder alerta**. Antes de aplicar, o modal precisa mostrar
  os bloqueios e avisos por linha — fornecedor bloqueado, recusa parecida,
  duplicata, valor fora do padrão — no espírito do "plano consumível"
  (item 12): **o apply executa o plano que foi mostrado**.

## Ordem sugerida para a sessão nova

1. **9.1** rastreabilidade de quem decidiu (base, barato, sem risco);
2. **9.2 + 9.3** seletores pontual × padrão com os selos verde/azul e o tooltip
   — é o que mata o "mudar aprovador por aprovador";
3. **9.4** ações em lote (com o modal-plano mostrando bloqueios);
4. **5 + melhoria** ("não é minha" com redirecionamento pelo próprio aprovador);
5. **1** janela de arrependimento (depois do 9.2/9.3, porque a sugestão já
   estará melhor e o auto-envio nasce mais confiável);
6. **2** lista "estou esperando";
7. **3 / 4 / 8** conforme fôlego.

---

> Síntese de 3 frentes de pesquisa (autonomia graduada · AP moderno + métricas ·
> roteamento declarativo + triagem) cruzadas com os números reais de produção.
> Complementa o `PLANO_AUTOMACAO_ORGANIZACAO_2026-07-27.md` (que continua válido
> nos itens confirmados). Nada implementado — é cardápio priorizado.

---

## A DESCOBERTA QUE MUDA A NARRATIVA

Os números de hoje, lado a lado:

| Etapa | Quem depende | Tempo |
|---|---|---|
| nota entra → você manda pro aprovador | **VOCÊ** | mediana **2 dias**, p90 **7 dias** |
| aprovador recebe → decide | **ELES** | mediana **29 minutos**, p90 46h |

**O gargalo não são os aprovadores — é a etapa que depende de um clique seu.**
Eles decidem em meia hora; a nota espera 2 dias na sua mesa antes de chegar
lá. Isso inverte a prioridade: automatizar o *envio* vale mais que cobrar
aprovador. E explica por que "em alta demanda as coisas se perdem" — o ponto de
acumulação é você, não eles.

Métrica que falta e resolve isso: **separar o tempo de ciclo em duas metades** —
*lag do admin* (entrada → envio) e *lag do gestor* (envio → decisão). Hoje só a
segunda é medida (tela Desempenho). A primeira é a que você controla.

---

## AS 8 IDEIAS FORTES

### 1. Janela de arrependimento = medir e resolver com a mesma peça ⭐ — ✅ FEITO (27/07/2026, no ar mas DESLIGADA)

> `notas.enviar_em` (0064) + cron `*/10` + chip "⏱ vai pro X em N min · ✕" na
> lista + aviso `envio_agendado` (0065) + ajuste em Configurações
> (`janela_envio_min`, 0 = desligada). A nota continua 'recebida' (sem status
> novo) — ver CLAUDE.md. **Ligar é decisão sua:** Configurações → "Envio
> automático ao aprovador" → 30 minutos.
> **Próximo da fila: item 2 (lista "estou esperando").**
**De onde vem:** "undo send" do Gmail (não é recall, é **atraso de entrega**) +
shadow mode da Tesla (a automação decide em paralelo e você compara).

Nota entra → status `agendada_para_envio`, `enviar_em = agora + 30min` → aparece
na Mesa como **"⏱ vai pro Rover em 28 min · [Enviar agora] [Cancelar] [Mudar]"**
→ o cron das 03:00 (ou de 15 min) manda o que venceu.

**Por que é a melhor ideia da pesquisa:** normalmente você escolhe entre *medir*
se o auto-envio acerta OU *ganhar tempo já*. Aqui os dois vêm juntos:
- as 45 notas paradas somem sem 45 cliques;
- você mantém **veto total** (nada sai sem você poder impedir);
- **cada cancelamento seu é a medição do erro em produção, com risco zero**.

**Quando confiar:** *regra dos três* — 60 notas sem um único cancelamento ⇒ erro
real abaixo de 5%. Aí a janela encurta ou vira envio silencioso.
⚠️ Medir **kappa de Cohen**, não "% de acerto": se 85% das notas vão pro mesmo
aprovador, um sistema que sempre chuta esse nome "acerta 85%" sabendo nada.

### 2. Lista "ESTOU ESPERANDO" ⭐ — ✅ FEITO (27/07/2026, no ar)

> `GET /api/mesa/esperando` + `components/BlocoEsperando.tsx` — bloco 2 da
> Mesa com faixas 0–2 / 3–7 / 8–15 / 15+, a régua do setor escrita ao lado
> (70–80% em dia; >20% atrasado = 🚩), expandir por aprovador, Cobrar e
> **Assumir** (reusa o plano consumível do 9.4). Idade = desde o último link.
> **Próximo da fila: item 3 (proveniência) ou 4 (backtest de regra).**
**De onde vem:** GTD *Waiting For* + *aging de aprovação* (Medius/GEP) +
*Triage Responsibility* (Linear).

Uma tela: **o que saiu da minha mão, pra quem, desde quando** — agrupado por
aprovador, em buckets **0–2 / 3–7 / 8–15 / 15+ dias**, com cobrar/reenviar/
assumir ao lado. Régua do setor: **70–80% deve estar no bucket "current";
mais de 20% atrasado = bandeira vermelha.**

**Por que falta:** o sino *avisa* que tem nota parada; ninguém te dá a **lista**
pra cobrar de uma vez. E o setor documenta o buraco exato: *"nota presa em
aprovação é invisível no aging até ser lançada"* — por isso existem **dois
agings**: o de pagamento (você já tem, semáforo de vencimento) e o de
**aprovação** (não existe).

### 3. Carimbo de proveniência: "→ Rover (regra 7)" ⭐ — ✅ FEITO em 27/07/2026 (peças 1 e 2; a 3 fica pendente)

> `notas.motivo_roteamento` + `_ref` (0066) carimbados nos 8 caminhos +
> selo em português no detalhe ("➜ Foi pro X porque ..."). **Pendente:** a
> peça 3 (tela DevTools com as 4 candidatas e as perdedoras riscadas) e a
> pergunta inversa por regra — a coluna já sustenta as duas.
**De onde vem:** CODEOWNERS do GitHub (mostra o **número da linha** que decidiu),
`reason` tipado do LaunchDarkly (`RULE_MATCH` + id), e a lição do Salesforce:
**"não confie no log, materialize a proveniência na linha"**.

Três peças:
1. `notas.motivo_roteamento` **tipado** (`REGRA` + id · `PADRAO_FORNECEDOR` ·
   `FILIAL` · `POR_UF` · `DELEGACAO` · `OVERRIDE_LOTE` · `MANUAL`) gravado no
   cadastro — hoje isso existe só na resposta do preview e **evapora**.
2. Selo na nota: *"Foi pro Sanio porque: histórico do fornecedor"*.
3. A tela estilo **DevTools do CSS**: mostra as 4 fontes candidatas, **destaca a
   vencedora e risca as perdedoras**. É literalmente "nenhuma regra passa por
   cima da outra" ficando visível.

**Bônus que só isso destrava:** a pergunta inversa — *"me mostre todas as notas
que foram pro Rover POR CAUSA da regra 7"*.

### 4. Backtest de regra antes de ligar ⭐ — ✅ FEITO (27/07/2026, no ar)

> `POST /api/regras/backtest` + botão "🧪 Testar no histórico" na tela Regras:
> roda o rascunho contra as notas já decididas e mostra casadas/R$,
> auto-aprovaria e **quantas dessas você recusou na época** (com os motivos).
> Pendente do mesmo item: placar por regra (reaberturas = falso positivo) e
> histórico de quem editou o predicado.
**De onde vem:** Stripe Radar — você escreve a regra e ele roda contra **6 meses
de cobranças reais** antes de ativar, decompondo o resultado.

Ao salvar uma regra, rodar contra as **520 notas já decididas** e mostrar:
> *"teria casado com 34 notas (R$ 89 mil) · auto-aprovaria 12 · **e dessas, 2 você
> RECUSOU na época**"*

Essa última linha é o freio que falta ao lado do kill switch: hoje a regra nasce
cega. O Radar ainda dá o resto do pacote: **placar por regra** (quantas
auto-aprovou, quantas foram reabertas depois = falso positivo medido) e
**histórico de quem editou o predicado**.

### 5. Botão "NÃO É MINHA" na página do aprovador ⭐ — ✅ FEITO (27/07/2026, no ar)

> Nas duas superfícies (/a/ e /p/), com a melhoria pedida: o próprio aprovador
> indica o correto ("É do Fulano" → vai direto pra fila dele) ou "Não sei de
> quem é" → volta pra triagem. `lib/devolucao.ts` + migration 0063 (aviso
> `nota_devolvida` no sino). Detalhes no CLAUDE.md.
> **Próximo da fila: item 1 (janela de arrependimento) e item 2 ("estou esperando").**
**De onde vem:** Stampli (o aprovador devolve a nota mal roteada **dentro** do
sistema, com motivo, em vez de resolver por fora).

**Isso provavelmente explica um mistério dos dados:** Rover com 2 notas há **240
horas**. A leitura fácil é "ele não olha". A leitura provável é **"não é dele"** —
e hoje ele não tem como dizer isso sem te ligar. Os motivos das 9 recusas
confirmam o padrão: *"Não foi minha autorização"*, *"autorização foi com Rh"*,
*"NÃO É SOLICITAÇÃO DA MANUTENÇÃO"* — **3 das 9 recusas são erro de
roteamento**, não recusa de mérito. Devolver com motivo alimenta o carimbo de
proveniência e corrige o padrão do fornecedor na origem.

### 6. Podar o sino: 3 níveis e a aba "Atividade" ⭐ — ✅ FEITO (28/07/2026, no ar)

> `NIVEL_POR_TIPO` em lib/avisos.ts (critico/atencao/log) + `?nivel=` na rota +
> badge do sino e bloco da Mesa contando só o que pede ação + abas "Precisa de
> você" / "Atividade" na tela. Nada apagado: mudou a leitura. Detalhes no
> CLAUDE.md.
**De onde vem:** HEY (Imbox / Feed / **Paper Trail**) + "dark cockpit" da Airbus.

Confirmado no banco: **211 avisos abertos, 164 (78%) são "o estoque autorizou" e
"lote conferido"** — todos marcados como lidos, **nenhum** resolvido, porque não
existe ação pra tomar. É log de auditoria fantasiado de alerta, e afoga os que
pedem decisão.

- **crítico** (nunca some, sempre no topo): fornecedor bloqueado, mudança de dado
  bancário, auto-aprovada fora do padrão de preço, SLA > 7 dias;
- **atenção** (fila de resolver): duplicata, divergência, fornecedor novo
  (⚠️ *este NÃO é log — é teu anti-fraude*, tem ação clara);
- **log/Atividade** (aba só-leitura, não conta como pendência): estoque_acao,
  lote_concluido, resumo_descartes.

### 7. Congelar dado bancário do fornecedor 🔴 SEGURANÇA
**De onde vem:** protocolo de *callback* contra fraude BEC (Stampli/Eftsure) —
o golpe nº 1 em contas a pagar é e-mail do "fornecedor" pedindo troca de conta.

**Hoje o vetor está aberto:** você guarda Pix/conta no fornecedor e imprime no
Guia de Pagamento; **qualquer operador altera e a próxima guia sai com a conta
nova, sem trava e sem segundo olhar.** Controles, por força:
1. alteração de dado bancário vira **pendência** com 2º olhar (RBAC já existe);
2. **guia bloqueada** enquanto a mudança pende;
3. faixa vermelha quando uma guia é gerada **≤ N dias** após troca de conta —
   é exatamente a janela em que o golpe acontece;
4. revisão mensal das mudanças de cadastro.

### 8. Card único com teclado — **pro admin** ⭐ — ✅ FEITO (28/07/2026, no ar)

> `pages/Triagem.tsx` na rota `/triagem` (botão "⚡ Triar uma por uma" na
> Mesa): uma nota por tela com selo + proveniência, atalhos A/E/T/→/← e pausa
> sugerida a cada 60 decisões. O `E` usa o envio normal (a página fixa recusa
> gestor de manutenção) e não abre o WhatsApp sozinho.
**De onde vem:** Superhuman/Linear (decisão binária, avanço automático) + o dado
que mais me marcou: num estudo com médicos, a chance de prescrever antibiótico
**desnecessário** subiu ~26% do começo ao fim do turno.

Traduzido: **a nota nº 90 de uma rajada de 111 é decidida com um cérebro pior que
a nº 5** — e o erro puxa pro atalho ("autorizar" no automático). Você já resolveu
isso **pro gestor** (uma nota por tela, botão ≥64px, avanço automático). Quem
ficou no balde de lista longa foi **você**, justamente onde a rajada cobra mais
caro. Modo triagem: um card, atalhos de teclado, avanço automático — e sugestão
de pausa acima de ~60 decisões na sessão.

---

## MAIS SEIS, DE MENOR PORTE

9. **Escalonamento com cadência** (Ramp/AvidXchange): hoje o SLA gera **um**
   aviso após 48h e deduplica pra sempre. O padrão do mercado é **+1 / +2 / +3
   dias úteis** e, na quebra, **escala** (suplente ou admin). A delegação com
   janela já existe — falta o disparo automático.
10. **Digest por aprovador**: um aviso "você tem 4 notas paradas, a mais antiga
    há 6 dias" em vez de N avisos por nota. Severidade alta fura o digest.
11. **Snooze com gatilho** (Linear): "volta dia 5 **ou** quando houver atividade
    nova, o que vier primeiro". Hoje nota indecisa fica em `recebida` sem prazo.
12. **Plano consumível** (`terraform plan`): o modal de envio calcula um plano
    ("11 notas → Rover 7, Estoque 3, **1 BLOQUEADA: fornecedor bloqueado**") e o
    apply executa **aquele plano**, não recalcula. Sutileza de segurança: se
    recalcular no clique, o que você confirmou e o que aconteceu podem divergir.
13. ✅ **FEITO (27/07/2026, no ar)** — **Linter do roteamento** (CODEOWNERS errors): `GET /api/configuracoes/linter-roteamento` + card "Saúde do roteamento" nas Configurações e chip na Mesa. Original: regra apontando pra aprovador
    inativo, UF órfã, fornecedor com rota+destinatário → **erro visível**, não
    silêncio. Sua auditoria de 26/07 achou isso **à mão**; devia ser contínuo.
14. **Painel de 6 números com a meta escrita ao lado** (só 25% dos profissionais
    de AP conhecem a própria meta): ciclo mediano/p90 · exception rate · first-pass
    yield · % sem toque · **decididas sem gestor** · duplicatas bloqueadas.

---

## RÉGUAS REAIS (pra não medir no achismo)

Fontes primárias (Ardent 2025 n=212, IFOL 2020, APQC). ⚠️ Amostra de empresa
grande — use como **direção**, não meta contratual.

| Métrica | Melhor da classe | Média | Onde você está |
|---|---|---|---|
| Tempo de ciclo | **3,1 dias** | 9,2 dias | a medir (lag admin + gestor) |
| Sem toque humano (STP) | **49%** | 33% | ~0% (auto-aprovação desligada) |
| Taxa de exceção | **9%** | 14% | a medir — é o **KPI nº 1 do setor em 2025** |
| Notas corrigidas | 2–3% | 6–7% | a medir |
| Aging: no prazo | 70–80% | — | a medir |
| Pagamento duplicado | < 1% | 0,1–0,5% | você mede o que **impediu** (melhor) |

**Dois achados que valem mais que a tabela:** empresa com **≥30% sem toque tem
3,5× mais produtividade** (Hackett) — 30% é ponto de virada com evidência. E:
*"as piores operações com automação significativa são mais eficientes que as
melhores com automação limitada"* — a ferramenta levanta o **piso**, não o teto.

Contexto que te favorece: **~2.600–5.200 notas/ano com 1 pessoa** já é patamar de
time com "automação significativa" no benchmark.

---

## O QUE **NÃO** FAZER

- **Não reatribuir nota automaticamente** quando o prazo estoura: sem canal de
  mensagem, ela vira nota "escondida" na fila de alguém que não sabe que
  recebeu. Escalar visualmente + atalho pra você decidir é o limite seguro.
- **Não construir motor DMN/Camunda completo.** "Primeira regra que casa, por
  prioridade" **já é o padrão de mercado** (Salesforce, Zendesk, LaunchDarkly
  fazem assim). Falta *avisar quando duas competem*, não trocar o motor.
- **Não sofisticar a auto-aprovação agora**: ela está **desligada** (kill switch
  off, 0 regras com auto). Tolerância percentual, cadeia de alçada, etc. só
  depois de uso real do básico.
- **Não usar IA pra decidir aprovador na ambiguidade** — contraria a regra da
  casa e o volume (17 dias) não sustenta.
- **Não mexer em delegação temporária**: 0 linhas, 0 eventos. Zero uso.
- **Não criar terceira superfície** competindo com Mesa e sino. "Atividade" é
  **aba dentro** do sino; "Estou esperando" é **bloco dentro** da Mesa.

---

## PLANO EM 3 ONDAS

### Onda 1 — para de perder (1 semana, tudo P)
1. **Bloco "recusada" na Mesa** — 9 notas, R$ 28,5 mil, a mais velha há 14 dias,
   hoje invisíveis (`mesa.ts` não tem uma linha com `recusada`).
2. **Bloco "estou esperando"** com buckets por aprovador.
3. **Botão "não é minha"** na página do aprovador (devolve com motivo).
4. **Congelar dado bancário** + faixa de "conta trocada há N dias". 🔴

*Teste de sucesso: nenhuma nota em nenhum estado fica fora de um bloco da Mesa.*

### Onda 2 — para de esperar você (1–2 semanas)
5. **Janela de arrependimento de 30 min** (mata as 45 paradas e mede o erro).
6. **Lag do admin × lag do gestor** separados no painel.
7. **Carimbo de proveniência** (`motivo_roteamento` + selo + tela DevTools).
8. **Escalonamento +1/+2/+3** + digest por aprovador.

*Teste de sucesso: p90 de "entrada → envio" cai de 7 dias para horas; e você
consegue responder "por que esta nota foi pra esta pessoa" em 1 clique.*

### Onda 3 — confiança e higiene (2 semanas)
9. **Modo triagem card-único com teclado** pro admin.
10. **Poda do sino** (3 níveis + aba Atividade).
11. **Backtest de regra** + placar por regra + linter do roteamento.
12. **Painel de 6 números com meta** + lente "decidido sem gestor".

*Teste de sucesso: o sino volta a significar algo (menos de ~20 itens abertos, e
todos com ação possível).*

---

## 4ª FRENTE: DUPLICIDADE E FRAUDE (com teste feito em produção)

### A lacuna real na proteção de duplicidade — e a calibração que ela exige

A literatura de auditoria nomeia as duplicatas por uma matriz de 4 posições
(`fornecedor | número | data | valor`), cada uma **E**xata ou **D**iferente:

| Padrão | O que é | Sua proteção hoje |
|---|---|---|
| EEEE | mesma nota relançada | ✅ `UNIQUE(chave_acesso)` (0001) + 0012 |
| EEDE | mesmo número, data digitada diferente | ✅ 0012 |
| **EDEE** | **mesmo CNPJ + valor + data, número DIFERENTE** | ❌ **passa** — a 0012 casa por número |
| DEEE | mesma nota em dois cadastros do fornecedor | ⚠️ parcial (você tem `cnpj_raiz`) |

**Vantagem brasileira que o SAP não tem:** a chave de acesso de 44 dígitos é
identidade global — chave igual é duplicata absoluta, sem heurística. E o
inverso é sinal: mesmo CNPJ+série+número+valor com **chaves diferentes** é a
*Rejeição 539 da SEFAZ* (nota reemitida).

**⚠️ TESTEI O EDEE EM PRODUÇÃO ANTES DE RECOMENDAR — e o resultado muda a
receita:** existem **24 pares** hoje, e **10 deles são de números
CONSECUTIVOS** (348/349, 350/351, 373/374…) do mesmo fornecedor, mesmo dia,
mesmo valor — quase certamente **serviço repetido legítimo** (o caso concreto:
"MARIANE VESENTIN DOS SANTOS", notas de R$ 1.100 e R$ 690 emitidas em sequência
no mesmo dia).

Ou seja: **a regra EDEE crua, do jeito que a literatura descreve, geraria ~24
alertas para provavelmente ~0 duplicatas reais.** Isso é fabricar a fadiga de
alarme que estamos tentando curar. Calibração obrigatória antes de ligar:
- **excluir números consecutivos** (Δ=1) — é assinatura de emissão em lote;
- exigir **janela mais estreita** (mesmo dia) **e** ausência de itens distintos;
- nascer como **relatório mensal**, não alerta por nota, até provar que acerta.

Régua de expectativa (Institute of Internal Auditors): duplicata real é **1 em
1.000 notas** → com ~5.000 notas/ano, você deve esperar **~5 casos/ano**. Com
esse volume, **a regra não precisa ser barata em falso positivo por volume —
precisa ser barata em ATRITO.** 5 achados por ano só valem se cada alarme for
confiável.

### O que vale mais que o EDEE

1. **Duplicidade tem que varrer a LIXEIRA também.** Nota descartada é o
   esconderijo perfeito para um relançamento — e sua auditoria de 26/07 já
   provou que descartada vira ponto cego (as 34 notas na fila do aprovador).
   Custo: trivial. Valor: alto.
2. **Número normalizado** (coluna gerada + índice): uppercase, remover
   `-./ `, **zeros à esquerda**, prefixo alfabético, e mapear confusões de
   OCR (`O↔0`, `I↔1`, `S↔5`, `B↔8`). A Oracle **documenta** que não pega
   `abc123` vs `ABC123`; a literatura aponta digitação inconsistente como a
   3ª causa-raiz de duplicata. Casar por `cnpj_raiz` + número normalizado
   pega matriz/filial de graça.
3. **Mudança de Pix/conta + nota nos 90 dias seguintes** → faixa vermelha na
   tela do aprovador: *"os dados de pagamento deste fornecedor mudaram em
   DD/MM — confirme por telefone antes de autorizar"*. É o **único
   day-count publicado** na literatura de BEC.
4. **Trava por ESTADO, não por tempo**, na mudança de dado bancário: a
   alteração fica `pendente_verificacao` e a **guia não gera** até o segundo
   olhar. A literatura é explícita sobre o porquê: **urgência socialmente
   engenheirada corre o relógio** — trava temporal o fraudador espera passar;
   trava por estado ele não vence. Registrar quem verificou, quando, **qual
   número ligou** e quem confirmou.
5. **Fracionamento com dissuasão em vez de alerta**: além de detectar (≥2
   notas do mesmo CNPJ em ≤5 dias, cada uma abaixo do teto, soma acima),
   **mostrar o gasto acumulado do fornecedor no mês na tela de quem aprova**.
   Dissuadir bate detectar.
6. **Segregação de funções como RELATÓRIO, não alerta**: quem cadastrou o
   fornecedor ≠ quem autoriza a nota dele (é o conflito "PTP-01" dos rulesets
   de SAP e o único teste da ACFE que se aplica literalmente ao teu modelo).
   Com 2–3 usuários isso dispararia sempre — então nasce como revisão mensal
   de exceções aceitas, nunca como interrupção.
7. **CNPJ: dígito verificador + situação cadastral na Receita** (ativa /
   inapta / baixada / suspensa), revalidada trimestralmente. É mais forte que
   o equivalente americano da literatura, porque a Receita expõe a situação.
   ⚠️ atenção ao **CNPJ alfanumérico** (as 12 primeiras posições podem ter
   letra desde 2026; os DVs seguem numéricos).

### O que NÃO fazer nesta frente

- **Benford populacional**: com ~500 notas é estatisticamente inútil. O único
  uso defensável é **drift do perfil do próprio fornecedor contra o próprio
  histórico** — e mesmo assim como score, nunca como evidência.
- **Alerta por valor redondo isolado**: sinal/ruído medido de 0,5% (num
  universo de 2.000 valores redondos legítimos, ~10 são fraude). Só vale
  em conjunção (redondo **E** sem itemização **E** fornecedor sem histórico).
- **Match fornecedor × cadastro de RH** (conta bancária/endereço/telefone de
  funcionário): é o teste de conluio mais forte da literatura e **você não tem
  base de RH**. Aceite a lacuna e documente.
- **Three-way match**: não há PO nem recebimento no modelo — é a diferença
  estrutural entre o AutorizaNF e um ERP, não uma falha.

### O alerta de fundo desta frente (vale pra todo o resto do documento)

A causa-raiz nº 1 de pagamento duplicado, na literatura clássica de auditoria,
não é técnica: **"o operador não entende, não vê, ou não acredita no aviso de
duplicidade do sistema"**. Sua Central de Avisos herda esse risco inteiro — e os
números de hoje (164 avisos que ninguém resolve) mostram que já está
acontecendo. **Um aviso que se aprende a ignorar é pior que nenhum aviso, porque
compra a sensação de cobertura.** Toda regra desta seção tem que passar no teste:
*ela justifica interromper alguém?*

---

## IDEIA DE FUNDO, PRA DEPOIS: prova de completude via SEFAZ

A NF-e tem o evento de **Manifestação do Destinatário** (Ciência da Operação /
Confirmação). Como você já tem o **livro-razão de NSU**, dá pra conciliar
*"NF-e emitidas contra o nosso CNPJ na Receita"* × *"NF-e que entraram no
AutorizaNF"* e **provar** que nada ficou de fora — em vez de confiar que o robô
pegou tudo. É o "nada se perde" na fonte, e de brinde a confirmação **trava
cancelamento indevido** pelo emitente depois de confirmada.
