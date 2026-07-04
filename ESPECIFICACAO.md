# AutorizaNF — Especificação Completa do Projeto

> Documento original de especificação, salvo no repositório como referência.
> Decisões `[CONFIRMAR]` foram fechadas em 04/07/2026 — ver `CLAUDE.md`.

---

## 1. Contexto e objetivo

Sou analista do setor fiscal da **Barbieri Transportes S/A**, uma transportadora brasileira com frota de ~400 veículos operando nas regiões norte e sul do país. Hoje, quando uma nota fiscal chega (de fornecedores, oficinas, peças, serviços), eu preciso obter a autorização de um dos dois gestores regionais antes de encaminhar a nota ao financeiro para pagamento. Esse processo hoje é manual, informal (WhatsApp avulso, papel, e-mail) e sem rastreabilidade.

**O sistema a ser construído resolve isso:** eu subo a nota no sistema, ele identifica (ou eu seleciono) o gestor responsável, gera um **magic link** de uso único e me dá um botão para enviar esse link pelo **WhatsApp** ao gestor. O gestor abre o link no celular, vê um resumo da nota e aperta **Autorizar** ou **Recusar** — sem login, sem senha, sem app. Tudo fica registrado numa trilha de auditoria. Depois de autorizada, a nota entra na minha fila interna "A pagar", ordenada por vencimento do boleto, para eu repassar ao financeiro na data certa.

### O que este sistema NÃO é
- **Não** é multi-tenant. Uso interno de uma empresa só.
- **Não** tem gestão de usuários, convites, RBAC ou Clerk. O único usuário administrativo sou eu.
- **Não** integra com nenhum outro sistema existente (não mexer, não referenciar, não importar nada de outros projetos meus).
- **Não** processa pagamento. Ele controla o fluxo de autorização e a fila de vencimentos; o pagamento em si é feito pelo setor financeiro fora do sistema.
- **Não** envia WhatsApp automaticamente na Fase 1 (ver seção 7).

---

## 2. Perfil do usuário/desenvolvedor

- Trabalho em **Windows** e uso exclusivamente **PowerShell**. Nunca me dê comandos bash/unix. Use sintaxe PowerShell (`$env:VAR`, `;` ou comandos separados).
- **Não tenho background de programação.** Explique o que está fazendo em linguagem simples. Quando algo der erro, diagnostique antes de sair alterando arquivos.
- Prefiro **arquivos completos** a diffs quando for me mostrar código.
- Nunca edite um arquivo sem antes ler o conteúdo atual dele.
- Trabalhe de forma **incremental**: entregue em etapas funcionais e testáveis (ver seção 12), não tudo de uma vez.

---

## 3. Stack (decisão fechada — não propor alternativas)

| Camada | Tecnologia |
|---|---|
| Frontend | React + Vite + TypeScript + Tailwind CSS |
| Backend/API | Hono rodando em Cloudflare Workers |
| Banco de dados | Cloudflare D1 (SQLite) com Drizzle ORM |
| Armazenamento de arquivos | Cloudflare R2 (XMLs, PDFs de NFS-e, boletos) |
| Deploy | Cloudflare Pages (frontend) + Workers (API), via Wrangler |
| Controle de versão | Git + GitHub, com CI/CD para Cloudflare |

Já tenho conta Cloudflare ativa com outros projetos rodando nessa mesma stack. **Crie recursos novos** (novo banco D1, novo bucket R2, novo projeto Pages) — não reutilize recursos de outros projetos.

Estética do frontend: limpa, moderna, inspirada em iOS (cantos arredondados, tipografia clara, espaçamento generoso). Interface em **português brasileiro**. A página pública do gestor deve ser **mobile-first**.

---

## 4. Atores e fluxo geral

**Atores:**
1. **Eu (admin)** — subo notas, envio links, acompanho status, gerencio a fila "A pagar".
2. **Gestor Norte** e **Gestor Sul** — dois gestores regionais. Recebem o link pelo WhatsApp e apenas autorizam ou recusam. Nunca fazem login.
3. **Financeiro** — não usa o sistema. Eu apenas marco na nota quando repassei a ela.

