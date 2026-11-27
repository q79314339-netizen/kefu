import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createGoogleTranslationService } from '../server/google-translation.mjs';

const KEY = 'synthetic-google-key-never-real';
const OTHER_KEY = 'another-synthetic-key-never-real';
const ENDPOINT = 'https://translation.googleapis.com/language/translate/v2';
const TEST_TEXT = 'Hello, how are you?';
const ok = translations => ({ ok: true, status: 200, json: async () => ({ data: { translations: translations.map(translatedText => ({ translatedText })) } }) });
const flush = () => new Promise(resolve => setImmediate(resolve));
function fixture(t) {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'hq-google-test-')), calls = [];
  let behavior = async call => ok(call.body.q.map(text => text === TEST_TEXT ? '你好，你好吗？' : `Translated: ${text}`));
  const fetchImpl = async (url, init) => { const call = { url, init, body: JSON.parse(init.body) }; calls.push(call); return behavior(call); };
  const service = createGoogleTranslationService({ dataDir, fetchImpl });
  t.after(() => { service.close(); rmSync(dataDir, { recursive: true, force: true }); });
  return { service, dataDir, calls, file: path.join(dataDir, 'google-translation-secret.json'), fetchImpl, set behavior(value) { behavior = value; }, save: () => service.saveSettings({ apiKey: KEY }) };
}
const safeError = error => !error.message.includes(KEY) && !error.message.includes(OTHER_KEY) && !error.message.includes('PRIVATE_PROVIDER_BODY') && !error.cause;

test('Google is unconfigured without a verified key and never makes an implicit request', async t => {
  const f = fixture(t);
  assert.deepEqual(f.service.getSettings(), { configured: false });
  await assert.rejects(f.service.translate({ text: 'Hello', targetLanguage: 'fr' }), error => error.status === 409 && safeError(error));
  await assert.rejects(f.service.test(), error => error.status === 409);
  assert.equal(await f.service.detectLanguage({ text: 'Some natural language' }), null);
  assert.equal(f.calls.length, 0); assert.deepEqual(readdirSync(f.dataDir), []);
});

test('save verifies only a fixed synthetic sentence before atomically persisting the private key', async t => {
  const f = fixture(t); let resolveVerification;
  f.behavior = () => new Promise(resolve => { resolveVerification = resolve; });
  const saving = f.save(); await flush();
  assert.equal(f.service.isConfigured(), false); assert.equal(existsSync(f.file), false);
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0].url, ENDPOINT);
  assert.deepEqual(f.calls[0].body, { q: [TEST_TEXT], target: 'zh-CN', format: 'text', source: 'en' });
  assert.equal(f.calls[0].init.headers['X-Goog-Api-Key'], KEY);
  assert.equal(f.calls[0].url.includes(KEY), false); assert.equal(f.calls[0].init.redirect, 'error');
  resolveVerification(ok(['你好，你好吗？']));
  assert.deepEqual(await saving, { configured: true });
  assert.deepEqual(JSON.parse(readFileSync(f.file, 'utf8')), { apiKey: KEY });
  assert.deepEqual(readdirSync(f.dataDir), ['google-translation-secret.json']);
  if (process.platform !== 'win32') assert.equal(statSync(f.file).mode & 0o077, 0);
  const reopened = createGoogleTranslationService({ dataDir: f.dataDir, fetchImpl: f.fetchImpl });
  assert.deepEqual(reopened.getSettings(), { configured: true }); reopened.close();
  assert.deepEqual(Object.keys(f.service.getSettings()), ['configured']);
});

test('failed verification never replaces an already saved key or discloses provider details', async t => {
  const f = fixture(t); await f.save();
  const original = readFileSync(f.file, 'utf8');
  for (const status of [400, 401, 403, 429, 500]) {
    f.behavior = async () => ({ ok: false, status, json: async () => { throw Error(`PRIVATE_PROVIDER_BODY ${KEY}`); } });
    await assert.rejects(f.service.saveSettings({ apiKey: OTHER_KEY }), error => safeError(error) && [429, 502].includes(error.status));
    assert.equal(readFileSync(f.file, 'utf8'), original); assert.equal(f.service.isConfigured(), true);
  }
  f.behavior = async () => { throw Error(`PRIVATE_PROVIDER_BODY ${KEY}`); };
  await assert.rejects(f.service.saveSettings({ apiKey: OTHER_KEY }), safeError);
  assert.equal(readFileSync(f.file, 'utf8'), original);
});

