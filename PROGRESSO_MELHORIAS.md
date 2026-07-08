# AutorizaNF — Progresso das Melhorias
### (prompt "Correções, Integridade, Guia de Pagamento e Expansão" · iniciado em 08/07/2026)

> Trabalhado em etapas com gate de aprovação do usuário no fim de cada uma.
> Regras do projeto valem sempre: SQL com bind, dinheiro em centavos, hash pra
> segredos, auditoria imutável, IA nunca trava o fluxo, migrations numeradas.
> **Verificado no código:** o frontend usa `fetch` próprio (`apps/web/src/lib/api.ts`),
> NÃO axios; não existe `tenant_id` (projeto single-tenant) — o prompt original
> supunha os dois, e os padrões REAIS do projeto foram mantidos.

| Etapa | Nome | Status |
|-------|------|--------|
| 0 | Correções e segurança | ✅ concluída (08/07/2026, no ar — teste manual do gate pendente) |
| 1 | Integridade e dedupe (NF + fornecedor/filiais) | ✅ concluída (08/07/2026, no ar — falta o usuário excluir 4 duplicatas antigas e rodar a migration **0012**) |
| 2 | Guia de Pagamento Blue (PDF) | ✅ concluída (08/07/2026, no ar — teste manual do gate pendente) |
| 3 | Central de Avisos (sininho) | ✅ concluída (08/07/2026, no ar — teste manual do gate pendente) |
| 4 | Admin total + Configurações ampliadas | ✅ concluída (08/07/2026, no ar — inclui cabeçalho responsivo; teste manual do gate pendente) |
| 5 | Código de estoque digital | ✅ concluída (08/07/2026, no ar — teste manual do gate pendente) |
| 6 | UX: fluidez, estado persistente, reatividade | ✅ concluída (08/07/2026, no ar — teste manual do gate pendente) |

---

## Etapa 0 — Correções e segurança ✅ (08/07/2026)

- **0.1 Mensagem de lote sem PIN indevido:** `montarMensagemLote`/`montarLinkWhatsAppLote`
  (`lib/notificacao.ts`) ganharam o parâmetro `temPin`; o `enviar-lote`
  (`routes/notas.ts`) lê `gestores.pin_hash IS NOT NULL` e só menciona PIN pra
  quem tem.
- **0.2 Erro de conexão ≠ link inválido:** `PaginaGestor.tsx` ganhou a fase
  `erro_conexao` — 404/410 continuam "Link inválido"; falha de rede/timeout/5xx
  mostra "Sem conexão" com botão grande **Tentar de novo** que refaz a chamada
  sem recarregar a página.
- **0.3 Bloqueio persistido de PIN e senha:** tabela `tentativas_login`
  (migration 0008) + `lib/bloqueio.ts` — 5 erros seguidos bloqueiam por 15 min;
  acerto zera. PIN bloqueia por **gestor** (chave `pin:<gestor_id>` — impede
  força bruta paralela por vários links); admin bloqueia por **IP** (chave
  `admin:<ip>` — o login não tem usuário/e-mail, é senha única). Bloqueios vão
  pra auditoria (`pin_bloqueado` na nota do link; `admin_bloqueado` com nota
  NULL). Mensagem não revela tentativas restantes. O rate limit em memória
  continua como 1ª barreira.
- **0.4 PDF escaneado vai pra IA:** `parser-pdf.ts` não recusa mais PDF sem
  camada de texto — `extrairEscaneadoComIa` (`lib/ia-extracao.ts`) lê a IMAGEM.
  Se a IA enxergar uma chave de acesso cujo **DV confere**, tipo/CNPJ/UF/série/
  número derivam da chave (regra fixa); senão cai no caminho NFS-e. Falha da
  IA → formulário manual, como sempre. Resposta do parse ganhou o indicador
  `origem: 'xml' | 'texto' | 'ocr_ia' | 'manual'` (também gravado na auditoria
  do upload). ⚠️ Em escaneado a chave veio de transcrição da IA (conferida por
  DV) — os avisos na tela mandam revisar tudo.
