# PLANO — Mesa de trabalho + melhorias da análise crítica
### Criado em 25/07/2026 · aprovado pelo Guilherme na conversa

> **Objetivo em uma frase:** o Guilherme não pode mais se perder no sistema nem
> ser o motor dele. Tudo que precisa de ação aparece NA CARA, ordenado por
> urgência, com a ação do lado — e cada vez menos coisa precisa dele.
>
> **Origem:** análise crítica de 25/07 (achados B1–B12, com evidência
> arquivo:linha e números de produção) + pedido direto do Guilherme
> ("quero tudo organizado pra nada passar, nada ficar esperando").
>
> **Números que motivaram (produção, 25/07):** R$ 4,5 mi em 127 notas paradas
> na triagem (76 há 2+ dias); 9 notas na mão de 5 aprovadores sem prazo
> visível; 112 de 298 autorizações feitas pelo próprio admin (37%); 254 envios
> manuais de WhatsApp em julho; 240/298 autorizadas sem vencimento; 500/502
> notas sem categoria; 213/247 fornecedores sem destinatário padrão.
>
> **Método (o de sempre):** uma fatia por vez, cada uma testada local
> (wrangler dev + curl + navegador) e publicada com `migrar.ps1` remoto ANTES
> do `deploy.ps1`. Gate de teste manual do Guilherme entre trilhas.

---

## Decisões que precisam do Guilherme (perguntar ANTES da fatia que depende)

- [x] **D-1 (Trilha A, fatia A3):** quando fornecedor tem aprovador padrão E uma
  regra também casa, quem vence? A importação diz "fornecedor vence"; o preview
  manual diz "regra vence" (achado B4 — hoje as duas portas divergem).
  *Recomendação: fornecedor vence (é escolha humana registrada); regra só
  preenche o vazio.*
- [x] **D-2 (Trilha B, fatia B4):** o botão "Marcar como enviada ao financeiro"
  nunca foi usado (0 notas em 15 dias). Remover, esconder ou manter?
  *Recomendação: esconder; o conceito "pra pagar" passa a viver na Mesa.*
- [x] **D-3 (Trilha C, fatia C3):** as ~346 notas de posto na aba "Para revisar"
  da Lixeira: viram resumo semanal no sino (aba fica só com o raro) ou ficam na
  aba? *Recomendação: resumo semanal.*
- [x] **D-4 (Trilha C, fatia C1):** ligar a auto-aprovação na importação exige
  o kill switch global ligado + regras com teto. Nasce desligada; ligar é
  decisão do Guilherme na tela Regras, como sempre foi.
- [x] **D-5 (transversal):** commit de salvamento no git antes de começar
  (tem MUITA coisa boa sem commitar: Custo 2.0 + lixeira + quarentena).

---

## TRILHA A — Consertos rápidos (fundação; 1 deploy, sem migration prevista)

> **CONCLUÍDA em 25/07/2026 e NO AR.** Decisões D-1 (fornecedor vence regra),
> D-2 e D-5 aplicadas. E2e local completo (curl + navegador) + deploy + backfill
> em produção (238 candidatas relidas do snapshot, 114 vencimentos preenchidos —
> autorizadas com vencimento foram de 58 pra 130; o resto não declara dVenc no
> XML). Backfill exposto também em POST /api/importar/backfill-vencimentos
> (X-API-Key), idempotente. Gate A (teste manual do Guilherme) pendente.

- [x] **A1 — Vencimento do XML na importação (achado B1).**
  `importar.ts`: usar `dados.vencimento` no INSERT (hoje grava NULL literal).
  `notas.ts` PUT /:id: aceitar `boleto_vencimento`/`boleto_valor` (hoje nenhum
  UPDATE do repo toca esses campos — nota errada fica errada pra sempre).
  Backfill das notas existentes: script que relê o snapshot XML do R2 e
  preenche onde está NULL (as ~240 autorizadas sem vencimento).
  *Teste: importar XML com dVenc → boleto_vencimento preenchido; PUT corrige;
  backfill numa amostra.*

- [x] **A2 — Filial visível e filtrável de verdade (achado B6).**
  Opções do filtro derivadas do banco (valores distintos de `empresa_cnpj` +
  nomes conhecidos), não mais 3 CNPJs fixos no código (a operação tem 11).
  Coluna/badge de filial na lista e no detalhe da nota.
  *Teste: filtrar por uma filial que hoje não está no select.*

