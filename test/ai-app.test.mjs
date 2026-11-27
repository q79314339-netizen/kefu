import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApplication } from '../server/app.mjs';

const until = async predicate => { for (let i = 0; i < 100; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 10)); } assert.fail('AI app fixture did not settle'); };
class Channel extends EventEmitter {
  status = { state: 'ready', accountId: 'ai-app-fixture' }; sent = [];
  getStatus() { return this.status; }
  async sync() { return {}; }
  async sendText(chatId, body, { shouldSend } = {}) { if (this.prepareGate) { this.preparing = true; await this.prepareGate; } if (shouldSend && !shouldSend()) throw Object.assign(new Error('Send cancelled'), { code: 'SEND_CANCELLED' }); const event = { chatId, body, direction: 'out', type: 'chat', externalId: `ai-app-out-${this.sent.length}`, ack: 1, timestamp: Date.now() }; this.sent.push(event); this.emit('message', event); return event; }
}
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'hq-ai-app-')), channel = new Channel(), requests = [];
  let decision = { action: 'reply', reply: '营业时间为周一至周五 9:00–18:00。', reason: '' };
  const app = createApplication({ dataDir: dir, channel, publicDir: join(dir, 'public'), aiDebounceMs: 0, aiFetch: async (url, options) => { requests.push({ url, headers: options.headers, body: JSON.parse(options.body) }); return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(decision) } }] }) }; } });
  const admin = app.store.setup({ name: 'Fixture admin', email: 'fixture@example.com', password: 'fixture-password', workspaceName: 'Fixture' });
  const agent = app.store.createUser({ name: 'Fixture agent', email: 'agent@example.com', password: 'fixture-password' });
  const tokens = { admin: app.store.createSession(admin.id), agent: app.store.createSession(agent.id) };
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  const request = async (route, method = 'GET', input, role = 'admin') => { const r = await fetch(`http://127.0.0.1:${app.server.address().port}${route}`, { method, headers: { Cookie: `hq_session=${tokens[role] || ''}`, ...(input === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(input === undefined ? {} : { body: JSON.stringify(input) }) }); return { status: r.status, body: await r.json() }; };
  const configure = (enabled = false, overrides = {}) => request('/api/ai/settings', 'PUT', { provider: 'compatible', baseUrl: 'https://fixture.example/v1', model: 'fixture-model', apiKey: 'fixture-secret-not-real', knowledge: '营业时间：周一至周五 9:00–18:00。', enabled, ...overrides });
  let sequence = 0;
  const incoming = (body = '你们营业时间是什么？', extras = {}) => { const event = { externalId: `ai-app-in-${++sequence}`, chatId: '15550000001@c.us', phone: '15550000001', name: 'Fixture customer', body, type: 'chat', direction: 'in', timestamp: Date.now(), isHistorical: false, ...extras }; channel.emit('message', event); return event; };
  return { app, channel, requests, request, configure, incoming, set decision(value) { decision = value; } };
}

test('AI configuration is admin-only, disabled initially and never exposes its key', async t => {
  const f = await fixture(t);
  assert.equal((await f.request('/api/ai/settings', 'GET', undefined, 'none')).status, 401);
  assert.equal((await f.request('/api/ai/settings', 'GET', undefined, 'agent')).status, 403);
  const initial = (await f.request('/api/ai/settings')).body; assert.equal(initial.enabled, false); assert.equal(initial.configured, false);
  assert.equal((await f.request('/api/ai/settings', 'PUT', { enabled: true })).status, 422);
  const saved = await f.configure(false); assert.equal(saved.status, 200); assert.equal(saved.body.configured, true);
  assert(!JSON.stringify(saved.body).includes('fixture-secret-not-real')); assert.equal(saved.body.hasApiKey, true);
  assert(!JSON.stringify(f.app.store.getSetting('ai')).includes('fixture-secret-not-real'));
  assert.deepEqual((await f.request('/api/bootstrap')).body.ai, { enabled: false, configured: true });
  f.incoming(); await new Promise(resolve => setTimeout(resolve, 20)); assert.equal(f.requests.length, 0);
});

test('explicit tests and suggestions work with auto disabled and never send a customer message', async t => {
  const f = await fixture(t); await f.configure(false); f.incoming(); const conv = f.app.store.conversations()[0];
  assert.equal((await f.request('/api/ai/test', 'POST', { message: '营业时间？' }, 'agent')).status, 403);
  const preview = await f.request(`/api/conversations/${conv.id}/ai-suggest`, 'POST', {}, 'agent');
  assert.equal(preview.status, 200); assert.equal(preview.body.action, 'reply');
  assert.equal((await f.request('/api/ai/test', 'POST', { message: '营业时间？' })).body.action, 'reply');
  assert.equal(f.channel.sent.length, 0); assert.equal(f.requests.length, 2);
  assert.equal(f.requests[0].headers.Authorization, 'Bearer fixture-secret-not-real');
});

test('new incoming text invokes AI once, skips history and cannot also trigger keyword automation', async t => {
  const f = await fixture(t); await f.configure(true);
  f.app.store.setSetting('automation', { enabled: true, keywords: ['营业'], reply: '关键词答复', cooldownSeconds: 10 });
  const event = f.incoming(); f.channel.emit('message', event);
  await until(() => f.channel.sent.length === 1); await until(() => !f.app.store.conversations()[0] || f.app.store.messages(f.app.store.conversations()[0].id).some(m => m.authorName === 'AI 客服'));
  assert.equal(f.requests.length, 1); assert.equal(f.channel.sent[0].body, '营业时间为周一至周五 9:00–18:00。');
  f.incoming('旧营业问题', { isHistorical: true }); await new Promise(resolve => setTimeout(resolve, 20)); assert.equal(f.requests.length, 1);
  const list = (await f.request('/api/conversations')).body; assert.equal(list[0].ai.mode, 'auto');
});

test('unknown questions hand off, manual mode pauses AI and users can explicitly resume', async t => {
  const f = await fixture(t); await f.configure(true); f.decision = { action: 'handoff', reply: '', reason: '业务知识未包含订单信息' };
  f.incoming('我的订单在哪里？'); const conv = f.app.store.conversations()[0];
  await until(() => f.app.store.getSetting(`aiConversation:${conv.id}`)?.mode === 'human');
  assert.equal(f.channel.sent.length, 0);
  assert.equal((await f.request(`/api/conversations/${conv.id}/ai`)).body.mode, 'human');
  assert.equal((await f.request(`/api/conversations/${conv.id}/ai`, 'PUT', { mode: 'auto' }, 'agent')).status, 200);
  const sent = await f.request(`/api/conversations/${conv.id}/messages`, 'POST', { body: '我来协助查询。', clientId: 'manual-ai-fixture' }, 'agent');
  assert.equal(sent.status, 201); assert.equal((await f.request(`/api/conversations/${conv.id}/ai`)).body.mode, 'human');
  assert.equal((await f.request(`/api/conversations/${conv.id}/ai`, 'PUT', { mode: 'unknown' })).status, 422);
});

test('customer explicitly requesting an agent bypasses the model and keeps the conversation human', async t => {
  const f = await fixture(t); await f.configure(true); f.incoming('请转人工客服'); const conv = f.app.store.conversations()[0];
  await until(() => f.app.store.getSetting(`aiConversation:${conv.id}`)?.mode === 'human');
  assert.equal(f.requests.length, 0); assert.equal(f.channel.sent.length, 0);
  f.incoming('还有问题'); await new Promise(resolve => setTimeout(resolve, 20)); assert.equal(f.requests.length, 0);
});

test('AI settings accept a Chinese knowledge document beyond the ordinary 64 KB body limit', async t => {
  const f = await fixture(t); const saved = await f.configure(false, { knowledge: '知识'.repeat(11000), instructions: '风格'.repeat(1000) });
  assert.equal(saved.status, 200); assert.equal(saved.body.knowledge.length, 22000);
});

test('human takeover cancels an AI answer during asynchronous transport preparation', async t => {
  const f = await fixture(t); await f.configure(true); let release;
  f.channel.prepareGate = new Promise(resolve => { release = resolve; });
  f.incoming(); await until(() => f.channel.preparing);
  const conv = f.app.store.conversations()[0];
  assert.equal((await f.request(`/api/conversations/${conv.id}/ai`, 'PUT', { mode: 'human' })).status, 200);
  release(); await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(f.channel.sent.length, 0); const state = (await f.request(`/api/conversations/${conv.id}/ai`)).body;
  assert.equal(state.mode, 'human'); assert.equal(state.reason, '客服已人工接管');
});
