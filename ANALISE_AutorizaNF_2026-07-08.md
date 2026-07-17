# Análise Técnica — AutorizaNF
### Code review + design review + revisão de arquitetura · 08/07/2026

> Auditoria de diagnóstico (nenhum arquivo de código foi alterado). Fonte da
> verdade: o **código**. Onde o código diverge do `ESPECIFICACAO.md`, a
> divergência está registrada. Comandos sugeridos estão em PowerShell.

---

## 1. Sumário executivo

O AutorizaNF é um sistema **bem construído para o estágio em que está**. A
engenharia de base é séria: TypeScript em modo `strict` nos dois apps e **zero
`any`** no código-fonte; todo SQL usa parâmetros vinculados (nenhuma
interpolação de valor); segredos ficam em `wrangler secret` (nada sensível
commitado); dinheiro é sempre inteiro em centavos; a trilha de auditoria é
imutável e as transições de status são atômicas (UPDATE condicionado ao
status). O parser da chave de 44 dígitos valida tamanho e dígito verificador, e
a chave **nunca** passa por IA — decisão correta. Há 7 suítes de teste (197
verificações) cobrindo parser, métricas, CNPJ, extenso e geração de PDF.

**Os 3 maiores riscos:**

1. **[CRÍTICO] O documento da nota vaza sem PIN.** A rota pública
   `GET /api/publico/:token/arquivo` serve o PDF da nota exigindo só o token —
   **não pede o PIN**. Para um gestor protegido por PIN, qualquer pessoa que
   receba o link (mensagem encaminhada, print, celular emprestado) abre o
   documento com emitente, valor e itens, driblando a 2ª camada de segurança.
2. **[IMPORTANTE] Migration de unicidade (0012) não aplicada em produção.** A
   proteção contra nota duplicada de NFS-e depende hoje só da checagem em
   código (há janela de corrida) porque a constraint no banco está pendente,
   travada por 4 duplicatas antigas que precisam ser limpas à mão.
3. **[IMPORTANTE] Nenhum teste automatizado no fluxo mais crítico.** Todo o
   caminho de token/PIN/aprovação (o coração do produto) e o roteamento por UF
   não têm teste — só os utilitários puros têm. Regressão aqui passa
   despercebida.

**Pronto para produção?** Para o uso interno atual (1 admin, poucos
autorizadores, volume baixo) **está utilizável e já está no ar**. Antes de
tratar como "definitivo" faltam: (a) fechar o furo do PIN no documento; (b)
aplicar a 0012; (c) rodar a validação e2e pela UI que ficou pendente em várias
etapas (upload real, fluxo do gestor no celular com PIN, avanço automático,
edição de placa); (d) uma bateria de teste manual dos gates 0–6. Nada disso é
reescrita — são ajustes pontuais e validação.

---

## 2. Findings por dimensão

### 2.1 Arquitetura & engenharia

**[IMPORTANTE] Migração pra WhatsApp Cloud API (Fase 2) não é tão localizada
quanto se pensa.** `apps/api/src/lib/notificacao.ts` isola bem a *montagem* da
mensagem, mas a interface exposta é `montarLinkWhatsApp*()` → devolve uma **URL
wa.me**, e quem "envia" é o **frontend** abrindo essa URL
(`DetalheNota.tsx:445` `window.open(resposta.wa_url)` e o `ModalResultado` em
`ListaNotas.tsx:121`). Na Cloud API o envio é server-side (POST autenticado à
Meta) e não devolve URL nenhuma. Ou seja: trocar de fase mexe em
`notificacao.ts` **e** no contrato da rota **e** no front. *Recomendação:*
quando for pra Fase 2, introduzir uma função `enviarNotificacao(nota, gestor)`
que hoje devolve `{ tipo: 'wa_link', url }` e amanhã devolve `{ tipo: 'enviado'
}` — o front trata os dois casos por um `switch`. Isolar o *efeito*, não só o
texto.

**[MELHORIA] `GET /api/notas` não tem paginação** (`routes/notas.ts:1404`) —
traz todas as notas com `ORDER BY criada_em DESC`. Com uso interno e volume
baixo é ok hoje; vira problema de latência/payload quando passar de alguns
milhares de linhas. Deixar mapeado.

