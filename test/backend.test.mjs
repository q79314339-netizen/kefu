import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request as httpRequest } from 'node:http';
import { Readable } from 'node:stream';
import { createApplication } from '../server/app.mjs';

class FakeChannel extends EventEmitter {
  status = { state: 'disconnected', accountId: null };
  sent = [];
  shouldFail = false;
  earlyReadAck = false;
  syncCalls = 0;
  onSync = null;
  getStatus() { return this.status; }
  async connect() { this.status = { state: 'ready', accountId: 'account-a' }; this.emit('status', this.status); }
  async disconnect() { this.status = { state: 'disconnected', accountId: 'account-a' }; this.emit('status', this.status); }
  async logout() { return this.disconnect(); }
  async sync() { this.synced = true; this.syncCalls++; if (this.onSync) return this.onSync(); }
  async sendText(chatId, body) {
    if (this.shouldFail) throw new Error('network failure');
    const result = { externalId: `sent-${this.sent.length}`, chatId, body, timestamp: Date.now(), ack: 1, direction: 'out', type: 'chat' };
    this.sent.push(result);
    this.emit('message', result); // The device can echo BEFORE the promise resolves.
    if (this.earlyReadAck) this.emit('ack', { externalId: result.externalId, ack: 3 });
    return result;
  }
}

async function fixture(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'haiqiao-test-')), channel = new FakeChannel();
  let app = createApplication({ dataDir: dir, channel, publicDir: join(dir, 'public'), ...options });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  let base = `http://127.0.0.1:${app.server.address().port}`, session = '';
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  async function request(path, method = 'GET', input, options = {}) {
    const headers = { ...(input === undefined ? {} : { 'Content-Type': 'application/json' }), ...(session ? { Cookie: session } : {}), ...options.headers };
    const response = await fetch(`${base}${path}`, { method, headers, ...(input === undefined ? {} : { body: JSON.stringify(input) }) });
    const content = await response.text();
    let body; try { body = JSON.parse(content); } catch { body = content; }
    return { status: response.status, body, headers: response.headers };
  }
  async function setup() { const result = await request('/api/setup', 'POST', { name: '管理员', email: 'admin@example.com', password: 'correct-horse-battery', workspaceName: '客服工作台' }); session = result.headers.get('set-cookie').split(';')[0]; return result; }
  return { dir, channel, request, setup, get app() { return app; }, get session() { return session; }, set session(value) { session = value; }, get base() { return base; }, async reopen() { await app.close(); app = createApplication({ dataDir: dir, channel, publicDir: join(dir, 'public'), ...options }); await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve)); base = `http://127.0.0.1:${app.server.address().port}`; } };
}