- [x] **A3 — Uma precedência de roteamento só (achado B4).** Depende de D-1.
  Alinhar `importar.ts` e `notas.ts /analisar` (e os comentários) na MESMA
  ordem. Hoje: importação = fornecedor > filial > regra > UF; preview = regra
  vence tudo. A mesma nota é roteada diferente conforme a porta.
  *Teste: mesmo XML pelas duas portas → mesmo aprovador sugerido.*

- [x] **A4 — Seleção da tela Notas com UMA semântica (achado B5).**
  Hoje "Enviar ao gestor"/"Excluir" usam a seleção acumulada de TODAS as
  páginas, mas o modal de confirmação/guia/DANFE mostram só a página atual —
  o admin confirma N e o sistema envia N+M. Unificar: toda ação usa a seleção
  completa E o modal mostra o total real ("inclui X de outras páginas").
  *Teste: selecionar em 2 páginas → modal lista tudo → envio confere.*

- [x] **A5 — Categoria editável (achado B7).**
  PUT /:id aceita `categoria` (validada na tabela); campo no detalhe da nota;
  opcional: ao definir `categoria_padrao` do fornecedor, oferecer retroagir às
  notas dele sem categoria. (500/502 notas estão NULL e não há como corrigir.)
  *Teste: editar categoria → filtro e painel de custo por categoria passam a
  responder.*

**Gate A:** deploy + teste manual do Guilherme (roteiro curto na conversa).

---

## TRILHA B — A Mesa + reorganização (o coração do pedido)

- [x] **B1 — Endpoint `/api/mesa`** (um `db.batch` só, regra de ouro do D1):
  bloco 1 = recebidas não-descartadas com idade (mais velhas primeiro, soma em
  R$); bloco 2 = enviada_gestor agrupado por aprovador com idade da mais
  velha; bloco 3 = autorizadas por vencimento (usa A1); bloco 4 = lixeira
  revisável + avisos abertos com ação. Tudo numa resposta.

- [x] **B2 — Tela Mesa como página inicial.** 4 blocos na ordem
  vermelho→laranja→amarelo→cinza, número + R$ grandes, bloco zerado some.
  Ações inline: enviar ao gestor (bloco 1), abrir nota, Cobrar (B3), gerar
  guia (bloco 3), recuperar/resolver (bloco 4). A lista Notas atual continua
  existindo como "arquivo completo". `/` passa a ser a Mesa; "Notas" vira
  entrada própria.
  *Teste: com produção espelhada local, a Mesa mostra os mesmos números das
  queries de diagnóstico.*

- [x] **B3 — Prazo por aprovador + botão Cobrar.**
  Configuração "prazo do aprovador" (default 48h, por gestor). Linha do
  aprovador fica vermelha ao estourar. Botão **🔔 Cobrar**: regenera a mensagem
  de WhatsApp de lembrete (wa.me, 1 clique — vira automático na C6) e audita
  `cobranca_enviada`. Na nota estourada, atalho "Resolver eu mesmo"
  (autorizar-admin já existente, agora rastreado e à mão).
  *Teste: nota velha → linha vermelha → cobrar → evento na auditoria.*

- [x] **B4 — Menu em 4 grupos + limpeza (achado B8).** Depende de D-2.
  Menu: **Mesa** · **Notas** (com Autorizados e Lixeira como abas) ·
  **Pagamentos** (Contas recorrentes + guias + fila a pagar num lugar) ·
  **Gestão** (Fornecedores, Veículos, Custo, Desempenho, Regras, Config).
  Limpeza: remover rota morta `/a-pagar` + hook `useFilaPagar` + 5
  invalidações de cache que ninguém lê; destino do botão financeiro conforme
  D-2. Lembretes/post-its continuam pessoais, onde estão.
  *Teste: navegação completa pelos 4 grupos; nenhuma tela órfã.*

**Gate B:** teste manual do Guilherme usando a Mesa por 1–2 dias reais antes
da trilha C (é a tela dele — o feedback muda o resto).

---

## TRILHA C — Menos trabalho chegando (tirar o Guilherme do meio)

