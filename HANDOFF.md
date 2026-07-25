# HANDOFF — como trabalhar no AutorizaNF com o Guilherme

> **Para o Claude que está lendo isto:** este documento existe pra você começar
> já sabendo o que outra sessão levou semanas pra aprender. Leia inteiro antes
> de tocar em qualquer arquivo. Ele vale mais que o `CLAUDE.md` da raiz, que
> está **desatualizado** (parou em 07/2026 e não registra a área Custo, Veículos,
> Itens canônicos, post-its nem o batch de Etapas 0–9).
>
> Última atualização: **25/07/2026**.
>
> **25/07 mudou MUITO o sistema — leia também `PLANO_MESA_2026-07.md`** (raiz),
> que registra a análise crítica com evidência e as 4 trilhas EXECUTADAS no
> mesmo dia: a MESA virou a tela inicial (4 blocos por urgência + botão Cobrar
> com prazo de 48h), menu enxuto (Gestão ▾ + abas Todas/Autorizados/Lixeira),
> vencimento do XML entra sozinho (+ backfill: 114 preenchidos), filiais reais
> no filtro, precedência única (fornecedor > filial > regra > UF),
> auto-aprovação também na importação (kill switch OFF), sugestões de aprovador
> padrão pelo histórico (48 na 1ª rodada), alarmes de ingestão (robô mudo/656/
> fila, via heartbeat POST /api/importar/rodada), livro-razão de NSU
> (POST /nsus; 13.783 backfilled; 26 buracos reais achados nas filiais
> 0694/0260/0856), resumo semanal do posto (D-3), recorrente sem nota (dia 25+),
> calcularPlacaAusente único, passe renovável + página amigável. Migrations até
> a **0054**. Pendências e decisões em aberto: ver o plano (D1 parcial,
> re-pedido de NSU via SOAP, C6 Meta/WhatsApp, gates de teste do Guilherme).
> Quirk novo: o deploy.ps1 vem crashando com exit 255 DEPOIS dos testes (todos
> passam) — publique manual: build + grep localhost + wrangler deploy + pages
> deploy.

---

## 1. Quem é o Guilherme e como ele trabalha

Ele é o gestor da **Barbieri Transportes** (transportadora, ~418 veículos entre
cavalos e carretas, regiões norte/sul do Brasil) e da **Blue Transportes**.
**Não é programador.** Trabalha exclusivamente no **Windows com PowerShell**.

### Regras de convivência (não são preferências, são requisitos)

1. **Português do Brasil, informal e simples.** Sem jargão. "O banco fica nos
   EUA, então cada consulta é uma viagem de ida e volta" > "latência de RTT".
2. **Comandos sempre em PowerShell.** Nunca `&&`, nunca `export`, nunca
   sintaxe bash. Se precisar que ELE rode algo, dê o comando pronto pra colar.
3. **Diagnostique antes de mexer.** Ele não tolera (com razão) tentativa e erro
   em cima de código que funciona. Achar a causa raiz e explicá-la vale mais que
   entregar rápido. Quando ele diz "deu erro", a resposta certa é ir ler o
   código e o DADO REAL, não chutar uma correção.
4. **Arquivo completo, não diff**, quando for exibir código pra ele.
5. **Nunca edite um arquivo sem ler o conteúdo atual antes.**
6. **Incremental e testável.** Uma fatia por vez, dizendo como testar.
7. **Ele testa pela interface; você testa por baixo.** Rode a API local de
   verdade (`wrangler dev` + `curl`/PowerShell) e prove o que você afirma. Não
   diga "deve funcionar".
8. **Seja honesto sobre o que não verificou.** Ele confia mais quando você diz
   "não consegui testar no navegador" do que quando você promete demais.

### Como ele decide

- Ele muda de ideia com dado na mão, e isso é bom: mostre o número real de
  produção e ele decide. Vários rumos do projeto viraram assim.
- Ele **rejeita telas que não geram ação**. Já recusou "painel de placas fora
  da frota" e "curva ABC" com o argumento "isso o Power BI já faz". O que ele
  valoriza: o sistema apontar algo **no momento da decisão**, item a item.
- Quando ele diz "faz tudo de uma vez", é literal: construa tudo e publique,
  sem parar pra pedir aval a cada passo.

