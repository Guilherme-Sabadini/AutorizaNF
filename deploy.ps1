# deploy.ps1 — publica o AutorizaNF com TRAVA DE SEGURANCA.
#
# Ele so publica se tudo passar. Transforma em trava automatica os erros que
# ja derrubaram producao antes (o .env.local que assa o localhost no bundle).
#
# Uso (na RAIZ do projeto, C:\Users\Usuario\Downloads\autorizanf):
#   .\deploy.ps1            -> checa tudo e publica API + site
#   .\deploy.ps1 -Api       -> so a API
#   .\deploy.ps1 -Web       -> so o site
#   .\deploy.ps1 -Validar   -> roda TODAS as checagens mas NAO publica nada
#
# O que ele faz, em ordem, parando na primeira falha:
#   1. Guarda de lado o apps\web\.env.local (se existir) antes de buildar, e
#      DEVOLVE no final -> nunca mais assa o localhost no bundle de producao.
#   2. Roda o typecheck + os testes da API. Falhou? Para e nao publica.
#   3. Faz o build do site.
#   4. Confere o bundle final: se achar "localhost:8787" la dentro, ABORTA.
#   5. So entao publica API + site.

param(
    [switch]$Api,
    [switch]$Web,
    [switch]$Validar
)

$ErrorActionPreference = 'Stop'

$raiz     = $PSScriptRoot
$pastaApi = Join-Path $raiz 'apps\api'
$pastaWeb = Join-Path $raiz 'apps\web'
$envLocal = Join-Path $pastaWeb '.env.local'
$envGuardado = Join-Path $pastaWeb '.env.local.guardado-pelo-deploy'

# Se voce nao escolheu lado nenhum, faz os dois.
$fazApi = $Api.IsPresent -or (-not $Api.IsPresent -and -not $Web.IsPresent)
$fazWeb = $Web.IsPresent -or (-not $Api.IsPresent -and -not $Web.IsPresent)

function Parar([string]$msg) {
    Write-Host ""
    Write-Host "X ABORTADO: $msg" -ForegroundColor Red
    Write-Host "  Nada foi publicado a partir daqui." -ForegroundColor Red
    exit 1
}

function Passo([string]$msg) { Write-Host "`n== $msg ==" -ForegroundColor Cyan }

# Roda um comando nativo (npm/npx) e para se ele falhar.
function RodarNativo([string]$descricao, [scriptblock]$bloco) {
    Write-Host "-> $descricao" -ForegroundColor Yellow
    & $bloco
    if ($LASTEXITCODE -ne 0) { Parar "$descricao falhou (codigo $LASTEXITCODE)." }
}

Write-Host "== Deploy do AutorizaNF ==" -ForegroundColor Cyan
$modo = if ($Validar) { 'VALIDAR (sem publicar)' } else { 'PUBLICAR' }
$lados = @(); if ($fazApi) { $lados += 'API' }; if ($fazWeb) { $lados += 'Site' }
Write-Host "Modo: $modo  |  Lados: $($lados -join ' + ')"

# ---------------------------------------------------------------------------
# 1. Checagens da API (typecheck + testes) — fonte da verdade do back-end
# ---------------------------------------------------------------------------
if ($fazApi) {
    Passo "Checando a API (typecheck + testes)"
    Push-Location $pastaApi
    try {
        RodarNativo "typecheck da API" { npm run typecheck }
        RodarNativo "testes da API"    { npm test }
    } finally {
        Pop-Location
    }
    Write-Host "OK: API passou nas checagens." -ForegroundColor Green
}

# ---------------------------------------------------------------------------
# 2. Build do site (com o .env.local guardado de lado) + conferencia do bundle
# ---------------------------------------------------------------------------
if ($fazWeb) {
    Passo "Buildando o site (com trava do .env.local)"
    Push-Location $pastaWeb
    try {
        $guardou = $false
        if (Test-Path $envLocal) {
            Write-Host "-> Achei um .env.local. Guardando de lado durante o build..." -ForegroundColor Yellow
            if (Test-Path $envGuardado) { Remove-Item $envGuardado -Force }
            Move-Item $envLocal $envGuardado -Force
            $guardou = $true
        }

        try {
            RodarNativo "build do site" { npm run build }
        } finally {
            # Devolve o .env.local ACONTECA O QUE ACONTECER (ate se o build falhar).
            if ($guardou) {
                Move-Item $envGuardado $envLocal -Force
                Write-Host "-> .env.local devolvido no lugar." -ForegroundColor Yellow
            }
        }

        # Conferencia do bundle: nao pode conter o localhost.
        Write-Host "-> Conferindo o bundle final..." -ForegroundColor Yellow
        $arquivosJs = Join-Path $pastaWeb 'dist\assets\*.js'
        $temLocalhost = Select-String -Path $arquivosJs -Pattern 'localhost:8787' -SimpleMatch -ErrorAction SilentlyContinue
        if ($temLocalhost) {
            Parar "O bundle tem 'localhost:8787' dentro dele! Isso quebraria producao. (Provavelmente o .env.local escapou.)"
        }
        $temWorkersDev = Select-String -Path $arquivosJs -Pattern 'autorizanf-api' -SimpleMatch -ErrorAction SilentlyContinue
        if (-not $temWorkersDev) {
            Write-Host "AVISO: nao encontrei 'autorizanf-api' no bundle. Confira se a URL da API esta certa antes de confiar." -ForegroundColor Yellow
        }
        Write-Host "OK: bundle limpo (sem localhost)." -ForegroundColor Green
    } finally {
        Pop-Location
    }
}

# ---------------------------------------------------------------------------
# 3. Publicar (pula tudo se for -Validar)
# ---------------------------------------------------------------------------
if ($Validar) {
    Write-Host "`n== VALIDACAO CONCLUIDA ==" -ForegroundColor Green
    Write-Host "Tudo passou. Nada foi publicado (modo -Validar)." -ForegroundColor Green
    exit 0
}

if ($fazApi) {
    Passo "Publicando a API"
    Push-Location $pastaApi
    try {
        RodarNativo "wrangler deploy (API)" { npx wrangler deploy }
    } finally {
        Pop-Location
    }
    Write-Host "OK: API publicada." -ForegroundColor Green
}

if ($fazWeb) {
    Passo "Publicando o site"
    Push-Location $pastaWeb
    try {
        RodarNativo "wrangler pages deploy (site)" { npx wrangler pages deploy dist --project-name=autorizanf --commit-dirty=true }
    } finally {
        Pop-Location
    }
    Write-Host "OK: site publicado." -ForegroundColor Green
}

Write-Host "`n== DEPLOY CONCLUIDO ==" -ForegroundColor Green
if ($fazApi) { Write-Host "  API:  https://autorizanf-api.guilhermesabadiniii.workers.dev" }
if ($fazWeb) { Write-Host "  Site: https://autorizanf.pages.dev" }
