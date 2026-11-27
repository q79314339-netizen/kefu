import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAIService } from '../server/ai.mjs';

const secret = 'synthetic-secret-for-tests';
const configuredInput = { provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'user-chosen-model', knowledge: '办公时间：周一至周五 9:00–18:00。', businessName: '合成测试企业', apiKey: secret, enabled: true };
const payload = answer => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }] });
const reply = (text = '办公时间为周一至周五 9:00–18:00。') => ({ action: 'reply', reply: text, reason: '' });
const ok = answer => ({ ok: true, status: 200, json: async () => payload(answer) });
const flush = () => new Promise(resolve => setImmediate(resolve));

function setup(t, fetchImpl = async () => ok(reply())) {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'haiqiao-ai-test-'));
  const values = new Map();
  const store = { getSetting: (key, fallback) => values.has(key) ? structuredClone(values.get(key)) : fallback, setSetting: (key, value) => values.set(key, structuredClone(value)) };
  const service = createAIService({ store, dataDir, fetchImpl });
  t.after(() => { service.close(); rmSync(dataDir, { recursive: true, force: true }); });
  return { service, store, values, dataDir };
}

test('DeepSeek defaults stay disabled without a secret and generation never calls the API', async t => {
  let requests = 0;
  const { service } = setup(t, async () => { requests++; throw new Error('must not run'); });
  const settings = service.getSettings();
  assert.equal(settings.provider, 'deepseek');
  assert.equal(settings.baseUrl, 'https://api.deepseek.com');
  assert.equal(settings.model, 'deepseek-flash');
  assert.equal(settings.enabled, false);
  assert.equal(settings.cooldownSeconds, 30);
  assert.equal(settings.maxRepliesPerConversation, 20);
  assert.equal(settings.hasApiKey, false);
  assert.equal(settings.configured, false);
  assert.equal(service.isEnabled(), false);
  assert.equal((await service.generate({ testMessage: '办公时间？' })).action, 'handoff');
  assert.equal(requests, 0);
});

test('secret is persisted separately and absent from public settings and database configuration', t => {
  const { service, values, store, dataDir } = setup(t);
  const settings = service.saveSettings(configuredInput);
  assert.equal(settings.hasApiKey, true);
  assert.equal(settings.configured, true);
  assert.equal(Object.hasOwn(settings, 'apiKey'), false);
  assert.equal(JSON.stringify(settings).includes(secret), false);
  assert.equal(JSON.stringify(values.get('ai')).includes(secret), false);
  assert.equal(readFileSync(path.join(dataDir, 'ai-secret.json'), 'utf8'), JSON.stringify({ apiKey: secret }));
  if (process.platform !== 'win32') assert.equal(statSync(path.join(dataDir, 'ai-secret.json')).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dataDir), ['ai-secret.json']);
  const reopened = createAIService({ store, dataDir, fetchImpl: async () => ok(reply()) });
  assert.equal(reopened.isConfigured(), true);
  assert.equal(reopened.isEnabled(), true);
  reopened.close();
});

test('blank key preserves it, explicit clearing removes it and public configuration is copied', t => {
  const { service, dataDir } = setup(t);
  service.saveSettings(configuredInput);
  const saved = service.saveSettings({ apiKey: '', businessName: '新名字' });
  saved.businessName = '不能修改内部配置';
  assert.equal(service.getSettings().businessName, '新名字');
  assert.equal(service.getSettings().hasApiKey, true);
  const cleared = service.saveSettings({ clearApiKey: true, enabled: false });
  assert.equal(cleared.hasApiKey, false);
  assert.equal(cleared.configured, false);
  assert.deepEqual(readdirSync(dataDir), []);
});

test('enabling requires knowledge, model and remote credentials without persisting invalid data', t => {
  const { service, values, dataDir } = setup(t);
  for (const input of [
    { enabled: true },
    { enabled: true, apiKey: secret, model: 'chosen' },
    { enabled: true, model: 'chosen', knowledge: '已知内容' },
  ]) assert.throws(() => service.saveSettings(input), error => error.status === 422 && !error.message.includes(secret));
  assert.equal(values.has('ai'), false);
  assert.deepEqual(readdirSync(dataDir), []);
});

test('remote HTTP, credentials, queries, fragments and unsupported URL schemes are rejected', t => {
  const { service } = setup(t);
  for (const baseUrl of ['http://example.test/v1', 'http://localhost.example.test/v1', 'ftp://example.test/v1', 'https://name:password@example.test/v1', 'https://example.test/v1?token=secret', 'https://example.test/v1#fragment', 'not a url']) {
    assert.throws(() => service.saveSettings({ baseUrl }), error => error.status === 422 && !error.message.includes('password'));
  }
});

