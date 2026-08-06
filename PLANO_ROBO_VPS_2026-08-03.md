# Roteiro — mudar o robô de NF-e do notebook pro VPS

**Data:** 03/08/2026 · **Motivo:** o robô hoje roda no notebook do Guilherme.
Notebook desligado = nenhuma filial recebe nota. Medido em produção: vão de
**2 dias inteiros** sem rodada nenhuma (01/08 15:00 → 03/08 11:21, fim de
semana). Num VPS ele roda 24h.

> **O IP fixo não aumenta cota da SEFAZ.** O limite de 20 consultas pontuais
> por hora é por CNPJ/certificado, não por endereço. O ganho do VPS é
> **disponibilidade** (roda sempre) — não velocidade.

---

## ⛔ REGRA DE OURO

**Nunca deixar os dois robôs rodando ao mesmo tempo** (notebook + VPS). Dois
consumidores do mesmo CNPJ brigam pela mesma fila da SEFAZ e um rouba o
documento do outro — é exatamente o problema que a gente já tem com o KMM.
Na hora da virada: **primeiro desliga a tarefa do notebook, depois liga a do
VPS.**

---

## ⭐ ANÁLISE ATUALIZADA (04/08/2026)

Depois que o robô "duas marcas" foi ao ar e a SP voltou a receber, revi a real
necessidade do VPS. Três conclusões:

1. **O que o VPS RESOLVE (e é real):** rodar 24/7. No fim de semana de 01→03/08
   o notebook ficou desligado e houve um vão de ~15h SEM rodada — e um risco
   pior: se você viajar, PARA TUDO. Rodando direto, some o vão E o robô ganha
   MAIS corridas contra o KMM (quem consulta mais vezes por dia leva mais lote
   fresco antes do outro). Ou seja: ingestão mais completa, não só uptime.

2. **O que o VPS NÃO resolve:** a cota da SEFAZ (20 consNSU/h é por CNPJ, não
   por IP) e a briga com o KMM (continua sendo 1 fila por CNPJ). O IP fixo em
   si não dá nada — o robô só FALA pra fora, ninguém precisa achar ele.

3. **ALTERNATIVA de MENOR RISCO que o VPS:** rodar no **servidor da empresa**
   (`bluedb.blue.local`, sempre ligado). Ele está na MESMA classe de rede do
   notebook que já funciona — então a SEFAZ **certamente aceita** (o notebook
   prova). O VPS na nuvem tem o RISCO de ter o IP bloqueado (foi o que derrubou
   a versão Cloudflare: 520). Você pagou o VPS, então vale testar — mas se o
   teste do Passo 1 der bloqueado, o servidor da empresa é o plano B sem custo
   e sem risco de IP.

**Decisão que fica pro Guilherme:** (a) testar o IP do VPS (Passo 1) e, se
passar, mudar pra lá; OU (b) rodar no servidor da empresa (sem o teste de IP,
porque a rede já é aceita). Os dois dão 24/7. **O passo comum e inadiável é
tirar o robô da dependência do notebook ligado.** Como a SP agora é "só de hoje
pra frente", a URGÊNCIA caiu — mas o risco do vão de fim de semana continua pra
TODAS as filiais.

---

## Passo 0 — Descobrir o sistema do VPS

Quando entrar no painel do provedor, procure "Sistema Operacional" / "Imagem" /
"OS". Ou, já dentro da máquina:

- Se abriu uma **tela de área de trabalho** com menu Iniciar → é **Windows**.
- Se abriu uma **tela preta de texto** pedindo comando → é **Linux**.

Já dentro dela, o comando que responde nos dois:

```bash
uname -a
```

- Erro "não reconhecido" → **Windows**
- Responde algo como `Linux ... Ubuntu` → **Linux**

---

## Passo 1 — TESTE DECISIVO: a SEFAZ aceita o IP do VPS? 🔴

**Faça isso ANTES de qualquer outra coisa.** A Cloudflare foi bloqueada pela
SEFAZ no nível de conexão (erro 520, com e sem certificado) — foi por isso que
o robô na nuvem ficou adormecido. Um VPS **pode ou não** estar na mesma lista.
Se estiver bloqueado, todo o resto é trabalho perdido.

Rode no VPS (funciona em Windows e Linux):

```bash
curl -sS -o /dev/null -w "HTTP %{http_code}\n" --max-time 25 https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx
```

**Como ler o resultado:**

| Resposta | Significado | O que fazer |
|---|---|---|
| `HTTP 403` | ✅ **IP aceito.** É o mesmo que o notebook devolve (403 = "faltou o certificado", esperado). | Seguir pro passo 2 |
| `HTTP 200` ou `405` | ✅ IP aceito também | Seguir pro passo 2 |
| `HTTP 000` + erro de tempo/conexão | ❌ **IP bloqueado pela SEFAZ** | Parar. Testar outro provedor/região (de preferência Brasil) antes de investir |

