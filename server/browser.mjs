import { statSync } from 'node:fs';
import path from 'node:path';

function isFile(candidate) {
  if (typeof candidate !== 'string' || !candidate.trim()) return false;
  try { return statSync(candidate).isFile(); } catch { return false; }
}

function publicError(code, message) {
  return Object.assign(new Error(message), { code, publicMessage: message });
}

export function findBrowser(env = process.env) {
  // A misspelled explicit override must not silently launch a different browser.
  if (Object.hasOwn(env, 'BROWSER_EXECUTABLE_PATH')) {
    if (!isFile(env.BROWSER_EXECUTABLE_PATH)) {
      throw publicError('BROWSER_PATH_INVALID', 'BROWSER_EXECUTABLE_PATH 未指向可用的浏览器文件，请检查设置后重启服务。');
    }
    return env.BROWSER_EXECUTABLE_PATH;
  }
  if (isFile(env.PUPPETEER_EXECUTABLE_PATH)) return env.PUPPETEER_EXECUTABLE_PATH;

  const programFiles = env.ProgramFiles || env.PROGRAMFILES || 'C:\\Program Files';
  const programFilesX86 = env['ProgramFiles(x86)'] || env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
  const localAppData = env.LOCALAPPDATA || env.LocalAppData;
  const candidates = [
    path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ...(localAppData ? [path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe')] : []),
    path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ...(localAppData ? [path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe')] : []),
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ];
  return candidates.find(isFile);
}

// Safe for status responses and logs: the executable's private directory is omitted.
export function browserDisplayName(executablePath) {
  const filename = path.basename(String(executablePath || '')).toLowerCase();
  if (/^(msedge(?:\.exe)?|microsoft edge)$/.test(filename)) return 'Microsoft Edge';
  if (/^(chrome(?:\.exe)?|google-chrome(?:-stable)?|google chrome)$/.test(filename)) return 'Google Chrome';
  if (/^chromium(?:-browser|\.exe)?$/.test(filename)) return 'Chromium';
  return executablePath ? '自定义 Chromium 浏览器' : '未找到浏览器';
}

export function browserLaunchOptions({ dataDir, env = process.env } = {}) {
  const executablePath = findBrowser(env);
  if (!executablePath) throw publicError('BROWSER_NOT_FOUND', '没有找到 Chrome / Edge，请安装浏览器，或在 .env 设置 BROWSER_EXECUTABLE_PATH。');
  // LocalAuth owns the profile inside dataDir; assigning userDataDir here would
  // conflict with its persisted WhatsApp session and account lifecycle.
  const args = ['--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check'];
  // Only enable this inside a separately trusted outer sandbox. Never infer it
  // from an OS, a launch failure, or a data directory: ordinary launches retain
  // Chromium's sandbox. The managed preview sets this process-only opt-in.
  if (env.BROWSER_SANDBOX === 'external') args.push('--no-sandbox');
  return { headless: true, executablePath, args, timeout: 60000 };
}
