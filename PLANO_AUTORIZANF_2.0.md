# PLANO DE EXECUÇÃO — AUTORIZANF 2.0
### "Mesa de controle fiscal" · 31/07/2026 · para validação do Guilherme

> **Status: PLANO. Nada foi codado.** Cada fase só começa com o seu "pode começar".
> Decisões já tomadas por você (31/07): evoluir o sistema atual (não reescrever);
> GitHub main/dev; funil de email melhorado agora e Graph API como fase opcional;
> a área Contas vira **Faturas**; boletos atrás de link entram com allowlist de
> domínios; dúvida de classificação = fila humana (mas rara); IA pode decidir
> sozinha QUANDO tiver certeza e sempre com recuperação; tolerância de valor só
> como sugestão; SPED/KMM fora do escopo.

---

## 1. VISÃO GERAL DA ARQUITETURA

O 2.0 é uma **evolução** do sistema em produção (decisão D2). Nada de plataforma nova.

```
ENTRADAS                          CÉREBRO                       SAÍDAS/ÁREAS
────────                          ──────                        ────────────
Robô SEFAZ (notebook)  ──┐
Email boletos@ (funil)  ──┤   ┌──────────────────────┐    ┌─ Notas (aprovação: gestores/estoque)
Upload manual/lote      ──┼──►│ CLASSIFICADOR DE      │───►├─ Faturas (ex-Contas; SEM aprovador)
Área GNRE (upload)      ──┤   │ DOCUMENTOS (Fase 2)   │    ├─ Guias/Tributos (SEM aprovador)
[futuro: Graph API]     ──┘   │ regra 1º, IA depois,  │    ├─ OS avulsas → anexam na nota
                              │ dúvida → Triagem      │    ├─ Boletos (vinculação c/ nota)
                              └──────────────────────┘    └─ Triagem de documentos (dúvidas)
                                        │
                              MOTOR DE VINCULAÇÃO
                              boleto↔nota (chave/CNPJ+valor/nº)
                              OS↔nota (fornecedor+placa+data)
                                        │
                              FILA A PAGAR ÚNICA (Mesa) → Guia Blue → pago
                                        │
                              AUDITORIA TOTAL (já existe; regra permanente)
```

**Princípios que não mudam:**
1. **Email/IA nunca decide dinheiro sozinho** — preenche, vincula, classifica e sugere; aprovação de NOTA continua humana. (Fatura/guia não têm aprovador por decisão sua — mas você confere antes de pagar.)
2. **Dúvida nunca vira lixeira silenciosa** — cai na Triagem, e TUDO que a IA descartar sozinha é recuperável (lixeira 90 dias).
3. **Todo documento tem caminho de volta** ao arquivo original (snapshot R2) e ao email de origem (já existe: `emails_recebidos` → `email_anexos` → nota).

**Stack (mantida, com justificativa):**
| Peça | Por quê fica |
|---|---|
| Cloudflare Workers + Hono | Custo ~zero, já roda o email handler, cron, tudo. Nenhum requisito novo exige servidor. |
| D1 (SQLite) + R2 | 71 migrations de regra testada; R2 já guarda snapshot/boleto/anexo write-once. |
| React + Pages | Todas as telas existem; é evoluir, não recriar. |
| IA: Claude Haiku (Anthropic) + Workers AI | Haiku lê PDF **e imagem** (foto de OS/boleto), barato; já usado no resumo/extração. |
| GitHub + Actions (NOVO — Fase 0) | main/dev, CI com typecheck+testes+build antes de qualquer deploy. |

---

## 2. MODELO DE DADOS (mudanças propostas)

Tudo **aditivo** (regra da casa: migration aditiva, aplicada no remoto ANTES do deploy).

### 2.1 `notas.classe` — o documento deixa de ser só "nota fiscal"
```sql
ALTER TABLE notas ADD COLUMN classe TEXT NOT NULL DEFAULT 'nota'
  CHECK (classe IN ('nota','fatura','guia'));
```
- **Por quê assim:** fatura de concessionária e guia de tributo precisam de TUDO que a nota já tem (fornecedor, valor, vencimento, PDF, fila a pagar, guia Blue, semáforo, auditoria, snapshot). Criar tabela separada duplicaria essa máquina inteira. Recriar o CHECK de `notas.tipo` seria a opção "limpa", mas `notas` é o coração do banco (FKs de eventos/tokens apontam pra ela) — recriar é a migration mais arriscada possível. A coluna aditiva dá o mesmo resultado com risco zero.
- `tipo` continua obrigatório por baixo (fatura/guia entram com `tipo='nfse'`, documentado como valor técnico de compatibilidade — a interface SEMPRE exibe pela `classe`).
- **PONTO DE DECISÃO P1:** você valida essa escolha (aditiva) ou prefere a recriação "limpa" do CHECK (mais bonita no schema, 1 dia só de migration + testes de regressão)? **Recomendo a aditiva.**

