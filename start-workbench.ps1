param(
  [int]$Port = 4173,
  [switch]$Check,
  [switch]$Reports,
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

Write-Host "=== 版本回归与 AI 审查工作台一键启动 ===" -ForegroundColor Cyan

# 1. 加载 .env 或上级目录 .env（不覆盖已有环境变量，不回显密钥）
foreach ($envPath in @((Join-Path $Root '.env'), (Join-Path (Split-Path -Parent $Root) '.env'))) {
  if (Test-Path $envPath) {
    Get-Content $envPath -Encoding UTF8 | ForEach-Object {
      if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+?)\s*$') {
        $name = $Matches[1]
        $val = $Matches[2].Trim('"').Trim("'")
        if (-not [Environment]::GetEnvironmentVariable($name, 'Process')) {
          [Environment]::SetEnvironmentVariable($name, $val, 'Process')
        }
      }
    }
  }
}

# 2. 检查 Node.js
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "未检测到 Node.js（需要 >= 20），请先安装 Node.js。"
}

# 3. 补全本地 Maven 与 Edge 环境变量
$localMvnBin = Join-Path $Root '.local\tools\apache-maven-3.9.11\bin'
if ((Test-Path (Join-Path $localMvnBin 'mvn.cmd')) -and ($env:Path -notlike "*$localMvnBin*")) {
  $env:Path = "$localMvnBin;$env:Path"
}
if (-not $env:PLAYWRIGHT_CHANNEL) {
  $edgeCandidates = @(
    "$env:ProgramFiles(x86)\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
  )
  if ($edgeCandidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1) {
    $env:PLAYWRIGHT_CHANNEL = 'msedge'
  }
}

# 4. 检查前端/Node 依赖与 Java 分析器 JAR
if (-not (Test-Path (Join-Path $Root 'node_modules'))) {
  Write-Host "未检测到 node_modules，正在安装依赖 (npm ci)..." -ForegroundColor Yellow
  npm ci
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$jarPath = Join-Path $Root 'target\version-regression.jar'
if ((-not $Reports) -and (-not (Test-Path $jarPath))) {
  Write-Host "未检测到 target\version-regression.jar，正在打包 Java 分析器..." -ForegroundColor Yellow
  $mvnCmd = Get-Command mvn.cmd -ErrorAction SilentlyContinue
  if (-not $mvnCmd) { $mvnCmd = Get-Command mvn -ErrorAction SilentlyContinue }
  if (-not $mvnCmd) { Write-Error "未找到 Maven，请安装 Maven 或将 apache-maven-3.9.11 放至 .local\tools。" }
  $m2 = Join-Path $Root '.local\m2'
  if (Test-Path $m2) {
    & $mvnCmd.Source -B -o "-Dmaven.repo.local=$m2" package
  } else {
    & $mvnCmd.Source -B package
  }
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

# 5. 可选环境自检
if ($Check) {
  Write-Host "正在运行环境自检..." -ForegroundColor Yellow
  if ($Reports) {
    node scripts/doctor.mjs --offline
  } else {
    node scripts/doctor.mjs
  }
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

# 6. 启动工作台并在就绪后打开浏览器
$env:PORT = "$Port"
$modeFlag = if ($Reports) { 'true' } else { 'false' }
$openFlag = if ($NoBrowser) { 'false' } else { 'true' }
$modeText = if ($Reports) { '只读实验演示模式' } else { '完整工作台（含 AI 审查）' }
$hasKey = [bool]$env:DEEPSEEK_API_KEY
Write-Host ("启动模式: {0} | DeepSeek API: {1}" -f $modeText, $(if ($hasKey) { '已配置' } else { '未配置（仅本地功能）' })) -ForegroundColor Green

$boot = @"
import { spawn } from 'node:child_process';
import { listenWorkbench } from './scripts/present.mjs';

const port = Number(process.env.PORT || 4173);
const reportsOnly = $modeFlag;
const autoOpen = $openFlag;
const server = await listenWorkbench(port, reportsOnly);
const url = 'http://127.0.0.1:' + server.address().port + '/';
console.log('工作台已就绪: ' + url + ' （按 Ctrl+C 停止服务）');
if (autoOpen && process.platform === 'win32') {
  spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
}
"@

node --input-type=module -e $boot
