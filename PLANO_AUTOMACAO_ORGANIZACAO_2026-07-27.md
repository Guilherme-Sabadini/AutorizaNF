# Plano de automação, roteamento e organização — 27/07/2026

> Pesquisa + análise crítica + proposta. **Nada foi implementado nesta sessão.**
> Números medidos com `SELECT` no banco de produção (`autorizanf-db --remote`),
> hoje 27/07/2026 entre 14h00 e 14h10 UTC. Onde a amostra é fraca, digo.

---

## 0. Um aviso antes de tudo: isso não parte do zero

Antes de propor qualquer coisa, é preciso registrar um achado que muda o
tamanho deste documento: **boa parte do que este pedido descreve já foi
construída em 25–26/07/2026**, dois dias atrás, num plano chamado
`PLANO_MESA_2026-07.md` (raiz do projeto) — que eu só encontrei porque fui
procurar os arquivos-chave pedidos e dei de cara com ele. O `CLAUDE.md`, que é
o documento que este mesmo pedido manda ler "inteiro" como histórico
oficial, **não menciona esse plano em nenhuma linha**, embora tenha entradas
datadas até 26/07 (a reforma do módulo Custo). Existe um terceiro documento,
`HANDOFF.md`, que é quem avisa que o `CLAUDE.md` está incompleto — só que
`HANDOFF.md` também está incompleto (não fala da reforma do Custo, que está
só no CLAUDE.md). Ou seja: **os dois documentos que deveriam ser a fonte da
verdade divergiram um do outro**, cada um documentando metade do que
aconteceu no mesmo dia. Isso é o achado de integridade nº 7 lá na frente —
registro aqui porque afeta a leitura de tudo que vem a seguir.

O que o `PLANO_MESA_2026-07.md` já entregou, no ar, confirmado lendo o
código (não só o plano):
- **A Mesa** (`/`, `apps/web/src/pages/Mesa.tsx` + `apps/api/src/routes/mesa.ts`):
  4 blocos por urgência — esperando você, esperando os aprovadores (com
  idade e botão **Cobrar**), pra pagar, pra revisar. Bloco vazio some.
- **Precedência de roteamento unificada**: `fornecedor > filial > regra > UF`
  agora é a MESMA regra, com o MESMO comentário, em `notas.ts` (`/analisar`) e
  `importar.ts` — conferido lendo os dois arquivos linha a linha.
- **Auto-aprovação também na importação automática** (Etapa C1), com os
  mesmos 5 freios do cadastro manual.
- **Alarmes de ingestão**: robô mudo, heartbeat por filial, livro-razão de
  NSU (14.441 linhas hoje) pra provar buraco na sequência da Receita.
- **Vencimento do XML entrando sozinho** (antes ficava NULL).

Isso significa que a pergunta central do pedido original — "existe uma tela
que responde o que fazer agora, em que ordem" — **já tem uma resposta
parcial no ar**. O que eu fiz a partir daqui foi: (1) medir se essa resposta
está funcionando de verdade, com dado fresco de hoje; (2) usar a pesquisa
pedida (DMN, alarme, escalonamento etc.) como lente pra achar o que ainda
falta ou está malfeito; (3) propor a CAMADA SEGUINTE, não reconstruir a
Mesa do zero.

---

## 1. Diagnóstico com números (hoje, 27/07/2026)

**Base de dados real: só 17 dias.** Produção foi zerada em 10/07/2026 (GO-LIVE,
autorizado pelo Guilherme, backup salvo antes). Por isso **não dá pra medir
"volume por semana nos últimos 3 meses"** como o pedido original queria — só
existem dados reais de 10/07 a 27/07. Digo isso na cara em vez de fingir 3
meses de histórico que não existem.

### 1.1 Notas por status (não descartadas)

| status | qtd | soma (R$) |
|---|---|---|
| autorizada | 375 | 50.881,58 → **R$ 5.088.157,69** |
| recebida | 44–45* | R$ 100.499,19 |
| enviada_gestor | 33 | R$ 86.924,87 |
| recusada | 9 | R$ 28.524,53 |

*(o número mudou de 44 pra 45 entre duas consultas feitas a minutos de
distância — chegou uma nota nova no meio da medição; é o sistema vivo, não
erro de conta.)*