### 2.2 Campos de guia (aditivos em `notas`, usados só quando `classe='guia'`)
```sql
ALTER TABLE notas ADD COLUMN tributo TEXT;        -- 'GNRE','DARF','ICMS','INSS','PIS','COFINS','OUTRO'
ALTER TABLE notas ADD COLUMN competencia TEXT;     -- 'AAAA-MM' a que o tributo se refere
```

### 2.3 Classificação e aprendizado
```sql
-- veredicto do classificador em cada anexo (estende a tabela que já existe)
ALTER TABLE email_anexos ADD COLUMN classe_sugerida TEXT;   -- boleto|fatura|guia|os|danfe|comprovante|desconhecido
ALTER TABLE email_anexos ADD COLUMN confianca INTEGER;       -- 0-100
-- aprendizado: remetente/CNPJ → classe padrão (só grava com confirmação sua ou acerto repetido)
CREATE TABLE remetentes_regras (
  id TEXT PRIMARY KEY, dominio_ou_email TEXT NOT NULL UNIQUE,
  classe_padrao TEXT NOT NULL, fornecedor_cnpj TEXT,
  origem TEXT NOT NULL,           -- 'confirmado_admin' | 'aprendido' (3+ acertos sem correção)
  criado_em TEXT NOT NULL);
```
- `fornecedores` ganha `classe_padrao` (NULL = nota normal; 'fatura' = CPFL, TIM, Sabesp...). É assim que o sistema "**vai aprendendo sozinho**" (seu pedido): a 1ª CPFL você confirma na Triagem; da 2ª em diante entra direto como fatura.

### 2.4 OS avulsa (antes de casar com a nota)
```sql
CREATE TABLE os_avulsas (
  id TEXT PRIMARY KEY, r2_key TEXT NOT NULL, nome_arquivo TEXT,
  fornecedor_cnpj TEXT, fornecedor_nome TEXT, placa TEXT, data_os TEXT, valor INTEGER,
  origem_email_id TEXT, status TEXT NOT NULL DEFAULT 'avulsa',  -- avulsa|vinculada|descartada
  nota_id TEXT, vinculo_criterio TEXT,  -- qual regra casou (auditoria)
  criado_em TEXT NOT NULL);
```
- Quando casa, vira **`nota_anexos` tipo 'os'** (tabela que JÁ existe, com resumo de IA) — reuso total.

### 2.5 Boleto atrás de link
```sql
CREATE TABLE dominios_cobranca (
  dominio TEXT PRIMARY KEY, aprovado_por TEXT NOT NULL, criado_em TEXT NOT NULL);
```
- Os códigos de acesso NÃO viram tabela: são derivados dos CNPJs das empresas já cadastradas (prefixos 3/5/8/14 dígitos de `07063949...` e `22043688...`).

### 2.6 Badge de placa (3.5) — sem tabela nova
```sql
ALTER TABLE notas ADD COLUMN placa_editada_por TEXT;  -- nome de quem mexeu (não-admin)
ALTER TABLE notas ADD COLUMN placa_editada_em TEXT;
```
- O evento de auditoria completo JÁ existe (`placa_editada` com origem/quem/quando); essas 2 colunas são só o "cache" pra listagem mostrar o badge sem varrer eventos.

---

## 3. FASES DE EXECUÇÃO

> Formato: escopo → entregáveis → critérios de aceite → dependências → complexidade.
> Cada fase sai em fatias testáveis (como sempre), com e2e local + deploy + teste seu.

### FASE 0 — Fundação: GitHub main/dev + CI  `[complexidade: BAIXA]`
- **Escopo:** criar repositório GitHub privado; branches `main` (produção) e `dev`; subir o código atual; GitHub Actions rodando typecheck + as 19 suítes + build a cada push; regra: deploy manual só a partir da `main` (o `deploy.ps1` passa a conferir a branch). **Fora:** deploy automático (CD) — fica manual como hoje, só que protegido.
- **Entregáveis:** repo no ar com histórico; CI verde; `deploy.ps1` recusando publicar fora da main.
- **Aceite:** você vê o repo, um PR de teste dev→main com CI rodando, e o deploy.ps1 barra deploy na branch errada.
- **Dependências:** nenhuma. | **Riscos:** vazamento de segredo no histórico → auditoria do que sobe (backups/.env NUNCA).

