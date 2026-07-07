# AutorizaNF — Estado do Projeto
### Ponto de salvamento · 07/07/2026 (Etapas 1–5 + PIN/lote + Etapas A e B no ar)

> Sistema interno da **Barbieri Transportes** para autorização de notas fiscais
> por gestores regionais via magic link no WhatsApp. A especificação completa
> (produto, regras de negócio, fluxos) está em `ESPECIFICACAO.md` — leia ela
> antes de implementar qualquer coisa nova.
>
> **Projeto independente:** não tem relação com o multacontrol nem com nenhum
> outro projeto. Não referenciar, não importar, não reutilizar recursos deles.

---

## Decisões confirmadas (04/07/2026)

1. **Nome:** AutorizaNF (definitivo).
2. **Proteção admin:** senha simples via `wrangler secret` + cookie de sessão
   (NÃO usar Cloudflare Access). A rota pública do gestor fica fora de
   qualquer proteção — só o token a protege.
3. **Divisão de UFs (Brasil inteiro em 2 metades):**
   - **Gestor Norte:** AC, AM, AP, PA, RO, RR, TO, MA, PI, CE, RN, PB, PE, AL, SE, BA, MT, MS, GO, DF
   - **Gestor Sul:** PR, SC, RS, SP, RJ, MG, ES
4. **Gestores:** cadastrados como placeholders ("Gestor Norte" /
   "Gestor Sul", telefones fictícios 5500000000001/2). Trocar pelos dados
   reais na tela de Configurações (Etapa 4) antes do uso real.

---

## Infraestrutura (Cloudflare — conta guilhermesabadiniii@gmail.com)

- **Account ID:** b253e7c212daf80b4a28660b3650d8c7
- **API (Worker):** `autorizanf-api` → https://autorizanf-api.guilhermesabadiniii.workers.dev
- **Frontend (Pages):** projeto `autorizanf` → https://autorizanf.pages.dev
- **Banco D1:** `autorizanf-db` (ID: `157c5c05-0de4-42e7-8402-170349fdb671`), binding `DB`
- **R2:** bucket `autorizanf-files`, binding `STORAGE`
- **Segredos do Worker:** `TOKEN_SECRET` (HMAC dos magic links — **já
  configurado** em 04/07/2026); `ADMIN_PASSWORD` (senha da área admin —
  futuro, Etapa 4). Nunca no código.

## Pastas

- **API:** `C:\Users\Usuario\Downloads\autorizanf\apps\api`
- **Frontend:** `C:\Users\Usuario\Downloads\autorizanf\apps\web`

## Comandos (PowerShell — um por linha, sem `&&`)

**Deploy da API:**
```powershell
cd C:\Users\Usuario\Downloads\autorizanf\apps\api
npx wrangler deploy
```

**Deploy do frontend:**
```powershell
cd C:\Users\Usuario\Downloads\autorizanf\apps\web
npm run build
npx wrangler pages deploy dist --project-name=autorizanf
```

**SQL no banco remoto:**
```powershell
cd C:\Users\Usuario\Downloads\autorizanf\apps\api
npx wrangler d1 execute autorizanf-db --remote --file=migrations\0001_init.sql
```

**Dev local:** `npm run dev` em cada pasta (web na porta 3000 — o CORS da API
aceita localhost:3000, localhost:5173 e *.autorizanf.pages.dev).

> ⚠️ **CUIDADO no deploy do frontend:** se existir `apps/web/.env.local` com
> `VITE_API_URL=http://localhost:8787` (usado em testes locais), o `vite build`
> **assa esse endereço no bundle** e o site em produção tenta falar com o
> localhost do usuário (erro "Não foi possível falar com o servidor"). SEMPRE
> apague o `.env.local` ANTES de `npm run build` + `pages deploy`, e confira que
> o bundle final contém `autorizanf-api...workers.dev` e não `localhost:8787`.
> (Isso já derrubou o login em produção uma vez — 06/07/2026.)

---

## Plano de entregas e status

- [x] **Etapa 0 — Fundação:** estrutura apps/api + apps/web, schema no D1
  (migration 0001: gestores, notas, tokens, eventos_auditoria + índices +
  seed dos 2 gestores), R2, healthcheck (`/api/health`, `/api/health/db`),
  deploy de ponta a ponta. *(concluída em 04/07/2026)*
- [x] **Etapa 1 — Upload e parse:** upload de XML NF-e/CT-e com parse da chave
  de acesso (UF → gestor sugerido), formulário manual de NFS-e, gravação
  D1/R2, tela de lista + detalhe com trilha de eventos. Parser autocontido em
  `apps/api/src/lib/parser-fiscal.ts` com 32 testes
  (`node --experimental-strip-types scripts/testa-parser.ts` na pasta apps/api).
  Testado em produção de ponta a ponta: análise, cadastro, duplicidade (409),
  download do R2 — nota de teste removida depois. *(concluída em 04/07/2026)*
