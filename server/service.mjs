import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, writeFileSync, unlinkSync, statSync, copyFileSync } from 'node:fs';
import { spawn, fork } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { inspectWindowsService, matchesServiceProcess } from './service-process.mjs';

export const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export function serviceConfig(env = process.env, base = root) {
  const port = Number(env.PORT || 3210);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 必须在 1–65535 之间');
  const host = env.HOST || '127.0.0.1';
  const localHost = host === '::1' || host === '[::1]' ? '[::1]' : host === 'localhost' ? 'localhost' : '127.0.0.1';
  const dataDir = path.resolve(base, env.DATA_DIR || '.data');
  const runtime = path.join(dataDir, 'service');
  return { dataDir, runtime, lock: path.join(runtime, 'service.json'), stopFile: path.join(runtime, 'stop.request'), stdout: path.join(runtime, 'output.log'), stderr: path.join(runtime, 'error.log'), url: env.APP_ORIGIN || `http://${localHost}:${port}`, health: `http://${localHost}:${port}/api/health` };
}
function readState(config) { try { return JSON.parse(readFileSync(config.lock, 'utf8')); } catch { return null; } }
function alive(pid) { if (!Number.isSafeInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM' || error.code === 'EACCES'; } }
async function managedProcess(state) {
  if (!state || !alive(state.pid)) return false;
  if (process.platform !== 'win32') return true;
  return matchesServiceProcess(state, await inspectWindowsService(state.pid, fileURLToPath(import.meta.url)));
}
function remove(file) { try { unlinkSync(file); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
export async function healthStatus(config, fetchImpl = fetch) {
  let response;
  try { response = await fetchImpl(config.health, { signal: AbortSignal.timeout(1500), redirect: 'error' }); }
  catch { return 'offline'; }
  try { const body = await response.json(); return response.ok && body.ok === true && body.service === 'haiqiao-crm' ? 'ready' : 'occupied'; }
  catch { return 'occupied'; }
}
function openBrowser(url) {
  const child = process.platform === 'win32' ? spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, windowsHide: true, stdio: 'ignore' }) : spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' });
  child.on('error', () => {}); child.unref();
}

/** Supervises only this application's IPC child; never kills an arbitrary PID. */
export function supervise({ launch, isStopRequested, onState = () => {}, onFinish = () => {}, restartDelay = attempt => Math.min(30000, 1000 * 2 ** Math.min(attempt, 5)), pollMs = 500 }) {
  let worker = null, timer = null, stopping = false, attempts = 0, finished = false;
  const finish = () => { if (finished) return; finished = true; clearInterval(poll); clearTimeout(timer); onFinish(); };
  const stop = () => {
    if (stopping) return;
    stopping = true; clearTimeout(timer); onState({ state: 'stopping' });
    if (worker?.connected) { try { worker.send({ type: 'shutdown' }); } catch { /* Wait for the owned worker to exit. */ } }
    else if (!worker) finish();
  };
  const start = () => {
    if (stopping) return;
    try {
      const child = launch(); worker = child; const started = Date.now();
      onState({ state: 'running', workerPid: child.pid });
      const exited = () => {
        if (worker !== child) return; worker = null;
        if (stopping) { finish(); return; }
        attempts = Date.now() - started > 60000 ? 0 : attempts + 1;
        onState({ state: 'restarting', workerPid: null }); timer = setTimeout(start, restartDelay(attempts));
      };
      child.once('exit', exited); child.once('error', exited);
    } catch { onState({ state: 'restarting', workerPid: null }); timer = setTimeout(start, restartDelay(++attempts)); }
  };
  const poll = setInterval(() => { try { if (isStopRequested()) stop(); } catch { stop(); } }, pollMs);
  start();
  return { stop, get stopping() { return stopping; } };
}

async function daemon(config) {
  mkdirSync(config.runtime, { recursive: true });
  const identity = process.platform === 'win32' ? await inspectWindowsService(process.pid, fileURLToPath(import.meta.url)) : null;
  if (process.platform === 'win32' && !identity?.isDaemon) throw new Error('无法确认客服后台启动身份');
  let lockFd;
  try { lockFd = openSync(config.lock, 'wx', 0o600); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const oldText = readFileSync(config.lock, 'utf8'), old = readState(config);
    if ((old && await managedProcess(old)) || (!old && Date.now() - statSync(config.lock).mtimeMs < 10000)) return;
    // A different launcher may already have replaced the stale lock.
    try { if (readFileSync(config.lock, 'utf8') !== oldText) return; } catch (changed) { if (changed.code === 'ENOENT') return; throw changed; }
    remove(config.lock);
    try { lockFd = openSync(config.lock, 'wx', 0o600); } catch (retry) { if (retry.code === 'EEXIST') return; throw retry; }
  }
  closeSync(lockFd); remove(config.stopFile);
  const save = update => writeFileSync(config.lock, JSON.stringify({ pid: process.pid, ...(identity ? { processStartedAt: identity.startedAt } : {}), ...update, updatedAt: new Date().toISOString() }), { mode: 0o600 });
  save({ state: 'starting' });
  const rotate = file => { if (existsSync(file) && statSync(file).size > 5 * 1024 * 1024) { copyFileSync(file, `${file}.previous`); writeFileSync(file, ''); } };
  const supervisor = supervise({
    launch: () => {
      rotate(config.stdout); rotate(config.stderr);
      const out = openSync(config.stdout, 'a', 0o600), error = openSync(config.stderr, 'a', 0o600);
      try { return fork(path.join(root, 'server/main.mjs'), ['--connect-whatsapp'], { cwd: root, windowsHide: true, stdio: ['ignore', out, error, 'ipc'], env: process.env }); }
      finally { closeSync(out); closeSync(error); }
    },
    isStopRequested: () => existsSync(config.stopFile),
    onState: save,
    onFinish: () => { if (readState(config)?.pid === process.pid) { remove(config.lock); remove(config.stopFile); } },
  });
  process.once('SIGTERM', supervisor.stop); process.once('SIGINT', supervisor.stop);
}

export async function command(action, { noOpen = false, config = serviceConfig(), isManaged = managedProcess } = {}) {
  if (action === 'status') { const status = await healthStatus(config); console.log(status === 'ready' ? `海桥客服正在运行：${config.url}` : '海桥客服尚未就绪，请运行启动脚本。'); return status === 'ready' ? 0 : 1; }
  if (action === 'stop') {
    const state = readState(config);
    if (!state || !await isManaged(state)) { console.log('没有发现此启动器管理的后台服务；若正在前台运行，请在原窗口按 Ctrl+C。'); return 0; }
    writeFileSync(config.stopFile, 'stop', { mode: 0o600 });
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) { if (readState(config)?.pid !== state.pid || !await isManaged(state)) { console.log('海桥客服后台服务已停止，客户数据和关联会话已保留。'); return 0; } await delay(250); }
    throw new Error('服务仍在关闭连接，请稍后检查状态。未强制终止其他进程。');
  }
  if (action !== 'start') throw new Error('仅支持 start、stop、status');
  const before = await healthStatus(config);
  if (before === 'occupied') throw new Error('指定端口上已有其他服务，请检查 PORT 配置。');
  if (before !== 'ready') {
    mkdirSync(config.runtime, { recursive: true });
    const state = readState(config);
    if (!state || !await isManaged(state)) {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--daemon'], { cwd: root, detached: true, windowsHide: true, stdio: 'ignore', env: process.env });
      child.on('error', () => {});
      child.unref();
    }
    for (let i = 0; i < 80; i++) { if (await healthStatus(config) === 'ready') break; if (i === 79) throw new Error('后台服务未能就绪。请查看 .data/service 中的运行日志，或使用前台诊断模式。'); await delay(250); }
  }
  console.log(`海桥客服已就绪：${config.url}\n服务在后台运行，关闭启动窗口不会停止。电脑重启后请重新运行启动脚本。`);
  if (!noOpen) openBrowser(config.url);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const envFile = path.join(root, '.env'); if (existsSync(envFile)) process.loadEnvFile(envFile);
  try { if (process.argv.includes('--daemon')) await daemon(serviceConfig()); else process.exitCode = await command(process.argv[2] || 'start', { noOpen: process.argv.includes('--no-open') }); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
