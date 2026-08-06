# Plano de melhoria — Boleto + canal de email (31/07/2026)

> Gerado por análise multi-agente (workflow `analise-boleto-email`, 14 agentes:
> 5 leitores mapearam os subsistemas, 4 lentes geraram 29 ideias, verificação
> adversarial por lente, síntese final). Ancorado em dados REAIS de produção.

## Dados de produção que ancoram tudo (medidos 30-31/07/2026)

- **Só 6 boletos casaram sozinhos com uma nota em ~2 semanas** (5 automáticos + 1 manual).
- **121 emails de `cte@multicte.com.br`** (CT-e) chegam e são ignorados antes de qualquer leitura.
- **41 PDFs "sem linha digitável"** (DANFE/DACTE/comprovante) ficam órfãos, sem vínculo.
- **52 anexos "ignorados"** — a maioria foto de comprovante de chapa/motorista (imagem nunca é lida).
- **Só 197 de 503 notas autorizadas (39%) têm data de vencimento**; só 5 têm o boleto em PDF.
- Quem mais manda email: multicte (121), o próprio Guilherme reencaminhando (52), redemarajo (33),
  Lucivani (29), araldi (22), truckpag (13).

---

## 1. Onde estamos (leitura da situação)

O canal `boletos@boletosbluetransportes.com` está funcionando, mas rendendo pouco perto do que poderia. Em ~2 semanas, **só 6 boletos casaram sozinhos com uma nota**. Ao mesmo tempo chegam **121 CT-e do multicte** que hoje são jogados fora antes de qualquer leitura, **41 PDFs "sem linha digitável"** que ficam órfãos, e **52 anexos "ignorados"** (a maioria foto de comprovante de chapa/motorista, não boleto).

Duas ressalvas importantes de honestidade: (a) o número "6 de 250 emails" **engana** — a maioria do que entra corretamente NÃO é boleto (CT-e, comprovante, acerto, DANFE), então a conta certa é "casados ÷ boletos de verdade", não "casados ÷ tudo"; (b) o maior modo de falha real e **crescente** é de tempo: como o robô da SEFAZ atrasa, o boleto quase sempre chega ANTES da nota, e hoje o casamento só acontece com clique manual. O plano ataca primeiro isso — o dinheiro parado por causa de timing e cliques — e deixa o "destravar 121 CT-e" (a alavanca que PARECE maior) para depois de uma investigação, porque as evidências dizem que boa parte desses 121 pode ser CT-e emitido pela própria Barbieri (que o sistema descarta com razão) ou frete que o robô já baixa.

---

## 2. Fazer já (alto ganho, baixo esforço, sem decisão pendente)

Ordenados por ganho ÷ esforço. Nenhum precisa de migration nova.

**A) Auto-reprocesso: o boleto órfão casa sozinho quando a nota chega**
- **O que é:** uma rotina automática diária (cron 03:00) que revê os boletos pendentes recentes e tenta casar de novo — sem ninguém clicar. Quando casa, arquiva o aviso pendente antigo no sino.
- **Ganho:** hoje boleto chega antes da nota (robô atrasa) e fica pendente até o Guilherme clicar "Reprocessar" um a um. Passa a resolver sozinho de noite.
- **Esforço:** baixo-médio. `casarBoletoPdf` já é reutilizável e idempotente (COALESCE nunca sobrescreve o que o admin pôs).
- **Onde mexe:** `lib/email-boletos.ts` (helper `reprocessarOrfaosDaNota`), `scheduled()` no `index.ts`. Cuidados: só pendentes com `r2_key IS NOT NULL` dos últimos ~60 dias, **pré-filtrar por CNPJ/valor ANTES** de baixar/ler o PDF (leitura é pesada), **teto por rodada** (ex.: 10). Nunca no robô — só no cron.

**B) Vincular boleto pendente à nota em 1 clique**
- **O que é:** na tela Boletos, botão "Vincular a esta nota" — o admin escolhe a nota e o vencimento entra sozinho.
- **Ganho:** hoje, pra ligar um boleto a uma nota, o Guilherme sai da tela, edita a nota na mão e volta. Vira 1 clique, com o humano confirmando (zero risco de casar errado).
- **Esforço:** baixo-médio. Reaproveita o preenchimento por COALESCE + evento + aviso do casamento automático (helper `preencherBoletoNaNota`).
- **Onde mexe:** `routes/emails.ts` (rotas: sugerir candidatas + vincular), `pages/Boletos.tsx`. **Fazer só o "vincular".** "Criar nota do boleto" fica de fora (seção 5 — perigoso).

