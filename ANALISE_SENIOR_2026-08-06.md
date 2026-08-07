# AutorizaNF — análise técnica e de produto (06/08/2026)

Tudo aqui foi **medido em produção** por consulta de leitura no D1, não deduzido.
Os números entre parênteses são a evidência. Ordenado por dinheiro em risco.

---

## Retrato do sistema hoje

| | |
|---|---|
| Notas vivas | 852 |
| Fornecedores | 380 |
| Anexos que passaram pelo boletos@ | 934 (2.435 emails) |
| Notas autorizadas esperando pagamento | **654 — R$ 6.163.553,90** |
| Notas marcadas como PAGAS | **6** |

O sistema **aprova muito bem** e **perde o fio no pagamento**. A parte de
entrada (robô, email, leitura, roteamento, aprovação) está madura: só **1 nota**
está parada com aprovador há mais de 7 dias. O buraco está depois da aprovação.

---

## 🔴 A — O ciclo do dinheiro não fecha

### A1. 654 notas autorizadas, 6 pagas
```
autorizada          671
enviada_financeiro    6   ← "paga"
```
523 dessas notas estão paradas há 8–30 dias (R$ 4,79 mi) e 131 há menos de 7
dias (R$ 1,36 mi). Como quase nada é marcado como pago, a fila "a pagar" é
**ficção**: ela só cresce, e ninguém consegue responder "o que já foi pago?".

O pagamento acontece de verdade no banco, fora do sistema — e a decisão de
28/07 ("guia gerada = paga") só fecha as notas que entram numa guia. As demais
ficam autorizadas para sempre.

**O que falta:** um jeito de dar baixa em massa. Hoje é uma nota por vez.
- Selecionar N notas → "Marcar como pagas" (com data).
- Melhor ainda: **conciliação por extrato** — colar/subir o extrato do banco e
  o sistema casa por valor+data, do mesmo jeito que já casa boleto com nota.
- Enquanto não houver baixa, todo relatório de "a pagar" nasce errado.

### A2. 60% das autorizadas não têm vencimento
```
autorizadas a pagar          654
   sem data de vencimento    394  (60%)
   já vencidas                86
   sem o boleto anexado      636  (97%)
```
Sem data, o semáforo de urgência não ordena nada e a fila é uma lista
alfabética de dívidas. As 86 vencidas passaram sem ninguém ser avisado.

### A3. O sino NÃO avisa vencimento
`lib/avisos.ts` só tem lembrete de vencimento para **contas recorrentes**. Uma
nota comum que vence amanhã não gera aviso nenhum. Num sistema de contas a
pagar, esse é o alerta mais óbvio que existe — e ele não existe.

**Proposta:** aviso `vencendo` (3 dias antes) e `vencida` (crítico) no cron
diário, reusando `lib/semaforo.ts`, que já classifica urgência.

### A4. Valor de boleto sem trava de plausibilidade
Boletos que **casaram** com uma nota (valor conferido) vão até R$ 4.981.
Boletos não casados registram até **R$ 946.480.300,14**, média de R$ 63 mi —
leitura falsa, em que números soltos viraram "linha digitável".
*Corrigido hoje no merge* (teto de R$ 1 mi + DV geral), mas **os registros
antigos continuam com os valores absurdos** — precisa de uma limpeza.

---

## 🟠 B — Ruído que ensina a ignorar o sistema

### B1. 698 avisos abertos; 460 são log que nunca some
```
estoque_acao     247 (log)     boleto_pendente  122
envio_agendado   130 (log)     sla_parada        76
lote_concluido    41           boleto_casado     40 (log)
```
A poda de 28/07 classificou os "log" pra não contarem no badge — certo — mas
**nada os arquiva**. A aba Atividade cresce para sempre e vira lixo eletrônico.

**Proposta:** retenção. Aviso de nível `log` com mais de 30 dias vira
arquivado no cron. Histórico continua no banco; a tela para de acumular.

### B2. 43 dos 76 avisos "SLA parada" são de notas já respondidas
O aviso nasce quando a nota está parada e **nunca se apaga quando o motivo
some**. O usuário abre o sino, vê 76 cobranças, descobre que 43 não existem
mais — e aprende a não confiar no sino.

**Proposta:** todo gerador de aviso precisa do par "resolvedor". No cron:
arquivar `sla_parada` cuja nota saiu de `enviada_gestor`; idem para
`boleto_pendente` cujo anexo saiu de pendente. É a regra que faltou desde o
começo — **aviso sem condição de saída é dívida**.

---

## 🟠 C — Automação construída e desligada

### C1. Zero regras ativas
O motor de regras (Fase 4) está completo: condições, teto, kill switch,
backtest no histórico, relatório, sugestões automáticas. **`regras ativas = 0`.**
Em 29/07 o sistema já oferecia 12 sugestões prontas tiradas do histórico.