- [x] **Etapa 2 — Magic link:** token aleatório de 256 bits, no banco só o
  HMAC-SHA256 (secret `TOKEN_SECRET`, já configurado no Worker); rotas públicas
  `/api/publico/:token` (resumo sem boleto, responder com uso único atômico,
  arquivo p/ NFS-e) com rate limiting básico por IP; página pública mobile
  `/a/:token` (Autorizar/Recusar em duas etapas, motivo obrigatório ≥10 chars,
  telas de expirado/substituído/já respondida); botão "Enviar por WhatsApp" no
  detalhe da nota (wa.me via `lib/notificacao.ts` — trocar pela Cloud API na
  Fase 2 mexendo só ali) + copiar link; reenvio invalida tokens anteriores;
  eventos link_gerado/link_enviado/link_aberto (IP+user-agent)/autorizada/
  recusada/reenvio. `PUBLIC_BASE_URL` em [vars] no wrangler.toml. Testado em
  produção: ciclo recusa→reenvio→autorização completo, uso único (409),
  motivo curto (400), reenvio pós-autorização bloqueado. *(concluída em
  04/07/2026)*
- [x] **Etapa 3 — Fila e auditoria:** GET `/api/notas/a-pagar` (autorizadas
  por vencimento do boleto, sem vencimento no fim, total em centavos usando
  boleto_valor com fallback no valor da nota); POST `/:id/enviar-financeiro` e
  `/:id/desfazer-financeiro` (transições atômicas via UPDATE condicionado ao
  status + eventos de auditoria); tela `/a-pagar` com semáforo
  (`web/src/lib/semaforo.ts`: vencido/crítico ≤3/alerta ≤7/atenção ≤15/em dia)
  e confirmação em dois cliques + banner de desfazer; card Financeiro no
  detalhe da nota. Timeline de auditoria e link_aberto já tinham saído nas
  etapas 1–2. Testado em produção (envio, envio duplo 400, desfazer,
  ordenação, total). *(concluída em 04/07/2026)*
  **Obs.:** o banco de produção já tem a 1ª nota REAL (J E TRUCK POSTO DE
  MOLAS, autorizada) — cadastrada pelo Guilherme testando. Não é lixo de teste.
