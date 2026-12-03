# La Fortaleza Radio - icono del agente en la bandeja de Prometeo. Etapa U (Wilo, 3 dic 2026).
# Arranca el agente sin ventana, lo vuelve a levantar si se cae, y lo actualiza solo desde GitHub (msrwilo/radio-apk,
# versiones "agente-x.y.z"). Se abre con "Abrir bandeja de la radio.vbs" (sin consola); al iniciar Windows, con -inicio.
# Diseño: WIKI de la radio, radio-prd.md §9, radio-flujo.md §8, radio-backend.md §6, radio-trd.md §9.
param([switch]$inicio, [switch]$prueba)
$ErrorActionPreference = 'Continue'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$AQUI     = Split-Path $PSScriptRoot -Parent          # carpeta del agente
$CFG      = Join-Path $PSScriptRoot 'bandeja.json'
$LOG      = Join-Path $AQUI 'bandeja.log'
$TOKEN    = Join-Path $AQUI 'bandeja.token'
$DACT     = Join-Path $AQUI 'actualizacion'
$RACT     = Join-Path $DACT 'actualizacion.json'
$PEDIDO   = Join-Path $DACT 'pedido'
$PAPELERA = Join-Path $AQUI 'papelera'
$RADIO    = 'https://lafortalezaceramica.com/radio/'
$API_VER  = if ($env:RADIO_BANDEJA_API) { $env:RADIO_BANDEJA_API } else { 'https://api.github.com/repos/msrwilo/radio-apk/releases?per_page=30' }
$ARGS_AG  = if ($env:RADIO_BANDEJA_ARGS) { " $env:RADIO_BANDEJA_ARGS" } else { '' }   # solo pruebas (--simulado)
$PUERTO   = try { $p = (Get-Content (Join-Path $AQUI 'config.json') -Raw -ErrorAction Stop | ConvertFrom-Json).puerto; if ($p) { $p } else { 8787 } } catch { 8787 }
# Lo que la actualización nunca toca (datos de Prometeo).
$DATOS    = '^(config\.json|estado\.json|listas.*\.json|reanudar\.json|bandeja\.token|.*\.log|perfil-edge|node_modules|papelera|actualizacion|bandeja\\bandeja\.json)'

# Una sola bandeja a la vez.
$mutex = New-Object Threading.Mutex($false, $(if ($prueba) { 'Global\LaFortalezaRadioBandejaPrueba' } else { 'Global\LaFortalezaRadioBandeja' }))
if (-not $mutex.WaitOne(0)) { exit }

function Log($m) { try { Add-Content -LiteralPath $LOG -Value ("{0} {1}" -f (Get-Date -Format s), $m) -Encoding UTF8 } catch {} }
function LeerCfg {
    $c = try { Get-Content -LiteralPath $CFG -Raw -ErrorAction Stop | ConvertFrom-Json } catch { $null }
    if (-not $c) { $c = [pscustomobject]@{} }
    foreach ($k in 'actualizar_solo', 'arrancar_con_windows') { if ($null -eq $c.$k) { $c | Add-Member -NotePropertyName $k -NotePropertyValue $true -Force } }
    $c
}
function GuardarCfg($c) { $c | ConvertTo-Json | Set-Content -LiteralPath $CFG -Encoding UTF8 }
$cfg = LeerCfg
if ($inicio -and -not $cfg.arrancar_con_windows) { Log 'Inicio de Windows: "Arrancar con Windows" está apagado; no arranco.'; exit }

function VersionLocal {
    $m = Select-String -LiteralPath (Join-Path $AQUI 'agente.js') -Pattern "const VERSION = '([\d.]+)'" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($m) { $m.Matches[0].Groups[1].Value } else { '0.0.0' }
}
function Token { try { (Get-Content -LiteralPath $TOKEN -Raw -ErrorAction Stop).Trim() } catch { '' } }
function Api($metodo, $ruta, $cuerpo) {
    $h = @{ 'X-Bandeja' = (Token) }
    $p = @{ Uri = "http://127.0.0.1:$PUERTO/api/$ruta"; Method = $metodo; Headers = $h; TimeoutSec = 3; UseBasicParsing = $true }
    if ($cuerpo) { $p.Body = ($cuerpo | ConvertTo-Json -Compress); $p.ContentType = 'application/json' }
    try { Invoke-RestMethod @p } catch { $null }
}
function Puerto {
    # En Windows, una conexión rechazada tarda unos 2 s en fallar; con esto se sabe en 300 ms si hay alguien escuchando.
    $c = New-Object Net.Sockets.TcpClient
    try { $r = $c.BeginConnect('127.0.0.1', $PUERTO, $null, $null); $r.AsyncWaitHandle.WaitOne(300) -and $c.Connected } catch { $false } finally { $c.Close() }
}
function Salud { if (-not (Puerto)) { return $null }; try { Invoke-RestMethod "http://127.0.0.1:$PUERTO/api/salud" -TimeoutSec 3 -UseBasicParsing } catch { $null } }
function ProcesosAgente {
    # En Prometeo solo corre un agente; las pruebas (--simulado) no se tocan.
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match 'agente\.js' -and ($prueba -or $_.CommandLine -notmatch '--simulado') -and ($_.CommandLine -match [regex]::Escape("$ARGS_AG".Trim()) ) }
}

