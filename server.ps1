# mood - local launcher
# Serves ./app on http://localhost:41730/ and opens it in an Edge app window.
# The server exits automatically a few seconds after the app window is closed.

param([int]$Port = 41730, [switch]$NoWindow)

$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'app'))
$url = "http://localhost:$Port/"
$profileDir = Join-Path $env:LOCALAPPDATA 'mood\edge-profile'

function Get-EdgePath {
    $candidates = @(
        "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
        "$env:LOCALAPPDATA\Microsoft\Edge\Application\msedge.exe"
    )
    foreach ($p in $candidates) { if ($p -and (Test-Path $p)) { return $p } }
    $reg = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe' -ErrorAction SilentlyContinue
    if ($reg -and $reg.'(default)') { return $reg.'(default)' }
    return $null
}

function Open-AppWindow {
    $edge = Get-EdgePath
    if (-not $edge) { Start-Process $url; return }
    $edgeArgs = @(
        "--app=$url",
        "--user-data-dir=`"$profileDir`"",
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=1360,880',
        '--autoplay-policy=no-user-gesture-required'
    )
    Start-Process -FilePath $edge -ArgumentList $edgeArgs | Out-Null
}

function Test-WindowOpen {
    $procs = Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" -ErrorAction SilentlyContinue
    foreach ($p in $procs) {
        if ($p.CommandLine -and $p.CommandLine.Contains($profileDir)) { return $true }
    }
    return $false
}

$mime = @{
    '.html' = 'text/html; charset=utf-8'
    '.css'  = 'text/css; charset=utf-8'
    '.js'   = 'application/javascript; charset=utf-8'
    '.json' = 'application/json; charset=utf-8'
    '.svg'  = 'image/svg+xml'
    '.png'  = 'image/png'
    '.jpg'  = 'image/jpeg'
    '.ico'  = 'image/x-icon'
    '.woff2' = 'font/woff2'
    '.webmanifest' = 'application/manifest+json'
}

function Send-Response($ctx) {
    $res = $ctx.Response
    try {
        $rel = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath).TrimStart('/')
        if ($rel -eq '') { $rel = 'index.html' }
        $full = [IO.Path]::GetFullPath((Join-Path $root $rel))
        $inside = $full.StartsWith($root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)
        if ($ctx.Request.HttpMethod -ne 'GET' -or -not $inside -or -not [IO.File]::Exists($full)) {
            $res.StatusCode = 404
            $bytes = [Text.Encoding]::UTF8.GetBytes('Not found')
            $res.ContentType = 'text/plain; charset=utf-8'
        } else {
            $bytes = [IO.File]::ReadAllBytes($full)
            $ext = [IO.Path]::GetExtension($full).ToLowerInvariant()
            $res.ContentType = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
        }
        $res.Headers['Cache-Control'] = 'no-cache'
        $res.ContentLength64 = $bytes.Length
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
    } catch {
        # client went away; ignore
    } finally {
        try { $res.Close() } catch {}
    }
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($url)
try {
    $listener.Start()
} catch {
    # Already running: just open another window onto the existing server.
    if (-not $NoWindow) { Open-AppWindow }
    return
}

if (-not $NoWindow) { Open-AppWindow }

$pending = $listener.GetContextAsync()
$graceUntil = (Get-Date).AddSeconds(25)
$lastCheck = Get-Date
try {
    while ($listener.IsListening) {
        if ($pending.Wait(500)) {
            $ctx = $pending.Result
            $pending = $listener.GetContextAsync()
            Send-Response $ctx
        }
        $now = Get-Date
        if (-not $NoWindow -and $now -gt $graceUntil -and ($now - $lastCheck).TotalSeconds -ge 5) {
            $lastCheck = $now
            if (-not (Test-WindowOpen)) { break }
        }
    }
} finally {
    $listener.Stop()
    $listener.Close()
}