- [ ] **Etapa 4 — Acabamento** *(em andamento)*:
  - [x] **Proteção admin:** login por senha (`POST /api/admin/login`), tabela
    `admin_sessoes` (migration 0002 — guarda só o hash da sessão, igual ao
    padrão dos tokens). **Não usa cookie** — frontend (pages.dev) e API
    (workers.dev) são domínios diferentes, e cookie cross-site é bloqueado
    por padrão no Safari/Firefox. A sessão é uma chave opaca devolvida no
    login, guardada no `localStorage` do navegador e enviada no cabeçalho
    `Authorization: Bearer` em cada pedido (`apps/web/src/lib/api.ts`).
    Sessão válida por 30 dias. Rotas `/api/gestores/*` e `/api/notas/*`
    protegidas pelo middleware `exigirAutenticacao`; `/api/publico/*`
    continua aberta (só o token do magic link protege). Tela `/login` e
    guarda de rota `RequireAuth` no frontend; botão "Sair" no Layout.
    Secrets `ADMIN_PASSWORD` e `SESSION_SECRET` já configurados no Worker.
    Testado em produção: sem sessão (401), sessão inválida (401), sessão
    válida (200), rota pública segue sem exigir login. *(concluída em
    04/07/2026)*
  - [x] **Leitura automática de PDF** (extra, não previsto na especificação
    original — pedido do usuário pra não digitar tudo na mão): além do XML,
    `/api/notas/analisar` e o cadastro de NF-e/CT-e agora também aceitam
    **PDF** — DANFE (NF-e/CT-e impressa) ou DANFSe (NFS-e nacional).
    Implementado em `apps/api/src/lib/parser-pdf.ts` usando a lib `unpdf`
    (extração de texto compatível com Cloudflare Workers). Estratégia:
    - **DANFE (NF-e/CT-e):** localiza a chave de acesso pelo texto "CHAVE DE
      ACESSO" no PDF e deriva dela (mesma lógica de `parser-fiscal.ts`) UF,
      CNPJ do emitente, tipo (mod 55/57), série e número — dado confiável,
      não é texto solto. Só valor, data de emissão, natureza da operação e
      nome do emitente vêm de busca por texto (rótulos como "VALOR TOTAL DA
      NOTA", "DATA DA EMISSÃO"). Sempre marcado como "melhor esforço" (aviso
      na tela); o **nome do emitente é editável no preview** quando a origem
      é PDF (nunca quando é XML — XML continua sempre autoritativo).
    - **DANFSe (NFS-e):** não tem chave de acesso. Usa um truque específico
      deste projeto — como a Barbieri é sempre a TOMADORA nas NFS-e
      recebidas, qualquer CNPJ do PDF que não comece com a raiz
      `07063949` (raiz do CNPJ da Barbieri, ver constante
      `CNPJ_RAIZ_BARBIERI` no arquivo) é o do PRESTADOR (emitente). Evita ter
      que localizar visualmente as seções "prestador"/"tomador" no texto
      solto do PDF. **Se a Barbieri um dia tiver outra raiz de CNPJ (nova
      empresa do grupo), essa constante precisa ser atualizada.** Resultado
      pré-preenche o formulário manual de NFS-e (que continua sempre
      editável — nunca foi autoritativo).
    - PDF sem "CHAVE DE ACESSO" nem "NFS-e" reconhecíveis no texto → erro
      amigável, cai no formulário manual em branco (mesmo fallback de hoje).
    - Testado em produção com 2 PDFs reais (um DANFE de NF-e, um DANFSe) via
      `/api/notas/analisar` — os dois extraíram corretamente chave/CNPJ/UF/
      valor/data/nome do emitente. **Cadastro completo (POST /api/notas) com
      PDF ainda não foi testado em produção — só a análise.** *(04/07/2026)*
  - [x] **Tela de configuração de gestores:** rota `PUT /api/gestores/:id`
    (valida nome/WhatsApp E.164/UFs, grava evento `config_gestor_alterada`
    com antes/depois) + tela `/configuracoes` com chips das 27 UFs, avisos de
    UF duplicada/órfã e alerta dos telefones placeholder. *(04/07/2026)*
  - [x] **Identidade visual Blue** (pedido do Guilherme — mesma cara do Blue
    Multa Control): fontes Plus Jakarta Sans (títulos) + Inter (corpo) via
    Google Fonts; paleta remapeada no `@theme` do Tailwind v4 em
    `apps/web/src/index.css` (`blue-*` → azul-marinho #1E3A5F e escala;
    `gray-*` → cinzas frios azulados) — pega todas as telas de uma vez;
    fluidez iOS (curva `cubic-bezier(.22,1,.36,1)`, fade-in ao trocar de
    rota, botões-pílula com press tátil `scale(.96)`, scrollbar fina, foco
    visível). **Logo = só o símbolo da chama Blue** (`public/blue-logo.png` e
    `favicon.png`, copiados do multacontrol — NÃO a versão com texto "Multa
    Control") no header, no login e na página do gestor. Verificado no
    navegador (login e página do gestor) e no ar. *(06/07/2026)*
  - [ ] **PENDENTE — revisão de segurança e validação e2e da Etapa 4:** o
    workflow que faria a revisão adversarial da seção 11 e a validação local
    (incluindo o **cadastro completo com PDF via POST /api/notas**, que nunca
    foi testado ponta a ponta) foi **interrompido no meio** em 06/07/2026 —
    parou logo após editar o `Layout.tsx`, sem completar a análise de
    segurança nem rodar a validação. O código ficou consistente (tsc + build
    passam, 32 testes do parser ok), mas essa revisão/validação precisa ser
    **refeita** antes de considerar a Etapa 4 100% fechada.
- [x] **Etapa 5 — Fornecedores/destinatários + Contas recorrentes** *(06/07/2026, no ar)*:
  - **Destinatários:** os "gestores" foram generalizados (migration 0003) —
    `tipo` = `manutencao` (Norte/Sul, por UF) ou `avulso` (aprovadores sem
    região, criados em Configurações). Todos aprovam pelo mesmo magic link.
    Rotas: POST/DELETE `/api/gestores` (avulsos; DELETE bloqueia manutenção e
    quem tem notas). Tela Configurações separa "Gestores de manutenção"
    (chips de UF) de "Outros aprovadores".
  - **Fornecedores** (tabela `fornecedores`, CNPJ único → `destinatario_id`):
    rotas `/api/fornecedores` (GET, POST upsert por CNPJ, DELETE). O sistema
    **aprende** — ao salvar uma nota, faz upsert CNPJ→destinatário escolhido.
    Na análise, a sugestão vem 1º do fornecedor (por CNPJ), senão da UF
    (`origem_sugestao` no retorno). Tela **Fornecedores** (menu) edita tudo.
  - **Contas recorrentes:** campos `recorrente`/`recorrencia`/`categoria` na
    nota (checkbox "recorrente — enviar lembretes" + categoria na Nova nota;
    exige vencimento do boleto). Rota `/api/notas/recorrentes` projeta o
    próximo vencimento (mensal/bimestral/trimestral/semestral/anual,
    respeitando fim de mês). Tela **Contas a pagar** (`/contas`) com semáforo,
    reusando `lib/semaforo.ts`.
  - **Validação:** backend testado local (curl) e em produção (rotas 401 sem
    sessão, banco intacto). Telas conferidas no navegador logado (ambiente
    local). Migration 0003 aplicada em produção preservando a nota real.
  - **Importação em lote** (`/importar`, acesso pela Nova nota): sobe vários
    XML/PDF de uma vez; a orquestração é toda no cliente reusando `/analisar`
    (lê cada arquivo, IA nas NFS-e) e POST `/notas` (cadastra), com
    concorrência limitada (3). Revisão em lista com destinatário editável por
    linha e status pronta/duplicada/erro; cadastro em bloco. Backend NÃO mudou.
    Testado local: injeção de XML → item "Pronta" com dados corretos e gestor
    sugerido. **Cadastro em bloco não clicado na UI (reusa rota já testada) —
    validar com arquivos reais.** ANTHROPIC_API_KEY já com crédito (04/07/2026:
    a leitura de NFS-e por IA agora funciona). *(06/07/2026, no ar)*
  - **Pendências:** (1) fluxo completo da Nova nota **com upload real** (o
    "aprende pelo CNPJ" e o checkbox recorrente ponta a ponta) foi validado no
    backend mas não clicado na UI logada — vale um teste manual. (2) Bloco 4:
    **email dos lembretes** (Resend + cron) — destinatário do email a definir.
- [x] **PIN do gestor + aprovação em fila** *(06/07/2026, no ar)*:
  - Cada gestor pode ter um **PIN de 4–6 dígitos** (coluna `pin_hash`,
    migration 0004; guardado só como HMAC-SHA256 com SESSION_SECRET). Você
    define/troca/remove em **Configurações** (seção "PIN de aprovação" em cada
    card). Rotas admin: `POST/DELETE /api/gestores/:id/pin`; `tem_pin` na lista.
  - **Página do gestor reformulada** (`/a/:token`): o link continua sendo por
    nota, mas agora **valida o link → (se tem PIN) pede o PIN → mostra a FILA**
    de todas as notas `enviada_gestor` daquele gestor → ele aprova/recusa uma a
    uma (confirmação em 2 passos, motivo na recusa). A nota do link aparece
    destacada ("aberta pelo link").
  - Rotas públicas: `GET /api/publico/:token` (diz `precisa_pin`, sem vazar a
    nota); `POST /:token/fila` {pin} (valida PIN, lista pendentes);
    `POST /:token/responder` {pin,nota_id,decisao,motivo}. **O token NÃO é mais
    consumido** — dá acesso à fila enquanto ativo; o uso único agora é por
    NOTA (status). Arquivo público por `?nota=<id>` (só do gestor do token).
  - Gestor **sem PIN**: fluxo antigo (link abre a fila direto, sem senha).
  - Rate limit público existente (30/min/IP) protege o brute force do PIN; o
    atacante ainda precisaria ter um link válido (256 bits) pra tentar.
  - Testado local ponta a ponta (curl + navegador): definir PIN, PIN errado→401,
    PIN certo→fila, autorizar (some da fila + toast), reautorizar→409.
- [x] **Envio em lote ao gestor** *(06/07/2026, no ar)*: na tela **Notas**,
  checkboxes por linha + "selecionar todas" → barra **"Enviar ao gestor"** →
  `POST /api/notas/enviar-lote` {nota_ids} marca todas como `enviada_gestor`
  (gera token novo por nota, invalida anteriores), agrupa por gestor e devolve
  **um link wa.me por gestor** (mensagem de lote em `notificacao.ts`
  `montarLinkWhatsAppLote`). Modal mostra um botão de WhatsApp por gestor. O
  gestor abre um link só e vê todas na fila (com PIN). Só notas em
  recebida/enviada_gestor/recusada são selecionáveis. Testado local ponta a
  ponta (curl + navegador): agrupou Sul(3)/Norte(2), fila do Sul com 3.
- [x] **Etapa A — Pipeline de entrada inteligente** *(07/07/2026, no ar)*:
  migration **0005** (aditiva) aplicada em produção + deploy backend/frontend.
  - **A1 — Snapshot imutável:** SHA-256 dos bytes originais calculado NO
    SERVIDOR no `POST /api/notas` + cópia **write-once** no R2 em
    `snapshots/{ano}/{nota_id}/original.{ext}` (nenhuma rota apaga/sobrescreve
    esse prefixo). Colunas `snapshot_hash`/`snapshot_r2_key`/
    `snapshot_criado_em`. Download só admin em `GET /:id/snapshot`
    (`attachment`). Nota anterior à 0005 fica com os campos nulos, sem erro.
  - **A2 — Resumo de IA:** `lib/ia-resumo.ts` (mesmo padrão do `ia-extracao.ts`,
    `claude-haiku-4-5-20251001`, tool use forçado, nunca lança). Roda em
    **background** (`ctx.waitUntil`) DEPOIS de salvar — não trava importação em
    lote. Usa a **mediana histórica** do fornecedor (3+ notas decididas) pra
    dizer se está dentro/acima do padrão. Falha da IA nunca bloqueia; fallback
    `"{Emitente} — R$ {valor}"`. Salvo em `resumo_ia`.
  - **A3 — Placa do veículo:** `lib/placa.ts` (regex formatos antigo/Mercosul,
    canônico maiúsculo sem hífen). Parser de XML agora lê itens
    (`det/prod/xProd` + `infAdProd`) e `infAdic/infCpl` (CT-e: `proPred` +
    `compl/xObs`). Regex primeiro; se não achar, a IA sugere na MESMA chamada do
    resumo (descartada se não bater o formato). `placa_ausente=1` p/ gestor de
    manutenção sem placa → badge "⚠ sem placa" na lista/importação. Admin edita
    em `PUT /:id/placa` (auditado).
  - **Bônus:** corrigido 401 nos downloads do admin (Ver documento/boleto) —
    `<a href>` numa rota protegida por Bearer não manda o header; agora é
    **fetch autenticado + blob** (`api.ts`).
  - **Pendência menor conhecida:** `medianaDoFornecedor` casa `emitente_cnpj`
    por 14 dígitos, mas NFS-e digitada à mão pode gravar CNPJ pontuado → a
    comparação com o padrão pode faltar p/ esses fornecedores (cosmético, só a
    frase da IA). Normalizar o CNPJ no cadastro resolve.
  - **Validado:** 53/53 testes do parser, `tsc` limpo (API+web), build limpo;
    em produção: migration aplicada (colunas conferidas), deploy OK, health/DB
    OK, 4 secrets presentes. Teste e2e pela UI (upload real → snapshot + resumo)
    fica pro Guilherme, que tem a senha admin.
- [x] **Etapa B — Tela de aprovação 2.0** *(07/07/2026, no ar; combinada em
  conversa, sem registro prévio na especificação original)*: reforma da
  página pública do gestor (`apps/web/src/pages/PaginaGestor.tsx`, rota
  `/a/:token`), pensada pra reduzir erro de toque no celular:
  - **Uma nota por tela** em vez de lista empilhada: a fila continua vindo
    inteira do backend, mas só a primeira é renderizada; a nota que veio do
    link do WhatsApp é reordenada pra aparecer primeiro (chip "aberta pelo
    link"). Indicador **"Nota X de Y"** acima do card (`totalFila` guardado
    no carregamento, não decresce).
  - **Teclado numérico próprio pro PIN** (`TecladoNumerico`, grid 3×4,
    botões ≥64px, mostrador de bolinhas) — substitui o `<input>` nativo, não
    abre o teclado do celular. Aceita teclado físico também (`onKeyDown`) pra
    testar no desktop.
  - **Botões Autorizar (direita) / Recusar (esquerda)** aumentados pra
    ≥64px de altura.
  - **Feedback em tela cheia + avanço automático:** ao responder, mostra um
    card cheio ✅/❌ (`CartaoResultado`) por ~1,4s e só depois remove a nota
    da fila e mostra a próxima (`setTimeout` com cleanup em `useEffect`).
  - **Faixa "⚠ Falta a placa" editável:** quando `placa_ausente`, o gestor
    pode digitar a placa ali mesmo. Nova rota pública
    `POST /api/publico/:token/placa` (`apps/api/src/routes/publico.ts`) —
    exige PIN a cada chamada (igual à `/responder`, sem sessão), só aceita
    enquanto a nota está `enviada_gestor`, normaliza com `normalizarPlaca()`
    (`lib/placa.ts`) e audita o evento `placa_editada` com
    `origem: 'gestor'` (mesmo padrão da rota admin, que audita
    `origem: 'admin'`). A rota `/fila` passou a expor `placa`/`placa_ausente`
    pra cada item.
  - Nenhuma migration nova — as colunas já existiam desde a 0005 (Etapa A).
  - Validado: `tsc --noEmit` e `npm run build` limpos nos dois apps; deploy
    feito em produção (API + Pages). **Teste manual pela UI (fluxo completo
    com PIN, avanço automático, edição de placa) ainda pendente** — fica
    pro Guilherme.
- [x] **Placa + itens/serviços na tela do gestor** *(08/07/2026, no ar,
  migration 0006, pedido do usuário junto com a Etapa B)*:
  - **Migration `0006_itens_nota.sql`:** adiciona `notas.itens_json` (JSON
    `[{descricao, valor}]`, valor em centavos ou `null`). É texto simples,
    **não** é a tabela relacional `nota_itens` que tinha ficado cogitada pra
    Etapa C4 — se um dia precisar filtrar/relatar por item, aí sim vale
    migrar pra uma tabela de verdade.
  - **Parser (`lib/parser-fiscal.ts`):** novo tipo `ItemNota` e campo
    `itens: ItemNota[]` em `DadosDocumentoFiscal`. NF-e: cada `det/prod`
    vira um item com `vProd` convertido pra centavos. CT-e: não quebra valor
    por item — o `proPred` vira um item único com o valor TOTAL do
    documento. PDF (DANFE) e NFS-e manual não têm itemização (`itens: []`),
    igual ao padrão já usado pra `itens_descricoes`.
  - **Cadastro (`POST /api/notas`):** persiste `itens_json` só quando o
    arquivo é XML; `null` caso contrário.
  - **Rota pública `/api/publico/:token/fila`:** passou a devolver `itens`
    já ordenados do MAIS CARO pro mais barato (itens sem valor ficam por
    último, na ordem em que vieram) via `itensOrdenados()`.
  - **`PaginaGestor.tsx`:** a placa agora aparece sempre que existir (não só
    quando falta, como na Etapa B); os itens/serviços aparecem no rodapé do
    card do gestor, em fonte pequena, mostrando os 3 mais caros com um botão
    "Ver mais (+N)" pra expandir o resto quando tiver muita coisa.
  - Validado: 57/57 testes do parser (`node --experimental-strip-types
    scripts/testa-parser.ts`, fixtures `gera-fixtures.mjs` atualizadas com
    `vProd`), `tsc --noEmit`/`npm run build` limpos, migration aplicada em
    produção, deploy feito (API + Pages). Teste manual pela UI ainda
    pendente (mesma pendência da Etapa B).
- [x] **Leitura por IA reforçada em DANFE e XML de NFS-e** *(08/07/2026, no
  ar — pedido do usuário: a leitura de PDF errava bastante e XML de NFS-e não
  era lido de jeito nenhum)*:
  - **`lib/ia-extracao.ts` refeito** com um helper genérico
    (`chamarIaComFerramenta`) que chama a Anthropic com `tool_choice`
    forçado — reaproveitado pelos 3 casos abaixo em vez de repetir a chamada
    HTTP três vezes.
  - **`extrairNfseTextoComIa` (NOVO):** lê o TEXTO de um XML de NFS-e
    municipal (cada prefeitura tem um schema diferente — ler por regra de
    tag fixa não escala). Antes disso, XML de NFS-e simplesmente não era
    lido — caía tudo pro formulário manual.
  - **`extrairDanfeComIa` (NOVO):** lê valor, data de emissão, natureza da
    operação e nome do emitente de um DANFE (NF-e/CT-e em PDF). A chave de
    acesso (e tudo que se deriva dela: UF, CNPJ, série, número) **nunca**
    passa por IA — continua vindo só da regra fixa (posição no texto +
    dígito verificador), que é estruturalmente confiável entre emissores.
  - **`parser-pdf.ts`:** `parseDanfeNfe` virou assíncrona; tenta achar
    valor/data/natureza/nome por rótulo de texto primeiro (rápido e grátis
    quando bate) e só chama `extrairDanfeComIa` pra completar o que faltou —
    mesmo padrão de "regra primeiro, IA de reforço" que a DANFSe já usava.
  - **`notas.ts` (`POST /api/notas/analisar`):** quando o XML enviado não bate
    a estrutura de NF-e/CT-e (`infNFe`/`infCte` não reconhecidos), tenta ler
    como NFS-e via `extrairNfseTextoComIa` antes de desistir pro formulário
    manual.
  - Validado: 57/57 testes do parser, `tsc --noEmit` limpo, deploy feito (só
    API — nenhuma migration nesta rodada). **Teste manual com PDFs/XML reais
    ainda pendente** — fica pro Guilherme.
- [x] **Resumo de IA na tela do gestor** *(07/07/2026, no ar)*: a frase curta
  gerada pela IA (Etapa A2) agora aparece **no topo do card do gestor**, em
  destaque (faixa azul-clara), antes do emitente — era o único item da Etapa B
  que tinha ficado de fora. A rota pública `/api/publico/:token/fila`
  (`publico.ts`) passou a devolver `resumo_ia` por nota; `PaginaGestor.tsx` só
  mostra quando existe (senão o emitente/valor já são grandes). Sem migration.
- [x] **PDF lido por IA (invertido pra IA-primária)** *(07/07/2026, no ar —
  decisão do Guilherme: "XML automático, PDF na IA, mantendo a chave")*: em
  `parser-pdf.ts`, a leitura de PDF deixou de ser "regex primeiro, IA de
  reforço" e passou a ser **IA primeiro, regex de emergência** (só se a IA
  estiver indisponível/falhar):
  - **DANFE:** a **chave de acesso** continua 100% por regra (44 dígitos +
    dígito verificador → tipo/CNPJ/UF/série/número); valor/data/natureza/nome
    agora vêm da IA lendo o PDF inteiro. Resolve os dois modos de falha
    antigos: PDF que vinha vazio (rótulo não batia) e — pior — com valor
    ERRADO (rótulo batia no lugar errado e a IA nunca corrigia).
  - **NFS-e:** IA primeiro; `parseDanfse` (padrão nacional) de emergência.
  - **Custo:** um DANFE agora gera **2 chamadas de IA por upload** (uma no
    `/analisar`, outra no re-parse do `POST /notas`); NFS-e continua com 1 (o
    salvar usa os campos do formulário). Haiku, barato. Dá pra cortar o 2º
    call mandando o valor/data revisados do preview pro cadastro (front+back)
    — pendente, decisão do Guilherme (trade-off: servidor passaria a confiar
    no valor vindo do navegador, que o admin revisa na tela).
  - **PDF escaneado** (sem camada de texto) ainda é recusado antes da IA —
    melhoria futura possível (o Claude lê imagem em PDF).