# ---------- arrancar y cerrar el agente ----------
$script:quieto = $false        # true cuando Wilo lo cerró a propósito: no levantarlo solo
$script:arrancando = $null
$script:caidas = @()
function Arrancar {
    if (Salud) { return }
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Aviso 'No encuentro Node.js en esta computadora.' 'Error'; return }
    Log 'Arranco el agente'
    Start-Process cmd.exe -ArgumentList "/c node agente.js$ARGS_AG >> consola.log 2>&1" -WorkingDirectory $AQUI -WindowStyle Hidden
    $script:arrancando = Get-Date; $script:quieto = $false
}
function Cerrar([bool]$reanudar) {
    if (Salud) {
        [void](Api 'POST' 'local/cerrar' @{ reanudar = $reanudar })
        for ($i = 0; $i -lt 30 -and (Salud); $i++) { Start-Sleep -Milliseconds 500 }
    }
    # Agente viejo (sin local/cerrar) o que no respondió: se termina el proceso.
    if (Salud) { ProcesosAgente | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep 1 }
    $script:arrancando = $null
}
function Reiniciar { Cerrar $true; Arrancar; Aviso 'Reiniciando el agente.' 'Info' }

# ---------- transmisión (solo mirar) ----------
function Transmision {
    $n = @(Get-Process -ErrorAction SilentlyContinue | ForEach-Object { $_.ProcessName.ToLower() })
    [ordered]@{ 'FFmpeg' = ($n -contains 'ffmpeg'); 'Icecast' = ($n -contains 'icecast'); 'Túnel de Cloudflare' = ($n -contains 'cloudflared') }
}