Total ativo: 461 notas, R$ 5,30 milhões. Mais 60 notas **descartadas**
(arquivadas — majoritariamente carga da JBS SA filtrada como "não é nossa
despesa", ver CLAUDE.md 26/07).

### 1.2 Onde as notas estão paradas, e por quanto tempo

**`recebida` (esperando alguém mandar pro aprovador) — bloco 1 da Mesa:**

| métrica | valor |
|---|---|
| total | 45 |
| p50 | 2 dias |
| p90 | 7 dias |
| máximo | 9 dias |

Compare com o número que motivou a Mesa em 25/07: **127 notas paradas, 76
delas há 2+ dias, R$ 4,5 milhões**. Hoje: 45 notas, p50 de 2 dias. **Isso
melhorou muito, de verdade — e vale dizer isso sem meias palavras.** A
Mesa está fazendo o que se propôs a fazer neste bloco.

**`enviada_gestor` (esperando o aprovador) — bloco 2 da Mesa:**

| métrica | valor |
|---|---|
| total | 33 |
| p50 | ~1 dia |
| p90 | ~5 dias |
| máximo | 10 dias (240h) |
| acima de 48h | 6 (18%) |
| acima de 7 dias | 1 |
| acima de 15 dias | 0 |

Por aprovador, agora (o que a Mesa mostra ao vivo):

| aprovador | notas | R$ | esperando desde |
|---|---|---|---|
| Rover Sabadini | 2 | 390,30 | **240h (10 dias)** |
| RH Interno | 3 | 3.268,37 | 167h (7 dias) |
| Luan Gnoatto | 1 | 1.115,00 | 167h (7 dias) |
| Felipe Hoff | 1 | 1.461,02 | 141h (5,9 dias) |
| Sanio Luiz (gestor-norte) | 12 | 14.824,34 | 47h |
| Elton | 9 | 32.795,60 | 47h |
| Sassa (gestor-sul) | 4 | 6.070,24 | 47h |
| Gustavo Bugança | 1 | 27.000,00 | 47h |

Achado direto: **a Mesa já sabe e já mostra isso — o botão "Cobrar" existe
pra essas 4 primeiras linhas — mas ninguém clicou** (Rover está há 10 dias).
O mecanismo de "avisar o dono que precisa cobrar" existe; o mecanismo de
"cobrar sozinho, sem esperar o dono notar" não existe. Isso é exatamente
onde a pesquisa de escalonamento (seção 4) entra.

**`recusada` (nunca mais reenviadas nem editadas) — SEM bloco na Mesa:**

| id (resumo) | valor | dias parada | motivo |
|---|---|---|---|
| AFJ Comércio | R$ 4.711,08 | 13 | "Não teve autorização de deslocamento 0800…" |
| AFJ Comércio | R$ 2.785,55 | 13 | idem |
| Vieira & Araújo | R$ 820,00 | 6 | "autorização foi com Rh" |
| JP Toldos Itupeva | R$ 500,00 | 5 | "NÃO É SOLICITAÇÃO DA MANUTENÇÃO" |
| Avanty Distribuidora | R$ 6.200,00 | 5 | "Sanio está negociando com o Fornecedor" |
| José Neto Germano | R$ 480,00 | 3 | "Não foi minha autorização" |
| AFJ Comércio | R$ 5.067,68 | 1 | "Troca de óleo em Garantia (?)…" |
| Barigui Caminhões | R$ 7.260,22 | 1 | "Valor do ventilador…" |
| Inspecam | R$ 700,00 | 0 | (motivo ilegível) |

9 notas, **R$ 28.524,53**, a mais velha há 13 dias. **Isto é exatamente o
"algo que não foi autorizado eu não vejo e acabo deixando por isso mesmo"**
nas palavras do próprio Guilherme — e é o único dos 4 status que a Mesa NÃO
mostra em bloco nenhum. Confirmado lendo `apps/api/src/routes/mesa.ts` (só
tem blocos pra `recebida`, `enviada_gestor`, `autorizada`, lixeira/avisos) e
`apps/web/src/pages/Mesa.tsx` (mesma coisa). Está na lista "Notas" com
filtro manual — só que ninguém vai lá procurar sozinho, que é exatamente o
comportamento que a Mesa foi criada pra substituir.

### 1.3 Tempo de resposta do aprovador (metodologia de `lib/sla.ts`)

Notas decididas pelo próprio gestor (link ou página fixa, n=227 pares
medíveis — token emitido antes da resposta):

| métrica | valor |
|---|---|
| média | 9,3 horas |
| p50 | 0,49h (~29 min) |
| p90 | 46,3h |
| máximo | 57,1h |
| acima de 48h | 18 (7,9%) |

Distribuição **bimodal**: a maioria decide quase na hora (mediana de 29
minutos), mas uma cauda se arrasta perto ou além do limite de 48h. Isso é
clássico de fila com poucos itens "presos" — é o tipo de coisa que Little's
Law e "aging" descrevem bem (seção 4.2): a média engana, o que importa é a
cauda.

### 1.4 Quem decide, hoje

| origem | qtd autorizadas | % |
|---|---|---|
| gestor (link/fila) | 225 | 60,0% |
| estoque | 75 | 20,0% |
| admin (direto) | 67 | 17,9% |
| página do aprovador | 8 | 2,1% |

O baseline de 25/07 dizia **37% decidido pelo próprio admin** (112 de 298).
Hoje é **17,9%**. Isso é uma melhora real e mensurável — vale reconhecer que
o pedido "tirar o Guilherme do meio" está funcionando, não só na intenção.

### 1.5 Avisos (o sino) — aqui está o sinal mais forte de fadiga de alarme

19 tipos existem no código (`lib/avisos.ts`, `TipoAviso`), confirmando o
número do pedido original. **211 avisos abertos agora.** Por tipo:

| tipo | abertos | idade média | mais antigo | lido mas não resolvido |
|---|---|---|---|---|
| **estoque_acao** | **136** | 4 dias | 16/07 (11 dias) | **136/136 (100%)** |
| **lote_concluido** | **28** | 7 dias | 14/07 (13 dias) | **28/28 (100%)** |
| fornecedor_novo | 15 | 1 dia | 25/07 | 14/15 |
| divergencia | 11 | 10 dias | 14/07 | 11/11 |
| sla_parada | 9 | 5 dias | 17/07 | 9/9 |
| filial | 4 | 11 dias | 15/07 | 4/4 |
| ingestao_atrasada | 3 | 0 dias | hoje | 3/3 |
| robo_mudo | 2 | 0 dias | hoje | 2/2 |
| aplicacao_divergente | 2 | 0 dias | hoje | 2/2 |
| resumo_descartes | 1 | 0 dias | hoje | 1/1 |

**164 dos 211 avisos abertos (77,7%) são `estoque_acao` + `lote_concluido`.**
Fui ver o conteúdo real deles:

> "Estoque autorizou NF 37804 (IVETE E IVETE MANUTENCAO...)" — "Thales - Estoque autorizou."
> "Lote conferido por Sanio Luiz"

**Isso não é um alerta — é um log de auditoria disfarçado de alerta.** A
decisão já foi tomada por outra pessoa (o estoque autorizou; o lote foi
conferido); não existe nenhuma ação que o Guilherme precise tomar ao ler
isso. E os números provam que o sistema trata os dois do mesmo jeito: **100%
desses 164 avisos estão marcados como "lido" e 0% como "resolvido" ou
"ignorado"** — porque abrir o sino marca tudo como lido automaticamente, mas
ninguém tem motivo pra clicar "resolver" numa notificação que não pede nada.
Ficam abertos pra sempre. Esse é o teste "se este alerta disparar, qual é a
ação exata que a pessoa toma?" (seção 4.2) falhando 164 vezes.

O sistema hoje só tem **2 níveis de severidade no código** (`info` |
`atencao` — `lib/avisos.ts` linha 41), sem um terceiro nível "crítico" ou
"log". Não existe hoje uma forma de dizer "isto é sério" vs "isto é FYI".

### 1.6 A vigilância de ingestão está saudável agora

Checando o heartbeat dos robôs (`robo_rodadas`): todos os CNPJs (NF-e e
NFS-e) reportaram rodada há menos de 1 hora no momento da medição. O
livro-razão de NSU (`nsu_ledger`) tem 14.441 linhas. Isso é o oposto de um
problema — é a rede de segurança da Etapa C3/C4 do plano Mesa funcionando.
Registro aqui porque a regra do pedido é "se estiver bom, diga que está
bom".

### 1.7 Volume por dia (não por semana — só 17 dias de dado real)

| dia | notas | R$ |
|---|---|---|
| 10/07 | 25 | 34.144,16 |
| 13/07 | 64 | 109.827,81 |
| 17/07 | 63 | 86.885,75 |
| 20/07 | 98 | 265.360,31 |
| 21/07 | 16 | **36.139,31** (4 notas de R$ 9.000,00 cada — compra de caminhões, DICAVE Gartner) |
| 24/07 | 52 | 219.615,53 |
| 25/07 | 32 | 757.446,35 |
| 26/07 | 10 | 16.027,30 |
| 27/07 (parcial) | 2 | 867,92 |

Variação de 2 a 111 notas/dia — não dá pra falar em "pico semanal" com 17
dias de amostra; dá pra dizer que o fluxo é **em rajadas** (dias de robô
catching up depois de fim de semana + lotes manuais), o que reforça por que
uma fila ordenada por idade (a Mesa) importa mais que uma média diária.

---

## 2. Crítica honesta do que existe

**A Mesa (25/07) é a peça certa e está fazendo o trabalho certo — com um
buraco.** Os números da seção 1.2 provam que ela reduziu o problema #1
(coisa perdida) de 127 pra 45 notas na triagem, e o financeiro dela reduziu
autorização-pelo-admin de 37% pra 18%. O buraco: **recusada não tem bloco**.
Não é um detalhe — é precisamente o tipo de nota que o Guilherme descreveu
como "acabo deixando por isso mesmo": alguém disse não, ninguém corrigiu, e
ela não aparece em lugar nenhum que ele olhe todo dia.

**O roteamento já foi unificado — mas só por convenção, não por construção.**
A precedência `fornecedor > filial > regra > UF` está certa e igual nos dois
arquivos hoje (confirmei lendo `notas.ts` e `importar.ts` lado a lado). Só
que ela é **texto duplicado com o mesmo comentário colado nos dois
lugares**, não uma função compartilhada. O próprio pedido original diz "já
divergiram antes" — e é verdade, a análise de 25/07 achou exatamente essa
divergência (achado B4). Ela foi corrigida copiando a MESMA lógica pros dois
lugares, não extraindo pra um lugar só. Isso quer dizer que o risco de
divergir de novo **continua exatamente igual a antes** — só que hoje as duas
cópias concordam. Da próxima vez que alguém mexer num dos dois arquivos sem
lembrar do outro, elas voltam a divergir, e não existe teste automatizado
que impeça isso (os testes de `lib/regras.ts` testam a função pura, não a
integração dos dois pontos de entrada).

**"Por que este aprovador" não sobrevive à criação da nota.** O campo
`origem_sugestao` (fornecedor/filial/regra/UF) existe só dentro da resposta
do `POST /analisar` — é mostrado no preview, o admin vê, e depois SOME. Não
vira coluna, não vira evento de auditoria, não aparece no detalhe da nota.
A ÚNICA exceção: quando uma REGRA decide, aí sim fica um evento
`regra_aplicada` guardado (freio 3 da auto-aprovação, que precisa disso pra
prestar contas). Fornecedor, filial e UF — as outras 3 fontes — não deixam
rastro nenhum. Um mês depois, abrindo uma nota antiga, não tem como saber
por que ela foi pro Rover e não pro Sanio, a menos que a decisão tenha
passado por uma regra. Isso é o oposto do que o Guilherme pediu
("nenhuma regra passe por cima da outra" pressupõe dar pra VER qual
venceu).

**O motor de regras não detecta conflito nem simula.** `escolherRegra` (a
função pura em `lib/regras.ts`) é honesta e determinística — primeira regra
ativa que casa, por prioridade e depois por nome. Isso está correto e é
exatamente o padrão "first match wins" que Salesforce/Zendesk usam há anos
(seção 4.1) — não é uma gambiarra, é o padrão do mercado. O problema é
que a TELA de Regras (`routes/regras.ts`, CRUD puro) nunca avisa: "esta
regra nova compete com a regra X pelas mesmas notas" nem "se você criar
esta regra, Y notas dos últimos dias teriam mudado de aprovador ou sido
auto-aprovadas". O Guilherme cria regras às cegas, confiando só na ordem de
prioridade que ele mesmo digitou — sem ver o efeito antes de salvar.

**A Central de Avisos (o sino) tem 19 tipos e nenhum tem prioridade
declarada.** Já não são "19 tipos" abstratos — são 211 itens abertos DE
VERDADE, e 77,7% deles (seção 1.5) são notificação de decisão já tomada por
outra pessoa, sem ação nenhuma esperada do Guilherme. O sistema trata
"o estoque autorizou uma nota" (FYI puro) com o mesmo peso visual e o
mesmo fluxo de "resolver/ignorar" que "este fornecedor está bloqueado"
(que exige decisão). Isso é o inverso do "dark cockpit" da Airbus — em vez
de só acender o que precisa de mão humana, tudo fica aceso o tempo todo, e
o Guilherme (ou quem olhar o sino) aprende a ignorar o painel inteiro.

**O botão "Cobrar" resolve o "avisar", não o "escalar".** Ele gera um link
novo e abre o WhatsApp do Guilherme com a mensagem pronta — muito bom, sem
canal novo, sem custo. Mas é 100% manual: se o Guilherme não abrir a Mesa e
não clicar, a nota do Rover Sabadini fica 240 horas parada do mesmo jeito
que ficaria sem o botão nenhum. Não existe hoje nenhuma ação automática
quando o atraso passa de, digamos, o DOBRO do prazo (96h) — nem reatribuir,
nem subir a severidade, nem nada além de continuar mostrando a mesma linha
vermelha na Mesa.

**A fronteira "ação vs análise" entre Mesa e Custo está certa — não mexer.**
Isso é uma coisa que já está boa e vale dizer sem reserva: a Mesa responde
"o que eu faço agora" e o Custo (7+ lentes, Mapa do Brasil, PPV, etc.)
responde "onde eu deveria olhar com calma". Achado B do próprio HANDOFF.md
confirma que o Guilherme já rejeitou telas de análise sem ação ("painel de
placas fora da frota", "curva ABC" — "isso o Power BI já faz"). A área de
Custo não compete pela atenção diária porque não está no menu principal nem
na tela inicial. Isso é exatamente o padrão de progressive disclosure /
Shneiderman que a pesquisa recomenda — já está feito, não proponho mexer.

**Delegação temporária: construída, testada, publicada, zero uso.** Nem é
crítica — é fato: `delegacoes` tem 0 linhas, `delegacao_aplicada` tem 0
eventos, confirmado agora no banco. O próprio PLANO_MESA já registrou isso e
recomendou não mexer até existir demanda real. Concordo — só reforço o
número: 0 é 0, não "quase nada".

---

## 3. Achados de integridade (não corrigidos, só registrados)

1. **A Mesa não tem bloco para notas `recusada`.** 9 notas, R$ 28.524,53, a
   mais velha há 13 dias, invisíveis fora da lista "Notas" com filtro manual.
   Prova: `apps/api/src/routes/mesa.ts` (nenhum `SELECT` com
   `status = 'recusada'`) e `apps/web/src/pages/Mesa.tsx` (só 4 blocos:
   triagem, aprovadores, pagar, revisar).

2. **`origem_sugestao` (por que este aprovador) não persiste.** Existe só na
   resposta de `POST /api/notas/analisar` (`apps/api/src/routes/notas.ts:1283-1417`).
   Não há coluna na tabela `notas` nem evento de auditoria pra fornecedor/
   filial/UF — só regra (`tipo_evento = 'regra_aplicada'`,
   `apps/api/src/routes/notas.ts:2048-2058`). Confirmado com
   `grep -r "origem_sugestao"` no `apps/api/src` — só aparece em `notas.ts`.

3. **A precedência de roteamento está duplicada, não compartilhada.**
   `apps/api/src/routes/notas.ts` (dentro de `/analisar`) e
   `apps/api/src/routes/importar.ts` (dentro de `processarXmlImportado`)
   têm a MESMA sequência de `if`s escrita duas vezes, com comentários quase
   idênticos ("PRECEDÊNCIA DE APROVADOR unificada em 25/07/2026..."). Hoje
   concordam; nada no código impede que voltem a divergir se um dos dois
   for editado sozinho — foi exatamente assim que divergiram da primeira vez
   (achado B4 da análise de 25/07, hoje corrigido só por cópia).

4. **164 dos 211 avisos abertos (`estoque_acao` + `lote_concluido`) são
   notificações de decisão já tomada, sem ação possível, e nunca são
   resolvidos.** Prova: `SELECT tipo, status, lido FROM avisos` — 136/136 e
   28/28 marcados `lido=1` mas `status='aberto'` (nunca `resolvido` nem
   `ignorado`), com até 13 dias de idade. `lib/avisos.ts` só tem 2
   severidades (`'info' | 'atencao'`, linha 41) — não existe hoje uma
   categoria "log"/informativo que fique fora da fila de resolução.

5. **Motor de regras sem detecção de sobreposição nem simulação.**
   `apps/api/src/routes/regras.ts` é CRUD puro (criar/editar/ativar/excluir/
   relatório) — nenhuma rota calcula conflito entre regras ativas nem roda
   uma regra proposta contra notas existentes antes de salvar. Confirmado
   lendo o arquivo inteiro (353 linhas).

6. **Delegação temporária tem 0 uso em produção.** `SELECT COUNT(*) FROM
   delegacoes` = 0; `SELECT COUNT(*) FROM eventos_auditoria WHERE
   tipo_evento='delegacao_aplicada'` = 0. Recurso construído (Fase 2, 09/07),
   testado, no ar, nunca usado.

7. **`CLAUDE.md` e `HANDOFF.md` divergiram um do outro.** `HANDOFF.md`
   (última atualização declarada: 25/07) diz que `CLAUDE.md` "está
   desatualizado (parou em 07/2026) e não registra a área Custo, Veículos,
   Itens canônicos". Isso já não é totalmente verdade: `CLAUDE.md` tem
   entradas datadas até 26/07 cobrindo justamente a reforma do Custo e o
   Mapa do Brasil — só que **não tem nenhuma linha sobre o `PLANO_MESA`**,
   que é o trabalho mais relevante pra este pedido específico. Ou seja: os
   dois documentos de handoff do projeto cresceram em paralelo, cada um
   documentando metade do que aconteceu nos mesmos dias, e nenhum dos dois
   está completo sozinho. Quem começar uma sessão nova lendo só um dos dois
   (como o próprio prompt deste pedido manda fazer com o `CLAUDE.md`) perde
   a outra metade.

---

## 4. Referências pesquisadas

### 4.1 Determinismo e precedência de regras

- **DMN hit policies (UNIQUE/FIRST/PRIORITY/ANY/COLLECT)** —
  [Camunda: Choosing the DMN hit policy](https://docs.camunda.io/docs/components/best-practices/modeling/choosing-the-dmn-hit-policy/),
  [Trisotech: DMN Hit Policy Explained](https://www.trisotech.com/dmn-hit-policy-explained/).
  UNIQUE proíbe sobreposição (erro se duas regras casam); FIRST permite
  sobreposição e usa a ordem; PRIORITY usa uma lista de prioridade dos
  valores de saída. **O que resolve aqui:** dá nome formal ao que o
  `escolherRegra` já faz — é uma política **FIRST** (por prioridade
  numérica, desempate por nome). Isso confirma que a abordagem atual é
  correta e batizada; o que falta é UNIQUE-like: um AVISO quando duas
  regras ativas casam com a mesma nota (hoje isso é silenciosamente
  resolvido por prioridade, sem avisar ninguém que havia ambiguidade).

- **AWS IAM: policy evaluation logic, explicit deny > allow** —
  [AWS docs: Policy evaluation logic](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic.html).
  Deny explícito em qualquer política vence qualquer allow, e a avaliação
  para na hora. **O que resolve aqui:** modelo mental pra tratar "fornecedor
  bloqueado" e "recusa parecida" (que hoje já impedem auto-aprovação em
  qualquer regra, nos 5 freios) como um **deny explícito de verdade** —
  vale deixar isso ESCRITO como regra de precedência, não só como exceção
  hardcoded dentro do freio.

- **CSS cascade + specificity + DevTools "riscado"** —
  [web.dev: The cascade](https://web.dev/learn/css/the-cascade),
  [Chrome DevTools: CSS issues](https://developer.chrome.com/docs/devtools/css/issues).
  O painel Styles do DevTools mostra TODAS as regras que davam match no
  elemento, riscando as que perderam, e o painel Computed mostra só a
  vencedora. **O que resolve aqui:** é literalmente o desenho de tela certo
  pro "por que este aprovador" — mostrar as 4 fontes (fornecedor/filial/
  regra/UF), destacar qual venceu e riscar as que perderam, em vez de só
  mostrar o resultado final.

- **Salesforce assignment rules — "first match wins"** — padrão maduro de
  mercado (fonte: conhecimento de produto Salesforce, busca por doc oficial
  específica não retornou nesta sessão). **O que resolve aqui:** confirma
  que "primeira regra ativa que casa, por ordem" não é uma simplificação
  ingênua — é o desenho usado por CRMs há décadas para roteamento de
  caso/lead. Não há motivo pra trocar por um motor mais complexo agora.

- **Zendesk triggers — execução sequencial com reavaliação em cascata** —
  [Zendesk Triggers Explained](https://www.getmacha.com/blog/zendesk-triggers-explained).
  Um trigger pode mudar um campo que faz outro trigger (mais abaixo na
  lista) passar a casar — o Zendesk reavalia a lista inteira até uma
  passagem sem novo disparo. **O que resolve aqui:** é um alerta, não uma
  receita — se o motor de regras do AutorizaNF um dia ganhar ações que
  mudam campos usados por OUTRAS condições (ex.: regra A muda categoria,
  regra B casa por categoria), pode nascer o mesmo efeito cascata. Hoje não
  acontece (só a PRIMEIRA regra que casa age), mas vale não introduzir
  encadeamento sem pensar nisso.

- **SAP release strategy / Coupa approval chains / Delegation of Authority
  matrix** —
  [Guru99: Release Procedures](https://www.guru99.com/release-procedures-for-purchasing-documents.html),
  [Ken from Finance: DoA Matrix](https://www.kenfromfinance.com/glossary/delegation-of-authority-matrix-ap).
  Aprovação por faixa de valor, com mais aprovadores empilhados em valores
  maiores. **O que resolve aqui:** confirma que "regra com teto + categoria"
  (o que as Regras já fazem) é o padrão do mercado corporativo — só que o
  AutorizaNF é mais simples (1 nível, não uma cadeia), o que é adequado ao
  porte (1 usuário admin, poucos aprovadores). Não vale copiar a
  complexidade de uma cadeia de aprovação de empresa grande pra cá.

### 4.2 "Nada cai no vão"

- **Kanban: aging chart, WIP limits, CFD** —
  [Agile Ambition: Work Item Age](https://www.agileambition.com/work-item-age/),
  [BusinessMap: Aging WIP](https://businessmap.io/kanban-resources/kanban-analytics/kanban-aging-wip).
  Idade do item na coluna expõe o que está "preso" mesmo sem estar
  formalmente bloqueado. **O que resolve aqui:** é exatamente o que a Mesa
  já faz nos blocos 1 e 2 (idade em dias, mais velha primeiro) — confirma
  que o desenho está certo; falta aplicar o mesmo princípio ao bloco que
  falta (`recusada`).

- **PagerDuty escalation policies: níveis, timeout, ack, reatribuição
  automática** —
  [PagerDuty: Escalation Policy Basics](https://support.pagerduty.com/main/docs/escalation-policies).
  Cada incidente escala pro próximo nível se ninguém der "ack" dentro do
  timeout (default 30 min); ao reconhecer, a escalada PARA. Se não há
  ninguém de plantão no nível 1, pula pro nível 2 sozinho. **O que resolve
  aqui:** dá o vocabulário exato pro que falta no botão Cobrar —
  **ack ≠ resolve**. Hoje o AutorizaNF não distingue "vi que está atrasado"
  de "resolvi o atraso" — e é a MESMA confusão que aparece nos avisos (seção
  4 abaixo). O "Cobrar" de hoje é 100% manual; dá pra pensar em um degrau
  automático (sem reatribuir sozinho, que seria arriscado sem canal — ver
  seção "o que NÃO fazer") quando o atraso passa de 2x o prazo.

- **Airbus "dark cockpit" philosophy** —
  [Airflow.blog: Dark Cockpit Philosophy](https://www.airflow.blog/2025/01/16/the-dark-cockpit-philosophy-enhancing-efficiency-and-safety-in-modern-aviation/),
  [Atlassian: alert fatigue](https://www.atlassian.com/incident-management/on-call/alert-fatigue).
  Cockpit normal fica "apagado" — só acende alarme quando há desvio real que
  exige ação do piloto; falhas menores viram um relatório pra depois, não um
  alarme na hora. **O que resolve aqui:** é a justificativa direta e
  quantificada (achado da seção 1.5 — 164/211 avisos sem ação possível) pra
  tirar `estoque_acao` e `lote_concluido` da fila de "precisa resolver" e
  jogar pra um registro/feed que não conta como pendência.

- **Hey.com Screener/Imbox vs. Superhuman Split Inbox** —
  [Superhuman blog: Hey vs Superhuman](https://blog.superhuman.com/superhuman-vs-hey/).
  Hey separa por DESTINO (Imbox = importa decidir, Feed = informativo, Paper
  Trail = recibo) em vez de só filtrar por remetente. **O que resolve
  aqui:** dá o vocabulário certo pra separar "Avisos" (exige decisão) de uma
  aba tipo "Atividade" (aconteceu, não precisa de você) — sem inventar um
  terceiro sistema de notificação do zero.

- **Little's Law / aging / starvation** — princípio geral de teoria de
  filas (L = λW; item aguardando há muito tempo não deveria ser
  "ultrapassado" por item novo sem prioridade explícita pra isso).
  **O que resolve aqui:** confirma matematicamente por que ordenar por
  IDADE (não por valor, nem por ordem de chegada recente) é a escolha certa
  nos blocos da Mesa — e por que a distribuição bimodal da seção 1.3 (a
  maioria decide rápido, uma cauda se arrasta) é o padrão esperado numa
  fila com poucos itens tratados manualmente: o problema nunca é a média, é
  sempre a cauda.

### 4.3 Clareza visual sob alta demanda

- **Mantra de Shneiderman: overview first, zoom/filter, details on demand** —
  [InfoVis Wiki: Visual Information-Seeking Mantra](https://infovis-wiki.net/wiki/Visual_Information-Seeking_Mantra).
  **O que resolve aqui:** a Mesa (overview) → clicar na nota (detail) já
  segue esse padrão. Confirma que não vale adicionar uma tela intermediária
  nova — o padrão já está certo, só falta completar os blocos que faltam.

- **SRE golden signals / single pane of glass** — latência, tráfego, erros,
  saturação como os 4 sinais que resumem a saúde de um sistema num painel
  só. **O que resolve aqui:** reforça agrupar por URGÊNCIA/SEVERIDADE (o que
  a Mesa já faz) em vez de por TIPO DE DADO (o que o menu antigo — Notas,
  Fornecedores, Avisos como abas separadas do mesmo nível — fazia antes da
  Mesa existir).

### 4.4 Automação em contas a pagar

- **Touchless invoice processing / straight-through processing** —
  [ChatFin: Touchless AP 2026](https://chatfin.ai/blog/touchless-ap-straight-through-processing-finance-2026/).
  Benchmark de topo de mercado: 80%+ das faturas processadas sem toque
  humano; a maioria das empresas hoje fica em 30–50%. Exceções típicas:
  fatura disputada, divergência de preço, PO ausente, sinal de fraude.
  **O que resolve aqui:** dá uma régua pra medir a auto-aprovação do
  AutorizaNF — hoje ela está **desligada globalmente** (kill switch off,
  0 regras com `entao_auto_aprovar=1` em produção, confirmado no relatório
  de regras) e portanto em 0% de touchless. Não é uma crítica — é uma régua
  pro Guilherme decidir uma meta, se quiser.

- **Three-way match e tolerância percentual** —
  [Ramp: 3-way match](https://ramp.com/blog/accounts-payable/3-way-match/).
  Tolerâncias típicas de ±2 a 5% no valor antes de exigir revisão humana.
  **O que resolve aqui:** hoje o teto de auto-aprovação é um valor FIXO em
  centavos por regra (freio 1) — funciona, mas não existe o conceito de
  "dentro de X% do valor histórico desse fornecedor". Fica como ideia pra
  quando houver mais dado (ver seção "o que NÃO fazer").

- **Sugestão de automação a partir de decisões repetidas** (padrão geral de
  produto — Zendesk "macros sugeridas", Salesforce "next best action").
  **O que resolve aqui:** o AutorizaNF **já implementa isso** (Etapa C2 do
  plano Mesa: "estes 40 fornecedores tiveram todas as notas decididas pelo
  mesmo aprovador — confirmar como padrão?"). A pesquisa confirma que essa é
  a abordagem certa do mercado — nada a mudar aqui, só reconhecer que já
  está feito.

---

## 5. A proposta

### Bloco 1 — Roteamento determinístico e explicável

**1.1 Extrair a precedência pra uma função única compartilhada**
- **O que é:** mover a sequência `fornecedor > filial > regra > UF` de
  dentro de `notas.ts` E `importar.ts` pra uma função pura só, tipo
  `resolverAprovadorSugerido()` em `lib/`, chamada pelos dois. Sem mudar o
  comportamento (o resultado hoje já é igual nos dois lugares) — só parar
  de ter o mesmo código físico em dois arquivos.
- **Por que resolve a dor:** mata o achado nº 3 (duplicação) de vez —
  divergência futura vira impossível por construção, não por disciplina de
  quem mexer no código depois.
- **Esforço:** P. É um refactor mecânico, cada chamador já passa
  exatamente os mesmos dados hoje.
- **Risco:** baixo — os testes de `lib/regras.ts` continuam valendo; dá pra
  escrever 1 teste novo que chama a função uma vez com os dois "formatos" de
  entrada (preview e importação) e confere resultado igual.
- **O que ele precisa decidir:** nada — é dívida técnica pura, sem
  trade-off de produto.

**1.2 Persistir "por que este aprovador" na nota**
- **O que é:** gravar a origem da sugestão (`fornecedor`/`filial`/`regra`/
  `uf`/`manual`) junto com a nota — coluna nova `notas.destinatario_origem` —
  e mostrar no detalhe da nota ("Foi pro Sanio Luiz porque: histórico do
  fornecedor" / "regra 'Manutenção SP'" / "UF do emitente"). Quando muda por
  edição manual, vira `manual`.
- **Por que resolve a dor:** é o "nenhuma regra passa por cima da outra, e
  eu quero ENTENDER" de forma literal — hoje só dá pra saber isso quando uma
  regra decidiu (via evento de auditoria); as outras 3 fontes ficam mudas.
- **Esforço:** P/M. Migration aditiva (1 coluna), popular no INSERT dos dois
  pontos de entrada, exibir no card do detalhe.
- **Risco:** baixo. Não muda decisão nenhuma, só explica a que já foi
  tomada.
- **O que ele precisa decidir:** nada de produto — só confirmar que quer o
  rótulo (pergunta de decisão nº 5 abaixo, porque é aditivo mas é mais uma
  coluna pra manter).

**1.3 Detecção de sobreposição entre regras ativas**
- **O que é:** ao salvar uma regra nova/editada, comparar contra as outras
  regras ATIVAS: existe alguma combinação hipotética de CNPJ/categoria/valor/
  palavra-chave que casaria em AMBAS? Se sim, avisar na tela: "Esta regra
  compete com 'Nome da regra X' — X tem prioridade Y e venceria/perderia."
  Não bloqueia salvar (o sistema aponta, não decide) — só avisa.
- **Por que resolve a dor:** hoje o "first match wins" é correto e
  determinístico (seção 4.1), mas SILENCIOSO — o Guilherme nunca sabe que
  criou uma regra morta (sempre perde pra outra de prioridade menor) ou uma
  regra que rouba casos de outra sem querer.
- **Esforço:** M. É comparar intervalos/igualdades entre pares de regras —
  não precisa rodar contra dado real, é álgebra sobre as condições
  (isso é o UNIQUE hit policy da seção 4.1, aplicado como um LINTER, não
  como uma trava).
- **Risco:** médio-baixo. O comparador de sobreposição pode ter falso
  positivo/negativo em casos de palavra-chave (`quando_descricao` é um
  "contém", não igualdade — sobreposição textual é mais difícil de provar
  logicamente que numérica). Vale começar só com CNPJ/categoria/valor e
  deixar `quando_descricao` de fora do comparador na primeira versão,
  avisando isso na tela.
- **O que ele precisa decidir:** nada — é um aviso a mais, não muda
  comportamento.

**1.4 Simulação: "o que muda se eu criar esta regra"**
- **O que é:** antes de salvar uma regra, rodar ela (sem persistir) contra
  as notas dos últimos 90 dias (ou todas — hoje só há 17 dias de histórico
  real) e mostrar: "N notas teriam casado; M delas mudariam de aprovador;
  K seriam auto-aprovadas com o teto que você definiu."
- **Por que resolve a dor:** fecha a "pergunta central" da seção A do
  pedido de pesquisa — hoje o Guilherme cria regra às cegas.
- **Esforço:** M. Reaproveita `escolherRegra` (já é pura e testada) — só
  precisa de uma rota `POST /api/regras/simular` que roda contra o
  histórico sem gravar nada.
- **Risco:** baixo. É read-only por natureza.
- **O que ele precisa decidir:** nada de produto — é uma ferramenta de
  apoio à decisão dele, sem efeito colateral.

### Bloco 2 — Rede de segurança (nenhuma nota esquecida)

**2.1 Bloco "recusada" na Mesa**
- **O que é:** um 5º bloco (ou uma faixa dentro do bloco 1, com cor
  própria) listando notas `recusada` não descartadas, mais velha primeiro,
  com o motivo da recusa visível e atalho pra editar/reenviar.
- **Por que resolve a dor:** ataca DIRETO o achado nº 1 — hoje são 9 notas,
  R$ 28.524,53, uma há 13 dias, completamente fora do radar diário.
- **Esforço:** P. Mesmo padrão dos blocos que já existem (`mesa.ts` já tem
  o `db.batch` pronto — é só mais uma consulta no mesmo batch, sem custo de
  latência adicional, já que o D1 é nos EUA e cada viagem conta).
- **Risco:** baixo.
- **O que ele precisa decidir:** mostrar TODAS as recusadas ou só as
  paradas há mais de N dias (pergunta nº 1 abaixo).

**2.2 Aviso "recusa parada" no cron das 03:00**
- **O que é:** nota `recusada` há mais de N dias (sugestão: 5) sem edição
  nem reenvio vira um aviso na Central, reaproveitando o mesmo padrão de
  `gerarAvisosSlaParado` que já existe pra `enviada_gestor`.
- **Por que resolve a dor:** cobre o caso de o Guilherme não abrir a Mesa
  por uns dias — a rede de segurança não pode depender só de ele lembrar de
  olhar uma tela.
- **Esforço:** P/M. Mesmo esqueleto do `sla_parada` já existente
  (`lib/avisos.ts`), só trocando a condição e o texto.
- **Risco:** baixo — dedupe por nota (mesmo padrão dos avisos existentes)
  evita repetir o aviso todo dia.
- **O que ele precisa decidir:** o N de dias (pergunta implícita — sugiro
  5, mas é dele).

**2.3 Tiering de severidade real nos avisos (crítico / atenção / log)**
- **O que é:** um 3º nível de severidade — `log` — pra avisos que são só
  registro de decisão já tomada por outra pessoa (`estoque_acao`,
  `lote_concluido`, e possivelmente `fornecedor_novo`). Esses saem do
  contador principal do sino e da fila "resolver/ignorar", e viram uma aba
  separada "Atividade" (só leitura, sem pendência). `divergencia`,
  `fornecedor_bloqueado` e `sla_parada` com mais de 7 dias sobem pra
  `crítico` (nunca somem sozinhos, ficam sempre no topo da tela Avisos).
- **Por que resolve a dor:** ataca o achado nº 4 de frente — hoje 77,7% do
  que está "aberto" no sino nunca vai ser resolvido porque não pede
  resolução nenhuma. É o "dark cockpit" aplicado: só acende o que precisa de
  mão humana.
- **Esforço:** M. Precisa mexer no CHECK de `avisos` (recriar tabela — já é
  padrão conhecido do projeto, feito 5+ vezes) pra aceitar a severidade
  nova, mais a UI da aba "Atividade".
- **Risco:** médio — é a mudança mais visível de comportamento desta
  proposta. Se o Guilherme já usa `estoque_acao`/`lote_concluido` de algum
  jeito que eu não vi pela leitura de código (ex.: como prova de auditoria
  informal), vale confirmar antes (pergunta nº 2 e nº 3 abaixo).
- **O que ele precisa decidir:** quais tipos exatos viram "crítico" e quais
  viram "log" (perguntas nº 2 e 3).

**2.4 Escalonamento visual em 2× o prazo, com atalho — sem reatribuir
sozinho**
- **O que é:** quando uma nota em `enviada_gestor` passa do DOBRO do prazo
  configurado (hoje 48h → 96h), a linha na Mesa ganha destaque mais forte
  (hoje só existe "estourou": sim/não; passaria a ter também "muito
  estourado") e o botão "Cobrar" ganha um segundo atalho: "Assumir e decidir
  agora" — que é literalmente o `autorizar-admin`/recusar que já existem,
  só promovidos pra um clique a mais na própria Mesa em vez de precisar
  abrir a nota.
- **Por que resolve a dor:** dá o próximo degrau do padrão PagerDuty
  (timeout → escala) sem exigir canal automático (fora de escopo) nem
  reatribuição silenciosa (arriscada — ver "o que NÃO fazer").
- **Esforço:** P/M. Reaproveita rotas que já existem; a mudança é toda
  visual + 1 atalho a mais na tela.
- **Risco:** baixo.
- **O que ele precisa decidir:** o multiplicador (2x é sugestão; pode ser
  outro) e se "assumir e decidir agora" deve pedir confirmação extra (já
  existe confirmação em 2 passos no `autorizar-admin` de hoje — reaproveitar).

### Bloco 3 — Uma tela que organiza o dia

**3.1 Fechar os buracos da Mesa (itens 2.1 e 2.4 acima) antes de qualquer
coisa nova**
- **O que é:** não é um item novo — é dizer explicitamente que a resposta
  pra "qual é a UMA tela" já existe (a Mesa) e o trabalho aqui é
  completá-la, não substituí-la.
- **Por que resolve a dor:** evita o erro mais comum deste tipo de pedido —
  propor uma tela nova quando a certa já existe e só está incompleta.
- **Esforço:** — (já contabilizado nos itens 2.1/2.4).
- **Risco:** — 
- **O que ele precisa decidir:** —

**3.2 Contagem por severidade no bloco 4 ("pra revisar")**
- **O que é:** hoje o bloco 4 mostra "N avisos abertos" como número único.
  Depois do item 2.3 (tiering), passa a mostrar separado: "2 críticos · 9
  atenção" (sem contar os `log`), pra o número em si já dizer se tem algo
  sério esperando.
- **Por que resolve a dor:** hoje "211 avisos abertos" não diz nada — pode
  ser tudo FYI ou pode ser tudo grave. Separar por severidade faz o NÚMERO
  já ser a resposta.
- **Esforço:** P (depende do 2.3 estar feito).
- **Risco:** baixo.
- **O que ele precisa decidir:** nada além do que já foi decidido no 2.3.

**3.3 Ação em lote direto do bloco 1 da Mesa**
- **O que é:** hoje o bloco "esperando você" lista as notas e linka pra
  "ver todas e enviar aos aprovadores" (sai da Mesa). Dá pra adicionar
  checkbox + botão "Enviar selecionadas" direto no bloco, sem sair da tela,
  pras notas mais simples (mesmo aprovador sugerido, sem alerta).
- **Por que resolve a dor:** reduz fricção pro caso comum (a maioria das 45
  notas em triagem hoje provavelmente vai pro aprovador sugerido sem
  precisar de revisão) — é o "batch review com segurança" que a pesquisa de
  work queues recomenda.
- **Esforço:** M. Precisa decidir o que exibir/confirmar antes de enviar em
  lote direto da Mesa (hoje esse fluxo só existe na tela Notas, com modal de
  confirmação completo).
- **Risco:** médio — enviar em lote sem abrir a nota individualmente reduz
  a chance de pegar um alerta (recusa parecida, fornecedor bloqueado) antes
  de mandar. Only fazer isso se o botão também mostrar esses alertas
  inline, não escondê-los pra ganhar velocidade.
- **O que ele precisa decidir:** se vale a pena esse atalho ou se prefere
  manter a etapa extra de abrir a lista completa (é uma escolha de
  velocidade x segurança, não uma correção — não entra nas 5 perguntas
  porque é o item de menor prioridade desta proposta toda).

---

## 6. O que NÃO fazer

- **Não reatribuir uma nota automaticamente sem avisar ninguém.** Sem
  WhatsApp Cloud API (fora de escopo), reatribuir sozinho quando o prazo
  estoura criaria uma nota "escondida" na fila de outra pessoa que nem sabe
  que a recebeu — pior que deixar como está. Escalar visualmente + dar um
  atalho pro Guilherme decidir (item 2.4) é o limite seguro sem canal novo.

- **Não construir um motor de decisão tipo DMN/Camunda completo.** A
  pesquisa confirma que "primeira regra que casa, por prioridade" já é o
  padrão certo pro tamanho deste sistema (1 admin, dezenas de regras, não
  milhares). Um motor gráfico de tabela de decisão seria complexidade nova
  pra resolver um problema que hoje é só "avisar quando duas regras
  competem" (item 1.3) — muito mais barato que reescrever o motor.

- **Não usar IA/embeddings pra "adivinhar" fornecedor parecido ou decidir
  aprovador na ambiguidade.** Contraria a regra da casa "IA nunca decide
  valor/decisão sozinha" e o volume ainda é baixo (17 dias reais) pra
  treinar qualquer coisa que preste. Fica pro "cardápio" do Custo 2.0
  quando houver mais dado (o próprio CLAUDE.md já registra isso como ideia
  arquivada por falta de volume, mesmo raciocínio).

- **Não adicionar mais um painel/central concorrendo com a Mesa ou com o
  sino.** O achado nº 4 (fadiga de alarme) é sobre TER COISA DEMAIS
  competindo por atenção — a resposta certa é PODAR (tiering, item 2.3),
  não criar uma 3ª superfície ("Atividade" do item 2.3 é uma ABA dentro do
  sino existente, não uma tela nova no menu).

- **Não mexer em Delegação temporária agora.** 0 uso em produção,
  confirmado. Contribuir com mais robustez ali sem demanda real é esforço
  jogado fora — só voltar a isso se o Guilherme pedir ou se aparecer um
  caso de uso de verdade.

- **Não trocar o teto fixo de auto-aprovação por tolerância percentual
  agora.** A ideia (seção 4.4, three-way match) é legítima, mas o sistema
  de auto-aprovação está DESLIGADO globalmente hoje (kill switch off, 0
  regras com auto ligado) — não faz sentido sofisticar um mecanismo que
  ninguém está usando ainda. Primeiro validar o básico com uso real.

- **Não recriar a distinção "ação vs análise" entre Mesa e Custo.** Já está
  certa (seção 2, crítica honesta) — mexer nisso sem motivo é risco sem
  ganho.

---

## 7. Perguntas de decisão pro dono (no máximo 5)

1. **Bloco "recusada" na Mesa (item 2.1): mostrar todas as recusadas ou só
   as paradas há mais de N dias?**
   Recomendação: mostrar todas — hoje são só 9, pouco custo visual, e o
   ponto é justamente não deixar nada de fora. Trade-off: se o volume de
   recusas crescer muito, um dia vai precisar de um corte (ex.: só 8 mais
   antigas + link "ver todas", igual ao bloco 1 já faz).

2. **Poda dos avisos FYI (item 2.3): `estoque_acao` e `lote_concluido`
   viram uma aba "Atividade" separada (sem contar como pendência) ou
   simplesmente somem sozinhos depois de X dias sem ninguém olhar?**
   Recomendação: aba separada — preserva o histórico (que já serve de
   auditoria informal hoje) sem contar como trabalho pendente. Trade-off:
   "somem sozinhos" é mais simples de construir, mas perde rastro; separar
   é 1 tela a mais (pequena) pra manter.

3. **Tiering de severidade (item 2.3): quais tipos exatos viram
   "crítico" (nunca somem, sempre no topo)?**
   Recomendação: `fornecedor_bloqueado`, `divergencia`, e `sla_parada` com
   mais de 7 dias. Trade-off: marcar poucos tipos como crítico mantém o
   "crítico" raro e confiável; marcar demais tipos recria a fadiga que
   estamos tentando resolver.

4. **Escalonamento visual em 2x o prazo (item 2.4): o atalho "assumir e
   decidir agora" deve aparecer só pro Guilherme (admin) ou também pra
   outros usuários com papel `administrador`?**
   Recomendação: qualquer `administrador` (mesmo RBAC que já vale pra
   `autorizar-admin` hoje) — não criar uma regra de acesso nova só pra
   isso. Trade-off: mais gente podendo "assumir" nota de aprovador é mais
   rápido, mas dilui um pouco a responsabilidade de quem decidiu (mitigado
   pela auditoria que já existe em toda decisão).

5. **Persistir "por que este aprovador" (item 1.2): vale a migration agora
   ou o comentário no código (hoje já alinhado) é suficiente por
   enquanto?**
   Recomendação: vale — é migration aditiva simples, mata o achado de
   integridade nº 2 de vez, e o custo de manutenção (1 coluna) é baixo
   comparado ao ganho de auditoria. Trade-off: mais um campo pra popular em
   2 pontos de entrada (mas já são os mesmos 2 pontos que já escrevem
   `gestor_id` hoje — não é lugar novo, é campo novo no lugar que já existe).

---

## 8. Ordem de ataque sugerida (fatias testáveis, uma por vez)

1. **Fatia 1 (P) — Bloco "recusada" na Mesa.**
   Reaproveita o `db.batch` de `mesa.ts` e o padrão visual dos blocos
   existentes. *Teste: recusar uma nota local → aparece no bloco novo,
   ordenada pela mais velha; recusar uma segunda → ordem se mantém.*

2. **Fatia 2 (P) — Extrair `resolverAprovadorSugerido()` compartilhada.**
   Refactor puro, sem mudar resultado. *Teste: o mesmo XML pelas duas
   portas (upload manual e `/api/importar`) continua sugerindo o mesmo
   aprovador — mesma prova que a auditoria de 25/07 já fez, agora
   automatizada como teste de regressão.*

3. **Fatia 3 (P/M) — Persistir `destinatario_origem` na nota + mostrar no
   detalhe.** Depende da decisão nº 5. *Teste: cadastrar uma nota cujo
   aprovador veio do histórico do fornecedor → detalhe mostra "histórico do
   fornecedor X"; editar manualmente o destinatário → passa a mostrar
   "manual".*

4. **Fatia 4 (P/M) — Aviso "recusa parada" no cron das 03:00.** Depende da
   decisão do N de dias. *Teste local com `--test-scheduled`: nota semeada
   como recusada há 6 dias sem toque → aviso aparece; rodar o cron de novo
   no mesmo dia → não duplica (dedupe).*

5. **Fatia 5 (M) — Tiering de severidade + aba "Atividade".** Depende das
   decisões nº 2 e 3. Migration recria `avisos` (padrão já conhecido, 5ª ou
   6ª vez no projeto). *Teste: gerar um `estoque_acao` → aparece só na aba
   Atividade, não soma no contador principal do sino; gerar um
   `fornecedor_bloqueado` → aparece como crítico no topo da tela Avisos.*

6. **Fatia 6 (M) — Escalonamento visual 2x prazo + atalho "assumir e
   decidir agora".** Depende da decisão nº 4. *Teste: nota simulada com
   `atualizada_em` 96h atrás → linha muda de cor/destaque na Mesa e mostra o
   atalho; clicar nele → mesmo fluxo de `autorizar-admin` já testado, com
   confirmação em 2 passos.*

7. **Fatia 7 (M) — Detecção de sobreposição entre regras.** Pode ser feita
   em paralelo com as fatias 5–6 (não depende delas). *Teste: criar 2
   regras que competem pelo mesmo CNPJ+categoria → aviso aparece ao salvar
   a 2ª, mostrando qual vence por prioridade.*

8. **Fatia 8 (M) — Simulação "o que muda se eu criar esta regra".** Depende
   da 7 só por reaproveitamento de UI, não de dado. *Teste: simular uma
   regra de teto R$ 500 contra as notas dos últimos 17 dias reais → mostra
   quantas teriam sido auto-aprovadas, com a lista.*

Cada fatia publicada sozinha, com `deploy.ps1 -Validar` antes, migration
remota antes do deploy (regra da casa), e teste manual do Guilherme entre
fatias — do jeito que o projeto inteiro já foi construído até aqui.
