<#
  Builds release\Pulse-Setup.exe: the widget with the hook, commands and skill packed inside.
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
New-Item -ItemType Directory -Force -Path $out | Out-Null
$exe = Join-Path $out 'Pulse-Setup.exe'
Copy-Item $setup $exe -Force
Write-Host "$exe  (version $version)"
Write-Host "SHA256 $((Get-FileHash $exe).Hash)"
