import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApplication } from '../server/app.mjs';
import { maskPhone, isMaskedPhone, maskFallbackName, publicContact, publicConversation, publicMessage } from '../server/privacy.mjs';

test('phone masking follows length rules, hides short numbers and is idempotent', () => {
  const examples = [
    ['', ''], ['1', '****'], ['12', '****'], ['1234', '****'],
    ['12345', '1****5'], ['1234567', '1****7'], ['12345678', '12****78'], ['123456789', '12****89'],
    ['1234567890', '123****7890'], ['8613812345678', '861****5678'], ['+86 (138) 1234-5678', '861****5678'],
  ];
  for (const [raw, expected] of examples) { assert.equal(maskPhone(raw), expected); assert.equal(maskPhone(expected), expected); }
  assert.equal(isMaskedPhone('861****5678'), true);
  assert.equal(isMaskedPhone('****'), true);
  assert.equal(isMaskedPhone('Customer ****'), false);
});

test('only numeric or WhatsApp identity fallback names are masked', () => {
  assert.equal(maskFallbackName('8613812345678'), '861****5678');
  assert.equal(maskFallbackName('+86 (138) 1234-5678'), '861****5678');
  assert.equal(maskFallbackName('8613812345678@c.us'), '861****5678');
  assert.equal(maskFallbackName('123456789012345@lid'), '123****2345');
  assert.equal(maskFallbackName('8613812345678@s.whatsapp.net'), '861****5678');
  assert.equal(maskFallbackName('8613812345678:12@s.whatsapp.net'), '861****5678');
  assert.equal(maskFallbackName('1234', '1234'), '****');
  for (const name of ['张女士', 'Alex Chen', '团队 2026', '客户8613812345678', '1234']) assert.equal(maskFallbackName(name), name);
});

test('public projections remove transport identifiers without rewriting text or stored objects', () => {
  const raw = { id: 'local-id', name: '8613812345678@c.us', phone: '8613812345678', chatId: '8613812345678@c.us', notes: '用户原文 8613812345678', tags: ['重点客户'], lastMessage: '原文 8613812345678' };
  const original = structuredClone(raw);
  for (const project of [publicContact, publicConversation]) {
    const value = project(raw); assert.equal(value.phone, '861****5678'); assert.equal(value.name, '861****5678');
    assert.equal(value.notes, raw.notes); assert.equal(value.lastMessage, raw.lastMessage); assert.equal(Object.hasOwn(value, 'chatId'), false);
  }
  const message = publicMessage({ id: 'local-message', externalId: 'false_8613812345678@c.us_msg', authorName: '8613812345678', body: '我的号码是 8613812345678' });
  assert.equal(Object.hasOwn(message, 'externalId'), false); assert.equal(message.authorName, '861****5678'); assert.equal(message.body, '我的号码是 8613812345678');
  assert.deepEqual(raw, original);
});

class PrivacyChannel extends EventEmitter {
  status = { state: 'disconnected', accountId: 'own-account', phone: '15550000000' };
  sent = [];
  failAfterEcho = false;
  getStatus() { return this.status; }
  async sync() {}
  ready() { this.status = { ...this.status, state: 'ready' }; this.emit('status', this.status); }
  async sendText(chatId, body) {
    const result = { externalId: `true_${chatId}_synthetic-${this.sent.length}`, chatId, body, timestamp: Date.now(), ack: 1 };
    this.sent.push(result);
    this.emit('message', { ...result, direction: 'out', type: 'chat' });
    if (this.failAfterEcho) throw new Error('synthetic transport failure');
    return result;
  }
}

async function fixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'haiqiao-privacy-test-')), channel = new PrivacyChannel();
  const app = createApplication({ dataDir, channel, publicDir: join(dataDir, 'public') });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const admin = app.store.setup({ name: 'Admin', email: 'admin@example.com', password: 'test-password-123', workspaceName: 'Privacy fixture' });
  const agent = app.store.createUser({ name: 'Agent', email: 'agent@example.com', password: 'test-password-123', role: 'agent' });
  const sessions = { admin: app.store.createSession(admin.id), agent: app.store.createSession(agent.id) };
  async function request(path, method = 'GET', input, role = 'admin') {
    const req = Readable.from(input === undefined ? [] : [Buffer.from(JSON.stringify(input))]);
    Object.assign(req, { url: path, method, headers: { host: '127.0.0.1', cookie: `hq_session=${sessions[role]}`, ...(input === undefined ? {} : { 'content-type': 'application/json' }) }, socket: { remoteAddress: '127.0.0.1' } });
    const response = { status: 0, headers: {}, writableEnded: false, setHeader(key, value) { this.headers[key] = value; }, writeHead(status, headers) { this.status = status; Object.assign(this.headers, headers); }, end(text) { this.writableEnded = true; this.text = text; try { this.body = JSON.parse(text); } catch { this.body = text; } } };
    await app.server.listeners('request')[0](req, response);
    return response;
  }
  return { app, channel, request };
}

