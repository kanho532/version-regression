param(
  [ValidateSet('', 'all', 'workbench', 'demo-only', 'demo', 'reports')]
  [string]$Mode = '',
  [int]$Port = 4173,
  [switch]$Check,
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

# 1. 加载 .env 或上级目录 .env（不覆盖已有环境变量，不打印密钥）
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

# 2. 检查 Node.js 与补全本地 Maven / Edge 环境
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error '未检测到 Node.js（需要 >= 20），请先安装 Node.js。'
}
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

# 3. 交互式模式选择（命令行未传 -Mode 时显示）
if (-not $Mode) {
  Write-Host ''
  Write-Host '======================================================' -ForegroundColor Cyan
  Write-Host '     版本回归分析与 AI 审查工作台 · 一键启动' -ForegroundColor Cyan
  Write-Host '======================================================' -ForegroundColor Cyan
  Write-Host '  [1] 一键全开（准备测试项目 + 启动分析台，1+2 合并，推荐）' -ForegroundColor Green
  Write-Host '  [2] 仅启动分析台（变更分析 + AI 审查 + API 日志）'
  Write-Host '  [3] 仅准备并运行测试项目（生成独立 Git 测试项目 defense-billing 并跑 Maven 测试）'
  Write-Host '  [4] 启动离线只读演示台（答辩备用，无需 Java / Maven / 网络）'
  Write-Host '  [0] 退出'
  Write-Host ''
  $choice = Read-Host '请输入选项编号 (直接回车默认 1)'
  switch ($choice.Trim()) {
    ''  { $Mode = 'all' }
    '1' { $Mode = 'all' }
    '2' { $Mode = 'workbench' }
    '3' { $Mode = 'demo-only' }
    '4' { $Mode = 'reports' }
    '0' { exit 0 }
    default {
      Write-Host '无效选项，请输入 1、2、3、4 或 0。' -ForegroundColor Red
      exit 1
    }
  }
}

if ($Mode -eq 'demo') { $Mode = 'all' }
$Reports = ($Mode -eq 'reports')

# 4. 检查依赖与 Java 分析器 JAR
if (-not (Test-Path (Join-Path $Root 'node_modules'))) {
  Write-Host '未检测到 node_modules，正在安装依赖 (npm ci)...' -ForegroundColor Yellow
  npm ci
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$jarPath = Join-Path $Root 'target\version-regression.jar'
if ((-not $Reports) -and ($Mode -ne 'demo-only') -and (-not (Test-Path $jarPath))) {
  Write-Host '未检测到 target\version-regression.jar，正在打包 Java 分析器...' -ForegroundColor Yellow
  $mvnCmd = Get-Command mvn.cmd -ErrorAction SilentlyContinue
  if (-not $mvnCmd) { $mvnCmd = Get-Command mvn -ErrorAction SilentlyContinue }
  if (-not $mvnCmd) { Write-Error '未找到 Maven，请安装 Maven 或将 apache-maven-3.9.11 放至 .local\tools。' }
  $m2 = Join-Path $Root '.local\m2'
  if (Test-Path $m2) {
    & $mvnCmd.Source -B -o "-Dmaven.repo.local=$m2" package
  } else {
    & $mvnCmd.Source -B package
  }
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

# 5. 准备独立 Git 测试项目（all / demo-only）
if (($Mode -eq 'all') -or ($Mode -eq 'demo-only')) {
  $demoDir = Join-Path (Split-Path -Parent $Root) 'defense-billing'
  Write-Host ''
  Write-Host "正在准备独立 Git 测试项目: $demoDir ..." -ForegroundColor Yellow
  node scripts/create-defense-demo.mjs $demoDir
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  Write-Host '已生成并登记独立测试项目 defense-billing（含 v1.0-baseline / v1.1-buggy / v1.2-fixed）。' -ForegroundColor Green

  if ($Mode -eq 'demo-only') {
    Write-Host ''
    Write-Host '正在使用离线 Maven 运行测试项目自带单元测试（当前位于 v1.2-fixed）...' -ForegroundColor Yellow
    $mvnCmd = Get-Command mvn.cmd -ErrorAction SilentlyContinue
    if (-not $mvnCmd) { $mvnCmd = Get-Command mvn -ErrorAction SilentlyContinue }
    if (-not $mvnCmd) { Write-Error '未找到 Maven，无法运行测试项目。' }
    $m2 = Join-Path $Root '.local\m2'
    Push-Location $demoDir
    try {
      if (Test-Path $m2) {
        & $mvnCmd.Source -B -o "-Dmaven.repo.local=$m2" test
      } else {
        & $mvnCmd.Source -B test
      }
      if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } finally {
      Pop-Location
    }
    Write-Host ''
    Write-Host "测试项目已就绪: $demoDir" -ForegroundColor Green
    exit 0
  }
  Write-Host '在工作台点击「启动 AI JUnit 审查」-> 选择项目 defense-billing 即可对比版本差别。' -ForegroundColor Green
  Write-Host ''
}

# 6. 可选环境自检
if ($Check) {
  Write-Host '正在运行环境自检...' -ForegroundColor Yellow
  if ($Reports) {
    node scripts/doctor.mjs --offline
  } else {
    node scripts/doctor.mjs
  }
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

# 7. 启动服务并自动打开浏览器
$env:PORT = "$Port"
$modeText = switch ($Mode) {
  'reports' { '离线只读演示台' }
  'all'     { '一键全开（测试项目 + 完整分析台）' }
  default   { '仅分析台（含 AI 审查）' }
}
$hasKey = [bool]$env:DEEPSEEK_API_KEY
Write-Host ("启动模式: {0} | DeepSeek API: {1}" -f $modeText, $(if ($hasKey) { '已配置' } else { '未配置（仅本地功能）' })) -ForegroundColor Green

$launchArgs = @('scripts/launch.mjs')
if ($Reports) { $launchArgs += '--reports' }
if ($NoBrowser) { $launchArgs += '--no-browser' }
node @launchArgs