**[OK] Multi-tenancy:** o sistema é **single-tenant por decisão de projeto**
(seção 1 do `ESPECIFICACAO.md`: "Não é multi-tenant"). Não existe `tenant_id` e
está correto que não exista — o prompt genérico de auditoria supunha
multi-tenant, mas aqui seria over-engineering. Nenhuma ação.

**[OK] Estrutura do monorepo** (`apps/api` + `apps/web`) está limpa: o parser
fiscal, placa, CEP e CNPJ são autocontidos; as rotas Hono são finas e delegam
pras libs; os middlewares estão certos (auth só nas rotas admin, público
aberto). Handlers de Worker não estouram limites (o enriquecimento por IA roda
em `ctx.waitUntil`, fora do caminho da resposta).

**[MELHORIA] `routes/notas.ts` tem 2.466 linhas.** É o arquivo que concentra
análise, cadastro, listagem, fila, SLA, edição, exclusão, envio e download.
Funciona e está legível, mas está ficando grande demais pra um arquivo só —
candidato natural a quebrar (ex.: `notas-cadastro.ts`, `notas-envio.ts`,
`notas-arquivos.ts`).

### 2.2 Segurança

**[CRÍTICO] Documento da nota exposto sem PIN.**
`apps/api/src/routes/publico.ts:680` — `GET /:token/arquivo`:

```ts
publicoRouter.get('/:token/arquivo', async (c) => {
  const linha = await resolverToken(c.env, c.req.param('token'))
  if (!linha || situacaoDoToken(linha.token_status) !== 'ativa') { ... }
  const notaId = c.req.query('nota') ?? linha.nota_id
  // ...valida só que a nota é do gestor do token — NÃO chama validarPinComBloqueio
```

Todas as outras rotas públicas (`/fila`, `/responder`, `/placa`, `/audio`)
chamam `validarPinComBloqueio`. Esta **não**. Resultado: para um gestor com PIN,
quem tiver o link mas não o PIN ainda consegue baixar o PDF da nota do link
(via `?nota=` omitido, cai no `linha.nota_id`). O boleto continua protegido (a
rota só serve `arquivo_r2_key`), mas o documento fiscal com emitente/valor/itens
vaza — que é justamente o que o PIN deveria proteger. *Recomendação:* adicionar
a checagem de PIN antes de servir o arquivo. Como é um GET (o PIN não trafega
fácil em querystring), o caminho limpo é transformar em POST com `{ pin }` no
corpo, ou emitir um token de acesso curto ao arquivo depois do PIN validado na
`/fila`.

**[IMPORTANTE] Lockout de PIN é um vetor de negação de serviço.**
`lib/bloqueio.ts` bloqueia por **gestor** (`pin:<gestor_id>`) após 5 erros → 15
min. A intenção (impedir brute force paralelo por vários links) é boa, mas o
efeito colateral é: **qualquer um com um link válido derruba o PIN do gestor
por 15 min** errando 5 vezes de propósito, repetidamente. Num sistema onde o
link chega por WhatsApp e pode ser encaminhado, isso é explorável. *Trade-off
conhecido de segurança:* bloquear por gestor protege contra brute force mas
abre DoS; bloquear por IP protege contra DoS mas o atacante troca de IP.
*Recomendação:* combinar — contador por gestor **e** por IP, e/ou um teto mais
alto no bloqueio por gestor com backoff crescente em vez de trava dura.

**[IMPORTANTE] Brute force de PIN de 4 dígitos é viável no longo prazo.** PIN de
4–6 dígitos, HMAC-SHA256 com `SESSION_SECRET`. Com 5 tentativas / 15 min ≈ 480
tentativas/dia; um PIN de 4 dígitos (10.000 combinações) cai em ~20 dias de
tentativa contínua a partir de **um único link válido**. Aceitável para o
público (gestores de manutenção), mas considerar exigir 6 dígitos para
autorizadores de maior valor, ou expiração/rotação do PIN.