**Referência medida no notebook em 03/08/2026: `HTTP 403` em 0,23s.**

Se der bloqueado, vale testar de novo com um VPS em **região Brasil** — o
bloqueio parece ser por reputação de datacenter, e datacenter brasileiro de
provedor comum tende a passar.

---

## Passo 2 — O certificado

O robô assina as consultas com o certificado digital A1 da empresa. **Um
certificado de qualquer CNPJ da raiz 07063949 baixa a distribuição de todas as
11 filiais** (está escrito no próprio script, linha 82).

### Qual usar

No cofre do Windows do notebook existem vários. O que serve:

| Certificado | Vence | Exportável? |
|---|---|---|
| `83680FA3…` — BARBIERI 07063949**000260** (SP) | **06/10/2026** | ✅ **Sim** (foi exportado sem senha em 27/07, é o que está na Cloudflare) |
| `74F00059…` — BARBIERI 07063949**000180** (matriz) | 17/03/2027 | ❌ Não (chave não exportável) |
| `4F71B02F…` — BARBIERI 07063949000260 | 17/03/2027 | ❓ A conferir |

➡️ **Usar o `83680FA3` (SP).** Se for esse, tem **duas consequências**:

1. **Mudar 1 linha no script:** `cUFAutor` de `'42'` (SC) pra `'35'` (SP) —
   esse campo é a UF de **quem assina**, não da filial. Linha 88.
2. ⚠️ **Vence em 06/10/2026** — ~2 meses. Marcar no calendário: quando renovar,
   trocar o arquivo no VPS. Vale já tentar o `4F71B02F` (vence 2027) pra não ter
   que fazer duas vezes.

### Como levar pro VPS

**Windows → Windows:** exportar do cofre com senha e importar no cofre do VPS
(o thumbprint continua o mesmo, o script não muda).

**Windows → Linux:** exportar como arquivo `.pfx` **com senha** e copiar. O
script passa a ler do arquivo (ver passo 4).

> 🔐 A senha do `.pfx` você digita — eu não manuseio senha. No VPS ela fica num
> arquivo de texto lido só pelo dono, do mesmo jeito que a
> `chave-importacao.txt` já funciona hoje.

---

## Passo 3 — Caso WINDOWS (o mais simples)

1. Instalar o certificado no cofre: clique duplo no `.pfx` → "Usuário Atual" →
   digitar a senha.