test('all roles receive masked contact and conversation fields on every read/write response while raw data stays intact', async t => {
  const f = await fixture(t), rawPhone = '8613812345678', masked = '861****5678';
  const created = await f.request('/api/conversations', 'POST', { phone: rawPhone });
  assert.equal(created.status, 201); assert.equal(created.body.phone, masked); assert.equal(created.body.name, masked);
  const conv = created.body, rawContact = f.app.store.contact(conv.contactId);
  assert.equal(rawContact.phone, rawPhone); assert.equal(rawContact.name, rawPhone);
  assert.equal(f.app.store.conversationRaw(conv.id).chat_id, `${rawPhone}@c.us`);
  for (const role of ['admin', 'agent']) {
    for (const path of ['/api/contacts', `/api/contacts/${conv.contactId}`, '/api/conversations', `/api/conversations/${conv.id}`]) {
      const response = await f.request(path, 'GET', undefined, role); assert.equal(response.status, 200);
      const value = Array.isArray(response.body) ? response.body[0] : response.body;
      assert.equal(value.phone, masked); assert.equal(value.name, masked); assert.equal(response.text.includes(rawPhone), false);
    }
    const updated = await f.request(`/api/conversations/${conv.id}`, 'PATCH', { read: true }, role);
    assert.equal(updated.body.phone, masked); assert.equal(updated.body.name, masked);
  }
  const extra = await f.request('/api/contacts', 'POST', { name: '15552223333@c.us', phone: '15552223333', notes: '原始备注', tags: ['客户'] });
  assert.equal(extra.body.phone, '155****3333'); assert.equal(extra.body.name, '155****3333');
  const csv = await f.request('/api/contacts/export');
  assert.equal(csv.status, 200); assert.equal(csv.text.includes(rawPhone), false); assert.equal(csv.text.includes('15552223333'), false); assert.match(csv.text, /861\*{4}5678/);
  assert.equal((await f.request('/api/contacts/export', 'GET', undefined, 'agent')).text.includes(rawPhone), false);
  assert.equal(JSON.stringify((await f.request('/api/bootstrap')).body).includes(rawPhone), false);
  assert.equal(f.app.store.contact(conv.contactId).phone, rawPhone);
});

test('masked phone writes are rejected and unchanged masked fallback names cannot replace raw stored names', async t => {
  const f = await fixture(t), rawPhone = '8613812345678';
  const created = await f.request('/api/contacts', 'POST', { name: rawPhone, phone: rawPhone });
  const id = created.body.id;
  const rejected = await f.request(`/api/contacts/${id}`, 'PATCH', { phone: created.body.phone, notes: 'must not persist' });
  assert.equal(rejected.status, 422); assert.match(rejected.body.error, /脱敏/);
  assert.equal(f.app.store.contact(id).phone, rawPhone); assert.equal(f.app.store.contact(id).notes, '');
  const updated = await f.request(`/api/contacts/${id}`, 'PATCH', { name: created.body.name, notes: '正常保存', email: 'customer@example.com' });
  assert.equal(updated.status, 200); assert.equal(updated.body.phone, '861****5678'); assert.equal(updated.body.notes, '正常保存');
  assert.equal(f.app.store.contact(id).phone, rawPhone); assert.equal(f.app.store.contact(id).name, rawPhone);
  assert.equal((await f.request('/api/contacts', 'POST', { name: '客户', phone: '861****5678' })).status, 422);
});