**[MELHORIA] PIN sem salt por gestor.** O PIN é `HMAC(pin, SESSION_SECRET)` sem
sal individual (`routes/gestores.ts:104`). Dois gestores com o mesmo PIN geram o
mesmo hash — visível num vazamento de banco. Baixo risco (precisa vazar banco +
o secret), mas um salt por linha fecharia isso.

**[MELHORIA] `GET /api/health/db` vaza mensagem de erro do banco.**
`index.ts:74` devolve `erro.message` cru numa rota pública. Serve pra debug mas
expõe detalhe interno; devolver um genérico e logar o detalhe no console.

**[MELHORIA] XML sem blindagem explícita contra expansão de entidades.**
`parser-fiscal.ts` usa `fast-xml-parser` sem desligar `processEntities`. O
parser não resolve DTD externo (não há XXE clássico), mas entidades internas
aninhadas ("billion laughs") podem inflar memória. Risco baixo (upload é
**admin autenticado**, e há limite de 10 MB), mas passar `processEntities:
false` é grátis e fecha o vetor.

**[OK] Magic link:** token de 256 bits com `crypto.getRandomValues`, no banco só
o HMAC (`lib/tokens.ts`), comparação por hash, expiração de 7 dias, reenvio
invalida anteriores. Sólido. **Divergência com a spec:** a seção 7.1 pede
**uso único do token**; o código mudou pra "token dá acesso à fila enquanto
ativo; uso único é por NOTA" (`publico.ts:339`). É uma decisão de produto
consciente e documentada no CLAUDE.md — registrar como divergência intencional,
não como bug.

**[OK]** Rotas admin protegidas por sessão Bearer (hash no banco, 30 dias);
rota pública fora do middleware; CORS restrito às origens conhecidas + previews
do Pages; rate limit em memória + bloqueio persistido; parsing da chave valida
DV; upload valida tipo e tamanho (10 MB). Tudo conforme a seção 11.

### 2.3 Banco de dados & tabelas

**[IMPORTANTE] Constraint de unicidade de NFS-e (0012) pendente em produção.**
`migrations/0012_unicidade_nota.sql` cria o índice UNIQUE parcial
(`emitente_cnpj, numero, COALESCE(serie,'')`) que é a **garantia real** contra
duplicata de nota sem chave. Enquanto não for aplicada, a defesa é só a
checagem em código (`buscarDuplicata`), que tem janela de corrida entre o SELECT
e o INSERT. Está travada por 4 pares duplicados antigos (METAORA 20643; THERMO
DALLA 41/43/44). *Ação:* excluir um lado de cada par pela tela da nota e rodar:

```powershell
cd C:\Users\Usuario\Downloads\autorizanf\apps\api
.\scripts\migrar.ps1
```

**[IMPORTANTE] Duplicata de NFS-e sem número não é detectada.**
`buscarDuplicata` (`notas.ts:521`) exige CNPJ **e** número para afirmar
duplicata sem chave. NFS-e digitada à mão sem número passa batida — dá pra
cadastrar a mesma nota duas vezes. O índice 0012 também não pega (tem
`numero IS NOT NULL` no `WHERE`). Aceitável se número for sempre preenchido, mas
vale um aviso na UI quando o número está vazio.

**[MELHORIA] Integridade referencial parcial.** Há FKs de verdade
(`notas.gestor_id → gestores`, `tokens.nota_id → notas`,
`guia_notas → guias/notas`), o que é bom. Mas `eventos_auditoria.nota_id` é
FK anulável e a exclusão de nota usa `nota_id NULL` no breadcrumb — correto. O
ponto de atenção é o D1: ele valida FK **no fim do lote**, então a ordem dos
DELETEs importa (o código já cuida disso em `notas.ts:1960`, com comentário).
Nada quebrado; só frágil a quem editar sem entender a ordem.

**[MELHORIA] `snapshot_hash` calculado mas nunca reconferido.** O SHA-256 do
original é gravado (prova de auditoria, ótimo), mas não existe rota que rebaixe
o arquivo do R2 e confira o hash. A "prova" hoje é confiar que o R2 é
write-once. Uma rota `GET /:id/snapshot/verificar` que recalcula e compara
fecharia o ciclo probatório.