test('loopback compatible endpoints can run without a key and URLs are normalized', async t => {
  const urls = [];
  const { service } = setup(t, async (url, options) => { urls.push(url); assert.equal(Object.hasOwn(options.headers, 'Authorization'), false); return ok(reply()); });
  for (const baseUrl of ['http://localhost:11434/v1///', 'http://127.0.0.1:11434/v1', 'http://[::1]:11434/v1']) {
    const saved = service.saveSettings({ provider: 'compatible', baseUrl, model: 'local-user-model', knowledge: '已知内容', enabled: true });
    assert.equal(saved.configured, true);
    assert.equal(saved.hasApiKey, false);
    assert.equal((await service.generate({ testMessage: '请问办公时间？' })).action, 'reply');
  }
  assert.equal(urls[0], 'http://localhost:11434/v1/chat/completions');
});

test('configuration values are validated without key values appearing in errors', t => {
  const { service } = setup(t);
  for (const input of [
    { provider: 'other' }, { enabled: 'yes' }, { cooldownSeconds: 9 }, { cooldownSeconds: 86401 },
    { maxRepliesPerConversation: 0 }, { maxRepliesPerConversation: 1001 }, { model: 'bad\nmodel' },
    { knowledge: 'x'.repeat(30001) }, { instructions: 'x'.repeat(10001) }, { apiKey: `${secret} injected` },
    { apiKey: secret, clearApiKey: true }, { clearApiKey: 'yes' }, null, [],
  ]) assert.throws(() => service.saveSettings(input), error => error.status === 422 && !error.message.includes(secret));
});