- [x] **C1 — Auto-aprovação na importação (achado B3a).** Depende de D-4.
  Chamar na importação a MESMA lógica com os MESMOS 5 freios que já existe no
  cadastro manual (teto por regra, opt-in, kill switch, exceções de fornecedor
  bloqueado/recusa parecida, auditoria `origem:'auto'`). Nada de freio novo,
  nada de freio a menos.
  *Teste: regra com teto + switch ON local → nota do DFe entra autorizada;
  acima do teto → recebida.*

- [x] **C2 — Sugerir aprovador padrão pelo histórico (achado B12).**
  O sistema APONTA, não decide: tela/bloco "estes 40 fornecedores tiveram
  todas as notas decididas pelo mesmo aprovador — confirmar como padrão?"
  (usa `decisao_origem` + `gestor_id` das 191 decisões). Confirmação em massa
  com revisão. Mata triagem repetida dos 213 sem padrão.

- [x] **C3 — Alarmes de ingestão (fatia 3 do "nenhuma nota se perde").**
  Depende de D-3. Robô mudo (sem heartbeat há X horas — o baixador passa a
  reportar cada rodada pra API), filial com 656 em série + fila da Receita
  crescendo, e resumo semanal do filtro em R$ (fecha a decisão do posto).
  Migration nova de avisos (recriar CHECK, padrão conhecido) + tabela de
  rodadas + mudança nos scripts locais dos robôs.

- [ ] **C4 — Livro-razão de NSU (fatia 4).** Cada NSU visto vira linha;
  buraco na sequência = perda provada; re-pedido automático por NSU/chave.
  Fecha a autoconferência contra a Receita (janela de 90 dias).

- [x] **C5 — Fornecedor recorrente sem nota no mês (fatia 6).**
  Estende a lógica que os Lembretes já têm (nota chegou por CNPJ) pra um
  aviso automático — a "testemunha caseira".

- [ ] **C6 — WhatsApp Cloud API (achado B2).** Envio e cobrança saem do
  servidor, sem o Guilherme apertar enviar. **Iniciar o cadastro na Meta JÁ**
  (Business + número + template — a aprovação demora semanas e não depende de
  código). A arquitetura já isolou o ponto de troca: só `lib/notificacao.ts`.

**Gate C:** cada fatia tem teste próprio; C1 só liga em produção por decisão
explícita do Guilherme.

---

## TRILHA D — Dívidas técnicas (encaixar quando conveniente, sem pressa)

- [ ] **D1 — Consolidar a validação de decisão (achado B9).** Extrair pra uma
  lib compartilhada o que hoje existe em 3–4 cópias divergentes: motivo mínimo
  (10 vs 3 chars), ressalva, códigos de estoque (3 formatos de JSON na mesma
  coluna!), e o furo do `publico.ts` que sobrescreve `codigos_itens` com NULL.
  Em fatias: motivo/ressalva primeiro, códigos depois.
- [ ] **D2 — Helper único `calcularPlacaAusente()` (achado B10).** 5 cópias da
  fórmula hoje; corrigir o furo real: estoque limpar placas grava
  `placa_ausente=0` contra a regra canônica.
- [ ] **D3 — Passe de arquivo renovável / erro amigável (achado B11).** Renovar
  o passe na resposta do /responder; trocar o 404 JSON cru por uma paginha
  "o link venceu — recarregue e digite o PIN".
- [ ] **D4 — Miudezas:** `reiniciar()` da Nova Nota não limpa valor bruto/boleto;
  auditoria do bloqueio de PIN ausente na página fixa do aprovador; rate limit
  duplicado entre publico/aprovador.

---

## Ordem de execução (impacto ÷ esforço)

1. **Trilha A inteira** (1–2 sessões, 1 deploy) → Gate A
2. **B1 + B2** (a Mesa) → **B3** (Cobrar) → **B4** (menu) → Gate B (uso real)
3. **C2** (padrões pelo histórico — barato e corta triagem) → **C1** (auto-aprovação)
4. **C3 → C4 → C5** (ingestão blindada), **C6 em paralelo desde já** (Meta)
5. **Trilha D** intercalada quando alguma fatia tocar os mesmos arquivos

## O que NÃO está neste plano (de propósito)

- Reescrita de superfícies de aprovação (magic link + página fixa coexistem;
  convergir é conversa futura, não agora).
- Delegação temporária: 0 usos em produção — não mexer até existir demanda.
- Qualquer mudança no fluxo do gestor no celular (está bom; só o passe em D3).