- [x] **Fix crítico: ArrayBuffer detached na leitura de PDF** *(07/07/2026, no
  ar)*: o `unpdf`/pdf.js **detacha** o ArrayBuffer que recebe; como a IA virou
  o caminho principal, logo após extrair o texto o mesmo buffer era convertido
  em base64 pra IA → `TypeError: Cannot perform Construct on a detached
  ArrayBuffer` → 500 em TODO upload de PDF. Corrigido dando uma **cópia**
  (`bytes.slice(0)`) pro pdf.js em `analisarPdfFiscal` e `extrairTextoPdf`,
  preservando o buffer original pro resto do fluxo (IA, SHA-256, R2). O mesmo
  bug derrubaria o cadastro de PDF (hash/R2 usam o mesmo buffer). **Validado em
  produção** ponta a ponta (upload lote → cadastro → enviar ao gestor → fila),
  logs limpos via `wrangler tail`.
- [x] **Editar/excluir/reencaminhar nota no admin** *(07/07/2026, no ar —
  pedido do Guilherme: poder corrigir/remover dado errado antes de mandar pro
  gestor)*: no detalhe da nota (`DetalheNota.tsx`), **só enquanto a nota não
  foi autorizada nem repassada ao financeiro** (o backend impõe a mesma regra):
  - **Editar dados extraídos** (a leitura de PDF/IA é melhor esforço): botão
    "✏️ Editar" no card "Dados da nota" abre um formulário com emitente,
    CNPJ, valor (R$), número, série, data de emissão, natureza e
    **destinatário** (troca de gestor). Rota `PUT /api/notas/:id` — parcial,
    valida cada campo, recalcula `placa_ausente` pelo tipo do novo gestor,
    audita `nota_editada` com antes/depois só dos campos que mudaram. A chave
    de acesso/UF não são editáveis (vêm do documento). `data_emissao` só é
    reenviada se o admin mexeu no campo (evita truncar a hora do dhEmi).
  - **Placa** continua com edição própria inline (Etapa A), separada do form.
  - **Excluir nota**: card no fim da página, confirmação em 2 passos. Rota
    `DELETE /api/notas/:id` — apaga registro + eventos + tokens (nessa ordem,
    por causa da FK do D1) e os arquivos do R2 (documento, boleto e snapshot);
    deixa breadcrumb de auditoria `nota_excluida` com `nota_id` NULL. Bloqueada
    depois de autorizada/paga.
  - Frontend via React Query (`useEditarNota`/`useExcluirNota` em
    `hooks/queries.ts`); o cache da nota/listas/fila é atualizado sozinho.
  - Validado: `tsc --noEmit` + `npm run build` limpos, deploy feito (API +
    Pages), API saudável. **Teste manual pela UI ainda pendente** (editar um
    campo, trocar destinatário, excluir uma nota de teste).