**C) Painel honesto do canal + conserto do rótulo que mente**
- **O que é:** (1) consertar rótulos errados — hoje a tela mostra "XML — virou nota" para casos que NÃO viraram (`xml:ignorada`, `xml:nao_destinatario`) e texto técnico cru para `descartado_auto:ilegivel`; (2) placar honesto ("casados ÷ boletos de verdade", baldes por tipo) + lista dos emails barrados por remetente.
- **Ganho:** a tela para de mentir sobre o desfecho, e o Guilherme passa a VER o que tem em cada balde — é o que permite decidir com segurança sobre os 121 CT-e e a IA de imagem (seção 3).
- **Esforço:** baixo. Os 2 rótulos são minutos; os dados já existem em `emails_recebidos`/`email_anexos`.
- **Onde mexe:** `pages/Boletos.tsx` (`rotulo()`), `routes/emails.ts` (`GET /barrados`). Não prometer "1 clique libera os 121" — liberar remetente só vale pra emails futuros.

**D) Casamento blindado: por chave de acesso + zeros à esquerda no número**
- **O que é:** (1) quando o documento traz chave de acesso válida (44 dígitos, DV ok), casar direto por ela — identidade exata, mata parcela e cobrança terceirizada; (2) normalizar zero à esquerda dos dois lados no casamento por número.
- **Ganho:** mais boletos casando sozinhos, com mais certeza, menos "pendente à toa".
- **Esforço:** baixo, risco baixo. `notas.chave_acesso` é única com índice; `buscarChaveNoTexto` já valida o DV.
- **Onde mexe:** `lib/email-boletos.ts` / `lib/boleto.ts`. Manter DV válido obrigatório (sem isso, pedaço de código de barras poderia casar errado).

**E) Não perder boleto que chega DEPOIS do pagamento**
- **O que é:** incluir `enviada_financeiro` na busca de candidatas. Se a nota já foi paga, guarda só o vencimento e o arquivo como histórico, sem mexer no status nem na fila.
- **Ganho:** com "guia = nota paga" já há ~400 autorizadas; boleto que chega depois vira "pendente sem nota" sem motivo. Isso para.
- **Esforço:** baixo, sem migration.
- **Onde mexe:** `lib/email-boletos.ts` (`buscarNotasCandidatas` e `buscarNotasPorNumero`). Não incluir recusadas.

**F) Ler a linha digitável do CORPO do email (não só do anexo)**
- **O que é:** muitos boletos vêm com a linha digitável colada no corpo do email, sem PDF. Passar a ler esse texto também.
- **Ganho:** recupera boleto que hoje se perde por não ter anexo, e reforça o casamento por número.
- **Esforço:** o melhor custo-benefício da lista — zero biblioteca, zero IA (o corpo já vem pronto do leitor de email). As travas contra falso-positivo já existem.
- **Onde mexe:** `lib/email-boletos.ts`. Capar o tamanho do texto (email encaminhado arrasta a cadeia inteira) e salvar um `.txt` do corpo no R2 para trilha de auditoria.

---

## 3. Alto ganho, mas precisa de decisão do dono

**G) Os 121 CT-e do multicte — INVESTIGAR antes de construir**
- **O que é:** hoje todo email do `cte@multicte` é ignorado inteiro. A ideia: uma segunda lista de remetentes "só-XML" para ingerir esses CT-e.
- **Por que precisa de você:** o ganho pode ser **ilusório**. Como a Barbieri é transportadora, é provável que boa parte desses 121 sejam CT-e **emitidos pela própria Barbieri** (descartados com razão) ou fretes que **o robô já baixa**. A pergunta que só você responde: *o multicte é o sistema que a Barbieri usa pra EMITIR CT-e, ou são fretes de terceiro em que a Barbieri é a TOMADORA (conta a pagar de verdade)?*
- **Como decidir barato:** faça o painel (C) e abra 5–10 desses 121. Se forem frete pagável de terceiro com XML anexado, aí vale construir — **com trava sólida de tomador** (senão ingere carga que a Barbieri só transportou como se fosse conta a pagar — o pior erro possível).
- **Esforço se for pra frente:** médio. **Onde mexe:** `importar.ts` (allowlist só-XML + guard de tomador de CT-e).