**Fluxo feliz de ponta a ponta:**
```
1. Nota chega (XML de NF-e pelo sistema da empresa, ou PDF/XML de NFS-e pelo portal da prefeitura)
2. Eu faço upload no AutorizaNF
   → NF-e: sistema lê a chave de acesso, extrai a UF do emitente e sugere o gestor automaticamente
   → NFS-e: eu seleciono o gestor manualmente
3. (Opcional) Anexo o boleto e informo o vencimento — dado interno, o gestor NÃO vê
4. Sistema gera token assinado de uso único e monta o magic link
5. Clico no botão "Enviar por WhatsApp" → abre wa.me com a mensagem pronta pro gestor certo → eu só aperto enviar
6. Gestor abre o link no celular, vê o resumo da nota, aperta Autorizar ou Recusar (recusa exige motivo)
7. Nota autorizada entra na minha fila "A pagar", ordenada por vencimento, com semáforo de urgência
8. Eu repasso ao financeiro e marco a nota como "Enviada ao financeiro" — fim do ciclo
```

**Ciclo de vida da nota (status):**
```
recebida → enviada_gestor → autorizada | recusada → enviada_financeiro
```
- Não existe status "paga" — o ciclo termina em `enviada_financeiro`.
- Uma nota `recusada` é estado final, mas deve permitir **reenvio**: gerar novo token e voltar para `enviada_gestor`. Cada reenvio invalida o token anterior e fica registrado na auditoria.

---

## 5. Regras de negócio: NF-e e a chave de acesso

### 5.1 Estrutura da chave de acesso (44 dígitos)

| Posições | Tamanho | Campo | Descrição |
|---|---|---|---|
| 1–2 | 2 | cUF | **Código IBGE da UF do emitente** ← usado para o roteamento |
| 3–6 | 4 | AAMM | Ano e mês de emissão |
| 7–20 | 14 | CNPJ | CNPJ do emitente |
| 21–22 | 2 | mod | Modelo (55 = NF-e, 57 = CT-e) |
| 23–25 | 3 | série | Série do documento |
| 26–34 | 9 | nNF | Número da nota |
| 35 | 1 | tpEmis | Tipo de emissão |
| 36–43 | 8 | cNF | Código numérico |
| 44 | 1 | cDV | Dígito verificador (módulo 11) |

**Validações no upload do XML:**
- A chave deve ter exatamente 44 dígitos numéricos.
- Validar o dígito verificador (módulo 11) e avisar se inválido (aceitar mesmo assim, com alerta).
- Se `mod` = 57 (CT-e), aceitar também. Tratar igual à NF-e para fins de roteamento.
- Rejeitar upload duplicado: se a chave de acesso já existe no banco, avisar e não duplicar.

### 5.2 Tabela de códigos IBGE das UFs
```
11=RO  12=AC  13=AM  14=RR  15=PA  16=AP  17=TO
21=MA  22=PI  23=CE  24=RN  25=PB  26=PE  27=AL  28=SE  29=BA
31=MG  32=ES  33=RJ  35=SP
41=PR  42=SC  43=RS
50=MS  51=MT  52=GO  53=DF
```

### 5.3 Dados a extrair do XML da NF-e

Do XML (namespace `http://www.portalfiscal.inf.br/nfe`), extrair e gravar:
- Chave de acesso (do atributo `Id` do elemento `infNFe`, removendo o prefixo "NFe")
- Emitente: `emit/xNome` (razão social) e `emit/CNPJ`
- Número da nota: `ide/nNF` e série `ide/serie`
- Data de emissão: `ide/dhEmi`
- Valor total: `total/ICMSTot/vNF`
- UF do emitente: dos 2 primeiros dígitos da chave (fonte da verdade para roteamento), com fallback em `emit/enderEmit/UF`
- Natureza da operação: `ide/natOp`

O parse deve ser tolerante: se algum campo não-essencial faltar, gravar como nulo e seguir. Campos essenciais (chave, emitente, valor) faltando = erro amigável no upload.

O XML original é gravado no R2 na íntegra.

### 5.4 NFS-e (nota de serviço)

NFS-e é municipal, **não tem chave de acesso padronizada** e o layout varia por prefeitura. Portanto:
- Upload aceita **PDF ou XML** de NFS-e, mas **não há parse automático** na Fase 1.
- Eu preencho manualmente: emitente, CNPJ (opcional), número, valor, data de emissão.
- Eu **seleciono o gestor manualmente** (sem roteamento automático).
- O arquivo vai pro R2 e é exibido ao gestor na página do magic link.

---

## 6. Roteamento por gestor

