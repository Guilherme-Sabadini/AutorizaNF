# AutorizaNF — Estado do Projeto
### Ponto de salvamento · 04/07/2026 (Etapas 1, 2 e 3 concluídas e no ar)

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
- [ ] **Etapa 4 — Acabamento:** tela de configuração de gestores, proteção
  admin (senha + cookie), polimento visual, revisão de segurança (seção 11
  da especificação).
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
