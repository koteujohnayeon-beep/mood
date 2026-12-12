# Generates the PNG app icons in app/icons (run once; results are committed).
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$out = Join-Path (Split-Path $PSScriptRoot -Parent) 'app\icons'
New-Item -ItemType Directory -Force $out | Out-Null

function New-RoundRect([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    if ($r -le 0) { $p.AddRectangle((New-Object System.Drawing.RectangleF $x, $y, $w, $h)); return $p }
    $d = $r * 2
    $p.AddArc($x, $y, $d, $d, 180, 90)
    $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $p.CloseFigure()
    return $p
}

# size: output px; corner: background corner radius ratio; scale: how big the bars are (1 = normal)
function Save-Icon([int]$size, [float]$corner, [float]$scale, [string]$name) {
    $bmp = New-Object System.Drawing.Bitmap $size, $size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.Clear([System.Drawing.Color]::Transparent)
    $bg = New-RoundRect 0 0 $size $size ($size * $corner)
    $g.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 20, 20, 24))), $bg)

    $u = $size / 256.0 * $scale
    $off = ($size - 256 * $u) / 2
    $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush (New-Object System.Drawing.PointF 0, ($off + 40 * $u)), (New-Object System.Drawing.PointF 0, ($off + 210 * $u)), ([System.Drawing.Color]::FromArgb(255, 255, 143, 92)), ([System.Drawing.Color]::FromArgb(255, 255, 77, 109))
    foreach ($b in @(@(56, 120, 80), @(100, 56, 144), @(144, 96, 104), @(188, 76, 124))) {
        $bar = New-RoundRect ($off + ($b[0] - 14) * $u) ($off + $b[1] * $u) (28 * $u) ($b[2] * $u) (14 * $u)
        $g.FillPath($brush, $bar)
    }
    $g.Dispose()
    $bmp.Save((Join-Path $out $name), [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Output "wrote $name"
}

Save-Icon 192 0.23 1.0 'icon-192.png'
Save-Icon 512 0.23 1.0 'icon-512.png'
Save-Icon 512 0 0.72 'maskable-512.png'      # full-bleed, safe zone padding for Android masks
Save-Icon 180 0 0.9 'apple-touch-icon.png'   # iOS rounds the corners itself
