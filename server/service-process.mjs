import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

const run = promisify(execFile);

/** Only return ownership metadata; never expose another process's arguments. */
export async function inspectWindowsService(pid, script) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  const command = `
$ErrorActionPreference = 'Stop'
$taskPidValue = [int]$env:HAIQIAO_INSPECT_PID
$taskProcess = Get-CimInstance Win32_Process -Filter "ProcessId=$taskPidValue"
if (-not $taskProcess) { 'null'; exit 0 }
$taskPattern = '(?:^|\\s|\")' + [regex]::Escape($env:HAIQIAO_INSPECT_SCRIPT) + '(?:\"|\\s|$)'
$taskDaemon = $false
if ($taskProcess.Name -ieq $env:HAIQIAO_INSPECT_EXE) {
  if (-not $taskProcess.CommandLine) { throw 'Process arguments unavailable' }
  $taskDaemon = $taskProcess.CommandLine -match $taskPattern -and $taskProcess.CommandLine -match '(?:^|\\s)--daemon(?:\\s|$)'
}
[PSCustomObject]@{pid=$taskProcess.ProcessId;isDaemon=[bool]$taskDaemon;startedAt=$taskProcess.CreationDate.ToUniversalTime().ToString('o')} | ConvertTo-Json -Compress
`;
  try {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
      windowsHide: true, timeout: 8000, maxBuffer: 16384,
      env: { ...process.env, HAIQIAO_INSPECT_PID: String(pid), HAIQIAO_INSPECT_SCRIPT: script, HAIQIAO_INSPECT_EXE: path.basename(process.execPath) },
    });
    const result = JSON.parse(stdout.trim());
    if (result === null) return null;
    if (result.pid !== pid || typeof result.isDaemon !== 'boolean' || !Number.isFinite(Date.parse(result.startedAt))) throw new Error('Invalid process observation');
    return result;
  } catch {
    throw new Error('暂时无法核实客服后台进程归属，请稍后重新运行启动文件。旧记录与其他进程均未更改。');
  }
}

export function matchesServiceProcess(state, observed) {
  if (!state || !observed || state.pid !== observed.pid || observed.isDaemon !== true) return false;
  const started = Date.parse(observed.startedAt);
  if (!Number.isFinite(started)) return false;
  if (state.processStartedAt !== undefined) return state.processStartedAt === observed.startedAt;
  // An older lock has no birth token. A newer process cannot be its owner.
  const written = Date.parse(state.updatedAt);
  return Number.isFinite(written) && started <= written;
}
