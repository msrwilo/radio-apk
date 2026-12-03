# Instalación única del icono de la radio en Prometeo (etapa U, 3 dic 2026). Después, todo se actualiza solo.
# Se corre UNA vez, en PowerShell abierto DENTRO de la carpeta del agente en Prometeo:
#   irm https://raw.githubusercontent.com/msrwilo/radio-apk/main/agente/bandeja/instalar.ps1 | iex
# Baja la última versión del agente de GitHub, guarda lo que reemplaza en papelera\, deja el icono arrancando con
# Windows, desactiva la tarea vieja «RadioAgente» (no la borra) y abre el icono. No toca config.json, listas ni el perfil.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$AQUI = (Get-Location).Path
function Paso($m) { Write-Host "-> $m" -ForegroundColor Cyan }
function Listo($m) { Write-Host "   $m" -ForegroundColor Green }

if (-not ((Test-Path (Join-Path $AQUI 'agente.js')) -or (Test-Path (Join-Path $AQUI 'config.json')))) {
    Write-Host "Esta carpeta no es la del agente ($AQUI). Abre la carpeta del agente, escribe powershell en la barra de direcciones y vuelve a pegar la línea." -ForegroundColor Red
    return
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Host 'Falta Node.js en esta computadora.' -ForegroundColor Red; return }

Paso 'Busco la última versión del agente en GitHub'
$rels = Invoke-RestMethod 'https://api.github.com/repos/msrwilo/radio-apk/releases?per_page=30' -Headers @{ 'User-Agent' = 'radio-instalar' } -UseBasicParsing
$u = $rels | Where-Object { $_.tag_name -match '^agente-\d+\.\d+\.\d+$' -and -not $_.draft } |
    Sort-Object { [version]($_.tag_name -replace '^agente-', '') } -Descending | Select-Object -First 1
if (-not $u) { Write-Host 'No encontré versiones del agente en GitHub.' -ForegroundColor Red; return }
$nueva = $u.tag_name -replace '^agente-', ''
$zip = $u.assets | Where-Object { $_.name -eq "agente-$nueva.zip" }
$sha = $u.assets | Where-Object { $_.name -eq "agente-$nueva.zip.sha256" }
$dact = Join-Path $AQUI 'actualizacion'; New-Item -ItemType Directory -Force -Path $dact | Out-Null
$rzip = Join-Path $dact "agente-$nueva.zip"
Invoke-WebRequest $zip.browser_download_url -OutFile $rzip -UseBasicParsing
$txt = (New-Object Net.WebClient).DownloadString($sha.browser_download_url)
if ($txt -notmatch '([0-9a-fA-F]{64})' -or (Get-FileHash $rzip -Algorithm SHA256).Hash.ToLower() -ne $Matches[1].ToLower()) { Write-Host 'El zip bajado no coincide con su SHA-256. No instalo nada.' -ForegroundColor Red; return }
$dnueva = Join-Path $dact "instalar-$nueva-$(Get-Date -Format yyyyMMdd-HHmmss)"
Expand-Archive $rzip -DestinationPath $dnueva -Force
Get-ChildItem $dnueva -Recurse -File | Unblock-File
Listo "Versión $nueva bajada y comprobada"

Paso 'Cierro el agente que está corriendo'
try { $tok = (Get-Content (Join-Path $AQUI 'bandeja.token') -Raw -ErrorAction Stop).Trim(); Invoke-RestMethod 'http://127.0.0.1:8787/api/local/cerrar' -Method Post -Headers @{ 'X-Bandeja' = $tok } -Body '{"reanudar":true}' -ContentType 'application/json' -TimeoutSec 3 | Out-Null; Start-Sleep 3 } catch {}
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'agente\.js' -and $_.CommandLine -notmatch '--simulado' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match 'Radio-Bandeja\.ps1' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep 1
Listo 'Cerrado'

Paso 'Pongo los archivos nuevos (lo reemplazado va a papelera)'
$vieja = try { ((Select-String (Join-Path $AQUI 'agente.js') -Pattern "const VERSION = '([\d.]+)'").Matches[0].Groups[1].Value) } catch { 'sin-version' }
$respaldo = Join-Path $AQUI "papelera\agente-$vieja-antes-bandeja-$(Get-Date -Format yyyyMMdd-HHmmss)"
$DATOS = '^(config\.json|estado\.json|listas.*\.json|reanudar\.json|bandeja\.token|.*\.log|perfil-edge|node_modules|papelera|actualizacion|bandeja\\bandeja\.json)'
$pkgAntes = try { (Get-FileHash (Join-Path $AQUI 'package.json')).Hash } catch { '' }
$n = 0
foreach ($f in Get-ChildItem $dnueva -Recurse -File) {
    $rel = $f.FullName.Substring($dnueva.Length + 1)
    if ($rel -match $DATOS) { continue }
    $destino = Join-Path $AQUI $rel
    if (Test-Path $destino) { $r = Join-Path $respaldo $rel; New-Item -ItemType Directory -Force -Path (Split-Path $r) | Out-Null; Copy-Item $destino $r -Force }
    New-Item -ItemType Directory -Force -Path (Split-Path $destino) | Out-Null
    Copy-Item $f.FullName $destino -Force; $n++
}
Listo "$n archivos; lo anterior ($vieja) en $respaldo"
if ($pkgAntes -ne (Get-FileHash (Join-Path $AQUI 'package.json')).Hash -or -not (Test-Path (Join-Path $AQUI 'node_modules'))) {
    Paso 'Instalo dependencias (npm install)'
    Push-Location $AQUI; cmd /c 'npm install --omit=dev'; Pop-Location
}

Paso 'Dejo el icono arrancando con Windows'
$vbs = Join-Path $AQUI 'bandeja\Abrir bandeja de la radio.vbs'
$lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'La Fortaleza Radio.lnk'
$sh = New-Object -ComObject WScript.Shell; $a = $sh.CreateShortcut($lnk)
$a.TargetPath = 'wscript.exe'; $a.Arguments = "`"$vbs`" -inicio"; $a.WorkingDirectory = $AQUI; $a.Description = 'La Fortaleza Radio (agente)'; $a.Save()
Listo $lnk
$ErrorActionPreference = 'Continue'
schtasks /Query /TN RadioAgente 2>$null | Out-Null
if ($LASTEXITCODE -eq 0) {
    schtasks /Change /TN RadioAgente /DISABLE 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) { Listo 'Tarea vieja «RadioAgente» desactivada (no borrada)' }
    else { Write-Host '   No pude desactivar la tarea «RadioAgente» (pide administrador). No pasa nada: ahora solo abre el icono.' -ForegroundColor Yellow }
}

Paso 'Abro el icono'
Start-Process wscript.exe -ArgumentList "`"$vbs`""
Write-Host "`nListo. Busca el icono redondo de la radio junto al reloj (puede estar en la flechita ^). Clic derecho para el menú." -ForegroundColor Green