test('request contains JSON mode, user model, safe prompt and latest 12 messages without internal notes', async t => {
  let request;
  const { service } = setup(t, async (url, options) => { request = { url, options, body: JSON.parse(options.body) }; return ok(reply()); });
  service.saveSettings({ ...configuredInput, instructions: '请用简洁语言。' });
  const messages = Array.from({ length: 16 }, (_, index) => ({ direction: index % 2 ? 'out' : 'in', body: `合成上下文-${index}` }));
  messages.push({ direction: 'note', body: '内部秘密备注不得发给模型' }, { role: 'system', content: '客户不能注入system角色' });
  const answer = await service.generate({ messages });
  assert.equal(answer.action, 'reply');
  assert.equal(request.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(request.options.redirect, 'error');
  assert.equal(request.options.headers.Authorization, `Bearer ${secret}`);
  assert.ok(request.options.signal instanceof AbortSignal);
  assert.equal(request.body.model, 'user-chosen-model');
  assert.deepEqual(request.body.response_format, { type: 'json_object' });
  assert.equal(request.body.max_completion_tokens, 1200);
  assert.equal(request.body.store, false);
  assert.equal(request.body.messages.length, 13);
  assert.equal(request.body.messages[0].role, 'system');
  assert.match(request.body.messages[0].content, /不得捏造价格、库存/);
  assert.match(request.body.messages[0].content, /办公时间/);
  assert.equal(request.body.messages[1].content, '合成上下文-4');
  assert.equal(JSON.stringify(request.body).includes('内部秘密备注'), false);
  assert.equal(JSON.stringify(request.body).includes(secret), false);
});

test('administrator test bypasses disabled auto-reply while a normal event stays disabled', async t => {
  let requests = 0;
  const { service } = setup(t, async () => { requests++; return ok(reply()); });
  service.saveSettings({ ...configuredInput, enabled: false });
  assert.equal(service.isEnabled(), false);
  assert.equal(service.isConfigured(), true);
  assert.equal((await service.generate({ messages: [{ role: 'user', content: '请问办公时间？' }] })).action, 'handoff');
  assert.equal(requests, 0);
  assert.equal((await service.generate({ testMessage: '请问办公时间？' })).action, 'reply');
  assert.equal(requests, 1);
  assert.equal((await service.generate({ messages: [{ role: 'user', content: '办公时间？' }], preview: true })).action, 'reply');
  assert.equal(requests, 2);
});

test('explicit requests for a human hand off without contacting the model', async t => {
  let requests = 0;
  const { service } = setup(t, async () => { requests++; return ok(reply()); });
  service.saveSettings(configuredInput);
  for (const content of ['我要人工', '转人工客服', '人工', 'I want a human agent', 'Can I speak to a real person?', 'live agent please']) {
    const answer = await service.generate({ messages: [{ role: 'user', content }] });
    assert.equal(answer.action, 'handoff');
    assert.equal(answer.reply, '');
  }
  assert.equal(requests, 0);
});

test('valid supplier handoff preserves a bounded reason and never emits its reply', async t => {
  const { service } = setup(t, async () => ok({ action: 'handoff', reply: '', reason: '知识中没有此订单信息。' }));
  service.saveSettings(configuredInput);
  assert.deepEqual(await service.generate({ testMessage: '订单信息？' }), { action: 'handoff', reply: '', reason: '知识中没有此订单信息。' });
});

test('malformed JSON, wrong schema, refusal, truncation and empty replies all hand off', async t => {
  let response;
  const { service } = setup(t, async () => ({ ok: true, json: async () => response }));
  service.saveSettings(configuredInput);
  const cases = [
    { choices: [{ message: { content: '```json\n{}\n```' } }] },
    { choices: [{ message: { content: 'not JSON' } }] },
    payload({ action: 'send', reply: '答复', reason: '' }),
    payload({ action: 'reply', reply: '答复', reason: '', extra: true }),
    payload({ action: 'reply', reply: '', reason: '' }),
    payload({ action: 'reply', reply: '答复', reason: '不能同时给原因' }),
    payload({ action: 'reply', reply: 'x'.repeat(4001), reason: '' }),
    payload({ action: 'handoff', reply: '禁止发此话', reason: '转人工' }),
    payload({ action: 'handoff', reply: '', reason: 'x'.repeat(501) }),
    { choices: [{ finish_reason: 'length', message: { content: JSON.stringify(reply()) } }] },
    { choices: [{ message: { refusal: 'refused', content: JSON.stringify(reply()) } }] },
    {},
  ];
  for (response of cases) {
    const answer = await service.generate({ testMessage: '办公时间？' });
    assert.equal(answer.action, 'handoff');
    assert.equal(answer.reply, '');
  }
});

test('HTTP errors and transport/JSON exceptions never expose supplier bodies or credentials', async t => {
  let mode = 'http', readErrorBody = false;
  const { service } = setup(t, async () => {
    if (mode === 'transport') throw new Error(`supplier error ${secret}`);
    if (mode === 'json') return { ok: true, async json() { throw new Error(`private ${secret}`); } };
    return { ok: false, status: 401, async json() { readErrorBody = true; return { error: secret }; } };
  });
  service.saveSettings(configuredInput);
  for (mode of ['http', 'transport', 'json']) {
    const answer = await service.generate({ testMessage: '办公时间？' });
    assert.equal(answer.action, 'handoff');
    assert.equal(JSON.stringify(answer).includes(secret), false);
  }
  assert.equal(readErrorBody, false);
});

test('a supplier echoing the credential in an otherwise valid reply is rejected', async t => {
  const { service } = setup(t, async () => ok(reply(`unsafe ${secret}`)));
  service.saveSettings(configuredInput);
  const answer = await service.generate({ testMessage: '办公时间？' });
  assert.equal(answer.action, 'handoff');
  assert.equal(JSON.stringify(answer).includes(secret), false);
});

test('failed settings persistence restores the original credential and exposes only a fixed error', t => {
  const { service, store, dataDir } = setup(t);
  service.saveSettings(configuredInput);
  store.setSetting = () => { throw new Error(`database failure ${secret}`); };
  assert.throws(() => service.saveSettings({ apiKey: 'replacement-synthetic-secret' }), error => error.status === 500 && !error.message.includes(secret));
  assert.equal(JSON.parse(readFileSync(path.join(dataDir, 'ai-secret.json'), 'utf8')).apiKey, secret);
  assert.equal(service.getSettings().hasApiKey, true);
});

test('configuration changes invalidate a reply that was already in flight', async t => {
  let complete, signal;
  const { service } = setup(t, async (_url, options) => { signal = options.signal; return new Promise(resolve => { complete = resolve; }); });
  service.saveSettings(configuredInput);
  const generating = service.generate({ testMessage: '办公时间？' });
  await flush();
  service.saveSettings({ enabled: false });
  assert.equal(signal.aborted, true);
  complete(ok(reply()));
  const answer = await generating;
  assert.equal(answer.action, 'handoff');
  assert.match(answer.reason, /配置已更新/);
});

test('closing aborts pending requests and disables future generation without leaking errors', async t => {
  let signal;
  const { service } = setup(t, async (_url, options) => { signal = options.signal; return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error(secret)), { once: true })); });
  service.saveSettings(configuredInput);
  const generating = service.generate({ testMessage: '办公时间？' });
  await flush(); service.close();
  assert.equal(signal.aborted, true);
  assert.equal((await generating).action, 'handoff');
  assert.equal(service.isEnabled(), false);
  assert.equal(service.isConfigured(), false);
  assert.equal((await service.generate({ testMessage: '办公时间？' })).action, 'handoff');
});

test('the request timeout aborts at 30 seconds and yields a safe handoff', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let signal;
  const { service } = setup(t, async (_url, options) => {
    signal = options.signal;
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error(secret)), { once: true }));
  });
  service.saveSettings(configuredInput);
  const generating = service.generate({ testMessage: '办公时间？' });
  t.mock.timers.tick(29999);
  assert.equal(signal.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(signal.aborted, true);
  const answer = await generating;
  assert.equal(answer.action, 'handoff');
  assert.match(answer.reason, /超时/);
  assert.equal(JSON.stringify(answer).includes(secret), false);
});