### FASE 1 — Funil de boleto 1.5 (os 6 itens já verificados)  `[MÉDIA]`
- **Escopo:** o "Fazer já" do [PLANO_BOLETO_EMAIL_2026-07-31.md](PLANO_BOLETO_EMAIL_2026-07-31.md): (A) auto-reprocesso noturno do boleto órfão; (B) vincular boleto→nota em 1 clique; (C) painel honesto + conserto dos rótulos que mentem; (D) casamento por chave de acesso + zeros à esquerda; (E) boleto que chega depois do pagamento vira histórico; (F) ler linha digitável do corpo do email.
- **Aceite:** boleto pendente casa sozinho na madrugada quando a nota chega; você vincula um avulso em 1 clique; a tela mostra os baldes verdadeiros.
- **Dependências:** nenhuma (roda em paralelo com a Fase 0). | **Complexidade:** média (6 fatias pequenas).

### FASE 2 — Classificador de documentos (o coração do 2.0)  `[ALTA]`
- **Escopo:** todo anexo que entra (email, upload) passa por um classificador em camadas:
  1. **Regras determinísticas primeiro** (grátis e infalíveis): XML → funil atual; PDF com linha digitável válida (DV geral) → boleto; chave de acesso 44 dígitos válida → DANFE/DACTE; layout GNRE/DARF (texto padronizado) → guia; palavras de descarte (acerto/vale/comprovante — lista editável que já existe) → operacional.
  2. **Remetente/CNPJ conhecido** (`remetentes_regras` + `fornecedores.classe_padrao`): CPFL de novo → fatura direto.
  3. **IA (Haiku) para o resto** — inclusive **foto/imagem e PDF escaneado** (hoje 100% ignorados): devolve classe + confiança + campos extraídos (CNPJ, valor, vencimento, placa).
  4. **Política de decisão:** confiança ≥ limiar E classe "segura" → age sozinha (ex.: descartar comprovante operacional — SEMPRE recuperável na lixeira 90 dias); abaixo do limiar → **fila "Triagem"** (nova aba na área Boletos) onde você confirma em 1 clique — e cada confirmação **ensina** (grava regra de remetente/fornecedor pra próxima vez).
  5. **Modo sombra primeiro (1 semana):** o classificador roda e MOSTRA o que faria, sem agir. Você valida a taxa de acerto; só então ligamos as ações. É o que garante o seu "raramente ficar em dúvida" sem risco.
- **Entregáveis:** pipeline + aba Triagem + aprendizado + relatório de acurácia do modo sombra.
- **Aceite:** após o modo sombra, ≥95% dos anexos classificados sem você tocar; dúvidas aparecem na Triagem; nada some sem trilha; classificação errada é reversível e ensina o sistema.
- **Dependências:** Fase 1 (o funil precisa estar são). | **PONTO DE DECISÃO P2:** o limiar inicial e QUAIS classes a IA pode agir sozinha (proposta: descartar operacional e classificar fatura/guia de remetente conhecido = sozinha; boleto/OS = sempre com confirmação no início).

### FASE 3 — Faturas: a área Contas vira "Faturas"  `[MÉDIA-ALTA]`
- **Escopo:** `classe='fatura'`; a tela **Contas** é renomeada e reformada para **Faturas**: fatura classificada entra ali direto como "a conferir" (SEM aprovador — decisão D4), com fornecedor, valor, vencimento e o PDF; você **confere em 1 clique** → entra na fila a pagar da Mesa (gera guia Blue normal). Recorrência reusada de `notas.recorrente`: fatura esperada que NÃO chegou no mês vira aviso ("CPFL de julho não apareceu"). Encaminhar pra um aprovador continua possível (caso raro), nunca obrigatório.
- **Aceite:** uma fatura real da CPFL/TIM entra por email, aparece em Faturas com tudo preenchido, você confere em 1 clique, ela aparece na fila a pagar e sai na guia Blue. Trilha completa email→fatura→pagamento.
- **Dependências:** Fase 2 (classificação). | **PONTO DE DECISÃO P3:** fatura conferida vira status `autorizada` (reusa tudo) com selo "fatura — sem aprovação" — confirma?

### FASE 4 — Guias e Tributos (área GNRE)  `[MÉDIA]`
- **Escopo:** `classe='guia'` + campos tributo/competência; **área própria "Tributos"** com upload direto de PDF (seu pedido: "soltar o pdf na área de GNRE") e entrada por email (contaoeste → Rover → você); leitura do PDF por regra (GNRE/DARF têm layout padronizado: código de receita, competência, vencimento, valor) com IA de reforço; sem aprovador; mesma esteira de conferir → fila a pagar → guia Blue.
- **Aceite:** você solta um PDF de GNRE na área e ele entra pronto (tributo, competência, vencimento, valor) só pra conferir; idem chegando por email do Rover.
- **Dependências:** Fase 3 (reusa a esteira "sem aprovador").

