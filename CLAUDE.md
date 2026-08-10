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
- [x] **Etapa D1 — SLA por gestor** *(07/07/2026, no ar)*: tela **Desempenho**
  (`/desempenho`, `apps/web/src/pages/DesempenhoGestores.tsx`) com o tempo de
  resposta de cada gestor (média/mediana/min/max, % acima de 48h) e as notas
  paradas AGORA, com filtro **30 / 90 dias / tudo** e destaque pra quem passa
  de 48h. **Sem migration:** os tempos são derivados de `notas.respondida_em`
  (decisão) e do token que estava valendo quando o gestor respondeu
  (`tokens.criado_em` mais recente ≤ `respondida_em`) — não precisou de coluna
  nova. Cálculo puro e testável em `apps/api/src/lib/sla.ts`; rota
  `GET /api/notas/sla?dias=30|90|tudo` (registrada antes de `/:id`). Item no
  menu (ícone de barras em telas estreitas, igual ao de Configurações).
- [x] **Etapa D2 — Score de fornecedor** *(07/07/2026, no ar)*: nota de
  **confiabilidade 0–100** por CNPJ (100 = melhor), calculada em
  `apps/api/src/lib/score-fornecedor.ts` (puro/testável) e exposta no
  `GET /api/fornecedores` (uma consulta agrega as notas decididas por CNPJ; o
  cálculo é em memória). Começa em 100 e desconta: **recusa** taxa×50,
  **ressalva** taxa×20, **reincidência** (nota que repete algo já recusado,
  mesma regra de similaridade do C3) −10 por caso, cap −20, e **outliers de
  valor** (>2× ou <½ da mediana do próprio fornecedor) taxa×20. Precisa de
  **3+ notas decididas**, senão vem `null` (selo "sem histórico"). Na tela
  **Fornecedores**, chip colorido por faixa (confiável/atenção/risco) que
  expande o detalhamento das penalidades. **Sem migration.**
- [x] **Player de áudio no admin** *(07/07/2026, no ar)*: a recusa/ressalva por
  voz (C2) já salvava o áudio no R2, mas o admin só via a transcrição. Agora,
  no **histórico** do detalhe da nota (`DetalheNota.tsx`), os eventos com
  `detalhes.audio_r2_key` mostram a transcrição + botão **"🔊 Ouvir gravação"**
  que toca o áudio original. Rota admin `GET /api/notas/:id/audio?key=<chave>`
  (`notas.ts`) serve o áudio do R2, validando que a chave começa com
  `recusas/{id}/` (não dá pra pedir arquivo arbitrário). O `<audio>` não manda
  o header de sessão, então o áudio é buscado via fetch autenticado + blob
  (`urlBlobProtegido`/`caminhoAudio` em `api.ts`), mesmo padrão dos downloads.
  **Sem migration.**
  - **Validação das 3 acima:** 69/69 testes do parser + 36/36 do novo
    `scripts/testa-metricas.ts` (SLA + score), `tsc` limpo (API+web), build
    limpo (bundle aponta pra workers.dev, sem localhost); em produção: deploy
    API+Pages OK, health/DB OK (4 gestores, banco intacto), rotas novas
    respondem 401 sem sessão (existem e protegidas). **Teste e2e pela UI logada
    (ver a tela Desempenho com dados, o chip de score, ouvir um áudio) fica pro
    Guilherme, que tem a senha admin.**
- [x] **Melhorias — Etapa 0 (correções e segurança)** *(08/07/2026, no ar —
  plano completo de 7 etapas em `PROGRESSO_MELHORIAS.md`, com gate de
  aprovação do usuário entre etapas)*: migrations **0008** (tabelas
  `_migrations`, `tentativas_login`, `analises_cache`) e **0009** (normalização
  de CNPJ — no-op, produção já estava limpa) aplicadas. Resumo:
  mensagem de lote só menciona PIN pra gestor que tem PIN; página do gestor
  distingue "link inválido" (404) de "sem conexão" (rede/5xx, com botão
  Tentar de novo); **bloqueio persistido no D1** de PIN (por gestor) e senha
  admin (por IP) — 5 erros → 15 min, auditado (`lib/bloqueio.ts`); **PDF
  escaneado agora vai pra IA** (lê a imagem; chave de acesso só vale se o DV
  conferir) com indicador `origem` na análise/auditoria; **cron diário 03:00
  UTC** de limpeza (`lib/limpeza.ts` — preserva os tokens que o SLA usa);
  util central de CNPJ (`lib/cnpj.ts`, aceita o CNPJ alfanumérico de 07/2026)
  aplicado em todas as entradas; **cache por SHA-256** (`analises_cache`)
  corta a 2ª chamada de IA do DANFE sem confiar no navegador;
  `scripts/migrar.ps1` aplica só migrations pendentes (via `--command` — o
  `--file`/import recusa o token OAuth desta conta, erro 10000). Validado:
  69+36+18 testes, tsc/build limpos, deploy API+Pages, health ok. **Teste
  manual do gate 0 pendente com o Guilherme** (ver PROGRESSO_MELHORIAS.md).
- [x] **Melhorias — Etapa 1 (integridade e dedupe)** *(08/07/2026, no ar)*:
  unicidade de nota em 3 camadas — aviso no preview, 409 **estruturado** no
  cadastro/edição (com `nota_existente` pro botão "Abrir nota existente" na
  Nova nota e no lote) e constraint no banco (migration **0012** — era 0011,
  renumerada na Etapa 2 pra não travar a fila —, índice UNIQUE parcial
  `emitente_cnpj+numero+COALESCE(serie,'')` p/ nota sem chave
  — **NÃO aplicada em produção ainda**: havia 4 pares duplicados reais
  esperando o Guilherme excluir um lado de cada; depois é só rodar
  `.\scripts\migrar.ps1`). Fornecedores com **filiais**: migration **0010**
  (aplicada) cria `fornecedores.cnpj_raiz` (coluna GERADA virtual + índice);
  tela agrupa por raiz (Matriz/Filial NNNN), ganhou busca de grupo e bloqueio
  de CNPJ repetido no Adicionar (`somente_criar` → 409 +
  `fornecedor_existente`); análise devolve `possivel_filial` e sugere
  destinatário de outra unidade do grupo (`origem_sugestao: 'filial'`).
  `migrar.ps1` agora instala banco zerado do zero (testado: 11 migrations).
  Validação e2e local (wrangler dev + curl + navegador logado) + deploy.
- [x] **Melhorias — Etapa 2 (Guia de Pagamento Blue em PDF)** *(08/07/2026,
  no ar)*: dependência nova **`pdf-lib`** (gera PDF no Worker). Migration
  **0011** (aplicada): dados de pagamento OPCIONAIS no fornecedor (Pix +
  conta, validação leve em `lib/pagamento.ts`, upsert preserva campos
  ausentes) + tabelas `guias_pagamento`/`guia_notas`. Na tela **Notas**, a
  seleção ganhou **"🧾 Gerar guia de pagamento"** — pode ser gerada **antes
  da autorização do gestor** (decisão do Guilherme 08/07: ele controla o
  pagamento manualmente; sem marcação no PDF), só nota RECUSADA fica de fora;
  exige mesmo CNPJ na seleção (senão explica). Modal
  (`ModalGuia.tsx`): vencimento (hoje+7 sugerido), dados do cadastro ou
  preenchimento manual (com "salvar no cadastro"; backend sinaliza
  `precisa_pagamento`). PDF Blue em `lib/guia-pdf.ts` (navy/laranja, chama em
  `lib/logo-blue.ts` base64, valor por extenso em `lib/extenso.ts` com 30
  testes, multi-página, caracteres fora do Latin-1 limpados) — numerado
  **GP-AAAA-NNNN** (sequência anual, UNIQUE+retry), salvo no R2
  (`guias/{ano}/{id}/`). Regerar marca a anterior como **'substituida'**
  (nunca apaga) e audita `guia_gerada` por nota. Detalhe da nota: card com
  selo ativa/substituída + baixar; Fornecedores: botão 💳 Pagamento com form.
  Rotas: `POST /api/guias`, `GET /api/guias/:id/pdf` (sessão). Validado:
  30+22 testes novos, e2e local via curl E pela UI logada (GP-0001→0003 com
  substituição), deploy API+Pages, produção ok. **Teste manual do gate 2
  pendente** (PROGRESSO_MELHORIAS.md). ⚠️ Limitação: limpar (zerar) um campo
  de pagamento pela tela ainda não dá — só sobrescrever.
- [x] **Melhorias — Etapa 3 (Central de Avisos / sininho)** *(08/07/2026, no
  ar)*: migration **0013** (`avisos`, aplicada em produção por `--command` —
  a 0012/unicidade ainda trava a fila esperando o Guilherme limpar as 4
  duplicatas). Sininho no topo (`Layout.tsx`) com badge de não-lidos (polling
  60s) → tela **/avisos** (`pages/Avisos.tsx`) com **Comparar** lado a lado
  (destaca em âmbar os campos que diferem), Resolver/Ignorar (arquiva, nunca
  apaga) e "Mostrar arquivados". 4 geradores no backend, sempre em background
  e sem travar o fluxo (`lib/avisos.ts`, `criarAviso` com dedupe por
  tipo+chave): **duplicata** (409 do cadastro, comparação inclui o valor —
  pega o caso METAORA), **filial** (CNPJ novo, raiz conhecida), **nome_parecido**
  (similaridade por distância de edição ≥85%, no cadastro de fornecedor e de
  nota) e **divergencia** (NFS-e manual com CNPJ que não bate com nada).
  Rotas `GET /api/avisos[/contador]`, `POST /marcar-lidos|/:id/resolver|/:id/ignorar`.
  Validado: 12 testes novos (`testa-avisos.ts`) + suíte 187, e2e local (curl:
  4 tipos + contador + dedupe) e navegador logado; deploy API+Pages, produção
  ok. **Teste manual do gate 3 pendente.**
- [x] **Melhorias — Etapa 4 (Admin total + Configurações + cabeçalho responsivo)**
  *(08/07/2026)*: **cabeçalho responsivo** (`Layout.tsx`) — barra completa no
  desktop (lg+), hambúrguer + sino + "＋" no mobile (o menu tava espremido com
  9 itens). **4.1:** título do card de gestor em Configurações estava hardcoded
  ("Gestor Norte/Sul") ignorando o nome editável — corrigido; **ativar/desativar
  gestor** (rota `POST /api/gestores/:id/ativo`, some da sugestão/lista sem
  apagar). **4.2:** migration **0014** (`configuracoes` chave/valor) +
  `lib/configuracoes.ts` + `routes/configuracoes.ts`; tela ganhou seções
  **Guias** (prefixo do número + vencimento padrão) e **Avisos** (liga/desliga
  cada tipo — `criarAviso` respeita). **4.3:** override de aprovador no
  `enviar-lote` (`override_gestor_id`) — manda o lote pra um aprovador só neste
  envio (troca o gestor_id da nota, auditado, SEM mexer no padrão do
  fornecedor); select na barra de seleção da tela Notas. Migration 0014 aplicada
  em produção por `--command` (a 0012/unicidade segue bloqueada pelas 4
  duplicatas). Validado e2e local (curl + navegador: BLUE-2026-0001, override
  auditado, aviso desligado não gera, header 1 linha no desktop / hambúrguer no
  mobile) e **no ar** (deploy API+Pages 08/07). Teste manual do gate 4 pendente.
- [x] **Melhorias — Etapa 5 (código de estoque digital)** *(08/07/2026, no
  ar, migration **0015** por `--command`)*: o gestor DIGITA os códigos dos
  itens na aprovação (antes eram escritos à mão na nota impressa) e o PDF
  baixado sai com uma **página extra** com a tabela de códigos
  (`lib/estoque-pdf.ts` — original intacto, anexo no final, rodapé com quem/
  quando; só pra documento PDF). Flag liga por **fornecedor** (botão 📦 na
  tela Fornecedores — todas as notas dele), por **lote** (checkbox no envio —
  só liga, nunca desliga) ou por **nota** (toggle 📦 no detalhe). A fila
  pública devolve `pede_estoque` (nota OU fornecedor) e cada item leva o
  `indice` ORIGINAL — os códigos voltam pelo índice, imunes à ordenação por
  valor. `/responder` valida `[A-Za-z0-9 ._/-]{1,40}` e grava
  `notas.codigos_itens` (`{itens[], geral, por, em}`) + auditoria no evento
  `autorizada`. Nota SEM itens ganha um campo de código único (geral). Admin:
  card 📦 no detalhe (leitura). Validado: 10 testes novos
  (`testa-estoque-pdf.ts`), e2e local por curl (2 itens por índice) E pela UI
  (código geral "PNEU-775" digitado na página do gestor). Teste manual do
  gate 5 pendente.
- [x] **Melhorias — Etapa 6 (UX: estado persistente, reatividade, visual)**
  *(08/07/2026, no ar — FECHA o plano de 7 etapas do PROGRESSO_MELHORIAS.md)*:
  dependência nova **`zustand`** (web). **6.1:** `stores/telas.ts` (persist em
  sessionStorage) guarda filtros+busca+seleção de Notas, busca de Fornecedores
  e o toggle de Avisos — sair e voltar restaura tudo; reload mantém; fechar o
  navegador limpa. Botão "✕ Limpar filtros". O zera-seleção compara VALORES
  dos filtros (StrictMode pegou o bug do guard por ref). **6.2:** staleTime
  30s + refetchOnWindowFocus ligado (main.tsx) — revisita segue instantânea
  pelo placeholderData. **6.3:** modal de confirmação do envio em lote
  (`ModalConfirmarEnvio.tsx`: fornecedor, NF, valor, placa, 📦, destino com
  aviso de override) + chips 🚚/📦/→gestor no cabeçalho do detalhe;
  `NotaResumo` expõe `estoque`. **6.4:** `SelectBonito.tsx` (popover
  arredondado c/ teclado) nos filtros e no override da tela Notas — o popup
  quadrado do sistema era a reclamação original. **Bônus (pedido do
  Guilherme):** "📄 Ver a nota" na página do gestor agora aparece pra
  qualquer documento PDF (DANFE incluído; antes só NFS-e) — `tem_pdf` vem de
  `arquivo_r2_key.endsWith('.pdf')`. Validado no navegador (persistência,
  popover, modal) + tsc/build; deploy API+Pages. **Testes manuais dos gates
  0–6 e a limpeza das 4 duplicatas (migration 0012) seguem com o Guilherme.**
- [x] **Manutenção — testes, avisos órfãos e npm test** *(08/07/2026, no ar —
  4 correções de higiene, SEM migration nova, produção não tocada além do
  deploy da API)*:
  - **Suíte de avisos voltou a rodar:** `lib/avisos.ts` importava
    `./configuracoes` sem extensão e o runner
    `node --experimental-strip-types scripts/testa-avisos.ts` estourava
    `ERR_MODULE_NOT_FOUND` (o Node com strip-types não reescreve o caminho; o
    deploy passava porque o esbuild do wrangler resolve). Corrigido pro padrão
    que o `guia-pdf.ts` já usava (`import ... from './configuracoes.ts'` COM
    extensão). Agora `testa-avisos` roda: **12/12**.
  - **Avisos órfãos ao excluir nota:** o `DELETE /api/notas/:id`
    (`routes/notas.ts`) agora arquiva os avisos da Central que apontavam pra
    ela — `UPDATE avisos SET status='ignorado', lido=1` em qualquer aviso
    `aberto` cujo payload tenha `nota_id` OU `nota_existente_id` = a nota
    excluída (`json_extract`). Roda FORA do batch de exclusão, com try/catch
    próprio (regra de ouro: erro aqui só loga, a nota já saiu — não trava a
    exclusão). Cobre os dois lados: avisos de filial/nome_parecido/divergência
    (`nota_id`) e de duplicata (`nota_existente_id`). Assim não sobra sino com
    botão "Abrir nota" quebrado.
  - **`npm test` na API:** novo `scripts/testa-tudo.mjs` roda as **7 suítes**
    em sequência (parser, metricas, avisos, cnpj, estoque-pdf, extenso, guia),
    cada uma em processo próprio, e sai com código 1 se QUALQUER uma falhar.
    Registrado como `"test"` no `package.json`. Silencia só o aviso cosmético
    `MODULE_TYPELESS_PACKAGE_JSON` pra deixar o resumo legível.
  - **`guia-exemplo.pdf` fora do caminho:** o `testa-guia.ts` gravava o PDF de
    inspeção na raiz do `apps/api` (sobrava como untracked no git). Agora grava
    na pasta temporária do sistema (`os.tmpdir()`, imprime o caminho) e o
    arquivo antigo foi removido. Criado `apps/api/.gitignore`
    (`guia-exemplo.pdf` + `.wrangler/`) como cinto de segurança.
  - **Validado:** `npm test` = 7/7 suítes (197 verificações) todas passando;
    `tsc --noEmit` limpo em API e web; `npm run build` do web limpo, sem
    `.env.local`, bundle aponta pra workers.dev (sem `localhost:8787`);
    **e2e local** da exclusão (wrangler dev + curl): DELETE sem sessão → 401,
    login → DELETE com Bearer → nota some e os 2 avisos que a referenciavam
    (por `nota_id` e por `nota_existente_id`) foram de `aberto` pra `ignorado`,
    enquanto um aviso de controle (outra nota) ficou intacto; deploy só da API
    (web não mudou), health/DB 200 em produção (4 gestores, banco intacto).
    **Sem pendências** — só nota: rodar um script de teste sozinho ainda mostra
    o warning `MODULE_TYPELESS_PACKAGE_JSON` (o `npm test` já o silencia).
- [x] **Correções de segurança/integridade da auditoria de 08/07** *(08/07/2026,
  no ar — itens 1-3 do plano combinado após verificação adversarial da
  `ANALISE_AutorizaNF_2026-07-08.md`; SEM migration nova)*:
  - **Envio ao gestor virou transição atômica** (era o furo mais sério — NÃO
    estava na análise; achado na verificação): `enviar-whatsapp` agora roda o
    UPDATE guardado (`WHERE status IN ('recebida','enviada_gestor','recusada')`)
    ANTES de gerar token e devolve 409 se não casou; `enviar-lote` foi
    reestruturado em **duas fases** (fase 1: só os UPDATEs de status guardados,
    em batch, lendo `meta.changes` por nota; fase 2: token/eventos/contagem SÓ
    pra quem transicionou — quem foi decidido na corrida vai pros `ignorados`).
    Antes, reenviar no instante em que o gestor aprovava REVERTIA a autorização
    (a nota sumia da fila a pagar). De brinde, o reenvio de recusada agora zera
    `motivo_recusa`/`respondida_em` (item 2.8 da análise).
  - **Token 'consumido' legado não abre mais a fila:** `situacaoDoToken`
    (`publico.ts`) só trata `ativo` como ativo — 'consumido' (da era pré-fila,
    uso único) e status inesperados caem em 'expirada'. Antes, um link velho já
    usado E vencido continuava dando acesso à fila (produção tinha 1 token
    assim). Se alguém reclamar de "link expirado" num link antigo, é isso —
    reenviar gera link novo.
  - **Trocar destinatário no PUT `/api/notas/:id` mata o link antigo:** o token
    resolvia o gestor ATUAL da nota, então o link na mão do gestor A passava a
    abrir a fila INTEIRA do gestor B (e sem PIN, aprovar as notas dele). Agora a
    troca invalida os tokens ativos, volta a nota de `enviada_gestor` pra
    `recebida` (o admin reenvia pro novo destino) e audita `link_invalidado`.
    O UPDATE da edição também ganhou guarda de status (`AND status = ?` com
    `changes` → 409 "a nota mudou enquanto você editava") — sem isso o revert
    podia descartar uma autorização concorrente.
  - **Documento não sai mais sem PIN** (item nº 1 da análise): a rota pública
    `GET /:token/arquivo` exigia só o token. Agora, pra gestor COM PIN, exige um
    **passe** assinado (HMAC com SESSION_SECRET, validade 2h, preso ao
    gestor_id) que a `/fila` devolve (`acesso_arquivos`) SÓ depois do PIN
    conferido; o front anexa `?acesso=` na URL do "📄 Ver a nota"
    (`urlArquivoPublico`). Gestor sem PIN: comportamento de antes. Validade 2h
    (não menos) pra cobrir uma sessão longa de revisão de lote — o passe não se
    renova sozinho; se expirar no meio, recarregar a página e redigitar o PIN.
  - **Validado:** revisão adversarial em 2 rodadas de workflow (a 2ª achou e
    corrigiu 2 problemas da 1ª versão: passe de 30 min curto demais e o TOCTOU
    do próprio revert no PUT); teste unitário isolado do passe (10/10:
    round-trip, expiração, adulteração, gestor cruzado, malformados); `tsc`
    limpo (API+web); `npm test` 7/7 suítes; **e2e local** (wrangler dev + curl):
    envio→fila (devolve `acesso_arquivos`)→autorizar→reenvio barrado (400
    single, `ignorados` no lote), token marcado 'consumido' → 'expirada'/409,
    PUT troca gestor → status `recebida` + link antigo 409 + `link_invalidado`
    na trilha, PIN errado 401, `/arquivo` sem passe 404 / passe válido 200 /
    adulterado 404 / de outro gestor 404; deploy API + Pages, health/DB 200 em
    produção (4 gestores), bundle sem localhost.
  - **Pendências conhecidas (aceitas, classificadas MELHORIA na revisão):**
    status e token do envio único ficam em batches separados (falha de infra
    entre os dois deixa nota `enviada_gestor` sem token — recuperável com
    reenvio); o passe viaja na query string da URL do arquivo (log que capture
    a URL inteira entrega documento por até 2h — só pra quem já tem o link).
  - **Próximos da fila (da análise verificada, ainda NÃO feitos):** DV de
    chave inválido só avisa (não bloqueia); áudio público sem allowlist de
    MIME/nosniff e sem teto de uso; regra ±5% diverge entre C3 e score.
    *(Spinner/timeout, guia × exclusão, quick wins e a limpeza das
    duplicatas + 0012 saíram nas rodadas seguintes, abaixo.)*
- [x] **Correções da auditoria — rodada 2 (UX do gestor + guia + quick wins)**
  *(08/07/2026, no ar; SEM migration)*:
  - **Spinner eterno do gestor SEM PIN:** se o carregamento da fila falhasse
    (rede móvel), a página ficava presa no spinner pra sempre — o "Tentar de
    novo" só cobria a validação do link. Agora falha da fila sem PIN cai na
    tela "Sem conexão" com o botão (`PaginaGestor.tsx`, catch do `abrirFila`).
  - **Timeout nas requisições públicas** (`api.ts`, `requisitar` ganhou 3º
    parâmetro opcional `timeoutMs` via `AbortSignal.timeout`, com fallback se o
    navegador não tiver): status/fila/placa 20s, responder 30s, áudio 90s
    (upload 5 MB + Whisper). Fetch pendurado agora vira o erro de rede que os
    fluxos já tratam — acabou o "Enviando…"/"Entendendo o áudio…" eterno.
    Rotas ADMIN seguem sem timeout (upload de 10 MB em conexão lenta).
  - **PIN errado limpa o mostrador** (`setPin('')` no 401) — antes o gestor
    tinha que apagar os 4-6 dígitos um a um no ⌫.
  - **Excluir nota vinculada a guia de pagamento ATIVA agora é bloqueado**
    (400 com o número da guia): a guia congela `valor_total` e o PDF; excluir
    a nota deixava os dois mentindo (o comentário antigo do DELETE assumia que
    "nota em guia é sempre autorizada", o que era falso — guia pode ser gerada
    antes da aprovação). Guia `substituida` não bloqueia. Testado e2e local
    (gera guia → DELETE 400 → substitui → DELETE 200).
  - **Quick wins:** `GET /api/health/db` devolve mensagem genérica e loga o
    detalhe (não vaza mais erro interno do D1 em rota pública); contraste dos
    rótulos `text-gray-400` → `text-gray-500` em TODAS as telas (88
    ocorrências; ~2,2:1 → ~4,8:1, WCAG AA; `placeholder:` ficou como estava);
    header/menu mobile do `Layout.tsx` de `max-w-6xl` → `max-w-5xl` (alinhado
    com o `main`).
  - **Validado:** tsc limpo (API+web), 7/7 suítes, e2e local do bloqueio de
    guia, deploy API+Pages, health/DB 200, bundle sem localhost.
- [x] **Duplicatas limpas + migration 0012 APLICADA em produção** *(08/07/2026,
  autorizado pelo Guilherme na conversa)*: excluídos os 4 lados duplicados
  direto no D1 remoto, replicando a rota DELETE (breadcrumb `nota_excluida`
  com `user_agent='limpeza-duplicatas'` → eventos → tokens → guia_notas →
  nota → avisos arquivados → objetos do R2, incluindo 1 snapshot). Critério:
  manter o lado autorizado (METAORA 20643 ficou `6013cf69`, THERMO 43 ficou
  `0a8f267a` — que está na guia ativa); entre não-autorizados, manter o da
  fila do gestor (THERMO 44 ficou `73e378f2`) ou o com snapshot (THERMO 41
  ficou `451c12a0`). Produção: 12 notas, 0 pares duplicados, 4 breadcrumbs.
  Depois `.\scripts\migrar.ps1` aplicou a **0012** — índice UNIQUE
  `idx_notas_unicas_sem_chave` confirmado no sqlite_master. **A fila de
  migrations está zerada** (15/15 aplicadas); a proteção contra duplicata de
  NFS-e agora tem a camada do banco (fecha a janela de corrida do
  `buscarDuplicata`). Lembrete que segue valendo: NFS-e SEM número não é
  coberta pelo índice (`numero IS NOT NULL` no WHERE) — e produção tem 1 assim.
- [x] **Melhoria de layout, fluidez e rapidez** *(09/07/2026, no ar — pedido do
  Guilherme "melhora incrível em layout, fluidez e rapidez"; SÓ frontend,
  nenhuma mudança na API)*:
  - **Rapidez — code splitting por rota:** `App.tsx` passou todas as páginas +
    o `Layout` pra `React.lazy` dentro de um `<Suspense>` (spinner central).
    Antes, o bundle era 1 arquivo de ~482 KB (135 KB gz) — a página PÚBLICA do
    gestor no celular baixava o app admin inteiro. Agora: vendor React num
    chunk próprio de ~232 KB / 74 KB gz (cacheável entre deploys via
    `manualChunks` em `vite.config.ts`, forma de FUNÇÃO — o rolldown do Vite 8
    não aceita objeto), `index` de ~70 KB / 20 KB gz, e cada tela vira um
    arquivo de 1–7 KB gz baixado só quando aberta (`PaginaGestor` isolada em
    ~6,5 KB gz). `main.tsx` trata `vite:preloadError` (deploy troca os nomes
    dos chunks → quem está com o app aberto recarrega sozinho em vez de tela
    branca). Fontes do Google reduzidas de 10 → 7 pesos (`index.html`).
  - **Layout — design system unificado:** a análise apontou "dois cards
    ligeiramente diferentes convivendo" e 3 cópias de `inputClasses`. Agora há
    UM card (`.card` em `index.css`, raio 24px, borda hairline, sombra em
    camadas) — os ~26 usos de `rounded-3xl bg-white shadow-[…]` viraram `.card`
    (sed em massa); UM input (`.campo`, raio 16px) — as strings duplicadas em
    NovaNota/Configuracoes/ModalGuia agora são só `'campo'` (os usos que
    concatenam utilitários por cima seguem funcionando). Skeleton ganhou
    shimmer (`::after` deslizante).
  - **Fluidez:** `prefers-reduced-motion` (mata animações/press pra quem pede
    menos movimento no aparelho); `::selection` na cor da marca; PIN do gestor
    com **4 bolinhas dinâmicas** (a 5ª/6ª só aparecem ao digitar — antes eram 6
    fixas e confundia quem tem PIN de 4); cartão de resultado 1,4s → **2s**
    (tempo de ler); **todos** os botões secundários da página do gestor
    (Voltar ×5, Autorizar com observação, Prefiro escrever) agora ≥44px de
    toque — o 1º passe pegou só 1 dos 5 "Voltar"; a revisão adversarial pegou
    os outros 4 e completei.
  - **Validado:** `tsc` limpo, `npm run build` limpo (bundle aponta pra
    workers.dev, sem localhost, chunks separados conferidos); **ao vivo no
    navegador** (preview local): login lazy, lista, nova nota e o **fluxo
    completo do gestor com PIN** (4 bolinhas, teclado próprio, fila, recusa por
    texto, cartão 2s, avanço automático, "Tudo respondido"), `.card` com raio
    24px confirmado por inspeção, href do "Ver a nota" com `acesso=`, alturas
    44/64px, console SEM erros; deploy Pages, site 200 com os chunks novos no
    HTML. **Pendência:** 2 das 3 lentes da revisão adversarial (corretude do
    lazy/chunks e regressões de CSS) ainda estavam rodando no fecho — teste
    manual pela UI logada + no celular fica pro Guilherme.
- [x] **Fase 1 — Perfil do fornecedor com política + tela de detalhe**
  *(09/07/2026, no ar — 1ª fase do plano "contas a pagar guiado por padrões";
  as Fases 2 (delegação/SLA), 3 (notas mais ricas) e 4 (motor de regras)
  aguardam o aval do Guilherme, uma por vez)*:
  - **Migration 0016** (aditiva): `fornecedores` ganhou `apelido`,
    `observacoes`, `estado` (ativo/inativo/bloqueado), `categoria_padrao`,
    `prazo_pagamento_dias` (1–365), `forma_pagamento`
    (boleto/pix/transferencia) e `placa_obrigatoria` (0/1); tabela nova
    **`categorias`** (lista EDITÁVEL, nomes em minúsculas, UNIQUE NOCASE) com
    seeds: manutenção, combustível, estoque, recapagem + as 5 antigas das
    recorrentes (energia, aluguel, seguro, gnre, outros). Acentos nos seeds
    via `char()` (o migrar.ps1 manda o SQL como argumento de linha de comando
    no Windows — acento literal podia corromper).
  - **Migration 0017**: recria `avisos` COPIANDO todos os dados (mesmo padrão
    da 0003) só pra estender o CHECK de `tipo` com `fornecedor_bloqueado` —
    o SQLite não altera CHECK; `avisos` não é alvo de FK nenhuma.
  - **Categoria via tabela:** `POST /api/notas` valida a categoria contra a
    tabela `categorias` (case-insensitive VIA JS `toLowerCase()` — o NOCASE
    do SQLite NÃO iguala Ç/ç acentuado, pegadinha já corrigida 2×) e grava o
    nome canônico. Rotas `GET/POST/DELETE /api/categorias` (DELETE bloqueado
    se nota/fornecedor usa; tudo auditado). Tela Configurações ganhou a seção
    "Categorias de nota" (chips com ✕ + adicionar).
  - **Política agindo na análise e no cadastro** (`/analisar` + `POST /notas`):
    categoria padrão do fornecedor classifica a nota sozinha (editável);
    **vencimento sugerido** com prioridade (1) EXPLÍCITO do documento —
    `cobr/dup/dVenc` da NF-e (parser novo, usa a 1ª duplicata) ou vencimento
    escrito na NFS-e (campo novo na ferramenta de IA, instrução rígida de
    NUNCA calcular) — ou (2) `data_emissao + prazo` do fornecedor; sem nada,
    fica manual. `/analisar` devolve `categoria_sugerida`,
    `vencimento_sugerido`, `vencimento_origem` ('documento'/'fornecedor') e
    `fornecedor_bloqueado`; o front pré-preenche com etiqueta da origem.
    O `POST /notas` também preenche `boleto_vencimento` com o dVenc do XML
    quando o admin não informou (server-side, não confia no navegador).
  - **Placa obrigatória por fornecedor:** `placa_ausente` agora dispara com
    `gestor manutenção OU fornecedores.placa_obrigatoria=1` — nos 4 pontos:
    POST /notas, PUT /:id (edição), PUT /:id/placa e no override do
    enviar-lote (que ganhou LEFT JOIN fornecedores). Override por nota fica
    pra Fase 3, como combinado.
  - **Estado bloqueado:** análise devolve aviso claro (faixa vermelha na Nova
    nota e na importação em lote) e o cadastro gera aviso
    `fornecedor_bloqueado` na Central (não IMPEDE salvar — é aviso alto).
    Tipo novo respeita o liga/desliga de Configurações.
  - **PUT /api/fornecedores/:id** (novo): edição PARCIAL com semântica de
    LIMPAR — campo enviado `null` ZERA, ausente preserva (fecha a limitação
    antiga dos dados de pagamento, que só sobrescreviam). Pagamento validado
    em bloco (mescla o que veio + o que está salvo → `validarPagamento`).
    Auditado (`fornecedor_editado`, antes/depois só do que mudou).
  - **POST /api/fornecedores/merge** (novo): funde 2 cadastros duplicados —
    OPÇÃO A combinada com o Guilherme: só mesmo CNPJ (grafia) ou mesma RAIZ
    (matriz/filial); vencedor herda campo a campo o que não tem (flags viram
    OU); `notas.emitente_cnpj` SÓ é reescrito quando é o MESMO CNPJ — entre
    matriz/filial a nota mantém o CNPJ do documento (dado fiscal). Perdedor
    apagado; evento `fornecedores_fundidos` com os 2 cadastros completos.
  - **Tela `/fornecedores/:id`** (`FornecedorDetalhe.tsx`, rota nova, lazy):
    abas **Geral** (apelido, observações, estado, pagamento com botão ✕
    limpar por campo), **Padrões** (categoria padrão, prazo, forma, placa
    obrigatória, estoque, destinatário padrão), **Notas** (histórico do CNPJ
    via `GET /:id/notas` — quem autorizou, ressalva/recusa, "Ver documento",
    mini-gráfico SVG de gasto/mês) e **Desempenho** (score 0–100 aberto +
    ressalvas e recusas — fecha a pendência antiga do C1). Lista de
    Fornecedores: nome vira link pro detalhe, mostra apelido + selo
    bloqueado/inativo, busca casa apelido, e botão **"🔗 Fundir duplicados"**
    (seleciona 2 → modal de comparação lado a lado → escolhe quem FICA →
    confirmação em 2 passos).
  - **ModalGuia:** vencimento sugerido usa o prazo do fornecedor quando
    existir (senão o padrão das Configurações) + mostra a forma de pagamento.
  - **Tipo `CategoriaConta` (web) virou `string`** (lista editável);
    ContasRecorrentes exibe capitalizado via `rotuloCategoria`.
  - **Validado:** 7/7 suítes (parser ganhou os testes do dVenc), `tsc` limpo
    nos 2 apps, build limpo (bundle → workers.dev), **e2e local completo**
    (wrangler dev + curl: categorias CRUD/409/401, PUT com limpar campo,
    categoria inexistente 400, análise com vencimento do documento E por
    prazo, cadastro com categoria/vencimento/placa_ausente automáticos,
    aviso de bloqueado na Central, merge herdando campos + perdedor 404 +
    evento na trilha). Migrations 0016/0017 aplicadas em produção (12 notas
    e 9 fornecedores intactos, seeds com acento conferidos), deploy API +
    Pages, health/DB 200, rotas novas 401 sem sessão. **Teste manual pela UI
    fica pro Guilherme** (roteiro passado na conversa de 09/07).
- [x] **Fase 2 — Delegação temporária + SLA que age** *(09/07/2026, no ar;
  migrations 0018/0019)*:
  - **Delegação** (`delegacoes`, migration **0018**, sem FK de propósito): o
    admin cadastra "gestor X ausente de A a B → suplente Y cobre" na tela de
    **Configurações** (seção "Delegação temporária"). No **envio ao gestor**
    (`enviar-whatsapp` e `enviar-lote`), se o gestor da nota tem delegação
    vigente, a nota é **reatribuída ao suplente** — `gestor_id` muda de verdade
    (o link vai pro WhatsApp dele, o PIN e a fila passam a ser dele), auditado
    como `delegacao_aplicada`. Reusa toda a máquina existente (mesmo espírito do
    override do lote). **Override do lote tem prioridade** sobre a delegação.
    `lib/delegacao.ts` (`resolverDelegacaoVigente` + `hojeYmd`): uma hop só (não
    encadeia), suplente precisa estar **ativo** (JOIN — delegação órfã é
    ignorada, por isso dispensa FK), e o "hoje" é resolvido no **fuso do Brasil**
    (`America/Sao_Paulo` via Intl) — resolver em UTC faria a delegação do último
    dia "virar" às 21h. Rotas `GET/POST/DELETE /api/delegacoes` (validação de
    datas AAAA-MM-DD reais, gestor≠suplente, suplente ativo), auditadas.
  - **SLA que age** (antes só media na tela Desempenho): o **cron das 03:00**
    (`index.ts` scheduled) agora também chama `gerarAvisosSlaParado`
    (`lib/avisos.ts`) — nota em `enviada_gestor` cujo último link foi gerado há
    mais de **48h** (`HORAS_SLA_PARADA`) vira um aviso **`sla_parada`** na
    Central (severidade atenção, dedupe por `sla_parada:<nota_id>` — não spama
    todo dia). Tipo novo adicionado ao CHECK de `avisos` (migration **0019**,
    recria a tabela preservando os dados, 3ª vez — mesmo padrão da 0017), ao
    `TipoAviso`/config (liga/desliga em Configurações, default ON) e aos rótulos
    do front. Auto-reenvio ao gestor NÃO entra aqui (exigiria WhatsApp Cloud API
    server-side, que é Fase futura) — a ação é avisar o admin.
  - **Validado:** revisão adversarial (0 crítico/importante; 4 melhorias, 3
    corrigidas antes do deploy — fuso BR, formatação do valor no aviso, um
    comentário divergente; a 4ª, N+1 no lote ≤200 notas, aceita e documentada);
    tsc limpo (API+web), 7/7 suítes; **e2e local** (wrangler dev
    `--test-scheduled`): delegação CRUD + validações (400×3), reatribuição no
    envio (nota do Norte → link/PIN/fila do Sul, `gestor_id` trocado, evento
    `delegacao_aplicada`), cron do SLA gerando o aviso e **dedupe** (1 aviso
    após 2 execuções); migrations 0018/0019 aplicadas em produção (avisos
    recriada com as 18 linhas preservadas), deploy API + Pages, health/DB 200,
    `/api/delegacoes` 401 sem sessão. **Teste manual pela UI fica pro Guilherme.**
- [x] **Fase 3 — Notas: mais opções de editar** *(CONCLUÍDA em 09/07/2026 —
  entregue em 5 fatias testáveis/deployadas, uma de cada vez)*:
  - [x] **Fatia 3A — Autorização direta do admin + Reabrir/estornar**
    *(09/07/2026, no ar; SEM migration — usa os status que já existem)*:
    - **Autorização direta** (`POST /api/notas/:id/autorizar-admin`, botão
      "✅ Autorizar direto (já estou ciente)" no card Autorização): o admin
      autoriza a nota ele mesmo (de recebida/enviada_gestor/recusada →
      autorizada), com observação opcional. Transição **atômica**
      (`WHERE status IN (...)` + changes), invalida tokens ativos (a decisão
      já foi tomada; o gestor não sobrescreve depois — `/responder` exige
      `enviada_gestor`), evento `autorizada` com `detalhes.origem='admin'`.
      **DE PROPÓSITO NÃO grava `respondida_em` nem `ressalva`:** senão o SLA
      atribuiria o tempo ao GESTOR (fingindo que ele demorou) e a observação
      penalizaria o score do fornecedor — as duas coisas pegas na revisão
      adversarial. A observação fica só na auditoria. Entra na fila a-pagar
      como qualquer autorizada.
    - **Reabrir/estornar** (`POST /api/notas/:id/reabrir`, botão "↩️ Reabrir"
      no card Financeiro, só quando `autorizada`): desfaz a autorização e
      volta pra `recebida` (limpa motivo/ressalva/respondida, invalida tokens,
      evento `nota_reaberta`). **Bloqueado** se já foi ao financeiro (desfaça
      antes) ou se está em **guia de pagamento ativa** (mesma proteção do
      DELETE — a guia congelou o valor). Recusada não precisa de reabrir (já
      dá pra editar/reenviar direto).
    - **Validado:** revisão adversarial (achou o furo do SLA/score — corrigido
      antes do deploy); tsc limpo (API+web), 7/7 suítes; **e2e local** completo
      (autorizar-admin recebida+obs com origem:admin e respondida/ressalva
      NULL, 409 em nota já decidida, enviada_gestor→autorizada com token
      invalidado; reabrir autorizada→recebida com limpeza+evento+token, e os
      dois bloqueios 400 — financeiro e guia ativa); deploy API+Pages, health
      200. Rótulos de auditoria novos no detalhe (`nota_reaberta`,
      `delegacao_aplicada`). **Teste manual pela UI fica pro Guilherme.**
  - [x] **Fatia 3B — Observação interna (thread) + Tags livres** *(09/07/2026,
    no ar; migration **0020**)*:
    - Migration 0020 (aditiva): `notas.tags` (JSON array de strings) + tabela
      `nota_comentarios` (id, nota_id, texto, criado_em; sem FK, o DELETE da
      nota limpa junto no mesmo batch) + índice.
    - **Observações internas** (thread do time fiscal, separada da ressalva do
      gestor — o gestor NÃO vê): `POST /:id/comentarios` {texto ≤1000},
      `DELETE /:id/comentarios/:comentarioId` (escopado por nota_id). Aparecem
      no `montarNotaDetalhe` (`comentarios[]`).
    - **Tags livres** (além da categoria): `PUT /:id/tags` {tags[]} —
      `normalizarTags` (dedupe case-insensitive, ≤20 tags, ≤30 chars, regex
      unicode que aceita acento e barra injeção; array vazio grava NULL).
      `lerTags` tolera JSON malformado (→ []).
    - Card **"Anotações internas"** no detalhe da nota (chips de tag com
      adicionar/remover; thread de observações com data e remover). Hooks só
      atualizam o cache da nota (não mexem em fila/contadores).
    - **Validado:** revisão adversarial (0 bug — confirmou ordem de rotas Hono,
      robustez do `montarNotaDetalhe` que agora alimenta muitas rotas, regex e
      lerTags); tsc limpo (API+web), 7/7 suítes; **e2e local** (add/list/remove
      comentário, 400 vazio, 404 inexistente; tags com dedup Urgente/urgente,
      400 em caractere inválido, limpar → NULL no banco). Migration 0020
      aplicada em produção ANTES do deploy da API (senão o detalhe quebraria);
      deploy API+Pages, health 200, rota protegida 401. **Teste manual pela UI
      fica pro Guilherme.**
  - [x] **Fatia 3C — Múltiplas placas por nota** *(09/07/2026, no ar; migration
    **0021**)*:
    - Modelo: **`notas.placas`** (JSON array) é a lista canônica; **`notas.placa`**
      (coluna antiga) continua como a PRIMEIRA placa, mantida em SINCRONIA pela
      escrita dupla — assim todo leitor single-placa que já existia (header,
      ModalConfirmarEnvio, lista, etc.) segue funcionando sem mudança. Migration
      0021 aditiva + backfill (`placas = json_array(placa)`).
    - `lib/placa.ts` ganhou `normalizarPlacas` (dedup, canônico, ordem).
      Escrita dupla centralizada em `valoresPlacas()` (notas.ts); leitura com
      `lerPlacas`/`lerPlacasFila` (fallback pra `[placa]`, tolera JSON quebrado).
      Todos os 4 pontos de escrita de placa sincronizam os dois campos (INSERT,
      extração síncrona/IA, `PUT /:id/placa`, rota pública do gestor). O
      `PUT /:id` geral e o override do lote só recalculam `placa_ausente` (não
      tocam placa) — sem divergência (revisão confirmou).
    - **`PUT /:id/placa`** aceita `{placas: [...]}` (lista, até 10, preferido)
      OU `{placa}` (única, retrocompat); normaliza, dedup, escrita dupla,
      recalcula `placa_ausente` por `placas.length===0`.
    - **Editor multi-placa** no detalhe (chips add/remover, valida o formato no
      front antes de adicionar/salvar — fecha o nit da revisão de descartar
      placa inválida em silêncio). **Página do gestor** mostra todas as placas
      ("Placas: ABC1D23 · XYZ4E56").
    - **Limitação conhecida:** o parser continua extraindo UMA placa
      automaticamente (multi-extração automática seria mudança mais profunda no
      parser — fica pra evolução); placas adicionais são gerenciadas pelo admin.
    - **Validado:** revisão adversarial (0 bug de integridade; confirmou a
      sincronia completa e os fallbacks — só o nit de UX do front, corrigido);
      tsc limpo (API+web), 7/7 suítes; **e2e local** (PUT 2 placas, normalização
      hífen/minúscula, 400 em todas inválidas, back-compat `{placa}`, limpar →
      placa/placas NULL, fila do gestor expondo a lista); migration 0021
      aplicada em produção ANTES do deploy (backfill de 5 notas), deploy
      API+Pages, health 200. **Teste manual pela UI fica pro Guilherme.**
  - [x] **Fatia 3D — Rateio por veículo/centro de custo** *(09/07/2026, no ar;
    migration **0022**)*:
    - Tabela `nota_rateio` (id, nota_id, rotulo, valor_centavos; sem FK, limpa
      no DELETE da nota). Divide o custo da nota entre caminhões/setores —
      **informativo/contábil**, não precisa somar o total (o front avisa quando
      não bate; o servidor aceita rateio parcial).
    - `PUT /api/notas/:id/rateio` {rateio:[{rotulo,valor_centavos}]} —
      **replace-all** atômico (DELETE + INSERTs + evento num batch),
      `normalizarRateio` (rótulo 1–60, valor inteiro ≥0 centavos, máx 30).
      Exposto no `montarNotaDetalhe` como `rateio[]`.
    - Card **"Rateio por veículo / centro de custo"** no detalhe: linhas
      editáveis (rótulo + R$), add/remove, **quick-add das placas** da nota
      (Fase 3C), soma ao vivo comparada ao valor da nota (avisa quando difere).
      Não afeta valor/status/fila/score/SLA/guia (confirmado na revisão).
    - **Validado:** revisão adversarial (0 bug); tsc limpo (API+web), 7/7
      suítes; **e2e local** (PUT 2 linhas, replace-all substituindo, 400 em
      rótulo vazio/valor negativo, limpar → []); migration 0022 aplicada em
      produção ANTES do deploy, deploy API+Pages, health 200.
    - **Itens relacionais (editar item a item) — DESCOPADO por ora** (decisão
      de bom senso, aval do Guilherme pendente): os itens vêm do XML já
      corretos e só existem em NF-e; o `itens_json` atual serve bem
      display+estoque; migrar pra `nota_itens` mexeria na indexação dos códigos
      de estoque e no PDF (refactor arriscado) pra pouco ganho. Fica como
      evolução opcional se o Guilherme quiser edição item a item.
  - [x] **Fatia 3E — Anexos + Ordens de Serviço (fecha a Fase 3)**
    *(09/07/2026, no ar; migration **0023**)*:
    - Tabela `nota_anexos` (tipo 'os'|'outro', nome, r2_key, content_type,
      tamanho, resumo_ia; sem FK — o DELETE da nota coleta as r2_keys ANTES do
      batch, apaga as linhas no batch e os objetos do R2 depois).
    - **Admin (detalhe da nota, card "Anexos e Ordens de Serviço"):**
      `POST /:id/anexos` (multipart; allowlist PDF/JPG/PNG/WebP por
      content-type OU extensão; ≤10 MB; máx 10/nota; R2 em `anexos/{id}/…`;
      auditado), `DELETE /:id/anexos/:anexoId`, `GET .../arquivo` (admin via
      fetch+blob, prefixo da chave validado, nosniff).
    - **Resumo por IA (`lib/ia-os.ts`):** anexo tipo OS ganha resumo em
      BACKGROUND (waitUntil; nunca trava o upload): PDF com texto → manda o
      texto; escaneado/foto → o próprio arquivo em base64 (o modelo lê
      imagem). Placa achada na OS e ainda não vinculada aparece no resumo
      ("(placa XYZ...)") — vincular de verdade é decisão do admin. O ponto
      crítico do ArrayBuffer detached foi verificado (cópia pro pdf.js;
      original intacto pro base64 — revisão confirmou em 3 camadas).
    - **Gestor (página pública):** a `/fila` devolve `anexos` por nota (query
      em blocos de 50 — o IN com 100+ notas estourava o limite de parâmetros
      do D1 e derrubaria a fila, pego na revisão e corrigido); o card mostra
      "📋 Ordens de Serviço" com o resumo da IA + botão "Abrir" por anexo, via
      rota nova `GET /:token/anexo?nota&anexo` com as MESMAS guardas do
      documento (token ativo + passe pós-PIN + nota do gestor + anexo da nota
      + prefixo r2_key + nosniff).
    - **Validado:** revisão adversarial de segurança (0 furo; allowlist não
      burlável — extensão manda mas o content-type servido é sempre da
      allowlist + nosniff; path traversal sanitizado; rotas Hono sem colisão);
      tsc limpo (API+web), 7/7 suítes; **e2e local** (upload OS PDF real →
      201, txt → 400, GET admin 200 application/pdf, fila com `anexos[]`, GET
      público 200, anexo de outra nota/nota inexistente/sem params → 404,
      DELETE → some + repetido 404); migration 0023 aplicada em produção ANTES
      do deploy, deploy API+Pages, health 200, rota 401 sem sessão.
    - Menores aceitos: TOCTOU cosmético no limite de 10 anexos (rota admin);
      "remover" anexo em 1 clique (igual comentários); foto >5 MB não ganha
      resumo (limite de imagem da Anthropic — só o resumo, nada quebra).
      **Teste manual pela UI fica pro Guilherme** (anexar OS real, ver o
      resumo aparecer e abrir pelo celular no link do gestor).
- [x] **Fase 4 — Motor de regras + auto-aprovação (FECHA o plano de contas a
  pagar guiado por padrões)** *(09/07/2026, no ar; migration **0024**;
  auto-aprovação DESLIGADA por padrão em produção)*:
  - **Tabela `regras`** (QUANDO → ENTÃO) + tela **Regras** no menu (lazy).
    QUANDO (AND das condições preenchidas; ≥1 obrigatória): fornecedor (CNPJ),
    categoria, faixa de valor (min/max) OU **valor exato** (mutuamente
    exclusivos). ENTÃO (≥1 ação): define aprovador, classifica categoria,
    vencimento (emissão+N dias), liga pedido de estoque, e **AUTO-APROVA até um
    TETO** (centavos). Prioridade menor roda primeiro; a PRIMEIRA que casa é
    aplicada (sem cascata); empate desempata por nome.
  - **Motor puro em `lib/regras.ts`** (`regraCasa`/`escolherRegra`/
    `podeAutoAprovar`) com suíte própria `testa-regras.ts` (**36 casos** —
    npm test agora roda **8 suítes**). Regra sem condição nunca casa; nota sem
    valor não casa condição de valor.
  - **Onde age:** `/analisar` sugere por regra (aprovador vence fornecedor/UF —
    `origem_sugestao:'regra'`; categoria vence a padrão; vencimento: documento
    > regra > prazo do fornecedor; gestor da regra só é sugerido se ATIVO) e
    devolve `regra_aplicada {id, nome, auto_aprovavel}`. `POST /notas` reavalia
    SERVER-SIDE (não confia no preview), aplica categoria (se o admin não
    escolheu), vencimento, estoque (INSERT ganhou a coluna), audita
    **`regra_aplicada`** e devolve `auto_aprovada` na resposta.
  - **OS 5 FREIOS da auto-aprovação** (todos comprovados no e2e):
    1. **Teto duro por regra** (obrigatório >0 no CRUD) — e, da revisão
       adversarial, o teto vale TAMBÉM pro **boleto_valor** (a fila a pagar
       soma boleto ?? valor; nota de R$500 com boleto digitado R$50.000 NÃO
       passa mais);
    2. **Opt-in por regra** (`entao_auto_aprovar`, default 0);
    3. **Auditoria**: evento `autorizada` com `origem:'auto'` +
       regra_id/nome/teto, num batch com INSERT **condicionado** (WHERE EXISTS
       status='autorizada' — evento falso não entra se a transição não casou);
       transição atômica `WHERE status='recebida'`; NÃO grava
       respondida_em/ressalva (SLA/score medem gestor, não robô);
    4. **Kill switch global** `configuracoes.auto_aprovacao_ativa` (default
       FALSE; toggle com confirmação em 2 passos na tela Regras; leitura por
       requisição, erro de leitura → false, fail-safe);
    5. **Relatório** `GET /api/regras/relatorio` + seção "Auto-aprovadas nos
       últimos 30 dias" na tela.
    Exceções de negócio: fornecedor **bloqueado OU inativo** e nota com
    **recusa parecida (C3)** NUNCA auto-aprovam. **Duplo-check anti-cascata**
    (da revisão): a mesma regra precisa casar também avaliando com a categoria
    da POLÍTICA do fornecedor — categoria digitada à mão no form não dispara
    auto (evita regra A reclassificar no preview e regra B auto-aprovar no
    cadastro sem o preview avisar); a tela Regras explica ("configure a
    categoria padrão no fornecedor").
  - **Nada de dinheiro em silêncio (da revisão):** o preview da Nova nota
    mostra a `CaixaRegra` ("⚡ Esta nota será AUTO-APROVADA ao salvar" em âmbar
    quando `auto_aprovavel`; faixa azul informativa senão) + etiqueta
    "Definido pela regra X" no destinatário; `criarNota` devolve
    `{nota, auto_aprovada}` → toast destacado na Nova nota e selo "⚡
    AUTO-APROVADA" no item da importação em lote.
  - **CRUD de regras** (`routes/regras.ts`, sessão admin): validações (≥1
    condição, ≥1 ação, exato XOR faixa, teto obrigatório com auto, categoria
    existe na tabela, gestor ativo), eventos regra_criada/editada(antes+depois)/
    ativada/excluida. DELETE de categoria agora bloqueia se usada por regra.
  - **Validado:** revisão adversarial FINANCEIRA (0 crítico; 3 importantes
    achados e corrigidos ANTES do deploy — teto do boleto, visibilidade no
    front, cascata preview→POST — + evento no batch condicionado, fornecedor
    inativo, gestor inativo na sugestão); tsc limpo (API+web), **8/8 suítes**;
    **e2e local completo**: validações 400 (sem condição/sem teto/sem ação),
    kill switch OFF segura (recebida + regra_aplicada auditada, zero
    autorizada), fornecedor BLOQUEADO não auto, switch ON + dentro do teto →
    AUTO (autorizada, origem:auto, regra_nome, respondida_em NULL), acima do
    teto → recebida, **boleto acima do teto → recebida**, categoria da
    política → AUTO (duplo-check no caminho legítimo), relatório lista com o
    nome da regra, DELETE categoria em uso por regra → 400; migration 0024
    aplicada em produção ANTES do deploy, deploy API+Pages, health 200,
    `/api/regras` 401 sem sessão. **Em produção a auto-aprovação nasce
    DESLIGADA** (kill switch false + zero regras) — ligar é decisão do
    Guilherme na tela Regras. **Teste manual pela UI fica pro Guilherme.**
- [x] **Escala Fase 1 — Paginação server-side + listas fluidas** *(10/07/2026,
  no ar; migration 0025, só índices)*: as três listas (Notas, Fornecedores,
  Avisos) passaram a buscar UMA página por vez, pra não travar quando o volume
  crescer.
  - **Backend:** `lib/paginacao.ts` (helper único: `?pagina&por_pagina`,
    default 50, teto 100, clamp) nas 3 rotas. `GET /api/notas` e `/api/avisos`
    ganharam COUNT + LIMIT/OFFSET; `GET /api/fornecedores` pagina **por GRUPO
    (raiz de CNPJ)** via CTE — nunca racha matriz/filial entre páginas — e a
    busca virou **server-side** (casa o grupo inteiro). **Compat:** sem os
    parâmetros, as 3 rotas mantêm o comportamento antigo (traz tudo / LIMIT
    200) — ModalGuia e Regras seguem usando `listarFornecedores()` (lista
    completa). Toda resposta ganhou o bloco `paginacao {pagina, por_pagina,
    total, total_paginas}`. Contadores do topo de Notas e `nao_lidos` do sino
    continuam GLOBAIS.
  - **Migration 0025** (aditiva, só `CREATE INDEX IF NOT EXISTS`):
    `idx_notas_criada_em` + `idx_avisos_criado_em` sustentam a ordenação
    paginada com volume.
  - **Frontend:** componente `Paginador` (rodapé "N itens · ‹ Anterior ·
    Página X de Y · Próxima ›", some com 1 página). React Query com o
    `placeholderData` global (troca de página sem flash) + **prefetch da
    próxima página**. A PÁGINA entrou no estado persistido (`stores/telas.ts`)
    junto com filtros/busca — sair e voltar mantém a página; mudar filtro/busca
    volta pra pág. 1 (resolvido no próprio store). **Fornecedores** migrou de
    useState/useEffect pra React Query (busca com debounce; ações atualizam o
    cache in-place ou invalidam). **Fluidez:** a linha da tabela de Notas virou
    componente **memoizado** com callbacks estáveis (useCallback + getState) —
    clicar num checkbox re-renderiza 1 linha, não as 50.
  - **Removido:** a dica "possível filial" do form de adicionar fornecedor
    (dependia da lista COMPLETA no cliente); o bloqueio de CNPJ duplicado (409)
    e o agrupamento na lista continuam.
  - **Validado:** tsc limpo (API+web), `npm test` 8/8; **e2e local com VOLUME**
    (wrangler dev + 5016 notas / 255 grupos / 307 avisos semeados): curl
    (paginação, filtro+paginação, busca server-side, teto 9999→100, compat sem
    parâmetros e a PROVA "grupo não racha" = 0 raízes repetidas entre páginas)
    e UI logada (paginador nas 3 telas, troca de página, persistência entre
    telas, busca reseta pág. 1, agrupamento matriz/filial, console sem erros);
    volume de teste limpo depois. Deploy: 0025 + API + Pages, health/DB 200 (4
    gestores intactos), bundle → workers.dev sem localhost. **Fase 2 (nome
    inteiro do fornecedor, acessos ao detalhe, link do emitente na nota,
    histórico de tela) aguarda o "ok" do Guilherme.**
- [x] **Escala Fase 2 — Nome inteiro + acessos ao detalhe + histórico de tela**
  *(10/07/2026, no ar; SEM migration)*:
  - **Ver o nome inteiro** (item 1): componente `NomeCompleto`
    (`components/NomeCompleto.tsx`) usado na coluna Emitente (Notas) e no nome
    (Fornecedores) — `title` (tooltip no desktop) + **tap-to-expand** no
    toque/clique (mostra o nome inteiro in-place, recolhe ao tocar de novo),
    com `stopPropagation` pra NÃO abrir a nota nem disparar a linha.
  - **Acesso ao detalhe do fornecedor** (item 2): cada linha ganhou um
    **chevron "›"** dedicado à direita (`title="Ver detalhes"`, alvo 36px) que
    leva a `/fornecedores/:id`. O nome deixou de ser link (virou `NomeCompleto`)
    — "ver o nome" e "abrir o detalhe" agora são ações separadas. Não tornei a
    linha inteira clicável (densidade de controles + modo fusão).
  - **Link do emitente na nota** (item 3): `montarNotaDetalhe` (backend) resolve
    `fornecedor_id` pelo CNPJ do emitente (`SELECT id FROM fornecedores WHERE
    cnpj = ?`, normalizado) — campo novo no contrato do detalhe. No
    `DetalheNota`, o emitente (`<h1>`) vira **link** pra `/fornecedores/:id`
    quando há cadastro (com "›" sutil); sem cadastro, texto normal. Na LISTA de
    notas o nome NÃO é link (o clique da linha que abre a nota tem prioridade).
  - **Histórico de tela** (item 4): ao clicar "Notas"/"Fornecedores" no menu,
    volta pra a última tela aberta da seção (a nota/fornecedor que estava
    aberto) em vez de sempre a lista. `stores/preferencias.ts` (localStorage) =
    toggle `lembrarHistorico` (default LIGADO); `stores/telas.ts`
    (sessionStorage) guarda `ultimaRotaNotas`/`ultimaRotaFornecedores`; o
    `Layout` rastreia a rota por seção e os links do menu (desktop+mobile)
    redirecionam via `onClick` (base como fallback). **Toggle** na tela
    Configurações, seção "Navegação (neste navegador)" — client-side, por
    navegador.
  - **Validado:** tsc limpo (API+web), `npm test` 8/8; **e2e local** (wrangler
    dev + navegador logado): `fornecedor_id` no detalhe via curl; na UI o nome
    com `title`+role e tap-expand sem abrir a nota, link do emitente →
    `/fornecedores/:id`, chevron abrindo o detalhe, histórico ON volta pra a
    nota / OFF volta pra a lista, console sem erros. Deploy API + Pages,
    health/DB 200 (4 gestores intactos), bundle → workers.dev sem localhost.
    **Teste manual pela UI (e no celular) fica pro Guilherme.**
- [x] **Largura do layout ajustável (aproveitar a tela)** *(10/07/2026, no ar;
  SÓ frontend, sem migration)* — pedido do Guilherme: em monitores largos
  sobrava muito espaço nas laterais e os nomes dos fornecedores cortavam. Sem
  mexer no visual, adicionei uma **preferência de largura** (por navegador):
  - `preferencias.ts` ganhou `larguraLayout: 'padrao' | 'larga' | 'cheia'`
    (default `padrao`). `index.css` define `--largura-app` por
    `:root[data-largura=...]` (padrao 64rem / larga 80rem / cheia 100%). O
    `Layout` grava `document.documentElement.dataset.largura` e header/menu/
    main/footer usam `max-w-[var(--largura-app)]`.
  - **Fornecedores** perdeu o `max-w-3xl` próprio e passou a seguir o main —
    no padrão já fica mais largo (1024px vs 768px), então os nomes cabem; nos
    modos largo/cheia, muito mais. As telas de TABELA (Notas, A pagar, Contas,
    Desempenho) já usavam o main, então alargam sozinhas. Forms/leitura (Config,
    Nova nota, Avisos, detalhes) mantêm teto confortável de propósito.
  - **Seletor** em Configurações → card "Aparência e navegação (neste
    navegador)" (Padrão / Larga / Tela cheia), ao lado do toggle de histórico.
  - **Validado:** tsc web limpo, build limpo (bundle → workers.dev); **e2e no
    navegador** (janela 1600px): padrão=1024px, larga=1280px, cheia=1593px, o
    seletor persiste no localStorage e aplica na hora, nomes completos no
    Fornecedores, console sem erros. Deploy só Pages (API não mudou), site 200.
- [x] **Usuários nomeados + papéis (RBAC)** *(10/07/2026, no ar; migration
  0026)* — login virou **usuário + senha**, cada pessoa com o próprio acesso.
  - **Papéis:** `visualizador` (só GET), `operador` (escreve o operacional:
    notas/fornecedores/categorias/guias/avisos), `administrador` (+ config:
    gestores/configuracoes/delegacoes/regras) e `admin_principal` (+ a área de
    **Usuários**, "só eu vejo"). Criação de acesso = **só o admin cria**
    (escolha do Guilherme; sem tela de cadastro pública).
  - **Migration 0026** (aditiva): tabela `usuarios` (nome, login único, senha
    só como HASH, papel, status) + `admin_sessoes.usuario_id` + seed da âncora
    `admin-principal` (login `admin`, sem senha — entra pela senha mestre até
    definir a própria). Sessões legadas (usuario_id NULL) mapeiam pra âncora via
    COALESCE → ninguém é deslogado no deploy.
  - **Segurança:** senha em **PBKDF2-HMAC-SHA256 + sal por usuário** (nunca a
    senha; `lib/senha.ts`; 100k iterações — dá pra subir p/ ~600k em plano pago,
    o campo de iterações é por usuário). RBAC checado NO SERVIDOR em toda rota
    (`middleware/autenticacao.ts`: `exigirAutenticacao` + `bloquearLeituraSomente`
    + `exigirEscritaConfig` + `exigirPapel`; wiring por grupo no `index.ts`).
    Desativar/trocar senha derruba sessões na hora. Login sem enumeração (401
    genérico + PBKDF2 "à toa" quando o usuário não existe; conta desativada cai
    no mesmo 401). Bloqueio por tentativas (por IP) + rate-limit mantidos.
    Break-glass (ADMIN_PASSWORD) = entrada de emergência que loga SEMPRE como
    admin principal (auditada em `login_mestre_usado`), desligável nas
    Configurações (só principal, com guarda anti-lockout). Anti-lockout: a
    âncora não pode ser rebaixada/desativada e nunca dá pra ficar sem um admin
    principal que CONSIGA logar. Auditoria de todas as ações de usuário.
  - **Frontend:** `Login` (usuário+senha), `stores/sessao.ts` (usuário atual),
    `lib/permissoes.ts` (espelho do RBAC), menu do `Layout` filtrado por papel +
    nome do usuário, `GuardaPapel` (rota bloqueada por URL), `ModalTrocarSenha`
    (qualquer um troca a própria senha) e `SecaoUsuarios` em Configurações (só
    principal: CRUD, papel, resetar senha, ativar/desativar, toggle da entrada
    de emergência). Visualizador com telas em modo leitura (Notas sem seleção;
    Fornecedores sem formulários/ações).
  - **Validado:** **revisão adversarial de segurança** (workflow, 4 lentes +
    verificação: 0 crítico/alto — sem bypass, sem escalação, sem injeção;
    achados médios de robustez do break-glass/anti-lockout CORRIGIDOS antes do
    deploy). e2e local por curl (35 checagens de RBAC + 22 das correções),
    9/9 suítes (`testa-usuarios` novo: hash + matriz de permissões), UI logada
    pelos 3 papéis (visualizador em leitura, administrador sem a área de
    Usuários, principal com a área). tsc limpo (API+web), build limpo. Migration
    0026 aplicada em produção ANTES do deploy, API+Pages no ar, health/DB 200,
    rotas protegidas 401. **Em produção o login nomeado + PBKDF2 e o fluxo
    completo (criar usuários, papéis) o Guilherme testa — só ele tem a senha
    mestre de produção.** Como você entra: deixe o campo Usuário em branco e use
    a senha mestre atual (ADMIN_PASSWORD) → entra como admin principal; depois
    crie seu usuário/senha em Configurações → Usuários.
- [x] **Fluidez total ("120fps")** *(10/07/2026, no ar; SÓ frontend, sem
  migration)* — pedido do Guilherme: o sistema ainda não parecia fluido.
  Ataquei a PERCEPÇÃO de velocidade em 4 frentes:
  - **Arranque instantâneo:** o usuário logado agora é PERSISTIDO em
    localStorage (`stores/sessao.ts`, só nome/login/papel — nada sensível) e o
    `RequireAuth` virou OTIMISTA: com sessão+usuário em cache renderiza o app
    NA HORA (zero "Carregando…") e valida a sessão em segundo plano (derruba
    se inválida; a trava real segue no servidor).
  - **Navegação instantânea:** (1) o `Layout` baixa os chunks de TODAS as
    telas em `requestIdleCallback` (1× por sessão, `precarregarChunks`) — a 1ª
    visita a qualquer tela não espera download; roda só na área admin (a
    página pública do gestor segue leve); (2) **hover-prefetch de DADOS** nos
    itens do menu (`prefetchDadosRota`: a-pagar, fornecedores c/ página+busca
    do store, desempenho, avisos, gestores) e no sininho; (3) **hover na linha**
    de Notas e da Fila a pagar pré-carrega o DETALHE da nota (`prefetchQuery`
    com staleTime 30s) — o clique abre a tela pronta, sem skeleton.
  - **Ações instantâneas (optimistic updates):** resolver/ignorar AVISO some
    da lista na hora (rollback automático em erro; cuidado com a chave do
    contador ['avisos','contador'] que casa o prefixo — o update checa a forma
    do dado); `marcarAvisosLidos` zera o badge na hora; **enviar ao
    financeiro** tira a linha da fila e ajusta o total na hora (rollback em
    erro); em Fornecedores, trocar destinatário e o toggle 📦 estoque aplicam
    otimista (select responde em ms, sem disabled; rollback + toast se o
    servidor recusar).
  - **Animações ágeis:** fade-in 0.4s→0.18s (translateY 10→5px), sheet-in
    0.3s→0.22s, pop-in 0.28s→0.18s — entrada de tela acima de ~250ms lê como
    "carregando"; abaixo de 200ms lê como instantâneo.
  - **Validado no navegador** (API local + preview): reload abre direto com
    header+tabela; TODOS os chunks baixados em idle sem visitar as telas;
    hover no menu/linha dispara os fetches (visto na aba de rede); aviso
    resolvido some em 30ms; select de fornecedor responde em 30ms sem travar;
    animação computada 0.18s; console sem erros. tsc + build limpos (bundle →
    workers.dev, chunks separados), deploy só Pages (API intocada), site 200.
- [x] **GO-LIVE — produção limpa pra uso real** *(10/07/2026, autorizado pelo
  Guilherme na conversa: "pode limpar as notas e fornecedores pra iniciarmos
  do zero")*: o banco de produção foi zerado do conteúdo de teste pra começar
  o uso de verdade. **A 1ª nota real antiga (J E TRUCK) também foi apagada
  nesta limpeza — a observação histórica lá em cima na Etapa 3 não vale mais.**
  - **Backup ANTES de apagar:** `wrangler d1 export` completo salvo em
    `backup-pre-limpeza-2026-07-10.sql` na raiz do projeto (228 INSERTs — dá
    pra recuperar qualquer coisa se precisar; NÃO commitar, contém dados).
  - **Apagado (D1):** notas (13), fornecedores (11), tokens (23), guias (4) +
    guia_notas, avisos (6), anexos (2), comentários/rateio/cache e os eventos
    de auditoria ligados a notas/fornecedores (103 + breadcrumbs). Ordem
    FK-safe, batch único. **Apagado (R2):** os 25 objetos referenciados pelo
    banco (13 documentos, 6 snapshots, 4 PDFs de guia, 2 anexos), um a um por
    `wrangler r2 object delete`, 25/25 ok (a métrica do `bucket info` atrasa;
    órfão antigo, se houver, é inalcançável — as rotas só servem chave
    registrada no banco).
  - **Preservado:** gestores (4), usuários (2 — o Guilherme já criou o dele),
    categorias (9), regras/delegações (0), configurações e a auditoria de
    sistema/usuários (11 eventos). Numeração de guia RECOMEÇA em GP-2026-0001
    (deriva da tabela, que está vazia).
  - health/DB 200 pós-limpeza. **O sistema está EM USO REAL a partir de agora
    — dados de produção não são mais descartáveis. Volume de teste NUNCA em
    produção (só --local), e qualquer limpeza futura só com autorização
    explícita + backup antes.**
- [x] **Leitura de PDF nunca mais "não lida"** *(10/07/2026, no ar — reclamação
  do Guilherme em uso real: NFs voltando com erro de leitura; SÓ API, sem
  migration, sem mudança de contrato/front)*:
  - **Busca de chave robusta** (`buscarChaveNoTexto`, movida pro
    `parser-fiscal.ts` pra ser testável): além da janela após o rótulo
    "CHAVE DE ACESSO" (agora tolerante a espaços múltiplos/quebras E deslizando
    pela janela quando há protocolo/outros números antes da chave), VARRE o
    texto inteiro atrás de 44 dígitos mesmo agrupados ("1234 5678 …", como o
    DANFE imprime), preferindo sempre candidato com DV válido e modelo 55/57.
    DANFE com chave válida entra no fluxo mesmo SEM o rótulo no texto.
  - **Fallback universal por IA** (`lerDocumentoInteiroComIa`, refactor do
    antigo `analisarPdfEscaneado`): em QUALQUER falha do caminho padrão de PDF
    com texto (chave não achada/incompleta, modelo estranho, valor não achado,
    NFS-e que falhou nas duas leituras, documento não reconhecido), a IA lê o
    documento INTEIRO por conta própria — mesma ferramenta dos escaneados
    (chave só vale com DV conferido; sem chave válida vira NFS-e editável).
    Aviso claro quando tudo veio por IA. "Não lida" só resta se a IA estiver
    indisponível/falhar (sem o quê ler não há milagre).
  - **Cache não envenena:** `analises_cache` só guarda SUCESSO — PDF que
    falhou antes do deploy re-analisa com o código novo.
  - **Validado:** 6 testes novos em `testa-parser` (77 total; rótulo com
    espaço duplo, dígitos agrupados sem rótulo, protocolo antes da chave, DV
    errado→usa e avisa), 9/9 suítes, tsc limpo; **e2e local** (wrangler dev +
    curl com 2 PDFs gerados por pdf-lib reproduzindo os modos de falha):
    "protocolo antes da chave" (antes: 'chave incompleta') e "sem rótulo"
    (antes: 'não reconhecido') → ambos ok=true com chave/valor/número/UF
    corretos SEM IA (paths determinísticos). O fallback total por IA usa o
    mesmo código do fluxo de escaneado, já provado em produção. Deploy só da
    API, health/DB 200.
- [x] **Desvio pontual de gestor não reprograma mais o fornecedor**
  *(10/07/2026, no ar — pedido do Guilherme: nota lida pela IA pode ser de
  OUTRO gestor periódico; trocar o destinatário daquela nota não pode bagunçar
  o padrão; SÓ backend, sem migration)*: `memorizarFornecedor`
  (`routes/notas.ts`) agora só APRENDE o destinatário na PRIMEIRA vez
  (`destinatario_id = COALESCE(fornecedores.destinatario_id, excluded...)`) —
  antes, todo cadastro sobrescrevia o padrão com o gestor escolhido, então um
  desvio pontual reprogramava o fornecedor sem querer. Mudar o padrão de
  verdade continua explícito: tela do fornecedor (aba Padrões) ou a coluna
  Destinatário na lista. Trocar o gestor de UMA nota já existia em todos os
  pontos (select no preview da Nova nota, select por linha no Importar Lote,
  ✏️ Editar no detalhe — este último inclusive depois de enviada, invalidando
  o link antigo) — o que faltava era o desvio não ter efeito colateral. As
  etiquetas "memoriza sua escolha" da Nova nota continuam verdadeiras (só
  aparecem nos casos sem padrão, onde o aprendizado segue valendo).
  **Validado:** tsc limpo, 9/9 suítes, e2e local (fornecedor com padrão sul +
  nota pontual pro norte → padrão CONTINUA sul; fornecedor sem padrão →
  aprende), deploy só da API, health/DB 200.
- [x] **Lote "melhorias de resumo/placa/busca" (itens 0–6)** *(11/07/2026 —
  NO AR)*. Migration **0027** aplicada em produção (colunas conferidas), API +
  Pages publicados, health/DB 200 (6 gestores intactos), site 200 com bundle
  sem localhost. ⚠️ **Ordem de deploy que vale pra sempre neste projeto:** o
  `deploy.ps1` NÃO aplica migration — rode `apps\api\scripts\migrar.ps1`
  (remoto) ANTES do `deploy.ps1`, senão o código novo bate em coluna que não
  existe (500). O `migrar.ps1` deu um crash intermitente do node no Windows
  (libuv assertion) — reexecutar resolveu. O `pages deploy` emite um WARNING de
  "uncommitted changes" no stderr que o `$ErrorActionPreference='Stop'` do
  deploy.ps1 trata como erro e aborta DEPOIS de já ter publicado a API e subido
  os arquivos do site — não é falha real; refazer o `pages deploy` (ou rodar
  com ErrorActionPreference=Continue) conclui. Detalhe de cada item abaixo:
  - **Item 0 — `deploy.ps1` (rede de segurança):** script na raiz que só
    publica se tudo passar — guarda o `.env.local` de lado, roda typecheck +
    testes + build, confere que o bundle não tem `localhost`, e só então sobe.
    Modos `-Api`, `-Web`, `-Validar`.
  - **Item 1 — sanfona nas Configurações:** toda seção com título recolhe/
    expande no clique e lembra o que foi fechado (no navegador). Só a seção
    "Usuários" ficou de fora (componente separado).
  - **Item 2 — link SEMPRE válido:** trava no envio — se a config do link
    (PUBLIC_BASE_URL) estiver vazia/errada, barra o envio com aviso claro em
    vez de mandar link quebrado pro gestor (+ 13 testes, `testa-tokens.ts`). O
    nome do aprovador na mensagem do WhatsApp já ia certo no override/delegação
    (confirmado no código).
  - **Item 3 — "placa NÃO obrigatória" por fornecedor** *(corrigido em
    11/07/2026 — a 1ª versão inverteu demais; ver nota abaixo)*: a placa
    **nunca** é obrigatória (nunca trava cadastro nem autorização — sempre foi
    só um aviso). O aviso "⚠ sem placa" continua aparecendo SÓ em nota de
    **manutenção** (veículo) sem placa — como sempre foi. O que mudou: um
    fornecedor pode ser marcado **"🚫🚚 Placa NÃO obrigatória"** (aba Padrões),
    e aí o gestor NÃO vê "sem placa"/campo de preencher e o admin vê o selo
    neutro **"placa não obrigatória"** (na lista e no detalhe da nota).
    Migration **0027** adiciona `fornecedores.placa_dispensada` (0/1);
    `placa_obrigatoria` (o opt-in antigo) virou LEGADO (coluna morta). Regra
    `placa_ausente = placa vazia && gestor é manutenção && !placa_dispensada`
    nos 4 pontos (cadastro, `PUT /:id`, `PUT /:id/placa`, override do
    enviar-lote); `/analisar` só avisa se o gestor SUGERIDO é manutenção e o
    fornecedor não é dispensado; `/analisar` devolve `fornecedor_placa_dispensada`
    (pro preview/lote). GET `/api/notas` e `montarNotaDetalhe` devolvem
    `fornecedor_placa_dispensada` (pro selo neutro do admin).
    ⚠️ **ERRO INICIAL (corrigido no mesmo dia):** a 1ª versão publicada fez
    TODA nota sem placa avisar (opt-out global) — virou barulho em fornecedor
    sem veículo. O Guilherme esclareceu: placa nunca obrigatória; o flag só
    SERVE PRA ESCONDER o "sem placa". Revertido pro gatilho de manutenção +
    flag que suprime.
  - **Item 4 — ver/editar o resumo da nota:** rota `PUT /api/notas/:id/resumo`
    (trim, ≤500, vazio→null, auditado `resumo_editado` antes/depois, não audita
    à toa quando não muda). No detalhe da nota, a frase ✨ do cabeçalho virou
    editável inline (✏️ editar / ＋ escrever / Salvar-Cancelar-Limpar). A fila
    lê `resumo_ia` ao vivo → dá pra corrigir até já enviado.
  - **Item 5 — busca global (⌘K / Ctrl+K):** lupa ao lado da marca "AutorizaNF"
    abre uma paleta (`components/BuscaGlobal.tsx`): **Ir para** (áreas filtradas
    por papel) + busca AO VIVO (debounce 250ms, guard por reqId) de **Notas**
    (nº/emitente/chave) e **Fornecedores** (nome/apelido/CNPJ, casa o grupo
    matriz/filial), reusando os endpoints `busca` já existentes. Teclado ↑↓/
    Enter/Esc; clique navega pro detalhe.
  - **Item 6 — resumo PADRÃO do fornecedor:** campo dedicado
    `fornecedores.resumo_padrao` (migration **0027**, junto do placa_dispensada)
    — um texto fixo que vira o resumo de TODA nota nova do fornecedor (ex.:
    METAORA → "checklist mensal"). Pré-preenche `resumo_ia` no cadastro (a IA
    em background NÃO sobrescreve); fallback na fila (`resumo_ia ?? resumo_padrao`);
    editável por nota pelo item 4. **Substituiu** o "usar observação como resumo"
    que o item 3 tinha cogitado (Observações voltou a ser só anotação interna) —
    decisão de convergência, alinhada com o Guilherme (o campo dedicado é mais
    claro). Campo "📝 Resumo padrão" na aba Geral do fornecedor.
  - **Validação:** `tsc` limpo (API+web), **10/10 suítes** (`testa-tokens` novo),
    build do web limpo (bundle → workers.dev, sem localhost); **e2e local**
    (wrangler dev + curl): item 3 (queries da política/fila/lote + GET com as
    colunas novas), item 4 (editar/limpar/401/404/400 + auditoria), item 6
    (PUT/GET resumo_padrao, POST real de nota → resumo_ia = resumo padrão do
    fornecedor sem a IA sobrescrever, fallback na fila); e **no navegador**
    (preview local, sessão injetada pra não digitar senha): lupa + ⌘K + áreas
    por papel + busca ao vivo (notas E fornecedores) + navegação por clique/
    Enter, console limpo, e a UI dos toggles do item 3/6 no detalhe do
    fornecedor. `.env.local` temporário do teste foi apagado e conferido.
  - **PENDENTE (fora do lote, combinado de tratar à parte):** **regra
    transversal "IA nunca decide valor sozinha"** (escada regra por rótulo →
    IA tenta → se sem certeza marca "revisar valor") — mudança no pipeline de
    EXTRAÇÃO DE VALOR, ainda não feita.
  - **Teste manual pela UI fica pro Guilherme** (fluxo com PIN, placa exigida
    em nota nova, resumo padrão do fornecedor aparecendo pro gestor, busca ⌘K).
- [x] **Conversor XML → DANFE (documento auxiliar)** *(13/07/2026 — NO AR;
  migration **0028** aplicada em produção, API + Pages publicados, health/DB
  200 com 7 gestores, site 200 bundle sem localhost)*. Pedido do Guilherme:
  "gere o Danfe baseado no xml quando eu importar XML". NF-e (modelo 55) só;
  CT-e/DACTE fica pra depois.
  ⚠️ **Quirk do deploy:** o `migrar.ps1` aplicou a 0028 mas o exit 255 (stderr
  do PowerShell) interrompeu ANTES de registrar no `_migrations` — tive que
  rodar `INSERT OR IGNORE INTO _migrations (nome) VALUES ('0028_nota_danfe.sql')`
  à mão. Sempre confirmar `SELECT count(*) FROM _migrations WHERE nome='NNNN...'`
  depois de aplicar; se faltar, registrar à mão (senão a próxima migração
  tenta re-aplicar e dá "duplicate column").
  O DANFE é documento AUXILIAR (o legal é o XML autorizado) — o sistema só o
  RE-DESENHA a partir do XML pra visualização (o XML cru não abre no celular).
  - **`lib/danfe-dados.ts`** (`montarDanfeNFe`): extrai do XML TODOS os campos
    do DANFE (emitente completo, destinatário, local de entrega, itens com
    NCM/CST/CFOP/un/qtd/vUnit/vTotal/desc/ICMS/IPI/infAdProd, totais com
    PIS/COFINS/II/FCP/ICMS-UF-dest-remet/trib-aprox, transporte). Reusa os
    helpers do parser-fiscal (agora exportados: texto/objeto/lista/
    valorParaCentavos). Devolve null pra CT-e (cai no fallback sem DANFE).
  - **`lib/codigo-barras.ts`** (`code128cPattern`): Code128-C da chave (44
    dígitos). Tabela oficial + DV; testado com vetores conhecidos + integridade
    (cada padrão soma 11 módulos; stop 13). ⚠️ Não testado em leitor FÍSICO —
    pra aprovação interna serve; validar com scanner se precisar.
  - **`lib/danfe-pdf.ts`** (`gerarPdfDanfe`): desenha no estilo clássico
    (danfeonline) — fonte serifada Times, canhoto, cabeçalho de 3 colunas com
    a caixinha "1" entrada/saída + código de barras + chave, cálculo do imposto
    completo, transportador, tabela de produtos com separadores pontilhados +
    preenchimento, dados adicionais em 2 colunas (Informações Complementares |
    Reservado ao Fisco), rodapé "Impresso em". Multipágina. pdf-lib (roda no
    Worker). Estilo aprovado pelo Guilherme conferindo o PDF de exemplo.
  - **Fluxo (routes/notas.ts):** `gerarEGuardarDanfe()` (helper) desenha →
    guarda no R2 (`danfe/{ano}/{id}.pdf`) → grava `notas.danfe_r2_key`
    (migration **0028**). Roda em BACKGROUND (`waitUntil`) no `POST /notas`
    quando o arquivo é XML de NF-e (não trava a importação). `GET /:id/danfe`
    (admin) serve o PDF; `POST /:id/gerar-danfe` (re)gera pras notas XML
    ANTIGAS (botão), auditado `danfe_gerado`. O DELETE da nota apaga o DANFE
    do R2 junto.
  - **Gestor (publico.ts):** a fila devolve `tem_pdf=true` quando há PDF OU
    DANFE; `GET /:token/arquivo` serve o DANFE quando o documento é XML (mesmas
    guardas: token ativo + passe pós-PIN). O "📄 Ver a nota" passou a funcionar
    pra nota que entrou só em XML.
  - **Admin (DetalheNota):** card Arquivos ganhou "📄 Ver DANFE" (quando existe)
    + "Ver XML" + "🧾 Gerar DANFE" (nota XML sem DANFE). `caminhoDanfe`/
    `gerarDanfeNota` no api.ts, `useGerarDanfe` nos hooks.
  - **Validado:** `tsc` limpo (API+web), **11/11 suítes** (`testa-danfe` nova,
    89 asserções: extração do XML rico + fixture + Code128), build limpo; e2e
    local (wrangler dev + curl): cadastro de XML → DANFE gerado em background
    (`danfe_r2_key` gravado), download admin 200 %PDF, 401 sem sessão, backfill
    `/gerar-danfe` + auditoria, fila `tem_pdf=true`, `/arquivo` público
    servindo o DANFE. **PENDENTE:** aplicar a **0028** em produção
    (`migrar.ps1` ANTES do deploy) + publicar. CT-e/DACTE numa próxima fatia.
- [x] **Área Lembretes (agenda pessoal privada)** *(14/07/2026 — NO AR;
  migrations **0031** e **0033**; entregue em 3 fatias)*. Pedido do Guilherme:
  uma agenda dele, separada do sino. **É PRIVADA por usuário** — toda consulta
  filtra por `c.get('usuario').id` e ninguém vê o lembrete do outro. Por isso
  a rota entra no `index.ts` só com `exigirAutenticacao`, **sem**
  `bloquearLeituraSomente`: até o visualizador gerencia a própria lista.
  Decisão de design: **NÃO usar a Central de Avisos** (o sino é COMPARTILHADO,
  sem dono) — o aviso é um badge próprio no menu.
  - **Fatia 1 — CRUD** (migration **0031**): tabela `lembretes`. Um mesmo
    registro serve pra tarefa solta ("ligar pro contador") e pra fatura que
    repete todo mês ("aluguel dia 10"), controlado pelo liga/desliga
    `repete_mensal` (que troca `data` por `dia_mes`). Mensal usa
    `pago_referencia` ('AAAA-MM' do último mês pago → volta a cobrar sozinho no
    mês seguinte); data única usa `concluido`. Tela `/lembretes` + link no menu.
  - **Fatia 2 — badge/aviso** (sem migration): helper `derivar()` calcula
    `resolvido` + `chegando` (entrou na janela `dias_antes` antes do dia,
    inclui atrasados; mensal limita o dia ao último do mês, ex. 31 em fev;
    lembrete sem prazo nunca "chega"). `GET /api/lembretes/contador` alimenta o
    badge âmbar no menu (polling 60s; a chave `['lembretes','contador']` é
    prefixo de `['lembretes']`, então toda mutação revalida o badge).
  - **Fatia 3 — casar a fatura com a nota REAL** (migration **0033**): o
    lembrete pode apontar pra um fornecedor e a lista mostra "✅ Nota chegou —
    NF X · R$ Y" (link pro detalhe) quando a nota dele entrou no mês.
    **Decisão do Guilherme: só AVISA — nada resolve sozinho** (nota chegou ≠
    nota paga; marcar pago segue manual). Guardamos o **CNPJ**
    (`lembretes.fornecedor_cnpj`), não o id do cadastro: é o que a nota carrega
    em `emitente_cnpj`, sobrevive a merge/recadastro de fornecedor e cai no
    índice `idx_notas_emitente_cnpj` que já existe. `notasDoMesPorCnpj` busca a
    nota mais recente de cada CNPJ **numa viagem só** (`db.batch` em blocos de
    50 — teto de parâmetros do D1 + a regra de ouro de performance), ignora
    `recusada`, e resolve o mês no **fuso do Brasil**
    (`strftime('%Y-%m', criada_em, '-3 hours')` — `criada_em` é UTC; sem isso a
    nota cadastrada às 22h do dia 31 cairia no mês seguinte).
  - **Validado:** tsc limpo (API+web), 11/11 suítes, `deploy.ps1 -Validar` OK;
    **e2e local** (wrangler dev + curl): CNPJ pontuado normaliza, CNPJ inválido
    400, nota recusada e nota do mês passado NÃO contam, os dois casos de fuso
    (30/06 23h BR fora de julho / 31/07 22h BR dentro), desvincular com `null`.
    Migrations 0033 (+0032, que estava pendente) aplicadas e **registradas** no
    remoto, deploy API+Pages, health/DB 200 (8 gestores), `/api/lembretes` 401
    sem login. **Teste manual pela UI fica pro Guilherme.**
  - ⚠️ **Banco LOCAL desalinhado (corrigido 14/07):** o `_migrations` local
    tinha parado na 0017 embora as tabelas até a 0028 já existissem → o
    `migrar.ps1 -Local` quebrava com "table já existe". Registrei 0018–0028 à
    mão (`INSERT OR IGNORE INTO _migrations`); o local está em 33/33.
- [x] **Valor BRUTO x LÍQUIDO na NFS-e** *(14/07/2026 — NO AR; migration
  **0032**)*. Numa NFS-e o valor dos serviços (BRUTO) pode ser maior que o que
  a empresa realmente paga (LÍQUIDO), por causa das retenções de ISS/IR/INSS/
  PIS/COFINS. O que importa pro pagamento e pro aprovador é o LÍQUIDO.
  - **Regra que vale pra sempre:** `notas.valor` é o CANÔNICO e é o **LÍQUIDO**
    — é ele que corre na fila a pagar, na guia, no score, no SLA e na tela do
    gestor. `notas.valor_bruto` (0032) só é preenchido quando é **MAIOR** que o
    líquido; ou seja **`valor_bruto != NULL` ⟺ há retenção**. NULL = sem
    retenção / NF-e / CT-e. **O gestor NUNCA vê o bruto** (conferido: a rota
    pública não expõe o campo) — é conferência do admin.
  - **Backend** (feito de manhã, publicado só à tarde): a IA extrai bruto e
    líquido (`ia-extracao.ts`, `valoresBrutoLiquido`), `parser-pdf.ts` e
    `/analisar` devolvem os dois, `POST /notas` valida (centavos inteiros) e só
    guarda o bruto se for maior que o líquido.
  - **Frontend** *(a metade que faltava, feita 14/07 à tarde)*: **Nova nota** —
    rótulo virou "Valor a pagar — líquido (R$)" + campo "Valor bruto (R$)" com
    a faixa `FaixaRetencao` mostrando a conta ao vivo; **ImportarLote** repassa
    `valor_bruto` (sem isso o lote PERDIA a retenção que a IA leu); **detalhe
    da nota** mostra o líquido em destaque + "Bruto X · retenção Y" embaixo;
    **editor** (`PUT`) ganhou o campo pra corrigir/limpar.
  - **Invariante protegida no `PUT /api/notas/:id`** (a rota não conhecia o
    campo): bruto enviado igual/menor que o líquido → **400** (era descarte
    silencioso); e se o admin baixa só o LÍQUIDO deixando o bruto antigo sem
    sentido, o bruto é **zerado** (senão a tela mostrava retenção NEGATIVA), com
    antes/depois na auditoria.
  - **Validado:** tsc limpo (API+web), 11/11 suítes, bundle limpo; **e2e local**
    (wrangler dev + curl): cadastro com retenção grava 100000/92000, bruto igual
    ao líquido grava NULL, bruto quebrado 400; no PUT os 4 casos (400 explícito,
    corrigir, limpar, zerar automático ao subir o líquido — com auditoria
    `105000 → null`); rota pública sem `valor_bruto`. Deploy API+Pages,
    health/DB 200 (8 gestores), site 200. **Teste manual pela UI fica pro
    Guilherme** (cadastrar uma NFS-e real com retenção e conferir a conta).
  - ⚠️ **Quase deu ruim:** a 0032 ficou PENDENTE no D1 remoto o dia todo
    enquanto o código que a usa já estava escrito. O deploy das 10:58 salvou por
    cronologia (foi antes do código existir) — se tivesse ido ao ar, TODO
    cadastro de nota daria 500 (`no such column: valor_bruto`). Reforça a regra:
    **`migrar.ps1` remoto ANTES do `deploy.ps1`, sempre**, e conferir o
    `_migrations` depois.
- [~] **Papel "estoque" (fila compartilhada) — EM ANDAMENTO, ainda NÃO
  deployado** *(16/07/2026; migrations 0034/0035/0036 aplicadas SÓ no banco
  LOCAL)*: papel novo `estoque` (Thales/Vinícius etc., login próprio) que só vê
  a **fila de estoque compartilhada** — todos do estoque veem as mesmas notas.
  - **Fatia 1 (papel+login, já estava pronta do outro Claude):** papel
    `estoque` no CHECK de `usuarios` (migration **0034**, recria a tabela);
    `bloquearEstoque` no `middleware/autenticacao.ts` barra o resto do admin;
    `/api/estoque` liberada pra estoque+operador+ (`exigirPapel`); login
    redireciona pra `/estoque` (`Login.tsx`), `RequireAuth` guarda. `ehEstoque`
    em `lib/usuarios.ts` (API) e `lib/permissoes.ts` (web).
  - **Fatia 2 (direcionar pro estoque, já estava pronta):** nota "de estoque" é
    **bloqueada** de ir pro gestor (enviar-whatsapp e enviar-lote) — fica
    `recebida` até o estoque decidir.
  - **Fatia 3 (tela + ações, FEITA nesta sessão):** `routes/estoque.ts` ganhou
    `POST /:id/autorizar` (estoque é o **aprovador FINAL** → vira `autorizada`,
    segue pro financeiro; NÃO grava respondida_em/ressalva, mesma lição do
    autorizar-admin — senão bagunça SLA/score), `POST /:id/recusar` {motivo≥3},
    `POST /:id/codigo` (ação **separada** da decisão — grava `codigos_itens`,
    mesma validação do gestor) e `GET /:id/arquivo` (serve PDF/DANFE só de nota
    de estoque; XML cai no DANFE). Tela `pages/AreaEstoque.tsx` (mobile-first,
    fora do Layout admin): fila, ver documento, itens, campo de código 📦
    quando pede, Autorizar/Recusar. Todas as transições atômicas (409 se já
    respondida).
  - **Fatia 4 (sininho, FEITA):** cada ação do estoque cria aviso
    `estoque_acao` (novo TipoAviso) pro admin — "autorizou/recusou/conferiu com
    código". Precisou da migration **0035** (recria `avisos` pro CHECK aceitar
    o tipo novo — senão `criarAviso` engolia o erro em silêncio).
  - **Rota vs código separados (FEITO nesta sessão, pedido do Guilherme —
    migration 0036):** ANTES a flag `estoque` fazia DUAS coisas (roteava pro
    estoque E pedia código), o que impedia uma nota de GESTOR de pedir código.
    Agora `notas/fornecedores.rota_estoque` (0/1) decide a **ROTA** (fila do
    estoque) e `estoque` fica SÓ como "pede código" (vale pra gestor OU
    estoque). O **"aprovador padrão" do fornecedor** ganhou a opção **"📦
    Estoque (fila compartilhada)"** no seletor (FornecedorDetalhe aba Padrões E
    a lista de Fornecedores, valor sentinela `__estoque__`) — escolher isso liga
    `rota_estoque=1` e zera o destinatário de gestor (exclusivos). `/analisar`
    devolve `fornecedor_rota_estoque` → preview da Nova nota e do lote mostram
    "📦 Vai pra fila do Estoque". Isso conserta a regressão da Fatia 2 (nota só
    com 📦 agora volta a poder ir pro gestor).
  - **Validado (LOCAL):** tsc limpo (API+web), 11/11 suítes, build sem
    localhost; e2e por curl: estoque barrado de `/api/notas` (403), fila só com
    as notas roteadas, 3 ações (código por item/geral, recusar, autorizar) +
    409 em reautorizar + aviso no sininho conferido no banco; roteamento por
    `rota_estoque` (fornecedor E override por nota) na fila E no bloqueio do
    gestor, nota "só código" volta a passar pro gestor.
  - **NO AR (16/07/2026):** as migrations 0034/0035/0036 JÁ estavam aplicadas
    em produção (confirmado no `_migrations`); deploy API+Pages feito, health/DB
    200 (8 gestores). **Teste manual pela UI fica pro Guilherme** (criar login
    do estoque em Configurações→Usuários, marcar um fornecedor como aprovador
    "📦 Estoque", lançar nota dele e ver cair na fila `/estoque`).
  - **Resumo compacto/expansível na tela do estoque** *(16/07/2026, no ar; SÓ
    frontend, `AreaEstoque.tsx`, sem migration)* — pedido do Guilherme (cada
    nota aparecia grande demais): fila enxuta = cada nota FECHADA vira um card
    compacto (bolinha 📦 quando pede código / 📄 senão + emitente + "X peças"
    quando >1 + etiqueta "📦 código pendente/registrado" + valor + "Abrir ›").
    Clicar EXPANDE no mesmo tamanho de antes com tudo (resumo IA, dados,
    placas, itens, ver documento, campos de código POR PEÇA, Autorizar/Recusar,
    observação opcional) + barra "Recolher ⌃" pra fechar. O código por peça já
    funcionava (SecaoCodigo). tsc limpo, deploy.ps1 (11 suítes).
- [x] **Página permanente do aprovador (/p/:token) + modo "aviso" no envio**
  *(16/07/2026 — NO AR; SEM migration; feito com 3 forks paralelos + parte
  local)*: cada aprovador (menos gestores de manutenção, que ficam no fluxo
  atual — o Guilherme quer algo diferente pra eles depois) ganhou uma "aba"
  própria estilo área do estoque, num link FIXO.
  - **Token permanente DERIVADO, sem banco:** `tokenPaginaAprovador(gestorId,
    TOKEN_SECRET)` em `lib/tokens.ts` = HMAC hex 64 do id do gestor — o link
    `/p/<token>` é sempre o mesmo e é reconstruível a qualquer momento.
    Resolver = comparar contra todos os gestores ativos (poucos). ⚠️ Revogação
    individual não existe (precisaria de nonce por gestor); trocar o
    TOKEN_SECRET troca todos.
  - **`routes/aprovador.ts` (público, rate limit 30/min):** GET /:token
    (precisa_pin), POST /:token/fila {pin} (PIN com bloqueio persistido, chave
    `pin:<gestorId>` COMPARTILHADA com o magic link; lista `recebida` +
    `enviada_gestor` do gestor, EXCLUINDO rota de estoque; devolve
    `acesso_arquivos` — passe importado de `./publico`, agora exportado),
    POST /:token/responder (atômico, motivo ≥10, ressalva opcional,
    `codigos_lista` livre, auditoria com `origem:'pagina_aprovador'`, grava
    respondida_em — é o gestor decidindo; nota `recebida` respondida aqui fica
    fora do SLA por não ter token), GET /:token/arquivo (passe pós-PIN,
    PDF→DANFE→XML).
  - **Modo 'aviso' no enviar-lote:** corpo aceita `modo:'link'|'aviso'`. TUDO
    da mecânica fica igual (status, token novo, eventos, lotes — SLA
    preservado, magic link segue de fallback); só a MENSAGEM muda: aviso =
    "você tem N notas novas" + link /p/ permanente
    (`montarMensagemAviso`/`montarLinkWhatsAppAviso` em notificacao.ts).
    Manutenção e destino de delegação SEMPRE recebem a mensagem normal.
    `enviados[]` ganhou `modo_aviso`; evento link_enviado ganha `modo:'aviso'`.
  - **Frontend:** `PaginaAprovador.tsx` (rota `/p/:token`, pública, lazy) —
    PIN simples (input numérico grande) → fila compacta expansível igual à
    AreaEstoque, com autorizar (obs opcional = ressalva + códigos livres
    quando pede_estoque)/recusar/ver documento. `ModalConfirmarEnvio` ganhou a
    escolha "📤 Link de autorização" vs "🔔 Só avisar (página do aprovador)";
    ModalResultado marca "· 🔔 aviso" por gestor.
  - **Validado:** tsc limpo (API+web), 11/11 suítes, deploy.ps1 completo,
    smoke em produção (token inválido → 404). **Teste manual pela UI fica pro
    Guilherme** (enviar um lote no modo aviso pra um aprovador avulso com PIN
    e abrir a página /p/ pelo WhatsApp).
  - **Ideias pendentes:** página diferente pros gestores de manutenção (a
    definir com o Guilherme).
- [x] **Botão "copiar link da página" no card do aprovador** *(17/07/2026 —
  NO AR; SEM migration)*: em Configurações → Outros aprovadores, cada card
  ativo ganhou a caixinha "Página do aprovador" com **"🔗 Copiar link da
  página"** — copia o link permanente `/p/…` pro clipboard (fallback
  `execCommand` pra navegador sem clipboard API).
  - **Rota admin `GET /api/gestores/:id/link-pagina`** (`routes/gestores.ts`):
    deriva o token com `tokenPaginaAprovador` + `normalizarBaseUrl` (mesma
    trava do "link sempre válido"); **400** pra gestor de manutenção (segue no
    magic link) e pra aprovador **inativo** (a página dele nem resolve — o
    /p/ só compara contra gestores ativos); 404 inexistente.
  - Validado: `deploy.ps1` completo (tsc + 11/11 suítes + bundle limpo);
    e2e local (wrangler dev + curl): link do avulso resolve na rota pública
    `/api/aprovador/<token>` (200), manutenção 400, inativo 400 e volta ao
    reativar, inexistente 404, sem sessão 401; smoke em produção (rota nova
    401 sem sessão). **Teste manual pela UI fica pro Guilherme** (clicar
    copiar e abrir o link no celular).
- [x] **Reforma do Custo — Fase 1 "verdade nos dados"** *(25/07/2026 — NO AR;
  migration **0055** aplicada e registrada no remoto ANTES do deploy; só API,
  web intocado)*. O cardápio completo da reforma (pesquisa VMRS/Decisiv/SAP +
  ideias) está em `IDEIAS_CUSTO_2026-07-25.md` na raiz. Nesta fase:
  - **GTIN (cEAN) capturado e VALIDADO** (`normalizarGtin` em
    `parser-fiscal.ts`: 8/12/13/14 dígitos + dígito verificador mod-10
    conferido; "SEM GTIN"/inválido → null). Campo novo em `ItemNota` e coluna
    `nota_itens.gtin` (+ índice parcial).
  - **Trio TRIBUTÁVEL capturado** (`uTrib`/`qTrib`/`vUnTrib` →
    `unidade_trib`/`quantidade_trib_e4`/`valor_unitario_trib_e6`): a SEFAZ
    garante qCom×vUnCom = qTrib×vUnTrib, então o preço na unidade mais
    granular e o fator de embalagem (1 CX = 12 UN) vêm auditados de graça.
  - **Comparação usa o tributável quando existe**: helper único
    `precoEQuantidadeEfetivos` (`custo-consulta.ts`) decide a preferência pra
    TODO o motor — histórico das lentes (`derivarItens`), aviso de preço na
    entrada (`avaliarCustoDaNota`) e preços acordados (`avaliarAcordadosDaNota`).
    "R$ 240 a caixa de 12" vira R$ 20/UN comparável. Nota antiga (colunas
    nulas) cai no comercial, como antes.
  - **Escada de identidade com GTIN** (`canonico.ts`): chave `g:<gtin>` na
    item_canonico_chave é o degrau 1 (acima de CNPJ+código e da chave
    ncm|nome|unidade); item resolvido por QUALQUER degrau ganha o carimbo g:
    pro futuro. Provado no e2e: 2 fornecedores com nome E NCM diferentes,
    mesmo GTIN → mesmo canônico. A contagem "2+ chaves = merge manual"
    (identidade_confirmada) EXCLUI chaves g: (`WHERE chave NOT LIKE 'g:%'`) —
    senão o selo mentiria.
  - **Unidade CJ/CONJ/CJTO → JG** no `unidadeCanonica` (conjunto = jogo; CJ
    ficava fora do mapa e virava balde isolado). KIT segue separado.
  - **INSERT de nota_itens centralizado** em `lib/nota-itens.ts`
    (`stmtInserirNotaItem`) — os 3 pontos que gravavam o SQL à mão (POST
    /notas, importação DFe, Reconstruir histórico) agora usam o helper e não
    divergem mais.
  - **Validado:** 17/17 suítes (novos testes em testa-parser [GTIN/DV/trio,
    invariante da SEFAZ], testa-canonico [escada, carimbo g:, CJ=JG] e
    testa-custo [precoEQuantidadeEfetivos, CJ→JG]); tsc limpo; e2e local
    (wrangler dev + curl: cadastro de XML com cEAN/uTrib → colunas gravadas,
    chave g: registrada, prova de 2 fornecedores→1 canônico); deploy.ps1 -Api,
    health/db 200 (9 gestores).
  - **Pendências desta fase:** (1) notas XML ANTIGAS ficam sem gtin/trib até
    rodar o botão **"Reconstruir histórico"** (o re-parse do snapshot agora
    grava as colunas novas — 1 clique do Guilherme no admin resolve o
    backfill); (2) dinheiro inteiro no motor (o preço ainda vira float na
    derivação) fica pra frente.
- [x] **Reforma do Custo — Fase 1b: modelo honesto + monitor + lente "fora
  das contas"** *(25/07/2026 — NO AR; migration **0056** aplicada e registrada
  no remoto ANTES do deploy; API + web)*:
  - **Multi-placa no histórico por modelo CONSERTADO:** antes, nota com 2+
    placas ganhava o modelo da PRIMEIRA placa (o JOIN usa n.placa) —
    atribuição chutada. Agora `derivarItens` recebe o mapa da frota
    (`frotaParaModelo`/`SQL_FROTA_MODELO` em `custo-consulta.ts`, mesmo batch)
    e resolve honesto: todas as placas do MESMO modelo → modelo vale (ano só
    se igual em todas); modelos diferentes (cavalo+carreta) ou placa fora da
    frota → modelo/ano null (não chuta). Chamador sem frota mantém o
    comportamento antigo. Painel `custo-painel` também passa a frota.
  - **Monitor de gravação (0056):** falha ao gravar `nota_itens` (cadastro E
    importação DFe) agora gera aviso **`itens_nao_gravados`** no sino
    (severidade atenção, dedupe por nota; migration 0056 recria `avisos` com
    o CHECK estendido — ⚠️ baseada na **0053**, que já tinha
    robo_mudo/ingestao_atrasada/resumo_descartes/recorrente_sem_nota; a 0050
    NÃO era a versão mais recente do CHECK). Tipo novo no `TipoAviso`
    (API+web), no liga/desliga de Configurações e nos rótulos de Avisos.
  - **Lente "Fora das contas"** (grupo Panorama da tela Custo, rota
    `GET /api/custo/fora-das-contas`): mostra o que o motor NÃO conseguiu
    comparar e por quê — notas sem itemização por tipo (CT-e/NFS-e/PDF, com
    total R$), NF-e XML aguardando reprocesso (backfill), falhas de gravação
    abertas, itens sem identidade (sem NCM+sem canônico), itens sem preço
    calculável e notas com placas de modelos diferentes (resolvidas com a
    MESMA regra do motor). Princípio: truncamento silencioso lê como
    cobertura total — o sistema agora mostra a própria cegueira.
  - **Validado:** 17/17 suítes (10 casos novos de multi-placa em testa-custo),
    tsc limpo (API+web), e2e local (0056 aplicada, rota fora-das-contas com
    dados reais — 17 NFS-e sem itens/R$ 5.933, 3 XML pendentes —, INSERT com o
    tipo novo passa no CHECK) e **no navegador** (preview local com sessão
    injetada: lente renderiza os 6 cards, console limpo; `.env.local`
    temporário APAGADO e conferido antes do build). Deploy completo
    (deploy.ps1: API + Pages). **Teste manual pela UI fica pro Guilherme.**
- [x] **Reforma do Custo — Fase 3 (fatia 1): PÁGINA DO ITEM** *(26/07/2026 —
  NO AR; SEM migration; API + web)*: cada item canônico ganhou ficha própria em
  **`/custo/item/:id`** (`pages/ItemCusto.tsx`, rota lazy no App) — o "cada
  item com histórico de valor" pedido pelo Guilherme:
  - **Rota `GET /api/custo/item/:id`** (`routes/custo.ts`): UM batch (compras
    da nota_itens + chaves do canônico + frota) derivado em memória —
    identidade (gtins, nº de chaves, confirmada = 2+ chaves NÃO-g:), resumo
    (mediana/mín/máx/última na **unidade dominante**, com `fora_da_unidade` e
    `sem_preco` DECLARADOS, nunca descartados calados), série mensal da
    mediana de preço, ranking por fornecedor (raiz de CNPJ, % vs melhor),
    aplicação conhecida (placas→modelos via frota), todas as compras (preço
    efetivo tributável, link pra nota) e os APELIDOS (descrições cruas por
    fornecedor — auditável, dá pra ver o que foi fundido).
  - **Tela:** cabeçalho com selos (NCM, unidade, categoria, **GTIN validado**,
    identidade confirmada), placar de preço, gráfico mês a mês (reusa
    `GraficoLinhaMeses`), tabela por fornecedor ("melhor 🏆" / +X%), chips de
    modelos onde a peça foi aplicada, tabela de compras e a lista de apelidos.
    Acesso: botão **📈** em cada linha da tela Itens (`ItensCanonicos.tsx`).
  - **Validado:** tsc limpo (API+web), 17/17 suítes (via deploy.ps1); **no
    navegador** (preview local + API local): a ficha do item de teste com 2
    fornecedores/mesmo GTIN mostrou selo GTIN, 2 CX→**24 UN** convertidas pelo
    trio tributável, ranking com os 2 fornecedores e os 2 apelidos diferentes
    da mesma peça; console limpo; `.env.local` temporário APAGADO e conferido.
    Deploy API+Pages, health/db 200, rota nova 401 sem sessão. **Teste manual
    pela UI fica pro Guilherme** (Custo → Itens → 📈 em qualquer item).
- [x] **Reforma do Custo — GARANTIA AUTOMÁTICA** *(26/07/2026 — NO AR;
  migration **0057** aplicada e registrada no remoto ANTES do deploy; API +
  web)*. Inspirada no warranty recovery do Trimble TMT: recompra da MESMA
  peça pro MESMO caminhão DENTRO do prazo de garantia = "NÃO PAGUE — acione a
  garantia da compra anterior".
  - **Migration 0057** (aditiva): `categorias_peca.garantia_dias` (null = sem
    controle). Campo "🛡 Garantia (dias)" no form de categorias
    (`CategoriasPeca.tsx`) + selo verde no cartão; CRUD valida 1–3650.
  - **Motor `recomprasEmGarantia`** (`lib/custo.ts`, puro, 9 testes): mesma
    mecânica da troca precipitada (pares consecutivos por placa+produto,
    mínimo 2 dias contra nota dupla da mesma manutenção, janela), mas contra
    `garantia_dias` — devolve `restavam_dias`, `valor_em_jogo` e frase com a
    NF anterior pra acionar. `carregarComprasDePeca` agora inclui compras de
    categoria com garantia mesmo NÃO-essencial (`intervalo_dias: 0` → fica
    fora da troca precipitada, entra só na garantia).
  - **Onde aparece:** lente **Trocas** ganha faixa VERDE em destaque no topo
    ("🛡 N recompra(s) DENTRO da garantia — R$ X que dá pra recuperar", com as
    duas NFs de cada caso); rota `/api/custo/trocas` devolve `garantias` +
    `valor_em_garantia`. No **cron diário**, `gerarAvisosTrocaPrecipitada`
    agora gera os avisos de garantia PRIMEIRO (título "🛡 EM GARANTIA: …",
    mesma chave de dedupe do par de notas → o caso em garantia sai com o tom
    forte e a troca comum não duplica por cima; reusa o tipo
    `troca_precipitada`, sem mexer no CHECK de avisos).
  - **Validado:** 342 verificações no testa-custo (9 novas: dentro/fora do
    prazo, sem garantia, mesmo dia, intervalo 0 fora da troca, ordenação por
    valor), tsc limpo (API+web), e2e local (0057 aplicada, PUT gravando
    garantia_dias=90, /trocas devolvendo o bloco novo), deploy.ps1 completo,
    health/db 200. **Teste manual pela UI fica pro Guilherme**: Custo →
    Frota → Por modelo → Categorias de peça → editar uma categoria e definir
    a garantia (ex.: turbina 90 dias) — recompra dentro do prazo aparece na
    lente Trocas e no sino no dia seguinte (cron 03:00).
- [x] **Reforma do Custo — MODELO CANÔNICO de veículo** *(26/07/2026 — NO AR;
  migration **0058** aplicada e registrada no remoto ANTES do deploy; API +
  web)*: "FH 460", "FH460 4X2" e "VOLVO FH-460 6X2T" agora podem virar UM
  grupo de verdade na comparação por modelo.
  - **Migration 0058** (aditiva): `veiculos.modelo_canonico` (TEXT, null =
    deriva de marca_modelo como sempre). SEM tabela nova/FK de propósito — o
    canônico é uma string SEMPRE gravada normalizada (os filtros que aplicam
    `normalizarModelo` por cima continuam batendo).
  - **`modeloEfetivo(modelo_canonico, marca_modelo)`** (`lib/custo.ts`) é o
    ÚNICO decisor, aplicado em TODOS os agrupamentos: `custoPorModelo`
    (lente por modelo), `frotaParaModelo`/`modeloDaLinha` (histórico de itens,
    multi-placa, página do item, fora-das-contas) e SQL_FROTA_MODELO/
    SQL_ITENS_HISTORICO (coluna nova nos SELECTs).
  - **Rotas** (`routes/veiculos.ts`, sessão): `GET /api/veiculos/modelos`
    (grupos EFETIVOS com contagem, tipos, grafias originais e selo
    "unificado") e `POST /api/veiculos/modelos/unificar` {de[], para} —
    normaliza o nome, resolve o modelo efetivo de cada veículo em memória e
    grava `modelo_canonico` em batch (auditado `modelos_unificados`). 1
    selecionado = renomear o grupo.
  - **Tela:** card recolhível **"🔗 Unificar modelos"** no topo de
    **Veículos** — lista os grupos (com as grafias dentro de cada um),
    checkboxes, nome do modelo unificado e confirmação.
  - **Validado:** tsc limpo (API+web), 17/17 suítes (via deploy.ps1); **e2e
    completo no navegador** (3 veículos semeados com grafias diferentes do
    FH 460 → seleção dos 3 grupos → unificar → virou "VOLVO FH 460 ·
    unificado · 3 veíc." e o banco mostrou modelo_canonico gravado nos 3;
    console limpo; seeds removidos; `.env.local` APAGADO e conferido).
    Migration 0058 remota + deploy API+Pages, health/db 200, rota nova 401
    sem sessão. **No uso real: Veículos → "🔗 Unificar modelos" — os 418 da
    frota devem render bons grupos pra unificar.**
- [x] **Reforma do Custo — aviso "PEÇA FORA DA APLICAÇÃO conhecida"**
  *(26/07/2026 — NO AR; migration **0059** aplicada e registrada no remoto
  ANTES do deploy)*: o histórico É o catálogo de aplicação — item que sempre
  foi comprado pro mesmo modelo e aparece pra outro vira aviso no sino (pega
  placa errada na nota, peça errada comprada, ou frota nova legítima).
  - **Motor puro `aplicacoesDivergentes`** (`lib/custo.ts`, 9 testes):
    conservador — só item com CANÔNICO e compra com modelo resolvido;
    aplicação "estabelecida" = 3+ compras anteriores concentradas em ≤2
    modelos (item comprado pra 3+ modelos é universal, nunca acusa); só
    novidade (janela 30 dias); dedupe por item+modelo novo.
  - **Aviso `aplicacao_divergente`** (migration 0059 recria `avisos` — ⚠️
    baseada na 0056, a versão mais recente do CHECK): gerado no **cron
    diário** (`gerarAvisosAplicacaoDivergente` em avisos.ts, chamado no
    scheduled do index.ts), severidade atenção, liga/desliga em Configurações
    (default ON), rótulos no sino/tela de Avisos.
  - **Validado:** 351 verificações no testa-custo (9 novas: acusa modelo
    novo, mesmo modelo/histórico curto/universal/antiga/sem dados não acusam,
    dedupe), tsc limpo (API+web), 0059 aplicada local+remoto com INSERT de
    prova no CHECK, deploy.ps1 completo, health/db 200. O aviso passa a
    aparecer conforme o histórico por modelo engrossar (depende de placa nas
    notas + frota cadastrada — e fica mais esperto depois de unificar os
    modelos na tela Veículos).
- [x] **Reforma do Custo — PPV ETIQUETADO (causa da variação)** *(26/07/2026 —
  NO AR; SEM migration; API + web)*: cada ofensor do PPV agora sai com o
  DIAGNÓSTICO da variação (padrão SAP/Oracle: alerta sem causa treina o
  usuário a ignorar alerta). Em `calcularPpv` (`lib/custo.ts`), por grupo:
  metade antiga × recente por data (mediana recente ≥ +10% pra todos =
  **'mercado'**, com o % na frase), metade de compras pequenas × grandes por
  quantidade (comprar mais sai ≥10% mais barato E o ofensor compra abaixo da
  mediana = **'volume'**), mediana por raiz de CNPJ (existe raiz ≥5% mais
  barata = **'fornecedor'**), senão **'sem_causa'** (= negocie). Ordem de
  resolução: mercado → volume → fornecedor. `OfensorPpv` ganhou
  `causa`/`causa_frase`; a lente PPV mostra o chip colorido (📈 mercado subiu /
  📦 volume baixo / 🏪 tem mais barato / ❓ negociar) com a frase no tooltip.
  Validado: 356 verificações (5 novas — os 4 diagnósticos + frase; o cenário
  'mercado' precisa de ofensor ASSIMÉTRICO: quem só comprou depois da alta),
  tsc limpo, deploy API+Pages, health/db 200.
- [x] **Reforma do Custo — DINHEIRO INTEIRO na derivação de preço**
  *(26/07/2026 — NO AR; SEM migration; só API)*: `precoUnitarioCentavos`
  (`lib/custo.ts`) agora ARREDONDA pra centavo inteiro na fonte — a divisão
  produzia float que escorria pra todo o motor (medianas, comparações,
  telas), contra a regra "dinheiro sempre inteiro". Erro máximo: meio centavo
  por unidade, irrelevante diante das tolerâncias de 5%+ das lentes. Fecha o
  furo 6 da análise da Fase 0. 1 assert ajustado (o diesel a 610,34c passou a
  esperar 610 inteiro), 17/17 suítes, tsc limpo, deploy só da API, health 200.
  - **Restam do cardápio** (IDEIAS_CUSTO_2026-07-25.md, melhor com mais
    volume de notas): fila de casamento com embeddings (Workers AI) e
    abrangência universal/por_modelo por peça com estatística.
- [x] **BACKFILL de produção do custo (o "Reconstruir histórico", executado
  por fora)** *(26/07/2026 — pedido do Guilherme "reconstrua e garanta que
  está tudo certo")*: as 216 NF-e de XML de produção foram REGRAVADAS na
  nota_itens com as colunas novas (gtin validado + trio tributável) e os
  canônicos reatribuídos pela escada com GTIN. **Por que por fora:** a rota
  `POST /reprocessar-itens` exige sessão admin (só o Guilherme tem a senha) e
  o critério dela (`descricao_base IS NULL`) NÃO repega nota já migrada — que
  nunca ganharia gtin/trib pelo botão. **Como:** pipeline offline com wrangler
  — backup completo (nota_itens/chaves/canônicos no scratchpad) → dump das
  notas-alvo + mapas de identidade → download dos 216 snapshots do R2 →
  `scripts/gera-backfill-custo.ts` (roda o MESMO parser e o MESMO
  `planejarCanonicos` do sistema; todo texto HEX-encodado
  `CAST(unhex() AS TEXT)` porque o --command corrompe acento; blocos ~7KB com
  DELETE+INSERTs de cada nota indivisíveis) → 123 blocos aplicados via
  `node node_modules\wrangler\bin\wrangler.js` DIRETO (⚠️ o shim do npx
  estoura "linha de comando muito longa" em ~7KB; o node direto aguenta 32KB).
  - **Resultado verificado:** 123/123 blocos ok; itens 974 (805 regravados +
    169 de notas fora do alvo/novas do robô — conta fechada ANTES de aplicar);
    **gtin 7 → 281**, **trio tributável 7 → 871**; 0 itens sem canônico;
    **0 canônicos novos** (identidades e merges manuais preservados); 250
    chaves `g:`; 0 notas-alvo sem itens; 0 duplicatas (nota_id,indice);
    acento intacto no banco ("ÓLEO DIESEL B S10"). Ainda não há GTIN
    repetido ENTRE fornecedores — os carimbos ficam prontos pro primeiro
    cruzamento. Banco local limpo do resíduo de teste.
  - O script `gera-backfill-custo.ts` fica em scripts/ como ferramenta de
    manutenção (re-rodável; só regrava nota cujo parse RENDE itens).
- [~] **Mapa do Brasil + inteligência regional de fornecedores — EM
  ANDAMENTO** (plano completo em `PLANO_MAPA_FORNECEDORES_2026-07-26.md`, 6
  fases; decisão do Guilherme 26/07: **"mesma região" = mesma CIDADE, senão
  mesmo ESTADO** — sem raio de km; demais decisões por default).
  - [x] **Fase 1 — fundação geográfica** *(26/07/2026 — NO AR; migration
    **0060** aplicada e registrada no remoto ANTES do deploy; só API)*:
    - Parser captura `enderEmit` da NF-e/CT-e: **`emitente_cmun`** (código
      IBGE 7 dígitos, VALIDADO pela SEFAZ — rejeições 272/273),
      `emitente_municipio` (xMun) e `emitente_cep` (8 dígitos normalizado).
      Persistidos no POST /notas e na importação DFe. PDF/NFS-e ficam null
      (fallback CEP/IA é evolução).
    - **Tabela `municipios`** (0060): 5.571 municípios do IBGE com lat/lng
      (CSV MIT kelvins/municipios-brasileiros; UF derivada dos 2 primeiros
      dígitos do código). Seed carregado POR FORA em blocos hex (5.570
      INSERTs não passam pelo migrar.ps1) — `scripts/gera-seed-geo.ts`.
    - **`fornecedores.cmun/municipio`**: derivados da nota MAIS RECENTE do
      CNPJ (`memorizarFornecedor` ganhou o 5º parâmetro; a mais nova vence —
      fornecedor que muda de endereço atualiza sozinho).
    - **Backfill**: os 216 snapshots já baixados renderam geo pra TODAS as
      216 notas XML + 135 fornecedores localizados. 145/145 blocos ok.
    - **Verificado em produção:** 5.571 municípios, 216 notas com cmun, 135
      fornecedores com cmun, acento intacto ("Chapecó"), JOIN
      fornecedores×municipios funcionando ("Cuiabá"). 134 testes do parser.
    - ⚠️ O migrar.ps1 deu o crash intermitente de novo ("banco TEM dados mas
      não tem _migrations") — é MENTIRA do crash; conferir `SELECT COUNT(*)
      FROM _migrations` e reexecutar, como documentado.
  - [x] **Fase 2 — O MAPA** *(26/07/2026 — NO AR; SEM migration; API + web)*:
    lente **"Mapa do Brasil"** no grupo Fornecedores da tela Custo.
    - **Asset `apps/web/src/lib/mapa-brasil.ts`** (~270KB, chunk lazy): os 27
      estados como paths SVG, GERADOS do GeoJSON público
      (giuliano-macedo/geodata-br-states) pelo conversor `conv-mapa.mjs`
      (scratchpad — decimação de pontos + projeção equiretangular linear;
      exporta `projetarMapa(lat,lng)` pra plotar pontos NO MESMO espaço).
      Zero lib de mapa, zero serviço externo.
    - **Rota `GET /api/custo/mapa?dias=`**: gasto/notas/fornecedores por UF
      (choropleth) + `pontos` (fornecedores com cmun × municipios → lat/lng,
      gasto e notas por CNPJ) + `sem_localizacao` DECLARADO (NFS-e sem cMun).
    - **`components/MapaBrasil.tsx`**: choropleth (cor ∝ √gasto — senão SP
      esmaga tudo), bolhas âmbar (área ∝ gasto, tooltip nome/município/
      gasto), clique no estado → painel lateral com os fornecedores da UF
      (link pro detalhe); sem seleção → Top estados.
    - **Validado no navegador** (API+web locais): 27 paths desenhados, lente
      com dados reais (SP/SC/MT...), bolha de teste em Chapecó caiu na
      posição matematicamente certa (x428/y652), tooltip ok, console limpo;
      `.env.local` APAGADO e conferido. Deploy API+Pages, health 200, rota
      401 sem sessão.
  - [x] **Fase 3 — ranking regional bayesiano** *(26/07/2026 — NO AR; SEM
    migration)*: motor puro **`rankingRegional`** (`lib/custo.ts`, 7 testes) —
    nota 0–100 = 50% preço relativo aos VIZINHOS da mesma UF (ratios
    preço/mediana regional do item, só itens com 2+ raízes na UF, mínimo 3
    ratios) + 35% confiabilidade (score existente com MÉDIA BAYESIANA, prior =
    média da região, C=3 — 1 nota boa não desbanca 30) + 15% volume 12m (log).
    Sem preço comparável → pesos 70/30 e selo `poucos_dados` ("* nota
    conservadora"). A rota `/api/custo/mapa` computa por RAIZ de CNPJ
    (carregarItensHistorico + notas decididas + calcularScoreFornecedor) e os
    `pontos` ganham ranking/preco_score/confiabilidade; o painel da UF no
    MapaBrasil ordena pelo ranking com chip colorido e 🏆 no primeiro.
    Validado: 363 verificações, tsc limpo, deploy API+Pages, health 200.
    **Teste visual pela UI fica pro Guilherme** (Custo → Fornecedores → Mapa →
    clicar num estado).
  - [x] **Fase 4 — "DAVA PRA COMPRAR MAIS PERTO"** *(26/07/2026 — NO AR; SEM
    migration; API + web)* — o coração do pedido do Guilherme:
    - `SQL_ITENS_HISTORICO`/`ItemHistorico` ganharam `cmun`/`municipio` (0060),
      então TODA lente passa a saber a cidade do fornecedor.
    - **Motor puro `oportunidadesRegionais`** (`lib/custo.ts`, 13 testes):
      agrupa (canônico|unidade|nível|região) → mediana por RAIZ de CNPJ; o mais
      barato da região é a referência e cada raiz ≥5% acima vira oportunidade
      com `economia = (mediana_caro − mediana_barato) × unidades`.
      **CIDADE primeiro** (nível forte, via cmun); só cai pro ESTADO quando não
      há vizinho na cidade — e o mesmo par (item, fornecedor) NUNCA sai
      duplicado nos dois níveis. Salvaguardas: só item com canônico, unidade
      idêntica, vizinho com 3+ compras, `filtrarArtefatosDeEscala`,
      matriz×filial não competem (raiz), nível sempre DECLARADO.
    - **Rota `GET /api/custo/oportunidades-regiao`** (filtros/busca/paginação
      padrão) devolve economia_total, na_cidade e `por_uf` (pra camada futura
      do mapa).
    - **Lente "Dava pra comprar mais perto"** (grupo Fornecedores): placar
      (economia / casos / na mesma cidade) + card por caso com chip 📍 cidade
      ou 🗺️ estado, comparação lado a lado (você comprou de × tinha na região,
      com % e nº de compras), link pra ficha do item e pras notas. Aviso no
      topo de que frete/urgência não estão na nota — o sistema mostra, o dono
      decide.
    - **Validado:** 376 verificações (13 novas: cidade, estado, outra UF não
      conta, vizinho curto, 3% não acusa, unidade diferente, sem canônico,
      matriz×filial, sem duplicar níveis), 17/17 suítes, tsc limpo; **e2e
      local** (cenário semeado: 2 fornecedores em Chapecó, R$100 vs R$80/UN →
      rota devolveu R$ 400,00 de economia, nível cidade, frase completa) e
      **no navegador** (placar + card renderizados, console limpo); seeds
      removidos, `.env.local` APAGADO e conferido; deploy API+Pages, health
      200, rota nova 401 sem sessão.
  - [x] **Fase 5 — CONSOLIDAÇÃO REGIONAL (HHI + cauda 80/20)** *(26/07/2026 —
    NO AR; SEM migration; API + web)*: as duas ferramentas dos ERPs grandes
    (Ariba/Coupa/BCG) aplicadas por **categoria × UF**:
    - **Motor puro `consolidacaoRegional`** (`lib/custo.ts`, 10 testes): HHI
      (soma dos quadrados das participações, por RAIZ de CNPJ) classifica
      **pulverizado** (<0,25 com 3+ fornecedores = poder de negociação
      diluído), **concentrado** (≥0,6 = bom preço mas dependência) ou
      equilibrado; a **cauda** são os fornecedores fora dos 80% do gasto
      acumulado; e o **cruzamento com o item canônico** mostra o que a cauda
      vende que o LÍDER da região também vende (a prova de que dá pra
      absorver). Grupo com 1 fornecedor não sai; matriz+filial contam como um.
    - **Rota `GET /api/custo/consolidacao-regiao`** (período/busca/paginação):
      grupos + pulverizados + concentrados + cauda_total.
    - **Lente "Juntar compras por região"** (grupo Fornecedores): placar
      (regiões pulverizadas / dependência alta / gasto na cauda) + card por
      região com chip 🧩/⚠️/⚖️, HHI, líder %, a lista da cauda e os itens
      absorvíveis destacados em verde.
    - Validado: 386 verificações (10 novas), tsc limpo, deploy API+Pages,
      health 200.
  - [~] **Fase 6 (ANP) ARQUIVADA** *(26/07/2026 — decisão baseada em dado)*: o
    Guilherme observou "praticamente nem tem diesel" e a medição confirmou —
    combustível é **R$ 242 mil de R$ 5,30 milhões (4,6%)** do gasto aprovado
    (47 itens). O benchmark ANP (cron + CSV externo + tabela nova) renderia
    pouco; fica arquivado pra se o combustível entrar no fluxo. De passagem:
    as 60 notas DESCARTADAS somam R$ 22 milhões e as maiores são da **JBS SA**
    (~R$ 900 mil cada) — são notas de CARGA transportada, não despesa; o
    filtro de posto/descarte está trabalhando certo.
- [x] **CATEGORIZAR O GASTO — o furo que a medição revelou** *(26/07/2026 —
  NO AR; SEM migration; API + web)*: ao medir o diesel, descobri que **449 das
  460 notas estavam SEM categoria (98,8% do gasto)**, o que cegava TRÊS lentes
  que já existiam (gasto por categoria, melhor fornecedor por categoria e a
  consolidação regional da Fase 5, que agrupa por categoria×UF). A peça
  retroativa já existia por fornecedor (`POST /api/fornecedores/:id/aplicar-categoria`);
  o que faltava era ERGONOMIA pra fazer em massa.
  - **`GET /api/custo/categorizar`**: fornecedores ordenados pelo **gasto ainda
    sem categoria** (o que mais rende classificar primeiro), com categoria
    padrão atual, nº de notas e quanto está sem categoria + resumo com
    `pct_categorizado`.
  - **`POST /api/custo/categorizar-lote`** {itens:[{fornecedor_id, categoria}]}:
    define `categoria_padrao` E retroage nas notas daquele CNPJ que estão SEM
    categoria (nunca sobrescreve escolha feita; teto de 200 por vez; categoria
    validada contra a tabela `categorias` com `toLowerCase()` em JS — o NOCASE
    do SQLite não iguala Ç/ç acentuado; auditado `categorias_em_lote`).
  - **Lente "Categorizar o gasto"** (`components/CategorizarGasto.tsx`, grupo
    Panorama): placar (% classificado / notas sem categoria / R$ sem
    categoria), filtro "só quem tem nota sem categoria", select por linha
    (SelectBonito, pré-preenchido com o padrão atual) e um botão único
    "Salvar N e aplicar nas notas antigas". Invalida `custo`, `fornecedores` e
    `notas` no sucesso.
  - **Validado:** tsc limpo (API+web); **no navegador** (API local com dados):
    placar 23% e lista ordenada pelo maior gasto sem categoria; **e2e da
    mutação**: classifiquei 2 fornecedores → 2 notas retroagidas e o gasto
    classificado saltou de **23% → 78%** (prova da tese: poucos fornecedores
    concentram o gasto); categoria inexistente rejeitada com mensagem clara;
    console limpo, `.env.local` APAGADO e conferido; deploy API+Pages,
    health 200, rota nova 401 sem sessão.
  - **Produção tem 9 categorias** (aluguel, combustível, energia, estoque,
    gnre, manutenção, outros, recapagem, seguro) — o "rbac-op"/"pedágio" que
    aparecem no banco LOCAL são resíduo de teste, não estão no remoto.
  - **Ação do Guilherme:** Custo → Panorama → "Categorizar o gasto" e
    classificar de cima pra baixo (os primeiros ~10 já viram a maior parte do
    gasto).
- [x] **AUDITORIA das relações de aprovador + correções** *(26/07/2026 — NO AR;
  SEM migration; só API. Pedido do Guilherme: "verifique se todas as relações
  de aprovador estão dando certo, nada bugando, tudo conectado")*. Auditoria
  por workflow: 8 lotes de consultas READ-ONLY no D1 remoto (520 notas, 9
  gestores, 191 fornecedores, 324 tokens) + revisão dos 5 caminhos de
  transição. **Achado CRÍTICO real, provado com dado de produção:**
  - 🔴 **Nota DESCARTADA (lixeira) aparecia na fila da página permanente
    `/p/:token` e podia ser AUTORIZADA.** Os dois caminhos de envio do admin
    (`enviar-whatsapp`, `enviar-lote`) já barravam descartada, mas a fila do
    `/p/` é montada direto por `gestor_id` e não filtrava. Em produção: **34
    notas / R$ 2.263.878,95** em filas ao vivo — incluindo 2 notas da **JBS SA
    de R$ 826 mil e R$ 729 mil** (carga transportada, arquivada de propósito)
    na aba de um aprovador COM PIN. Um toque em "Autorizar" e viravam
    `autorizada` na fila a pagar — e como a lista do admin esconde descartadas,
    a autorização apareceria do nada. **Corrigido em 5 pontos:** fila do `/p/`
    (`AND n.descartada = 0`), `/responder`, `/anexo` e `/arquivo` do aprovador
    (guarda `descartada === 1`), fila e `carregarNotaEstoque` do estoque, e
    `adicionar-ao-link` (que aceitava descartada sem recuperar → agora erro
    "recupere-a antes").
  - 🟠 **Desativar aprovador não cortava o link já enviado**: `resolverToken`
    (publico.ts) não olhava `gestores.ativo`, e o gestor desligado seguia
    abrindo a fila por até 7 dias. Corrigido lendo `g.ativo AS gestor_ativo` e
    tratando inativo como token **invalidado** em `situacaoDoToken` — cuja
    assinatura passou a receber a LINHA (obriga os 8 pontos de entrada a
    passarem pela checagem). ⚠️ Deliberadamente NÃO filtrei `ativo = 1` no
    LEFT JOIN: o `pin_hash` viria nulo e o inativo entraria **sem PIN**.
  - 🟠 **`null !== null` passava a checagem de dono** (nota do token e nota
    respondida ambas sem gestor → `false`, e `pin_hash` nulo liberava sem PIN).
    Hoje inalcançável (0 casos), mas corrigido nos 6 pontos de publico.ts com
    `!linha.gestor_id ||`.
  - 🟠 **1 fornecedor com rota de estoque E destinatário** (LW REIS RECAPAGEM):
    o `PUT` já zerava o destinatário ao ligar a rota, então era dado legado —
    limpo em produção (`destinatario_id = NULL`, 1 linha).
  - **✅ O que a auditoria confirmou íntegro** (com números): **0 referências
    órfãs** em todas as pontas (gestor_id de 520 notas, destinatario_id de 191
    fornecedores, regras, lotes) · 0 notas sem quem aprove (os 64 `gestor_id
    NULL` são todos rota de estoque) · **27/27 UFs cobertas, zero duplicada,
    zero órfã** · delegação com código correto (valida gestor≠suplente, datas
    reais, suplente ativo, uma hop, fuso BR) · **transição atômica em TODOS os
    9 caminhos** de decisão · token invalidado em todo ponto que decide ou
    troca destino · nenhuma nota em duas filas ao mesmo tempo · PIN com
    bloqueio compartilhado entre os dois canais e passe HMAC de 2h pros
    documentos.
  - **Menores aceitos (documentados, sem ação):** 168 tokens `ativo` em notas
    já autorizadas (por design — o token dá acesso à FILA, não à nota; risco
    de leitura, não de decisão) · 1 nota `enviada_gestor` sem token ativo
    (PLA SERVICOS NF 8621 — recuperável pela página `/p/` do Rover) · 1 nota
    recusada sem `respondida_em` (resíduo, afeta só o SLA daquela linha) ·
    `/p/` não bloqueia gestor de manutenção (a regra "manutenção usa magic
    link" só existe no copiar-link e no modo aviso).
  - **Validado:** 17/17 suítes, tsc limpo; **e2e local** com o caso real
    simulado (nota viva + nota descartada de R$ 826 mil na mesma fila): a fila
    devolveu **só a viva**, e `POST /responder` na descartada deu **404**;
    deploy só da API, health/DB 200, produção segue com as 34 notas escondidas
    das filas (elas continuam na lixeira, recuperáveis — nada foi apagado).
  - ⚠️ **Lição de encoding (custou uma restauração):** editar arquivo com
    `Get-Content -Raw` + `WriteAllText` no PowerShell 5.1 **double-encoda os
    acentos** (o Get-Content lê UTF-8 como ANSI). Corrompi o `publico.ts`
    assim; restaurei byte-a-byte com
    `node -e "...execSync('git show HEAD:arquivo',{encoding:'buffer'})..."` e
    refiz tudo com a ferramenta de edição. **Nunca reescrever arquivo-fonte
    por PowerShell** — usar Edit/Write.
- [x] **Automação do aprovador — item 9.1: rastreabilidade honesta de QUEM
  decidiu** *(27/07/2026 — NO AR; migration **0061** aplicada e registrada no
  remoto ANTES do deploy; API + web)*. 1ª fatia do
  `IDEIAS_AUTOMACAO_2026-07-27.md` (ordem sugerida lá: 9.1 → 9.2/9.3 → 9.4 →
  "não é minha" → janela de arrependimento → "estou esperando").
  - **O furo:** `decisao_origem` (0042) só dizia o CANAL
    (gestor/pagina_aprovador/admin/estoque/auto). "Aprovada pelo estoque" não
    dizia QUEM do estoque; "admin" não dizia qual usuário. O nome existia solto
    em `eventos_auditoria.detalhes.por` (só no estoque) e sumia no resto.
  - **`notas.decidido_por`** (0061) = NOME de quem decidiu, **congelado na hora**
    (renomear o gestor depois não reescreve a história). Gravado nos **5**
    caminhos: magic link (`publico.ts` → nome do gestor), página fixa
    (`aprovador.ts` → nome do gestor), fila do estoque (`estoque.ts` → usuário
    logado), `autorizar-admin` (usuário logado) e auto-aprovação (nome da
    REGRA). O `reabrir` limpa junto com `decisao_origem`. Os eventos de
    auditoria agora sempre levam `origem` + `por` (antes só o estoque levava).
  - **Backfill** (dentro da migration, 3 passadas): `detalhes.por` do evento →
    `regra_nome` pra auto → nome do gestor da nota pros canais de aprovador.
    Em produção nomeou **343 notas**; decisão antiga de admin fica sem nome
    (null) e a tela cai em "Autorizada — direto no sistema".
  - **Telas:** `decisorTexto()` em `lib/formato.ts` monta a frase ("Autorizada
    por Sassa (link do WhatsApp)", "Autorizada pelo Estoque — Thales",
    "Autorizada automaticamente pela regra X"). Aparece no **detalhe** (linha
    ✍️ abaixo do resumo, com a data quando há `respondida_em`) e na **lista**
    (nome embaixo do badge + tooltip; ⚡ quando foi regra).
  - **Nota de projeto:** `notasRouter` passou a ser tipado com `Variables` (o
    `c.get('usuario')` não compilava sem isso).
  - **Validado:** tsc limpo (API+web), 17/17 suítes, `deploy.ps1` completo;
    **e2e local** (wrangler dev + curl) nos 4 caminhos humanos — admin ("Dono
    do Sistema"), página do aprovador, magic link, estoque ("Thales do
    Estoque") — mais o `reabrir` zerando os dois campos; **no navegador**
    (preview local): lista e detalhe com as frases certas, console limpo,
    `.env.local` temporário APAGADO e conferido. Produção: 0061 registrada,
    health/DB 200 (9 gestores).
  - ⚠️ **ARMADILHA NOVA DE DEPLOY (vale pra sempre):** estamos na branch
    **`reforma-custo-mapa`**, e `wrangler pages deploy` usa a branch do git —
    o site foi pro **PREVIEW** (`reforma-custo-mapa.autorizanf.pages.dev`) e
    `autorizanf.pages.dev` **continuou no bundle velho**. O `deploy.ps1` NÃO
    passa `--branch`. Fora da `main`, publicar o site com:
    `npx wrangler pages deploy dist --project-name=autorizanf --branch=main
    --commit-dirty=true` e CONFERIR comparando o `src="/assets/index-*.js"` do
    `dist/index.html` com o do site (a 1ª leitura pode vir do cache da CDN —
    reconsultar). A API (`wrangler deploy`) não tem esse problema.
- [x] **Notas sumidas da filial 0002 (25-26/07) — diagnóstico + recuperação
  automática por consNSU** *(27/07/2026 — RESOLVIDO; robô local + API no ar)*.
  O Guilherme reportou 7 NF-e que não chegaram (BLK TINTAS 2403, PSV FREIOS
  7396, RAIZEN 2802970, WOGEL 385216/385212, EBAZAR 23274110/23274115), todas
  da filial 0002 (07063949000260).
  - **Causa raiz (provada nos logs + robo_rodadas):** a cota de distribuição
    DFe é COMPARTILHADA com o KMM. O KMM consumiu os NSUs 476790–477215 da
    0002; o ponteiro da Receita avançou e o distNSU do robô (parado em 476789)
    passou a tomar **656 "Consumo Indevido" pra sempre** — o próprio 656
    devolve o ponteiro do servidor (`ultNSU 477215`), mas o robô só sabia
    "tentar do mesmo ponto na próxima rodada", que nunca destravaria. A filial
    ficou 2 dias sem baixar. O alarme antigo não pegou: "fome" exigia 5
    rodadas 656 em 48h (houve 3, um relatório falhou) e a fila só era visível
    com `max_nsu`, que o robô não enviava no 656.
  - **Correção em 3 camadas** (garantia de não repetir):
    1. **Robô se recupera sozinho** (`C:\Users\Usuario\NFe-Downloader\
       baixar-nfe.ps1`): 656 com ponteiro à frente grava o ALVO em
       `recuperar-<cnpj>.txt`; a rodada seguinte busca o trecho **NSU a NSU
       via consNSU** (re-entrega documento já consumido por outro sistema —
       é o mecanismo oficial pra isso), avançando a marca; 137 = NSU pulado.
       **Limite de 20 consNSU/hora por CNPJ (medido ao vivo: a 21ª tomou
       656)** → recupera 20 e para LIMPO, sem 656; enquanto há trecho
       pendente o distNSU da filial é adiado. Todo 656 grava
       `bloqueado-ate-<cnpj>.txt` (+65min) e o CNPJ é pulado dentro da
       janela — rodada manual não renova mais o bloqueio da SEFAZ.
       Refactor: processamento de docZip virou `Processar-Docs` (usado pelo
       distNSU e pelo consNSU). Tarefa agendada mudou de **2h pra 1h**
       (cota de 20/hora renova por hora; as travas tornam 1h seguro).
    2. **Robô reporta o ponteiro do servidor**: o `ultNSU` do 656 entra no
       `max_nsu` do relatório da rodada → o sistema enxerga o atraso real.
    3. **Alarme afiado** (`gerarAvisosIngestao` em avisos.ts): "fome" caiu de
       5 pra **3** rodadas 656; e fila **de qualquer tamanho que persiste
       entre duas rodadas** agora alerta (antes só >100 NSUs); o texto do
       aviso ensina o plano B (KMM/e-CAC + importar-lote-zip).
  - **Resultado:** na primeira execução a recuperação trouxe 20 NSUs e **6
    das 7 notas entraram na hora** (confirmado em produção, status
    `recebida`); a RAIZEN 2802970 está no restante do trecho e entra sozinha
    nas rodadas horárias. Deploy só da API (web não mudou), 17/17 suítes.
  - **Regra que fica:** o 656 nunca "come" nota — mas trecho consumido pelo
    KMM SÓ volta por consNSU (ou KMM/e-CAC manual). O sino avisa se a
    recuperação travar; aviso repetido no dia seguinte = exportar do KMM.
- [~] **Robô de NF-e NA NUVEM — construído, testado e ADORMECIDO** *(27/07/2026;
  migration **0062** aplicada nos dois bancos — no remoto foi criada à mão, o
  migrar.ps1 crashou de novo)*: tentativa de tirar o robô do notebook (que
  desligado de dia = nota não entra). O motor COMPLETO está no Worker:
  - **`lib/dfe-robo.ts`**: distDFe SOAP 1.2 + mTLS, mesmas regras do robô
    local (656/bloqueio 65min/alvo de recuperação/consNSU máx 20/hora/nunca
    adotar NSU de 656 como marca), orçamentos por rodada (90 chamadas SEFAZ,
    40 ingestões — o resto continua na hora seguinte), ingestão via
    `processarXmlImportado` (callback `ingestorDfe` em importar.ts, sem import
    circular), relatório nas MESMAS `robo_rodadas`/`nsu_ledger` (alarmes do
    sino intactos). Estado na tabela **`dfe_estado`** (0062) — **tabela
    vazia/ativo=0 = robô desligado**. Suíte `testa-dfe.ts` (26 casos; npm
    test = 18 suítes). Cron **"23 * * * *"** no wrangler.toml (`:23` pra
    desencontrar do KMM) — o scheduled() do index.ts desvia por
    `evento.cron`; a rodada também dispara por
    `POST /api/importar/rodada-dfe` (chave INGEST) e há diagnóstico em
    `GET /api/importar/teste-sefaz`.
  - **Certificado A1 no Cloudflare**: binding `SEFAZ_CERT`
    ([[mtls_certificates]], id `3e106c3a-...`), exportado DIRETO do
    repositório do Windows (o da filial 0002, 06/10/2025–06/10/2026, era
    `AllowPlaintextExport` — não precisou de senha; qualquer cert da raiz
    07063949 baixa todas as filiais). ⚠️ **VENCE 06/10/2026** — renovar com
    `scripts/subir-certificado.ps1` (pergunta a senha na tela) e trocar o id
    no toml. O pfx da MATRIZ (17/03/2027) NÃO existe no disco e a chave
    instalada é não-exportável.
  - **POR QUE ADORMECIDO:** a SEFAZ/Serpro **bloqueia os IPs de saída do
    Cloudflare no nível de conexão** — 520 com E sem mTLS
    (`teste-sefaz`), enquanto o notebook recebe HTTP normal (403 sem cert).
    Não há contorno dentro do Workers. Opções mapeadas: robô no servidor da
    empresa (existe um sempre ligado: `bluedb.blue.local`, 172.28.100.10) ou
    relay na AWS região SP. **Decisão do Guilherme (27/07): continuar no
    notebook.** O corte foi revertido na hora: tarefa local religada,
    `dfe_estado.ativo=0` (o cron horário roda e não faz nada — 1 SELECT).
  - **Pra REVIVER um dia:** resolver a saída de IP (servidor da empresa ou
    relay), desligar a tarefa local, semear `dfe_estado` com os
    `ultimo-nsu-*.txt`/`recuperar-*.txt` do notebook (ativo=1) e disparar
    `/rodada-dfe` pra validar. NUNCA rodar os dois consumidores juntos.
- [x] **Automação do aprovador — itens 9.2 + 9.3: dois seletores por linha +
  selos de confiança** *(27/07/2026 — NO AR; SEM migration; API + web)*. 2ª
  fatia do `IDEIAS_AUTOMACAO_2026-07-27.md` — mata o "ficar mudando aprovador
  por aprovador antes de mandar a nota" (o gargalo medido: mediana de 2 dias
  entre a nota entrar e o Guilherme enviar).
  - **A ambiguidade que existia:** o sistema só aprende o destinatário na
    PRIMEIRA nota do fornecedor (COALESCE de 10/07, pra desvio pontual não
    reprogramar o padrão) e mudar o padrão de verdade obrigava a abrir a ficha
    do fornecedor. Agora a intenção é explícita NA LINHA.
  - **`components/CelulaAprovador.tsx`** (coluna Aprovador da tela Notas):
    1º seletor = **só esta nota** (PUT `/api/notas/:id`, reusa toda a máquina
    existente: exclusividade com rota de estoque, invalidação de token, revert
    pra 'recebida', recálculo de placa_ausente); 2º seletor = **padrão do
    fornecedor** (escondido atrás de um link pra não poluir a tabela).
    Nota já decidida/paga vira leitura pura. Opção "📦 Estoque (fila
    compartilhada)" nos dois (sentinela `__estoque__`).
  - **Selos (9.3)**, com a regra pura em `seloDaNota()`: **✅ verde** = o
    aprovador da nota é o padrão FORMAL declarado (`fornecedores.destinatario_id`);
    **🔵 azul** = não é declarado, mas é o padrão OBSERVADO (maioria do
    histórico) — o tooltip conta as notas e o link vira "🔵 virar padrão do
    fornecedor?". `GET /api/notas` passou a devolver `fornecedor_id`,
    `fornecedor_destinatario_id/_nome` (JOIN novo `gp`) e
    `historico_gestor_id/_nome/historico_notas` — este último vem de
    **`padroesObservados()`** (notas.ts): UMA consulta agregada sobre os CNPJs
    da PÁGINA (blocos de 50 pelo teto de parâmetros do D1), contando só nota
    DECIDIDA e não descartada, e só declara maioria com **2+ notas e sem
    empate** (selo em cima de coincidência seria pior que selo nenhum).
  - **Rota nova `POST /api/fornecedores/padrao-por-cnpj`** (o 2º seletor):
    define o padrão pelo CNPJ da nota e **cria a ficha do fornecedor se não
    existir** (na tela de notas o admin não deveria precisar saber se o CNPJ
    já tem cadastro); aceita gestor ativo ou `'estoque'`; auditado.
  - **Refactor que evita divergência:** a regra "trocar o padrão puxa junto as
    notas 'recebida' do fornecedor" (pedido de 20/07) saiu de dentro do
    `PUT /fornecedores/:id` e virou **`propagarPadraoParaNotas()`** exportada —
    as duas portas chamam o mesmo código.
  - **Validado:** tsc limpo (API+web), 18/18 suítes, `deploy.ps1` completo;
    **e2e local** (curl): padrão em CNPJ SEM cadastro cria a ficha e propaga
    (1 nota), troca pontual muda a nota e **deixa o padrão intacto** (a prova
    da distinção), destino `estoque` liga rota_estoque e zera destinatário,
    400 em aprovador inexistente e CNPJ torto, 401 sem sessão; **no navegador**
    (preview local): ✅ nas notas com padrão formal, 🔵 + "virar padrão?" no
    caso de maioria observada (THERMO, 3 notas), troca pela UI gravou no banco
    com o padrão preservado, 2º seletor gravou o padrão, toasts explicando o
    efeito de cada um, console limpo, `.env.local` APAGADO e conferido.
  - **Próximo da fila (do mesmo documento):** 9.4 (ações em LOTE com o modal
    mostrando os bloqueios por linha), depois o botão "não é minha" com
    redirecionamento pelo próprio aprovador.
- [x] **Automação do aprovador — item 9.4: ações em LOTE com "plano
  consumível"** *(27/07/2026 — NO AR; SEM migration; API + web)*. 3ª fatia do
  `IDEIAS_AUTOMACAO_2026-07-27.md`. Fecha o pedido "quero selecionar várias e
  aplicar as ações de uma vez" com o requisito que veio junto: **ação em lote
  não pode esconder alerta**.
  - **Duas rotas, no espírito do `terraform plan`:**
    `POST /api/notas/plano-lote` {nota_ids, acao, destino?} MOSTRA o que vai
    acontecer linha a linha, e `POST /api/notas/aplicar-lote` EXECUTA o que
    foi mostrado. Ações: **`trocar_aprovador`** (destino = gestor ativo ou
    `'estoque'`) e **`autorizar_admin`** (observação opcional). Teto de 100
    notas por vez.
  - **A trava que dá sentido ao "consumível":** cada item volta pro servidor
    com o **status que apareceu na tela**, e todo UPDATE é guardado por ele
    (`WHERE id = ? AND status = ? AND descartada = 0`). Nota que mudou entre o
    plano e o clique (o gestor respondeu, alguém editou) **não é alterada** e
    volta em `divergentes`. Provado no e2e: sabotei uma nota entre as duas
    chamadas → "3 aplicadas, 1 divergente".
  - **O plano é honesto:** toda nota selecionada vira uma linha — as
    aplicáveis com seus **avisos** (fornecedor bloqueado/inativo, recusa
    parecida pela regra do C3, guia ativa, "já enviada: o link será
    invalidado") e as **bloqueadas com o motivo** (na lixeira, já autorizada,
    já foi ao financeiro, já está com este destino, nota inexistente). Id que
    sumiu do banco também aparece — nada some em silêncio.
  - **Performance:** as notas do lote vêm em blocos de 50 (teto de parâmetros
    do D1) e a "recusa parecida" do lote inteiro sai em **uma consulta**
    (self-join com a mesma regra ±5% do C3), em vez de uma por nota.
  - **Escopo pontual × padrão também no lote** (mesma distinção do 9.2):
    radio no modal — "só estas notas" ou "virar o padrão do fornecedor" (aí
    grava `destinatario_id`/`rota_estoque` de cada CNPJ envolvido, auditado
    como `padrao_definido_em_lote`).
  - **Integra o 9.1:** a autorização em lote grava `decidido_por` (nome do
    usuário) e, como a rota de nota única, **não** grava respondida_em/ressalva
    (SLA e score medem o gestor, não o admin). Troca de destino invalida os
    tokens ativos e volta `enviada_gestor` → `recebida`.
  - **Front:** `components/ModalPlanoLote.tsx` (placar vão mudar / com aviso /
    bloqueadas, lista com os avisos em âmbar, bloqueadas com motivo, botão
    "Aplicar em N notas" desabilitado quando N=0) + dois controles novos na
    barra de seleção da tela Notas ("↔ Trocar aprovador de todas…" e "✅
    Autorizar direto").
  - **Validado:** tsc limpo (API+web), 18/18 suítes, bundle limpo; **e2e local
    por curl** (plano com bloqueio "já está com este destino", avisos de
    fornecedor bloqueado e de recusa parecida, aplicar com divergência
    provada, autorização em lote gravando decisao_origem/decidido_por com
    respondida_em NULL, escopo padrão gravando 2 fornecedores) e **no
    navegador** (modal com 1 aplicável + 3 bloqueadas, aplicar → toast e badge
    "Autorizada direto · ✍️ Dono do Sistema" na lista; troca em lote com
    escopo padrão gravando nota E fornecedor; console limpo; `.env.local`
    APAGADO e conferido). Deploy API + Pages (site com `--branch=main`,
    bundle conferido), health 200, rota nova 401 sem sessão.
  - **Próximo da fila:** o botão **"não é minha"** na página do aprovador (com
    a melhoria: o próprio aprovador indica o correto e a nota vai por link, ou
    "Sem conhecimento" devolve pra triagem), depois a **janela de
    arrependimento** de 30 min e a lista **"estou esperando"**.
- [x] **Automação do aprovador — item 5: "NÃO É MINHA" (devolução com
  redirecionamento pelo próprio aprovador)** *(27/07/2026 — NO AR; migration
  **0063** aplicada e registrada no remoto ANTES do deploy; API + web)*. 4ª
  fatia do `IDEIAS_AUTOMACAO_2026-07-27.md`, com a melhoria que o Guilherme
  pediu.
  - **O buraco:** nota que caía na fila do aprovador errado não tinha saída
    DENTRO do sistema — ele ligava pro escritório ou, pior, **RECUSAVA**. Em
    produção, **3 das 9 recusas** eram isso ("Não foi minha autorização",
    "autorização foi com Rh", "NÃO É SOLICITAÇÃO DA MANUTENÇÃO"): recusa de
    roteamento, não de mérito — que sujava o histórico e o score do
    fornecedor.
  - **Como ficou** (nas DUAS superfícies: magic link `/a/` e página fixa
    `/p/`): link discreto **"Esta nota não é minha"** → pergunta *"De quem é
    esta nota?"* → botões grandes com o nome de cada aprovador ativo (**"É do
    Fulano"** → a nota vai DIRETO pra fila dele, sem passar pelo Guilherme) +
    campo de observação opcional + **"Não sei de quem é — devolver pro
    escritório"** (volta pra triagem: fica SEM aprovador, some das filas).
  - **`lib/devolucao.ts`** é o único dono da regra (as duas rotas públicas
    chamam): valida dono/status/descartada, transição **atômica** guardada por
    status E gestor_id, `status → 'recebida'` nos dois casos (com destino, o
    novo aprovador já enxerga na página fixa dele; sem destino, some das
    filas), **invalida os tokens ativos** (o link antigo dá acesso à FILA de
    quem devolveu), evento `nota_devolvida` na trilha e **aviso no sino**
    (tipo novo, migration 0063 — recria `avisos` com o CHECK estendido, 5ª vez,
    baseada na 0059 que era a mais recente). Severidade: `info` quando há
    destino, **`atencao`** no "sem conhecimento" (aí precisa de você).
  - **Guardas testadas:** nota que não é da fila dele → 404; devolver pra si
    mesmo → 400; destino inexistente/inativo → 400; token inválido → 404. A
    lista de aprovadores vai pela `/fila` já filtrada (ativos, menos ele) e só
    com id+nome — a página é pública.
  - **Validado:** tsc limpo (API+web), 18/18 suítes; **e2e local por curl**
    (redirecionar: gestor_id trocou, token invalidado, aviso e evento
    corretos; sem conhecimento: gestor_id NULL + aviso 'atencao'; as 4
    guardas) e **no navegador em viewport de celular** (375px): fluxo completo
    nas duas páginas, botões de 52px, toast "Encaminhada pro X — obrigado!",
    a nota some da fila, console limpo, `.env.local` APAGADO e conferido.
    Deploy API + Pages (site com `--branch=main`, bundle conferido), health
    200.
  - **Restam do plano** (`IDEIAS_AUTOMACAO_2026-07-27.md`): janela de
    arrependimento de 30 min (item 1), lista "estou esperando" (2), carimbo de
    proveniência (3), backtest de regra (4), modo triagem card-único (8 —
    explicar antes de construir) e os itens 9–14 de menor porte. O item 7
    (congelar dado bancário) foi **recusado** pelo Guilherme.
- [x] **Automação do aprovador — item 1: JANELA DE ARREPENDIMENTO** *(27/07/2026
  — NO AR mas **DESLIGADA** por padrão; migrations **0064** e **0065**
  aplicadas e registradas no remoto ANTES do deploy; API + web)*. 5ª fatia do
  `IDEIAS_AUTOMACAO_2026-07-27.md` — ataca o gargalo medido (nota espera
  mediana de 2 dias na mesa do admin; o aprovador decide em 29 min).
  - **Como funciona:** com a janela ligada (N minutos), toda nota nova **com
    aprovador definido** nasce agendada (`notas.enviar_em`, migration 0064).
    Na lista aparece o chip **"⏱ vai pro Fulano em 28 min · ✕"**; o cron novo
    (**"*/10 * * * *"**) manda o que venceu. Cancelar é 1 clique — e é de
    propósito: **cada cancelamento é a medição do erro do roteamento**
    automático, em produção e com risco zero (shadow mode com valor entregue).
  - **Desvio consciente da ideia original:** ela falava num status novo
    (`agendada_para_envio`). Aqui a nota continua **'recebida'** + a coluna
    `enviar_em` — status novo exigiria recriar `notas` (CHECK) e revisar TODO
    filtro de status do sistema, sem ganho: "recebida com enviar_em" já diz
    tudo e a nota segue editável/selecionável como qualquer outra.
  - **Limite honesto:** "enviar" aqui é **colocar na fila** (status
    `enviada_gestor` + magic link novo, com delegação aplicada igual ao envio
    manual), não disparar WhatsApp — não existe API de WhatsApp server-side
    neste sistema. Quem usa a página fixa `/p/` já vê na hora; pros demais, o
    sino traz o resumo (**aviso `envio_agendado`**, migration 0065, UM por
    rodada) e o admin manda a mensagem quando quiser.
  - **O que NUNCA entra na janela:** nota sem aprovador, de rota de estoque,
    de fornecedor bloqueado/inativo, ou já auto-aprovada por regra.
  - **Travas:** o UPDATE do cron é guardado por `status='recebida' AND
    enviar_em IS NOT NULL AND descartada=0` — nota respondida/enviada/cancelada
    no meio da janela simplesmente não casa (provado no e2e: nota autorizada
    antes do cron ficou intacta). O cron também faz uma limpeza barata por
    rodada (zera `enviar_em` de quem saiu de 'recebida'), pro chip não mentir.
    `POST /api/notas/:id/agendamento` {minutos|cancelar} controla nota a nota
    (auditado `agendamento_alterado`).
  - **Configuração:** `janela_envio_min` (0–1440; **0 = desligada, o padrão**)
    na seção nova "Envio automático ao aprovador" das Configurações, com o
    texto explicando o efeito. **Em produção nasce desligada** — ligar é
    decisão do Guilherme, igual ao kill switch da auto-aprovação.
  - **Validado:** tsc limpo (API+web), 18/18 suítes; **e2e local** (wrangler
    dev `--test-scheduled`): nota nova nasceu agendada, cron antes do prazo não
    mandou, cron depois do prazo mandou (status/token/aviso conferidos), a
    trava segurou a nota decidida no meio, cancelar/reagendar/400 na rota; **no
    navegador**: chip com contagem regressiva, ✕ cancelando com toast e o chip
    sumindo, seção nova das Configurações, console limpo, `.env.local` APAGADO
    e conferido. Produção: migrations conferidas, API+Pages no ar, health 200,
    0 notas agendadas e janela desligada.
  - **Como usar:** Configurações → "Envio automático ao aprovador" → coloque
    30 (minutos) → salve. Acompanhe alguns dias: se você não cancelar nada em
    ~60 notas, o roteamento está provado e dá pra encurtar a janela.
- [x] **Automação do aprovador — item 2: "ESTOU ESPERANDO" (aging de
  aprovação)** *(27/07/2026 — NO AR; SEM migration; API + web)*. 6ª fatia do
  `IDEIAS_AUTOMACAO_2026-07-27.md`.
  - **O buraco que fecha:** o sistema já tinha o aging de PAGAMENTO (semáforo
    de vencimento). O de APROVAÇÃO não existia — e é o ponto cego clássico do
    setor ("nota presa em aprovação é invisível até ser lançada"). O sino
    avisava nota parada; ninguém dava a LISTA pra cobrar de uma vez.
  - **Onde vive:** é o **bloco 2 da Mesa** turbinado, não tela nova (a regra
    da casa é não criar terceira superfície competindo com Mesa e sino). O
    antigo `LinhaAprovador` foi substituído por `components/BlocoEsperando.tsx`.
  - **`GET /api/mesa/esperando`** (rota nova): agrupa as `enviada_gestor` por
    aprovador com **faixas de idade 0–2 / 3–7 / 8–15 / 15+ dias**, a lista das
    notas (teto de 25 por aprovador) e o resumo global. **Idade = desde o
    ÚLTIMO LINK** (`MAX(tokens.criado_em)`, com fallback em `atualizada_em`) —
    o mesmo sinal do SLA e do aviso `sla_parada`, não `atualizada_em`, que muda
    a cada edição boba.
  - **A régua escrita ao lado do número** (só 25% dos profissionais de AP
    conhecem a própria meta): "40% respondendo em até 2 dias *(a régua do setor
    é 70–80%)* · 40% parado há 8+ dias 🚩 *acima dos 20% aceitáveis*". A
    bandeira vermelha acende com `pct_atrasado > 20`.
  - **Ações por aprovador:** barra proporcional das faixas, expandir pra ver
    cada nota com sua idade (chip 29d/9d/4d/hoje, cor por faixa), **🔔 Cobrar**
    (o que já existia) e **✅ Assumir** — que reusa o **plano consumível do
    9.4**: mostra o plano das notas daquele aprovador e autoriza no seu nome
    (com `decidido_por`, sem sujar SLA/score).
  - **Correção de cache junto:** `useAplicarLote` não invalidava `['mesa']`, e
    o bloco ficava desatualizado depois do Assumir (pego na verificação pela
    UI, não no código).
  - **Validado:** tsc limpo (API+web), 18/18 suítes; **e2e local** com notas
    semeadas em 4 faixas (1d/5d/10d/30d): a rota classificou certo
    (2 em dia / 1 atenção / 1 atrasado / 1 crítico), bandeira acendeu em 40% e
    apagou depois; **no navegador**: barra + régua + expandir com as idades,
    "Assumir" abrindo o plano com as 4 notas e aplicando ("4 nota(s)
    autorizada(s) por você"), bloco atualizando pra 1 nota / 100% em dia,
    console limpo, `.env.local` APAGADO e conferido. Deploy API+Pages (site com
    `--branch=main`), health 200, rota nova 401 sem sessão.
  - **Restam do plano:** 3 (carimbo de proveniência), 4 (backtest de regra),
    6 (podar o sino — não citado nas decisões), 8 (modo triagem card-único —
    explicar antes) e os itens 9–14 de menor porte.
- [x] **Automação do aprovador — item 3: CARIMBO DE PROVENIÊNCIA** *(27/07/2026
  — NO AR; migration **0066**; API + web)*. 7ª fatia do
  `IDEIAS_AUTOMACAO_2026-07-27.md`.
  - **O buraco:** a origem da sugestão de aprovador (`origem_sugestao`) existia
    só na resposta do preview e **evaporava** no cadastro — depois ninguém
    sabia dizer por que a nota foi pra aquela pessoa. Com o roteamento ficando
    automático (janela, selos, lote, regras), isso virou dívida.
  - **`notas.motivo_roteamento` + `motivo_roteamento_ref`** (0066) — a
    proveniência MATERIALIZADA na linha (lição do Salesforce: "não confie no
    log"), no espírito do CODEOWNERS e do `reason` tipado do LaunchDarkly.
    Vocabulário em `lib/roteamento.ts`: PADRAO_FORNECEDOR · HISTORICO · FILIAL ·
    POR_UF · REGRA (ref = nome da regra) · MANUAL · OVERRIDE_LOTE · DELEGACAO
    (ref = suplente) · DEVOLVIDA (ref = quem devolveu) · ROTA_ESTOQUE.
  - **Carimbado nos 8 caminhos:** cadastro manual (`POST /notas` — o servidor
    **recalcula** o sugerido e compara com o que veio, em vez de confiar no
    navegador: bateu = aquele é o motivo, não bateu = MANUAL), importação DFe,
    `PUT /:id`, envio com delegação, envio em lote com override, `aplicar-lote`
    (9.4), propagação do padrão do fornecedor e devolução ("não é minha").
    Todo caminho que MUDA o destino reescreve o motivo — senão ele viraria
    mentira no instante seguinte.
  - **Na tela:** frase pronta em português no detalhe — **"➜ Foi pro Gestor
    Norte porque Aprovador Teste F1 devolveu dizendo que não era dele"** — e
    tooltip na coluna Aprovador da lista. `frasePorque()` traduz o motivo cru;
    nota antiga (sem carimbo) simplesmente não mostra a linha.
  - **Validado:** tsc limpo (API+web), 18/18 suítes; **e2e local** com os 5
    caminhos principais provados no banco (PADRAO_FORNECEDOR no cadastro →
    MANUAL no PUT → OVERRIDE_LOTE no envio em lote → DEVOLVIDA na devolução;
    e POR_UF num fornecedor novo de PR), **no navegador** o selo com a frase
    certa, console limpo, `.env.local` APAGADO e conferido. Migration 0066
    aplicada e registrada no remoto ANTES do deploy; API+Pages no ar, health
    200.
  - **Não feito (declarado):** a "tela DevTools" do item 3 (mostrar as 4
    fontes candidatas com a vencedora destacada e as perdedoras riscadas) e a
    pergunta inversa ("todas as notas que foram pro Rover POR CAUSA da regra
    7") — a coluna já sustenta as duas; falta a tela/filtro.
- [x] **Automação do aprovador — item 4: BACKTEST DE REGRA** *(27/07/2026 — NO
  AR; SEM migration; API + web)*. 8ª fatia do
  `IDEIAS_AUTOMACAO_2026-07-27.md`.
  - **O buraco:** a regra nascia CEGA — você escrevia, salvava e descobria o
    efeito na próxima nota (e, se ela auto-aprova, descobria no dinheiro).
    Inspiração: **Stripe Radar**, que roda a regra contra meses de cobranças
    reais antes de ativar.
  - **`POST /api/regras/backtest`** (mesmo corpo do POST /regras, sem salvar
    NADA): roda o rascunho contra as notas **já decididas** (180 dias por
    padrão, teto de 2000) usando o **mesmo `regraCasa`/`podeAutoAprovar` da
    produção — nada reimplementado. Responde: casadas (qtd + R$),
    auto-aprovaria (qtd + R$) e **o freio que faltava ao lado do kill switch:
    quantas dessas você RECUSOU na época** (+ quantas a regra teria
    auto-aprovado APESAR da recusa, com os motivos originais).
  - **Freios simulados:** teto sobre valor E boleto, fornecedor
    bloqueado/inativo. O kill switch global e a "recusa parecida" ficam de
    fora e o número é declarado como TETO do que aconteceria — não promete
    exatidão que não tem.
  - **Na tela Regras:** botão **"🧪 Testar no histórico"** ao lado de Salvar;
    o painel fica **vermelho** quando a regra auto-aprovaria nota que você
    recusou, **âmbar** quando só casou com recusada, neutro quando limpo, e
    avisa quando a regra não casa com nada ("confira se não está restrita
    demais").
  - **Validado:** tsc limpo (API+web), 18/18 suítes; **e2e local** com dados
    reais — regra ampla (≤ R$ 5.000 com auto): 22 casadas / R$ 11.733,56 e o
    alerta **"2 você RECUSOU na época — e a regra teria AUTO-APROVADO as 2"**
    com os motivos ("servico nao autorizado", "Nota duplicada, valor não
    confere"); regra restritiva → 0 casos; sem condição → 400; sem sessão →
    401. **No navegador**: painel vermelho com a lista, console limpo,
    `.env.local` APAGADO e conferido. Deploy API+Pages, health
    200.
  - **Não feito (do mesmo item 4):** placar por regra com "quantas foram
    reabertas depois" (falso positivo medido) e histórico de quem editou o
    predicado — o relatório de auto-aprovadas dos últimos 30 dias já existe.
- [x] **Automação do aprovador — item 13: LINTER DO ROTEAMENTO** *(27/07/2026 —
  NO AR; SEM migration; API + web)*. 9ª fatia do
  `IDEIAS_AUTOMACAO_2026-07-27.md` — inspiração: os "errors" do CODEOWNERS do
  GitHub (apontam dono inexistente em vez de falhar calado).
  - **Por que:** a auditoria de 26/07 achou **à mão** fornecedor com rota de
    estoque E destinatário, e nota enviada sem token ativo. Configuração
    incoerente não pode depender de auditoria manual — vira erro visível.
  - **`GET /api/configuracoes/linter-roteamento`** (só LEITURA, nenhum conserto
    automático — cada caso pede decisão humana). Confere: regra ativa apontando
    pra aprovador inativo/excluído (alta) ou categoria que não existe mais; UF
    **órfã** (nenhum gestor de manutenção atende — alta) e UF duplicada; UFs
    ilegíveis no cadastro do gestor; fornecedor com **rota de estoque E
    destinatário** ao mesmo tempo; fornecedor apontando pra aprovador inativo
    (alta); delegação vigente com suplente inativo; e nota `enviada_gestor`
    **sem link ativo**. Cada achado explica o IMPACTO ("nota de AC entra sem
    aprovador sugerido e fica parada na sua triagem") e traz o link pra
    resolver.
  - **Onde aparece:** card recolhível **"Saúde do roteamento"** nas
    Configurações **e** um chip **"🔧 Saúde do roteamento · N"** no bloco "Pra
    revisar" da Mesa (vermelho quando há severidade alta) — um linter que
    ninguém visita é o mesmo silêncio.
  - **Validado:** tsc limpo (API+web), 18/18 suítes; e2e local — no estado
    limpo devolve 0; com 3 problemas semeados de propósito (UF removida do
    gestor Norte, fornecedor com rota+destinatário, nota sem token) acusou os
    3 com as severidades certas; **no navegador** o chip na Mesa (3) e o card
    listando os problemas com "Ir resolver ›", console limpo, `.env.local`
    APAGADO e conferido. Deploy API+Pages, health 200, rota 401 sem sessão.
  - ⚠️ O banco LOCAL ficou com esses 3 problemas semeados (produção intacta —
    o linter em produção roda contra o dado real).
- [x] **Automação do aprovador — item 8: MODO TRIAGEM (card único + teclado)**
  *(28/07/2026 — NO AR; SEM migration; SÓ frontend, nenhuma rota nova)*. 10ª e
  última fatia aprovada do `IDEIAS_AUTOMACAO_2026-07-27.md` — explicada ao
  Guilherme ANTES de construir, como ele pediu.
  - **Por que existe (não é estética):** num estudo com médicos, a chance de
    prescrever antibiótico desnecessário subiu ~26% do começo ao fim do turno —
    a nota nº 90 de uma rajada é decidida com um cérebro pior que a nº 5, e a
    tabela longa favorece o clique no automático. O sistema já resolvia isso
    **pro gestor** (uma nota por tela, botão grande, avanço automático); quem
    ficava na lista longa era o admin, justo onde a rajada cobra mais caro.
  - **`pages/Triagem.tsx`** (rota `/triagem`, lazy — chunk de 3 KB gz): UMA
    nota por tela com o contexto que decide (valor grande, tipo, placa, "pede
    códigos", aprovador de destino com o **selo ✅/🔵 do 9.3** e o **carimbo de
    proveniência do item 3** — "vai pro Gestor Sul porque é o gestor de
    manutenção da UF PR"), contador "Nota X de Y" e o número de decisões da
    sessão.
  - **Teclado (o coração):** `A` autoriza direto · `E` manda pro aprovador ·
    `T` troca o aprovador · `→`/espaço pula · `←` volta · `Esc` fecha o
    seletor. Ignora as teclas quando o foco está num campo de texto.
  - **PAUSA SUGERIDA a cada 60 decisões** — é o ponto do estudo, não enfeite:
    tela cheia explicando que rajada erra mais no fim, com "Continuar mesmo
    assim" e "Voltar pra Mesa".
  - **Decisão de implementação (corrigida no teste pela UI):** o `E` usa o
    **envio normal** (`enviar-whatsapp`) e não o "adicionar ao link" — a página
    fixa `/p/` **recusa gestor de manutenção** (Norte/Sul), que é a maioria. O
    WhatsApp **não abre sozinho** (roubaria o foco e mataria o fluxo de
    teclado): o toast traz o botão "Abrir WhatsApp" pra quem quiser avisar
    agora.
  - **Entrada:** botão **"⚡ Triar uma por uma"** no bloco "Esperando VOCÊ" da
    Mesa, ao lado do "Ver todas na lista".
  - **Validado:** tsc limpo (API+web), build com o chunk isolado e bundle sem
    localhost; **no navegador** os 5 atalhos provados um a um (→ e ← navegando,
    `E` enviando e a fila caindo de 5 pra 4 com o toast + ação, `A`
    autorizando "no seu nome", `T` abrindo o seletor e a troca gravando),
    console limpo, `.env.local` APAGADO e conferido. Deploy só do site (a API
    não mudou), site 200 com o bundle novo.
- [x] **Automação do aprovador — item 6: PODAR O SINO (3 níveis + aba
  Atividade)** *(28/07/2026 — NO AR; SEM migration; API + web)*. Autorizado pelo
  Guilherme nesta sessão (era o único item aprovado que faltava decidir).
  - **O diagnóstico, medido em produção:** 248 avisos abertos, dos quais
    **176 (71%) eram `estoque_acao` + `lote_concluido` + `resumo_descartes`** —
    quase todos marcados como lidos, **nenhum resolvido**, porque não há ação a
    tomar. Log de auditoria fantasiado de alerta, afogando quem pede decisão.
    Um aviso que se aprende a ignorar é pior que nenhum: compra a sensação de
    cobertura.
  - **3 níveis por TIPO** (ortogonal à `severidade`, que é a cor do caso), em
    `lib/avisos.ts` → `NIVEL_POR_TIPO` como **`Record<TipoAviso, NivelAviso>`**
    de propósito: **tipo novo quebra o build** até ser classificado.
    `critico` = dinheiro/fraude (fornecedor bloqueado, preço acima do padrão,
    acima do combinado) · `atencao` = pede decisão (duplicata, filial, SLA,
    devolvida, robô mudo, ingestão atrasada…) · `log` = histórico
    (estoque_acao, lote_concluido, resumo_descartes, envio_agendado).
    `nivelDoAviso()` tem fallback **'atencao'** (nunca log) e um mapa separado
    pros 4 tipos que existem só no CHECK do banco.
  - **O que mudou no comportamento:** o **badge do sino** e o bloco "Pra
    revisar" da **Mesa** contam SÓ o que pede ação (o log deixou de ser
    pendência); `GET /api/avisos` aceita **`?nivel=caixa|log|todos`** (padrão
    caixa), devolve o `nivel` de cada aviso + `total_log`, e ordena **crítico
    sempre no topo**.
  - **Na tela Avisos:** duas abas — **"Precisa de você"** (crítico + atenção,
    com o contador de não-lidos) e **"Atividade"** (o log, com o total) — e
    borda **vermelha** nos críticos. O texto do cabeçalho muda por aba.
  - **Nada foi apagado nem arquivado em massa:** os 176 avisos de log seguem
    lá, na aba Atividade, com histórico intacto — mudou só a LEITURA. Efeito
    imediato em produção: a caixa foi de **248 → 72**.
  - **Validado:** tsc limpo (API+web), 18/18 suítes; e2e local (contador 17,
    caixa 23 com os 2 críticos primeiro, aba log com 3) e **no navegador** as
    duas abas com os textos e o crítico abrindo a lista, console limpo,
    `.env.local` APAGADO e conferido. Deploy API+Pages, health 200.
- [x] **ÍCONES: só Phosphor, zero emoji na interface** *(28/07/2026 — NO AR;
  SEM migration; API + web. Regra que o Guilherme reafirmou: "o combinado é
  usarmos phosphor icons pra todo o sistema")*: varredura completa do frontend
  — **25 arquivos** trocados, ~55 emoji diferentes mapeados pra componentes
  `@phosphor-icons/react`.
  - **A regra que vale de agora em diante:** ícone na interface é SEMPRE
    componente Phosphor (`<Package size={14} />`), nunca emoji no texto. Emoji
    dentro de string (label de `<option>`/`SelectBonito`, toast, rótulo em
    array de config) **não pode virar componente** — nesses casos o emoji foi
    REMOVIDO e o rótulo virou texto puro; onde o emoji ficava em JSX, virou
    componente com `size` + `className="inline align-[-0.15em]"` (alinha com
    a linha do texto).
  - **Onde ainda cabe emoji, de propósito:** a **mensagem do WhatsApp**
    (`lib/notificacao.ts`) — o WhatsApp não renderiza componente React, e o
    emoji ali ajuda o gestor a bater o olho. Só isso.
  - **Também limpo no backend** (texto que vira aviso no sino, e portanto
    aparece na interface): o título do aviso de garantia perdeu o `🛡` e o do
    aviso de devolução trocou `→` por "para".
  - **Ícones restaurados onde o emoji carregava significado** (não bastava
    apagar): chips de causa do PPV (mercado `TrendUp` / volume `Package` /
    fornecedor `Storefront` / negociar `Question`), consolidação regional
    (`PuzzlePiece`/`Warning`/`Scales`), direção do gasto (`TrendUp`/
    `TrendDown`), nível da oportunidade regional (`MapPin` cidade /
    `MapTrifold` estado) e os tipos da busca global ⌘K (`ArrowRight` área /
    `FileText` nota / `Buildings` fornecedor). O `Tile` do Custo passou a
    aceitar `React.ReactNode` no valor pra caber o ícone.
  - **Ferramenta usada** (fica documentada porque a mesma armadilha volta):
    script de sweep com heurística "emoji dentro de string × emoji em JSX" +
    merge automático no bloco de import do Phosphor. ⚠️ A 1ª versão colapsava
    a INDENTAÇÃO (o `replace(/  +/g,' ')` comia o recuo do arquivo) — 9
    arquivos precisaram ser restaurados de backup. O jeito certo é separar o
    recuo do corpo da linha antes de normalizar espaço. Depois do sweep sobra
    lixo de "string que começa com espaço" (`' Lixeira'`, `' Estoque (fila
    compartilhada)'`) — varri e corrigi 13 casos assim.
  - **Validado:** varredura final = **0 emoji** fora de comentário em TODO o
    `apps/web/src` e em `apps/api/src` (exceto o WhatsApp); `tsc` limpo
    (API+web), **18/18 suítes**, build limpo (bundle → workers.dev, sem
    localhost); **no navegador** (preview local): 14 rotas do admin + as
    lentes do Custo + a página do gestor (`/a/`) + a página fixa do aprovador
    (`/p/`, viewport 375px) — todas sem emoji, ícones com tamanho real
    (11–20px medidos por `getBoundingClientRect`), console limpo em aba nova;
    `.env.local` APAGADO e conferido antes do build. Deploy API + Pages
    (`--branch=main`), bundle novo conferido no ar (`index-DaFHbDrw.js`),
    health 200.
  - **Bug PRÉ-EXISTENTE encontrado de passagem (NÃO é do sweep — provei
    stashando as mudanças):** URL que não casa nenhuma rota (ex.: `/a-pagar`,
    que virou `/autorizados`) dá **tela branca + "Maximum update depth
    exceeded" em loop** no console. Falta uma rota `*` no `App.tsx`. Não
    mexi (fora do escopo do pedido) — fica anotado pro Guilherme decidir.
- [x] **MAPA — rodada 2 (o Guilherme disse "bugado e feio"; agora com OLHO)**
  *(28/07/2026 — NO AR; SEM migration; só frontend)*. A 1ª rodada foi feita às
  cegas (o painel do navegador não compõe quadro nesta sessão) e o resultado
  tinha defeito de verdade. Duas ferramentas resolveram a cegueira — e ficam
  documentadas porque valem pra QUALQUER trabalho visual futuro:
  - **(A) Rasterizador próprio** `scratchpad/render-mapa*.mjs`: lê o asset,
    preenche os estados por varredura de linha (3× supersampling + cobertura
    fracionária = antialias), desenha borda/bolha/halo e escreve um **PNG na
    mão** (zlib + blocos IHDR/IDAT/IEND). Eu abro o PNG com o Read e VEJO o
    mapa. Foi assim que achei o DF virado retângulo e o Nordeste serrilhado.
  - **(B) Chrome de verdade + proxy de uma porta**: o Chrome da extensão
    recusa `localhost`/`127.0.0.1`, mas aceita o **IP da LAN**. Como a API só
    libera CORS pra `localhost:3000`, subi `scratchpad/proxy-preview.mjs`
    (`10.3.3.12:4000` → `/api` no wrangler 8787, resto no vite 3100): app e API
    na MESMA origem, zero CORS, sessão injetada no localStorage e **print de
    tela real**. Para julgar dado de produção sem tocar no banco, instrumentei
    `window.fetch` no navegador pra devolver a distribuição real (16 UFs, SC =
    82%) — só no cliente, nada gravado.
  - **Defeitos consertados (todos vistos, não deduzidos):**
    1. **DF era um retângulo de 19 pontos** e o Nordeste serrilhado: a
       simplificação usava 0,35px pra todo mundo. Agora a tolerância é
       **proporcional ao tamanho do anel** (0,05–0,35px) — DF foi pra 45
       pontos, AL 89→139, SE 73→125, PB 207→268 (asset 98→102 KB, nada).
    2. **"Sem gasto" era quase igual ao degrau mais claro** — em produção 11
       dos 27 estados não têm gasto, então o mapa era um borrão cinza-azulado.
       Agora "sem gasto" é **cinza neutro quente + hachura diagonal** (padrão
       SVG), impossível de confundir com faixa de valor.
    3. **Bordas brancas de 1px em cada lado da divisa** somavam 2px e davam
       aspecto de quebra-cabeça. Viraram **fio escuro translúcido de 0,7px**
       (`--mapa-linha`) com junta arredondada.
    4. **Escala mentia sobre magnitude:** no quantil, TO (R$ 41 mil) ficava da
       MESMA cor que SC (R$ 3,7 mi). Para dinheiro agora são **faixas por
       ordem de grandeza** (cada degrau = 10× o anterior): SC sozinho no topo,
       SP um abaixo. Contagem (notas/fornecedores) segue quantil.
    5. **Sigla em estado sem dado era ruído** — agora só estado COM gasto
       ganha sigla (e ainda passa pelo teste de caber em pixel + não colidir).
    6. **Rótulo da legenda colidia** ("até R$ 100R$ 100"): virou barra
       contínua com marca **na divisa**, "R$" dito uma vez no título
       ("GASTO NO PERÍODO (R$)") e marcas curtas (1 mil · 10 mil · 100 mil · 1 mi).
    7. **Bolha marrom-suja** sobre estado navy: virou **anel** (miolo 24% +
       aro forte + halo claro por fora), sem o pontinho central que fazia
       parecer alvo de tiro.
    8. **Tooltip do estado anterior ficava preso na tela** ao clicar em outro
       (agora `setDica(null)` na seleção) e o vizinho apagado subiu de 0,28
       pra 0,42 (a 0,28 o país desaparecia em volta do estado escolhido).
    9. **Sombra suave** sob o país (drop-shadow no `<g>`, conferido no
       computed style) + **teto de 520px** de altura: mapa e legenda passaram
       a caber na mesma tela (antes a legenda ficava abaixo da dobra).
  - **Validado com PRINT** (claro e escuro, dado local e dado com a forma da
    produção): mapa, hover com tooltip, clique com zoom no estado + painel de
    fornecedores, "voltar pro Brasil", legenda sem colisão. `tsc` limpo,
    build limpo, deploy Pages `--branch=main` com o bundle novo conferido no
    ar. ⚠️ Uma substituição por script chegou a **duplicar o MapaBrasil.tsx**
    (dois `export default`) — consertado e conferido; a lição fica: edição em
    massa por regex neste arquivo precisa de conferência de contagem depois.
- [x] **Tabela de Notas voltou a ser fina** *(28/07/2026 — NO AR; SEM
  migration; SÓ frontend — reclamação do Guilherme: "as notas estão muito
  grossas e grandes")*: a linha da tela Notas tinha ido de **53px pra 73–97px**.
  **Não era o Phosphor** (medi com o sweep stashado): eram as duas colunas
  novas do plano de automação, cada uma empilhando um 2º elemento:
  - **Aprovador (9.2/9.3):** o `SelectBonito` é `h-11` (44px — alvo de toque,
    certo em formulário, grosso em lista) e embaixo dele havia o link "trocar
    padrão do fornecedor" numa 2ª linha. Agora: `SelectBonito` ganhou a prop
    **`compacto`** (32px, `text-xs`, popover em `top-9`) e o link virou um
    **ícone `Buildings`** ao lado (tooltip explica; **azul** quando o selo é
    'observado', que é o convite pra promover a padrão). Ao clicar, o 2º
    seletor **substitui** o 1º na mesma linha (com ✕ pra voltar) em vez de
    empilhar.
  - **Situação (9.1):** o nome de quem decidiu estava num `<p>` abaixo do
    badge; virou a MESMA linha (`badge · ✍️ nome`, com `truncate` em 8rem e o
    nome inteiro no tooltip).
  - **Densidade:** as 27 células da tabela foram de `py-3.5` pra **`py-2.5`**.
  - **Resultado medido:** linha comum **45px**, linha com o seletor de
    aprovador **53px** (antes 73/97) — a lista ficou mais fina que era ANTES
    da coluna de aprovador existir. Cabeçalho 41px.
  - Validado: `tsc` limpo, build limpo (bundle sem localhost); no navegador
    medi as alturas antes/depois, abri e fechei o 2º seletor (linha fica em
    53px nos dois estados), console limpo em aba nova; deploy só do site
    (`--branch=main`), bundle novo conferido no ar.
  - **Regra que fica:** controle de formulário (44px) NÃO entra em linha de
    tabela sem a variante `compacto`, e coluna de lista mostra UMA linha —
    informação secundária vai pra tooltip ou pra um ícone, nunca pra uma 2ª
    linha (multiplica por N linhas e engrossa a tela toda).
- [x] **Nota de estoque não mostra mais um gestor como aprovador** *(28/07/2026
  — NO AR; SEM migration; API + web + correção de 16 linhas em produção.
  Relato do Guilherme: "mesmo que um fornecedor tenha ido pro estoque e
  autorizado pelo estoque está aparecendo como se fosse o Sassa, parece que o
  Sassa está passando por cima do aprovador padrão")*:
  - **Diagnóstico (dado de produção, não teoria):** 16 notas tinham
    `rota_estoque=1` **E** `gestor_id` preenchido ao mesmo tempo — 13 com
    `gestor-sul` (Sassa) e 3 com Gustavo Bugança. Todas as 16 foram decididas
    pelo ESTOQUE ("Thales - Estoque"), mas a coluna Aprovador exibia
    `gestor_nome` e parecia que o gestor tinha decidido. **Ninguém passou por
    cima de ninguém** — era exibição em cima de dado incoerente.
  - **Causa raiz — a exclusividade não valia na ENTRADA.** O sistema declara
    que rota de estoque e aprovador de gestor são exclusivos (o `PUT /notas/:id`,
    o `aplicar-lote` e o `PUT /fornecedores/:id` fazem `gestor_id = NULL` ao
    ligar a rota), mas os **dois caminhos de criação** não:
    - **`importar.ts` (robô DFe):** quando o fornecedor tinha rota de estoque,
      só o MOTIVO era reescrito pra `ROTA_ESTOQUE`; o `gestorId` resolvido pela
      cadeia (fornecedor > filial > regra > **UF**) continuava sendo gravado —
      e é a UF que trazia o Sassa (gestor de manutenção do Sul).
    - **`POST /notas` (cadastro/lote):** aceitava `rota_estoque: true` junto com
      um `gestor_id` e gravava os dois. Agora o servidor DECIDE pela política
      do fornecedor (`rotaEstoqueFinal = querRotaEstoque || politica.rota_estoque === 1`)
      e zera gestor/`gestorEhManutencao` — não confia no que o navegador mandou.
      Também: fornecedor de rota de estoque **não aprende gestor** no
      `memorizarFornecedor` (senão a ficha ficaria com os dois).
  - **A tela deixou de mentir mesmo com dado torto:** a ROTA vence o nome do
    gestor na coluna Aprovador (`CelulaAprovador`, leitura e seletor), no chip
    do cabeçalho do detalhe e na frase "Foi pro X porque…". E o critério é o
    MESMO da fila do estoque: `nota.rota_estoque` **OU**
    `fornecedor.rota_estoque` — havia outras **18 notas** antigas (flag da nota
    = 0, fornecedor marcado depois) que a fila do estoque pega pelo "ou" e que
    mostravam o gestor; 4 delas já decididas pelo estoque.
  - **Bônus honesto:** no detalhe de nota de estoque, o card "Autorização"
    deixou de oferecer "Enviar por WhatsApp"/"Adicionar ao link" (o backend
    RECUSA enviar nota de estoque ao gestor desde a Fatia 2 — era botão que só
    dava erro) e explica que quem decide é o time do estoque, com o caminho pra
    mudar (trocar o aprovador na lista ou tirar a rota do fornecedor).
  - **Produção:** as 16 notas foram corrigidas (`gestor_id = NULL` +
    `motivo_roteamento = 'ROTA_ESTOQUE'`), com backup dos valores antigos antes
    do UPDATE. Nenhuma estava em fila de gestor (0 `enviada_gestor`), então
    nada de link/PIN foi afetado. Invariante conferida depois: **0 notas com os
    dois**, 82 notas de estoque, 556 notas no total. Fornecedores já estavam
    limpos (0 com rota+destinatário — a auditoria de 26/07 tinha arrumado o
    único caso).
  - **Validado:** tsc limpo (API+web), 18/18 suítes; **e2e local** nos DOIS
    caminhos de entrada — cadastro manual mandando `gestor_id: gestor-sul` de
    propósito → nota nasceu com `gestor_id NULL`, `rota_estoque=1`,
    `ROTA_ESTOQUE`; importação DFe do mesmo fornecedor → idem
    (`gestor_sugerido: null`); **no navegador**: a coluna mostra "Estoque" nos
    3 casos (nota marcada, fornecedor marcado, nota já decidida), o detalhe
    mostra "→ Estoque" + a explicação da fila, e uma nota de gestor segue
    normal (chip do gestor + "Reenviar por WhatsApp") — sem regressão; console
    limpo, `.env.local` APAGADO e conferido. Deploy API + Pages
    (`--branch=main`, bundle novo conferido no ar), health 200.
- [x] **MAPA DO BRASIL 2.0 — mapa bonito, fluido e honesto** *(28/07/2026 — NO
  AR; SEM migration; SÓ frontend. Pedido do Guilherme: "faça um mapa bem
  melhor, veja inspirações… empresas gigantes")*. Pesquisa que embasou cada
  peça: **Datawrapper** (blog da reforma dos mapas deles e o guia de paleta pra
  choropleth), **Flannery** (escala perceptual de símbolo proporcional) e o
  parâmetro oficial de projeção do **IBGE** pro Brasil.
  - **Projeção trocada pra ALBERS CÔNICA EQUIVALENTE** (lon_0 -54, lat_0 -12,
    paralelos-padrão -2 e -22, SIRGAS 2000 — o que o IBGE usa). A anterior era
    equiretangular linear: o país saía esticado no leste-oeste e o Sul
    achatado. Agora a silhueta é a que todo mundo reconhece e área de estado
    fica comparável (é projeção equivalente). O asset foi **reprojetado a
    partir do próprio asset antigo** (a equiretangular é reversível) — nenhum
    download novo. Script `apps/web/scripts/gera-mapa-albers.mjs` (fica no
    repo; ⚠️ a entrada dele é o asset ANTIGO, não a saída Albers).
  - **Malha 2,7× mais leve:** ilhota irrelevante descartada (SP tinha 60 anéis,
    quase todos lixo de 1px → 1) + **Douglas–Peucker** com tolerância medida em
    PIXEL do viewBox (0,35px). Asset caiu de **264 KB → 98 KB**, 8.314 pontos.
  - **Cor em DEGRAUS por QUANTIL** (5 classes) em vez de alpha contínuo: o olho
    não distingue tom próximo, e gasto é dado concentrado (corte linear jogava
    26 estados na mesma faixa clara). Estado sem gasto tem cor PRÓPRIA
    (`--mapa-vazio`) — "sem dado" não pode ler como "gastei pouco". Tokens
    `--mapa-1..5`/`--mapa-vazio`/`--mapa-bolha`/`--mapa-foco` no `index.css`
    com **segundo mapa no escuro** (no escuro o degrau cresce pro CLARO).
  - **Legenda que filtra:** passar o mouse num degrau apaga os estados das
    outras faixas (o "highlighting on hover" do Datawrapper). Provado no
    navegador: hover no 5º degrau deixou 1 estado aceso e 26 em 0,28.
  - **Bolha com compensação de Flannery** (expoente **0,5716**, não 0,5): o
    olho subestima círculo grande. Bolha grande desenhada primeiro (a pequena
    nunca fica escondida), raio ÷ zoom pra manter tamanho de TELA constante.
  - **Zoom no estado** com transição de mola (`--mola`) via **atributo**
    `transform` num `<g>` (atributo vale em qualquer motor; o navegador moderno
    ainda anima pela transição CSS) — nada de animar viewBox/width/height.
    Controles no canto inferior direito, **44×44** (DESIGN.md §4), com
    "voltar pro Brasil". Traço com `vector-effect` pra não engordar no zoom.
  - **Rótulo com mecanismo de colocação de verdade:** a sigla só entra se
    couber em **pixel de tela** (≥28×15px reais — daí ela sumir no celular) e
    se **não colidir** com sigla já colocada, em colocação gulosa do estado
    maior pro menor. Fonte fixa em 12,5px reais (calculada de
    `larguraTela/1000` via ResizeObserver), então não encolhe no celular nem
    incha no monitor grande. No celular caiu de 26 pra 21 siglas, **0 colisão**
    (antes PB×PE se sobrepunham).
  - **Tooltip próprio** seguindo o ponteiro (o `<title>` nativo do SVG demora
    ~1s e não estiliza), virando de lado perto da borda; `<title>` mantido pro
    leitor de tela + `tabIndex`/Enter em cada estado.
  - **Seletor de métrica** (Gasto · Notas · Fornecedores) recolorindo mapa,
    legenda e bolha; **painel** reformado: sem seleção mostra "Onde está o
    dinheiro" (top 12 estados com barra proporcional), com seleção mostra os
    fornecedores da UF ordenados pelo ranking regional, com troféu no 1º,
    barra de participação, município e link pra ficha.
  - **Perf:** `MapaBrasil` virou **lazy** dentro do Custo — a lente do mapa
    (125 KB / 47 KB gz) só baixa quando é aberta; o chunk do Custo caiu de
    **291 KB → 164 KB** (85 → 38,6 KB gz).
  - **Validado (sem poder ver pixel — o painel do navegador não compõe quadro
    nesta sessão, então medi tudo):** 10/10 capitais caem DENTRO do estado
    certo (prova de que projeção e malha falam a mesma língua); silhueta
    conferida por rasterização ASCII 78×40 (Brasil reconhecível: bico de RR/AP,
    ombro do Nordeste, ponta de PB, cauda do Sul); toda bolha cai no estado do
    seu município (Chapecó→SC, Curitiba→PR, São Paulo→SP); rótulos sem colisão
    no celular (309px) e no desktop; zoom aplica/desfaz o transform e o raio da
    bolha compensa; tooltip com o texto certo; legenda apagando as outras
    faixas; tokens do mapa resolvendo nos DOIS temas; `tsc` limpo; build limpo
    (bundle → workers.dev, sem localhost); deploy Pages `--branch=main` com o
    bundle novo conferido no ar. **O julgamento visual ("ficou bonito?") fica
    com o Guilherme:** Custo → Fornecedores → Mapa do Brasil.
- [x] **MAPA 3.0 — o mapa refeito com base em PESQUISA (workflow multi-agente)**
  *(28/07/2026 — NO AR; SEM migration; só frontend)*. O Guilherme pediu pesquisa
  grande com workflow e vários agentes antes de mexer: 6 frentes × (pesquisa +
  verificação) + síntese + crítica. O journal fica em
  `subagents/workflows/wf_1a6cee45-733/journal.jsonl`.
  - **O DIAGNÓSTICO que mudou o desenho** (convergiu em 3 frentes independentes):
    o mapa não era feio por acaso — ele **pintava um valor ABSOLUTO**. Régua do
    **Financial Times** (Visual Vocabulary, Spatial): choropleth = "rate/ratio",
    símbolo proporcional = "count/magnitude". **Datawrapper**: "Choropleth maps
    work best for relative data… If you want to map absolute data, consider a
    symbol map instead." Gasto em R$ é magnitude e o nosso é concentrado (SC =
    82%) → cor jamais daria conta. **Correção:** a BOLHA carrega o R$ e a cor
    ganhou modo de TAXA ("Como você compra" = ranking regional médio da UF,
    ponderado por gasto, calculado no cliente a partir dos pontos que a rota já
    devolve — sem mexer na API).
  - **Quebras naturais** (k-médias 1D determinística, ideia do Jenks, ~30 linhas
    sem dependência) no lugar das faixas por ordem de grandeza: em distribuição
    enviesada a régua manual engana — com quebra natural, TO (R$ 41 mil) para de
    ficar da mesma cor que SC (R$ 3,7 mi).
  - **Números de produto, não chute** (Apache Superset *Country Map*, nosso gêmeo
    técnico — SVG a partir de GeoJSON local, "does not rely on any third-party
    map services"): vizinho apagado **0.3** (era 0.42 no olhômetro); traço
    **0.6px → 1.5px** no selecionado (peso, não outra cor); zoom manual travado
    em **4×**; e **arrasto de 5px cancela o clique** — que a gente NÃO tinha e
    era bug latente no celular (swipe virava seleção de estado).
  - **Cor sem olhômetro:** rampa **ColorBrewer "Blues" 5 classes**
    (#eff3ff #bdd7e7 #6baed6 #3182bd #08519c), ranking em **Okabe-Ito** (segura
    pra daltonismo), **fundo bege #fff1e5** (o papel do FT — nem Economist nem FT
    põem mapa em branco puro) e **fio de divisa branco fino** (padrão Economist),
    que é o conserto de verdade do "aspecto de quebra-cabeça".
  - **Voo do zoom** com a margem **0.9** do exemplo oficial do d3 e **duração
    derivada do tamanho do salto** (320–750 ms), curva `emphasized decelerate` do
    Material 3 — sem overshoot, porque mola em elemento grande dá náusea.
  - **Sombra desligada DURANTE o voo:** blur é convolução; o artigo do Chrome
    mediu quadros de ~90 ms num Moto G4 animando com sombra. Volta no fim.
  - **VISÃO "BLOCOS"** (tile grid map): a grade publicada do **geofacet**
    (`br_states_grid1`, MIT), com o Sul **empilhado** (PR→SC→RS) porque na grade
    original SC fica ao lado do PR e SC é justamente o estado que concentra o
    gasto. Novo asset `lib/mapa-blocos.ts` (~700 bytes). Existe porque no mapa
    real, em 375px, só ~21 das 27 siglas cabem e AL/SE/DF nunca cabem — no bloco
    todo estado tem a MESMA área, cabe sigla + valor e o alvo de toque é
    uniforme. Fundamentação do trade-off: Barreto, Esperança & Kosminsky
    (InfoDesign 2018) provaram que nenhum arranjo preserva ao mesmo tempo
    vizinhança, distância uniforme e forma do país — quadrado troca vizinhança
    por legibilidade, e a sigla dentro da célula é o que resolve.
  - **Localização de cada fornecedor** (o pedido literal): bolha por município
    com **leque determinístico** quando há mais de um fornecedor na mesma cidade
    (antes um escondia o outro), e **nome da cidade ao lado de cada bolha** com o
    estado aberto. Bolha = anel sólido com halo claro por fora (padrão de
    impresso: ponto de cidade do Economist tem contorno branco alinhado por fora)
    — a versão translúcida da mesma família de azul desaparecia sobre o estado
    escuro (vi no print).
  - **Barra ordenada com destaque cruzado** (recurso que o Datawrapper lançou pra
    legenda): passar o mouse na lista acende o estado no mapa e vice-versa — é o
    que mostra que o líder é 7,6× o segundo, coisa que cor nenhuma mostra. E o
    cabeçalho declara a concentração ("SC concentra 84%").
  - **Legenda virou instrumento:** barra contínua + marca na divisa + **quantos
    estados caem em cada faixa** ("7 UFs · 4 UFs · 3 UFs · 1 UF · 1 UF").
  - **Teclado no contrato do Highcharts:** UM Tab entra no mapa, **setas** andam
    entre estados **ordenados por gasto**, Enter abre, Esc volta — antes eram 27
    paradas de Tab. E a dica **ANCORA** no foco por teclado com "Esc fecha"
    (WCAG 1.4.13: dica que só segue o mouse nunca é alcançável).
  - **Ferramentas de verificação que ficam** (valem pra qualquer trabalho visual
    futuro): `scratchpad/render-mapa*.mjs` (rasterizador próprio que gera PNG do
    mapa pra eu VER) e `scratchpad/proxy-preview.mjs` (proxy de uma porta —
    `10.3.3.12:4000` serve app+API na mesma origem, sem CORS, e o Chrome tira
    print de verdade; o Chrome da extensão recusa `localhost` mas aceita o IP da
    LAN). Pra julgar com dado de produção sem tocar no banco, instrumentei
    `window.fetch` no navegador com a distribuição real.
  - **Validado com PRINT**, claro e escuro, dado local e dado com a forma da
    produção: mapa, blocos, modo "como você compra", hover com tooltip, clique
    com voo + nome das cidades, "voltar pro Brasil", legenda sem colisão. `tsc`
    limpo, build limpo (mapa é chunk lazy de 52 KB gz), deploy Pages
    `--branch=main` com bundle novo conferido no ar, health 200.
  - **Correção logo em seguida (28/07, no ar):** o Guilherme viu os fornecedores
    da MESMA cidade desenhados num ANEL (leque) — virava um padrão feio de
    círculos e escondia o município. Troquei por **uma bolha por CIDADE** (mapa
    de símbolo de verdade): agrego os `pontos` por município, área ∝ R$ gasto
    ali (Flannery), **nome da cidade escrito ao lado** (todas com o estado
    aberto; as maiores sem colidir na visão Brasil) e o clique abre a lista dos
    fornecedores dela no painel. Provado no navegador com 71 fornecedores
    semeados em 13 cidades (o cenário que gerava os anéis) → 13 bolhas limpas,
    nomes legíveis, zero anel; e o voo pro estado mostrando as cidades dele.
- [x] **MAPA 4.0 — mapa interativo DE VERDADE (Leaflet + base CARTO)**
  *(28/07/2026 — NO AR; SEM migration; só frontend; dep nova `leaflet` + tipos)*.
  O Guilherme foi claro: "quero os fornecedores exatamente localizados como um
  Google Maps, zoom o quanto quiser, e um mapa bonito como site de empresa de
  luxo". Isso encerra o SVG desenhado à mão — e a regra antiga de "sem serviço
  externo" foi **explicitamente revogada por ele** pra ter base cartográfica
  real. `components/MapaFornecedores.tsx` substituiu o `MapaBrasil.tsx` (SVG
  Albers) na lente do mapa; os arquivos antigos (`MapaBrasil.tsx`,
  `mapa-blocos.ts`, `mapa-brasil.ts`) foram **apagados** — sem referência.
  - **Base CARTO** (Positron no claro / Dark Matter no escuro — o estilo
    minimalista dos dashboards premium), tiles `basemaps.cartocdn.com` (sem
    chave; atribuição CARTO/OSM no canto, exigência de licença). Precisa de
    internet em runtime — o app já é online, então tudo bem.
  - **Leaflet, não MapLibre.** Tentei MapLibre GL v6 primeiro; o render loop
    **travava no dev do Vite** (pedia só 4 tiles e não pintava — provável bug
    do worker WebGL na v6). Troquei por **Leaflet 1.9** (sem WebGL, sem worker,
    à prova de bala): raster tiles, `circleMarker`, `flyTo`, zoom fracionário
    (`zoomSnap: 0.25`) = sensação de "aproximar o quanto quiser". ⚠️ Ao instalar
    o leaflet o Vite dev **falhou o import lazy até re-otimizar a dep** — tive
    que matar e reiniciar o `vite` (limpar `node_modules/.vite`); em produção
    o build já resolve isso.
  - **Uma bolha por CIDADE**, no ponto geográfico exato (lat/lng do município da
    NF-e), área ∝ R$ gasto (Flannery), navy no claro / âmbar no escuro, halo
    branco por fora, nome da cidade escrito ao lado (divIcon com text-shadow),
    tooltip no hover, clique → voo até a cidade + painel lista os fornecedores
    dela (link pra ficha, chip de ranking).
  - **LIMITE HONESTO documentado na própria tela:** a NF-e dá a localização por
    MUNICÍPIO, não o endereço da rua — então a bolha fica no ponto da cidade,
    não na esquina. Sobre o mapa real dá pra ver a cidade, separar uma da outra
    e ampliar à vontade.
  - **Tema:** MutationObserver no `data-theme` troca os tiles (setUrl) e recolore
    as bolhas via estado React (`temaEscuro`), redesenhando a camada.
  - **Validado no Chrome real** (o proxy `10.3.3.12:4000` + sessão + `window.fetch`
    instrumentado com a distribuição de produção): base CARTO carregando (30
    tiles), 13 cidades = 13 bolhas limpas com nomes, **zero anel**, clique
    voando pra cidade, painel listando fornecedores, e o **escuro** com Dark
    Matter + bolhas âmbar. `tsc` limpo, build limpo (chunk lazy
    MapaFornecedores 47 KB gz + 6 KB gz de CSS), deploy Pages `--branch=main`
    com bundle novo conferido no ar, health 200.
  - **Restam ideias** (pesquisa, não feitas): endereço exato exigiria geocodificar
    o logradouro da NF-e (temos só o município); clustering quando muitas cidades
    (hoje some no zoom, aceitável); cartograma Dorling como formato alternativo.
- [x] **MAPA 5.0 — mancha de calor + bolhas, tudo pintado por nós em canvas**
  *(28/07/2026; SÓ frontend, SEM migration. Pedido do Guilherme: "mapa MUITO
  BONITO E FLUIDO, que não bugue ao abrir, sem essas bolas de fornecedor feias,
  e que dê pra mexer como se fosse a 240 fps")*. Decisões dele nesta rodada:
  **mancha de calor de longe + pinos ao aproximar**, base minimalista
  claro/escuro, abre enquadrando o Brasil, painel do lado.
  - **Como ficou:** o Leaflet passou a cuidar SÓ da base (CARTO Positron/Dark
    Matter) e do gesto. Todo o resto é pintado por nós em **duas telas de
    canvas** dentro do `overlayPane`: uma da mancha de calor e outra das
    bolhas+nomes. Longe = mancha (onde o dinheiro se concentra); perto = uma
    bolha por CIDADE com nome e valor. A troca é contínua, comandada pelo zoom
    (mancha some entre 6,2 e 8,6; bolha entra entre 5 e 6,9).
  - **Por que canvas:** antes cada cidade era um `circleMarker` SVG + um
    marcador de HTML pro nome — dezenas de elementos que o navegador
    recalculava a cada gesto. Agora o desenho é uma passada de pintura.
    **Medido na banca de teste:** passe da mancha **3,3 ms** (e só roda quando
    o mapa PARA), passe das bolhas **0,38 ms por quadro** (o que anima no
    hover) — contra 4,2 ms de orçamento a 240 fps. **Arrastando não roda JS
    nenhum:** as telas moram no painel do Leaflet, que a placa de vídeo desloca
    inteiro (por isso o listener é `moveend`, NUNCA `move` — repintar por
    quadro de arrasto era o que travaria tudo).
  - **3 BUGS REAIS achados olhando o navegador (não deduzindo):**
    1. **Mapa branco ao abrir** — a animação de "aparecer" dos quadradinhos do
       Leaflet roda em quadro de animação; com a aba em SEGUNDO PLANO enquanto
       o mapa carrega, o navegador congela os quadros e os tiles ficam presos
       em `opacity: 0.22` PARA SEMPRE. Era esse o "buga ao abrir". Corrigido
       com `fadeAnimation: false` + repintura no `visibilitychange`.
    2. **Mapa preto ao trocar de tema** — `tileLayer.setUrl()` chama o
       `redraw()` do Leaflet, que remonta os endereços com `_tileZoom` **sem
       arredondar**; com o zoom contínuo (`zoomSnap: 0`) isso pede
       `.../dark_all/**8.5**/127/209.png`, que dá 404. Corrigido TROCANDO a
       camada (a nova entra, a velha sai quando carrega) em vez de trocar a
       URL — camada nova nasce com zoom inteiro.
    3. **Faixa branca embaixo do mapa** — a grade estica as duas colunas pela
       mais alta, e o mapa tinha altura fixa; a legenda flutuante caía fora
       dele. Card virou `flex` e o mapa `flex-1`.
  - **O `setTimeout(60ms)` que existia pra "ajustar o tamanho" virou
    `ResizeObserver`** (cria o mapa só quando o card TEM tamanho e refaz a cada
    mudança) — conferido em 418px de largura: telas de canvas redimensionaram
    junto (568px = 418×1,36).
  - **Bolha bonita, sem cara de bola:** sombra de contato (descola do mapa),
    brilho da cor só no hover/selecionada, miolo em degradê de vidro, halo
    claro por fora (padrão de impresso) e anel nítido; a **selecionada vira cor
    cheia**. Sem pontinho central (a lição de 28/07: parecia alvo de tiro).
    Tamanho por **Flannery** (`0,5716`). No ESCURO a pintura é quase opaca e
    clara de propósito — cor translúcida sobre preto vira BARRO (vi acontecer).
  - **Paleta da mancha** (escolha do Guilherme): azul pálido → azul-marinho da
    marca → **violeta** → rosa → âmbar no pico. A subida passa POR DENTRO do
    roxo porque azul→âmbar em linha reta dá **marrom sujo** (foi a 1ª versão,
    feia). Queda do pincel é RÁPIDA (núcleo quente pequeno, halo largo e frio);
    com queda lenta o topo da paleta se espalha e a mancha vira bolha de lava
    (foi a 2ª versão, também feia).
  - **Miudezas:** balão de informação é NOSSO (HTML com a tipografia e a sombra
    do DESIGN.md, seguindo o ponteiro e virando de lado na borda), controles
    de 44px em vidro fosco, nomes com colocação gulosa sem colisão (maior
    primeiro) e valor junto a partir do zoom 7,6, `flyTo` de 0,85s,
    `maxBounds` pra não se perder do outro lado do mundo, e
    `prefers-reduced-motion` respeitado (sem cascata de entrada, sem voo).
  - **Validado** numa banca de teste isolada (`mapa-teste.html` +
    `src/mapa-teste.tsx`, sem login e sem API, com dados na forma da produção —
    SC concentrando ~82%), aberta no Chrome de verdade pelo IP da LAN: claro,
    escuro, hover com balão, clique voando pra cidade, volta pro Brasil,
    largura de celular (418px) e as medições de tempo acima. **Banca APAGADA**
    depois. `tsc` limpo e `deploy.ps1 -Web -Validar` OK (bundle sem localhost;
    o mapa é chunk lazy de 54 KB gz — só baixa quem abre a lente).
  - **A mancha NÃO some mais ao aproximar** *(ajuste do Guilherme logo depois
    da 1ª publicação)*: a versão inicial dissolvia a mancha entre o zoom 6,2 e
    o 8,6 (só bolha de perto). Agora ela vale em TODO zoom, com as bolhas por
    cima. Junto veio um **teto de 92px no raio** do borrão: sem ele, aproximado
    a cauda fria do degradê se espalha e a mancha vira NEVOEIRO cobrindo a tela
    (vi acontecer); com teto ela fica um brilho em volta de cada cidade. Sumiu
    o `aplicarOpacidade`/listener de `zoom` e o atalho que pulava a pintura em
    zoom alto.
  - **NADA SOME COM O ZOOM** *(3ª rodada de ajuste, mesmo dia)*: as bolhas
    também deixaram de aparecer/sumir por faixa de zoom (antes nasciam entre 5
    e 6,9). Agora **toda cidade é desenhada em todo zoom**; o que muda com a
    distância é só o PESO (0,72 do tamanho com o país na tela → cheio a partir
    do zoom 7), e hover/selecionada ganham o tamanho cheio na hora. Piso do
    raio subiu pra 7px (cidade de gasto miúdo continua ponto visível e
    clicável). O ÚNICO que ainda se rende à falta de espaço é o **rótulo** —
    com 67 cidades e o país na tela não cabem 67 nomes sem virar borrão; a
    bolha continua lá.
  - **Acabamento proporcional ao tamanho:** halo de 2,6px numa bolinha de 4px
    virava um amontoado de anéis (visto no teste com 67 cidades, o enxame do
    oeste de SC). Sombra, halo e espessura do anel agora escalam com o raio —
    bolha pequena vira ponto limpo, bolha grande mantém o acabamento cheio.
  - **Sincronismo do zoom (fluidez):** a nossa camada não tinha a classe
    `leaflet-zoom-animated`, então a transformação que aplicamos no `zoomanim`
    valia NA HORA e as bolhas saltavam pro lugar final enquanto os quadradinhos
    ainda estavam a caminho — desencontro que o olho lê como travado. Com a
    classe, a pintura anima com a MESMA transição dos tiles (medido no
    navegador: 0,25s dos dois lados). O `reposicionar` roda em moveend/zoomend,
    que o Leaflet dispara DEPOIS de tirar a classe de animação — então não
    escorrega.
  - **"Cidade nova de nota nova sempre aparece" — conferido em produção**
    (consulta só de leitura): a rota do mapa não tem teto (traz todo fornecedor
    com `cmun` e nota no período) e o robô de NF-e grava a cidade no cadastro
    (`memorizarFornecedor` com `cmun`/`municipio`, upsert com COALESCE que
    nunca apaga). Números: **27/07 = 14 de 14 notas XML com cidade; 28/07 = 6
    de 6**. Fora do mapa ficam (a) as **NFS-e**, que não trazem município no
    documento — 89 fornecedores / 183 notas hoje, e é o número que a tela
    DECLARA em "sem localização" —, (b) 6 notas de DANFE em PDF e (c) **3
    fornecedores** cujas únicas notas XML entraram em 26/07, horas ANTES do
    deploy que passou a capturar o `enderEmit` (têm snapshot: um reprocesso
    resolveria).
  - **NO AR (28/07/2026):** deploy do site em três rodadas (mapa novo → mancha
    que não some → bolhas que não somem + acabamento), sempre com
    `--branch=main` porque estamos na branch `reforma-custo-mapa`. Conferido
    comparando o `index-*.js` do `dist` com o que o `autorizanf.pages.dev`
    serve — bateu (`index-CUJDQfEF.js`). A API não mudou em nenhuma delas.
  - ⚠️ **Não conferido no olho:** o acabamento proporcional e o peso 0,72 (a
    extensão do Chrome foi desligada antes da última olhada). O que ficou
    PROVADO por medida: `tsc`/build limpos, a transição de 0,25s igual à dos
    tiles, e que na visão do Brasil as duas telas têm tinta (mancha 37.769
    pixels, bolhas 3.546 — as 67 cidades desenhadas).
  - **RODADA 4 — o "mapa fica branco no zoom" era MEU, e a bolha voltou a ser
    só de perto** *(28/07, depois do Guilherme dizer "tá errado")*. Duas
    correções minhas e uma reversão:
    1. 🔴 **A CAUSA DO BRANCO: `updateWhenZooming: false`** na camada de
       tiles — "economia" que eu tinha ligado. Lendo o fonte do Leaflet
       instalado (`GridLayer._setView`, linha 11662):
       `var tileZoomChanged = this.options.updateWhenZooming && (tileZoom !== this._tileZoom)`
       e o bloco que grava `this._tileZoom` só roda com `!noUpdate ||
       tileZoomChanged`. Durante a animação de zoom o Leaflet chama `_setView`
       com `noUpdate=true`; com a opção desligada, `tileZoomChanged` é sempre
       falso e **o nível dos tiles fica congelado no antigo**. Aí o `_update`
       seguinte carrega tiles do nível ERRADO pro enquadramento novo — cobrem
       só um pedaço e o resto fica BRANCO. Só se recupera quando o salto passa
       de 1 nível (a guarda da linha 11778, `Math.abs(zoom - this._tileZoom) >
       1`, chama `_setView`) — daí o "fica branco e volta depois". Opção
       REMOVIDA (volta ao padrão `true`); `keepBuffer` 3 → 4.
    2. 🔴 **A pintura escorregava no zoom:** eu tinha copiado a conta do
       `_updateTransform` do renderizador de canvas do Leaflet com UM erro —
       `map.project(this._center, zoom)` usa o zoom NOVO, e eu passava o
       ATUAL. O deslocamento saía errado por um fator: a mancha/bolhas
       deslizavam durante a animação e davam um tranco no fim. Corrigido.
    3. **Bolha voltou a ser só de perto** (o Guilherme foi explícito: "as
       bolhas devem aparecer só quando o zoom estiver próximo da cidade").
       Some entre o zoom 8 e o 10 — hover e selecionada continuam trazendo a
       bolha na hora, em qualquer distância, senão não dá pra apontar cidade de
       longe. Clique na lista voa pro zoom 11 (onde a bolha já está inteira). A
       MANCHA continua em todo zoom, como ele pediu.
    4. **`wheelDebounceTime` 12 → 40** (o padrão): 12ms era "responsivo" na
       teoria e picotado na prática — cada dentinho da rodinha virava uma
       animação própria e a seguinte cortava a anterior (`map._stop()`).
    - Publicado (`index-Rp3uxyyu.js` conferido no ar). ⚠️ **Nada desta rodada
      foi visto por mim** — a extensão do Chrome estava desligada nas
      configurações do Guilherme. O conserto do branco vem de LEITURA DO FONTE
      da biblioteca, não de tentativa e erro; falta a confirmação dele na tela.
- [x] **Diagnóstico completo + Faixa 1 dos consertos** *(28/07/2026 — NO AR;
  migration **0067** aplicada e registrada no remoto ANTES do deploy; API +
  Pages com `--branch=main`, bundle conferido no ar)*. A auditoria pedida pelo
  Guilherme ("erros de automação, conexão, design, lentidão") está em
  **`DIAGNOSTICO_2026-07-28.md`** na raiz — 15 achados com evidência medida em
  produção, 3 faixas por ganho÷esforço, e as DECISÕES dele registradas no topo
  (pagamento é fora do sistema; vencimento chega por email/zap; sino: desligar
  fornecedor_novo/divergencia/filial + aviso acionável vira tarefa; Estoque
  ganha "não é minha"; WhatsApp segue manual). Nesta rodada saiu a **Faixa 1**
  (6 consertos baratos):
  - **Janela de arrependimento reagenda (bug)**: o agendamento só nascia no
    cadastro/importação — nota que VOLTAVA pra 'recebida' (devolvida, reaberta,
    editada) ficava parada pra sempre (produção: 42 recebidas, só 7 agendadas,
    5 paradas há 8–15 dias). Agora o cron de 10 min tem **varredura de
    resgate** (`resgatarSemAgendamento` em `lib/janela-envio.ts`): qualquer
    'recebida' elegível sem `enviar_em` é agendada (mesmas regras: gestor
    definido, fora da rota de estoque, fornecedor ok). A migration 0067 criou
    **`notas.envio_cancelado`**: o "✕" do admin marca a flag e a varredura
    respeita (senão o cancelar viraria briga infinita com o cron); reagendar
    na mão limpa. **Efeito colateral esperado:** as ~35 notas travadas de
    produção foram resgatadas e vão pro aprovador quando a janela (200 min)
    vencer — o chip "⏱" aparece na lista e dá pra cancelar uma a uma.
  - **Smart Placement** (`[placement] mode = "smart"` no wrangler.toml): o D1
    mora em ENAM e cada consulta custava ~130 ms com o Worker no Brasil
    (medido: health 105 ms vs health/db 235 ms). Confirmado ativo pelo header
    `Cf-Placement`; o Cloudflare move o Worker sozinho depois de observar o
    tráfego (não é imediato).
  - **Rota `*` no App.tsx**: URL desconhecida (ex.: `/a-pagar` antigo) dava
    tela branca + loop "Maximum update depth". Agora cai num 404 simples com
    link pra Mesa (comprovado no navegador: zero erro no console).
  - **Índices** (0067): `idx_tokens_nota (nota_id, criado_em)` — a
    Mesa/esperando fazia varredura completa de tokens POR nota — e
    `idx_notas_descartada_criada` — a lista ordenava com TEMP B-TREE.
  - **Contraste (DESIGN.md exige 4,5:1)**: `--texto-2` #6b7480→**#5d6673**
    (4,18→5,1 no fundo da página; cobre TODOS os rótulos secundários);
    `--texto-3` agora é SÓ desabilitado/placeholder (comentário no token) — os
    usos em DADO ("sem placa" da lista, "NF nº" e a régua do BlocoEsperando)
    foram promovidos pra --texto-2; no escuro `--texto-3` #6b7480→#7d8694
    (3,65→4,7 no card).
  - **Guia gerada = PAGA (decisão do Guilherme)**: produção tinha 400
    autorizadas e ZERO "enviada ao financeiro" — o pagamento real é guia +
    banco, fora do sistema. Agora `POST /api/guias` marca as notas
    **autorizadas** da guia como `enviada_financeiro` (transição guardada por
    status — nota em guia PRÉ-aprovação segue o fluxo normal, pagamento nunca
    pula aprovação; provado no e2e) + evento auditado com o nº da guia,
    condicionado a `atualizada_em` (regerar guia NÃO duplica o evento —
    provado). O rótulo do status virou **"Paga"** (`STATUS_LABEL`); o card
    "Financeiro" do detalhe virou **"Pagamento"** com "Marcar como paga"
    (avulso sem guia) e "Desfazer (voltar pra a pagar)". A fila "pra pagar" da
    Mesa finalmente esvazia.
  - **Vencimento na hora certa (decisão: boleto chega DEPOIS, por email/zap)**:
    rota nova **`PUT /api/notas/:id/vencimento`** (aceita nota AUTORIZADA — o
    PUT geral recusa de propósito; auditada) + campo de data inline no bloco
    "Pra pagar" da Mesa (`VencimentoInline`): digitou → salvou → a fila
    reordena (provado no navegador com toast e chip novo).
  - **Validado:** tsc limpo (API+web), 18/18 suítes, e2e local completo
    (resgate → cancelar respeitado pelo cron → reagendar limpa flag → envio
    real com token; vencimento em autorizada 200/formato errado 400; guia →
    paga + evento; regeração sem duplicar; pré-aprovação intocada; desfazer),
    404 e Mesa conferidos no navegador com console limpo, `.env.local`
    temporário APAGADO antes do build.
- [x] **Diagnóstico 28/07 — Faixa 2 dos consertos** *(29/07/2026 — NO AR;
  migration **0068** aplicada — o migrar.ps1 deu o crash conhecido DUAS vezes:
  1ª a mentira do "_migrations não existe", 2ª o exit 255 que aplica mas não
  registra → registrada à mão e conferida; API + Pages com `--branch=main`,
  bundle conferido no ar após o cache da CDN)*. Os 5 itens que faltavam:
  - **Bloco "Recusadas" na Mesa (item 10):** recusa é trabalho (corrigir e
    reenviar, ou arquivar) e era invisível — 15 paradas em produção, uma há
    15 dias. Bloco vermelho na Mesa com motivo à vista, mais velhas primeiro,
    clique abre o detalhe. Entra no batch único do GET /api/mesa.
  - **Sino podado + pendência só sai resolvendo (item 9, decisões dele):**
    `fornecedor_novo`/`divergencia`/`filial` DESLIGADOS por padrão (0 resolvidos
    em produção — era ruído que ensinou a ignorar o sino) e os **40 abertos
    arquivados** em produção (ignorado, nada apagado). O **badge do sino agora
    conta ABERTOS acionáveis**, não "não lidos" — 100% estavam lidos e 0
    resolvidos, o "marcar lido" tinha virado a saída fácil (o otimista que
    zerava o badge ao abrir a central foi removido). A Mesa lista os 6
    primeiros acionáveis (crítico primeiro) com **Resolvido/Ignorar inline**.
    Caixa de produção: 72 → 43.
  - **"Não é minha" na Área do Estoque (item 7, aprovado por ele):** o Estoque
    é o MAIOR decisor (109 autorizações) e não tinha saída pra nota errada.
    Rota `POST /api/estoque/:id/nao-e-minha` (destino gestor ativo OU
    escritório): transição atômica, `rota_estoque=0` + gestor/motivo
    `DEVOLVIDA` (ref "Estoque — Nome"), `envio_cancelado=0` (a janela manda o
    link sozinha depois). **A fila do estoque ganhou guards** (`gestor_id IS
    NULL` + `motivo != 'DEVOLVIDA'`) — sem eles o OR do fornecedor puxava a
    nota devolvida de volta pra fila (provado no e2e com fornecedor
    rota_estoque=1). Aviso tipo `nota_devolvida` (não `estoque_acao`, que é
    log — devolução sem destino PRECISA aparecer como pendência). UI: o mesmo
    `NaoEMinha` das páginas do aprovador, no card expandido; a `/fila` devolve
    `aprovadores`. Fluxo completo provado pela UI (clique → toast → card some
    → banco com gestor-norte/rota 0/DEVOLVIDA).
  - **Escalonamento de cobrança (item 12; migration 0068):** severidade
    ganhou **'critico'** (CHECK estendido — 6ª recriação de avisos, baseada na
    0065). O `sla_parada` nasce 'atencao' às 48h e é **promovido a crítico aos
    7 dias** (título vira "N dias parada com X — cobre ou assuma", refresh
    diário idempotente via UPDATE pós-criarAviso, que deduplica e não altera).
    Nível continua por TIPO (caixa/log); severidade é a urgência do CASO — em
    `routes/avisos.ts` severidade crítica promove o `nivel` mandado ao front
    (borda vermelha + topo sem o front saber da regra) e entra no ORDER BY.
  - **5 telas migradas pro React Query (item 8):** FornecedorDetalhe (as 5
    requisições frias por visita viraram cache: `useFornecedorDetalhe`/
    `useNotasFornecedor` + `useGestores`/`useCategorias` compartilhados; form
    preenche por effect com guard por id pra refetch não sobrescrever
    digitação), AreaEstoque (`useFilaEstoque`, mutações editam o cache
    in-place), ContasRecorrentes, LoteDetalhe e ListaNotas (categorias do
    cache — era a requisição DUPLICADA medida). ItensCanonicos já usava React
    Query (falso positivo da contagem — os useEffect eram debounce).
  - **Validado:** tsc limpo (API+web), 18/18 suítes; e2e local completo
    (devolução com destino e sem, fila não puxa de volta, avisos com
    severidade certa, Mesa com recusadas+acionáveis, contador contando
    abertos com tudo lido, escalonamento nascendo crítico com o título novo,
    Resolvido inline da Mesa gravando 'resolvido' no banco); navegador com
    console limpo em todos os fluxos; seeds limpos (⚠️ eventos_auditoria tem
    FK — apagar eventos antes das notas); `.env.local` APAGADO antes do
    build.
- [x] **Diagnóstico 28/07 — Faixa 3 (FECHA o diagnóstico)** *(29/07/2026 — NO
  AR; SEM migration; API + Pages com `--branch=main`, bundle conferido)*:
  - **Sugestões de regra do histórico (item 14):** o motor de regras estava
    parado (1 regra, 0 auto) porque escrever regra do zero é trabalho. Rota
    **`GET /api/regras/sugestoes`**: fornecedor com **5+ notas decididas, ZERO
    recusas e ZERO ressalvas**, sem regra ativa apontando pra ele, ativo e
    fora da rota de estoque → vira sugestão com **teto = maior valor
    histórico (boleto incluso**, mesma régua do freio da auto-aprovação —
    provado no e2e: boleto 52000 > valor 45000 → teto 52000; fornecedor com 1
    recusa ficou de fora). Na tela Regras, card azul "Sugestões do seu
    histórico" com **"Usar esta sugestão"** que só PRÉ-PREENCHE o formulário
    (nome, CNPJ, auto+teto) — revisar, testar no histórico e salvar continua
    manual, e o kill switch global continua mandando. O select de fornecedor
    ganhou fallback pra CNPJ fora da lista (não some calado).
  - **POST /notas mais rápido (item 12, conservador):** política + regras +
    frota viraram **Promise.all** (3 idas em série → 1 tempo de ida); o
    duplo-check anti-cascata **reusava a 2ª carga idêntica de regras do
    banco** — agora reusa a 1ª; a checagem de fornecedor pros avisos
    (jaTem + possivelFilial) também paralelizada. Total: ~5 idas a menos por
    cadastro. O grosso já tinha sido o Smart Placement (Faixa 1); cadastro de
    XML completo provado no e2e depois da mudança (parser, motivo POR_UF,
    status recebida). O redesenho em batches do handler inteiro (959 linhas)
    foi deliberadamente NÃO feito — risco alto, ganho marginal pós-placement.
  - **Lista de notas 13 → 10 colunas (item 13, reversível):** TIPO entrou na
    célula do número (sufixo pequeno); UF e "Emitida em" viraram TOOLTIP do
    número (e seguem nos filtros e no detalhe). NUM_COLUNAS 12→9. Nenhuma
    fonte mudou; linha continua 53px. **O julgamento final é do Guilherme**
    (o diagnóstico pedia "com ele olhando" — está fácil de reverter).
  - **Validado:** tsc limpo (API+web), 18/18 suítes; e2e local (sugestões com
    a régua provada nos dois lados, cadastro XML completo pós-batching,
    prefill do formulário com toast e select mostrando o CNPJ); navegador com
    console limpo (10 colunas + tooltip conferidos, card de sugestões
    renderizado); `.env.local` APAGADO antes do build; deploy API+Pages,
    health 200, `/api/regras/sugestoes` 401 sem sessão. **As 3 faixas do
    DIAGNOSTICO_2026-07-28.md estão concluídas.** Restam do item 15
    (miudezas, aceitas sem ação): Mesa com 3 requests paralelos na abertura
    (linter+esperando são rotas próprias — juntar renderia pouco) e 33
    'recebida' antigas sem motivo_roteamento (cosmético).
- [x] **Poda de recursos com uso ZERO (análise geral de 29/07)** *(29/07/2026 —
  NO AR; SÓ frontend, sem migration. Medição de produção: 517 notas e cada
  recurso contado — rateio 0, tags 0, comentários 0, gravações de voz 0)*.
  Confirmado item a item com o Guilherme (ele MANTEVE a tela Contas
  recorrentes e o checkbox "recorrente"):
  - **Cards "Rateio" e "Anotações internas" do DetalheNota** agora só aparecem
    se a nota TIVER dado gravado (nota antiga com rateio/tag segue visível);
    rotas e dados intactos.
  - **Voz do aprovador desligada**: `MODO_RESPOSTA_INICIAL = 'texto'` em
    `PaginaGestor.tsx` — recusar/ressalvar abre DIRETO no campo de texto (um
    toque a menos). Religar = trocar pra 'escolha'; todo o pipeline
    (gravador, Whisper, R2, player) continua no código.
  - Validado no navegador (detalhe sem os cards, recusa direto no textarea,
    console limpo), deploy só do site com `--branch=main`, bundle conferido.
  - **Pendentes de decisão dele (da mesma análise):** domínio pro "boleto por
    email → vencimento automático" (plano pronto: Email Routing grátis +
    handler no próprio Worker; recomendei comprar domínio dedicado ~R$60/ano —
    opção b); auto-aprovação (12 sugestões na tela Regras; recomendei começar
    por Open Tech/Dagoberto/Thermo/Wendler, tetos ≤R$900); categorizar o
    gasto (2/517 com categoria — 3 lentes do Custo cegas); PIN nos 7
    aprovadores sem PIN.
- [x] **BOLETO POR EMAIL → vencimento automático** *(29/07/2026 — NO AR;
  migration **0069**; domínio novo **boletosbluetransportes.com** comprado
  pelo Guilherme na conta Cloudflare)*. Decisões dele na conversa: auto-
  aprovação RECUSADA (não oferecer de novo); boletos chegam TODOS no email
  dele via 3 listas de distribuição do Outlook; sistema recebe tudo e filtra.
  - **Infra:** Email Routing habilitado no domínio; regra
    `boletos@boletosbluetransportes.com` → Worker `autorizanf-api`
    (action worker); catch-all = drop. Criado via `wrangler email routing`
    (comando beta).
  - **`lib/boleto.ts`** (21 testes, `testa-boleto` — npm test = 19 suítes):
    decodifica a LINHA DIGITÁVEL por regra, sem IA — módulo 10 nos 3 campos,
    valor = 10 últimos dígitos JÁ em centavos, vencimento pelo fator (testa a
    base antiga 07/10/1997 E a nova 22/02/2025=1000, janela de plausibilidade
    ±). Arrecadação 48 dígitos: valor do código, vencimento por regex do
    texto. CNPJ do beneficiário = qualquer CNPJ fora da raiz Barbieri (mesmo
    truque da DANFSe).
  - **`lib/email-boletos.ts`** (processador): postal-mime; allowlist **SÓ pelo
    ENVELOPE** (meta.from @bluetransportes.com.br — o cabeçalho From interno é
    forjável, PROVADO no e2e; por isso a regra do Outlook deve ser
    ENCAMINHAR, nunca "redirecionar", que preserva o envelope do fornecedor);
    dedupe por SHA-256 do anexo (`email_anexos`); XML → MESMO funil do robô
    (`processarXmlImportado`, userAgent 'boleto-email'); PDF com linha
    digitável → casa por CNPJ+valor com nota recebida/enviada/autorizada →
    COALESCE preenche vencimento/valor/boleto_r2_key (nunca sobrescreve o que
    o admin pôs) + evento + aviso; 0 candidatas → aviso pendente; 2+ → aviso
    ambíguo (NÃO escolhe sozinho); PDF sem linha → só registro. Auditoria
    integral em `emails_recebidos`. **Email NUNCA decide nada** (não aprova,
    não paga, não muda valor de nota).
  - **Avisos novos** (0069 recria avisos, 7ª vez, base 0068):
    `boleto_casado` (nível LOG) e `boleto_pendente` (ATENÇÃO); rótulos no
    sino/Configurações.
  - **Rota de teste/reprocesso:** `POST /api/importar/email-teste` (X-API-Key
    do robô; corpo = MIME cru, headers x-mail-from/x-mail-to) — o Email
    Routing não tem gatilho local; foi assim que o e2e rodou.
  - **Validado:** 21 testes novos + suíte 19/19; e2e local (MIME com PDF de
    boleto sintético gerado por pdf-lib): casou (venc 05/08 + valor + PDF na
    nota + aviso log), dedupe (2º envio = duplicado), allowlist (envelope
    gmail → ignorado sem abrir), órfão (aviso atenção com CNPJ/valor).
    Migration 0069 aplicada e registrada no remoto (o migrar.ps1 deu o exit
    255 de sempre — registrada à mão), deploy API+Pages `--branch=main`,
    health 200.
  - **1º EMAIL REAL processado em produção (29/07, minutos após o deploy)** —
    o Guilherme encaminhou um email da PERIM com 4 anexos: imagem ignorada,
    **XML da NF-e 135953 ENTROU sozinho** (R$ 2.901,24), DANFE reconhecido
    como não-boleto, e o boleto ficou pendente — revelando os 2 casos reais
    que o casamento v1 não cobria: **boleto PARCELADO** (R$ 967,08 = nota ÷ 3)
    e **cobrança TERCEIRIZADA** (CNPJ do beneficiário ≠ emitente). **v2 no ar
    na mesma hora:** 2º estágio de casamento por **NÚMERO DA NOTA** (extraído
    do assunto/nome do arquivo/texto — `numerosCandidatos`) confirmado pela
    **prova matemática** `valorExplicaNota` (valor igual OU divide a nota em
    2..24 parcelas EXATAS, centavos inteiros, sem tolerância). Parcela NÃO
    grava `boleto_valor` (a fila a pagar somaria a parcela no lugar do total);
    só vencimento + PDF; aviso diz "parcela de R$ X — 1 de N". 28 testes no
    testa-boleto; e2e local reproduziu o caso PERIM exato (casou como
    parcela). Hash do boleto pendente apagado em produção + aviso arquivado →
    **reencaminhar o mesmo email reprocessa** (XML/DANFE deduplicam, boleto
    casa). Regra do Outlook dele ainda pendente.
- [x] **Área BOLETOS no menu** *(29/07/2026 — NO AR; SEM migration; API +
  web)*: tela `/boletos` (`pages/Boletos.tsx`, lazy; rota
  `GET /api/emails/boletos` em `routes/emails.ts`, grupo operacional) — a
  vitrine do que chegou no boletos@: **Casados com a nota** (verde, link pra
  nota com vencimento), **Precisam de avaliação** (âmbar — sem nota/ambíguo/
  ilegível), **XMLs que viraram nota** e **Descartados** (recolhido — imagens,
  PDFs que não são boleto). Fonte: emails_recebidos + email_anexos. Leitura
  pura; agir continua sendo pelo sino/nota. Item "Boletos" no menu principal.
  **Contexto do dia (canal já em uso real):** o Power Automate FUROU a trava
  de encaminhamento externo do M365 (a regra nativa do Outlook era bloqueada
  com 550 5.7.520; o flow "Quando um novo email chegar → Encaminhar (V2)"
  passa porque conta como envio do usuário) — 1º boleto real casou sozinho
  (NF 13155 EDISON BARACIOLI, venc 27/08) e emails do time (gustavo@,
  carlos.macedo@) já entram pela allowlist do domínio. Achados reais
  registrados: fotos de comprovante (pagamento de chapa) chegam como JPEG e
  são ignoradas — leitura de imagem é evolução possível; email de remetente
  externo é barrado ANTES do registro (não aparece na área).
  Validado: tsc API+web, tela conferida no navegador com seeds (4 seções +
  link NF + console limpo), deploy API+Pages `--branch=main` (o deploy.ps1
  abortou no warning cosmético PLUGIN_TIMINGS do stderr — build/publicação
  concluídos na mão, bundle conferido no ar), rota 401 sem sessão.
- [x] **Área Boletos — AÇÕES (ver/excluir/reprocessar/bloquear fornecedor)**
  *(29/07/2026 — NO AR; migration **0070** aplicada e registrada no remoto
  — exit 255 de sempre, registrada à mão; API + Pages `--branch=main`)*:
  - **0070:** `email_anexos` ganhou `r2_key` (agora TODO anexo ≤10 MB é
    guardado no R2 em `emails/{emailId}/…` — é o que permite ver/reprocessar)
    + `cnpj_beneficiario`/`valor_centavos`/`vencimento` (dados lidos, pra tela
    e pras ações) + tabela **`boleto_bloqueios`** (CNPJ bloqueado).
  - **Rotas** (routes/emails.ts, grupo operacional): `GET /anexo/:hash` (ver o
    arquivo, inline+nosniff), `DELETE /anexo/:hash` (excluir inútil — casado
    não deixa), `POST /anexo/:hash/reprocessar` ("puxar de volta": roda o
    arquivo guardado de novo — provado: boleto órfão casou depois que a nota
    chegou), `POST /anexo/:hash/descartar` {bloquear_fornecedor} (marca
    descartado_manual + arquiva o aviso pendente + opcionalmente bloqueia o
    CNPJ), `GET/DELETE /bloqueios` (desbloquear).
  - **Processador:** checa `boleto_bloqueios` ANTES do casamento — boleto de
    CNPJ bloqueado vira resultado 'bloqueado' (descartados), SEM aviso.
  - **UI (Boletos.tsx):** botões Ver (fetch+blob) / Reprocessar / Descartar
    (confirmação inline com checkbox "bloquear o fornecedor CNPJ X") /
    Excluir (confirmação), card "Fornecedores bloqueados" com Desbloquear.
  - **2 bugs pegos no e2e:** (1) o regex de CNPJ do beneficiário aceitava um
    PEDAÇO da linha digitável como CNPJ — agora `normalizarCnpjValido` (DV
    obrigatório) + fronteira de dígito (lookbehind/lookahead); (2) **D1 limita
    o padrão de LIKE a 50 BYTES** ("LIKE pattern too complex") — o pattern com
    prefixo+UUID estourava; ficou só `%uuid%` (38). Regra que fica: LIKE no
    D1 com bind longo = conferir os 50 bytes.
  - **Validado:** 29 testes no testa-boleto (19/19 suítes), e2e local do ciclo
    inteiro (órfão com r2_key+dados → Ver 200 pdf → nota chega → Reprocessar
    casa → Descartar+bloquear → boleto novo do CNPJ vira 'bloqueado' sem aviso
    → Desbloquear → Excluir some), UI conferida no navegador (console limpo),
    seeds limpos, `.env.local` APAGADO, deploy conferido no ar.
- [x] **"Acerto"/"Reembolso" de motorista nunca mais é pendência de boleto**
  *(29/07/2026 — NO AR; SEM migration; API + web)*. Medido em produção: as
  **7 pendências** existentes em `boleto_pendente` eram TODAS recibo de
  viagem de motorista ("RES: ACERTO 6648-...", "RES: Reembolso de acertos"),
  não boleto de fornecedor — chegam como foto/scan sem texto, por isso
  "ilegível". `assuntoDeAcerto()` em `email-boletos.ts` detecta "acerto" ou
  "reembolso" no ASSUNTO (case-insensitive) e descarta ANTES de tentar ler o
  PDF — resultado `descartado_auto:acerto`, sem aviso nenhum, email original
  intacto na caixa de quem mandou. As 7 pendências antigas foram migradas por
  SQL direto (`resultado='descartado_auto:acerto'`, avisos correspondentes
  arquivados) — produção conferida: 0 pendências, 7 nos descartados. Rótulo
  bonito na tela Boletos. tsc limpo, 19/19 suítes, deploy API+Pages
  `--branch=main`, bundle conferido no ar.
- [x] **Filtro ROBUSTO do email de boletos (lista branca)** *(29/07/2026 — NO
  AR; SEM migration; API + web. Decisões do Guilherme na conversa: "nada que
  não seja boleto PARA a Barbieri ou nota PARA a Barbieri deve entrar")*:
  - **Boleto — prova do pagador** (`ehPagadorBarbieri` em lib/boleto.ts): só
    passa boleto com o CNPJ da raiz 07063949 impresso OU o nome
    (BARBIERI/BLUE TRANSPORTES) no texto do PDF. Sem prova →
    `descartado_auto:nao_barbieri`, com registro, sem aviso.
  - **XML — destinatário do grupo** (opt `exigirDestinatarioGrupo` em
    processarXmlImportado, ligado nos DOIS caminhos de email): NF-e cujo
    dest/CNPJ não começa com raiz do grupo → lixeira da importação
    (`nao_destinatario`, recuperável 90 dias), sem aviso. Fecha o furo achado
    na investigação: o caminho do email não tem o header X-Empresa-Cnpj do
    robô, então a checagem antiga nunca rodava. XML sem <dest> passa (não dá
    pra provar — documentado).
  - **Assuntos de descarte EDITÁVEIS**: config `boletos_assuntos_descarte`
    (default acerto+reembolso; 3–40 chars, máx 30) substitui o hardcode de
    acerto — lida por `assuntoNaListaDeDescarte` no processador (resultado
    `descartado_auto:assunto`). Seção **"Boletos por email"** em Configurações
    (chips com ✕ + adicionar por Enter). PUT /api/configuracoes valida.
  - **Bônus:** rótulos novos na tela Boletos pros 3 resultados.
  - **Validado:** 34 testes no testa-boleto (5 novos da lista branca), 19/19
    suítes, tsc API+web; e2e local das 4 travas (boleto sem Barbieri →
    descartado; com Barbieri → flui; palavra "chapa" adicionada por PUT →
    assunto descartado; XML com dest 99888777000166 → lixeira com motivo
    certo); seção de Configurações conferida no navegador (chips carregando a
    lista salva, Enter adiciona, console limpo); deploy API+Pages
    `--branch=main`, bundle conferido no ar.
- [x] **SP (0002) atrasada + a "hora perdida" do robô + bloqueio de carga no
  upload manual** *(29/07/2026 — resolvido no dia; robô local + API no ar)*.
  Relato do Guilherme: NF-e de 27/07 no KMM mas não no sistema (SC ok, SP não).
  - **Diagnóstico (medido):** filial 0002 com **968 NSUs de atraso** (ultNSU
    477.029 vs maxNSU 477.997) — KMM consumindo na frente. E a recuperação
    andava METADE do possível: a cota de 20 consNSU/h da SEFAZ é por **janela
    MÓVEL de 60 min** — a rodada horária seguinte caía 1 min dentro da janela
    anterior, tomava 656 e perdia a hora (padrão 20/zero/20/zero no log).
  - **Consertos no robô local:** (1) `baixar-nfe.ps1` — ao esgotar o teto
    LIMPO, marca o próprio `bloqueado-ate` (+65min): a rodada seguinte dentro
    da janela PULA sem queimar 656; (2) **tarefa agendada de 60 → 70 min**
    (`Set-ScheduledTask`, Repetition PT1H10M — a RepetitionDuration não aceita
    TimeSpan::MaxValue, usar dias finitos). Efeito: ~410 docs/dia de
    recuperação vs ~211 novos/dia → atraso zera em ~5 dias e não reabre. A
    recuperação é cronológica: as notas antigas caem primeiro.
  - **Resgate imediato:** ZIP do KMM (183 XML) via `importar-lote-zip.ps1
    -DataMinima 2026-07-27` → **15 entraram** (as que faltavam), 147
    filtradas, 21 duplicadas, 0 erros.
  - **Notas de carga (Barbieri transportadora):** scan dos 269 snapshots de
    upload manual = **0 notas de carga dentro** (252 dest=grupo, 17 sem
    <dest> — CT-e/PDF); o que ele viu era provavelmente o bug antigo da fila
    /p/ (corrigido 26/07). Mesmo assim o buraco preventivo foi fechado:
    `POST /api/notas` e `/analisar` agora RECUSAM NF-e XML com destinatário
    fora da raiz 07063949 (`RAIZES_GRUPO` em notas.ts, espelho do
    RAIZES_PROPRIAS de importar.ts) com erro claro "é carga transportada" —
    o robô e o email já barravam; o upload manual/lote era o único caminho
    aberto. Deploy da API feito (19/19 suítes).
- [x] **Boleto: DV geral (mata o valor absurdo) + ver boleto/NF/DANFE na tela**
  *(29/07/2026 — NO AR; SEM migration; API + Pages `--branch=main`, bundle
  `index-SfXK76C0.js` conferido no ar)*. Relato do Guilherme: chegou um **DANFE
  de garantia** (que por lógica não tem boleto) e o sistema leu como boleto de
  **R$ 4.425.501,00** (o real era R$ 4.139,51).
  - **Causa raiz:** `lerLinhaDigitavel` varre janelas de 40–80 dígitos e testava
    todo recorte de 47, conferindo SÓ os 3 DVs de campo (módulo 10) — fracos
    (1/10 cada). Num DANFE cheio de número (chave de 44 dígitos + protocolo +
    valores), um pedaço aleatório passava por coincidência e os 10 últimos
    dígitos viravam o "valor" (0442550100 = R$ 4.425.501,00). **Faltava o DV
    GERAL** — o módulo 11 sobre as 43 posições do código de barras, que é a
    trava de verdade.
  - **Correção:** `modulo11Barra()` em `lib/boleto.ts` + validação no
    `decodificarBancario` (reconstrói o código de barras 44 do layout FEBRABAN
    — banco+moeda, DV geral, fator+valor, 3 campos livres — e confere o DV da
    posição 5). Belt-and-suspenders: `casarBoletoPdf` reconhece DANFE por texto
    (`/DANFE|DOCUMENTO AUXILIAR DA NOTA FISCAL/i`) e nem tenta ler boleto. O
    boleto ruim de produção some ao clicar **Reprocessar** (vira
    `pdf_sem_linha_digitavel` → descartados).
  - **Visualização (pedido junto):** cada linha da área Boletos agora tem
    **"Ver boleto"** (arquivo do email) **e "Ver NF"** quando há nota casada —
    abre o **DANFE** se a nota tem (`nota_tem_danfe`), senão o documento
    original (PDF). Os **XMLs que viraram nota** passaram a guardar o `nota_id`
    (o ingestor de XML do email agora devolve `nota_id`; captado em
    `email_anexos.nota_id`) e mostram **"Ver NF" (DANFE) em vez do XML cru** — o
    "Ver" do XML foi escondido. Backend: `GET /api/emails/boletos` devolve
    `nota_tem_danfe`/`nota_arquivo_r2_key`; helper `caminhoArquivoNota` no front.
  - **Validado:** `modulo11Barra` + reconstrução conferidos contra o layout
    FEBRABAN e por linha sintética auto-consistente (o gerador do teste calcula
    o DV geral); **testa-boleto 37/37** (novos: DV geral válido decodifica, DV
    geral trocado rejeita, sopa de números de DANFE não vira boleto),
    **19/19 suítes**, tsc limpo (API+web), build limpo. Deploy API + Pages,
    health/DB 200 (9 gestores). ⚠️ A prova final com boleto REAL (o PERIM etc.)
    é o Guilherme reenviar/reprocessar — a decodificação segue o padrão
    FEBRABAN, então boleto de verdade continua casando.
<<<<<<< HEAD
- [x] **Fix: loop "Maximum update depth" na 1ª visita a Fornecedores**
  *(30/07/2026 — NO AR; SÓ frontend, sem migration)*: o pingue-pongue relatado
  na navegação Fornecedores↔Notas NÃO era o histórico de tela — o stack
  capturado no navegador (hook em console.error) apontou 20/20 erros pra
  **`SugestoesPadrao.tsx:29`**: o default `data: sugestoes = []` do useQuery
  cria um array NOVO a cada render enquanto a query carrega, e o
  `useEffect([sugestoes])` fazia `setMarcados(new Set(...))` a cada vez →
  loop até o React cortar (por isso só na PRIMEIRA visita, com o cache do
  React Query frio — nas visitas seguintes `data` já vem definido e estável).
  Corrigido: o effect depende de `data` (referência estável do React Query) e
  o fallback `[]` fica fora da dep. **Bônus:** o título da aba preso em
  "Fornecedores" estando em /notas (o sintoma que enganava o diagnóstico) era
  só a ListaNotas NUNCA chamar `useTitulo` — adicionado
  `useTitulo('Notas · AutorizaNF')`. **Validado no navegador** (app local +
  sessão injetada): 2 round-trips frios e quentes com **0 erros** no console,
  títulos certos nas duas telas, e o histórico de tela intacto (menu
  "Fornecedores" voltou pra `/fornecedores/teste-123` depois de passar por
  Notas). tsc limpo, build limpo (bundle → workers.dev, sem localhost;
  `.env.local` de teste APAGADO antes), deploy só do site com
  `--branch=main`, bundle `index-LSwQd9lF.js` conferido no ar. Nenhum outro
  componente tem o mesmo padrão (varrido: nenhum outro `= []` de query entra
  em dep de effect).
- [x] **Nota de GARANTIA nunca se paga** *(30/07/2026 — NO AR; migration
  **0071** aplicada e registrada no remoto ANTES do deploy; API + web)*.
  Decisão do Guilherme: "essas garantias nunca pagamos" — nota com natureza de
  operação de garantia não pode virar pendência de pagamento.
  - **Migration 0071:** `notas.garantia` é coluna **GERADA virtual** (mesmo
    padrão do `fornecedores.cnpj_raiz` na 0010): `1` quando
    `natureza_operacao LIKE '%garantia%'` (case-insensitive em ASCII; a
    palavra não tem acento). Nenhum INSERT precisa conhecer a coluna e
    **editar a natureza corrige a flag sozinho** — não há estado pra
    dessincronizar.
  - **Onde a flag age:** (1) Mesa bloco "Pra pagar" (lista + placar) exclui
    garantia; (2) contador `a_pagar` da tela Notas idem; (3) `POST /api/guias`
    RECUSA nota de garantia com erro claro (guia é o ato de pagar); (4) o
    casamento de **boleto por email** ignora nota de garantia nos DOIS
    estágios (CNPJ+valor e nº da nota) — o caso real que motivou: DANFE de
    garantia chegando no boletos@. A nota continua fluindo normal pro
    aprovador (gestor fica ciente da peça trocada) e aparece em Autorizados.
  - **Telas:** chip verde "garantia" ao lado do valor na lista (tooltip
    explica), selo "garantia — não se paga" no cabeçalho do detalhe, e o card
    Pagamento vira uma explicação (sem botão "Marcar como paga"; o caminho de
    correção — editar a natureza — está escrito ali).
  - **Efeito imediato em produção:** 21 notas já reconhecidas como garantia
    (naturezas reais: "REMESSA - GARANTIA", "SUBSTITUICAO GARANTIA DAF",
    "Venda Merc. em Garantia"…), das quais **14 autorizadas (R$ 28.847,42)
    saíram da fila a pagar** — eram pendência eterna que nunca seria paga.
  - **Validado:** tsc limpo (API+web), 19/19 suítes; **e2e local** (seeds:
    garantia + normal autorizadas do mesmo CNPJ): Mesa devolveu só a normal
    (R$ 700), contadores `a_pagar=1`, guia com a de garantia → 400 com a
    mensagem certa, consulta do casamento de boleto com o valor EXATO da
    garantia → 0 candidatas; **no navegador**: chip na lista, selo + card
    explicativo no detalhe sem "Marcar como paga", Mesa sem a garantia,
    console limpo. Seeds removidos, `.env.local` e `.dev.vars` APAGADOS antes
    do build; deploy API + Pages (`--branch=main`), bundle `index-CERKQl1m.js`
    conferido no ar, health/DB 200 (9 gestores).
  - **Limite conhecido:** o gatilho é a PALAVRA "garantia" na natureza — se um
    dia aparecer uma natureza com "garantia" que DEVE ser paga, é editar a
    natureza da nota (a flag segue sozinha). Não há liga/desliga global.
- [x] **"Ver na ordem do PDF" — conferir a pilha impressa na tela**
  *(30/07/2026 — NO AR; SEM migration; API + web)*. Pedido do Guilherme: ele
  IMPRIME as notas na ordem do "Baixar organizado" e vai lançando uma por uma;
  precisava da tela na MESMA sequência pra acompanhar sem pesquisar nota por
  nota. (A organização existia só no PDF — não havia tela.)
  - **Botão "Ver na ordem do PDF"** na barra de filtros da tela Notas, ao lado
    do "Baixar organizado". Liga/desliga, fica azul quando ativo e o estado
    **persiste** (sessionStorage, junto com filtros/página).
  - **A ordem é a MESMA, por construção:** a cláusula virou a constante
    **`ORDEM_ORGANIZADA`** (`routes/notas.ts`) usada pela listagem E pelo
    `lote-pdf` — antes o ORDER BY estava escrito só dentro da rota do PDF, e
    duplicar significaria divergir em silêncio (a conferência sairia do
    compasso sem ninguém perceber). Ordem: dia de emissão (sem data no fim) >
    fornecedor A-Z (case-insensitive) > filial > entrada no sistema.
    Acrescentei `n.id` como desempate final — sem ele, notas com o mesmo
    `criada_em` teriam ordem arbitrária e a listagem PAGINADA (LIMIT/OFFSET)
    poderia repetir ou pular uma linha entre páginas.
  - **O RECORTE também é o mesmo:** no modo organizado a listagem aplica
    `danfe_r2_key IS NOT NULL`, igual ao PDF — senão a tela mostraria linhas
    que não existem na pilha impressa. O aviso azul no topo declara quantas
    notas são ("as mesmas do arquivo").
  - **Pra acompanhar a pilha:** faixa "Emitidas em DD/MM/AAAA" na virada de
    cada dia (e "Sem data de emissão (vão no fim, como no PDF)") + **número da
    sequência em cada linha**, GLOBAL entre páginas (posição 63 continua 63 na
    página 2).
  - Na área "Descartadas" o modo não se aplica (não é pilha que se imprime).
    Trocar a ordem zera a seleção e volta pra página 1 — o conjunto muda.
  - **Validado:** tsc limpo (API+web), 19/19 suítes; **e2e local com prova
    ponta a ponta**: 6 notas semeadas cobrindo os empates que importam (mesmo
    dia + fornecedor igual em grafia diferente "alfa"/"ALFA" em duas filiais,
    uma sem data de emissão, uma SEM PDF) → gerei os DANFEs de verdade no R2
    com um marcador escrito em cada um, baixei o PDF organizado e **extraí o
    texto das páginas**: ordem do arquivo = `ord-4, ord-2, ord-3, ord-1,
    ord-5`, **idêntica** à que a rota da tela devolve; a nota sem PDF ficou
    fora só no modo organizado; paginação com 2 por página atravessou as 3
    páginas sem repetir nem pular. **No navegador**: faixas de dia e
    numeração 1–5 batendo com as páginas do PDF, persistência ao sair pra
    Fornecedores e voltar, "Voltar pra ordem normal" restaurando a lista
    (inclusive a nota sem PDF), console limpo. Seeds do D1 e do R2 removidos,
    `.dev.vars`/`.env.local` APAGADOS antes do build; deploy API + Pages
    (`--branch=main`), bundle `index-C5vG25EK.js` conferido no ar, health/DB
    200 (9 gestores).
- [x] **Investigação da filial 0002 "não entra" + alarme de ingestão
  recalibrado** *(30/07/2026 — NO AR; SÓ API, sem migration. Pedido do
  Guilherme: "não está entrando a 0002 as notas?" → "pesquise muito e
  resolva")*. Investigação a fundo (pesquisa da NT 2014.002 da SEFAZ + TESTE
  AO VIVO na distribuição) que REFUTOU a hipótese inicial e conclui que **não
  há bug nem nota perdida**.
  - **Hipótese inicial (minha), REFUTADA por teste:** o robô usa `consNSU`
    (1 doc/consulta, teto 20/hora da SEFAZ) pra recuperar o trecho que o KMM
    consome à frente, e eu suspeitei que dava pra usar `distNSU` (50/consulta,
    ~50× mais rápido). Fiz uma consulta `distNSU` de LEITURA na 0002 a partir
    da marca real (477169), fora do cooldown de 1h → **656 "Deve ser utilizado
    o ultNSU nas solicitações subsequentes"** com o ponteiro do servidor
    (478539) à frente. Ou seja: a SEFAZ mantém a sequência ORDENADA por CNPJ e
    rejeita `distNSU` atrás do ponteiro que o KMM avançou (regra "múltiplas
    aplicações do mesmo ator devem seguir a mesma sequência ascendente"). **O
    robô já estava CERTO** — `consNSU` é a única forma de pegar NSU faltante
    atrás do ponteiro compartilhado. Trocar teria QUEBRADO o robô. (O próprio
    `importar-lote-zip.ps1` já dizia isso: "a distribuição não deixa voltar no
    tempo".)
  - **O "atraso" é ~80% LIXO, não nota perdida (provado):** importei o export
    do e-CAC de ontem (ZIP `LoteXMLNFeDocumentosDestinados (7)`, 183 XMLs de
    27-28/07) → **Entraram 0 · Filtradas 147 · Duplicadas 36**. As 36 notas de
    COMPRA já estavam no sistema; as 147 "faltantes" eram combustível/carga que
    o servidor FILTRA de propósito (a Barbieri é transportadora). A fila da
    Receita (`max−ultimo NSU` = ~1366 na 0002) conta TODO documento, então
    inflava com lixo. As notas de compra da 0002 **chegam pelo robô** (112 em 7
    dias, todas por `importacao-automatica`), com atraso de horas a poucos dias
    pela cota dividida com o KMM (limite físico da SEFAZ, sem conserto de
    software).
  - **A correção montada — alarme de ingestão parava de gritar por lixo**
    (`lib/avisos.ts`, `gerarAvisosIngestao`): o gatilho `atrasada` era
    `filaAtual > 100 || (fila persistiu entre 2 rodadas)` → a 0002 (fila 1366
    de lixo que nunca zera) gerava aviso TODO DIA (13 falsos abertos, todos
    ignorados — era ruído que ensinava a ignorar o sino). Agora a query soma
    `novos` (baixados em 48h) e o gatilho virou **`!drenando && filaAtual >
    100`**: fila grande com o robô DRENANDO (baixados>0) é o normal de filial
    de alto volume, não alarma; só alarma quando a fila é grande E **nada
    entra** (robô travado). O `fome` (656 em todas as rodadas de 48h) e o
    `robo_mudo` (sem rodada há 6h) seguem cobrindo o travamento real.
  - **Validado:** tsc limpo, 19/19 suítes; **e2e local** (semeei 2 filiais com
    fila 1500: uma DRENANDO novos=20, outra TRAVADA novos=0 → cron gerou aviso
    SÓ pra travada, a drenando ficou quieta); deploy só da API, health 200. Os
    13 avisos falsos abertos em produção foram arquivados (se algum for real, o
    cron das 03:00 recria com a regra nova).
  - **Pendências/decisões do Guilherme:** (1) pra forçar o backlog de HOJE da
    0002, baixar o ZIP da 0002 no e-CAC e rodar `importar-lote-zip.ps1` (os
    ZIPs antigos na Downloads já foram usados). (2) Solução DEFINITIVA da briga
    de cota: ter UM consumidor por CNPJ (o AutorizaNF pegar do KMM em vez da
    SEFAZ) — dois sistemas na mesma cota SEMPRE brigam. (3) O robô da NUVEM
    (`dfe-robo.ts`, adormecido) tem a MESMA lógica de consNSU/alvo — está
    CERTA, não mexer.
- [x] **Boleto por email — Fase 1 (itens A–F) + FILIAL nas notas de email/upload**
  *(31/07/2026 — NO AR; SEM migration em nenhuma parte)*. Plano do funil de
  boleto em `PLANO_BOLETO_EMAIL_2026-07-31.md` (raiz), gerado por workflow.
  - **Itens A–F** (`lib/email-boletos.ts`, `routes/emails.ts`, `index.ts`,
    web `api.ts`+`pages/Boletos.tsx`): **A** auto-reprocesso do boleto órfão no
    cron 03:00 (`reprocessarOrfaos`: pré-filtro CNPJ+valor ANTES de baixar o
    PDF, teto 10, arquiva o aviso no casado); **B** "vincular a uma nota" em 1
    clique na tela Boletos (rotas `/anexo/:hash/candidatas` + `/vincular`,
    reusa `preencherBoletoNaNota` extraído do casamento automático);
    **C** conserto do rótulo (xml:ignorada/duplicada/lixeira/erro não dizem mais
    "virou nota"; balde "XMLs que são nota" só = criada+duplicada) + placar
    honesto (casados÷boletos DE VERDADE) + "Barrados por remetente"; **D** casa
    por CHAVE de acesso (`buscarNotaPorChave`) + zeros à esquerda no número
    (`CAST INTEGER`); **E** inclui `enviada_financeiro` nas candidatas (boleto
    pós-pagamento); **F** lê a linha digitável do CORPO do email (`casarBoletoCorpo`,
    só age em casamento único, anexo sintético dedup pela linha, `.txt` no R2).
    Validado: tsc API+web, 19/19 suítes, e2e local completo (wrangler dev + curl
    + D1 direto: os 6 itens, incl. cron do órfão, chave, zeros, corpo do email,
    candidatas/vincular). Deploy API + Pages (`--branch=main`).
  - **G (121 CT-e do multicte): DESCARTAR** — decisão do Guilherme "multi cte
    pode jogar fora". Nada a construir: o `cte@multicte` não está na allowlist
    de domínios, então já é barrado antes de abrir (produção: 154 emails
    `ignorado`, 0 viraram nota; aparecem no painel "Barrados"). **J** (DACTE
    órfão) cai junto (dependia de G). **H** (IA ler foto de boleto) pulado —
    a maioria das fotos é comprovante de chapa, viraria ruído.
  - **BUG grande achado no caminho — nota de EMAIL/UPLOAD sumia da lista**
    *(relato do Guilherme: "notas que entram por email não aparecem na área de
    nota")*: só o ROBÔ preenchia a **filial** (`empresa_cnpj`, via header
    `X-Empresa-Cnpj` do certificado). Email e upload manual entravam com filial
    NULL → sumiam quando o admin **filtrava a lista por filial** (o filtro é
    `empresa_cnpj = ?`, e NULL nunca casa). Medido: email 7/7, upload manual
    162/162 sem filial. **Corrigido nos 3 caminhos de entrada** (deriva a filial
    do DESTINATÁRIO/tomador do próprio documento, só se for raiz nossa
    07063949 — nunca grava CNPJ de cliente): `routes/importar.ts` (email XML →
    `dest`), `routes/notas.ts` cadastro manual (XML → `dest`; PDF DANFE/DANFSe e
    NFS-e → CNPJ da empresa no TEXTO extraído do PDF, `extrairTextoPdf` + regex
    da raiz, exatamente 1 = filial). e2e de cada caminho (upload XML → HTTP 201
    com filial; NFS-e PDF → HTTP 201 com filial do texto). **Backfill de ~220
    notas** que já estavam sem filial (script offline: baixa o snapshot, acha o
    CNPJ do grupo no XML/tag/texto-do-PDF, allowlist das filiais reais, guardado
    por `IS NULL`) → **631 de 635 notas com filial**; sobram 4 NFS-e de serviço
    cujo documento não traz o CNPJ da Barbieri (inspeção/água/advogados).
    **Limite conhecido:** NFS-e/PDF sem o CNPJ da empresa no texto continua sem
    filial (raro).
- [x] **ROBÔ DE NF-e — "duas marcas" (a SP volta a receber ao vivo)**
  *(03-04/08/2026 — scripts LOCAIS em C:\Users\Usuario\NFe-Downloader, fora do
  repo; backups .bak-2026-08-03; VALIDADO em produção na rodada 08:50 de
  04/08)*. A filial 0002/SP ficou de 01 a 03/08 sem NF-e nova pelo robô.
  - **Diagnóstico (com teste ao vivo, 2 rodadas):** a SEFAZ tem DOIS 656
    diferentes — **tipo 1** "Deve ser utilizado o ultNSU nas solicitações
    subsequentes" (ultNSU da resposta > marca = ponteiro na frente, NÃO é
    limite de taxa) e **tipo 2** "Deve ser aguardado 1 hora..." (ultNSU ==
    marca = cota/nada novo). O desenho antigo (marca ÚNICA rastejando por
    consNSU até o alvo) tratava os dois igual e ABORTAVA antes do distNSU
    (return da recuperação parcial) → a SP nunca baixava o fresco. **1º teste
    (16:26) refutou a hipótese usando o número DEFASADO do recuperar-*.txt; o
    2º (17:32), com o ponteiro que o próprio 656 devolveu (480186), respondeu
    138 com 50 docs — hipótese CONFIRMADA.** ⚠️ distNSU atrás do ponteiro
    SEMPRE dá 656 (teste de 30/07 continua válido); o que funciona é pedir DO
    ponteiro informado.
  - **baixar-nfe.ps1:** MARCA DA FRENTE (ultimo-nsu-*.txt) + LISTA DE BURACOS
    (recuperando-*.txt, faixas "inicio-fim" por linha). Ordem invertida:
    distNSU PRIMEIRO (nota nova), consNSU dos buracos DEPOIS (teto 20/rodada).
    656 tipo 1 = anota buraco + PULA a marca pro ponteiro (auto-corrige a
    corrida com o KMM); tipo 2 = só bloqueia. Migração automática do
    recuperar-*.txt legado. Param -SomenteCnpj pra teste. 9/9 testes de
    bancada das funções de buraco.
  - **enviar-nfe.ps1:** a marca-d'água de NSU pulava EM SILÊNCIO qualquer NSU
    baixo salvo depois de um alto (bug latente — auditado: 0 perdas até
    03/08, mas o conserto acima o dispararia). Virou controle POR ARQUIVO:
    enviou → move pra enviados\<cnpj>\; o que está em xmls\ é pendente por
    definição. Migração: 3.381 arquivos ≤ marca movidos SEM reenviar; 4xx
    continua indo pra quarentena (cópia) e o original vira arquivo-morto.
  - **Validação em produção (rodada 08:50 de 04/08, todas as 11 filiais):**
    MT fez o ciclo completo numa rodada (migração → 138 com 16 docs →
    buraco de 5 zerado); SP anotou o buraco 478845-480690 e pulou a marca;
    MG tomou 656 tipo 2 e corretamente NÃO criou buraco; PE/PR/matriz/RS
    anotaram buracos pequenos da noite. **Descoberta: o KMM consome TODAS as
    filiais** (buracos noturnos em 6+), não só a SP — o desenho novo cobre.
  - ⚠️ **Incidente no meio (03/08→04/08):** a tarefa agendada ficou DESLIGADA
    ~15h (desliguei pra janela de teste e a sessão caiu antes de religar) —
    nenhuma filial baixou de noite; nada se perdeu (fila de 90 dias, tudo
    drenado na rodada seguinte). Regra: religar a tarefa é parte INADIÁVEL de
    qualquer teste que a desligue.
  - **Limite que fica:** a corrida com o KMM continua (cota compartilhada por
    CNPJ). Quem consulta primeiro leva o lote; o outro anota buraco e raspa a
    20/h. Conserto definitivo segue sendo UM consumidor por CNPJ. O IP fixo /
    VPS que o Guilherme assinou NÃO muda cota — roteiro de mudança (por
    disponibilidade 24h) em PLANO_ROBO_VPS_2026-08-03.md.
- [x] **Área Boletos — "rateio certo" (guias de tributo) + boleto impresso
  junto no organizado** *(04/08/2026 — NO AR; SEM migration; API + Pages
  `--branch=main`, bundle index-CUkzeoEV.js conferido; pedido do Guilherme:
  "rateio certo dos boletos, gnre, etc" e "boletos impressos juntos no
  organizar lote de pdf"; do plano 2.0, é a fatia determinística do
  classificador — Fase 2 — antecipada)*:
  - **`identificarGuiaTributo`** (lib/boleto.ts, determinístico): GNRE, DARF,
    DAS, GPS, FGTS/GRF, DAE e GARE por texto padronizado do layout — sigla
    solta só quando inconfundível (GNRE/DARF/GARE); "das"/"GPS"/"DAE" exigem
    o nome por extenso (são palavras comuns). Roda em `casarBoletoPdf` ANTES
    do casamento: guia tem código de ARRECADAÇÃO + CNPJ da Barbieri como
    CONTRIBUINTE, então passava na lista branca do pagador e podia até casar
    com nota por número. Resultado `guia:<tipo>`, valor/vencimento extraídos
    quando legíveis, aviso `boleto_pendente` severidade atenção ("é
    pagamento, não deixa passar").
  - **Tela Boletos:** seção nova "Guias de tributo" (borda índigo, ícone
    Bank) com Ver/Reprocessar/Descartar; rótulos por tipo; balde separado na
    rota GET /boletos (guia não polui pendências nem descartados).
  - **Boleto no "Baixar organizado"** (lote-pdf com `ordenar=organizado`):
    cada nota sai DANFE + BOLETO dela logo atrás (`n.boleto_r2_key`, sempre
    PDF); boleto ilegível não derruba o lote; o download normal NÃO inclui
    (escopo do pedido). Provado no e2e por texto página a página:
    `DANFE-A | BOLETO-A | DANFE-B` no organizado, sem boleto no normal.
  - **Backfill de produção:** dos 218 anexos históricos com arquivo guardado,
    o classificador achou **1 guia** (um DAS em pdf_sem_linha_digitavel →
    reclassificado, changes=1, SEM aviso — guia antiga já deve estar paga).
    Os "ilegíveis" (43) são scans sem texto — OCR/IA fica pra Fase 2 do 2.0.
  - **Validado:** 45/45 no testa-boleto (8 casos novos de guia), 19/19
    suítes, tsc API+web, e2e local completo (wrangler dev + email-teste com
    GNRE sintética → `guia:gnre` + vencimento 15/08 + aviso; lote-pdf com
    seeds e prova de ordem), seeds e `.dev.vars` APAGADOS antes do build.
- [~] **AutorizaNF 2.0 — FASE 2 iniciada: classificador de documentos em MODO
  SOMBRA** *(04/08/2026 — NO AR; migration **0072** aplicada e registrada no
  remoto ANTES do deploy; API + Pages `--branch=main`; aval do Guilherme
  "pode mandar bala" com P1=aditiva e P2=recomendação aceitos)*:
  - **O que é:** todo anexo de email que as REGRAS não resolveram (scan sem
    texto, foto de WhatsApp, PDF sem linha digitável) agora é olhado pela IA
    (Haiku, mesma `chamarIaComFerramenta` do ia-extracao — exportada — com
    bloco de IMAGEM novo), que grava **classe** (boleto/fatura/guia/danfe/os/
    comprovante/outro) + **confiança 0-100** + **campos lidos** (CNPJ, valor
    em centavos, vencimento, tributo, descrição) em `email_anexos.
    classe_sugerida/confianca/campos_ia` (0072). **ELA NÃO AGE** — o plano
    manda medir a taxa de acerto em sombra antes de ligar qualquer ação.
  - **Onde roda:** (1) no fluxo do email, em background (`waitUntil` — não
    atrasa nada); (2) no cron 03:00, backfill de 10/noite do histórico; (3)
    rota `POST /api/importar/classificar-sombra?teto=` (chave INGEST) pra
    disparo manual — foi como validei em produção.
  - **Tela Boletos:** chip violeta `IA: <classe> · N%` (ícone Sparkle) nas
    linhas com sugestão, tooltip com descrição/valor/vencimento e o aviso de
    que a IA ainda não age.
  - **Validação em produção (real):** primeiros lotes classificaram fotos e
    scans ANTES 100% invisíveis — comprovantes de descarga/PIX (85-95%),
    foto de DANFE com CNPJ+valor extraídos (75%), OS, faturas. Backlog de
    ~311 anexos históricos vai sendo drenado (cron 10/noite + lotes manuais).
  - **Falha nunca bloqueia:** sem ANTHROPIC_API_KEY ou IA fora do ar → null,
    nada gravado, fluxo segue (provado no e2e local sem chave). Arquivo >
    limite (imagem 4,5 MB / PDF 10 MB) → pulado. IA que "olhou e não deu" →
    marcado `outro/0` pra não re-tentar toda noite.
  - **Validado:** 18 testes novos (`testa-classificador`, normalização pura —
    npm test = **20 suítes**), tsc API+web, e2e local (rota 401 sem chave,
    degradação graciosa sem API key, funil de email intacto), `.dev.vars`
    APAGADO antes do build, deploy conferido.
  - **FATIA 2 — TRIAGEM + acurácia + aprendizado por CNPJ** *(04/08/2026 — NO
    AR; migration **0073** aplicada e registrada no remoto ANTES do deploy)*:
    seção "Triagem da IA" na tela Boletos — cada sugestão vira pergunta de 1
    clique ("É isso" / select "é outra coisa…"), o veredito grava
    `email_anexos.classe_confirmada` (o GABARITO) e o placar de **acurácia**
    (acertos ÷ conferidos) aparece no topo da seção — é o número que decide
    quando ligar ações. Checkbox **"Ensinar: todo documento deste CNPJ é
    dessa classe"** grava em `classes_por_cnpj` (0073) e
    `aplicarClasseAprendida` passa a valer no pipeline (sugestão vira a classe
    confirmada com 100%). ⚠️ **Desvio consciente do plano:** o aprendizado é
    por **CNPJ do beneficiário**, NÃO por remetente (`remetentes_regras` do
    plano NÃO foi criada) — todo email chega ENCAMINHADO pelas caixas internas
    (allowlist), então o remetente é sempre interno e não identifica o
    cobrador. Rotas: `GET /api/emails/triagem` (pendentes + acurácia),
    `POST /api/emails/anexo/:hash/confirmar-classe` {classe, aprender}
    (auditado `classe_confirmada`, breadcrumb sem nota_id). E2E local
    completo (listar → confirmar certo+aprender → corrigir errado → acurácia
    1/2 → classe inválida 400 → sem sessão 401 → regra e evento no banco).
  - **FATIA 3 — 1ª AÇÃO AUTOMÁTICA: auto-descarte de comprovante** *(04/08/2026
    — NO AR; SEM migration, config key/valor; aprovado pelo Guilherme após EU
    ler os 42 documentos da fila de triagem um a um)*: comprovante de
    descarga/chapa/acerto (o reembolso de motorista que NÃO é boleto) que a IA
    reconhece com **confiança ≥85** vai sozinho pros descartados
    (`resultado='descartado_auto:comprovante'`) e o aviso pendente é arquivado
    — SEMPRE recuperável (Reprocessar). `talvezAutoDescartar` em
    `ia-classificador.ts`, guardado por resultado (só age no que ainda é fila
    sombra), aplicado nos DOIS caminhos (email ao vivo + backfill do cron).
    **Kill switch:** config `auto_descarte_comprovante` (default LIGADO,
    toggle na seção "Boletos por email" das Configurações; validado no PUT).
    Boleto/nota/fatura NUNCA são tocados. **Aplicado retroativamente em
    produção:** 17 comprovantes já classificados ≥85 foram descartados e ~14
    avisos "boleto ilegível" saíram do sino.
    - **A triagem que embasou (04/08):** li os 42 anexos da fila (26 PDFs por
      texto + 16 imagens abrindo cada uma). Resultado: a IA acertou **100%**
      das notas fiscais reais (NFS-e/DANFE, 12/12) e **100%** dos recibos de
      descarga reais (8/8); TODOS os erros foram em fragmentos de lixo (logo,
      contato, "chave PIX", planilha de CT-e) rotulados "comprovante" — e
      inofensivos (iam pro descarte igual). **Zero erro na direção perigosa**
      (nenhuma nota/boleto virou lixo, nenhum lixo virou boleto). Descoberta:
      **o boletos@ é ~90% recibo operacional de motorista/chapa**, quase nenhum
      boleto de fornecedor de verdade. ⚠️ Não consigo clicar "confirmar" na
      Triagem em produção (exige o login admin do Guilherme) — a triagem que
      fiz foi LEITURA independente dos documentos, não o carimbo do gabarito.
    - **Validado:** 27 testes no testa-classificador (5 novos do auto-descarte
      com D1 falso: limiar, kill switch, classe errada, corrida), 20 suítes,
      tsc API+web, e2e local do toggle de config (default true, desliga, 400
      inválido, religa), deploy API+Pages.
  - **VPS com IP fixo (decisão do Guilherme 04/08: "melhor no MEU vps, não no
    da empresa"):** análise em PLANO_ROBO_VPS_2026-08-03.md (atualizado). IP
    fixo NÃO dá cota (é por CNPJ); o ganho é rodar 24/7 (sem o vão de fim de
    semana). **Gate:** o IP do VPS precisa passar no teste de conexão da SEFAZ
    (curl no endpoint distDFe → 403 = ok; timeout = bloqueado, como foi na
    Cloudflare). Só o Guilherme pode rodar esse teste (é no VPS dele). Cert da
    SP exportável VENCE 06/10/2026. **Pendente: ele rodar o curl no VPS e me
    mandar o resultado** pra eu montar a virada.
  - **Próximas fatias da Fase 2 (não feitas):** relatório de acurácia POR
    CLASSE + próximas ações conforme P2 (classificar fatura/guia de CNPJ
    confirmado sozinha; boleto/OS sempre confirmam). Depois: Fase 3 (Faturas,
    `fornecedores.classe_padrao` entra aí) e Fase 4 (área Tributos com fila a
    pagar).
- [x] **🔴 CONSERTO CRÍTICO: nota de email virando nota + NFS-e sumindo da
  lista** *(06/08/2026 — NO AR; SEM migration; API + Pages `--branch=main`.
  Dois erros MEUS achados pelo Guilherme: "as filiais que tem não puxou todas
  as notas do dia 04/08" e "o que entra pelo email não aparece nas notas… isso
  foi uma grande cagada que vc fez". Ele tinha razão nos dois)*:
  - **Erro 1 — a lista ESCONDIA notas.** O modo "Ver na ordem do PDF" (30/07)
    aplicava `danfe_r2_key IS NOT NULL` na LISTAGEM pra bater 1:1 com o PDF.
    Só que `danfe_r2_key` só existe pra NF-e vinda de XML → **toda NFS-e
    sumia da tela nesse modo**. Medido: 04/08 tinha 27 notas (13 NF-e + 14
    NFS-e) e a tela mostrava 13 — parecia que o robô perdera 14 notas.
    **Investigação inocentou o robô:** ele baixou e criou 18 notas naquele dia,
    zero erro/quarentena, paginação correta; a ADN atrasa até 4 dias (medido).
    **Conserto:** `PDF_IMPRIMIVEL` = `COALESCE(danfe_r2_key, arquivo próprio
    .pdf)` — a lista NÃO esconde mais nada (a linha sem PDF vem com
    `sai_no_pdf=0` e aparece com "—" no lugar do número) e o **lote-pdf agora
    inclui as NFS-e** que têm DANFSe (antes NENHUMA nota de serviço saía
    impressa).
  - **Erro 2 — PDF de nota no email nunca virava nota.** XML por email virava
    nota; PDF (NFS-e municipal, DANFE) só ficava listado na área Boletos. Agora
    existe **`ingestorPdfNota`** (importar.ts): lê o PDF (`analisarPdfFiscal`)
    e cadastra pela **MESMA esteira do XML** — parâmetro novo `documentoPdf` em
    `OpcoesImportacao` faz `processarXmlImportado` pular o parse e usar os
    dados já lidos, então TODA a regra de negócio é reusada (filtros de
    carga/combustível, dedupe, gestor sugerido, política do fornecedor, lixeira,
    avisos, snapshot). **O PDF recebido vira o documento da nota**
    (`arquivo_r2_key` .pdf) → abre e imprime como qualquer outra, e o
    PDF_IMPRIMIVEL acima faz ela entrar no lote. **Filial derivada do texto do
    PDF** (mesma regra do cadastro manual — sem isso a nota nasceria sem filial
    e sumiria no filtro, lição de 31/07). Ligado em 3 pontos: email ao vivo
    (index.ts), botão **Reprocessar** da tela Boletos, e **cron 03:00**
    (`reprocessarPdfsDeNota`, teto 10/noite) + rota manual
    `POST /api/importar/reprocessar-notas-pdf?teto=` (chave INGEST) — usada pra
    drenar os **41 PDFs de nota que estavam parados** em produção.
    Resultados novos: `nota:criada` / `nota:duplicada` / `pdf_nao_e_nota`.
  - **Buraco estrutural DECLARADO (não consertado — precisa de decisão):** o
    robô de NFS-e (`C:\Users\Usuario\NFSe-Downloader\baixar-nfse.ps1`) cobre só
    **3 CNPJs** (matriz, SP e Blue) porque **a ADN identifica a empresa pelo
    CERTIFICADO** — a URL `/contribuintes/DFe/{nsu}` não tem campo de CNPJ, e
    só existem certificados desses 3. Consequência medida: **MG, PR, PE, MT,
    GO, MS e RS têm ZERO NFS-e**; TO e PA têm 9 e 3 (vieram por email/manual).
    Várias das notas achadas faltando eram justamente de MT (Várzea Grande), RO
    (Pimenta Bueno) e PA (Marabá). **Destravar exige certificado de cada
    filial** — decisão do Guilherme.
  - **Validado:** tsc limpo (API+web), 20/20 suítes, e2e local ponta a ponta:
    (a) lista organizada passou a mostrar 3 de 3 notas (antes 1) com
    `sai_no_pdf` correto e o PDF do lote saindo com NF-e + NFS-e; (b) email com
    NFS-e sintética → `nota:criada`, nota com emitente/CNPJ/valor certos, tipo
    nfse, **filial 07063949000180 preenchida**, `arquivo_r2_key` .pdf, e a nota
    aparecendo na lista E saindo no PDF impresso (texto conferido página a
    página). Seeds e `.dev.vars` APAGADOS antes do build.
- [~] **AutorizaNF 2.0 — FASE 3 iniciada: a CLASSE do documento (fatia 1)**
  *(06/08/2026 — NO AR; migration **0074** aplicada e registrada no remoto
  ANTES do deploy; API + Pages `--branch=main`)*:
  - **O problema:** nem tudo que entra é nota fiscal de compra. Conta de luz/
    telefone/água é **FATURA** (não tem aprovador — se confere e paga) e
    GNRE/DARF é **GUIA**. Tudo ia pro mesmo fluxo de aprovação.
  - **0074 (aditiva, decisão P1):** `notas.classe` (default 'nota') +
    `fornecedores.classe_padrao` + índice parcial. **Sem CHECK de propósito** —
    validação na aplicação (`classeValida`/`CLASSES_NOTA` exportados de
    notas.ts), assim classe nova não exige migration. `tipo` (nfe/cte/nfse)
    continua sendo o valor técnico; a interface exibe pela CLASSE.
  - **Como o sistema aprende (sem IA):** a classe vem da **política do
    fornecedor** — `politicaDoFornecedor` passou a trazer `classe_padrao` e os
    DOIS caminhos de cadastro (importação XML/PDF-email e POST /notas manual)
    gravam `classeValida(politica?.classe_padrao)`. Marcar a CPFL como
    "fatura" UMA vez faz toda nota dela nascer fatura. Determinístico e
    auditável — o plano cogitava IA/remetente, mas o CNPJ é o sinal certo
    (todo email chega encaminhado por caixa interna, o remetente não
    identifica o cobrador).
  - **UI:** seletor **"Este fornecedor emite"** na aba Padrões do fornecedor
    (Nota fiscal / Fatura / Guia de tributo) e selos **fatura** (teal) e
    **tributo** (índigo) na lista de notas.
  - **Validado:** tsc limpo (API+web), 20/20 suítes; **e2e local**: 2 XMLs
    válidos (chave com DV calculado) de 2 fornecedores — o marcado como
    fatura gerou nota com `classe='fatura'`, o normal com `classe='nota'`.
    Seeds e `.dev.vars` APAGADOS antes do build.
  - **Falta da Fase 3 (próximas fatias):** a tela **Contas vira Faturas**
    (hoje ContasRecorrentes só mostra recorrentes); botão **"Conferir"** que
    autoriza a fatura sem passar por aprovador (P3: vira `autorizada` com selo
    "sem aprovação" — reusa `autorizar-admin`); aviso de fatura esperada que
    NÃO chegou no mês.
- [x] **🔴 FUNIL DE EMAIL ABERTO A QUALQUER REMETENTE** *(06/08/2026 — NO AR;
  SEM migration; decisão do Guilherme: "aceitar todos e confiar nas travas de
  conteúdo", depois de ele dizer que "as contas e gnre chegam todas por
  email")*:
  - **O achado (medido):** a allowlist de remetente (só
    @bluetransportes.com.br, do desenho de 29/07 que pressupunha ENCAMINHAMENTO)
    estava **descartando 1.740 emails de 328 remetentes desde 29/07** — 83 só
    no dia 06/08. Entre eles **ENERGISA ("Sua Fatura por e-mail"), Correios,
    VIBRA (boleto+DANFE) e Rede Marajó (16 faturas)**: exatamente as faturas e
    guias que ele quer no sistema. Os fornecedores passaram a mandar DIRETO
    pro boletos@, e o funil jogava tudo fora sem abrir.
  - **Conserto:** `DOMINIOS_ACEITOS` virou lista VAZIA = ninguém é barrado por
    remetente (o remetente segue registrado em `emails_recebidos`). Repovoar a
    constante volta a restringir, se um dia precisar.
  - **⚠️ TRAVA NOVA (o que passou a proteger):** com o funil aberto, o
    `ingestorPdfNota` exige **prova de que o documento é NOSSO** antes de virar
    nota — extrai o texto (local, barato) e roda `ehPagadorBarbieri` (CNPJ da
    raiz 07063949 ou o nome impresso). Sem prova → 'ignorada'. Isso é trava DE
    SEGURANÇA (senão qualquer PDF viraria conta a pagar) **e freio de custo**
    (a IA só é chamada depois de passar). PDF escaneado (sem texto) não passa —
    de propósito: melhor ficar na área Boletos pra revisão do que virar nota
    sem prova. As demais travas seguem: boleto só com pagador Barbieri + DV
    geral, XML só com destinatário do grupo, bloqueio de fornecedor, palavras
    de descarte, auto-descarte de comprovante.
  - **Validado:** 48/48 no testa-boleto (3 casos novos: documento sem Barbieri
    NÃO passa, com Barbieri passa, e CNPJ de raiz parecida 07063940 não
    engana), 20/20 suítes, tsc limpo; **e2e local**: 2 emails de remetente
    EXTERNO (noreply@energisa.com.br) foram **processados** (antes eram
    barrados sem abrir). `.dev.vars` APAGADO antes do build.
  - **LIMITE CONHECIDO (próxima fatia):** fatura de concessionária **ainda não
    vira nota automaticamente** — `analisarPdfFiscal` só reconhece DANFE (por
    chave) e NFS-e; o layout de conta de energia/telefone não bate. Hoje ela
    CHEGA, fica guardada, é classificada como 'fatura' pela IA e aparece na
    área Boletos pro Guilherme decidir. Ler o layout de fatura é o próximo
    passo da Fase 3.
  - **⚠️ Efeito colateral a observar:** o volume processado sobe muito (~220
    emails/dia em vez de ~35). Vigiar custo de IA e crescimento do R2.
- [x] **FATURA/GUIA AUTOMÁTICA — a IA cadastra sozinha** *(06/08/2026 — NO AR;
  SEM migration; pedido do Guilherme: "quero que seja automático")*:
  - **O buraco:** conta de energia/telefone/água e guia de tributo NÃO são
    lidas pelo `analisarPdfFiscal` (ele só reconhece DANFE por chave e NFS-e;
    cada concessionária tem layout próprio). Elas chegavam, ficavam guardadas e
    esperavam clique.
  - **A sacada:** o classificador da Fase 2 **já extraía** CNPJ, valor e
    vencimento. Faltava só o **nome do emitente** — adicionei `emitente_nome` e
    `numero` à ferramenta da IA — e ligar a criação. `criadorDeFatura`
    (importar.ts) monta o `DadosDocumentoAmplo` com o que a IA leu e cadastra
    pela MESMA esteira (`documentoPdf`), com o PDF recebido como documento; a
    `classe` ('fatura'/'guia') é carimbada DEPOIS do insert (a esteira a define
    pela política do fornecedor, que na 1ª fatura ainda não existe).
  - **Freios (`talvezCriarFatura`):** só classe fatura/guia (nota fiscal comum
    segue o caminho que lê o documento de verdade, sem confiar na IA);
    confiança ≥ **80**; exige CNPJ válido + nome + valor > 0; kill switch
    `fatura_automatica` (default LIGADO, toggle em Configurações → Boletos por
    email); UPDATE guardado por resultado (corrida não recadastra); e a trava
    do `ehPagadorBarbieri` dentro do criador. A nota nasce **'recebida'** —
    nunca autorizada nem paga.
  - **Validado:** 40 testes no testa-classificador (14 novos da fatura: cria,
    kill switch, limiar, sem CNPJ/nome/valor, classe errada, corrida, criador
    recusando), 20/20 suítes, tsc limpo. **Em produção:** rodada real
    cadastrou a **Allianz Seguros R$ 17.124,84, vence 10/08**, sozinha, com o
    PDF anexado.
  - **⚠️ INCIDENTE E LIÇÃO — pane de IA queimava o backlog:** no meio do
    trabalho o crédito da Anthropic acabou. O classificador marcava cada falha
    como `outro/0`, e a fila filtra por `classe_sugerida IS NULL` → **~81
    documentos legítimos (inclusive "BARBIERI TRANSPORTES - ICMS GO.pdf")
    ficaram queimados, sem nunca serem reclassificados**. Diagnóstico levou
    tempo porque a degradação era SILENCIOSA (o `wrangler tail` não capturou
    nada; resolvi com o endpoint novo **`GET /api/importar/teste-ia`**, que faz
    uma chamada mínima e devolve status+corpo da Anthropic — foi ele que
    mostrou "Your credit balance is too low"). **Conserto:** `classificarSombraLote`
    conta falhas SEGUIDAS e, em 3, **aborta a rodada sem carimbar nada** (pane
    sistêmica ≠ arquivo estranho). Os 81 foram devolvidos pra fila
    (classe_sugerida = NULL) e reclassificados.
- [~] **FASE 6 iniciada — documento ATRÁS DE LINK** *(06/08/2026 — NO AR; SEM
  migration; fatia 1 de 2)*:
  - **A medição que motivou:** depois de abrir o funil, vi que a maioria dos
    emails de fatura chega **SEM ANEXO** — só com "clique aqui pra ver".
    Contagem por remetente desde 05/08: multicte 70 (ocorrência de CT-e, lixo),
    **Rede Marajó 22 (faturas) + 18 (NF-e autorizada)**, Reticar 12 (NF-e),
    TruckPag 11 (fatura), Rede Z+Z 8, Rede América 6, Correios 4… Ou seja: além
    das faturas, **muita NOTA FISCAL também só vem como link**. Esses emails
    eram descartados como "sem anexos" e o link se perdia.
  - **Fatia 1 (feita):** `lib/links-email.ts` (módulo próprio, SEM dependências
    — o runner `--experimental-strip-types` não resolve a cadeia do
    email-boletos): `extrairLinksUteis` filtra rastreador/imagem/rede social/
    descadastro e devolve até 5; `dominioDoLink` pro rótulo. Email sem anexo
    útil agora guarda o CORPO no R2 (`emails/{id}/links.txt`) e registra um
    anexo sintético `link:pendente` (dedupe por assunto+1º link) com os links
    em `campos_ia`. Seção nova **"Documento atrás de link"** (azul-céu) na tela
    Boletos, com botão **"Abrir em <domínio>"** por link + Descartar.
  - **Fatia 2 (feita, NO AR):** `baixarDocumentoDoLink` (links-email.ts) tenta
    buscar o documento — **1 salto de cortesia**: se vier HTML, procura dentro
    o `href` do PDF (`acharPdfNoHtml`, que também casa "Baixar/2ª via/boleto")
    e tenta uma vez mais. **Anti-SSRF** em `urlSegura`: só **https**, host de
    domínio público, recusa localhost/IP literal (inclui 127.x, 192.168.x e o
    169.254.169.254 de metadados de nuvem). Teto 10 MB, timeout 20s,
    User-Agent de navegador (portal devolve 403 sem isso), e a **assinatura
    `%PDF` é conferida** (content-type mente). `baixarLinksPendentes`
    (importar.ts) roda no **cron 03:00** (teto 5) e na rota
    `POST /api/importar/baixar-links?teto=` — o que baixa vai pro MESMO funil
    (boleto → nota/fatura); o que falha registra o motivo
    (`link:nao_e_pdf` / `nao_respondeu` / `http_erro` / `url_insegura`), que
    vira rótulo na tela.
  - **⚠️ RESULTADO REAL da 1ª rodada (35 links): ZERO baixados** — e o motivo
    é instrutivo: **todos os 35 links capturados eram do `multicte`**
    ("Ocorrência" de CT-e, que o Guilherme já mandou jogar fora), e são
    **`http://` de redirecionador de tracking** → recusados pelo `urlSegura`.
    As faturas de verdade (Rede Marajó, ENERGISA, Correios) chegaram ANTES da
    fatia 1 existir, então não têm link guardado — só os próximos terão.
    **Decisão mantida: https-only.** O que foi recusado era lixo; relaxar pra
    http só abriria risco sem ganho medido.
  - **Sugestão pro Guilherme (1 clique, sem código):** adicionar
    **"ocorrência"** à lista de palavras de descarte em Configurações → Boletos
    por email — corta os ~70 emails/dia do multicte na origem.
  - **Alternativa mais barata (recomendada ao Guilherme):** no portal da
    maioria das concessionárias dá pra pedir a fatura **anexada em PDF** no
    email — aí ela cai direto no fluxo que já funciona (fatura automática).
  - **Validado:** 58/58 no testa-boleto (10 novos dos links: o da fatura vem
    primeiro, rede social/rastreador/imagem/descadastro fora, dedupe,
    pontuação colada, domínio sem www), 20/20 suítes, tsc limpo (API+web),
    deploy API+Pages conferido no ar.
=======
- [x] **"Ver organizado" na tela de Notas** *(30/07/2026 — NO AR; SEM
  migration; API + Pages `--branch=main`, bundle `index-toQhhWhX.js` conferido
  no ar)*. Ideia do Guilherme: ele baixa o PDF organizado pra conferir e
  pesquisar nota a nota no sistema era lento — agora a TELA fica na mesma
  ordem do PDF.
  - **Backend:** `GET /api/notas` aceita `?ordenar=organizado` — MESMO ORDER
    BY do lote-pdf (dia de emissão ASC > fornecedor NOCASE > filial >
    criada_em). Padrão continua criada_em DESC.
  - **Front:** botão **"Ver organizado"** ao lado do "Baixar organizado"
    (liga/desliga, azul quando ativo, lembrado no sessionStorage via
    `notasOrganizado` no stores/telas.ts — mexer nele volta pra pág. 1). Com
    ele ligado, a tabela ganha **separador por dia** ("Emitidas em
    17/07/2026") — a lista lê igual ao PDF. Bônus coerente: o "Baixar lote
    (ordem da tela)" com o toggle ligado também sai organizado (é a ordem da
    tela mesmo).
  - **Validado:** tsc limpo (API+web); e2e local por curl (ordem padrão vs
    organizada comparadas lado a lado — dia ASC, fornecedor alfabético,
    filial); no navegador (preview local + sessão injetada): botão liga/
    desliga, separadores aparecem/somem, estado persiste ao navegar pra outra
    tela e voltar, 3 alternâncias com **0 erros novos** no console (hook em
    console.error). `.env.local` temporário APAGADO e conferido antes do
    build. Deploy API + Pages, health/DB 200.
  - **Bug PRÉ-EXISTENTE confirmado de passagem (NÃO é desta mudança — provado
    com stash):** navegar entre Fornecedores↔Notas pelo MENU dispara alguns
    "Maximum update depth exceeded" no console (2–45 por ida-e-volta, com OU
    sem as mudanças novas; a tela não quebra). Suspeito: o redirecionamento
    do "histórico de tela" no Layout (Escala Fase 2). Ficou como tarefa
    separada (chip criado pro Guilherme).
- [x] **Auditoria da área Boletos + SP conferida** *(30/07/2026 — NO AR; SEM
  migration; API + Pages `--branch=main`, bundle `index-i9saDqnH.js`)*. Pedido
  do Guilherme: conferir SP, achar coisa entrando errado nos boletos, ver a NF
  dos XMLs e paginar a área.
  - **SP (0002) conferida:** notas emitidas 29/07 entraram NO MESMO DIA
    (13h–18h) — o dia a dia está saudável. A recuperação do trecho antigo anda
    20 NSUs/rodada limpa, MAS o notebook desligado à noite perde ~12 rodadas
    (21h40→11h14 sem rodada em 29→30/07) — o atraso foi de 968 pra 1219.
    Notebook ligado à noite (ou novo ZIP do KMM) acelera; senão zera devagar.
  - **🔴 Bug real: .xlsx entrava como XML** — o mime do Excel
    ("application/vnd.openxmlformats-…") contém "xml" e o `includes('xml')`
    casava (caso de produção: "Vales do dia 29-07.xlsx" → xml:erro). Agora
    `pareceXml`/`parecePdf` (extensão OU mime exato) em `email-boletos.ts`.
  - **Comprovante/scan fora do "a revisar":** PDF sem camada de texto virava
    `pendente:ilegivel` com aviso — em produção 6 de 6 eram comprovantes de
    descarga/chapa. Agora vira **`descartado_auto:ilegivel`** (descartados,
    sem aviso; Reprocessar recupera se um dia for boleto real). Padrão de
    palavras de descarte ganhou "pagamento de descarga" e "pagamento de chapa".
  - **DUPLA ÂNCORA no casamento (caso Astro NF 338148):** parcela com
    arredondamento (R$ 9.934,94 ÷ 3 não dá centavo exato) escapava da prova
    matemática. Novo caminho: NÚMERO da nota no arquivo/assunto **E** CNPJ do
    beneficiário = emitente da nota → casa como parcela (vencimento + PDF;
    `boleto_valor` nunca). Só roda quando a prova exata falhou.
  - **Reprocessar aceita XML** (roda pelo funil da importação, captura
    `nota_id` até de duplicada — liga o "Ver NF" de XML antigo).
  - **Área Boletos PAGINADA:** `GET /api/emails/boletos?secao=…&pagina=…` (25
    por página via lib/paginacao; sem `secao` = resumo + contagens). Front:
    cada seção com `useSecaoBoletos` + Paginador próprio (placeholderData) —
    acabou o LIMIT 300 de uma vez.
  - **Produção corrigida por SQL:** `nota_id` backfilled nos 3 XMLs antigos
    (PERIM 135953, NF 9635, NF 338148 — "Ver NF" funciona neles), 6
    `pendente:ilegivel` → descartados + avisos arquivados, o .xlsx
    reclassificado. Sobraram SÓ 2 pendências legítimas (boletos sem nota).
  - **Validado:** tsc limpo (API+web), 19/19 suítes; e2e local (email com 3
    anexos: xlsx → ignorado, scan → descartado_auto:ilegivel, boleto dupla
    âncora → casado:parcela com vencimento na nota e boleto_valor NULL;
    paginação por curl: resumo/contagens, secao+por_pagina, secao inválida
    400); tela conferida no navegador (seções paginadas, "Ver boleto"/"Ver
    NF", 0 erros novos ao vivo); seeds locais limpos, `.env.local` APAGADO.
    ⚠️ Lição: dois `wrangler dev` na mesma porta (um antigo ressuscita o
    workerd) → 503 fantasma; matar TODOS os PIDs da porta antes de subir.
  - **Ação do Guilherme:** na área Boletos, clicar **Reprocessar** no boleto
    "0098BOLETO…338148" (R$ 3.311,66) — com a dupla âncora ele casa com a NF
    338148. O da Astro (R$ 1.894,02) segue aguardando a nota chegar.
  - **⚠️ HOTFIX da tela branca (mesmo dia) + REGRA QUE FICA:** a paginação
    mudou o formato da resposta de `GET /api/emails/boletos` NA MESMA URL —
    aba aberta desde antes do deploy roda o bundle VELHO, que desestrutura
    `casados.length` da resposta antiga → TypeError → tela branca (o Guilherme
    viu em produção). Consertado com retrocompat: a URL SEM `secao` voltou a
    devolver as 4 listas (formato antigo) + resumo/contagens; o front novo usa
    `?secao=resumo` (leve) e `?secao=<nome>&pagina=` (paginada). **Regra:
    contrato de resposta de URL já publicada NUNCA muda — formato novo = query
    param ou URL nova** (o deploy do site não recarrega as abas abertas; os
    chunks velhos continuam servidos pela CDN e chamando a API nova). Provado
    local (3 formatos) e publicado (bundle `index-BUswT2vG.js`).
- [x] **Casamento de boletos 2.0 — escada completa + casamento MANUAL**
  *(30/07/2026 — NO AR; migration **0071** aplicada e registrada no remoto
  ANTES do deploy; API + Pages `--branch=main`, bundle `index-B1lJcsbR.js`)*.
  Pedido do Guilherme: "regra perfeita e absoluta" pro boleto casar (caso
  NORS: boleto + nota do mesmo fornecedor que não casavam; fornecedor que
  emite NFE + NFS-e e faz UM boleto pras duas) + escolher a nota na mão.
  - **ESCADA DE CASAMENTO** (para na 1ª que casa; ambiguidade NUNCA chuta —
    vira pendência): (1) CNPJ do beneficiário + valor exato; (2) **RAIZ do
    CNPJ** + valor exato (matriz cobra pela filial — com prioridade pro CNPJ
    exato quando os dois casam); (3) número da nota + prova de valor
    (exato/parcela); (4) número + CNPJ **ou raiz** = emitente (dupla âncora);
    (5) **SOMA exata: boleto = 2..4 notas ABERTAS (sem boleto anexado) do
    fornecedor** — `combinacoesQueSomam` em `lib/boleto.ts` (busca com poda,
    centavos inteiros, mínimo 2 notas, teto 4; SÓ casa se a combinação for
    ÚNICA — 2+ = ambíguo); (6) nada → pendente com casamento manual.
  - **`aplicarCasamento`** (email-boletos.ts) é o ÚNICO escritor — usado pelo
    automático e pelo manual: vencimento/PDF só onde estava vazio (COALESCE),
    `boleto_valor` SÓ com 1 nota e valor idêntico (parcela/soma/manual nunca —
    a fila a pagar somaria errado), 1 objeto R2 POR nota, evento auditado por
    nota (`boleto_email` / `boleto_email_manual`), aviso no sino só no
    automático. Multi-nota fica em **`email_anexos.notas_json`** (0071,
    `[{id, numero}]`) — a tela mostra um chip "NF x" por nota.
  - **CASAMENTO MANUAL** ("Casar com nota…", nas seções Avaliar e Descartados,
    só PDFs): modal com as notas do CNPJ do beneficiário sugeridas + busca
    (emitente/número/chave), multi-seleção até 6, mostrador da SOMA comparada
    ao boleto (verde = bate; âmbar explica "pode ser parcela/juros — você
    decide") — decisão humana ABSOLUTA, vale com valor diferente. Rota
    `POST /api/emails/anexo/:hash/casar` {nota_ids} (sessão; recusa já-casado
    e XML; nota inexistente/lixeira → 400); resolve o aviso pendente.
  - **Validado:** 46 testes no testa-boleto (9 novos da soma: única/ambígua/
    teto/mínimo-2), 19/19 suítes, tsc limpo (API+web); **e2e local**: boleto
    de R$ 240 = soma EXATA de 2 notas do fornecedor → `casado:soma` com
    vencimento+PDF nas DUAS e boleto_valor NULL; boleto órfão → pendente →
    casado manual por rota (guardas 400) E pelo MODAL na UI (aviso âmbar de
    valores diferentes, "casado por você" na tela); chips multi-nota
    conferidos; 0 erros novos no console; seeds limpos, `.env.local` APAGADO.
    Produção: 0071 conferida, deploy API+Pages, health 200, rota 401 sem
    sessão. **O boleto NORS pendente (R$ 3.311,66) casa com um clique em
    Reprocessar** (dupla âncora/raiz) — ou pelo "Casar com nota…" novo.
- [x] **Boleto impresso junto no PDF organizado** *(30/07/2026 — NO AR; SEM
  migration; API + Pages `--branch=main`, bundle `index-BQnzJD9I.js`)*: no
  "Baixar organizado" (`lote-pdf?ordenar=organizado`), o BOLETO de cada nota
  (`boleto_r2_key`, quando é PDF) entra LOGO ATRÁS dela — a pilha impressa sai
  "nota, boleto, nota, boleto…" pronta pra conferir e repassar. Só no modo
  ORGANIZADO (o "Baixar lote" normal continua só com as notas); boleto em
  imagem/corrompido é pulado sem derrubar o lote (helper `anexarPdfDoR2`,
  mesma tolerância de sempre). Tooltip do botão atualizado. Validado: tsc
  limpo, 19/19 suítes, e2e local (nota com boleto de 2 páginas: lote normal =
  1 página, organizado = 3 — DANFE + boleto atrás), seeds limpos, deploy
  API+Pages, health 200.
>>>>>>> 7b2b441
- [x] **🔴 INCIDENTE DO NOME LIXO → diesel entrando (causa eliminada)**
  *(10/08/2026 — NO AR; SEM migration; só API. Relato do Guilherme: "ta
  entrado um monte de nota de diesel, com nome estranho... encontre daonde
  vem, e elimine a causa")*:
  - **Causa raiz, provada:** o crédito da Anthropic ACABOU (2ª vez — o
    `teste-ia` devolveu "credit balance is too low"). O caminho
    `nota-pdf-email` caiu no regex de rede de segurança, que pega o texto ao
    redor do CNPJ — e gravou ENDEREÇO ("UZA, 0 - LOTE 76 BAIRRO/DISTRITO"),
    cabeçalho de DANFE ("iar da Nota Fiscal Eletrônica NOME / RAZÃO SOCIAL")
    e até o DESTINATÁRIO como `emitente_nome`. Como o filtro de posto decide
    pelo NOME, ficou cego → ~25 notas de posto (Rede Marajó ×5 unidades,
    Posto 7, etc.) entraram; 10+ na fila do gestor, 1 já autorizada. O defeito
    de projeto: decisão de negócio dependendo de campo de baixa confiança que
    depende de serviço externo pago.
  - **Conserto em 4 camadas independentes** (nenhuma depende da IA):
    1. **`nomeEmitenteConfiavel()`** (filtro-nfe.ts): peneira aplicada em TODA
       extração de nome do parser-pdf (inclusive no que a IA devolve) — rótulo
       de formulário, endereço, fragmento em minúscula, quase-só-número viram
       NULL. Nulo o sistema sabe tratar; nome errado não.
    2. **`textoIndicaPostoDeCombustivel()`**: detecta posto pelo TEXTO INTEIRO
       do PDF (marca de posto + produto de combustível), independente de
       nome/IA. ⚠️ SEM o veto `NAO_E_POSTO` — "TRANSPORTES" aparece em TODO
       documento (Barbieri é destinatária) e anularia a função (provado com os
       DANFEs reais); a proteção do "POSTO DE MOLAS" virou lookahead. A
       exceção de ESTOQUE fica no chamador: posto + valor > R$ 5.500 entra.
    3. **`ingestorPdfNota` sem nome confiável NÃO cria nota**: tenta o
       CADASTRO pelo CNPJ (que vem da chave, DV conferido) e, sem cadastro,
       devolve **'aguardando'** (≠ 'ignorada'). O contrato do parser ganhou
       `ia_falhou` na falha; o cron NÃO carimba `pdf_nao_e_nota` em
       'aguardando' — pane de IA nunca mais queima documento (a lição dos 81
       do classificador). Quando a IA voltar, a nota entra com o nome certo.
    4. **`descartar_importacao=1` nos 12 CNPJs de posto** conhecidos — nota
       deles nasce arquivada pra sempre, sem depender de leitura nenhuma.
       `criadorDeFatura` ganhou as mesmas travas (peneira + posto por texto).
  - **Produção limpa** (backup em JSON no scratchpad ANTES): nomes reais
    restaurados nas notas e nos cadastros contaminados (lidos dos PRÓPRIOS
    PDFs no R2 — Posto 7 Nova Granada, Marajó Uruaçu/Aparecida/Cuiabá/
    Brasilândia/Porangatu, Valdecir Oliva, Real Acessórios); 25 notas de posto
    → lixeira (recuperáveis) com breadcrumb
    `user_agent='limpeza-posto-2026-08-10'`. Verificado: 0 notas de posto
    vivas, 0 nomes lixo, 25 breadcrumbs.
  - **Validado:** 78/78 no testa-filtro-nfe (17 novos: os nomes lixo REAIS do
    banco + os textos REAIS dos DANFEs com "BARBIERI TRANSPORTES" dentro),
    22/22 suítes, tsc limpo; prova de reprodução com PDFs sintéticos
    (12/12: lixo não grava, nome bom preserva, `ia_falhou` só com chave
    configurada); detector testado contra os 6 PDFs reais baixados do R2.
    Deploy só da API, health/DB 200 (9 gestores).
  - ⚠️ **AÇÃO DO GUILHERME: recarregar o crédito da Anthropic** (Plans &
    Billing) — sem ele, NFS-e municipal/fatura por PDF fica acumulando como
    'aguardando' (nada se perde; entra sozinho quando voltar) e o
    classificador/resumo ficam parados. Vale avaliar auto-reload de crédito.
- [x] **FREIO DE CUSTO DA IA — "não quero mais a IA lendo todo doc do email"**
  *(10/08/2026 — NO AR; migration **0075** aplicada e registrada no remoto
  ANTES do deploy; API + Pages `--branch=main`, bundle `index-D-ny70eX.js`
  conferido no ar. Decisões do Guilherme: modo "só documento nosso, 1
  leitura, com teto"; resumo ✨ MANTIDO ligado)*. O inventário (agente
  Explore) mediu o desperdício: 1 email/PDF disparava até **4 chamadas** (o
  MESMO PDF em base64 pra IA 2×), toda FOTO custava 1 chamada de visão (90%
  é comprovante de chapa), toda nota criada custava 1 resumo, cron 03:00
  até ~80 chamadas/noite, sem teto nenhum. Corte estimado: **~80-90%**.
  - **Migration 0075:** tabela `ia_gastos` (dia BR × finalidade × pesada) —
    o contador. `lib/ia-orcamento.ts`: `registrarGastoIa` /
    `orcamentoIaDisponivel` / `gastoDeHoje`. **O teto vale SÓ pras chamadas
    PESADAS** (arquivo em base64); texto (resumo, categoria, XML) conta no
    painel mas não bloqueia. Fail-open: pane de banco nunca trava o funil.
  - **Configs novas:** `ia_teto_diario` (1-500, default 40) e
    `ia_email_automatica` (default true; **false = modo "só no clique"**,
    zero IA automática). PUT valida; GET devolve `ia_gasto_hoje`.
  - **MORREU o bloco de sombra ao vivo** (email-boletos.ts): era ele que lia
    toda foto e RE-lia todo PDF. Foto agora cai nos Descartados com 0 gasto.
    `classificarSombraLote` saiu do cron (a rota manual /classificar-sombra
    fica pra backfill). Auto-descarte/fatura por classificador só rodam no
    botão manual agora.
  - **`ingestorPdfNota` = regra primeiro, IA única e orçada:** passo 1 SEM
    chave (DANFE pela chave + rótulos, DANFSe nacional) — resolveu = nota
    com 0 IA (provado no e2e). Passo 2 só se: regra falhou/sem nome + texto
    + `ehPagadorBarbieri` + toggle ligado + orçamento — e aí **1 chamada
    máx.** (`analisarPdfFiscal` ganhou a opção `economico`: NFS-e usa direto
    a ferramenta ampla; DANFE que falha não re-tenta). Cache SHA-256
    (`analisarPdfComCache` movido pra `lib/analise-cache.ts`) agora cobre o
    email também — mesmo arquivo nunca paga 2× em 24h. Barrado por
    toggle/teto → **'aguardando'** (o cron re-tenta amanhã dentro do
    orçamento novo). Preview/cadastro da UI mantêm o modo cheio.
  - **Botão "Ler com IA"** (Sparkle) nas linhas pendentes/descartadas da
    área Boletos → `POST /api/emails/anexo/:hash/ler-ia`: PDF vai pelo
    ingestor com IA FORÇADA (ignora toggle e teto — clique humano); imagem
    vai pro classificador + auto-descarte/fatura. Gasto registrado igual.
  - **Painel em Configurações → Boletos por email:** "Hoje: X leituras de
    documento (teto Y) · Z chamadas de texto" + toggle + campo do teto.
    Texto desatualizado da seção ("só remetente da empresa") corrigido.
  - **CONSERTO no meio (peneira por candidato):** o e2e pegou que a peneira
    do nome (incidente 08/08) matava o fallback — `primeiroNomeEmpresa(depois)`
    devolvia "DESTINATARIO BARBIERI...", a peneira zerava e o
    `ultimoNomeEmpresa(antes)` (que tinha o nome CERTO) nunca rodava. Agora
    a peneira vale POR candidato (`[depois, antes].find(confiavel)`).
  - **Validado:** 23/23 suítes (`testa-orcamento` novo, 11 asserts com D1
    falso + fail-open), tsc API+web; **e2e local 15/15** (wrangler dev +
    rota email-teste, leituras/writes TUDO pela API — ⚠️ `wrangler d1
    execute --local` concorrente com o dev server dá ECONNRESET): PUT
    inválido 400×3, foto → 0 IA e Descartados, PDF por regra → nota com 0
    IA e nome certo, PDF que precisa de IA (chave falsa) → EXATAMENTE 1
    tentativa e pendente (não queimado), teto segura sem tentar, toggle OFF
    zero, botão força +1 mesmo com toggle off; **UI no navegador** (vite +
    sessão injetada): painel "Hoje: 12 leituras (teto 40) · 2 de texto"
    batendo com o e2e, botão Sparkle em todas as pendências, rede 200.
    `.dev.vars`/`.env.local` APAGADOS antes do build.
  - **Consequências aceitas (declaradas):** a Triagem da IA para de crescer
    sozinha (cresce pelo botão); primeira fatura de concessionária nova
    entra como classe 'nota' (ensinar `classe_padrao` 1× no fornecedor);
    foto de comprovante não é mais auto-descartada por IA (cai nos
    Descartados direto — mesmo destino, custo zero).
  - ⚠️ O crédito da Anthropic segue ZERADO — recarregar é ação do Guilherme;
    quando voltar, o gasto entra já freado e visível no painel.
- [x] **Área Boletos — FAIXA 1 dos consertos (a tela volta a dizer a verdade)**
  *(10/08/2026 — NO AR; SEM migration; API + Pages `--branch=main`, bundle
  `index-BKgKzXvR.js` conferido no ar. Base: ANALISE_BOLETOS_2026-08-10.md na
  raiz do repo principal — auditoria com 2 agentes + números de produção)*:
  - **🔴 C1 — 125 de 134 pendências INVISÍVEIS na tela**: o filtro da seção
    "Precisa de você" usava `classe_sugerida IN (...) AND confianca >= 85`
    sem COALESCE — com o freio de custo (10/08) todo anexo novo nasce com
    classe NULL, e em SQL `NOT (NULL)` EXCLUI a linha das DUAS seções
    (precisa E descartados). Corrigido com COALESCE em `routes/emails.ts`
    (NAO_E_BOLETO) e no mesmo padrão em `routes/notas.ts` (boleto solto no
    "Baixar organizado"). **Regra que fica: filtro SQL sobre coluna anulável
    SEMPRE com COALESCE** — a lógica de 3 valores esconde linha em silêncio.
  - **🔴 C4+C5 — sino cobrando fantasma** (157 avisos abertos pra 134
    pendências): `avisoPendente` não gravava payload e o arquivamento buscava
    `json_extract(payload,'$.hash')` (nunca casava = aviso eterno); os outros
    pontos arquivavam por `chave LIKE %email_id%` (resolver 1 boleto matava
    os avisos dos irmãos do mesmo email). Agora o aviso nasce com
    `payload:{hash}` e TODO arquivamento é cirúrgico por hash
    (`arquivarAvisoPendenteDoAnexo` substituiu o `...DoEmail`; ia-classificador
    idem). Provado no e2e: descartar o boleto A arquivou SÓ o aviso do A.
  - **🔴 C7 — anexo órfão travado**: `emails_recebidos` agora é gravado ANTES
    do laço de anexos (crash no meio não órfã mais ninguém; o fecho vira
    UPDATE) e o guard `carregarAnexo` virou LEFT JOIN (órfão legado responde
    às ações — provado no e2e: descartar anexo de email inexistente = 200).
  - **C9 (front)**: `isError` + "Tentar de novo" por seção (falha de rede não
    vira mais "nada esperando por você"); onError em TODAS as mutations;
    clamp de paginação (página presa no vazio volta sozinha); invalidations
    completas (['notas'], ['mesa'], ['nota', id] — casar boleto e abrir a
    nota mostrava cache velho sem o boleto); checkbox "bloquear fornecedor"
    reseta no cancelar.
  - **I1/I2 — a fila decide por urgência**: seção "precisa" ordena por
    VENCIMENTO (quem vence primeiro no topo; ilegível não vai mais pro fim),
    chip de vencimento colorido na linha, NOME do fornecedor (JOIN novo em
    fornecedores) ao lado do CNPJ, e o PLACAR que o servidor já mandava
    finalmente na tela (R$ parado esperando decisão + lidos/casados/
    pendentes + valores ilegíveis). Tipo `AreaBoletos` corrigido pra resposta
    REAL (declarava listas que o resumo não manda — a classe do incidente de
    tela branca de 30/07). Guarda `hasOwnProperty` no `?secao=` (500 por
    `?secao=constructor`). `reavaliarPendenciasAntigas` ganhou ORDER BY (não
    re-varre as mesmas 200 linhas) e `reprocessarOrfaos` grava notas_json +
    guarda de corrida + arquiva o aviso por hash.
  - **Produção**: avisos órfãos… (a poda dos 157 ficou ABSORVIDA pela
    limpeza de intrusos abaixo + o arquivamento por hash daqui pra frente;
    os avisos antigos sem payload não são arquivháveis por ação — vão sendo
    resolvidos/ignorados na tela). Validado: 23/23 suítes, tsc API+web, e2e
    local completo (seed + wrangler dev + curl: pendência com classe NULL
    aparece, ordenação por vencimento, nome do fornecedor, placar, descarte
    cirúrgico do aviso, órfão respondendo, email registrado antes do laço).
- [x] **🔴 INTRUSOS NA ÁREA DE NOTAS — 23 removidas + 5 cortes pela raiz**
  *(10/08/2026 — NO AR; SEM migration; API + Pages. Pedido do Guilherme:
  "vejo diversas coisas que não são do meu interesse — retire-as, entenda o
  porquê entraram e corte pela raiz")*. Todas entraram pelo caminho
  `nota-pdf-email` (PDF do boletos@ vira nota). Causas PROVADAS baixando os
  PDFs reais do R2 e rodando os detectores contra eles:
  - **O que entrou e por quê:**
    1. **8 notas de CARGA (JBS ×7 + Alimentos Estrela, R$ 673 mil no total,
       quase todas na fila de gestor, 1 já autorizada)**: no DANFE de carga a
       Barbieri está impressa no quadro TRANSPORTADOR — é exatamente isso que
       fazia o doc passar na trava "é nosso" (`ehPagadorBarbieri`). O caminho
       do XML barra pelo dest/CNPJ; o do PDF não tinha equivalente. E as que
       ganharam `classe='carga'` foram pra fila mesmo assim porque a JANELA
       DE ENVIO (cron 10 min) e as filas /p/ e /a/ não filtravam classe.
    2. **11 comprinhas de POSTO com nome "BARBIERI TRANSPORTES"/"ADA 1"**:
       IA sem crédito → o regex de emergência pegou o "DEST/REME: BARBIERI…"
       do canhoto como NOME DO EMITENTE — que passa em toda peneira (parece
       legítimo e tem "TRANSPORTES", o veto do filtro de posto). O detector
       de posto por texto também falhava: "DIESEL ORIGINAL IPIRANGA" não
       casava com os padrões antigos, e o posto W L VISANI/a Marajó de Belém
       (VAZ, OLIVEIRA & CRUZ) nem têm "posto" no nome.
    3. **1 GUIA DE ARRECADAÇÃO (GA/Banrisul, ICMS R$ 4.001,63)** virou
       "nota" na fila do gestor — a GA por extenso não estava na lista do
       `identificarGuiaTributo` (só GNRE/DARF/DAS/GPS/FGTS/DAE/GARE).
    4. **2 "RESUMOS DE EMBARQUES (Prévia)" da Allianz** viraram notas de
       R$ 12.872,63 SEM CNPJ nenhum de emitente — não havia exigência de
       CNPJ pra criar nota por PDF.
    5. **Nome-lixo repovoado pelo CADASTRO**: o fallback `nomeDoCadastro`
       devolvia nome contaminado (aprendido antes da peneira de 08/08) sem
       re-peneirar — a DR COMERCIO entrou com "…Município/CEP…" DEPOIS do
       deploy da peneira.
  - **Cortes pela raiz (5, todos com teste):**
    1. `nomeEmitenteConfiavel` rejeita BARBIERI/BLUE TRANSPORTES — a NOSSA
       empresa nunca é emitente de compra (filtro-nfe.ts).
    2. `textoIndicaPostoDeCombustivel` ampliado: produto por palavra solta
       (DIESEL/ARLA/GASOLINA/ETANOL — seguro porque a marca de posto é
       exigida JUNTO) + assinatura de bomba ("CÓD. ANP", nBico/nBomba/
       vEncIni) que pega posto sem "posto" no nome.
    3. **`pdfIndicaCargaTransportada` (novo)**: âncoras de texto — marcador
       de destinatário (DESTINATÁRIO/DEST/REME, inclusive "DE ST/REME" com
       espaço) SEM nós na janela de 320 chars + nosso CNPJ em outro lugar
       (transportador) + um TERCEIRO CNPJ válido (o cliente) = carga →
       'ignorada' (fica na área Boletos, recuperável). Na dúvida NÃO acusa.
       Só roda em NF-e (tem chave). Provado com os PDFs reais: JBS = carga;
       as 3 compras de posto e PSV/Codema = NÃO carga.
    4. `ingestorPdfNota` exige **CNPJ de emitente válido** (prévia/resumo
       nunca vira nota) + checa `identificarGuiaTributo` (2ª rede) + peneira
       no nome vindo do CADASTRO; `identificarGuiaTributo` ganhou "GUIA DE
       ARRECADAÇÃO" por extenso.
    5. **classe carga/guia NUNCA vai pra aprovador**: excluída da janela de
       envio (resgate + envio), das filas /p/ e /a/, e recusada no /responder
       das duas páginas (cinto pra página aberta antiga).
  - **Produção limpa** (backup completo em JSON no scratchpad ANTES;
    breadcrumbs `user_agent='limpeza-intrusos-2026-08-10'`): **23 notas →
    lixeira** (8 carga + 11 posto + 1 guia + 2 prévias + 1 carga JBS antiga
    já autorizada), **6 nomes de nota corrigidos** (Mariane ×4, DR Comercio
    ×2 — fornecedores REAIS, só o nome estava contaminado), **2 cadastros
    corrigidos** (DR Comercio; Posto Sol da Dutra que estava gravado como
    "BARBIERI TRANSPORTES S/A") e **4 CNPJs de posto com
    `descartar_importacao=1`** (Posto Sol da Dutra, Posto 44 Internacional,
    W L Visani, VAZ/Marajó Belém). Verificado depois: 0 carga viva, 0 posto
    vivo, 0 nome-lixo (os "16 restantes" eram COMUNICAÇÃO casando em
    `%Munic%` — falso alarme), 4 postos bloqueados. ⚠️ Achado de método: a
    "compra legítima" VAZ OLIVEIRA & CRUZ que minha triagem manual ia manter
    era a Rede Marajó de Belém vendendo arla — o detector novo pegou; máquina
    validada contra PDF real > olhômetro.
  - **Validado:** 90 verificações no testa-filtro-nfe (10 novas com os
    TEXTOS REAIS dos PDFs) + 86 no testa-boleto (2 da GA), 23/23 suítes, tsc
    API+web, prova com 8 PDFs intrusos (8/8 vereditos certos) + 3 compras
    legítimas (PSV/Codema/— nenhuma derrubada), deploy API + Pages, health/db
    200 (9 gestores).
- [x] **APROVADOR PADRÃO É ABSOLUTO no roteamento automático** *(10/08/2026 —
  NO AR; SEM migration; só API. Pedido do Guilherme: "o aprovador padrão nunca
  seja passado por cima da opinião do sistema")*. Auditoria dos pontos onde o
  sistema decide sozinho:
  - **Já estavam certos:** importação automática e /analisar usam a
    precedência fornecedor > filial > regra > UF (regra só preenche vazio);
    o aprendiz de padrões só preenche campo VAZIO (nunca sobrescreve escolha
    dele); POST /notas é humano (a regra só ROTULA o motivo, nunca troca o
    gestor); auto-aprovação não mexe em gestor; memorizar só aprende na 1ª.
  - **O furo (fechado):** padrão declarado apontando pra gestor DESATIVADO —
    `sugerirPorFornecedor` devolvia null e a cadeia caía em silêncio pra
    filial/regra/UF, substituindo a escolha dele. Agora `politicaDoFornecedor`
    expõe `destinatario_id` cru e a flag `padraoDeclaradoInativo` PARA a
    cadeia nos dois caminhos automáticos: a nota entra SEM aprovador (cai na
    triagem da Mesa; a janela de envio não a manda — exige gestor_id) e o
    /analisar avisa ("aprovador padrão DESATIVADO — o sistema não escolhe
    outro no lugar do seu padrão"). O linter de roteamento já acusava o
    cadastro (severidade alta) — as duas peças se completam.
  - **Continuam podendo mudar o destino (decisões DELE, não do sistema):**
    troca manual, override do lote, delegação temporária (config dele),
    devolução "não é minha" pelo aprovador.
  - **Validado:** tsc limpo, 23/23 suítes; **e2e local** (gestor inativo como
    padrão + fixture NF-e de SC): /analisar → gestor NULL + aviso (antes
    sugeria gestor-sul por UF), controle sem padrão → UF segue funcionando,
    importação via robô → nota 'recebida' com gestor_id NULL e motivo NULL.
    Deploy só da API, health/db 200. Produção hoje: 0 fornecedores com padrão
    apontando pra gestor inativo (a trava é preventiva).
- [ ] **Depois:** repositório GitHub + CI/CD (ainda não criado — só git
  local).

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