test('masked display never changes send destinations or message content and transport IDs remain internal', async t => {
  const f = await fixture(t), rawPhone = '8613812345678';
  f.channel.ready();
  const conv = (await f.request('/api/conversations', 'POST', { phone: rawPhone, name: '王女士' })).body;
  const path = `/api/conversations/${conv.id}/messages`, body = `原始正文包含 ${rawPhone}`;
  const sent = await f.request(path, 'POST', { body, clientId: 'privacy-send' });
  assert.equal(sent.status, 201); assert.equal(sent.body.body, body); assert.equal(Object.hasOwn(sent.body, 'externalId'), false);
  assert.equal(f.channel.sent[0].chatId, `${rawPhone}@c.us`); assert.equal(f.channel.sent[0].body, body);
  assert.match(f.app.store.messages(conv.id)[0].externalId, new RegExp(rawPhone));
  const again = await f.request(path, 'POST', { body, clientId: 'privacy-send' });
  assert.equal(Object.hasOwn(again.body, 'externalId'), false); assert.equal(f.channel.sent.length, 1);
  f.channel.emit('message', { externalId: `false_${rawPhone}@c.us_incoming`, chatId: `${rawPhone}@c.us`, phone: rawPhone, name: rawPhone, body: '保留客户原文', direction: 'in', type: 'chat', timestamp: Date.now() });
  const messages = (await f.request(path)).body;
  assert.ok(messages.every(message => !Object.hasOwn(message, 'externalId')));
  assert.equal(messages.find(message => message.direction === 'in').authorName, '861****5678');
  const note = await f.request(path, 'POST', { body: `内部备注 ${rawPhone}`, note: true });
  assert.equal(note.body.body, `内部备注 ${rawPhone}`);
  f.channel.failAfterEcho = true;
  const failed = await f.request(path, 'POST', { body: '失败测试', clientId: 'privacy-failed' });
  assert.equal(failed.status, 201); assert.equal(Object.hasOwn(failed.body, 'externalId'), false);
  f.channel.sendText = async (chatId, body) => {
    f.channel.emit('message', { externalId: `true_${chatId}_unconfirmed`, chatId, body, timestamp: Date.now(), ack: 0, direction: 'out', type: 'chat' });
    throw new Error('unconfirmed synthetic transport failure');
  };
  const unconfirmed = await f.request(path, 'POST', { body: '未确认失败测试', clientId: 'privacy-unconfirmed' });
  assert.equal(unconfirmed.status, 502); assert.equal(Object.hasOwn(unconfirmed.body.message, 'externalId'), false);
  assert.equal(f.app.store.contact(conv.contactId).phone, rawPhone);
});

test('message status reads expose only UUID client request IDs and retain all raw keys internally', async t => {
  const f = await fixture(t);
  const conv = f.app.store.ensureConversation({ chatId: '15552223333@c.us', phone: '15552223333', name: 'Synthetic identifiers' });
  const safe = ['pending', 'failed', 'sent', 'delivered', 'read'].map((status, index) => ({ status, key: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}` }));
  safe.push({ status: 'saved', key: 'ABCDEFAB-CDEF-4ABC-8DEF-ABCDEFABCDEF' });
  const unsafe = ['auto:false_8613812345678@c.us_message', 'ai:8613812345678:job', '8613812345678', 'request-not-a-uuid', 'prefix-00000000-0000-4000-8000-000000000001', ' 00000000-0000-4000-8000-000000000001'];
  for (const item of safe) f.app.store.addMessage(conv.id, { body: `Synthetic status ${item.status}`, direction: item.status === 'saved' ? 'note' : 'out', status: item.status, clientId: item.key });
  for (const key of unsafe) f.app.store.addMessage(conv.id, { body: 'Synthetic internal operation', direction: 'out', status: 'sent', clientId: key });
  const response = await f.request(`/api/conversations/${conv.id}/messages`);
  assert.equal(response.status, 200);
  for (const item of safe) {
    const raw = f.app.store.messageByClientId(item.key), message = response.body.find(value => value.id === raw.id);
    assert.equal(message.clientRequestId, item.key); assert.equal(message.status, item.status);
  }
  for (const key of unsafe) {
    const raw = f.app.store.messageByClientId(key), message = response.body.find(value => value.id === raw.id);
    assert.equal(Object.hasOwn(message, 'clientRequestId'), false); assert.equal(response.text.includes(key), false);
    assert.equal(f.app.store.db.prepare('SELECT client_id FROM messages WHERE id=?').get(raw.id).client_id, key);
  }
  assert.equal(response.text.includes('8613812345678'), false);
  assert.ok(response.body.every(message => !Object.hasOwn(message, 'clientId') && !Object.hasOwn(message, 'externalId')));
});