- **0.5 Cron de limpeza:** `[triggers] crons = ["0 3 * * *"]` no wrangler.toml +
  handler `scheduled` no `index.ts` chamando `lib/limpeza.ts`. Apaga: sessões
  admin vencidas há 7+ dias; tokens não-ativos de notas FINALIZADAS vencidos há
  30+ dias — **preservando sempre o token mais recente da nota e o mais recente
  anterior à decisão**, porque a tela Desempenho (lib/sla.ts) deriva o tempo de
  resposta de `tokens.criado_em` (apagar tudo quebraria o SLA — por isso a
  regra é mais conservadora que a do prompt); contadores de tentativas
  resolvidos; cache de análises com 2+ dias. Loga as contagens no console do
  Worker. Auditoria nunca é tocada.
- **0.6 Normalização de CNPJ:** util central `lib/cnpj.ts`
  (`normalizarCnpj` = forma canônica sem DV, pra buscas/comparações;
  `normalizarCnpjValido` = com dígito verificador, pra entrada manual). Aplicado
  em: cadastro NFS-e manual, `PUT /api/notas/:id`, `POST /api/fornecedores`,
  sugestão/memorização de fornecedor, mediana histórica e `lib/alertas.ts`.
  Suporta o **CNPJ alfanumérico** (padrão novo da Receita desde 07/2026) — DV
  por ASCII-48, que pra dígitos é a regra clássica. Migration **0009** de
  correção dos dados: o SELECT de detecção em produção voltou **vazio** (zero
  CNPJs pontuados), então a 0009 foi aplicada como no-op (0 linhas alteradas)
  só pra constar no controle. ⚠️ Efeito colateral consciente: fornecedor antigo
  com CNPJ de DV inválido não pode mais ser REeditado sem corrigir o CNPJ.
- **0.7 Chamada dupla de IA no DANFE — confirmada e corrigida:** o `/analisar`
  e o re-parse do `POST /notas` chamavam a IA separadamente. O re-parse existe
  porque o servidor NÃO confia em dados do navegador — então em vez de aceitar
  o JSON do preview, a análise fica em **cache no servidor** (tabela
  `analises_cache`, chave = SHA-256 do arquivo, validade 24h, limpa no cron):
  mesmo arquivo → uma chamada de IA só, e o dado continua 100% do servidor.
- **0.8 Controle de migrations:** tabela `_migrations` (criada na 0008, com
  baseline 0001..0008) + script `apps/api/scripts/migrar.ps1`.

**Migrations aplicadas em produção:** 0008 (aditiva) e 0009 (no-op confirmado
por SELECT antes — zero linhas). Deploy API + Pages feito; health/DB ok.

### Como usar o migrar.ps1
```powershell
cd C:\Users\Usuario\Downloads\autorizanf\apps\api
.\scripts\migrar.ps1          # banco remoto (produção)
.\scripts\migrar.ps1 -Local   # banco local do wrangler dev
```
Ele lista `migrations/*.sql`, consulta `_migrations` e aplica só as pendentes,
registrando cada uma. Detalhe: envia o SQL via `--command` (endpoint /query) —
o `--file` (endpoint /import) recusa o token OAuth desta conta (erro 10000).

### Validação feita
69/69 testes do parser, 36/36 das métricas, 18/18 do novo `testa-cnpj.ts`;
`tsc --noEmit` limpo (API e web); build do frontend ok (bundle aponta pra
workers.dev, sem localhost); produção: health ok, DB ok (4 gestores), rota
pública responde. **Checklist de teste manual do gate está com o usuário.**

---

## Etapa 1 — Integridade e dedupe ✅ (08/07/2026)

- **1.1 Unicidade de nota:** NF-e/CT-e já eram únicas pela chave (UNIQUE da
  0001). Pra nota SEM chave (NFS-e/manual): identidade = **CNPJ + número +
  série** (série vazia = igual, via `COALESCE`). Três camadas:
  - **Preview (`/analisar`):** devolve `duplicada` + **`nota_existente`**
    (id, número, emitente, status, quem decidiu e quando) — pra NF-e/CT-e
    (chave) E pra NFS-e (composto). Antes só a chave era checada.
  - **Cadastro (`POST /notas`):** bloqueia com **409 estruturado**
    (`nota_existente` no corpo); o catch de UNIQUE (corrida) também devolve
    estruturado. A **edição** (`PUT /notas/:id`) captura colisão da
    constraint e explica ("Já existe outra nota com este CNPJ + número +
    série") com a nota existente.
  - **Constraint no banco:** migration **0012** (`idx_notas_unicas_sem_chave`,
    índice UNIQUE parcial; era 0011 e foi renumerada pra 0012 na Etapa 2, pra
    não travar a fila de migrations) — criada mas **AINDA NÃO aplicada em
    produção**: a detecção achou **4 pares duplicados reais** (METAORA 20643
    e THERMO DALLA 41/43/44, ver gate). Depois de excluir um lado de cada par
    pela tela da nota, rodar `.\scripts\migrar.ps1` que ela entra. O bloqueio
    por código já está no ar e segura duplicata nova enquanto isso.
  - **Frontend:** Nova nota mostra a caixa "Esta nota já está no sistema —
    NF X · Fornecedor · status" com botão **Abrir nota existente** (no
    preview, no formulário manual e no erro do salvar); Importar em lote
    mostra o status da existente + link "Abrir nota existente" (inclusive
    quando o 409 vem na hora de cadastrar).