# ---------- actualización ----------
function LeerAct { $a = $null; try { $a = Get-Content -LiteralPath $RACT -Raw -ErrorAction Stop | ConvertFrom-Json } catch {}; if ($a) { $a } else { [pscustomobject]@{} } }
function EstadoAct($h) {
    New-Item -ItemType Directory -Force -Path $DACT | Out-Null
    $a = LeerAct
    foreach ($k in $h.Keys) { $a | Add-Member -NotePropertyName $k -NotePropertyValue $h[$k] -Force }
    $a | Add-Member -NotePropertyName actual -NotePropertyValue (VersionLocal) -Force
    $a | ConvertTo-Json | Set-Content -LiteralPath $RACT -Encoding UTF8
}
function UltimaVersion {
    $rels = Invoke-RestMethod $API_VER -Headers @{ 'User-Agent' = 'radio-bandeja' } -TimeoutSec 15 -UseBasicParsing
    $rels | Where-Object { $_.tag_name -match '^agente-(\d+\.\d+\.\d+)$' -and -not $_.draft -and -not $_.prerelease } |
        ForEach-Object { [pscustomobject]@{ version = [version]($_.tag_name -replace '^agente-', ''); rel = $_ } } |
        Sort-Object version -Descending | Select-Object -First 1
}
function Buscar([bool]$aMano) {
    $actual = [version](VersionLocal)
    try { $u = UltimaVersion } catch { EstadoAct @{ estado = 'error'; error = "No pude preguntar a GitHub: $($_.Exception.Message)"; revisado = (Get-Date).ToString('s') }; if ($aMano) { Aviso 'No pude preguntar a GitHub. ¿Hay internet?' 'Warning' }; return }
    if (-not $u -or $u.version -le $actual) {
        EstadoAct @{ estado = 'al-dia'; disponible = $null; error = $null; revisado = (Get-Date).ToString('s') }
        if ($aMano) { Aviso "El agente está al día ($actual)." 'Info' }
        return
    }
    $prev = (LeerAct)
    if (-not $aMano -and $prev -and $prev.fallida -eq "$($u.version)") { return }   # ya falló una vez: solo se reintenta a mano
    EstadoAct @{ estado = 'disponible'; disponible = "$($u.version)"; error = $null; revisado = (Get-Date).ToString('s') }
    if ($cfg.actualizar_solo -or $aMano) { Aplicar $u } else { Aviso "Hay versión nueva del agente: $($u.version). Clic derecho > Actualizar." 'Info' }
}
function Aplicar($u) {
    $vieja = VersionLocal; $nueva = "$($u.version)"
    $zip = $u.rel.assets | Where-Object { $_.name -eq "agente-$nueva.zip" } | Select-Object -First 1
    $sha = $u.rel.assets | Where-Object { $_.name -eq "agente-$nueva.zip.sha256" } | Select-Object -First 1
    if (-not $zip -or -not $sha) { EstadoAct @{ estado = 'error'; error = "La versión $nueva no trae su zip o su SHA-256" }; return }
    $icono.Icon = $iconos.medio; $icono.Text = "Radio: actualizando a $nueva"
    Log "Actualizo $vieja -> $nueva"
    EstadoAct @{ estado = 'bajando'; disponible = $nueva }
    $rzip = Join-Path $DACT "agente-$nueva.zip"; $dnueva = Join-Path $DACT "agente-$nueva"
    try {
        Invoke-WebRequest $zip.browser_download_url -OutFile $rzip -UseBasicParsing -TimeoutSec 120
        $txt = (New-Object Net.WebClient).DownloadString($sha.browser_download_url)
        if ($txt -notmatch '([0-9a-fA-F]{64})') { throw 'El archivo SHA-256 no se entiende' }
        $esperado = $Matches[1].ToLower()
        $real = (Get-FileHash -LiteralPath $rzip -Algorithm SHA256).Hash.ToLower()
        if ($real -ne $esperado) { throw "El SHA-256 no coincide ($real)" }
        if (Test-Path $dnueva) { Move-Item -LiteralPath $dnueva -Destination (Join-Path $PAPELERA ("descarga-$nueva-" + (Get-Date -Format yyyyMMdd-HHmmss))) -Force }
        Expand-Archive -LiteralPath $rzip -DestinationPath $dnueva -Force
        Get-ChildItem -LiteralPath $dnueva -Recurse -File | Unblock-File
    } catch { EstadoAct @{ estado = 'error'; error = "No pude bajar la $nueva : $($_.Exception.Message)" }; Log "Falló la descarga: $($_.Exception.Message)"; Aviso "No pude bajar la versión $nueva. Sigue la $vieja." 'Warning'; return }

    EstadoAct @{ estado = 'aplicando' }
    $respaldo = Join-Path $PAPELERA "agente-$vieja"
    if (Test-Path $respaldo) { $respaldo = "$respaldo-" + (Get-Date -Format yyyyMMdd-HHmmss) }
    $pkgAntes = try { (Get-FileHash (Join-Path $AQUI 'package.json')).Hash } catch { '' }
    $bandejaAntes = (Get-FileHash -LiteralPath $PSCommandPath).Hash
    Cerrar $true
    $copiados = @()
    try {
        foreach ($f in Get-ChildItem -LiteralPath $dnueva -Recurse -File) {
            $rel = $f.FullName.Substring($dnueva.Length + 1)
            if ($rel -match $DATOS) { continue }
            $destino = Join-Path $AQUI $rel
            if (Test-Path -LiteralPath $destino) {
                $r = Join-Path $respaldo $rel; New-Item -ItemType Directory -Force -Path (Split-Path $r) | Out-Null
                Copy-Item -LiteralPath $destino -Destination $r -Force
            }
            New-Item -ItemType Directory -Force -Path (Split-Path $destino) | Out-Null
            Copy-Item -LiteralPath $f.FullName -Destination $destino -Force
            $copiados += $rel
        }
        $pkgDespues = (Get-FileHash (Join-Path $AQUI 'package.json')).Hash
        if ($pkgAntes -ne $pkgDespues -or -not (Test-Path (Join-Path $AQUI 'node_modules'))) {
            Log 'package.json cambió: npm install'
            Start-Process cmd.exe -ArgumentList '/c npm install --omit=dev >> consola.log 2>&1' -WorkingDirectory $AQUI -WindowStyle Hidden -Wait
        }
    } catch { Log "Falló al copiar: $($_.Exception.Message)" }
    Arrancar
    $bien = $false
    for ($i = 0; $i -lt 90; $i++) { Start-Sleep 1; [Windows.Forms.Application]::DoEvents(); $s = Salud; if ($s -and $s.version -eq $nueva) { $bien = $true; break } }
    if ($bien) {
        Log "Actualizado a $nueva; lo anterior en $respaldo"
        EstadoAct @{ estado = 'al-dia'; disponible = $null; error = $null; fallida = $null; aplicada = (Get-Date).ToString('s') }
        Aviso "Agente actualizado a $nueva." 'Info'
        if ((Get-FileHash -LiteralPath $PSCommandPath).Hash -ne $bandejaAntes) { Log 'La bandeja también cambió: me reinicio'; Reabrir }
        return
    }
    # Vuelta atrás: se regresan los archivos que se reemplazaron.
    Log "La $nueva no respondió en 90 s: regreso a la $vieja"
    Cerrar $false
    foreach ($rel in $copiados) {
        $r = Join-Path $respaldo $rel
        if (Test-Path -LiteralPath $r) { Copy-Item -LiteralPath $r -Destination (Join-Path $AQUI $rel) -Force }
    }
    Arrancar
    for ($i = 0; $i -lt 60 -and -not (Salud); $i++) { Start-Sleep 1; [Windows.Forms.Application]::DoEvents() }
    EstadoAct @{ estado = 'fallo'; fallida = $nueva; error = "La versión $nueva no arrancó; se regresó a la $vieja." }
    Aviso "La versión $nueva no arrancó. Regresé a la $vieja; revisa el registro." 'Error'
}
function Reabrir {
    if ($prueba) { Write-Output 'REABRIR (la bandeja cambió)'; return }
    $mutex.ReleaseMutex()
    Start-Process wscript.exe -ArgumentList "`"$(Join-Path $PSScriptRoot 'Abrir bandeja de la radio.vbs')`""
    $icono.Visible = $false; [Windows.Forms.Application]::Exit()
}

# ---------- icono ----------
function Icono($color) {
    $b = New-Object Drawing.Bitmap 16, 16
    $g = [Drawing.Graphics]::FromImage($b); $g.SmoothingMode = 'AntiAlias'
    $g.FillEllipse((New-Object Drawing.SolidBrush $color), 0, 0, 15, 15)
    $blanco = New-Object Drawing.Pen ([Drawing.Color]::White), 1.4
    $g.DrawArc($blanco, 3, 3, 9, 9, 200, 140); $g.DrawArc($blanco, 5.5, 5.5, 4, 4, 200, 140)
    $g.FillEllipse([Drawing.Brushes]::White, 6.5, 8.5, 2.5, 2.5)
    $g.Dispose(); [Drawing.Icon]::FromHandle($b.GetHicon())
}
$iconos = @{ si = (Icono ([Drawing.Color]::FromArgb(76, 175, 80))); medio = (Icono ([Drawing.Color]::FromArgb(240, 180, 40))); no = (Icono ([Drawing.Color]::FromArgb(200, 60, 50))); quieto = (Icono ([Drawing.Color]::FromArgb(150, 150, 150))) }
$icono = New-Object Windows.Forms.NotifyIcon
$icono.Icon = $iconos.medio; $icono.Text = 'La Fortaleza Radio'; $icono.Visible = -not $prueba
function Aviso($texto, $tipo) { if ($prueba) { Write-Output "AVISO [$tipo] $texto" } else { $icono.ShowBalloonTip(4000, 'La Fortaleza Radio', $texto, $tipo) } }
$menu = New-Object Windows.Forms.ContextMenuStrip
$icono.ContextMenuStrip = $menu
$icono.add_MouseClick({ param($s, $e) if ($e.Button -eq 'Left') { Start-Process $RADIO } })

function Revisar {
    $s = Salud
    if ($s) {
        $script:arrancando = $null
        $e = Api 'GET' 'local/estado'
        $icono.Icon = $iconos.si
        $linea = if (-not $e) { "Agente $($s.version)" } elseif (-not $e.conectado) { 'Abriendo Edge...' } elseif ($e.actual -and -not $e.pausado) { "Sonando: $($e.actual.titulo)" } elseif ($e.actual) { 'En pausa' } else { 'Sin nada en la cola' }
        $t = "Radio $($s.version) - $linea"; $icono.Text = $t.Substring(0, [Math]::Min(63, $t.Length))
        return $e
    }
    if ($script:quieto) { $icono.Icon = $iconos.quieto; $icono.Text = 'Radio: agente cerrado'; return $null }
    if ($script:arrancando -and ((Get-Date) - $script:arrancando).TotalSeconds -lt 60) { $icono.Icon = $iconos.medio; $icono.Text = 'Radio: arrancando el agente...'; return $null }
    # Caído: se levanta, salvo que se haya caído 3 veces en 5 minutos.
    $script:caidas = @($script:caidas | Where-Object { ((Get-Date) - $_).TotalMinutes -lt 5 })
    if ($script:caidas.Count -ge 3) { $icono.Icon = $iconos.no; $icono.Text = 'Radio: el agente no arranca'; return $null }
    if ($script:arrancando) { Log 'El agente no respondió en 60 s' }
    $script:caidas += Get-Date
    if ($script:caidas.Count -ge 3) { Log 'Tres caídas en 5 minutos: dejo de insistir'; Aviso 'El agente no arranca. Revisa el registro (clic derecho > Ver el registro).' 'Error'; $icono.Icon = $iconos.no; return $null }
    Arrancar
    $null
}

function Item($texto, $accion) { $i = $menu.Items.Add($texto); if ($accion) { $i.add_Click($accion) } else { $i.Enabled = $false }; $i }
function Separador { [void]$menu.Items.Add((New-Object Windows.Forms.ToolStripSeparator)) }
function ArmarMenu {
    $menu.Items.Clear()
    $e = Revisar; $s = Salud; $v = VersionLocal
    $t = Item "La Fortaleza Radio · agente $v" $null; $t.Font = New-Object Drawing.Font($t.Font, [Drawing.FontStyle]::Bold)
    $estado = if ($s -and $e -and $e.actual -and -not $e.pausado) { "●  Sonando: $($e.actual.titulo)" } elseif ($s -and $e -and -not $e.conectado) { '◐  Abriendo Edge...' } elseif ($s) { '●  Funcionando' + $(if ($e -and $e.actual) { ' (en pausa)' } else { '' }) } elseif ($script:quieto) { '○  Agente cerrado' } elseif ($script:caidas.Count -ge 3) { '✕  El agente no arranca' } else { '◐  Arrancando...' }
    if ($estado.Length -gt 70) { $estado = $estado.Substring(0, 69) + '…' }
    [void](Item $estado $null)
    $tr = Transmision
    $linea = ($tr.Keys | ForEach-Object { ($(if ($tr[$_]) { '●' } else { '○' })) + " $_" }) -join '   '
    [void](Item "Transmisión:  $linea" $null)
    $a = (LeerAct)
    if ($a -and $a.estado -in 'error', 'fallo' -and $a.error) { [void](Item "Actualización: $($a.error.Substring(0, [Math]::Min(60, $a.error.Length)))" $null) }
    Separador
    [void](Item 'Abrir la radio' { Start-Process $RADIO })
    if ($s) {
        $verVentana = if ($e -and $e.ventana) { 'Ocultar la ventana de Edge' } else { 'Mostrar la ventana de Edge' }
        [void](Item $verVentana { $x = Api 'GET' 'local/estado'; [void](Api 'POST' 'local/ventana' @{ accion = $(if ($x -and $x.ventana) { 'ocultar' } else { 'mostrar' }) }) })
        [void](Item 'Reiniciar el agente' { Reiniciar })
    } else {
        [void](Item 'Arrancar el agente' { $script:caidas = @(); Arrancar })
    }
    Separador
    if ($a -and $a.disponible -and [version]$a.disponible -gt [version]$v) { [void](Item $(if ($a.fallida -eq $a.disponible) { "Reintentar la $($a.disponible) (falló)" } else { "Actualizar a $($a.disponible)" }) { Buscar $true }) }
    [void](Item 'Buscar actualización ahora' { Buscar $true })
    $c1 = Item 'Actualizar solo' { $cfg.actualizar_solo = -not $cfg.actualizar_solo; GuardarCfg $cfg }; $c1.Checked = [bool]$cfg.actualizar_solo
    $c2 = Item 'Arrancar con Windows' { $cfg.arrancar_con_windows = -not $cfg.arrancar_con_windows; GuardarCfg $cfg }; $c2.Checked = [bool]$cfg.arrancar_con_windows
    Separador
    [void](Item 'Ver el registro' { Start-Process notepad.exe (Join-Path $AQUI 'registro.log') })
    [void](Item 'Abrir la carpeta' { Start-Process explorer.exe $AQUI })
    [void](Item 'Iniciar sesión de Google...' {
        $r = [Windows.Forms.MessageBox]::Show("Para entrar a YouTube con tu cuenta cierro el agente (la radio deja de responder) y abro Edge con su perfil.`n`nEntra a Google, revisa youtube.com y CIERRA Edge. Luego: clic derecho > Arrancar el agente.", 'La Fortaleza Radio', 'OKCancel', 'Information')
        if ($r -ne 'OK') { return }
        Cerrar $false; $script:quieto = $true
        Start-Process msedge -ArgumentList "--user-data-dir=`"$(Join-Path $AQUI 'perfil-edge')`"", '--no-first-run', 'https://accounts.google.com/'
    })
    Separador
    if ($s) {
        [void](Item 'Cerrar el agente' {
            $r = [Windows.Forms.MessageBox]::Show('La radio dejará de responder al Remoto hasta que lo vuelvas a arrancar. ¿Cerrar el agente?', 'La Fortaleza Radio', 'YesNo', 'Question')
            if ($r -eq 'Yes') { Cerrar $false; $script:quieto = $true; Revisar | Out-Null }
        })
    }
    [void](Item 'Salir (cierra el agente y este icono)' {
        $r = [Windows.Forms.MessageBox]::Show('Se cierran el agente y el icono. Vuelven al reiniciar Windows o abriendo "Abrir bandeja de la radio". ¿Salir?', 'La Fortaleza Radio', 'YesNo', 'Question')
        if ($r -eq 'Yes') { Log 'Salgo a pedido de Wilo'; Cerrar $false; $icono.Visible = $false; [Windows.Forms.Application]::Exit() }
    })
}
$menu.add_Opening({ ArmarMenu })