test('settings validate key input and clearing is explicit without a network request', async t => {
  const f = fixture(t);
  for (const value of [null, [], { apiKey: 5 }, { apiKey: 'contains whitespace' }, { apiKey: 'x'.repeat(4097) }, { clearApiKey: 'yes' }, { apiKey: KEY, clearApiKey: true }]) await assert.rejects(f.service.saveSettings(value), error => error.status === 422 && safeError(error));
  assert.equal(f.calls.length, 0);
  await f.save(); const count = f.calls.length;
  assert.deepEqual(await f.service.saveSettings({ apiKey: '' }), { configured: true });
  assert.deepEqual(await f.service.saveSettings({ clearApiKey: true }), { configured: false });
  assert.equal(f.calls.length, count); assert.equal(existsSync(f.file), false);
});

test('translation submits selected source lines and target only and restores blank lines and exact newline conventions', async t => {
  const f = fixture(t); await f.save(); f.calls.length = 0;
  f.behavior = async call => ok(call.body.q.map(value => ({ A: '甲', B: '乙', C: '丙' })[value]));
  const text = ' \r\nA\n\nB\rC\n';
  assert.equal(await f.service.translate({ text, targetLanguage: 'zh-CN' }), ' \r\n甲\n\n乙\r丙\n');
  assert.deepEqual(f.calls[0].body, { q: ['A', 'B', 'C'], target: 'zh-CN', format: 'text' });
  assert.equal(f.calls[0].url, ENDPOINT);
  f.calls.length = 0;
  f.behavior = async call => ok(call.body.q.map(value => `FR ${value}`));
  const many = Array.from({ length: 130 }, (_, index) => `Line${index}`).join('\n');
  const result = await f.service.translate({ text: many, targetLanguage: 'fr', sourceLanguage: 'en' });
  assert.deepEqual(f.calls.map(call => call.body.q.length), [128, 2]);
  assert.ok(f.calls.every(call => call.body.source === 'en' && call.body.target === 'fr' && call.body.format === 'text'));
  assert.equal(result.split('\n').length, 130); assert.equal(result.split('\n')[129], 'FR Line129');
});

test('common and numeric entity escapes decode once as plain characters and HTML is never parsed', async t => {
  const f = fixture(t); await f.save();
  f.behavior = async () => ok(['&amp; &lt;b&gt; &quot;ok&quot; &apos;x&apos; &#39;y&#39; &#x1F600; &nbsp; &amp;lt; &copy;']);
  const output = await f.service.translate({ text: '<b>Plain source, not HTML</b>', targetLanguage: 'fr' });
  assert.equal(output, '& <b> "ok" \'x\' \'y\' 😀 \u00a0 &lt; &copy;');
  assert.equal(f.calls.at(-1).body.format, 'text');
  assert.equal(f.calls.at(-1).body.q[0], '<b>Plain source, not HTML</b>');
});

test('malformed translations, truncation, invalid numeric entities and credential echoes are rejected safely', async t => {
  const f = fixture(t); await f.save();
  const malformed = [[], [null], [''], ['line\nextra'], [KEY], ['&#0;'], ['&#xD800;'], ['&#x110000;'], ['&#128;'], ['x'.repeat(24001)]];
  for (const values of malformed) {
    f.behavior = async () => ok(values);
    await assert.rejects(f.service.translate({ text: 'One line', targetLanguage: 'fr' }), error => error.code === 'TRANSLATION_INVALID_RESULT' && safeError(error));
  }
  for (const value of [null, {}, { error: { message: `PRIVATE_PROVIDER_BODY ${KEY}` } }, { data: { translations: 'invalid' } }]) {
    f.behavior = async () => ({ ok: true, json: async () => value });
    await assert.rejects(f.service.translate({ text: 'One line', targetLanguage: 'fr' }), safeError);
  }
  f.behavior = async () => ({ ok: true, json: async () => { throw Error(KEY); } });
  await assert.rejects(f.service.translate({ text: 'One line', targetLanguage: 'fr' }), safeError);
});

test('translation rejects invalid input locally and trusted same-language requests are identity operations', async t => {
  const f = fixture(t); await f.save(); f.calls.length = 0;
  for (const input of [{ text: ' ', targetLanguage: 'en' }, { text: 'x'.repeat(4001), targetLanguage: 'en' }, { text: 'Hello', targetLanguage: 'arbitrary' }, { text: 'Hello', targetLanguage: 'fr', sourceLanguage: 'arbitrary' }]) await assert.rejects(f.service.translate(input), error => error.status === 422);
  assert.equal(await f.service.translate({ text: 'Hello\r\n', targetLanguage: 'en', sourceLanguage: 'en' }), 'Hello\r\n');
  assert.equal(f.calls.length, 0);
});