Tabela `gestores` com os dois gestores (Norte e Sul), cada um com nome, telefone WhatsApp (formato E.164, ex: `5549999999999`) e a **lista de UFs sob sua responsabilidade** (campo configurável).

- No upload de NF-e: UF extraída da chave → busca qual gestor cobre aquela UF → sugere automaticamente. Posso **sobrescrever** a sugestão antes de enviar (dropdown).
- Se a UF não estiver mapeada: não bloquear — pedir seleção manual e destacar na tela.
- Deve existir uma **tela simples de configuração** onde edito nome, telefone e UFs de cada gestor.

---

## 7. Magic link, token e envio por WhatsApp

### 7.1 Token
- Token assinado com **HMAC-SHA256**, secret guardado como variável de ambiente do Worker (`wrangler secret`). Nunca hardcoded, nunca no repositório.
- **Uso único**: após o gestor autorizar ou recusar, o token é consumido e o link mostra "Esta autorização já foi respondida" com o resultado e a data.
- **Expiração**: 7 dias. Link expirado mostra mensagem clara e sinaliza no painel (status visual de "link expirado" na nota, com botão de reenviar).
- **Reenvio**: gera token novo e invalida qualquer token anterior daquela nota (guardar todos na tabela de tokens com status: ativo / consumido / invalidado / expirado).
- O token vai na URL como parâmetro opaco. A URL **não** carrega dados da nota nem IDs sequenciais adivinháveis.

### 7.2 Página pública do gestor (mobile-first)

Rota pública (sem login) que valida o token e mostra:
- Cabeçalho: "Autorização de Nota Fiscal — Barbieri Transportes"
- Resumo da nota: emitente, CNPJ, número/série, data de emissão, **valor em destaque**, natureza da operação (se houver)
- NF-e: resumo estruturado extraído do XML. NFS-e: o PDF visualizável.
- **O boleto e o vencimento NUNCA aparecem nesta página** — são dados internos.
- Dois botões grandes: **✅ Autorizar** (verde) e **❌ Recusar** (vermelho)
- Recusar exige **motivo** (campo de texto obrigatório, mínimo ~10 caracteres)
- Confirmação em duas etapas para evitar toque acidental
- Após responder: tela de sucesso simples. Link reaberto depois: "já respondida".

### 7.3 WhatsApp — Fase 1 (implementar agora): semi-manual via wa.me

O sistema **não** envia mensagem sozinho. Ao gerar o link, mostra um botão **"Enviar por WhatsApp"** que abre:
```
https://wa.me/<telefone_do_gestor>?text=<mensagem_urlencoded>
```

Mensagem padrão (template editável em um único lugar do código):
```
Olá, [nome do gestor]! Há uma nota fiscal aguardando sua autorização:
📄 [Emitente] — R$ [valor]
Nº [número] · Emitida em [data]
Autorize ou recuse pelo link (válido por 7 dias):
[magic link]
```

Ao clicar no botão, marcar a nota como `enviada_gestor` e registrar o evento na auditoria.

### 7.4 WhatsApp — Fase 2 (NÃO implementar agora)

Futuramente migraremos para a **Meta WhatsApp Cloud API** (oficial). Preparação exigida agora: isolar o "envio" numa função/módulo próprio (ex: `notificacao.ts`) com interface única, de modo que trocar wa.me pela Cloud API depois seja alteração localizada.

---

## 8. Fila "A pagar" e semáforo de vencimento

Tela interna listando notas **autorizadas** que ainda não foram marcadas como `enviada_financeiro`, ordenadas por vencimento do boleto (notas sem vencimento no fim, agrupadas como "sem vencimento").

Semáforo de urgência:

| Situação | Cor | Critério |
|---|---|---|
| Vencido | vermelho escuro | vencimento < hoje |
| Crítico | vermelho | vence em até 3 dias |
| Alerta | laranja | vence em 4–7 dias |
| Atenção | amarelo | vence em 8–15 dias |
| Em dia | verde | vence em mais de 15 dias |

Ação principal na linha: **"Marcar como enviada ao financeiro"** (com confirmação). Deve dar pra desfazer (voltar para `autorizada`) — registrando ambos os eventos na auditoria.

Boleto na Fase 1: anexo o PDF (opcional) e digito **vencimento** e **valor do boleto** manualmente. Extração automática da linha digitável fica pra fase futura.

---

## 9. Modelo de dados (D1 + Drizzle)

