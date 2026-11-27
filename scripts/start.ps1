param([switch]$Foreground, [switch]$NoOpen)
$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $taskRoot
$taskNodeCommand = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $taskNodeCommand) {
  Write-Host '请先安装 Node.js 24 或更新版本：https://nodejs.org/' -ForegroundColor Yellow
  exit 1
}
$taskNode = $taskNodeCommand.Source
$taskMajor = [int](& $taskNode -p 'parseInt(process.versions.node,10)')
if ($taskMajor -lt 24) {
  Write-Host '需要 Node.js 24 或更新版本。' -ForegroundColor Yellow
  exit 1
}
if (-not (Test-Path -LiteralPath (Join-Path $taskRoot 'node_modules\whatsapp-web.js\package.json'))) {
  Write-Host '正在安装 WhatsApp 连接组件，首次安装需要联网……' -ForegroundColor Cyan
  $env:PUPPETEER_SKIP_DOWNLOAD = 'true'
  if (Test-Path -LiteralPath (Join-Path $taskRoot 'package-lock.json')) { & npm.cmd ci --no-audit --no-fund }
  else { & npm.cmd install --no-audit --no-fund }
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
if ($Foreground) {
  Write-Host '前台诊断模式：关闭此窗口会停止服务。' -ForegroundColor Yellow
  $taskArguments = @('server/main.mjs', '--connect-whatsapp')
  if (-not $NoOpen) { $taskArguments += '--open' }
  & $taskNode @taskArguments
} else {
  Write-Host '正在检查并启动后台服务……' -ForegroundColor Cyan
  $taskArguments = @('server/service.mjs', 'start')
  if ($NoOpen) { $taskArguments += '--no-open' }
  & $taskNode @taskArguments
}
exit $LASTEXITCODE