### FASE 5 — Ordem de Serviço avulsa  `[MÉDIA]`
- **Escopo:** OS identificada (PDF ou **foto** — IA lê imagem) vira registro em `os_avulsas` com fornecedor/placa/data/valor extraídos; motor de casamento na SUA ordem de prioridade: (1) fornecedor+placa+data ±3d → (2) fornecedor+valor+data ±3d → (3) fornecedor+placa+valor → (4) fica avulsa pra vínculo manual. Ao casar, vira anexo da nota (infra existente) e — seu ponto 9 — **o "Baixar organizado"/impressão da nota passa a incluir a OS junto do boleto e da nota** (hoje só imprime o DANFE). Fila "OS avulsas" com vínculo manual em 1 clique.
- **Aceite:** OS real de oficina chega por email; quando a nota da oficina entra, a OS gruda sozinha; a impressão do lote sai nota+boleto+OS; OS que não casou aparece na fila com sugestões.
- **Dependências:** Fase 2. | **Complexidade:** média.

### FASE 6 — Boleto atrás de link com código  `[MÉDIA-ALTA, com incerteza técnica declarada]`
- **Escopo:** email sem anexo mas com link de boleto → classificador detecta o padrão ("clique para acessar", "digite os primeiros dígitos do CNPJ") → se o domínio está na **allowlist** (`dominios_cobranca`, que você aprova 1 vez por cobrador), o Worker segue o link, envia o código (prefixo do CNPJ da empresa: 070/07063/07063949, derivado automaticamente) e baixa o PDF → daí segue o fluxo normal de boleto. Domínio fora da lista → Triagem com o link e o código sugerido prontos (você clica, cola, baixa e solta no sistema).
- **Risco declarado:** parte desses portais exige navegador de verdade (JavaScript) ou bloqueia datacenter — o Worker não consegue. **Mitigação em degraus:** (1º) tentar server-side; (2º) o que falhar cai na Triagem semi-manual; (3º) se o volume justificar, o robô do notebook ganha um módulo com navegador pra esses casos. Prometo o degrau 1+2; o 3 só com medição.
- **Aceite:** um boleto real da lista (ex.: o cobrador mais frequente com link) entra sozinho de ponta a ponta; os que não derem, aparecem na Triagem já mastigados.
- **Dependências:** Fase 2. | **PONTO DE DECISÃO P4:** você me manda 2-3 emails reais desses (encaminha pro boletos@ mesmo) pra eu medir qual degrau cada cobrador exige ANTES de eu estimar o esforço final.

### FASE 7 — UX e controles (pode rodar em paralelo desde cedo)  `[BAIXA-MÉDIA]`
- **7a. Badge de placa (3.5):** indicador inequívoco na lista E no detalhe quando a placa foi inserida/alterada por aprovador — cor/ícone distinto + tooltip "Placa inserida por Thales em 30/07 14:32". Some quando você (admin) confirma/edita a placa (aí vira "sua").
- **7b. Área Boletos:** exclusão em massa (checkbox + selecionar todos + confirmação + auditoria), paginação (10/25/50/100), seções recolhíveis com estado persistido — tudo padrão que já existe nas outras telas, só aplicar.
- **7c. Resumo de vinculação (3.6.3):** cada linha vira `Apelido (RAZÃO SOCIAL) → NF 45.231 · ✅ Auto / ✋ Manual / ⚠️ Avulso`, clicável pra expandir detalhes.
- **7d. "Em espera" de verdade:** hoje você estaciona nota mandando pro Luan. Proposta: status visual "⏸ Em espera" (com motivo opcional) que tira a nota das filas sem ocupar um humano de mentira. **PONTO DE DECISÃO P5:** quer isso, ou o Luan-estacionamento te atende bem?
- **Aceite:** você percebe uma placa alterada sem procurar; exclui 30 boletos velhos em 2 cliques; a lista de boletos se lê como o seu exemplo visual.

### FASE 8 (OPCIONAL/FUTURA) — Graph API: ler o Outlook direto  `[MÉDIA]`
- Como explicado: custo zero, precisa de 15 min de quem administra o M365 (registrar app + consentir leitura da caixa guilherme@). Quando acontecer: o sistema enxerga TUDO que chega (sem depender do Power Automate), move email processado pra pasta, e a exploração real dos seus padrões refina o classificador. Até lá, o funil melhorado cobre.

---