- [x] **Etapa C1 — Aprovar com ressalva** *(07/07/2026, no ar, migration 0007)*:
  o gestor pode autorizar deixando uma observação. Na tela do gestor, abaixo dos
  botões, link discreto "Autorizar com observação" → campo de texto → confirma.
  - **Decisão de schema:** em vez do status `autorizada_com_ressalva` (bateria
    no CHECK de notas.status e exigiria recriar a tabela no D1), o status
    continua `autorizada` (conta normal na fila/financeiro) e a observação vai
    na coluna nova **`notas.ressalva`** (migration 0007). `ressalva != null` é o
    que marca "autorizada com ressalva".
  - Rota `POST /api/publico/:token/responder` aceita `ressalva` na autorização;
    grava em `notas.ressalva` e no detalhe do evento de auditoria `autorizada`.
  - No admin (`DetalheNota`): badge "com ressalva" no cabeçalho + faixa âmbar
    com a observação. **Por texto** por enquanto — a opção de ÁUDIO fica pra
    Etapa C2 (voz/Whisper). **Pendente:** histórico de ressalvas na página do
    fornecedor (precisa de uma tela de detalhe do fornecedor, que não existe —
    juntar com o score de fornecedor da Etapa D).
- [x] **Etapa C3 — Alerta de recusa anterior** *(07/07/2026, no ar)*: avisa
  quando chega uma nota parecida a uma já recusada. Regra (`lib/alertas.ts`,
  `buscarRecusaSemelhante`): mesmo CNPJ emitente **E** (mesmo número **ou** valor
  dentro de ±5%) de uma nota com status `recusada`.
  - Na tela do gestor: faixa **laranja** no topo do card com a data e o motivo
    da recusa anterior.
  - No admin: mesmo alerta na revisão da **importação em lote** e na **Nova
    nota** (preview e formulário manual) — `/api/notas/analisar` devolve
    `alerta_recusa`.
  - Índice `idx_notas_emitente_cnpj` (da migration 0005) sustenta a busca.