**`notas`**
- `id` (uuid/texto)
- `tipo` ('nfe' | 'cte' | 'nfse')
- `chave_acesso` (texto, única, nulo para NFS-e)
- `numero`, `serie`
- `emitente_nome`, `emitente_cnpj`
- `uf_emitente` (texto, 2 chars, nulo se desconhecida)
- `valor` (em **centavos**, inteiro — nunca float para dinheiro)
- `natureza_operacao` (texto, nulo)
- `data_emissao`
- `arquivo_r2_key` (XML ou PDF da nota)
- `boleto_r2_key` (nulo)
- `boleto_vencimento` (nulo)
- `boleto_valor` (centavos, nulo)
- `gestor_id` (FK)
- `status` ('recebida' | 'enviada_gestor' | 'autorizada' | 'recusada' | 'enviada_financeiro')
- `motivo_recusa` (nulo)
- `respondida_em` (nulo)
- `criada_em`, `atualizada_em`

**`gestores`**
- `id`, `nome`, `regiao` ('norte' | 'sul'), `whatsapp` (E.164), `ufs` (JSON array de siglas), `ativo`

**`tokens`**
- `id`, `nota_id` (FK), `token_hash` (guardar **hash** do token, não o token em claro), `status` ('ativo' | 'consumido' | 'invalidado' | 'expirado'), `expira_em`, `criado_em`, `consumido_em` (nulo)

**`eventos_auditoria`**
- `id`, `nota_id` (FK, nulo para eventos gerais), `tipo_evento` ('upload', 'link_gerado', 'link_enviado', 'link_aberto', 'autorizada', 'recusada', 'reenvio', 'enviada_financeiro', 'desfazer_financeiro', 'config_gestor_alterada'), `detalhes` (JSON), `ip` (nulo), `user_agent` (nulo), `criado_em`

Registrar na auditoria inclusive o evento **'link_aberto'** — com IP e user-agent.

Índices: `notas.status`, `notas.chave_acesso`, `notas.boleto_vencimento`, `tokens.token_hash`, `eventos_auditoria.nota_id`.

---

## 10. Telas (admin)

1. **Dashboard / Lista de notas** — tabela com filtros por status, tipo e gestor; busca por emitente/número; badges de status; contadores no topo.
2. **Upload de nota** — drag-and-drop; se XML de NF-e/CT-e, parse automático e preview com gestor sugerido; se NFS-e, formulário manual; campos opcionais de boleto; botão "Salvar e gerar link".
3. **Detalhe da nota** — todos os dados, arquivos visualizáveis, timeline da auditoria, botões contextuais.
4. **Fila "A pagar"** — como descrito na seção 8.
5. **Configurações** — edição dos gestores (nome, WhatsApp, UFs) e nada mais.

**Importante:** a rota pública do gestor precisa ficar acessível sem qualquer proteção — só o token a protege.

---

## 11. Segurança — checklist obrigatório

- Secret do HMAC e senha admin só via `wrangler secret` / variáveis de ambiente.
- Tokens: gerados com aleatoriedade criptográfica (`crypto.getRandomValues`), guardados como hash no banco, comparação constant-time.
- Nenhum dado da nota trafega na URL — só o token opaco.
- Arquivos no R2 nunca públicos: servidos através do Worker, que valida token (rota pública) ou sessão admin.
- Rate limiting básico na rota pública de resposta do token.
- Validar tipo e tamanho de arquivo no upload (XML/PDF, limite ~10 MB).
- CORS restrito ao domínio do frontend.

---

## 12. Plano de entregas (trabalhar nesta ordem)

1. **Etapa 0 — Fundação:** estrutura do projeto, D1 + Drizzle com o schema, R2, Hono com healthcheck, frontend Vite básico, deploy funcionando de ponta a ponta.
2. **Etapa 1 — Upload e parse:** tela de upload, parse do XML de NF-e/CT-e, formulário manual de NFS-e, gravação no D1/R2, tela de lista.
3. **Etapa 2 — Magic link:** geração de token, botão wa.me, página pública mobile de Autorizar/Recusar, consumo do token, motivo de recusa, expiração e reenvio.
4. **Etapa 3 — Fila e auditoria:** fila "A pagar" com semáforo, marcar/desfazer envio ao financeiro, timeline de auditoria, evento link_aberto.
5. **Etapa 4 — Acabamento:** tela de configuração de gestores, proteção admin, polimento visual iOS-like, revisão de segurança da seção 11.
