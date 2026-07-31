#Requires -Version 5.1
<#
  Instalador guiado de ews-outlook-mcp para usuarios no tecnicos.
  Hace: valida Node.js, instala dependencias, compila, pide credenciales EWS
  y registra el servidor en la configuracion de Claude Desktop.
#>

$ErrorActionPreference = "Stop"
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $scriptDir

function Fail($msg) {
    Write-Host ""
    Write-Host "ERROR: $msg" -ForegroundColor Red
    Write-Host ""
    Read-Host "Presiona Enter para cerrar"
    exit 1
}

Write-Host "=== Instalador de ews-outlook-mcp ===" -ForegroundColor Cyan
Write-Host ""

# 1. Verificar Node.js
try {
    $nodeVersion = (node -v)
    Write-Host "Node.js detectado: $nodeVersion"
} catch {
    Fail "No se encontro Node.js instalado. Descargalo de https://nodejs.org (version LTS) e instalalo antes de continuar."
}

# 2. Instalar dependencias y compilar
Write-Host ""
Write-Host "Instalando dependencias (puede tardar un par de minutos)..."
npm install
if ($LASTEXITCODE -ne 0) { Fail "npm install fallo. Revisa el mensaje de arriba." }

Write-Host "Compilando..."
npm run build
if ($LASTEXITCODE -ne 0) { Fail "La compilacion (npm run build) fallo." }

# 3. Pedir credenciales EWS
Write-Host ""
Write-Host "=== Datos de tu cuenta de Outlook/Exchange ===" -ForegroundColor Cyan
Write-Host "(tu contrasena se guarda SOLO en este equipo, en un archivo .env local, nunca se envia a Anthropic ni a Claude)"
Write-Host ""

$defaultHost = "https://correo.tuempresa.com/EWS/Exchange.asmx"
$ewsHost = Read-Host "URL de Exchange (ej. $defaultHost)"
if ([string]::IsNullOrWhiteSpace($ewsHost)) { $ewsHost = $defaultHost }

$ewsUser = Read-Host "Tu usuario de Windows/dominio (formato DOMINIO\usuario)"
$securePwd = Read-Host "Tu contrasena de correo" -AsSecureString
$bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePwd)
$ewsPwd = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
[System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)

$envContent = @"
EWS_HOST=$ewsHost
EWS_USERNAME=$ewsUser
EWS_PASSWORD=$ewsPwd
"@
Set-Content -Path (Join-Path $scriptDir ".env") -Value $envContent -Encoding utf8
Write-Host "Credenciales guardadas en .env" -ForegroundColor Green

# 4. Registrar en Claude Desktop
Write-Host ""
Write-Host "=== Registrando en Claude Desktop ===" -ForegroundColor Cyan

$claudeConfigDir = Join-Path $env:APPDATA "Claude"
$claudeConfigPath = Join-Path $claudeConfigDir "claude_desktop_config.json"

if (-not (Test-Path $claudeConfigDir)) {
    Fail "No se encontro la carpeta de configuracion de Claude Desktop ($claudeConfigDir). Abre Claude Desktop al menos una vez antes de correr este instalador."
}

if (Test-Path $claudeConfigPath) {
    $config = Get-Content $claudeConfigPath -Raw | ConvertFrom-Json
} else {
    $config = New-Object PSObject
}
if (-not (Get-Member -InputObject $config -Name "mcpServers" -MemberType NoteProperty)) {
    $config | Add-Member -MemberType NoteProperty -Name "mcpServers" -Value (New-Object PSObject)
}

$indexPath = Join-Path $scriptDir "dist\index.js"
$serverEntry = [PSCustomObject]@{
    command = "node"
    args    = @("--openssl-legacy-provider", $indexPath)
}

if (Get-Member -InputObject $config.mcpServers -Name "ews-outlook" -MemberType NoteProperty) {
    $config.mcpServers."ews-outlook" = $serverEntry
} else {
    $config.mcpServers | Add-Member -MemberType NoteProperty -Name "ews-outlook" -Value $serverEntry
}

($config | ConvertTo-Json -Depth 10) | Set-Content -Path $claudeConfigPath -Encoding utf8
Write-Host "Servidor registrado en Claude Desktop." -ForegroundColor Green

Write-Host ""
Write-Host "=== Listo ===" -ForegroundColor Cyan
Write-Host "Cierra Claude Desktop por completo (icono en la bandeja del sistema tambien) y vuelve a abrirlo."
Write-Host "Luego deberias ver las herramientas de correo/calendario disponibles en el chat."
Write-Host ""
Read-Host "Presiona Enter para cerrar"