---

## 2. O que é o sistema

**AutorizaNF** — sistema interno de autorização de notas fiscais. O gestor
regional recebe um link no WhatsApp (sem login), confere a nota no celular e
autoriza ou recusa. Em volta disso cresceram: fila do estoque, contas a pagar,
guias de pagamento, cadastro de frota, e o módulo de controle de custo ("O Olho").

- **Pasta:** `C:\Users\Usuario\Downloads\autorizanf`
- **Stack:** React + Vite + TypeScript + Tailwind v4 (`apps/web`) · Hono em
  Cloudflare Workers (`apps/api`) · D1 (SQLite) + Drizzle · R2 · Wrangler
- **API:** https://autorizanf-api.guilhermesabadiniii.workers.dev
- **Site:** https://autorizanf.pages.dev
- **Conta Cloudflare:** guilhermesabadiniii@gmail.com

### Projetos irmãos (pastas separadas, alimentam o AutorizaNF)

| Projeto | O que faz | Estado |
|---|---|---|
| `C:\Users\Usuario\NFe-Downloader` | Baixa NF-e recebidas via `NFeDistribuicaoDFe` (SOAP + mTLS), a cada 2h, e empurra pra `/api/importar` | funcionando |
| `C:\Users\Usuario\NFSe-Downloader` | Baixa NFS-e recebidas via ADN nacional, de hora em hora, + o PDF oficial (DANFSe) | funcionando |

Regra crítica do NFe-Downloader: o robô só pode dar **Ciência da Operação
(evento 210210)**. Confirmação/Desconhecimento/Operação-não-realizada são
decisões fiscais irreversíveis e ficam para humano. E respeite o `ultNSU`: o
Ambiente Nacional bloqueia por 1h com rejeição **656 (Consumo Indevido)**.

---

## 3. Regras de negócio que NÃO podem ser violadas

1. **`notas.valor` é sempre o valor LÍQUIDO** (o que se paga). `valor_bruto` só
   é preenchido quando há retenção e é MAIOR que o líquido. **O gestor nunca vê
   o bruto** — é conferência do admin.
2. **Dinheiro sempre em centavos** (inteiro). Nunca float pra dinheiro guardado.
3. **IA nunca decide valor sozinha.** A escada é: regra por rótulo/estrutura →
   IA como reforço → se a IA não tem certeza, marcar pra revisão. A **chave de
   acesso da NF-e/CT-e nunca passa por IA** (é regra fixa + dígito verificador).
4. **O sistema aponta, não decide.** Todo o módulo de custo ("O Olho") só
   enxerga e explica. Nada bloqueia pagamento, nada compra, nada cadastra
   sozinho. Auto-aprovação existe mas nasce DESLIGADA e tem 5 freios.
5. **Nunca afirmar em cima de dinheiro sem certeza.** Se o histórico é raso
   (< 3 compras), não acusa. Se a unidade difere (litro × peça), não compara. Se
   o preço é artefato de escala (10×/100× por quantidade lida errada), descarta
   da conta — mas MOSTRA que descartou.
6. **Nota descartada não conta no custo** (nem no preço médio, nem no gasto).
7. **Nota que entra pela porta automática** (`importar.ts`) precisa passar em:
   ser NF-e de **saída** (`tpNF=1`), termos nós como **destinatário** (não só
   transportador), não ser combustível de posto abaixo do limite (diesel
   R$ 5.500 / arla R$ 1.000), e não ser emitida pela própria empresa.
8. **Produção está EM USO REAL desde 10/07/2026.** Dado de produção não é
   descartável. Nunca semear volume de teste no remoto; qualquer limpeza só com
   autorização explícita e backup antes.

---

## 4. Como publicar (a ordem importa e já quebrou produção)

```powershell
# 1. SEMPRE as migrations pendentes no banco remoto ANTES do deploy
cd C:\Users\Usuario\Downloads\autorizanf\apps\api
.\scripts\migrar.ps1

# 2. Confirme que registrou (o script já quebrou no meio e não registrou)
npx wrangler d1 execute autorizanf-db --remote --command "SELECT nome FROM _migrations ORDER BY nome DESC LIMIT 3"

# 3. Só então publique (o script tem trava de segurança)
cd C:\Users\Usuario\Downloads\autorizanf
.\deploy.ps1            # tudo
.\deploy.ps1 -Api       # só a API
.\deploy.ps1 -Web       # só o site
.\deploy.ps1 -Validar   # checa tudo sem publicar
```