- **1.2 Fornecedores com filiais:** migration **0010** (aplicada): coluna
  **gerada** `fornecedores.cnpj_raiz` (substr(cnpj,1,8), VIRTUAL — sempre
  consistente, sem código de manutenção) + índice. CNPJ completo repetido no
  "Adicionar fornecedor" agora é **bloqueado** (`somente_criar: true` →
  409 + `fornecedor_existente`; a edição da lista e o "aprende pelo CNPJ"
  continuam upsert). Tela Fornecedores: **agrupamento por raiz** (cabeçalho
  do grupo + unidades aninhadas com selo Matriz/Filial NNNN), **busca** que
  casa o grupo inteiro, dica "🏢 Possível filial de X" ao digitar CNPJ com
  raiz conhecida, e caixa de conflito com "Ver na lista". Na análise de nota:
  `possivel_filial` na resposta (banner na Nova nota e no lote) e sugestão de
  destinatário herdada de outra unidade do grupo (`origem_sugestao:
  'filial'`), entre o histórico do CNPJ e a regra de UF.
- **Validação:** e2e local completo (wrangler dev + D1 local): duplicata de
  NFS-e 409 estruturado ✓, colisão via edição (constraint 0011) ✓,
  `somente_criar` 409 ✓, `cnpj_raiz` ✓, `possivel_filial` positivo/negativo ✓,
  CNPJ pontuado normalizado no cadastro ✓; UI verificada no navegador logado
  (agrupamento, dica de filial, conflito, busca casando o grupo). O
  `migrar.ps1` aplicou as 11 migrations num banco zerado (ganhou o modo
  "instalação nova"). tsc/build limpos; deploy API + Pages feito.

---

## Etapa 2 — Guia de Pagamento Blue (PDF) ✅ (08/07/2026)

- **Dependência nova (única da etapa): `pdf-lib`** — gera PDF dentro do
  Cloudflare Workers (sem navegador). O `unpdf` que já existia só LÊ PDF.
- **2.1 Dados de pagamento no fornecedor** (migration **0011**, aplicada):
  colunas opcionais em `fornecedores` — Pix (`pix_tipo` cnpj/cpf/email/
  telefone/aleatoria + `pix_chave`) e conta (`banco_nome/agencia/conta/
  tipo_conta/favorecido_nome/favorecido_doc`). Validação LEVE central em
  `lib/pagamento.ts` (chave tem que bater com o tipo; conta exige
  banco+agência+conta). No upsert os campos ausentes **preservam** o que já
  está salvo (COALESCE) — trocar destinatário não apaga o Pix. ⚠️ Limitação
  consciente: ainda não dá pra LIMPAR um campo de pagamento pela tela (só
  sobrescrever) — se precisar, pedir. Tela Fornecedores: botão
  **💳 Pagamento** por fornecedor (✓ verde quando tem dados) expande o form.
