# Signs a built OpenHack Windows executable with the organization's Authenticode certificate.
# Secrets come from the environment so they never appear in the command line or logs:
#   WINDOWS_CERTIFICATE_PFX_BASE64  base64 of the PFX file
#   WINDOWS_CERTIFICATE_PASSWORD    PFX password
param(
  [Parameter(Mandatory = $true)][string]$Binary,
  [string]$TimestampUrl = "http://timestamp.digicert.com"
)
$ErrorActionPreference = "Stop"
if (-not (Test-Path -LiteralPath $Binary)) { throw "Binary not found: $Binary" }
$encoded = $env:WINDOWS_CERTIFICATE_PFX_BASE64
$password = $env:WINDOWS_CERTIFICATE_PASSWORD
if (-not $encoded -or -not $password) { throw "WINDOWS_CERTIFICATE_PFX_BASE64 and WINDOWS_CERTIFICATE_PASSWORD are required" }

$temp = Join-Path ([System.IO.Path]::GetTempPath()) ("openhack-sign-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $temp | Out-Null
$pfx = Join-Path $temp "signing.pfx"
$thumbprint = $null
try {
  [System.IO.File]::WriteAllBytes($pfx, [Convert]::FromBase64String($encoded))
  $secure = ConvertTo-SecureString $password -AsPlainText -Force
  $imported = Import-PfxCertificate -FilePath $pfx -CertStoreLocation "Cert:\CurrentUser\My" -Password $secure
  $thumbprint = $imported.Thumbprint

  $signtool = Get-Command signtool.exe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
  if (-not $signtool) {
    $signtool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin" -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue |
      Where-Object { $_.FullName -match '\\x64\\signtool\.exe$' -or $_.FullName -match '\\arm64\\signtool\.exe$' } |
      Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
  }
  if (-not $signtool) { throw "signtool.exe not found; install the Windows SDK on the runner" }

  & $signtool sign /fd sha256 /tr $TimestampUrl /td sha256 /sha1 $thumbprint /d "OpenHack" $Binary
  if ($LASTEXITCODE -ne 0) { throw "signtool sign failed with exit code $LASTEXITCODE" }

  $signature = Get-AuthenticodeSignature -LiteralPath $Binary
  if ($signature.Status -ne "Valid") { throw "Signature verification failed: $($signature.Status) $($signature.StatusMessage)" }
  Write-Host "Signed and verified: $Binary ($thumbprint)"
} finally {
  Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
  if ($thumbprint) {
    Remove-Item -LiteralPath "Cert:\CurrentUser\My\$thumbprint" -Force -ErrorAction SilentlyContinue
  }
}