O `deploy.ps1` guarda o `.env.local` de lado, roda typecheck + as 16 suítes de
teste, builda o site, confere que o bundle não tem `localhost` e só então sobe.

### Quirks do ambiente (todos já morderam)

- **`exit 255` do node/libuv no Windows:** o `deploy.ps1` e o `migrar.ps1` às
  vezes estouram um crash cosmético DEPOIS de já terem feito o trabalho. Confira
  o estado real antes de reexecutar. Se abortar antes de publicar o site:
  `npx wrangler pages deploy dist --project-name=autorizanf`.
- **`migrar.ps1` pode aplicar e não registrar** no `_migrations` (já aconteceu
  na 0028 e na 0046). Sempre confira; se faltar, registre à mão com
  `INSERT OR IGNORE INTO _migrations (nome) VALUES ('00NN_....sql')`.
- **`.env.local` com `VITE_API_URL=localhost`** assado no bundle já derrubou o
  login em produção. O `deploy.ps1` protege — use ele.
- **Acento em migration remota:** o `migrar.ps1` manda o SQL como argumento de
  linha de comando. Evite acento nos seeds (ou use `char()`).
- **`wrangler d1 execute --local` no Windows** dá um crash cosmético no fim; o
  resultado já impresso vale.

---

## 5. Armadilhas técnicas duramente aprendidas

### D1 (o banco)

- **O D1 fica nos EUA.** Cada consulta é uma viagem de ~120ms. A regra de ouro
  é **minimizar consultas SEQUENCIAIS por request** — use `db.batch([...])` e
  fuja de N+1. Toda rota de leitura nova deve juntar suas consultas num batch.
- **Limite de 100 parâmetros por consulta.** Um `WHERE id IN (...)` com um `?`
  por item estoura silenciosamente e vira erro 500. **Sempre em blocos de 50.**
  Isso derrubou o botão "Reconstruir" dos itens canônicos por semanas.
- **O SQLite não altera CHECK.** Pra aceitar um tipo novo em `avisos.tipo`,
  recrie a tabela copiando os dados (padrão das migrations 0017/0019/0035/0048).
- **`COLLATE NOCASE` não iguala Ç/ç acentuado.** Faça `toLowerCase()` no JS
  antes do bind.
- **Fuso:** `criada_em` é UTC; o Brasil é UTC−3. Pra agrupar por dia/mês use
  `strftime('%Y-%m', criada_em, '-3 hours')` — senão a nota das 22h cai no dia
  seguinte.

### Frontend

- **`pointermove` dispara no hover** (sem botão pressionado). Pra arrastar, use
  ouvintes na **janela**, não no elemento, e nunca misture `setPointerCapture`
  num elemento com handlers em outro — os eventos são retargeteados e o
  elemento de baixo nunca vê "movi"/"soltei".
- **Recharts é pesado** (~114 kB comprimidos). Está isolado no chunk `graficos`
  e a tela Custo foi tirada do pré-carregamento do `Layout` de propósito.
- **Chave de cache do React Query casa por PREFIXO** de array. `['custo']`
  invalida tudo abaixo, mas não toca `['custo-painel']`.

### Método

- **Antes de corrigir um bug de UI, entenda por que o caminho torto funcionava.**
  Já aconteceu de "consertar" o sintoma e quebrar o único caminho que servia.
- **Consulte o dado real de produção antes de projetar.** Quase toda decisão boa
  deste projeto saiu de uma consulta read-only no banco remoto: o cadastro de
  frota escrevendo o mesmo modelo de 4 jeitos, o NCM juntando peças diferentes,
  a tabela de canônicos vazia. Consulta de leitura no remoto é segura — faça.

---

## 6. Estado do sistema (24/07/2026)

**No ar e em uso real.** Migrations até a **0052**. 17 suítes de teste
(`npm test` na pasta `apps/api`).

### Custo 2.0 (24/07, no ar — migrations 0049–0051)