- **2.2 Geração da guia:** na tela **Notas**, a barra de seleção ganhou
  **"🧾 Gerar guia de pagamento"**. Pode ser gerada **ANTES de o gestor
  autorizar** (decisão do usuário em 08/07/2026: ele deixa a guia pronta pra
  quando a autorização sair e faz o controle do pagamento manualmente — SEM
  marcação/aviso no PDF); só nota **RECUSADA** fica de fora. Exige mesmo CNPJ
  em toda a seleção (senão o botão desabilita e a barra explica; "Enviar ao
  gestor" segue só pra pendentes). Modal (`components/ModalGuia.tsx`): único input é o
  **vencimento** (sugere hoje+7); mostra os dados de pagamento do cadastro
  ou abre o preenchimento manual (com "salvar no cadastro") quando não há —
  o backend devolve `precisa_pagamento: true` nesse caso. Sucesso → botão
  **Baixar GP-AAAA-NNNN.pdf**.
- **PDF** (`lib/guia-pdf.ts`, puro/testável): A4 com identidade Blue — navy
  `#0B2A4A` no cabeçalho com a chama (base64 em `lib/logo-blue.ts`), filete
  azul-claro `#2AB7E0`, caixa LARANJA `#FF7A00` do vencimento, caixa navy do
  total, tabela zebrada com header azul `#1565C0`, **valor por extenso**
  (`lib/extenso.ts`, 30 testes — regras do "e" e do "de reais"), bloco "Dados
  para pagamento" (Pix em destaque), rodapé com data/hora de Brasília +
  número + paginação (pagina sozinho quando tem muitas notas). Emoji/caractere
  fora do Latin-1 é limpado (Helvetica não tem) — nunca quebra a geração.
- **Backend** (`routes/guias.ts`, protegida por sessão): `POST /api/guias`
  valida mesmo-CNPJ/status, resolve pagamento (manual do modal > cadastro),
  numera **GP-AAAA-NNNN** (sequência por ano, UNIQUE + retry), salva o PDF no
  R2 (`guias/{ano}/{id}/`), grava `guias_pagamento` + `guia_notas` e marca as
  guias ativas das mesmas notas como **'substituida'** (nunca apaga; evento
  `guia_gerada` por nota com a lista do que substituiu). Valor por nota =
  `boleto_valor ?? valor` (mesma regra da fila a pagar).
  `GET /api/guias/:id/pdf` serve o arquivo. O detalhe da nota devolve
  `guias[]` → card "Guia de pagamento" com selo ativa/substituída + download.
- **Migrations:** por causa das 4 duplicatas pendentes, a unicidade foi
  **renumerada 0011→0012** e a guia entrou como **0011** (aplicada em
  produção). A 0012 continua sendo a única pendente, esperando a limpeza.
- **Validação:** 30/30 extenso + 22/22 do PDF (gera e RELÊ o texto com o
  unpdf) + 69 parser + 18 CNPJ; tsc/build limpos; e2e local completo (curl):
  sem pagamento → `precisa_pagamento`; manual+salvar → GP-0001; download ok;
  regeração → GP-0002 substituindo a 0001; detalhe da nota com as duas; e
  pela UI no navegador logado: seleção → botão → modal com dados do cadastro
  → GP-0003 gerada com aviso de substituição; chip 💳 ✓ na tela Fornecedores.
  Deploy API + Pages; produção saudável (rota 401 sem sessão).

---

## Etapa 3 — Central de Avisos (sininho) ✅ (08/07/2026)

- **Migration 0013** (`avisos`, aplicada em produção direto por `--command`
  porque a 0012/unicidade trava a fila esperando o Guilherme limpar as 4
  duplicatas): tipo (`duplicata|filial|nome_parecido|divergencia`),
  severidade (`info|atencao`), título, descrição, `payload` (JSON com ids +
  comparação lado a lado), `chave` (dedupe), `lido`, `status`
  (`aberto|resolvido|ignorado`). Resolver/ignorar **arquiva** (nunca apaga).
- **`lib/avisos.ts`:** `criarAviso` (dedupe por tipo+chave enquanto houver um
  ABERTO igual; **nunca lança** — aviso jamais trava o fluxo) +
  `nomesParecidos` (similaridade por distância de edição ≥85% sobre o nome
  canônico sem sufixo societário/acento — pega "THERMO DALLA"×"THERMO DALA",
  ignora "AUTO PEÇAS SILVA"×"AUTO PEÇAS SOUZA") + `acharNomeParecido`.
- **Geradores (no backend, no momento do evento):**
  - **duplicata** — nos 409 do `POST /notas` (chave, CNPJ+nº+série e a
    corrida do UNIQUE). Comparação inclui o **valor** (pega o caso METAORA de
    mesmo número com valor diferente — por isso `valor` entrou no
    `NotaExistenteResumo`).
  - **filial** — cadastro de nota com CNPJ novo cuja raiz já existe (background).
  - **nome_parecido** — no `POST /api/fornecedores` e no cadastro de nota,
    quando o nome é quase igual ao de outro grupo (raiz diferente).
  - **divergencia** — NFS-e digitada à mão com CNPJ novo que não bate com
    nenhum fornecedor (nem raiz, nem nome parecido) — "confira o CNPJ".
  - Detecção de filial/divergência usa o estado de ANTES do
    `memorizarFornecedor` (que cria o fornecedor do CNPJ) e roda em
    `ctx.waitUntil` — não atrasa a resposta nem a importação em lote.
- **Rotas** (`routes/avisos.ts`, sessão): `GET /api/avisos[?arquivados=1]`,
  `GET /api/avisos/contador`, `POST /marcar-lidos`, `POST /:id/resolver`,
  `POST /:id/ignorar`.
- **Frontend:** **sininho no topo** (`Layout.tsx`, `SininhoAvisos`) com badge
  de não-lidos (React Query, polling 60s + refetch ao focar a janela, chave
  `avisosContador`). Tela **`/avisos`** (`pages/Avisos.tsx`): cards por tipo,
  botão **Comparar** (tabela lado a lado destacando em âmbar os campos que
  diferem), links contextuais "Abrir nota"/"Ver fornecedores", **Resolver**/
  **Ignorar** e toggle "Mostrar arquivados". Abrir a tela marca os abertos
  como lidos (zera o badge).
- **Validação:** 12/12 do `testa-avisos.ts` (similaridade), suíte cheia
  187 testes; e2e local (curl) disparou e conferiu os **4 tipos** + contador +
  marcar-lidos + resolver + arquivados + **dedupe** (2ª duplicata não empilha);
  UI no navegador logado (sino com badge, lista, Comparar com destaque âmbar
  na filial, Resolver removendo o card). Sem erros no console. Deploy API +
  Pages; produção ok (rota 401 sem sessão).

---

## Etapa 4 — Admin total + Configurações ampliadas ✅ (08/07/2026)

- **Cabeçalho responsivo** (pedido do Guilherme — o menu com 9 itens espremia
  e "A pagar"/"Nova nota" quebravam em 2 linhas): `Layout.tsx` reescrito com
  links num array, `whitespace-nowrap` nas pílulas e header em `max-w-6xl`.
  No **desktop (lg+)** a barra completa aparece; **abaixo de lg** vira sino +
  "＋" (nova nota) + **hambúrguer** que abre um painel com todos os links e
  Sair (fecha ao trocar de rota). O sino fica sempre visível.
- **4.1 Nome do gestor editável:** o `nome` já era salvo pelo `PUT
  /api/gestores/:id`, mas o **título do card em Configurações estava
  hardcoded** ("Gestor Norte"/"Gestor Sul") e ignorava o nome — corrigido pra
  mostrar o nome real (a região vira só um chip). O roteamento continua por
  UF (não pelo rótulo). **Ativar/desativar gestor:** rota nova `POST
  /api/gestores/:id/ativo` + botão no card (manutenção e avulso). Inativo sai
  da sugestão automática (`ativo=1` nas queries) e da lista de destino, sem
  apagar nada — jeito de "aposentar" um gestor de manutenção (que não pode ser
  excluído). Auditado (`gestor_ativo_alterado`).
- **4.2 Configurações ampliadas:** migration **0014** (`configuracoes`
  chave/valor JSON) + `lib/configuracoes.ts` (lê com PADRÃO pra chave ausente;
  nunca lança) + `routes/configuracoes.ts` (`GET`/`PUT` parcial, sessão,
  auditado). Seções novas na tela:
  - **Guias:** `guia_prefixo` (default GP — usado no número GP-AAAA-NNNN via
    `proximoNumero`, sequência por prefixo+ano) e `guia_vencimento_dias`
    (default 7 — o `ModalGuia` preenche o vencimento com hoje+N).
  - **Avisos:** liga/desliga cada um dos 4 tipos — `criarAviso` checa
    `avisoTipoAtivo` e não gera os desligados (não apaga os já criados).
  - Fornecedores (aprovador padrão, pagamento) e estoque (Etapa 5) seguem nas
    suas próprias telas — não foram duplicados aqui.
- **4.3 Override de aprovador no lote:** `POST /api/notas/enviar-lote` aceita
  `override_gestor_id` — manda TODAS as selecionadas pra esse aprovador só
  neste envio: troca o `gestor_id` DA NOTA (é a fila dele que mostra) e
  recalcula `placa_ausente`, mas **não toca no aprovador padrão do
  fornecedor** (a rota nem mexe em `fornecedores`). Auditoria do `link_enviado`
  guarda `override: true` + `gestor_padrao`. Na tela Notas, a barra de seleção
  ganhou um select **"Destinatário de cada nota" / "Enviar tudo para: X"**
  (só aprovadores ativos) com aviso explicando que o padrão não muda. A nota
  passa a mostrar o gestor real (o `gestor_id` atualizado).
- **Migrations:** 0014 entra depois da 0012 (unicidade, ainda bloqueada pelas
  4 duplicatas) — aplicada em produção direto por `--command`, como a 0013.
- **Validação (4 + cabeçalho):** e2e local (curl): GET/PUT configurações
  (prefixo BLUE + venc 10 + desligar aviso), guia numerada **BLUE-2026-0001**
  substituindo a GP anterior, override no lote (nota do Sul → Norte, gestor da
  nota trocado, auditoria `override=true, gestor_padrao='Gestor Sul'`), aviso
  divergencia desligado NÃO gera (CNPJ inédito). UI no navegador: desktop
  1440px = 9 itens numa linha; 628px = hambúrguer com painel completo + sino
  visível; Configurações mostrando as seções novas, prefixo/vencimento salvos
  e o NOME real do gestor no card.

---

## Etapa 5 — Código de estoque digital ✅ (08/07/2026)

> Contexto: os aprovadores de estoque (Thales/Vinicius) escreviam o código do
> item À MÃO na nota impressa. Agora digitam na tela de aprovação e o PDF sai
> com os códigos impressos numa página extra.

- **Migration 0015** (aplicada em produção por `--command`):
  `fornecedores.estoque` (flag: TODAS as notas do fornecedor pedem código),
  `notas.estoque` (flag por nota) e `notas.codigos_itens` (JSON
  `{itens: [...], geral, por, em}` preenchido na aprovação).
- **Como liga:** botão **📦 Estoque** no fornecedor (tela Fornecedores),
  checkbox **"📦 Pedir códigos de estoque"** na barra do envio em lote
  (só LIGA — nunca desliga a flag), e toggle **📦 Pedir códigos** no detalhe
  da nota (enquanto editável). A fila do gestor calcula
  `pede_estoque = nota OU fornecedor`.
- **Página do gestor:** nota com a flag mostra um campo **Código** grande
  (mobile, fonte mono) por item — TODOS os itens aparecem (sem "ver mais");
  nota sem itens ganha UM campo de código geral. Tudo **opcional** (aprova
  preenchendo só alguns ou nenhum). Os códigos viajam no `/responder` da
  autorização, casados pelo **índice ORIGINAL** do item (a fila ordena por
  valor, mas cada item leva `indice` — o alinhamento nunca embaralha).
  Validação no servidor: `[A-Za-z0-9 ._/-]{1,40}`.
- **PDF com códigos** (`lib/estoque-pdf.ts`): o `GET /api/notas/:id/arquivo`
  detecta `codigos_itens` + documento PDF e devolve o original com uma
  **página extra anexada no final** (nada sobreposto no DANFE): cabeçalho
  navy "CÓDIGOS DE ESTOQUE — NF X · Fornecedor", tabela #/item/código (item
  sem código = "—"), rodapé "preenchidos por {gestor} em {data} (Brasília)".
  Falha no anexo → serve o original. Documento XML não ganha anexo (não é PDF).
