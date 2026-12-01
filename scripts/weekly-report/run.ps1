# Bypass weekly report runner (Windows Task Scheduler: "Bypass-Weekly-Report").
#   1. collects bot data from prod (collect-bot.js inside the music-bot container),
#   2. runs Claude Code headless with PROMPT.md to gather GA4 / Clarity / Search Console,
#      write the report page, publish it as a claude.ai artifact and post the link to #growth.
# One report per ISO week: if summary-<week>.json already exists the run is skipped,
# so the "run when available" catch-up trigger never posts twice.
# Manual run: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\weekly-report\run.ps1 [-Force]
param([switch]$Force)

$ErrorActionPreference = 'Stop'
$repo  = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$state = Join-Path $env:USERPROFILE 'weekly-reports\bypass'
New-Item -ItemType Directory -Force -Path $state | Out-Null
$log = Join-Path $state 'run.log'
function Log([string]$m) { Add-Content -Path $log -Encoding UTF8 -Value ("{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m) }

# ISO week of the last full UTC day (the week being reported).
$week = (& node -e "const d=new Date(Date.now()-864e5);const t=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()));t.setUTCDate(t.getUTCDate()+3-((t.getUTCDay()+6)%7));const y=t.getUTCFullYear();const j=new Date(Date.UTC(y,0,4));const w=1+Math.round((t-j)/864e5/7-(3-((j.getUTCDay()+6)%7))/7);process.stdout.write(y+'-W'+String(w).padStart(2,'0'))").Trim()
if (-not $week) { Log 'could not compute ISO week'; exit 1 }

$summary = Join-Path $state "summary-$week.json"
if ((Test-Path $summary) -and -not $Force) { Log "week $week already reported, skipping"; exit 0 }
Log "start week $week"

# 1. Bot data from prod.
$data = Join-Path $state "data-$week.json"
$collector = Join-Path $PSScriptRoot 'collect-bot.js'
# OpenSSH client: the Windows built-in one (System32\OpenSSH) was replaced by Microsoft.OpenSSH.Preview
# in C:\Program Files\OpenSSH. Prefer that one, then System32, then whatever 'ssh' is on PATH.
$ssh = @(
  (Join-Path $env:ProgramFiles 'OpenSSH\ssh.exe'),
  (Join-Path $env:WINDIR 'System32\OpenSSH\ssh.exe')
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $ssh) { $ssh = (Get-Command ssh.exe -ErrorAction SilentlyContinue).Source }
if (-not $ssh) { Log 'ssh.exe not found'; exit 1 }
$p = Start-Process -FilePath $ssh -ArgumentList @('-o','ConnectTimeout=20','-o','BatchMode=yes','root@83.147.54.179','docker exec -i -w /app music-bot node -') `
  -RedirectStandardInput $collector -RedirectStandardOutput $data -RedirectStandardError (Join-Path $state 'collect.err') -NoNewWindow -Wait -PassThru
if ($p.ExitCode -ne 0 -or -not (Test-Path $data) -or (Get-Item $data).Length -lt 100) {
  Log "collector failed (exit $($p.ExitCode)); continuing without bot data"
  Set-Content -Path $data -Encoding UTF8 -Value '{"fatal":"collector failed, see collect.err"}'
}
Log "bot data: $((Get-Item $data).Length) bytes"

# 2. Headless Claude.
$prompt = @"
DATA_JSON: $data
STATE_DIR: $state
WEEK: $week
REPO: $repo

Follow the instructions in $repo\scripts\weekly-report\PROMPT.md exactly.
"@
$claudeLog = Join-Path $state "claude-$week.log"
Push-Location $repo
try {
  $prompt | & claude -p --permission-mode bypassPermissions --output-format text 2>&1 | Out-File -FilePath $claudeLog -Encoding utf8
  $code = $LASTEXITCODE
} finally { Pop-Location }
Log "claude exit $code; summary exists: $(Test-Path $summary)"
if (-not (Test-Path $summary)) { exit 1 }