Defesa na entrada: aviso no sino quando um item chega acima do preço padrão do
histórico (`gerarAvisoPrecoEntrada`), quando fura um **preço acordado**
cadastrado (tabela `precos_acordados`, casa por raiz de CNPJ + nome
normalizado) e quando é a 1ª nota de um CNPJ (`fornecedor_novo`). Análise de
**Lei de Benford** por fornecedor (`lib/benford.ts`, só aponta, nunca prova).
Nota de POSTO agora é barrada pelo NOME do emitente (`emitenteEhPosto`,
regex \bPOSTOS?\b) mesmo quando vem com peça/óleo junto. Aquisição de veículo
(NCM 8701–8706) saiu do custo de operação por placa (capex).

### "Nenhuma nota se perde" (24/07, no ar — fatias 1 e 2 de 6)

Plano combinado com o Guilherme após o caso da nota 1879582 (sumiu sem rastro;
diagnóstico: nunca chegou — 656/backlog, e não havia como saber). Causas raiz
atacadas: (1) "li" e "guardei" andavam soltos; (2) descarte destruía
informação; (3) silêncio sem alarme.

- **Fatia 1 — Quarentena nos enviadores** (scripts locais, fora do repo):
  `enviar-nfe.ps1` e `enviar-nfse.ps1` não "pulam" mais o erro 4xx — o arquivo
  vai pra `quarentena\<cnpj>\` e TODA rodada tenta reenviar primeiro (autocura:
  servidor corrigido → entra e sai sozinho). Overrides de teste por env var
  (`AUTORIZANF_PASTA_BASE`/`AUTORIZANF_API_URL`) — nunca definir no agendador.
- **Fatia 2 — Lixeira da importação** (migration **0052**): TODO descarte do
  `/api/importar` deixa rastro em `descartes_importacao` + XML no R2
  (`descartes/{ano}/{id}.xml`), com dedupe por SHA-256 (`visto_vezes`).
  Categorias revisáveis (nao_reconhecido, combustivel_posto) aparecem na tela
  **/lixeira** (link na tela Notas) com **Recuperar** — o XML re-entra pelo
  MESMO processamento ignorando os filtros (`processarXmlImportado`, extraído
  do handler; `routes/descartes.ts` chama com `ignorarFiltros=true`). XML que
  nem a IA lê responde 200 `descartada` (custódia do servidor) em vez de 422.
  Não-revisáveis (nao_destinatario etc.) somem após 90 dias (cron
  `limparDescartesAntigos` — mesma janela da Receita).
- **Fatias 3–6 (PENDENTES, combinadas):** alarmes no sino (robô mudo, 656 em
  série, fila crescendo) + robô insistente com horários espalhados; livro-razão
  de NSU com re-pedido de buraco; faxina única do passado (ZIP do e-CAC →
  importação manual, dedupe separa); aviso "fornecedor recorrente sem nota no
  mês". A KMM (sistema do contador) divide a cota do DFe e ninguém lá sabe o
  intervalo de consulta — o robô deve APRENDER as janelas livres (tentar mais,
  respeitar o bloqueio de 1h, priorizar filial atrasada).

### Áreas do menu

Notas · Fornecedores · Autorizados · Contas · Veículos · **Custo** · **Itens** ·
Regras · Avisos (sino) · Lembretes · Desempenho · Configurações — mais as áreas
públicas: `/a/:token` (magic link do gestor), `/p/:token` (página fixa do
aprovador) e `/estoque` (fila do estoque).

### O módulo "Custo" — O Olho (o mais recente e o que ele mais valoriza)

Sete lentes, todas em cima do que o sistema lê **item a item** quando a nota
chega (é isso que um BI de retrovisor não faz):

1. **Visão geral** — gasto mês a mês, direção do gasto, onde o dinheiro foi
2. **Onde economizar** — o mesmo item mais barato em outro fornecedor
3. **O que mudou** — produto que subiu (distingue *pico* de *degrau*)
4. **Fornecedores** — ranking por sobrepreço + comparador de dois a dois
5. **Por veículo** — gasto por placa
6. **Por modelo** — gasto por modelo de caminhão + tabela editável de categorias
   de peça (o que serve entre anos)
7. **Trocas antes da hora** — peça essencial comprada de novo pro mesmo caminhão
   antes do intervalo esperado (também vira aviso no sino, via cron das 03:00)

Motor puro e testável em `apps/api/src/lib/custo.ts` (155 verificações).
A leitura do banco fica em `lib/custo-consulta.ts`; as rotas em
`routes/custo.ts` (`/api/custo/*`).

### Pendências conhecidas (nada bloqueia)

- **`itens_canonicos` está vazia em produção.** O botão "Reconstruir" da tela
  **Itens** só voltou a funcionar em 22/07 (era o bug do limite de 100
  parâmetros). Rodar isso melhora muito a comparação entre fornecedores.
- **Categorias de peça não confirmadas.** Em *Custo → Por modelo → Categorias de
  peça* dá pra marcar o que é essencial e o intervalo de troca. Enquanto não
  confirmar, o sistema usa a dedução por palavra-chave e marca "sugerida".
- **Mesmo risco do limite de 100 parâmetros** ainda em pé (não corrigido) em:
  `notas.ts` no `GET /:id/custo` (nota com 100+ códigos), `notas.ts` no
  `enviar-lote` (100+ notas selecionadas) e `guias.ts` (guia com 100+ notas).
- **Importação manual por ZIP** do portal: naquele caminho o CNPJ do cabeçalho
  era lido do próprio XML, então o filtro "somos destinatário?" não pega. Se for
  repetir, mande o CNPJ do CERTIFICADO no header.
- **Repositório GitHub + CI/CD**: não existe. Só git local.

---

## 7. Mapa rápido do código

```
apps/api/src/
  index.ts              rotas montadas + RBAC por grupo + cron (03:00)
  routes/
    notas.ts            o coração (5k linhas): CRUD, envio, decisão, custo-painel
    importar.ts         PORTA DE ENTRADA automática (os dois downloaders)
    custo.ts            módulo de relatórios de custo (Etapas 8/9)
    canonicos.ts        itens canônicos (a mesma peça entre fornecedores)
    veiculos.ts         frota + ficha do veículo
    publico.ts          magic link do gestor      aprovador.ts  página fixa /p/
    estoque.ts          fila do estoque
  lib/
    parser-fiscal.ts    XML de NF-e/CT-e (determinístico, sem IA)
    parser-nfse-nacional.ts / parser-pdf.ts / ia-extracao.ts
    custo.ts            MOTOR de custo, puro e testável
    custo-consulta.ts   leitura do banco pro motor
    olho.ts             detectores por nota      regras.ts  motor QUANDO→ENTÃO
    filtro-nfe.ts       filtro de combustível na porta de entrada
  scripts/
    testa-*.ts          16 suítes    migrar.ps1  aplica migrations
apps/web/src/
  pages/                uma por área      components/  compartilhados
  hooks/queries.ts      React Query (chaves centralizadas em `chaves`)
  lib/api.ts            TODA chamada à API + os tipos
```

---

## 7.1 Padrão visual — leia o `DESIGN.md`

Existe um segundo documento na raiz, **`DESIGN.md`**, com o padrão visual e de
toque do sistema (estética iOS na web): fonte Satoshi, escala de tipos, grade de
8, raios, sombras, molas em CSS, alvo de 44px, materiais com desfoque, listas
agrupadas, cor por papel e modo escuro. **Toda tela nova segue aquele
documento**, e ele traz um checklist de fim de tarefa. Ele também registra os
limites reais da web (ex.: vibração não funciona em iPhone) — não prometa ao
Guilherme o que a plataforma não entrega.

## 8. Como começar uma sessão nova

1. Leia este arquivo.
2. Rode `.\deploy.ps1 -Validar` pra confirmar que a base está sã.
3. Antes de projetar qualquer coisa, **consulte o dado real** (leitura no
   remoto é segura):
   ```powershell
   cd C:\Users\Usuario\Downloads\autorizanf\apps\api
   npx wrangler d1 execute autorizanf-db --remote --command "SELECT COUNT(*) FROM notas"
   ```
4. Trabalhe em fatias, prove cada uma rodando de verdade, e publique com o
   `deploy.ps1` (migrations antes).

**Se você tiver memória persistente**, guarde o que aprender sobre este projeto —
especialmente causa raiz de bug e decisão de negócio, que é o que não dá pra
reconstruir lendo o código.