- [x] **Etapa C2 — Recusa (e ressalva) por voz** *(07/07/2026, no ar)*: o
  gestor pode GRAVAR o motivo da recusa ou a observação da ressalva em vez de
  digitar. Workers AI habilitado na conta (binding `[ai] binding = "AI"` no
  wrangler.toml — o deploy aceitou; modelo `@cf/openai/whisper-large-v3-turbo`
  com `language: 'pt'`; custo por uso, tem franquia diária gratuita).
  - **Fluxo:** RECUSAR (ou "Autorizar com observação") → duas opções grandes
    "🎤 Gravar" (destaque) e "⌨️ Escrever" → grava (máx. 90s, bolinha vermelha
    pulsando + cronômetro grande + botão gigante "⏹ Parar e revisar") → o áudio
    ORIGINAL sobe pro R2 (`recusas/{nota_id}/audio-{sufixo}.{ext}`, sufixo
    aleatório: regravar não sobrescreve) → Whisper transcreve → a transcrição
    aparece EM FONTE GRANDE com "Confirmar" / "🎤 Gravar de novo" / "⌨️ Prefiro
    escrever" (que pré-preenche o texto com a transcrição pra corrigir).
  - **Nunca beco sem saída:** navegador sem MediaRecorder, microfone negado,
    upload/transcrição falhou → cai automaticamente pro campo de texto (toast).
    iOS Safari: detecção via `MediaRecorder.isTypeSupported` (webm → mp4 → ogg).
  - **Backend:** rota pública `POST /api/publico/:token/audio` (multipart
    audio + nota_id + pin; ≤5 MB; exige nota do gestor + `enviada_gestor`;
    salva no R2 e transcreve). A decisão em si continua SÓ no `/responder`,
    que agora aceita `audio_key` (validado com prefixo `recusas/{nota_id}/` —
    não dá pra apontar áudio de outra nota) e grava
    `detalhes.audio_r2_key` no evento de auditoria (prova), junto do texto
    confirmado (motivo/ressalva).
  - **Pendências:** teste REAL no iPhone e no Android (MediaRecorder/mp4 —
    nunca testado em aparelho de verdade); admin ainda não tem player pra
    OUVIR o áudio referenciado na auditoria (só a transcrição aparece).
