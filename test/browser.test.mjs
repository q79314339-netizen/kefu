import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findBrowser, browserLaunchOptions, browserDisplayName } from '../server/browser.mjs';

async function fixture(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'haiqiao-browser-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return {
    directory,
    env: { ProgramFiles: path.join(directory, 'program-files'), 'ProgramFiles(x86)': path.join(directory, 'program-files-x86'), LOCALAPPDATA: path.join(directory, 'local-app-data') },
    async file(...parts) { const filename = path.join(directory, ...parts); await mkdir(path.dirname(filename), { recursive: true }); await writeFile(filename, 'isolated fake browser fixture; never executed'); return filename; },
  };
}

test('existing explicit browser wins over Puppeteer fallback and detected browsers', async t => {
  const f = await fixture(t);
  const override = await f.file('custom', 'browser.exe'), fallback = await f.file('fallback', 'chrome.exe');
  await f.file('program-files', 'Google', 'Chrome', 'Application', 'chrome.exe');
  assert.equal(findBrowser({ ...f.env, BROWSER_EXECUTABLE_PATH: override, PUPPETEER_EXECUTABLE_PATH: fallback }), override);
});

test('invalid, empty and directory explicit overrides fail clearly without exposing paths', async t => {
  const f = await fixture(t), fallback = await f.file('fallback', 'chrome.exe');
  for (const invalid of ['', path.join(f.directory, 'missing-private-path.exe'), f.directory]) {
    assert.throws(() => findBrowser({ ...f.env, BROWSER_EXECUTABLE_PATH: invalid, PUPPETEER_EXECUTABLE_PATH: fallback }), error => error.code === 'BROWSER_PATH_INVALID' && error.message === error.publicMessage && error.message.includes('BROWSER_EXECUTABLE_PATH') && !error.message.includes(f.directory));
  }
});

test('Puppeteer executable fallback is used when the primary override is absent', async t => {
  const f = await fixture(t), fallback = await f.file('fallback', 'chrome.exe');
  assert.equal(findBrowser({ ...f.env, PUPPETEER_EXECUTABLE_PATH: fallback }), fallback);
});

test('system detection finds Chrome before Edge and supports per-user installations', async t => {
  const f = await fixture(t);
  const edge = await f.file('program-files-x86', 'Microsoft', 'Edge', 'Application', 'msedge.exe');
  assert.equal(findBrowser(f.env), edge);
  const chrome = await f.file('local-app-data', 'Google', 'Chrome', 'Application', 'chrome.exe');
  assert.equal(findBrowser(f.env), chrome);
});

test('default launch config preserves browser sandbox and leaves profile ownership to LocalAuth', async t => {
  const f = await fixture(t), executablePath = await f.file('browser', 'chrome.exe');
  const env = { BROWSER_EXECUTABLE_PATH: executablePath };
  const options = browserLaunchOptions({ dataDir: f.directory, env });
  assert.equal(options.headless, true); assert.equal(options.executablePath, executablePath); assert.equal(options.timeout, 60000);
  assert.deepEqual(options.args, ['--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check']);
  assert.equal(Object.hasOwn(options, 'userDataDir'), false);
  assert.deepEqual(env, { BROWSER_EXECUTABLE_PATH: executablePath });
});

test('only the explicit external sandbox opt-in adds no-sandbox', async t => {
  const f = await fixture(t), executablePath = await f.file('browser', 'chrome.exe');
  for (const value of [undefined, '', 'false', '0', '1', 'true', 'external ', 'EXTERNAL']) {
    assert.equal(browserLaunchOptions({ env: { BROWSER_EXECUTABLE_PATH: executablePath, BROWSER_SANDBOX: value } }).args.includes('--no-sandbox'), false);
  }
  const args = browserLaunchOptions({ env: { BROWSER_EXECUTABLE_PATH: executablePath, BROWSER_SANDBOX: 'external' } }).args;
  assert.equal(args.filter(arg => arg === '--no-sandbox').length, 1);
});

test('diagnostic display name omits private executable directories', async t => {
  const f = await fixture(t);
  assert.equal(browserDisplayName(path.join(f.directory, 'chrome.exe')), 'Google Chrome');
  assert.equal(browserDisplayName(path.join(f.directory, 'msedge.exe')), 'Microsoft Edge');
  assert.equal(browserDisplayName(path.join(f.directory, 'chromium')), 'Chromium');
  assert.equal(browserDisplayName(path.join(f.directory, 'private-browser.exe')), '自定义 Chromium 浏览器');
  assert.equal(browserDisplayName(), '未找到浏览器');
});
