$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$taskNodeCommand = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $taskNodeCommand) { Write-Host '未找到 Node.js。'; exit 1 }
& $taskNodeCommand.Source server/service.mjs stop
exit $LASTEXITCODE