**H) IA lê foto de boleto e PDF escaneado — só como SUGESTÃO**
- **O que é:** deixar a IA (Haiku, barato) ler imagens e PDFs escaneados que caem em "ignorado"/"ilegível", preenchendo campos para o admin confirmar.
- **Por que precisa de você:** a evidência diz que a maioria dessas fotos é **comprovante de chapa/motorista, não boleto**. A IA vai gerar várias "avaliações a confirmar" que você fecha à mão — pode virar ruído. Fazer o painel (C) primeiro, ver quantos dos 52 são de fato boleto, e só então decidir.
- **Trava obrigatória:** imagem é a fonte MENOS confiável — a IA **nunca** casa sozinha (foto borrada → CNPJ/valor errado → nota errada). Sempre vai pro balde "Precisam de avaliação" pro humano confirmar (casa com o item B). Automático continua só no caminho seguro (PDF com linha digitável).
- **Esforço:** médio. **Onde mexe:** `lib/ia-extracao.ts` (aceitar imagem), `lib/email-boletos.ts` (rodar em background, limitar nº de imagens). **Dependência:** `ANTHROPIC_API_KEY` ainda não está disponível nesse processador de email — precisa ser ligada ali e no reprocesso.

---

## 4. Capacidades novas a avaliar

**I) O sistema responde por email confirmando o desfecho**
- **O que é:** quando você encaminha pro `boletos@`, o Worker responde com um resuminho ("casou com a NF X" / "precisa de avaliação"). Hoje você reencaminha no escuro.
- **Ganho:** feedback imediato sem abrir o sistema.
- **Esforço:** baixo-médio, com **dúvida técnica** a testar antes de prometer (a lib que monta o email pode exigir `mimetext`/`nodejs_compat`). **Onde mexe:** `lib/email-boletos.ts` + `index.ts` (`message.reply()`). Regras: **1 resumo por email**, só em desfecho acionável, assunto que não redispare o Power Automate (senão vira loop).

**J) Casar DACTE órfão por chave e anexar à nota**
- **O que é:** quando chega um DACTE (o "papel" do CT-e) em PDF, casar pela chave e anexar como o documento visual da nota de CT-e.
- **Ganho:** é o único caso que rende — para NF-e o sistema já gera o DANFE do XML; para CT-e não existe visual gerado, e o DACTE vira o único PDF que o gestor abre no celular.
- **Por que "a avaliar":** só faz sentido **junto com G** (que traz o CT-e pra dentro). **Onde mexe:** `lib/anexos.ts` (variante com bytes) + o casamento por chave do item D. Balde próprio.

---

## 5. Descartado (e por quê — honestidade)

- **"Criar nota a partir do boleto":** o CNPJ do boleto é do beneficiário, que pode ser uma **cobradora** (≠ fornecedor), e o valor pode ser uma **parcela** (≠ total). Criaria nota errada e **duplicaria** a que o robô traz depois. Contradiz "email nunca decide". O item A cobre o caso comum sem os riscos.
- **Aprender "cobradora → fornecedor":** a premissa não bate com os dados (quem mais manda email manda a própria nota). E um único match errado grava regra permanente que se propaga (envenenamento). O casamento por chave (D) resolve com identidade exata.
- **Parcela/carnê com cronograma:** over-engineering pra 1 caso (PERIM). Pagamento é fora do sistema; parcelas seguintes já recasam por número.
- **Pedir a NF ao fornecedor por email:** inviável (envio do Cloudflare só entrega a endereços pré-verificados) e arriscado (mandar cobrança do MESMO domínio que recebe boletos pode queimar a reputação e jogar boleto legítimo no spam).
- **Anexar DANFE de NF-e órfão:** redundante — o sistema já gera o DANFE do XML. Só o DACTE (CT-e) tem valor → seção 4.
- **Tolerância de valor (±2%):** afrouxa a regra "só valor exato", que existe pra não pagar errado. Ganho pequeno. Adiado.
- **IA em toda imagem como caminho automático:** os "ilegível" são comprovantes (5 de 5 na inspeção); a versão útil (IA só como sugestão) virou o item H.
- **Índices em `email_anexos`:** otimização prematura com ~300 linhas. Adiar.

---

## Sequência sugerida

Comece por **C** (painel + rótulo — barato e destrava as decisões da seção 3), em paralelo com **A** (auto-reprocesso) e **B** (vincular em 1 clique) — os que mais mudam a rotina. Depois **D, E, F** (casamento mais forte, boleto pós-pagamento, ler o corpo), todos baratos. Só então, com o painel mostrando os baldes, decida sobre **G** (CT-e) e **H** (IA de imagem).
