<#
  Pulse uninstaller. Reverses install.ps1:
  - removes only Pulse's hooks and allow rule from ~/.claude/settings.json (shows the diff, asks, backs up)
      -RestoreBackup instead puts back the settings.json saved at install time, word for word
      (this also drops any setting or permission you added after installing)
  - removes the 4 slash commands and the pulse skill (only if they are Pulse's own files)
  - quits the widget, removes it from Windows start-up and offers to run its uninstaller
  - asks before deleting ~/.pulse (tracked projects + status). Your project folders,
    .progress.json files and CLAUDE.md sections are never touched.

  Usage:  powershell -ExecutionPolicy Bypass -File uninstall.ps1 [-Yes] [-RestoreBackup] [-KeepData]
#>
param([switch]$Yes, [switch]$RestoreBackup, [switch]$KeepData)
$ErrorActionPreference = 'Stop'
$repo = $PSScriptRoot
$userHome = $env:USERPROFILE
$pulseHome = Join-Path $userHome '.pulse'
$claudeDir = Join-Path $userHome '.claude'
$settings = Join-Path $claudeDir 'settings.json'

function Ask($question) {
  if ($Yes) { return $true }
  return (Read-Host "$question (y/N)") -match '^(y|yes)$'
}
function Remove-IfOurs($installed, $original) {
  if (-not (Test-Path $installed)) { return }
  if ((Test-Path $original) -and (Get-FileHash $installed).Hash -eq (Get-FileHash $original).Hash) {
    Remove-Item $installed -Force; Write-Host "  removed $installed"
  } elseif (Ask "  $installed was changed since install. Remove it anyway?") {
    Remove-Item $installed -Force; Write-Host "  removed $installed"
  } else { Write-Host "  kept $installed"; return }
  # install.ps1 backed up a file of yours with the same name: put it back
  $backup = Get-ChildItem "$installed.bak-pulse-*" -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -First 1
  if ($backup) { Move-Item $backup.FullName $installed; Write-Host "  restored your own $(Split-Path $installed -Leaf)" }
}

Write-Host "`n[1/4] Hooks in settings.json" -ForegroundColor Cyan
if ($RestoreBackup) {
  $backup = Get-ChildItem "$settings.pulse-backup-*" -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -First 1
  if (-not $backup) { Write-Host '  no Pulse backup found; nothing restored' -ForegroundColor Yellow }
  elseif (Ask "  Restore $($backup.Name)? Anything you changed in settings.json since then is lost.") {
    Copy-Item $settings "$settings.before-restore-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
    Copy-Item $backup.FullName $settings -Force
    Write-Host "  restored $($backup.Name)"
  }
} else {
  $pulseJs = Join-Path $pulseHome 'pulse.js'
  if (-not (Test-Path $pulseJs)) { $pulseJs = Join-Path $repo 'cli\pulse.js' }
  $diff = & node $pulseJs uninstall-hooks --dry-run
  if ($diff -match 'nothing to change') { Write-Host '  no Pulse hooks found' }
  else {
    $diff | Select-Object -SkipLast 2 | ForEach-Object {
      $color = if ($_ -match '^\+') { 'Green' } elseif ($_ -match '^-') { 'Red' } else { 'Gray' }
      Write-Host "  $_" -ForegroundColor $color
    }
    if (Ask '  Remove these Pulse entries? A backup is made first.') {
      & node $pulseJs uninstall-hooks --yes | Select-Object -Last 2 | ForEach-Object { Write-Host "  $_" }
    }
  }
}

Write-Host "`n[2/4] Slash commands and skill" -ForegroundColor Cyan
foreach ($name in 'track', 'goal', 'progress', 'untrack') {
  Remove-IfOurs (Join-Path $claudeDir "commands\$name.md") (Join-Path $repo "commands\$name.md")
}
Remove-IfOurs (Join-Path $claudeDir 'skills\pulse\SKILL.md') (Join-Path $repo 'skills\pulse\SKILL.md')
$skillDir = Join-Path $claudeDir 'skills\pulse'
if ((Test-Path $skillDir) -and -not (Get-ChildItem $skillDir)) { Remove-Item $skillDir }

Write-Host "`n[3/4] Widget" -ForegroundColor Cyan
Get-Process pulse -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
$run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$entry = Get-ItemProperty $run -ErrorAction SilentlyContinue
foreach ($p in $entry.PSObject.Properties) {
  if ($p.Name -match '^pulse$' -and "$($p.Value)" -match 'pulse\.exe') {
    Remove-ItemProperty $run -Name $p.Name; Write-Host "  removed from Windows start-up ($($p.Name))"
  }
}
$uninstaller = Join-Path $env:LOCALAPPDATA 'Pulse\uninstall.exe'
if (Test-Path $uninstaller) {
  if (Ask '  Run the widget uninstaller?') { Start-Process $uninstaller -Wait }
} else { Write-Host '  widget not installed' }

Write-Host "`n[4/4] Pulse data (~/.pulse)" -ForegroundColor Cyan
if ($KeepData) { Write-Host '  kept (-KeepData)' }
elseif ((Test-Path $pulseHome) -and (Ask "  Delete $pulseHome (the list of tracked projects and their status)?")) {
  Remove-Item $pulseHome -Recurse -Force; Write-Host "  deleted $pulseHome"
} else { Write-Host "  kept $pulseHome" }

Write-Host "`nDone. Project folders, .progress.json files and CLAUDE.md sections were not touched." -ForegroundColor Green
