<#
  RiftSense branding patch for an existing Tauri project.

  Run from the project root (the folder that contains src-tauri\ and src\):
      powershell -ExecutionPolicy Bypass -File .\scripts\apply-branding.ps1

  What it changes (and nothing else):
    * src-tauri\tauri.conf.json : productName -> "RiftSense", windows[0].title -> "RiftSense"
    * index.html / overlay.html : <title>
  A .bak copy of each file is written first. Re-running is safe.

  The app icon is a separate, optional step (needs the Tauri CLI):
      npm run tauri icon branding\rs-emblem-1024.png
#>
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Backup($path) { if (Test-Path $path) { Copy-Item $path "$path.bak" -Force } }

$conf = Join-Path $root 'src-tauri\tauri.conf.json'
if (-not (Test-Path $conf)) { throw "Not found: $conf. Run this from the project root." }
Backup $conf
$json = Get-Content $conf -Raw | ConvertFrom-Json
$json.productName = 'RiftSense'
if ($json.app.windows -and $json.app.windows.Count -gt 0) { $json.app.windows[0].title = 'RiftSense' }
# UTF-8 without BOM, as Tauri expects.
[System.IO.File]::WriteAllText($conf, (($json | ConvertTo-Json -Depth 32) + "`n"), (New-Object System.Text.UTF8Encoding($false)))
Write-Host "tauri.conf.json: productName + window title = RiftSense"

foreach ($name in 'index.html', 'overlay.html') {
  $p = Join-Path $root $name
  if (Test-Path $p) {
    Backup $p
    $title = if ($name -eq 'overlay.html') { 'RiftSense Overlay' } else { 'RiftSense' }
    $html = Get-Content $p -Raw
    $html = [regex]::Replace($html, '<title>.*?</title>', "<title>$title</title>", 'Singleline')
    [System.IO.File]::WriteAllText($p, $html, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "$name: <title> = $title"
  }
}
Write-Host "Done. Optional: npm run tauri icon branding\rs-emblem-1024.png"