- **Admin:** card **📦 Códigos de estoque** no detalhe da nota (leitura, com
  quem preencheu e quando, itens alinhados); auditoria: o evento `autorizada`
  ganha `detalhes.codigos_estoque` com o JSON completo.
- **Validação:** 10/10 do `testa-estoque-pdf.ts` (anexa a uma página real e
  RELÊ: original preservado, 2 páginas, códigos/traço/rodapé); e2e local:
  nota XML com 2 itens → lote com estoque → fila `pede_estoque=true` com
  índices → autorizar com códigos → detalhe com
  `{itens:["FILTRO-AR-889","4512"], por:"Gestor Sul"}`; e **pela UI**: nota
  sem itens → campo geral renderizado na página do gestor → digitei
  "PNEU-775" → autorizei → gravado como `geral`. tsc/build limpos; deploy
  API+Pages; produção ok (migrations 0014/0015 registradas).

---

## Etapa 6 — UX: estado persistente, reatividade e visual ✅ (08/07/2026)

- **Bônus pedido na conversa:** o botão **"📄 Ver a nota (PDF)"** na página do
  gestor agora aparece pra QUALQUER nota cujo documento guardado é PDF
  (DANFE de NF-e/CT-e incluído — antes era só NFS-e). O gestor de estoque
  confere a nota antes de digitar os códigos. Documento XML não abre (XML cru
  no celular não ajuda; os itens já aparecem estruturados no card).