# ---------- relojes ----------
$script:ultimaBusqueda = [datetime]::MinValue
$reloj = New-Object Windows.Forms.Timer; $reloj.Interval = 5000
$reloj.add_Tick({
    $reloj.Stop()
    try {
        [void](Revisar)
        if (Test-Path -LiteralPath $PEDIDO) {
            Move-Item -LiteralPath $PEDIDO -Destination "$PEDIDO.atendido" -Force
            Log 'Actualización pedida desde la app'; Buscar $true
        } elseif (((Get-Date) - $script:ultimaBusqueda).TotalHours -ge 6) {
            $script:ultimaBusqueda = Get-Date; Buscar $false
        }
    } catch { Log "Error del reloj: $($_.Exception.Message)" }
    $reloj.Start()
})

if ($prueba) {
    # Modo de prueba (Atlas): arranca el agente, busca actualización con el GitHub de mentira y dice qué pasó.
    Log "Prueba de la bandeja (agente $(VersionLocal))"
    Arrancar
    for ($i = 0; $i -lt 60 -and -not (Salud); $i++) { Start-Sleep -Milliseconds 500 }
    Write-Output "ANTES $((Salud).version)"
    if ($env:RADIO_BANDEJA_ANTES) { & ([scriptblock]::Create($env:RADIO_BANDEJA_ANTES)) }
    Buscar ($env:RADIO_BANDEJA_AMANO -ne '0')
    Write-Output "DESPUES $((Salud).version)"
    Write-Output "ESTADO $(LeerAct | ConvertTo-Json -Compress)"
    $e = Api 'GET' 'local/estado'; Write-Output "LOCAL $($e | ConvertTo-Json -Compress)"
    ArmarMenu; foreach ($it in $menu.Items) { Write-Output "MENU $(if ($it.Text) { $it.Text } else { '----' })$(if ($it.Checked) { ' [x]' })" }
    Cerrar $false
    Write-Output "CERRADO $(-not (Salud))"
    $icono.Dispose(); try { $mutex.ReleaseMutex() } catch {}
    exit
}
Log "Bandeja abierta (agente $(VersionLocal))"
EstadoAct @{ estado = 'pendiente'; error = $null }
if (-not (Salud)) { Arrancar }
$reloj.Start()
[Windows.Forms.Application]::Run()
try { $mutex.ReleaseMutex() } catch {}