test('test() uses only a fixed synthetic sentence and returns its translated plain text', async t => {
  const f = fixture(t); await f.save(); f.calls.length = 0;
  assert.deepEqual(await f.service.test(), { translation: '你好，你好吗？', provider: 'google' });
  assert.deepEqual(f.calls[0].body.q, [TEST_TEXT]);
});

test('official detection returns a unique supported language without deprecated confidence thresholds', async t => {
  const f = fixture(t); await f.save(); f.calls.length = 0;
  f.behavior = async () => ({ ok: true, json: async () => ({ data: { detections: [[{ language: 'fr', confidence: 0.01, isReliable: false }]] } }) });
  assert.equal(await f.service.detectLanguage({ text: 'Bonjour comment allez-vous' }), 'fr');
  assert.equal(f.calls[0].url, ENDPOINT + '/detect'); assert.deepEqual(f.calls[0].body, { q: ['Bonjour comment allez-vous'] });
  for (const rows of [[], [[{ language: 'xx' }]], [[{ language: 'fr' }, { language: 'de' }]], [{ language: 'en' }]]) {
    f.behavior = async () => ({ ok: true, json: async () => ({ data: { detections: rows } }) });
    assert.equal(await f.service.detectLanguage({ text: 'Some natural words' }), null);
  }
  const count = f.calls.length;
  for (const text of ['', '1234', '😊', 'https://example.com', 'Juan']) assert.equal(await f.service.detectLanguage({ text }), null);
  assert.equal(f.calls.length, count);
  f.behavior = async () => { throw Error(`PRIVATE_PROVIDER_BODY ${KEY}`); };
  assert.equal(await f.service.detectLanguage({ text: 'Some natural words' }), null);
});

test('external cancellation aborts a pending fetch and never exposes source or key', async t => {
  const f = fixture(t); await f.save();
  const controller = new AbortController(); let observed;
  f.behavior = async call => { observed = call.init.signal; return new Promise(() => {}); };
  const pending = f.service.translate({ text: 'Some natural words', targetLanguage: 'fr', signal: controller.signal });
  const checked = assert.rejects(pending, error => error.code === 'TRANSLATION_CANCELLED' && safeError(error));
  await flush(); controller.abort(); await checked;
  assert.equal(observed.aborted, true);
  const count = f.calls.length;
  await assert.rejects(f.service.translate({ text: 'Some natural words', targetLanguage: 'fr', signal: controller.signal }), error => error.code === 'TRANSLATION_CANCELLED');
  assert.equal(f.calls.length, count);
});

test('a verification superseded by clearing cannot restore the removed credential', async t => {
  const f = fixture(t); await f.save(); let resolveCandidate;
  f.behavior = async () => new Promise(resolve => { resolveCandidate = resolve; });
  const pending = f.service.saveSettings({ apiKey: OTHER_KEY });
  const checked = assert.rejects(pending, error => error.code === 'TRANSLATION_CONFIG_CHANGED');
  await flush(); await f.service.saveSettings({ clearApiKey: true }); await checked;
  resolveCandidate(ok(['合成验证'])); await flush();
  assert.equal(f.service.isConfigured(), false); assert.equal(existsSync(f.file), false);
});

test('timeout and close stop pending work, preserve saved keys and disable future calls', async t => {
  const f = fixture(t); await f.save();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  f.behavior = async () => new Promise(() => {});
  const pending = f.service.translate({ text: 'Some natural words', targetLanguage: 'fr' });
  const checked = assert.rejects(pending, error => error.code === 'TRANSLATION_TIMEOUT');
  await Promise.resolve(); t.mock.timers.tick(30000); await checked;
  const closing = f.service.translate({ text: 'Some natural words', targetLanguage: 'fr' });
  const closed = assert.rejects(closing, error => error.code === 'TRANSLATION_CLOSED');
  await Promise.resolve(); f.service.close(); await closed;
  assert.deepEqual(f.service.getSettings(), { configured: false }); assert.equal(existsSync(f.file), true);
  await assert.rejects(f.service.test(), error => error.status === 503);
});