Não é para ligar auto-aprovação (recusada, e a recusa continua valendo). Mas
regra que só **classifica categoria, define aprovador e calcula vencimento**
elimina trabalho sem decidir dinheiro — e isso está parado.

### C2. 63% dos fornecedores sem aprovador padrão
```
fornecedores                       380
   sem aprovador e sem rota        239  (63%)
```
Cada nota desses fornecedores exige roteamento manual. O sistema já sabe
sugerir pelo histórico (o selo azul "padrão observado"), mas não há um lugar
onde você promova todos de uma vez.

**Proposta:** tela "Fornecedores sem aprovador", ordenada por nº de notas, com
o padrão observado já preenchido e um botão "confirmar todos".

### C3. 99,6% das notas sem categoria
```
notas 852 · sem categoria 849
```
Isto foi apontado em 26/07 e continua igual. Três lentes do Custo (gasto por
categoria, melhor fornecedor por categoria, consolidação regional por
categoria×UF) estão **cegas** — existem, funcionam, e não têm dado.

A ferramenta de categorizar em lote existe (`/api/custo/categorizar`) e mostrou
que classificar ~10 fornecedores cobre a maior parte do gasto. Ninguém rodou.

---

## 🟡 D — Segurança e acesso

### D1. 7 aprovadores ativos sem PIN
Sem PIN, quem tiver o link do WhatsApp **abre a fila inteira daquele aprovador
e aprova**, e ainda baixa os documentos (o passe de arquivo só é exigido de
quem tem PIN). O link tem 256 bits, mas circula em conversa de WhatsApp, que é
encaminhável.

**Proposta:** PIN obrigatório para aprovador novo, e um aviso no linter de
roteamento listando quem está sem.

---

## 🟡 E — Buracos práticos (o que um fiscal pede e não tem)

1. **Não exporta nada.** Zero ocorrências de CSV/exportação no código. Todo o
   dado de 852 notas está preso na tela — para lançar na contabilidade ou
   conferir no Excel, é digitação manual. É o pedido nº 1 de qualquer usuário
   de AP, e o mais barato de atender.
2. **Não dá pra buscar por valor.** Chega um boleto de R$ 1.234,56 e não há
   como achar a nota por esse número (a busca cobre nº, emitente e chave).
3. **Não existe "quem pagou e quando".** Sem baixa, não há trilha de pagamento
   — só de aprovação.
4. **Não há visão por fornecedor do que está em aberto.** A ficha mostra
   histórico e score, mas não "este fornecedor tem R$ X a receber em N notas".
5. **Anexar boleto na mão é por nota.** Chegando 20 boletos no email, não há
   "arrastar 20 arquivos aqui".

---

## 🔴 F — Processo de engenharia (a causa dos erros de hoje)

**Duas versões do sistema divergiram e se sobrescreviam a cada publicação.**
Provado: `notas_json`, `casar-manual`, `?secao=` existiam só no repositório
principal; classificador de IA, guias, faturas e DANFSe só na outra linha.
Cada deploy matava metade do trabalho do outro. Produção chegou a ter **duas
migrations `0071` diferentes** aplicadas.

Isso não é acidente — é ausência de processo:
- Sem CI: nada impede publicar de qualquer worktree, em qualquer estado.
- Sem branch única: `main` não é a fonte da verdade.
- Sem numeração coordenada de migration.
- Sem teste de ponta a ponta automatizado do fluxo principal (só unitários).

**Proposta mínima:** GitHub + Action que roda `tsc` + `npm test` + build, e
deploy só a partir de `main`. Era o item "Depois" do plano original e nunca
saiu; hoje ele custou meio dia e quase perdeu trabalho.

---

## Ordem que eu faria

| # | O quê | Por quê | Tamanho |
|---|---|---|---|
| 1 | Baixa de pagamento em lote + aviso de vencimento | R$ 6,16 mi sem controle, 86 vencidas | médio |
| 2 | Resolvedor de avisos + retenção do log | o sino já não é confiável | pequeno |
| 3 | Exportar CSV (notas, a pagar, por período) | destrava o trabalho fora do sistema | pequeno |
| 4 | Categorizar em lote + promover aprovador padrão | liga 3 lentes e corta roteamento manual | pequeno |
| 5 | Limpar valores absurdos dos boletos antigos | placar mente enquanto existirem | pequeno |
| 6 | PIN obrigatório nos 7 aprovadores | acesso a documento e aprovação | pequeno |
| 7 | CI + branch única | impede o erro de hoje se repetir | médio |

Os itens 2–6 somam pouco tempo e resolvem quase todo o ruído. O item 1 é o que
transforma o AutorizaNF de "sistema de aprovação" em "sistema de contas a pagar".
