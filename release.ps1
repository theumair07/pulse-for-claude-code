<#
  Builds the widget and packs release\Pulse-v<version>-windows-x64.zip: everything a user needs.
  Usage:  powershell -ExecutionPolicy Bypass -File release.ps1 [-SkipBuild]
#>
param([switch]$SkipBuild)
$ErrorActionPreference = 'Stop'
$repo = $PSScriptRoot
$widget = Join-Path $repo 'widget'
$version = (Get-Content (Join-Path $widget 'src-tauri\tauri.conf.json') -Raw | ConvertFrom-Json).version
if (-not $SkipBuild) {
  # keep the builder's own folder names out of the .exe
  $env:RUSTFLAGS = "--remap-path-prefix=$($env:USERPROFILE)=home"
  Push-Location $widget
  try {
    & npm.cmd ci; if ($LASTEXITCODE) { throw 'npm ci failed' }
    & npm.cmd run tauri build; if ($LASTEXITCODE) { throw 'the widget build failed' }
  } finally { Pop-Location }
}
$setup = Join-Path $widget "src-tauri\target\release\bundle\nsis\Pulse_$($version)_x64-setup.exe"
if (-not (Test-Path $setup)) { throw "Not built: $setup" }
$out = Join-Path $repo 'release'
$name = "Pulse-v$version-windows-x64"
$stage = Join-Path $out $name
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path (Join-Path $stage 'cli') | Out-Null
Copy-Item (Join-Path $repo 'cli\pulse.js') (Join-Path $stage 'cli')
Copy-Item (Join-Path $repo 'cli\lib') (Join-Path $stage 'cli') -Recurse
foreach ($d in 'commands', 'skills') { Copy-Item (Join-Path $repo $d) $stage -Recurse }
foreach ($f in 'install.cmd', 'install.ps1', 'uninstall.cmd', 'uninstall.ps1', 'README.md', 'LICENSE') { Copy-Item (Join-Path $repo $f) $stage }
Copy-Item $setup $stage
$zip = Join-Path $out "$name.zip"
Compress-Archive -Path $stage -DestinationPath $zip -Force
Remove-Item $stage -Recurse -Force
Write-Host "$zip"
Write-Host "SHA256 $((Get-FileHash $zip).Hash)"
