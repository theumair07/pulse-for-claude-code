<#
  Pulse installer.
  1. Copies the CLI + hook to ~/.pulse (your tracked projects and status files are never touched)
  2. Installs the slash commands (/track /goal /progress /untrack) and the "pulse" skill
  3. Merges Pulse's hooks into ~/.claude/settings.json: shows the diff, asks, backs up, then writes
  4. Offers to run the widget installer

  Usage:  powershell -ExecutionPolicy Bypass -File install.ps1 [-Yes] [-SkipWidget]
#>
param(
  [switch]$Yes,        # don't ask, apply everything
  [switch]$SkipWidget  # only the CLI, commands, skill and hooks
)
$ErrorActionPreference = 'Stop'
$repo = $PSScriptRoot
$userHome = $env:USERPROFILE
$pulseHome = Join-Path $userHome '.pulse'
$claudeDir = Join-Path $userHome '.claude'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'

function Step($n, $text) { Write-Host "`n[$n/4] $text" -ForegroundColor Cyan }
function Ask($question) {
  if ($Yes) { return $true }
  return (Read-Host "$question (y/N)") -match '^(y|yes)$'
}
function Copy-Safely($from, $to) {
  # back up a different file with the same name before replacing it
  if ((Test-Path $to) -and ((Get-FileHash $to).Hash -ne (Get-FileHash $from).Hash)) {
    Copy-Item $to "$to.bak-pulse-$stamp"
    Write-Host "  backed up your existing $(Split-Path $to -Leaf) to $(Split-Path $to -Leaf).bak-pulse-$stamp"
  }
  Copy-Item $from $to -Force
}

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw 'Node.js was not found on PATH. Install it from https://nodejs.org and run this again.' }
$nodeMajor = [int]((& node --version) -replace '^v(\d+).*', '$1')
if ($nodeMajor -lt 20) { throw "Pulse needs Node.js 20 or newer; this PC has $(& node --version). Update it from https://nodejs.org." }
Write-Host "Pulse installer  (node: $($node.Source))"

Step 1 "CLI and hook -> $pulseHome"
New-Item -ItemType Directory -Force -Path (Join-Path $pulseHome 'lib') | Out-Null
Copy-Item (Join-Path $repo 'cli\pulse.js') $pulseHome -Force
Copy-Item (Join-Path $repo 'cli\lib\*.js') (Join-Path $pulseHome 'lib') -Force
Write-Host '  copied pulse.js and lib/ (projects.json, status/, presets.json were left as they are)'

Step 2 'Slash commands and the pulse skill'
$cmdDir = Join-Path $claudeDir 'commands'
New-Item -ItemType Directory -Force -Path $cmdDir | Out-Null
foreach ($f in Get-ChildItem (Join-Path $repo 'commands\*.md')) {
  Copy-Safely $f.FullName (Join-Path $cmdDir $f.Name)
  Write-Host "  /$($f.BaseName)"
}
$skillDir = Join-Path $claudeDir 'skills\pulse'
New-Item -ItemType Directory -Force -Path $skillDir | Out-Null
Copy-Safely (Join-Path $repo 'skills\pulse\SKILL.md') (Join-Path $skillDir 'SKILL.md')
Write-Host '  skill: pulse (lets you say "track this in Pulse", "mockup done", ... in any project)'

Step 3 'Hooks in ~/.claude/settings.json'
$pulseJs = Join-Path $pulseHome 'pulse.js'
$diff = & node $pulseJs install-hooks --dry-run
if ($LASTEXITCODE -ne 0) { throw "Could not read settings.json:`n$diff" }
if ($diff -match 'nothing to change') {
  Write-Host '  already installed, nothing to change'
} else {
  $diff | Select-Object -SkipLast 2 | ForEach-Object {
    $color = if ($_ -match '^\+') { 'Green' } elseif ($_ -match '^-') { 'Red' } else { 'Gray' }
    Write-Host "  $_" -ForegroundColor $color
  }
  if (Ask '  Apply these changes? A backup is made first.') {
    & node $pulseJs install-hooks --yes | Select-Object -Last 2 | ForEach-Object { Write-Host "  $_" }
  } else {
    Write-Host '  skipped. Run install.ps1 again when you are ready.' -ForegroundColor Yellow
  }
}

Step 4 'Widget'
# next to this script in a release download, or in the build folder of a source checkout
$setup = Get-ChildItem (Join-Path $repo 'Pulse_*_x64-setup.exe'), (Join-Path $repo 'widget\src-tauri\target\release\bundle\nsis\Pulse_*_x64-setup.exe') -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
if ($SkipWidget) {
  Write-Host '  skipped (-SkipWidget)'
} elseif (-not $setup) {
  Write-Host '  not built yet. Build it with:  cd widget; npm install; npm run tauri build' -ForegroundColor Yellow
} elseif (Ask "  Install the widget now ($($setup.Name))?") {
  Start-Process $setup.FullName -Wait
  Write-Host '  installed. Pulse starts from the Start menu; tick "Start with Windows" in its tray menu.'
}

Write-Host "`nDone. In any project, tell Claude: ""track this project in Pulse"" (or run /track)." -ForegroundColor Green