**[OK]** Schema normalizado, enums via CHECK, tipos coerentes, índices nos
campos de filtro/ordenação (`status`, `chave_acesso`, `boleto_vencimento`,
`emitente_cnpj`, `tokens.token_hash`). Migrations numeradas, idempotentes onde
precisa (`INSERT OR IGNORE`, `CREATE TABLE IF NOT EXISTS`), com tabela de
controle `_migrations`. Máquina de estados da nota consistente e transições
protegidas por `WHERE status=...`. Campos de auditoria completos (quem/quando/
IP/user-agent). Dá pra reconstruir o histórico de uma nota.

### 2.4 Interface & UX

**[OK] Fluxo do gestor no celular está bem pensado.** `PaginaGestor.tsx`: uma
nota por tela, teclado numérico próprio (≥64px, não abre o teclado nativo),
botões Autorizar/Recusar ≥64px, feedback em tela cheia + avanço automático,
distinção entre "link inválido" (404) e "sem conexão" (com botão Tentar de
novo). Para o público-alvo (gestores mais velhos, só celular), é adequado:
poucos toques até aprovar.

**[MELHORIA] Contraste de texto secundário abaixo do mínimo de acessibilidade.**
O sistema usa `text-gray-400` (#a8b0bd) para rótulos e legendas em vários
lugares (labels de `dl`, textos de ajuda). Sobre branco isso dá ~2,3:1, abaixo
do 4.5:1 do WCAG AA para texto pequeno. Afeta justamente o público que enxerga
menos. *Recomendação:* subir esses rótulos para `text-gray-500`/`600`.

**[MELHORIA] Auto-avanço de 1,4s pode ser curto.** `PaginaGestor.tsx:973` — o
`CartaoResultado` aparece por 1400ms e a fila avança sozinha. Para quem tem
pouca intimidade com tech, pode dar a sensação de "sumiu antes de eu ler". Não é
bug; considerar 2s ou um "próxima →" opcional.

**[OK] Fluxo de estoque (Thales/Vinicius) adequado.** Quando `pede_estoque`, cada
item ganha um campo de código grande, fonte mono, `maxLength=40`, todos
opcionais. É exatamente o "escrever o código do item na mão" digitalizado.

**[OK]** Feedback visual consistente (Sonner toasts com desfazer embutido na
fila a pagar, skeletons, estados vazios com CTA, loading spinners). React Query
com `placeholderData` dá revisita instantânea sem flash de skeleton.

### 2.5 Design gráfico & editorial

**[MELHORIA] O design system existe mas é contornado.** `index.css` define
tokens (`@theme`), `.card`, `.btn-*`, `.campo`, `.skeleton` — um sistema de
verdade. Mas boa parte das telas **não usa** e repete o estilo inline:
`rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)]` aparece dezenas
de vezes (ListaNotas, DetalheNota, FilaPagar, NovaNota…), enquanto `.card` é
`border-radius: 22px` com outra sombra. Ou seja: **dois "cards" ligeiramente
diferentes convivendo**. Idem `inputClasses` (string duplicada em NovaNota,
Configuracoes, DetalheNota) vs a classe `.campo`. *Recomendação:* padronizar
tudo em `.card`/`.campo` — some a duplicação e o visual fica coerente de uma vez.

**[MELHORIA] Microcopy boa, com um resíduo de jargão.** O tom geral é claro e
amigável ("Abra o link e responda às notas pendentes"). Restam termos fiscais na
tela do gestor — "Natureza da operação", "NFS-e/CT-e/NF-e", "UF do emitente" —
que o público mais velho pode não decodificar. São necessários, mas um rótulo
mais humano ("Tipo de nota", "Estado") ajudaria. Baixa prioridade.

**[OK]** Identidade Blue consistente (paleta remapeada no `@theme`, fontes Plus
Jakarta + Inter, curva iOS, press tátil). Hierarquia visual boa: na tela do
gestor o valor e os botões dominam; o resumo da IA fica em destaque no topo.

### 2.6 Layout

**[MELHORIA] Larguras máximas desalinhadas.** O header usa `max-w-6xl`
(`Layout.tsx:113`) e o `main` usa `max-w-5xl` (`Layout.tsx:251`). Em telas
largas a navegação "vaza" para além da coluna de conteúdo. Cosmético;
uniformizar.

**[OK]** Cabeçalho responsivo correto (barra completa no `lg+`, hambúrguer + sino
+ "＋" no mobile), mobile-first na página do gestor, grid e densidade adequados.

### 2.7 Visualizações & apresentação de dados

**[MELHORIA] Listas sem paginação nem busca do lado servidor.** ListaNotas
filtra/busca no backend (bom) mas sem paginação; Fornecedores e Avisos carregam
tudo e filtram no cliente. Ok pro volume atual, custa quando crescer.

**[OK]** O score de fornecedor (D2) e o SLA (D1) estão bem apresentados — não são
"tabela crua": chip colorido por faixa que expande o detalhamento das
penalidades, cards de gestor com destaque para quem passa de 48h, tiles de
resumo. A comparação lado a lado dos avisos (destaque âmbar no que difere) é uma
boa visualização. Edição inline com validação (placa, dados da nota) previne
erro antes do envio.

### 2.8 Qualidade de código & transversal

**[IMPORTANTE] Zero teste no fluxo crítico.** As 7 suítes cobrem funções puras
(parser, placa via parser, CNPJ, SLA, score, extenso, PDF). **Não há teste** de:
resolução de token, validação de PIN + bloqueio, transição atômica de status na
aprovação, roteamento por UF (`sugerirGestor`/`sugerirPorFornecedor`), dedupe.
São exatamente os caminhos onde um bug é silencioso e caro. *Recomendação:* pelo
menos testes de integração da `publico.ts` (link válido → PIN errado 401 → PIN
certo → autorizar → reautorizar 409) e do roteamento.

**[MELHORIA] Duplicação de lógica entre arquivos.** `rotuloDestinatario` está
definido em 3 telas (NovaNota, Fornecedores, ImportarLote), o array das 27 `UFS`
em 4 lugares (NovaNota, DetalheNota, Configuracoes, gestores.ts), `inputClasses`
em 3, formatadores de dinheiro/CNPJ locais em `notas.ts` (`fmtReaisAviso`,
`fmtCnpjAviso`) que já existem em `lib/formato.ts`. Extrair pra um módulo
compartilhado (`web/src/lib/constantes.ts`).

**[MELHORIA] Reenvio de nota recusada deixa `motivo_recusa`/`respondida_em`
obsoletos.** `enviar-whatsapp` (`notas.ts:2019`) e `enviar-lote` levam a nota de
`recusada` → `enviada_gestor` sem limpar o `motivo_recusa`/`respondida_em`
antigos. Entre o reenvio e a nova resposta, a nota fica "aguardando" mas ainda
carrega o motivo da recusa anterior (some quando o gestor responde de novo, que
regrava os campos). Cosmético, mas pode confundir num relatório. Limpar no
reenvio.

**[OK]** TypeScript `strict` nos dois apps, **nenhum `any`** no src, nenhum
`TODO`/`FIXME` pendente, `catch` nunca engole erro em silêncio (sempre loga com
`console.error` e comentário do porquê), nomeação em pt-BR consistente e
legível. Tratamento de erro centralizado (front: `MutationCache` → toast; API:
`app.onError` → JSON genérico). Alinhamento geral com o `ESPECIFICACAO.md` é
alto; as poucas divergências (token uso único, status `autorizada_com_ressalva`
virou coluna `ressalva`) estão documentadas.

---

## 3. Top 10 prioridades (esforço × impacto)

| # | Item | Severidade | Esforço |
|---|------|-----------|---------|
| 1 | Fechar o vazamento do documento sem PIN (`publico.ts` `/arquivo`) | CRÍTICO | Médio |
| 2 | Aplicar a migration 0012 (limpar 4 duplicatas + `migrar.ps1`) | IMPORTANTE | Baixo |
| 3 | Validação e2e pela UI que ficou pendente (upload real, fluxo do gestor com PIN no celular, avanço automático, edição de placa) | IMPORTANTE | Médio |
| 4 | Teste de integração do fluxo token/PIN/aprovação | IMPORTANTE | Médio |
| 5 | Mitigar DoS do lockout de PIN (bloqueio por gestor **e** IP) | IMPORTANTE | Baixo |
| 6 | Detectar/avisar duplicata de NFS-e sem número | IMPORTANTE | Baixo |
| 7 | Repositório GitHub + CI/CD (hoje só git local) | IMPORTANTE | Médio |
| 8 | Padronizar `.card`/`.campo` e matar a duplicação de estilo inline | MELHORIA | Médio |
| 9 | `processEntities: false` no parser XML | MELHORIA | Trivial |
| 10 | Extrair constantes duplicadas (UFS, rotuloDestinatario, inputClasses) | MELHORIA | Baixo |

---

## 4. Quick wins (< 30 min cada)

- **`processEntities: false`** no `XMLParser` de `parser-fiscal.ts:166` — fecha o
  vetor de expansão de entidade.
- **`GET /api/health/db`**: trocar `erro.message` por mensagem genérica
  (`index.ts:74`), logando o detalhe no console.
- **Contraste**: `text-gray-400` → `text-gray-500` nos rótulos secundários.
- **Larguras**: header `max-w-6xl` → `max-w-5xl` (ou o inverso) pra alinhar com o
  `main` (`Layout.tsx`).
- **Limpar `motivo_recusa`/`respondida_em`** no reenvio (`notas.ts:2087` e o
  UPDATE do lote): adicionar `motivo_recusa = NULL, respondida_em = NULL`.
- **Aviso de número vazio** no cadastro de NFS-e (front) quando o campo número
  fica em branco — reduz duplicata silenciosa.
- **Aplicar a 0012** (depois de limpar as duplicatas):
  `cd C:\Users\Usuario\Downloads\autorizanf\apps\api ; .\scripts\migrar.ps1`

---

## 5. Nota final

O que mais chama atenção pra quem vai herdar o sistema: **a disciplina de
engenharia é real e consistente** (strict, bind, centavos, hash, auditoria,
migrations controladas), e os comentários no código explicam o *porquê* das
decisões — inclusive dos trade-offs (ex.: por que o bloqueio de PIN é por
gestor, por que a limpeza de tokens é conservadora por causa do SLA). Isso torna
o sistema **manutenível**. Os problemas encontrados são pontuais e localizados,
não estruturais. O item #1 (documento sem PIN) é o único que eu não deixaria ir
pra um uso mais amplo sem corrigir; o resto é dívida gerenciável.

---

## 6. ADENDO — Verificação adversarial + correções (08/07/2026, mesma noite)

Cada achado acima foi verificado de forma independente contra o código (um
revisor cético por achado) e o banco de produção foi inspecionado ao vivo.
Resultado: **nenhum achado foi refutado nos fatos**, mas a régua de gravidade
precisou de ajustes, e a verificação encontrou **problemas que esta análise
não viu — dois deles mais sérios que quase tudo aqui**.

### 6.1 Ajustes de gravidade nos achados originais

- **#1 (documento sem PIN):** real, mas **médio/alto, não crítico** — a rota
  serve só o documento fiscal (nunca o boleto, coluna separada), é somente
  leitura e exige o link de 256 bits.
- **XML "billion laughs" (2.2):** **quase não procede** — testado na prática, o
  `fast-xml-parser` 5.9.3 não expande entidades aninhadas e impõe limites
  internos. `processEntities: false` vira só cinto extra.
- **Brute force do PIN (2.2):** superestimado — o link expira em 7 dias, então
  "um único link" dá ~3.360 tentativas (34% do espaço de 4 dígitos), não os ~20
  dias contínuos descritos.
- **Contraste (2.4):** pior que o citado — #a8b0bd sobre branco é ~2,18:1, e o
  pior uso é justamente nos rótulos da página do gestor.
- **Duplicação (2.8):** `fmtReaisAviso`/`fmtCnpjAviso` NÃO duplicam
  `lib/formato.ts` (que é do frontend e usa Intl) — a cópia sem Intl na API é
  deliberada e comentada. Os outros 3 itens conferem.

### 6.2 O que a análise NÃO viu (achados novos, verificados)

1. **[ERA O MAIS GRAVE] Envio ao gestor não era transição atômica** —
   `enviar-whatsapp`/`enviar-lote` faziam `UPDATE ... WHERE id = ?` SEM guarda
   de status, contradizendo o "ponto forte" elogiado na seção 1. Corrida real:
   o gestor autoriza pelo link enquanto o admin reenvia → o reenvio revertia a
   nota autorizada pra fila e o pagamento sumia da /a-pagar.
2. **Editar o destinatário (PUT) não reemitia o token** — o link do gestor A
   passava a abrir a fila inteira do gestor B (e sem PIN, decidir por ele).
3. **Token 'consumido' legado + vencido continuava ativo** — `situacaoDoToken`
   mapeava 'consumido' pra 'ativa' e a expiração só era reavaliada em 'ativo';
   furava uso único E validade. Produção tinha 1 token nesse estado.
4. **Guia de pagamento × exclusão de nota:** nota não-autorizada dentro de guia
   pode ser excluída → `valor_total` e PDF da guia ficam inconsistentes. O
   comentário do DELETE ("nota em guia é sempre autorizada") é FALSO — e a
   seção 2.3 desta análise o citou como prova de correção.
5. **Gestor SEM PIN (caso padrão) fica em spinner eterno** se o carregamento da
   fila falhar — o "Tentar de novo" elogiado na 2.4 só cobre a validação do
   link. E nenhuma requisição tem timeout ("Entendendo o áudio…"/"Enviando…"
   podem travar sem saída).
6. Menores: DV de chave inválido só gera aviso (PDF com chave desalinhada
   persiste CNPJ/UF/número errados e alimenta fornecedor/dedupe); a regra ±5%
   do C3 e a do score divergem na borda (janela vs. razão); upload público de
   áudio sem allowlist de MIME/nosniff, sem teto (Whisper pago + R2 sem
   limpeza); arquivos órfãos no R2 quando o cadastro falha por erro não-UNIQUE;
   atritos de UX no PIN (não limpa após erro, sempre 6 bolinhas, alvos <44px).

### 6.3 Estado do banco de produção (verificado ao vivo)

16 notas, **15 sem chave de acesso** → o dedupe "sem chave" é o caminho
principal, não borda (a 0012 importa mais do que parecia). Já existe **1 NFS-e
sem número** (o buraco do item 2.3 é real hoje). As 4 duplicatas conferem; em
cada par há um lado não-autorizado, excluível pela tela.

### 6.4 Correções aplicadas (no ar em 08/07/2026)

Os itens **1, 2 e 3 da seção 6.2** + o **#1 desta análise** foram corrigidos,
revisados adversarialmente (2 rodadas — a 2ª pegou e corrigiu 2 defeitos da 1ª
versão), testados e2e localmente e deployados. Na mesma noite, uma **rodada 2**
corrigiu também: o item 5 da seção 6.2 (spinner eterno + timeout nas
requisições públicas + PIN que não limpava), o item 4 (exclusão de nota em guia
ativa agora é bloqueada com mensagem clara) e os quick wins da seção 4
(health/db genérico, contraste `gray-400`→`gray-500` em todas as telas,
larguras do header alinhadas). E, com autorização do
Guilherme, as **4 duplicatas foram limpas em produção e a migration 0012
aplicada** — o índice UNIQUE está ativo e a fila de migrations zerou (15/15).
Detalhes no CLAUDE.md (entradas "Correções de segurança/integridade da
auditoria de 08/07", "rodada 2" e "Duplicatas limpas + 0012"). Backlog
restante: DV de chave como bloqueio, áudio público (MIME/nosniff/teto),
divergência ±5% C3×score, itens de arquitetura (paginação, quebra do notas.ts,
testes de integração do fluxo público) — e os itens #3/#4 do top 10 (validação
e2e pela UI e testes de integração), que continuam com o Guilherme.