- [x] **UF da NFS-e (IA + CEP→UF) e placa Mercosul com hífen** *(07/07/2026,
  no ar — feedback do Guilherme com nota real da Thermo Dalla/Chapecó)*:
  - **Bug 1 — UF da NFS-e nunca era gravada:** a ferramenta da IA não pedia UF
    e o cadastro de NFS-e nem tinha o campo. Corrigido de ponta a ponta: a IA
    agora extrai `uf_emitente` E `cep_emitente` do prestador
    (`lib/ia-extracao.ts`); UF só vale se for uma das 27 siglas
    (`UFS_VALIDAS` exportado de `parser-fiscal.ts`); se a IA não afirmar a UF
    mas houver CEP, deriva pela **faixa dos Correios** (`lib/cep.ts`,
    `ufPorCep` — determinístico, ex.: 89803 → SC; o "verificador de CEP" que o
    Guilherme pediu). A UF flui: análise → formulário manual da Nova nota
    (select novo "UF do prestador") → cadastro (`uf_emitente` validado no
    `POST /notas`) → e o lote repassa também. Bônus: NFS-e com UF agora ganha
    sugestão de gestor por UF quando não há histórico do fornecedor.
  - **Bug 2 — placa Mercosul com hífen passava batida** ("RLP-7i69" na
    descrição do serviço): o regex só aceitava hífen no formato antigo.
    Agora `lib/placa.ts` aceita `RLP-7I69` e `RLP7I69` (espaço continua
    proibido — "JUN 2026" viraria placa).
  - **UF editável no admin:** o form de edição do detalhe ganhou select de UF
    (`PUT /api/notas/:id` aceita `uf_emitente` validado) — dá pra corrigir
    notas antigas sem UF na mão.
  - 69/69 testes (`testa-parser.ts` cobre RLP-7i69 e as faixas de CEP),
    tsc/build limpos, deploy API + Pages.
