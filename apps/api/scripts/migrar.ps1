# migrar.ps1 — aplica só as migrations PENDENTES no banco D1 (autorizanf-db),
# controlando pelo registro na tabela _migrations (criada pela 0008).
#
# Uso (na pasta apps\api):
#   .\scripts\migrar.ps1           -> banco REMOTO (produção)
#   .\scripts\migrar.ps1 -Local    -> banco local do wrangler dev
#
# Regras:
#   - Nunca edite migration já aplicada; mudança nova = arquivo novo numerado.
#   - A 0008 registra o baseline (0001..0008). Se a _migrations não existir,
#     o script manda aplicar a 0008 primeiro e para — ele NÃO tenta re-aplicar
#     migrations antigas num banco que já tem as tabelas.

param([switch]$Local)

$ErrorActionPreference = 'Stop'
$banco = 'autorizanf-db'
$alvo = if ($Local) { '--local' } else { '--remote' }

$pastaApi = Split-Path -Parent $PSScriptRoot
$pastaMigrations = Join-Path $pastaApi 'migrations'

function Invoke-D1Json([string]$comando) {
    $saida = & npx wrangler d1 execute $banco $alvo --command $comando --json 2>$null
    if ($LASTEXITCODE -ne 0) { return $null }
    # O wrangler às vezes imprime avisos antes do JSON — pega do 1º '[' em diante
    $textoBruto = ($saida -join "`n")
    $inicio = $textoBruto.IndexOf('[')
    if ($inicio -lt 0) { return $null }
    return ($textoBruto.Substring($inicio) | ConvertFrom-Json)
}

Write-Host "== Migrations do $banco ($(if ($Local) { 'LOCAL' } else { 'REMOTO' })) ==" -ForegroundColor Cyan

# 1. A tabela de controle existe?
$controle = Invoke-D1Json "SELECT nome FROM _migrations ORDER BY nome"
if ($null -eq $controle) {
    # Banco ZERADO (nem a tabela gestores existe)? Ai e instalacao nova:
    # cria o controle e aplica tudo desde a 0001. Banco COM dados mas sem
    # controle e outra historia - a 0008 registra o baseline correto.
    $temGestores = Invoke-D1Json "SELECT name FROM sqlite_master WHERE type='table' AND name='gestores'"
    $bancoZerado = $true
    foreach ($bloco in $temGestores) { if ($bloco.results.Count -gt 0) { $bancoZerado = $false } }
    if (-not $bancoZerado) {
        Write-Host "Este banco TEM dados mas nao tem a tabela _migrations." -ForegroundColor Yellow
        Write-Host "Aplique a 0008 primeiro (ela cria o controle e registra o baseline 0001..0008)."
        exit 1
    }
    Write-Host "Banco zerado - criando o controle e aplicando tudo desde a 0001." -ForegroundColor Yellow
    & npx wrangler d1 execute $banco $alvo --command "CREATE TABLE IF NOT EXISTS _migrations (nome TEXT PRIMARY KEY, aplicada_em TEXT NOT NULL DEFAULT (datetime('now')))" | Out-Null
    if ($LASTEXITCODE -ne 0) { Write-Host "Falha ao criar a _migrations." -ForegroundColor Red; exit 1 }
    $controle = @()
}

$aplicadas = @()
foreach ($bloco in $controle) {
    foreach ($linha in $bloco.results) { $aplicadas += $linha.nome }
}
Write-Host "Ja aplicadas: $($aplicadas.Count)"

# 2. Lista os arquivos e aplica as pendentes, em ordem
$arquivos = Get-ChildItem $pastaMigrations -Filter '*.sql' | Sort-Object Name
$pendentes = $arquivos | Where-Object { $aplicadas -notcontains $_.Name }

if ($pendentes.Count -eq 0) {
    Write-Host "Nada pendente - banco em dia." -ForegroundColor Green
    exit 0
}

foreach ($arquivo in $pendentes) {
    Write-Host "Aplicando $($arquivo.Name)..." -ForegroundColor Yellow
    if ($Local) {
        # Local: --file funciona direto (nao passa pela API da Cloudflare)
        & npx wrangler d1 execute $banco $alvo --file $arquivo.FullName
    } else {
        # Remoto: o --file usa o endpoint /import, que recusa o token OAuth
        # desta conta (erro 10000, visto em 08/07/2026). Vai por --command
        # (endpoint /query), com o SQL achatado numa linha so — argumento
        # multi-linha nao sobrevive ao npx no Windows. Por isso as migrations
        # deste projeto so usam comentario de LINHA INTEIRA (removidos aqui).
        $linhas = Get-Content $arquivo.FullName -Encoding UTF8 | Where-Object { $_.Trim() -notmatch '^--' }
        $sql = ($linhas -join ' ')
        & npx wrangler d1 execute $banco $alvo --command $sql
    }
    if ($LASTEXITCODE -ne 0) {
        Write-Host "FALHOU em $($arquivo.Name) - parando aqui. Nada depois dela foi aplicado." -ForegroundColor Red
        exit 1
    }
    & npx wrangler d1 execute $banco $alvo --command "INSERT OR IGNORE INTO _migrations (nome) VALUES ('$($arquivo.Name)')" | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Host "A migration rodou mas o REGISTRO falhou - registre a mao antes de rodar de novo:" -ForegroundColor Red
        Write-Host "  npx wrangler d1 execute $banco $alvo --command `"INSERT INTO _migrations (nome) VALUES ('$($arquivo.Name)')`""
        exit 1
    }
    Write-Host "OK: $($arquivo.Name)" -ForegroundColor Green
}

Write-Host "Concluido." -ForegroundColor Green