2. Copiar a pasta `C:\Users\Usuario\NFe-Downloader` inteira pro VPS, no mesmo
   caminho se possível (se mudar, ajustar `$pastaBase` na linha 77).
   **Levar junto:**
   - `baixar-nfe.ps1`
   - `chave-importacao.txt` (a chave de acesso à API do AutorizaNF)
   - `ultimo-nsu-*.txt` (11 arquivos — **onde cada filial parou**)
   - `recuperando-*.txt` / `recuperar-*.txt` (os buracos pendentes)
   - a pasta `xmls\` **não precisa** (é histórico; o sistema já tem as notas)
3. Rodar **uma vez na mão** e ver o log:
   ```powershell
   cd C:\Users\Usuario\NFe-Downloader
   .\baixar-nfe.ps1
   ```
4. Criar a tarefa agendada — **intervalo de 70 minutos** (é o que respeita a
   janela móvel de 60 min da SEFAZ com folga):
   ```powershell
   $acao = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -File C:\Users\Usuario\NFe-Downloader\baixar-nfe.ps1'
   $gatilho = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Minutes 70) -RepetitionDuration (New-TimeSpan -Days 3650)
   Register-ScheduledTask -TaskName 'AutorizaNF-BaixarNFe' -Action $acao -Trigger $gatilho -Description 'Baixa NF-e da SEFAZ a cada 70 min'
   ```
   > ⚠️ `RepetitionDuration` não aceita "infinito" — usar dias finitos (3650 = 10 anos).
   >
   > ⚠️ A tarefa precisa rodar **mesmo sem ninguém logado** e o certificado está
   > no cofre do **usuário**. Se der erro de certificado não encontrado, ou a
   > tarefa roda como o usuário com "executar somente quando conectado", ou o
   > certificado vai pro cofre da **máquina** (`Cert:\LocalMachine\My`) e muda a
   > linha 487 do script.

---

## Passo 4 — Caso LINUX (mais barato, um pouco mais de trabalho)

1. Instalar o PowerShell 7:
   ```bash
   sudo snap install powershell --classic
   ```
2. Criar a pasta e copiar os arquivos (mesma lista do passo 3):
   ```bash
   mkdir -p ~/nfe-downloader
   ```
3. **Três mudanças no script** (eu faço, é pequeno):
   - `$pastaBase` (linha 77) → caminho do Linux
   - leitura do certificado (linha 487): em vez do cofre do Windows
     (`Cert:\CurrentUser\My\<thumbprint>`), carregar do arquivo:
     ```powershell
     $senha = (Get-Content "$pastaBase/senha-cert.txt" -Raw).Trim()
     $cert  = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2("$pastaBase/certificado.pfx", $senha)
     ```
   - `cUFAutor` → `'35'` se usar o certificado da SP
   
   O resto do script é multiplataforma (HttpClient, XML, GZip, Base64 — tudo
   funciona igual no pwsh do Linux).
4. Testar na mão:
   ```bash
   pwsh -File ~/nfe-downloader/baixar-nfe.ps1
   ```
5. Agendar no cron a cada 70 min:
   ```bash
   crontab -e
   ```
   e acrescentar:
   ```
   */70 * * * * /snap/bin/pwsh -File /home/USUARIO/nfe-downloader/baixar-nfe.ps1 >> /home/USUARIO/nfe-downloader/cron.log 2>&1
   ```
   > ⚠️ `*/70` no cron **não funciona como esperado** (o campo de minutos vai
   > só até 59 — ele viraria "minuto 0 e minuto 70 inexistente"). O certo é
   > listar os horários, ex.: `0 */2 * * *` (a cada 2h) ou usar um `systemd
   > timer` com `OnUnitActiveSec=70min`, que é o jeito correto. **Recomendo o
   > systemd timer.**

---

## Passo 5 — A virada (ordem importa)

1. **No notebook:** desligar a tarefa
   ```powershell
   Disable-ScheduledTask -TaskName 'AutorizaNF-BaixarNFe'
   ```
   (o nome exato: `Get-ScheduledTask | Where-Object TaskName -like '*NFe*'`)
2. **Esperar a rodada em andamento terminar** (olhar o fim do `log.txt`).
3. **Copiar os arquivos de estado de novo** (`ultimo-nsu-*.txt`,
   `recuperando-*.txt`) — eles mudam a cada rodada, então a cópia tem que ser a
   última. É isso que evita rebaixar notas ou repetir trecho.
4. **No VPS:** ligar a tarefa.
5. **Conferir em 2 horas** (ver passo 6).

---

## Passo 6 — Como saber que deu certo

**a) O log do VPS** deve mostrar linhas `cStat 138` (documento encontrado) ou
`137` (nada novo), e **não** `ERRO HTTP` nem `520`.

**b) O sino do AutorizaNF**: se o robô ficar 6h sem reportar, aparece o aviso
"robô mudo". Silêncio no sino = está reportando.

**c) A consulta de verdade** (rodar daqui, no notebook):
```powershell
cd C:\Users\Usuario\Downloads\autorizanf\apps\api
npx wrangler d1 execute autorizanf-db --remote --command="SELECT cnpj, MAX(criado_em) ultima, SUM(novos) baixados FROM robo_rodadas WHERE origem='nfe' AND criado_em > datetime('now','-3 hours') GROUP BY cnpj;"
```
Tem que aparecer as 11 filiais com horário recente.

---

## Passo 7 — Se der errado, como voltar

1. No VPS: `Disable-ScheduledTask` (ou `crontab -r`).
2. No notebook: `Enable-ScheduledTask -TaskName 'AutorizaNF-BaixarNFe'`.
3. Se os arquivos de estado do notebook ficaram atrás dos do VPS, copiar os do
   VPS de volta. **Nenhuma nota se perde:** a SEFAZ guarda 90 dias, e o
   AutorizaNF recusa nota repetida (importação é idempotente).

---

## O que este roteiro NÃO resolve

A filial **SP (0002)** não recebe NF-e desde 01/08 por um motivo **diferente**
— o robô está preso raspando um buraco de 1.289 documentos a 20/hora e nunca
chega no download normal, deixando **1.342 documentos livres** parados. Isso é
conserto no código (separar as duas marcas), explicado na conversa de
03/08/2026, e é **independente** do VPS.

Ordem recomendada: **primeiro o conserto da SP** (ganho grande, 1 dia), **depois
o VPS** (ganho de confiabilidade).

E o conserto de verdade, que nenhum dos dois substitui: **só um sistema puxando
da SEFAZ por CNPJ.** Hoje o KMM e o AutorizaNF brigam pela fila da SP — as
outras 10 filiais estão limpas justamente porque o KMM não mexe nelas.