test('setup, login, authorization and same-origin protections', async t => {
  const f = await fixture(t);
  assert.deepEqual((await f.request('/api/me')).body, { setupRequired: true });
  assert.equal((await f.request('/api/contacts')).status, 401);
  const setup = await f.setup();
  assert.equal(setup.status, 200);
  assert.match(setup.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert.equal(setup.body.user.role, 'admin');
  assert.equal((await f.request('/api/setup', 'POST', { name: 'B', email: 'b@example.com', password: 'password123', workspaceName: 'B' })).status, 409);
  assert.equal((await f.request('/api/settings', 'PATCH', { workspaceName: 'attack' }, { headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await f.request('/api/settings', 'PATCH', { workspaceName: 'ok' }, { headers: { Origin: f.base } })).status, 200);
  assert.equal((await f.request('/crm.sqlite')).status, 404);
  assert.equal((await f.request('/server/store.mjs')).status, 404);
  assert.equal((await f.request('/api/team', 'POST', { name: '客服', email: 'agent@example.com', password: 'password123', role: 'agent' })).status, 201);
  const login = await f.request('/api/login', 'POST', { email: 'agent@example.com', password: 'password123' });
  f.session = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await f.request('/api/settings', 'PATCH', { workspaceName: 'no' })).status, 403);
  assert.equal((await f.request('/api/team', 'POST', { name: 'Admin', email: 'a@example.com', password: 'password123', role: 'admin' })).status, 403);
  assert.equal((await f.request('/api/logout', 'POST')).status, 200);
  assert.equal((await f.request('/api/contacts')).status, 401);
});

test('real send requires ready channel, merges device echo, persists and records failure', async t => {
  const f = await fixture(t); await f.setup();
  const conv = (await f.request('/api/conversations', 'POST', { phone: '+86 138 1234 5678', name: '张三' })).body;
  const path = `/api/conversations/${conv.id}/messages`;
  assert.equal((await f.request(path, 'POST', { body: 'hello' })).status, 409);
  assert.deepEqual((await f.request(path)).body, []);
  await f.channel.connect();
  const send = await f.request(path, 'POST', { body: 'hello', clientId: 'request-1' });
  assert.equal(send.status, 201); assert.equal(send.body.status, 'sent');
  assert.equal((await f.request(path)).body.length, 1);
  assert.equal((await f.request(path, 'POST', { body: 'hello', clientId: 'request-1' })).body.id, send.body.id);
  assert.equal(f.channel.sent.length, 1);
  assert.equal((await f.request(path, 'POST', { body: 'different content', clientId: 'request-1' })).status, 409);
  assert.equal((await f.request(path, 'POST', { body: 'hello', clientId: 'request-1', note: true })).status, 409);
  assert.equal(Object.hasOwn(send.body, 'externalId'), false);
  f.channel.emit('ack', { externalId: f.app.store.messages(conv.id)[0].externalId, ack: 3 });
  assert.equal((await f.request(path)).body[0].status, 'read');
  f.channel.earlyReadAck = true;
  assert.equal((await f.request(path, 'POST', { body: 'ack race', clientId: 'early-ack' })).body.status, 'read');
  f.channel.shouldFail = true;
  const failure = await f.request(path, 'POST', { body: 'will fail', clientId: 'request-2' });
  assert.equal(failure.status, 502); assert.equal(failure.body.message.status, 'failed');
  await f.reopen();
  const messages = (await f.request(path)).body;
  assert.equal(messages.length, 3); assert.equal(messages[2].status, 'failed');
  assert.equal((await f.request('/api/stats')).body.outboundToday, 2);
  assert.equal((await f.request('/api/me')).body.user.email, 'admin@example.com');
  f.channel.status = { state: 'ready', accountId: 'account-b' }; f.channel.emit('status', f.channel.status);
  assert.equal((await f.request('/api/channel')).body.accountMismatch, true);
  assert.equal((await f.request(path, 'POST', { body: 'must not send' })).status, 409);
  assert.equal((await f.request('/api/channel/sync', 'POST')).status, 409);
});

test('incoming dedup, history, empty-phone LID separation and auto-reply cooldown', async t => {
  const f = await fixture(t); await f.setup(); await f.channel.connect();
  const incoming = { externalId: 'in-1', chatId: '123@lid', phone: '', name: 'A', body: '价格是多少', type: 'chat', direction: 'in', timestamp: Date.now() };
  f.channel.emit('message', incoming); f.channel.emit('message', incoming);
  f.channel.emit('message', { ...incoming, externalId: 'history-1', chatId: '456@lid', name: 'B', isHistorical: true });
  let conversations = (await f.request('/api/conversations')).body;
  assert.equal(conversations.length, 2);
  assert.equal(conversations.find(c => c.name === 'A').unread, 1);
  assert.equal(conversations.find(c => c.name === 'B').unread, 0);
  const contactA = conversations.find(c => c.name === 'A').contactId, contactB = conversations.find(c => c.name === 'B').contactId;
  assert.notEqual(contactA, contactB);
  const automation = { enabled: true, keywords: ['价格'], reply: '请问您想了解哪款产品？', cooldownSeconds: 10 };
  assert.equal((await f.request('/api/automation', 'PUT', automation)).status, 200);
  f.channel.emit('message', { ...incoming, externalId: 'in-2' });
  f.channel.emit('message', { ...incoming, externalId: 'in-3' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.channel.sent.length, 1);
  f.channel.emit('message', { ...incoming, externalId: 'history-2', chatId: 'other@lid', isHistorical: true });
  f.channel.emit('message', { ...incoming, externalId: 'group-1', chatId: 'group@g.us', isGroup: true });
  assert.equal(f.channel.sent.length, 1);
  conversations = (await f.request('/api/conversations')).body;
  assert.equal(conversations.find(c => c.name === 'A').unread, 3);
});

test('demo is explicit, sends locally, is excluded from real stats and can be purged', async t => {
  const f = await fixture(t); await f.setup();
  assert.deepEqual((await f.request('/api/conversations')).body, []);
  assert.equal((await f.request('/api/demo', 'POST')).body.created, 4);
  const conversations = (await f.request('/api/conversations')).body;
  assert.equal(conversations.length, 4); assert.ok(conversations.every(c => c.isDemo));
  const result = await f.request(`/api/conversations/${conversations[0].id}/messages`, 'POST', { body: '示例回复' });
  assert.equal(result.status, 201); assert.equal(result.body.status, 'demo'); assert.equal(f.channel.sent.length, 0);
  assert.equal((await f.request('/api/stats')).body.totalContacts, 0);
  assert.equal((await f.request('/api/stats')).body.messagesToday, 0);
  assert.equal((await f.request('/api/demo', 'DELETE')).body.removed, 4);
  assert.deepEqual((await f.request('/api/conversations')).body, []);
  assert.deepEqual((await f.request('/api/contacts')).body, []);
});

test('contacts export blocks spreadsheet formulas and body validation rejects large input', async t => {
  const f = await fixture(t); await f.setup();
  assert.equal((await f.request('/api/contacts', 'POST', { name: '=HYPERLINK("bad")', phone: '8613812345678', tags: ['标签'], notes: '+cmd' })).status, 201);
  const csv = await f.request('/api/contacts/export');
  assert.match(csv.body, /'=HYPERLINK/); assert.match(csv.body, /'\+cmd/);
  const tooLarge = await f.request('/api/contacts', 'POST', { name: 'A'.repeat(70000), phone: '8613812345678' });
  assert.equal(tooLarge.status, 413);
  assert.equal((await f.request('/api/health')).status, 200);
});

test('split UTF-8 JSON survives HTTP chunk boundaries and malicious Host is blocked', async t => {
  const f = await fixture(t); await f.setup();
  const encoded = Buffer.from(JSON.stringify({ workspaceName: '跨境服务中心' }));
  const split = encoded.indexOf(Buffer.from('跨')) + 1;
  const result = await new Promise((resolve, reject) => {
    const request = httpRequest(`${f.base}/api/settings`, { method: 'PATCH', headers: { Cookie: f.session, 'Content-Type': 'application/json' } }, response => {
      const chunks = []; response.on('data', chunk => chunks.push(chunk)); response.on('end', () => resolve({ status: response.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
    });
    request.on('error', reject); request.write(encoded.subarray(0, split)); setImmediate(() => request.end(encoded.subarray(split)));
  });
  assert.equal(result.status, 200); assert.equal(result.body.workspaceName, '跨境服务中心');
  const rejected = await new Promise((resolve, reject) => {
    const request = httpRequest(`${f.base}/api/health`, { headers: { Host: 'attacker.example' } }, response => {
      response.resume(); response.on('end', () => resolve(response.statusCode));
    });
    request.on('error', reject); request.end();
  });
  assert.equal(rejected, 403);
});

test('canonical HTTPS origin sets Secure cookie and session logout closes SSE', async t => {
  const f = await fixture(t, { appOrigin: 'https://crm.example.test' });
  const setup = await f.setup(); assert.match(setup.headers.get('set-cookie'), /; Secure/);
  assert.equal((await f.request('/api/settings', 'PATCH', { workspaceName: 'HTTPS' }, { headers: { Origin: f.base } })).status, 403);
  assert.equal((await f.request('/api/settings', 'PATCH', { workspaceName: 'HTTPS' }, { headers: { Origin: 'https://crm.example.test' } })).status, 200);
  const events = await fetch(`${f.base}/api/events`, { headers: { Cookie: f.session }, signal: AbortSignal.timeout(5000) });
  assert.match(events.headers.get('cache-control'), /no-store/);
  const reader = events.body.getReader(); const first = await reader.read(); assert.match(new TextDecoder().decode(first.value), /channel/);
  await f.request('/api/logout', 'POST');
  let ended = false; for (let i = 0; i < 4; i++) { const part = await reader.read(); if (part.done) { ended = true; break; } }
  assert.equal(ended, true);
  assert.equal((await f.request('/api/conversations')).status, 401);
});

test('repeated invalid passwords are throttled', async t => {
  const f = await fixture(t); await f.setup(); f.session = '';
  for (let i = 0; i < 8; i++) assert.equal((await f.request('/api/login', 'POST', { email: 'admin@example.com', password: 'wrong-password' })).status, 401);
  const blocked = await f.request('/api/login', 'POST', { email: 'admin@example.com', password: 'correct-horse-battery' });
  assert.equal(blocked.status, 429); assert.ok(Number(blocked.headers.get('retry-after')) > 0);
});

test('linked customer phone cannot be relabelled to a different WhatsApp recipient', async t => {
  const f = await fixture(t); await f.setup();
  const created = await f.request('/api/conversations', 'POST', { name: '真实会话', phone: '8613812345678' });
  const rejected = await f.request(`/api/contacts/${created.body.contactId}`, 'PATCH', { phone: '8613999999999' });
  assert.equal(rejected.status, 409);
  const updated = await f.request(`/api/contacts/${created.body.contactId}`, 'PATCH', { name: '新名称', notes: '正常更新资料' });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.phone, '861****5678');
  assert.equal(updated.body.name, '新名称');
});

async function channelFixture(t, channel = new FakeChannel()) {
  const dir = await mkdtemp(join(tmpdir(), 'haiqiao-sync-test-'));
  const app = createApplication({ dataDir: dir, channel, publicDir: join(dir, 'public') });
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  const user = app.store.setup({ name: 'Test admin', email: 'sync@example.com', password: 'test-password-123', workspaceName: 'Sync tests' });
  const token = app.store.createSession(user.id);
  // Exercise the actual request handler without opening a network socket.
  const invoke = (url, method = 'GET', input) => {
    const response = { headers: {}, status: 0, writableEnded: false, setHeader(name, value) { this.headers[name] = value; }, writeHead(status, headers) { this.status = status; Object.assign(this.headers, headers); }, end(content) { this.writableEnded = true; this.body = JSON.parse(content); } };
    const request = Readable.from(input === undefined ? [] : [Buffer.from(JSON.stringify(input))]);
    Object.assign(request, { url, method, headers: { host: '127.0.0.1', cookie: `hq_session=${token}`, ...(input === undefined ? {} : { 'content-type': 'application/json' }) }, socket: { remoteAddress: '127.0.0.1' } });
    return app.server.listeners('request')[0](request, response).then(() => response);
  };
  return { app, channel, invoke };
}

const nextTurn = () => new Promise(resolve => setImmediate(resolve));

test('automatic history sync starts once per ready connection and coalesces manual requests', async t => {
  const f = await channelFixture(t);
  let release;
  f.channel.onSync = () => new Promise(resolve => { release = resolve; });
  await f.channel.connect(); await nextTurn();
  assert.equal(f.channel.syncCalls, 1);
  f.channel.status = { ...f.channel.status, syncing: true, syncProgress: 20 }; f.channel.emit('status', f.channel.status);
  f.channel.status = { ...f.channel.status, syncProgress: 70 }; f.channel.emit('status', f.channel.status);
  const manual = await f.invoke('/api/channel/sync', 'POST');
  assert.equal(manual.status, 202); assert.equal(manual.body.syncing, true);
  assert.equal(f.channel.syncCalls, 1);
  release(); await nextTurn();
  f.channel.status = { ...f.channel.status, syncing: false, syncProgress: 100 }; f.channel.emit('status', f.channel.status);
  await nextTurn(); assert.equal(f.channel.syncCalls, 1);
  f.channel.onSync = null;
  await f.channel.disconnect(); await f.channel.connect(); await nextTurn();
  assert.equal(f.channel.syncCalls, 2);
  assert.equal(f.channel.sent.length, 0);
});

test('automatic initial-ready import attaches handlers first and history stays read without auto replies', async t => {
  const channel = new FakeChannel();
  channel.status = { state: 'ready', accountId: 'account-a' };
  channel.onSync = () => channel.emit('message', { externalId: 'historical-fixture', chatId: 'fixture@lid', phone: '', name: 'Fixture', body: 'keyword', type: 'chat', direction: 'in', timestamp: Date.now(), isHistorical: true });
  const f = await channelFixture(t, channel);
  f.app.store.setSetting('automation', { enabled: true, keywords: ['keyword'], reply: 'must not send', cooldownSeconds: 10 });
  await nextTurn();
  assert.equal(channel.syncCalls, 1);
  const conversations = f.app.store.conversations();
  assert.equal(conversations.length, 1); assert.equal(conversations[0].unread, 0); assert.equal(conversations[0].isDemo, false);
  assert.equal(f.app.store.messages(conversations[0].id).length, 1);
  assert.equal(channel.sent.length, 0);
});

test('automatic sync quarantines a mismatched account and defers reconnect work until pending sync settles', async t => {
  const f = await channelFixture(t);
  let release;
  f.channel.onSync = () => new Promise(resolve => { release = resolve; });
  await f.channel.connect(); await nextTurn();
  await f.channel.disconnect(); await f.channel.connect(); await nextTurn();
  assert.equal(f.channel.syncCalls, 1);
  f.channel.onSync = null; release(); await nextTurn();
  assert.equal(f.channel.syncCalls, 2);
  await f.channel.disconnect();
  f.channel.status = { state: 'ready', accountId: 'other-account' }; f.channel.emit('status', f.channel.status);
  await nextTurn(); assert.equal(f.channel.syncCalls, 2);
  f.channel.emit('message', { externalId: 'wrong-account-fixture', chatId: 'other@lid', body: 'fixture', type: 'chat', direction: 'in', timestamp: Date.now(), isHistorical: true });
  assert.equal(f.app.store.contacts().length, 0);
  assert.equal((await f.invoke('/api/channel')).body.accountMismatch, true);
});

test('automatic sync failures stay visible and sanitized without crashing or retrying progress statuses', async t => {
  const f = await channelFixture(t);
  f.channel.onSync = () => { throw new Error('private profile C:\\Users\\private-user\\secret-profile failed'); };
  await f.channel.connect(); await nextTurn();
  assert.equal(f.channel.syncCalls, 1);
  const status = (await f.invoke('/api/channel')).body;
  assert.match(status.syncError, /同步失败/);
  assert.equal(JSON.stringify(status).includes('private-user'), false);
  f.channel.status = { ...f.channel.status, syncing: false, syncProgress: 0 }; f.channel.emit('status', f.channel.status);
  await nextTurn(); assert.equal(f.channel.syncCalls, 1);
  const manual = await f.invoke('/api/channel/sync', 'POST');
  assert.equal(manual.status, 202); await nextTurn();
  const failedStatus = (await f.invoke('/api/channel')).body;
  assert.match(failedStatus.syncError, /同步失败/); assert.equal(JSON.stringify(failedStatus).includes('secret-profile'), false);
  assert.equal((await f.invoke('/api/health')).body.ok, true);
  assert.equal(f.channel.sent.length, 0);
});

test('real conversation metadata is saved with zero history without unread messages or auto replies', async t => {
  const f = await channelFixture(t);
  f.app.store.setSetting('automation', { enabled: true, keywords: ['metadata'], reply: 'must not send', cooldownSeconds: 10 });
  const chat = { chatId: 'metadata-fixture@lid', phone: '', name: 'metadata fixture', timestamp: Date.now() - 86400000, isHistorical: true };
  f.channel.onSync = () => { f.channel.emit('conversation', chat); f.channel.emit('conversation', chat); };
  await f.channel.connect(); await nextTurn();
  const conversations = f.app.store.conversations();
  assert.equal(conversations.length, 1);
  assert.equal(conversations[0].createdAt, new Date(chat.timestamp).toISOString());
  assert.equal(conversations[0].unread, 0); assert.equal(conversations[0].isDemo, false);
  assert.deepEqual(f.app.store.messages(conversations[0].id), []);
  assert.equal(f.app.store.contacts().length, 1); assert.equal(f.channel.sent.length, 0);
  f.channel.emit('conversation', { ...chat, chatId: 'fixture@g.us', isGroup: true });
  f.channel.emit('conversation', { ...chat, chatId: 'status@broadcast' });
  assert.equal(f.app.store.conversations().length, 1);
  await f.channel.disconnect();
  f.channel.status = { state: 'ready', accountId: 'different-fixture-account' }; f.channel.emit('status', f.channel.status);
  f.channel.emit('conversation', { ...chat, chatId: 'quarantined-fixture@lid' });
  assert.equal(f.app.store.conversations().length, 1); assert.equal(f.channel.sent.length, 0);
  await f.app.close();
  assert.equal(f.channel.listenerCount('conversation'), 0);
});

async function sendFixture(t) {
  const f = await channelFixture(t); await f.channel.connect();
  const conv = f.app.store.ensureConversation({ chatId: '15552223333@c.us', phone: '15552223333', name: 'Synthetic send fixture' });
  return { ...f, conv, path: `/api/conversations/${conv.id}/messages` };
}

test('send confirmed by device echo stays successful when the transport subsequently throws', async t => {
  const f = await sendFixture(t);
  f.channel.sendText = async (chatId, body) => { f.channel.sent.push({ chatId, body }); f.channel.emit('message', { externalId: 'confirmed-then-error', chatId, body, direction: 'out', type: 'chat', timestamp: Date.now(), ack: 2 }); throw new Error('synthetic serialization failure after delivery'); };
  const response = await f.invoke(f.path, 'POST', { body: 'hi', clientId: 'confirmed-error-request' });
  assert.equal(response.status, 201); assert.equal(response.body.status, 'delivered');
  assert.equal(f.app.store.messages(f.conv.id).length, 1);
  const retry = await f.invoke(f.path, 'POST', { body: 'hi', clientId: 'confirmed-error-request' });
  assert.equal(retry.body.id, response.body.id); assert.equal(f.channel.sent.length, 1);
});

test('late confirmed echo reconciles the failed local row and makes idempotent retry safe', async t => {
  const f = await sendFixture(t);
  f.channel.sendText = async (chatId, body) => { f.channel.sent.push({ chatId, body }); throw new Error('synthetic transport error before echo'); };
  const failed = await f.invoke(f.path, 'POST', { body: 'hi', clientId: 'late-echo-request' });
  assert.equal(failed.status, 502); assert.equal(failed.body.message.status, 'failed');
  f.channel.emit('message', { externalId: 'confirmed-after-error', chatId: '15552223333@c.us', body: 'hi', direction: 'out', type: 'chat', timestamp: Date.now(), ack: 2 });
  const messages = f.app.store.messages(f.conv.id);
  assert.equal(messages.length, 1); assert.equal(messages[0].id, failed.body.message.id); assert.equal(messages[0].status, 'delivered');
  const retried = await f.invoke(f.path, 'POST', { body: 'hi', clientId: 'late-echo-request' });
  assert.equal(retried.status, 201); assert.equal(f.channel.sent.length, 1);
});

test('confirmed device echo completes the HTTP send before a delayed transport return', async t => {
  const f = await sendFixture(t);
  let release;
  f.channel.sendText = async (chatId, body) => {
    f.channel.sent.push({ chatId, body });
    const result = { externalId: 'confirmed-delayed-return', chatId, body, direction: 'out', type: 'chat', timestamp: Date.now(), ack: 3 };
    f.channel.emit('message', result);
    await new Promise(resolve => { release = resolve; }); return { ...result, ack: 1 };
  };
  let completed = false;
  const sending = f.invoke(f.path, 'POST', { body: 'hi', clientId: 'delayed-return-request' }).then(response => { completed = true; return response; });
  await nextTurn();
  const completedBeforeReturn = completed; release();
  const response = await sending;
  assert.equal(completedBeforeReturn, true); assert.equal(response.status, 201); assert.equal(response.body.status, 'read');
  await nextTurn(); assert.equal(f.app.store.messages(f.conv.id).length, 1); assert.equal(f.app.store.messages(f.conv.id)[0].status, 'read');
});

test('an unconfirmed local echo or a historical matching message cannot disguise a real send failure', async t => {
  for (const historical of [false, true]) {
    const f = await sendFixture(t);
    f.channel.sendText = async (chatId, body) => {
      f.channel.sent.push({ chatId, body });
      f.channel.emit('message', { externalId: `unconfirmed-${historical}`, chatId, body, direction: 'out', type: 'chat', timestamp: historical ? Date.now() - 86400000 : Date.now(), ack: historical ? 3 : 0, isHistorical: historical });
      throw new Error('synthetic genuine send failure');
    };
    const response = await f.invoke(f.path, 'POST', { body: 'hi', clientId: `unconfirmed-request-${historical}` });
    assert.equal(response.status, 502);
    const messages = f.app.store.messages(f.conv.id);
    if (historical) { assert.equal(messages.length, 2); assert.equal(response.body.message.status, 'failed'); }
    else { assert.equal(messages.length, 1); assert.equal(response.body.message.status, 'pending'); }
    const retried = await f.invoke(f.path, 'POST', { body: 'hi', clientId: `unconfirmed-request-${historical}` });
    assert.notEqual(retried.status, 201); assert.equal(f.channel.sent.length, 1);
  }
});

test('an already stored echo merges atomically with the pending send and preserves its idempotency key', async t => {
  const f = await sendFixture(t);
  f.channel.sendText = async (chatId, body) => {
    f.channel.sent.push({ chatId, body });
    f.app.store.addMessage(f.conv.id, { body, direction: 'out', status: 'delivered', externalId: 'standalone-device-echo', reconcilePending: false });
    return { externalId: 'standalone-device-echo', chatId, body, timestamp: Date.now(), ack: 1 };
  };
  const response = await f.invoke(f.path, 'POST', { body: 'hi', clientId: 'standalone-echo-request' });
  assert.equal(response.status, 201); assert.equal(response.body.status, 'delivered');
  assert.equal(f.app.store.messages(f.conv.id).length, 1);
  assert.equal(f.app.store.messageByClientId('standalone-echo-request').id, response.body.id);
  assert.equal((await f.invoke(f.path, 'POST', { body: 'hi', clientId: 'standalone-echo-request' })).body.id, response.body.id);
  assert.equal(f.channel.sent.length, 1);
});

test('concurrent idempotent requests share the confirmed send and a repeated stronger echo completes both', async t => {
  const f = await sendFixture(t);
  let release;
  f.channel.sendText = async (chatId, body) => {
    f.channel.sent.push({ chatId, body });
    f.channel.emit('message', { externalId: 'repeat-echo', chatId, body, direction: 'out', type: 'chat', timestamp: Date.now(), ack: 0 });
    await new Promise(resolve => { release = resolve; });
    return { externalId: 'repeat-echo', ack: 0, timestamp: Date.now() };
  };
  const first = f.invoke(f.path, 'POST', { body: 'hi', clientId: 'shared-request' });
  await nextTurn();
  const second = f.invoke(f.path, 'POST', { body: 'hi', clientId: 'shared-request' });
  f.channel.emit('message', { externalId: 'repeat-echo', chatId: '15552223333@c.us', body: 'hi', direction: 'out', type: 'chat', timestamp: Date.now(), ack: 2 });
  const [a, b] = await Promise.all([first, second]); release(); await nextTurn();
  assert.equal(a.status, 201); assert.equal(b.status, 201); assert.equal(a.body.id, b.body.id);
  assert.equal(a.body.status, 'delivered'); assert.equal(f.channel.sent.length, 1); assert.equal(f.app.store.messages(f.conv.id).length, 1);
});

test('a returned external ID owned by another request cannot delete that request or report a second send as successful', async t => {
  const f = await sendFixture(t);
  const owned = f.app.store.addMessage(f.conv.id, { body: 'hi', direction: 'out', status: 'delivered', externalId: 'already-owned', clientId: 'previous-request' }).message;
  f.channel.sendText = async () => ({ externalId: 'already-owned', timestamp: Date.now(), ack: 1 });
  const response = await f.invoke(f.path, 'POST', { body: 'hi', clientId: 'different-request' });
  assert.equal(response.status, 502);
  assert.equal(f.app.store.messageByClientId('previous-request').id, owned.id);
  assert.equal(f.app.store.messageByClientId('previous-request').status, 'delivered');
  assert.equal(f.app.store.messageByClientId('different-request').status, 'failed');
});