- **6.1 Estado persistente (Zustand, dependência nova):**
  `stores/telas.ts` com `persist` em **sessionStorage** — reload acidental
  mantém, fechar o navegador limpa. Persistem: filtros + busca + **seleção**
  da tela Notas, busca de Fornecedores e o toggle "arquivados" de Avisos.
  Botão **"✕ Limpar filtros"** na tela Notas. Detalhe importante: o efeito
  que zera a seleção ao trocar filtro compara os **valores** dos filtros
  (não a identidade do objeto) — remontar a tela com estado restaurado não
  mata a seleção (o StrictMode do React pegou esse bug no teste).
- **6.2 Reatividade:** o app já era 100% React Query com invalidação nas
  mutations (desde antes); ajustado ao pedido do prompt: `staleTime` 5min →
  **30s** e `refetchOnWindowFocus: true` (main.tsx). A revisita continua
  instantânea (placeholderData mostra o cache enquanto o fresco chega).
- **6.3 Dados conectados:** **modal de confirmação do envio em lote**
  (`components/ModalConfirmarEnvio.tsx`) — lista cada nota com fornecedor,
  nº NF, valor, 🚚 placa, 📦 estoque e o **destino** (com "override — padrão
  era X" quando o admin redirecionou). O cabeçalho do detalhe da nota ganhou
  chips de 🚚 placa, 📦 pede códigos e → gestor. `NotaResumo` passou a expor
  `estoque` (backend `paraResumo`). Página do gestor já mostrava placa/itens.
- **6.4 Visual:** **`components/SelectBonito.tsx`** — select customizado
  (gatilho-pílula + popover `rounded-2xl` com sombra, blur e animação;
  teclado ↑/↓/Enter/Esc; fecha no clique fora) no lugar do popup QUADRADO do
  sistema. Aplicado nos 3 filtros da tela Notas e no seletor de override
  (os selects de formulário continuam nativos — lá o popup do sistema não
  incomoda). Modais já animavam (`animate-sheet-in`); skeletons e pílulas já
  eram padrão do app.
- **Validação:** tsc/build limpos; UI verificada no navegador logado:
  popover do filtro com 16px de raio + sombra; filtro "Autorizada" +
  1 selecionada → foi pra "A pagar" e voltou → **tudo restaurado**; modal de
  confirmação mostrando "MECANICA SAO JORGE · R$ 95,00 · NF 322 → Gestor
  Sul"; console sem erros. Deploy API + Pages.

> **PLANO DAS 7 ETAPAS COMPLETO.** Pendências que ficaram com o usuário:
> (1) excluir as 4 duplicatas e rodar `.\scripts\migrar.ps1` (ativa a 0012);
> (2) testes manuais dos gates 0–6 (checklists acima).

---

## Fase futura (documentado, NÃO implementar agora)

1. **Ingestão automática de XML — Distribuição DFe (SEFAZ):** web service
   nacional `NFeDistribuicaoDFe` entrega todo XML de NF-e emitido contra o
   CNPJ da empresa. Requisitos: certificado e-CNPJ A1 (a empresa já possui),
   consulta por NSU com controle de sequência e um **proxy intermediário** pra
   conexão mTLS com a SEFAZ (Cloudflare Workers não faz mTLS com certificado
   de cliente — mesma limitação já mapeada pra API do Banco do Brasil).
   Ao chegar o XML: parse automático, dedupe pela chave (Etapa 1 garante) e
   entrada direta na fila.
2. **WhatsApp Cloud API (Meta):** substituir o wa.me manual; a arquitetura já
   está isolada em `lib/notificacao.ts` — troca só ali.
3. **Lembretes de contas recorrentes:** e-mail via Resend + cron (a tela
   Contas hoje só mostra, não avisa). Destinatário do e-mail a definir.