- [x] **Placa da NFS-e extraída NA HORA (não mais só em background)**
  *(07/07/2026, no ar — feedback do Guilherme com a nota 2528 de São Borja,
  descrição "INSPECAO TECNICA: RYY1B48; SXB6D81")*. Diagnóstico com o script
  novo `scripts/le-pdf.mjs` (extrai o texto de um PDF igual ao servidor e
  mostra o que a regex de placa acha): a regex JÁ achava as placas — o
  problema era o FLUXO: pra NFS-e a extração rodava só em background,
  segundos DEPOIS de salvar, invisível no formulário e no detalhe recém-salvo.
  - **Cadastro de NFS-e (PDF) extrai o texto sincronamente** (`extrairTextoPdf`
    no `POST /notas`) → placa por regex entra JÁ no INSERT; o campo `bytesPdf`
    do background morreu (o texto vai resolvido no contexto).
  - **A IA da NFS-e também devolve `placa`** (campo novo em FERRAMENTA_NFSE,
    lendo o PDF INTEIRO — cobre grafias que a regex não pega: "PLACA:",
    "RYY-1B48", colada etc.; validada com `normalizarPlaca`, IA só sugere).
    Prompt lembra que a Barbieri é transportadora e a descrição costuma citar
    placa. Ordem: regex no texto > sugestão da IA.
  - **Formulário da Nova nota ganhou o campo "Placa do veículo"** (prefill da
    análise, editável); preview de NF-e/CT-e mostra a placa extraída; o lote
    repassa `dados.placa`. `POST /notas` aceita `placa` pra NFS-e (revalidada;
    a regex do servidor tem prioridade), origem 'ia'.
  - **Limitação conhecida:** nota com DUAS+ placas (como a 2528) guarda só a
    PRIMEIRA — o modelo é 1 placa por nota. Se precisar de várias, é evolução
    de schema (conversar antes).
- [ ] **Depois:** repositório GitHub + CI/CD (ainda não criado — só git local).

---

## Jeito de trabalhar (preferências do usuário)

- Respostas em **português informal**, explicando em linguagem simples
  (usuário não é programador).
- Comandos sempre em **PowerShell** (sem `&&`, sem sintaxe bash).
- Arquivos completos em vez de diffs ao mostrar código.
- Nunca editar arquivo sem ler o conteúdo atual antes.
- Diagnosticar a causa de erros antes de alterar arquivos.
- Trabalhar **incremental**: uma etapa por vez, cada uma testável, mostrando
  como testar.
- Dinheiro sempre em **centavos** (integer). Interface em pt-BR, estética
  iOS-like (cantos arredondados, tipografia clara, espaçamento generoso).
- Página do gestor: **mobile-first** (aberta via WhatsApp no celular).
