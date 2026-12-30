#requires -Version 7.2
# Explicit opt-in only. The key stays in the Windows CurrentUser\My store.
[CmdletBinding()]
param([string]$CertificateSha256 = $env:AURUM_SIGNING_CERT_SHA256)

$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or $CertificateSha256 -notmatch '^[0-9a-f]{64}$') {
    throw 'Set AURUM_SIGNING_CERT_SHA256 to the SHA-256 fingerprint of your Windows code signing certificate.'
}
function Get-AurumFingerprint($Certificate) {
    if ($null -eq $Certificate) { return '' }
    return $Certificate.GetCertHashString([Security.Cryptography.HashAlgorithmName]::SHA256)
}
$matchesInStore = @(Get-ChildItem -LiteralPath Cert:\CurrentUser\My -CodeSigningCert |
    Where-Object { (Get-AurumFingerprint $_) -eq $CertificateSha256 -and $_.HasPrivateKey })
if ($matchesInStore.Count -ne 1) { throw 'Expected exactly one matching certificate with a private key.' }
$cert = $matchesInStore[0]
if ($cert.NotBefore -gt (Get-Date) -or $cert.NotAfter -lt (Get-Date)) { throw 'Certificate outside its validity period.' }

$oldTool = $env:SIGNTOOL_PATH
$oldCache = $env:ELECTRON_BUILDER_DISABLE_BUILD_CACHE
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
    $pkg = Get-Content -LiteralPath package.json -Raw | ConvertFrom-Json
    $name = $cert.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false)
    if ($name -cne $pkg.author) { throw 'Certificate name must match the publisher in package.json.' }
    if ($env:ELECTRON_BUILDER_OFFLINE -eq 'true') { throw 'A network connection is required for RFC 3161 timestamping.' }
    $tool = $oldTool ?? 'node_modules/@electron/windows-sign/vendor/signtool.exe'
    $tool = (Resolve-Path -LiteralPath $tool).Path
    $ms = Get-AuthenticodeSignature -LiteralPath $tool
    if ($ms.Status -ne 'Valid' -or $ms.SignerCertificate.Subject -notmatch '^CN=Microsoft Corporation,') {
        throw 'A valid Microsoft SignTool executable is required.'
    }
    $env:SIGNTOOL_PATH = $tool
    $env:ELECTRON_BUILDER_DISABLE_BUILD_CACHE = 'true'
    $out = $pkg.build.directories.output + '-signed'
    if ($out -notmatch '^release/[0-9A-Za-z.+-]+-signed$') { throw 'Invalid release directory.' }

    & npm.cmd run build
    if ($LASTEXITCODE) { throw 'Build failed.' }
    # SignTool identifies a certificate by its Windows thumbprint. File signatures
    # and RFC 3161 timestamps use SHA-256, as configured in package.json.
    & node node_modules/electron-builder/cli.js --win --x64 --publish never `
        "--config.directories.output=$out" --config.win.signExecutable=true `
        --config.forceCodeSigning=true "--config.win.signtoolOptions.certificateSha1=$($cert.Thumbprint)" `
        --config.win.signtoolOptions.sign=./scripts/windows-sign.mjs
    if ($LASTEXITCODE) { throw 'Packaging or signing failed.' }

    $setup = $pkg.build.nsis.artifactName
    $portable = $pkg.build.portable.artifactName
    $unpacked = Join-Path $out 'win-unpacked'
    $executables = @($setup, $portable, 'win-unpacked/Aurum.exe', 'win-unpacked/resources/native/Aurum.Meter.exe',
        'win-unpacked/resources/elevate.exe')
    foreach ($file in $executables) {
        $path = Join-Path $out $file
        $sig = Get-AuthenticodeSignature -LiteralPath $path
        if ((Get-AurumFingerprint $sig.SignerCertificate) -ne $CertificateSha256 -or
            $null -eq $sig.TimeStamperCertificate -or $sig.SignatureType -ne 'Authenticode') {
            throw "Missing or unexpected signing certificate or timestamp on $file"
        }
        # Allow only CERT_E_UNTRUSTEDROOT for our explicitly pinned self-signed
        # certificate. Use the localized Windows message. Never change root trust.
        $untrustedRoot = [ComponentModel.Win32Exception]::new([int]0x800B0109).Message.Trim()
        $expectedRootError = $cert.Issuer -eq $cert.Subject -and
            $sig.Status -in 'UnknownError','NotTrusted' -and $sig.StatusMessage.Trim() -eq $untrustedRoot
        if ($sig.Status -ne 'Valid' -and -not $expectedRootError) {
            throw "Windows verification failed on $file ($($sig.Status))"
        }
        if ($file -notlike '*/elevate.exe' -and (Get-Item -LiteralPath $path).VersionInfo.CompanyName -cne $pkg.author) {
            throw "Publisher metadata differs on $file"
        }
        Write-Output "$file  $name  Authenticode  Windows status: $($sig.Status)"
    }
    & node scripts/check-dist.mjs --signed --payloads-only
    if ($LASTEXITCODE) { throw 'The packaged payloads do not match win-unpacked.' }
    $zip = "Aurum-Folder-$($pkg.version)-x64.zip"
    $zipPath = Join-Path $out $zip
    $next = "$zipPath.$([guid]::NewGuid().ToString('N')).tmp"
    [IO.Compression.ZipFile]::CreateFromDirectory((Resolve-Path -LiteralPath $unpacked).Path, $next)
    [IO.File]::Move($next, $zipPath, $true)
    $sums = foreach ($file in @($zip, $portable, $setup)) {
        $hash = (Get-FileHash -LiteralPath (Join-Path $out $file) -Algorithm SHA256).Hash
        "$($hash.ToLowerInvariant())  $file"
    }
    $sums | Set-Content -LiteralPath (Join-Path $out 'SHA256SUMS.txt') -Encoding utf8NoBOM
    Write-Output "Windows x64 output: $out"
    Write-Output "Certificate SHA-256: $CertificateSha256"
} finally {
    $env:SIGNTOOL_PATH = $oldTool
    $env:ELECTRON_BUILDER_DISABLE_BUILD_CACHE = $oldCache
    Pop-Location
}
