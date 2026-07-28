# =============================================================
# subir-certificado.ps1 - envia o certificado A1 (.pfx) pro Cloudflare
# (mTLS) para o robo de NF-e na nuvem consultar a SEFAZ 24/7.
#
# COMO USAR (na pasta apps\api):
#   .\scripts\subir-certificado.ps1
#   -> ele pergunta o caminho do .pfx e a SENHA (digitada na tela,
#      nao fica salva em lugar nenhum), converte para PEM em uma pasta
#      temporaria, faz o upload via wrangler e APAGA os temporarios.
#   -> no final ele imprime o certificate_id: e ele que entra no
#      wrangler.toml em [[mtls_certificates]].
#
# O certificado NAO sai da sua conta Cloudflare (a mesma do banco/site).
# O .pfx original continua intacto no seu disco e no Windows.
# =============================================================

$ErrorActionPreference = 'Stop'

$pastaApi = Split-Path -Parent $PSScriptRoot
Set-Location $pastaApi

# ---- 1. caminho do .pfx ----
$padrao = 'C:\Users\Usuario\Documents\Modelos Personalizados do Office\Certificado Digital Barbieri SP - 06_10_2025 a 06_10_2026.pfx'
$caminho = Read-Host "Caminho do .pfx (Enter = usar o encontrado: $padrao)"
if ([string]::IsNullOrWhiteSpace($caminho)) { $caminho = $padrao }
if (-not (Test-Path $caminho)) { Write-Host "ERRO: arquivo nao encontrado: $caminho" -ForegroundColor Red; exit 1 }

# ---- 2. senha (só em memoria) ----
$senhaSegura = Read-Host 'Senha do .pfx' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($senhaSegura)
$senha = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)

# ---- 3. converter pfx -> PEM (node-forge, instalado numa pasta temporaria) ----
$pastaTemp = Join-Path $env:TEMP ("cert-conv-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force $pastaTemp | Out-Null
try {
    Write-Host 'Preparando conversor (node-forge)...'
    Push-Location $pastaTemp
    npm init -y *> $null
    npm install node-forge@1 *> $null
    Pop-Location

    $conversor = Join-Path $pastaTemp 'converte.js'
    @'
const forge = require(require('path').join(process.cwd(), 'node_modules', 'node-forge'));
const fs = require('fs');
const [,, pfxPath, outDir] = process.argv;
const senha = process.env.PFX_SENHA || '';
const der = fs.readFileSync(pfxPath).toString('binary');
const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(der), false, senha);

let chave = null;
for (const tipo of [forge.pki.oids.pkcs8ShroudedKeyBag, forge.pki.oids.keyBag]) {
  const bags = p12.getBags({ bagType: tipo })[tipo] || [];
  if (bags.length > 0 && bags[0].key) { chave = bags[0].key; break; }
}
if (!chave) { console.error('ERRO: chave privada nao encontrada no .pfx'); process.exit(1); }

const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
const certs = certBags.map(b => b.cert).filter(Boolean);
if (certs.length === 0) { console.error('ERRO: certificado nao encontrado no .pfx'); process.exit(1); }

// A folha e o cert cujo modulo bate com a chave privada; o resto e a cadeia.
const nChave = chave.n.toString(16);
const folha = certs.find(c => c.publicKey && c.publicKey.n && c.publicKey.n.toString(16) === nChave) || certs[0];
const cadeia = [folha, ...certs.filter(c => c !== folha)];

fs.writeFileSync(outDir + '/cert.pem', cadeia.map(c => forge.pki.certificateToPem(c)).join(''));
fs.writeFileSync(outDir + '/key.pem', forge.pki.privateKeyToPem(chave));
const cn = (folha.subject.getField('CN') || {}).value || '(sem CN)';
const validade = folha.validity.notAfter.toISOString().slice(0, 10);
console.log('OK | titular: ' + cn + ' | valido ate: ' + validade);
'@ | Set-Content -Path $conversor -Encoding ascii

    Write-Host 'Convertendo...'
    $env:PFX_SENHA = $senha
    Push-Location $pastaTemp
    $saida = node $conversor $caminho $pastaTemp 2>&1
    Pop-Location
    $env:PFX_SENHA = $null
    $senha = $null
    Write-Host $saida
    if ($saida -notmatch '^OK') { Write-Host 'ERRO na conversao (senha errada?).' -ForegroundColor Red; exit 1 }

    # ---- 4. upload pro Cloudflare ----
    Write-Host 'Enviando pro Cloudflare (wrangler mtls-certificate upload)...'
    npx wrangler mtls-certificate upload --cert (Join-Path $pastaTemp 'cert.pem') --key (Join-Path $pastaTemp 'key.pem') --name sefaz-a1-barbieri

    Write-Host ''
    Write-Host 'PRONTO. Copie o certificate_id impresso acima - ele entra no' -ForegroundColor Green
    Write-Host 'wrangler.toml em [[mtls_certificates]] (o Claude faz isso).' -ForegroundColor Green
} finally {
    # ---- 5. apagar temporarios (PEM com a chave privada NAO pode sobrar) ----
    Remove-Item -Recurse -Force $pastaTemp -ErrorAction SilentlyContinue
    $env:PFX_SENHA = $null
}