## 4. FLUXOS PRINCIPAIS (end-to-end)

**F1 — Fatura de concessionária (ex.: CPFL):**
email chega → allowlist ok → PDF sem linha digitável de boleto? tem linha (fatura COM boleto) → classificador: remetente CPFL já conhecido → cria documento `classe='fatura'` com fornecedor/valor/vencimento → aparece em **Faturas: "a conferir"** → você confere (1 clique) → fila a pagar da Mesa → sai na guia Blue → paga. *Primeira CPFL da vida: cai na Triagem, você confirma "é fatura", o sistema aprende, nunca mais pergunta.*

**F2 — Boleto de manutenção com NF:**
robô SEFAZ traz a NF (ou XML no email) → nota criada, vai pro aprovador normal → boleto chega por email → casa por chave/CNPJ+valor/número (Fase 1) → vencimento+PDF entram na nota → aprovada → fila a pagar. Boleto chegou ANTES da nota? Fica pendente e o **auto-reprocesso noturno** casa sozinho quando a nota entrar.

**F3 — OS de oficina:**
OS em PDF/foto chega → classificador identifica OS → extrai fornecedor/placa/data/valor → tenta casar (prioridades 1→3) → casou: anexa na nota, e a impressão sai nota+boleto+OS → não casou: fila "OS avulsas" esperando a nota (re-tenta a cada nota nova daquele fornecedor).

**F4 — GNRE:**
contaoeste manda → Rover aprova e encaminha → email entra → layout GNRE reconhecido por regra → `classe='guia'`, tributo/competência/vencimento/valor extraídos → área Tributos "a conferir" → 1 clique → fila a pagar. Ou: você baixa o PDF e solta na área — mesmo caminho.

**F5 — Comprovante operacional (acerto/vale/descarga):**
classificador: palavras/remetente/conteúdo (IA) → confiança alta = descartado sozinho (recuperável 90 dias, com trilha "por que descartei") → confiança baixa = Triagem. **Nunca** vira boleto/nota por engano: pra ser boleto exige linha digitável com DV válido + prova de pagador Barbieri (regras que já existem e continuam).

---

## 5. PONTOS DE DECISÃO (preciso de você)

| # | Decisão | Minha recomendação |
|---|---|---|
| P1 | Modelo `classe` aditivo vs recriar CHECK de `notas` | Aditivo (risco zero, mesmo resultado) |
| P2 | O que a IA pode fazer SOZINHA no início | Descartar operacional + classificar fatura/guia de remetente já confirmado; boleto/OS sempre confirmam no começo |
| P3 | Fatura conferida = status `autorizada` com selo próprio | Sim (reusa fila a pagar/guia/semáforo inteiros) |
| P4 | Boletos com link: me encaminhar 2-3 emails reais pra eu medir o degrau técnico | Antes da Fase 6 |
| P5 | Status "Em espera" formal (aposentar o Luan-estacionamento) | Sim, é 1 fatia pequena na Fase 7 |
| P6 | Ordem de execução proposta: 0 → 1 → 7 → 2 → 3 → 4 → 5 → 6 (a 7 é barata e visível; a 2 é a maior) | Validar |

## 6. RISCOS E MITIGAÇÕES

| Risco | Mitigação |
|---|---|
| Classificador erra e algo do escopo fiscal é descartado | Modo sombra 1 semana antes de ligar; dúvida→Triagem; lixeira 90 dias; auditoria de todo descarte; regras determinísticas têm prioridade sobre IA |
| Boleto casado na nota errada (pagar errado) | Mantém: valor exato/chave com DV pra automático; tolerância ±0,50 SÓ como sugestão a confirmar |
| Power Automate para de encaminhar e ninguém vê | Alarme "canal de email mudo" (sem email há X dias úteis → sino) — fatia da Fase 1 |
| Portais de boleto bloqueiam o Worker | Degraus da Fase 6 (server → Triagem semi-manual → módulo no robô local) |
| Migration em `notas` | Só aditivas (P1); remoto sempre ANTES do deploy; e2e local antes (regra da casa) |
| Segredo vazar no GitHub | Fase 0 audita o que sobe; secrets só no Wrangler/Actions |
| IA custo/latência | Haiku só onde regra não resolve; classificação em background; teto por email |

---

## 7. RESUMO PARA VALIDAÇÃO

- **8 fases**, cada uma com aceite claro; a ordem proposta entrega valor visível cedo (funil de boleto + UX) e constrói o classificador — o coração — com rede de segurança (modo sombra).
- **5 decisões** (P1–P5) + a ordem (P6) pra você bater o martelo.
- Nada será codado sem o seu **"pode começar"** por fase.
