import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { WhatsAppChannel } from '../server/whatsapp.mjs';

const flush = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

class FakeClient extends EventEmitter {
  constructor() {
    super();
    this.info = { wid: { user: '15550001111', _serialized: '15550001111@c.us' }, pushname: '客服账号' };
    this.initializeCalls = 0;
    this.destroyCalls = 0;
    this.logoutCalls = 0;
    this.sent = [];
    this.lookup = [];
    this.chats = [];
  }
  async initialize() { this.initializeCalls++; }
  async destroy() { this.destroyCalls++; }
  async logout() { this.logoutCalls++; }
  async getNumberId(number) { this.lookup.push(number); return { _serialized: `${number}@c.us` }; }
  async getContactLidAndPhone(ids) { return ids.map(lid => ({ lid, pn: '15559990000@c.us' })); }
  async getChats() { return this.chats; }
  async sendMessage(chatId, body, options) {
    this.sent.push({ chatId, body, options });
    return message({ fromMe: true, to: chatId, body, id: { _serialized: 'sent-1' }, ack: 1 });
  }
}

function message(overrides = {}) {
  return {
    id: { _serialized: 'incoming-1' }, from: '15552223333@c.us', to: '15550001111@c.us',
    fromMe: false, isStatus: false, type: 'chat', body: '你好', timestamp: 1700000000, ack: 0,
    getContact: async () => ({ pushname: '客户', name: '地址簿名字' }), ...overrides,
  };
}

function fixture(t, options = {}) {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'haiqiao-wa-test-'));
  const clients = [];
  const channel = new WhatsAppChannel({
    dataDir, qrEncoder: async value => `data:image/png;base64,${value}`,
    clientFactory: () => { const client = new FakeClient(); clients.push(client); return client; }, ...options,
  });
  t.after(async () => { await channel.disconnect(); rmSync(dataDir, { recursive: true, force: true }); });
  return { channel, clients };
}

async function ready(t, options) {
  const setup = fixture(t, options);
  await setup.channel.connect();
  await flush();
  setup.client = setup.channel.client;
  setup.client.emit('ready');
  return setup;
}

function historyModel(id, chatId, timestamp) {
  return { id: { _serialized: id, id, fromMe: false, remote: chatId }, from: chatId, to: '15550001111@c.us', type: 'chat', body: `Synthetic fixture ${id}`, t: timestamp, ack: 2 };
}

function installHistoryBrowser(client, chats, pagePlans = new Map()) {
  const calls = new Map(), evaluated = [];
  const window = {
    require(name) {
      if (name === 'WAWebCollections') return { Chat: { getModelsArray: () => chats, get: id => chats.find(chat => chat.id._serialized === (typeof id === 'string' ? id : id._serialized)) } };
      if (name === 'WAWebWidFactory') return { createWid: id => ({ _serialized: id }) };
      if (name === 'WAWebChatLoadMessages') return { async loadEarlierMsgs({ chat }) { const id = chat.id._serialized, index = calls.get(id) || 0; calls.set(id, index + 1); const page = pagePlans.get(id)?.[index] ?? []; return typeof page === 'function' ? page() : page; } };
      throw new Error('Unexpected synthetic provider');
    },
    WWebJS: { getMessageModel: model => model, getChatModel() { throw new Error('Full chat serialization must not run'); } },
  };
  client.pupPage = { async evaluate(callback, ...args) { evaluated.push(args); return structuredClone(await runInNewContext(`(${callback.toString()})(...args)`, { window, args })); } };
  return { calls, evaluated };
}

test('connect returns a pollable state and coalesces concurrent starts', async t => {
  const gate = deferred();
  let calls = 0;
  const client = new FakeClient();
  const { channel } = fixture(t, { clientFactory: () => { calls++; return gate.promise; } });
  assert.equal((await channel.connect()).state, 'connecting');
  await channel.connect();
  await flush();
  assert.equal(calls, 1);
  gate.resolve(client);
  await flush();
  assert.equal(client.initializeCalls, 1);
});

test('messages before ready cannot enter a previously bound account database', async t => {
  const { channel } = fixture(t);
  const events = [];
  channel.on('message', event => events.push(event));
  await channel.connect(); await flush();
  channel.client.emit('authenticated');
  channel.client.emit('message_create', message());
  await flush();
  assert.equal(events.length, 0);
  channel.client.emit('ready');
  channel.client.emit('message_create', message());
  await flush();
  assert.equal(events.length, 1);
});

test('QR updates on refresh and authentication clears it', async t => {
  const { channel } = await ready(t);
  // Start a fresh QR session rather than reusing a ready session.
  await channel.disconnect();
  await channel.connect();
  await flush();
  const client = channel.client;
  client.emit('qr', 'first');
  await flush();
  assert.equal(channel.getStatus().state, 'qr');
  assert.match(channel.getStatus().qrDataUrl, /first$/);
  assert.ok(channel.getStatus().qrExpiresAt > Date.now());
  client.emit('qr', 'second');
  await flush();
  assert.match(channel.getStatus().qrDataUrl, /second$/);
  client.emit('authenticated');
  assert.equal(channel.getStatus().state, 'authenticated');
  assert.equal(channel.getStatus().qrDataUrl, null);
  client.emit('ready');
  assert.equal(channel.getStatus().state, 'ready');
  assert.equal(channel.getStatus().phone, '15550001111');
});

test('slow QR encoding cannot replace a newer QR', async t => {
  const first = deferred(), second = deferred();
  const { channel } = fixture(t, { qrEncoder: value => value === 'first' ? first.promise : second.promise });
  await channel.connect(); await flush();
  channel.client.emit('qr', 'first');
  channel.client.emit('qr', 'second');
  second.resolve('data:second'); await flush();
  first.resolve('data:first'); await flush();
  assert.equal(channel.getStatus().qrDataUrl, 'data:second');
});

test('QR encoding finishing after authentication cannot regress the lifecycle', async t => {
  const gate = deferred();
  const { channel } = fixture(t, { qrEncoder: () => gate.promise });
  await channel.connect(); await flush();
  channel.client.emit('qr', 'pending');
  channel.client.emit('authenticated');
  channel.client.emit('ready');
  gate.resolve('data:late'); await flush();
  assert.equal(channel.getStatus().state, 'ready');
  assert.equal(channel.getStatus().qrDataUrl, null);
});

test('disconnect invalidates asynchronous QR work and saved old listeners', async t => {
  const gate = deferred();
  const { channel } = fixture(t, { qrEncoder: () => gate.promise });
  await channel.connect(); await flush();
  const client = channel.client;
  const oldReady = client.listeners('ready')[0];
  const oldAck = client.listeners('message_ack')[0];
  const acks = [];
  channel.on('ack', value => acks.push(value));
  client.emit('qr', 'pending');
  await channel.disconnect();
  gate.resolve('data:late'); await flush();
  oldReady(); oldAck(message(), 2);
  assert.equal(channel.getStatus().state, 'disconnected');
  assert.equal(channel.getStatus().qrDataUrl, null);
  assert.deepEqual(acks, []);
  assert.equal(client.destroyCalls, 1);
});

test('a factory finishing after cancellation is destroyed and rapid reconnect works', async t => {
  const gate = deferred();
  const oldClient = new FakeClient(), newClient = new FakeClient();
  let calls = 0;
  const { channel } = fixture(t, { clientFactory: () => ++calls === 1 ? gate.promise : newClient });
  await channel.connect();
  await flush();
  await channel.disconnect();
  await channel.connect();
  await flush();
  assert.equal(channel.client, newClient);
  gate.resolve(oldClient); await flush();
  assert.equal(oldClient.destroyCalls, 1);
  assert.equal(channel.client, newClient);
  assert.equal(newClient.initializeCalls, 1);
});

test('remote logout invalidates later ready/message events from that client', async t => {
  const { channel, client } = await ready(t);
  const incoming = [];
  channel.on('message', value => incoming.push(value));
  client.emit('disconnected', 'LOGOUT');
  client.emit('ready');
  client.emit('message_create', message());
  await flush();
  assert.equal(channel.getStatus().state, 'disconnected');
  assert.deepEqual(incoming, []);
});

test('authentication failure invalidates pending QR and late ready events', async t => {
  const gate = deferred();
  const { channel } = fixture(t, { qrEncoder: () => gate.promise });
  await channel.connect(); await flush();
  const client = channel.client;
  client.emit('qr', 'pending');
  client.emit('auth_failure');
  gate.resolve('data:late'); await flush();
  client.emit('ready');
  assert.equal(channel.getStatus().state, 'error');
  assert.equal(channel.getStatus().qrDataUrl, null);
});

test('slow destroy from disconnect cannot overwrite a new ready connection', async t => {
  const { channel, client } = await ready(t);
  const gate = deferred();
  client.destroy = () => gate.promise;
  const disconnecting = channel.disconnect();
  await channel.connect(); await flush();
  assert.equal(channel.client, null, 'replacement waits for the LocalAuth profile to be released');
  gate.resolve(); await disconnecting; await flush();
  const replacement = channel.client;
  replacement.emit('ready');
  assert.equal(channel.getStatus().state, 'ready');
  assert.equal(channel.client, replacement);
});

test('inbound and outbound messages normalize peer, timestamp and acknowledgement', async t => {
  const { channel, client } = await ready(t);
  const incoming = [];
  channel.on('message', value => incoming.push(value));
  client.emit('message_create', message());
  client.emit('message_create', message({ id: { _serialized: 'out-1' }, fromMe: true, from: '15550001111@c.us', to: '15554445555@c.us', ack: -1 }));
  await flush();
  const received = incoming.find(value => value.direction === 'in'), sent = incoming.find(value => value.direction === 'out');
  assert.equal(incoming.length, 2);
  assert.equal(received.name, '客户');
  assert.equal(received.phone, '15552223333');
  assert.equal(received.timestamp, 1700000000000);
  assert.equal(received.isHistorical, false);
  assert.equal(sent.chatId, '15554445555@c.us');
  assert.equal(sent.name, '', 'outbound message contact is the sender, not the peer');
  assert.equal(sent.ack, -1);
});

test('group, status, broadcast and malformed messages are ignored', async t => {
  const { channel, client } = await ready(t);
  const incoming = [];
  channel.on('message', value => incoming.push(value));
  for (const changes of [
    { from: '123@g.us' }, { fromMe: true, to: '123@g.us' }, { from: 'status@broadcast' },
    { isStatus: true }, { from: '' }, { id: {} },
  ]) client.emit('message_create', message(changes));
  await flush();
  assert.deepEqual(incoming, []);
});

test('media messages use readable placeholders and missing contact does not discard text', async t => {
  const { channel } = await ready(t);
  const incoming = [];
  channel.on('message', value => incoming.push(value));
  await channel.ingest(message({ type: 'image', body: '', getContact: async () => { throw new Error('unavailable'); } }), false);
  await channel.ingest(message({ id: { _serialized: 'ptt-1' }, type: 'ptt', body: '' }), false);
  assert.equal(incoming[0].body, '[图片]');
  assert.equal(incoming[0].name, '');
  assert.equal(incoming[1].body, '[语音]');
});

test('LID is preserved as chat identity and resolved phone is a separate field', async t => {
  const { channel, client } = await ready(t);
  const incoming = [];
  channel.on('message', value => incoming.push(value));
  await channel.ingest(message({ from: '888888@lid' }), false);
  assert.equal(incoming[0].chatId, '888888@lid');
  assert.equal(incoming[0].phone, '15559990000');
  client.getContactLidAndPhone = async () => [];
  await channel.ingest(message({ id: { _serialized: 'lid-2' }, from: '999999@lid' }), false);
  assert.equal(incoming[1].phone, '', 'a LID must never be presented as a phone number');
});

test('message contact lookup finishing after disconnect cannot emit a stale message', async t => {
  const { channel, client } = await ready(t);
  const gate = deferred(), incoming = [];
  channel.on('message', value => incoming.push(value));
  client.emit('message_create', message({ getContact: () => gate.promise }));
  await channel.disconnect();
  gate.resolve({ pushname: 'stale' }); await flush();
  assert.deepEqual(incoming, []);
});

test('send rejects disconnected, unregistered, unsupported peer and invalid content', async t => {
  const { channel } = fixture(t);
  await assert.rejects(channel.sendText('15552223333', 'hello'), /尚未连接/);
  await channel.connect(); await flush();
  const client = channel.client;
  client.emit('ready');
  client.getNumberId = async () => null;
  await assert.rejects(channel.sendText('15552223333', 'hello'), /尚未注册/);
  await assert.rejects(channel.sendText('123@g.us', 'hello'), /私聊/);
  await assert.rejects(channel.sendText('15552223333', '  '), /消息长度/);
  await assert.rejects(channel.sendText('15552223333', 'x'.repeat(10001)), /消息长度/);
  assert.equal(client.sent.length, 0);
});

test('send normalizes international phone and keeps an existing LID destination', async t => {
  const { channel, client } = await ready(t);
  const sent = await channel.sendText('+1 (555) 222-3333', 'hello');
  assert.deepEqual(client.lookup, ['15552223333']);
  assert.deepEqual(client.sent[0], { chatId: '15552223333@c.us', body: 'hello', options: { sendSeen: false } });
  assert.equal(sent.externalId, 'sent-1');
  await channel.sendText('777777@lid', 'lid hello');
  assert.equal(client.sent[1].chatId, '777777@lid');
  assert.equal(client.lookup.length, 1);
});

test('send cancelled during number lookup never reaches a replacement account', async t => {
  const { channel, client } = await ready(t);
  const gate = deferred();
  client.getNumberId = () => gate.promise;
  const sending = channel.sendText('15552223333', 'hello');
  await channel.disconnect();
  await channel.connect(); await flush();
  const replacement = channel.client;
  replacement.emit('ready');
  gate.resolve({ _serialized: '15552223333@c.us' });
  await assert.rejects(sending, /连接|中断/);
  assert.deepEqual(client.sent, []);
  assert.deepEqual(replacement.sent, []);
});

test('send authorization changing during number lookup cancels before sending', async t => {
  const { channel, client } = await ready(t), gate = deferred(), started = deferred();
  let allowed = true;
  client.getNumberId = () => { started.resolve(); return gate.promise; };
  const sending = channel.sendText('15552223333', 'Synthetic automatic reply', { shouldSend: () => allowed });
  await started.promise; allowed = false; gate.resolve({ _serialized: '15552223333@c.us' });
  await assert.rejects(sending, error => error.code === 'SEND_CANCELLED' && /已取消/.test(error.message));
  assert.deepEqual(client.sent, []);
});

test('send authorization is checked at preflight but does not relabel a committed send as cancelled', async t => {
  const { channel, client } = await ready(t);
  await assert.rejects(channel.sendText('15552223333', 'Must not start', { shouldSend: () => false }), error => error.code === 'SEND_CANCELLED');
  assert.deepEqual(client.lookup, []); assert.deepEqual(client.sent, []);
  let allowed = true;
  client.sendMessage = async () => { allowed = false; return message({ fromMe: true, id: { _serialized: 'committed-before-state-change' }, ack: 2 }); };
  const sent = await channel.sendText('777777@lid', 'Committed reply', { shouldSend: () => allowed });
  assert.equal(sent.externalId, 'committed-before-state-change'); assert.equal(sent.ack, 2);
});

test('send materializes a returned message key when serialized ID is missing', async t => {
  const { channel, client } = await ready(t);
  client.sendMessage = async () => ({ id: { fromMe: true, remote: { user: '777777', server: 'lid' }, id: 'synthetic-message-key' }, timestamp: 1700000000, ack: 2 });
  const sent = await channel.sendText('777777@lid', 'hi');
  assert.equal(sent.externalId, 'true_777777@lid_synthetic-message-key'); assert.equal(sent.ack, 2);
  client.sendMessage = async () => ({ id: { toString: () => 'true_777777@lid_existing-key' }, timestamp: 1700000000, ack: 1 });
  assert.equal((await channel.sendText('777777@lid', 'hi')).externalId, 'true_777777@lid_existing-key');
  client.sendMessage = async () => undefined;
  await assert.rejects(channel.sendText('777777@lid', 'hi'), /未返回可确认的消息标识/);
});

test('outgoing live echo does not wait for contact or LID phone lookup before confirmation', async t => {
  const { channel, client } = await ready(t), incoming = [], contact = deferred(), mapping = deferred();
  client.getContactLidAndPhone = () => mapping.promise;
  channel.on('message', value => incoming.push(value));
  client.emit('message_create', message({ fromMe: true, to: '777777@lid', id: { _serialized: 'outgoing-immediate' }, ack: 2, getContact: () => contact.promise }));
  await flush();
  assert.equal(incoming.length, 1); assert.equal(incoming[0].externalId, 'outgoing-immediate'); assert.equal(incoming[0].ack, 2);
  contact.resolve({}); mapping.resolve([]);
});

test('send returning after account replacement cannot report completion against the new connection', async t => {
  const { channel, client } = await ready(t), gate = deferred(), started = deferred();
  client.sendMessage = () => { started.resolve(); return gate.promise; };
  const sending = channel.sendText('777777@lid', 'hi'); await started.promise;
  await channel.disconnect(); await channel.connect(); await flush(); channel.client.emit('ready');
  gate.resolve(message({ fromMe: true, id: { _serialized: 'old-account-completion' } }));
  await assert.rejects(sending, /连接|中断/);
});

test('history sync indexes every private chat beyond thirty before fetching and flags history', async t => {
  const { channel, client } = await ready(t);
  const fetched = [], incoming = [], metadata = [], order = [];
  channel.on('message', value => incoming.push(value));
  channel.on('conversation', value => { metadata.push(value); order.push('metadata'); });
  const chat = (id, timestamp) => ({
    id: { _serialized: `${id}@c.us` }, isGroup: false, timestamp,
    async fetchMessages(options) { fetched.push({ id, options }); order.push('fetch'); return [message({ id: { _serialized: `history-${id}` }, from: `${id}@c.us` })]; },
  });
  client.chats = Array.from({ length: 35 }, (_, index) => chat(String(10000 + index), index));
  client.chats.push({ id: { _serialized: '123@g.us' }, isGroup: true, timestamp: 9999, fetchMessages() { throw new Error('group must not be fetched'); } });
  client.chats.push({ id: { _serialized: 'status@broadcast' }, timestamp: 9999, fetchMessages() { throw new Error('status must not be fetched'); } });
  const result = await channel.sync();
  assert.equal(result.conversations, 35);
  assert.equal(result.totalConversations, 35);
  assert.equal(result.messages, 35);
  assert.equal(result.exhaustedConversations, 35); assert.equal(result.incompleteConversations, 0);
  assert.equal(metadata.length, 35);
  assert.ok(order.slice(0, 35).every(value => value === 'metadata'));
  assert.equal(fetched[0].id, '10034');
  assert.equal(fetched.at(-1).id, '10000');
  assert.ok(fetched.every(item => item.options.limit === 100));
  assert.ok(incoming.every(item => item.isHistorical));
  assert.equal(client.sent.length, 0); assert.equal(client.initializeCalls, 1);
  assert.equal(channel.getStatus().syncing, false);
});

test('public history fallback imports more than one hundred messages across growing windows without duplicates', async t => {
  const { channel, client } = await ready(t);
  const history = Array.from({ length: 257 }, (_, index) => message({ id: { _serialized: `fallback-${index}` }, timestamp: 1700000000 + index }));
  const limits = [], incoming = [];
  channel.on('message', value => incoming.push(value));
  client.chats = [{ id: { _serialized: '15552223333@c.us' }, timestamp: 1, async fetchMessages({ limit }) { limits.push(limit); return history.slice(-limit); } }];
  const result = await channel.sync();
  assert.deepEqual(limits, [100, 200, 300]);
  assert.equal(result.messages, 257); assert.equal(result.exhaustedConversations, 1); assert.equal(result.incompleteConversations, 0);
  assert.equal(new Set(incoming.map(value => value.externalId)).size, 257);
  assert.ok(incoming.every(value => value.isHistorical));
  assert.equal(client.sent.length, 0); assert.equal(client.initializeCalls, 1);
});

test('browser history imports every cached message and multiple older pages without a total cap', async t => {
  const { channel, client } = await ready(t);
  const chatId = '15552223333@c.us';
  const cached = Array.from({ length: 137 }, (_, index) => historyModel(`cached-${index}`, chatId, 1700001000 + index));
  const first = Array.from({ length: 81 }, (_, index) => historyModel(`earlier-one-${index}`, chatId, 1700000800 + index));
  const second = Array.from({ length: 77 }, (_, index) => historyModel(`earlier-two-${index}`, chatId, 1700000600 + index));
  const raw = { id: { _serialized: chatId }, t: 1700001136, formattedTitle: 'Synthetic all history', msgs: { getModelsArray: () => cached } };
  const browser = installHistoryBrowser(client, [raw], new Map([[chatId, [first, second, []]]]));
  const incoming = []; channel.on('message', value => incoming.push(value));
  const result = await channel.sync();
  assert.equal(browser.calls.get(chatId), 3);
  assert.equal(result.messages, 295); assert.equal(result.exhaustedConversations, 1); assert.equal(result.incompleteConversations, 0);
  assert.equal(new Set(incoming.map(value => value.externalId)).size, 295);
  assert.ok(cached.every(model => incoming.some(value => value.externalId === model.id._serialized)));
  assert.ok(incoming.every(value => value.isHistorical));
  assert.equal(client.sent.length, 0); assert.equal(client.initializeCalls, 1);
});

test('history end signals still import extra cached messages hydrated outside the returned page', async t => {
  for (const end of [[], null, undefined]) {
    const { channel, client } = await ready(t);
    const chatId = '15552223333@c.us', cached = [historyModel('initial-cached', chatId, 1700000100)];
    const raw = { id: { _serialized: chatId }, t: 1700000100, formattedTitle: 'Synthetic hydrated cache', msgs: { getModelsArray: () => cached } };
    const browser = installHistoryBrowser(client, [raw], new Map([[chatId, [() => {
      cached.push({ ...historyModel('hydrated-image', chatId, 1700000098), type: 'image', body: '' }, { ...historyModel('hydrated-video', chatId, 1700000099), type: 'video', body: '' });
      return end;
    }]]]));
    const incoming = []; channel.on('message', value => incoming.push(value));
    const result = await channel.sync();
    assert.equal(browser.calls.get(chatId), 1);
    assert.equal(result.messages, 3); assert.equal(result.exhaustedConversations, 1);
    assert.equal(result.incompleteConversations, 0); assert.equal(result.failedConversations, 0);
    assert.deepEqual(new Set(incoming.map(value => value.externalId)), new Set(['initial-cached', 'hydrated-image', 'hydrated-video']));
    assert.equal(incoming.length, 3, 'the final cache pass must deduplicate the initially imported message');
    assert.ok(incoming.every(value => value.isHistorical));
    assert.equal(incoming.find(value => value.externalId === 'hydrated-image').body, '[图片]');
    assert.equal(incoming.find(value => value.externalId === 'hydrated-video').body, '[视频]');
    assert.deepEqual(client.sent, []);
  }
});

test('a failed earlier-page read still preserves newly hydrated cached messages', async t => {
  const { channel, client } = await ready(t);
  const chatId = '15552223333@c.us', cached = [historyModel('before-failed-page', chatId, 1700000100)];
  const raw = { id: { _serialized: chatId }, t: 1700000100, formattedTitle: 'Synthetic partial hydration', msgs: { getModelsArray: () => cached } };
  const failAfterHydration = () => {
    if (cached.length === 1) cached.push(historyModel('hydrated-before-error-one', chatId, 1700000098), historyModel('hydrated-before-error-two', chatId, 1700000099));
    throw new Error('Synthetic loader failure');
  };
  const browser = installHistoryBrowser(client, [raw], new Map([[chatId, [failAfterHydration, failAfterHydration]]]));
  const incoming = []; channel.on('message', value => incoming.push(value));
  const result = await channel.sync();
  assert.equal(browser.calls.get(chatId), 2);
  assert.equal(result.messages, 3); assert.equal(result.failedConversations, 1); assert.equal(result.incompleteConversations, 1);
  assert.equal(incoming.length, 3); assert.equal(new Set(incoming.map(value => value.externalId)).size, 3);
  assert.ok(incoming.every(value => value.isHistorical)); assert.deepEqual(client.sent, []);
});

test('repeated browser history pages stop as incomplete without endless reads or duplicate imports', async t => {
  const { channel, client } = await ready(t);
  const chatId = '15552223333@c.us', repeated = Array.from({ length: 105 }, (_, index) => historyModel(`repeated-${index}`, chatId, 1700000000 + index));
  const raw = { id: { _serialized: chatId }, t: 1700000104, formattedTitle: 'Synthetic repeated page', msgs: { getModelsArray: () => repeated } };
  const browser = installHistoryBrowser(client, [raw], new Map([[chatId, [repeated, repeated, repeated]]]));
  const incoming = []; channel.on('message', value => incoming.push(value));
  const result = await channel.sync();
  assert.equal(browser.calls.get(chatId), 2);
  assert.equal(result.messages, 105); assert.equal(result.incompleteConversations, 1); assert.equal(result.exhaustedConversations, 0);
  assert.equal(result.failedConversations, 0); assert.equal(incoming.length, 105);
  assert.match(channel.getStatus().syncError, /历史未完成/);
  assert.equal(channel.getStatus().syncing, false); assert.equal(client.sent.length, 0);
});

test('history fetch finishing after disconnect cannot import stale messages', async t => {
  const { channel, client } = await ready(t);
  const gate = deferred(), started = deferred(), incoming = [];
  channel.on('message', value => incoming.push(value));
  client.chats = [{ id: { _serialized: '15552223333@c.us' }, isGroup: false, timestamp: 1, fetchMessages() { started.resolve(); return gate.promise; } }];
  const syncing = channel.sync();
  await started.promise;
  await channel.disconnect();
  await channel.connect(); await flush();
  const replacement = channel.client;
  replacement.info = { wid: { user: '15550009999', _serialized: '15550009999@c.us' }, pushname: 'Replacement fixture' };
  replacement.emit('ready');
  gate.resolve([message()]);
  await assert.rejects(syncing, /连接|中断/);
  assert.deepEqual(incoming, []);
  assert.equal(channel.getStatus().state, 'ready');
  assert.equal(channel.getStatus().accountId, '15550009999@c.us');
  assert.deepEqual(client.sent, []); assert.deepEqual(replacement.sent, []);
  assert.equal(channel.getStatus().syncing, false);
});

test('an older browser page finishing after reconnect cannot enter the replacement account', async t => {
  const { channel, client } = await ready(t);
  const gate = deferred(), started = deferred(), chatId = '15552223333@c.us';
  const raw = { id: { _serialized: chatId }, t: 1, formattedTitle: 'Synthetic pending page', msgs: { getModelsArray: () => [] } };
  installHistoryBrowser(client, [raw], new Map([[chatId, [() => { started.resolve(); return gate.promise; }]]]));
  const incoming = []; channel.on('message', value => incoming.push(value));
  const syncing = channel.sync(); await started.promise;
  await channel.disconnect(); await channel.connect(); await flush();
  const replacement = channel.client;
  replacement.info = { wid: { user: '15550009999', _serialized: '15550009999@c.us' }, pushname: 'Replacement fixture' };
  replacement.emit('ready');
  gate.resolve([historyModel('stale-earlier-page', chatId, 1)]);
  await assert.rejects(syncing, /连接|断开|中断/);
  assert.deepEqual(incoming, []); assert.equal(channel.getStatus().accountId, '15550009999@c.us');
  assert.equal(channel.getStatus().state, 'ready'); assert.equal(channel.getStatus().syncing, false);
  assert.deepEqual(client.sent, []); assert.deepEqual(replacement.sent, []);
});

test('sync coalesces an ongoing import and clears syncing after errors', async t => {
  const { channel, client } = await ready(t);
  const gate = deferred();
  client.getChats = () => gate.promise;
  const syncing = channel.sync();
  assert.deepEqual(await channel.sync(), { syncing: true });
  gate.reject(new Error('fetch failed'));
  await assert.rejects(syncing, /私聊暂时无法读取/);
  assert.equal(channel.getStatus().syncing, false);
  assert.match(channel.getStatus().syncError, /同步/);
});

test('one unavailable history does not hide other real conversations or messages', async t => {
  const { channel, client } = await ready(t);
  const metadata = [], incoming = [];
  channel.on('conversation', event => metadata.push(event));
  channel.on('message', event => incoming.push(event));
  client.chats = [
    { id: { _serialized: '15552220001@c.us' }, name: 'Synthetic unavailable', timestamp: 2, async fetchMessages() { throw new Error('private browser internals must stay private'); } },
    { id: { _serialized: '15552220002@c.us' }, name: 'Synthetic available', timestamp: 1, async fetchMessages() { return [message({ id: { _serialized: 'usable-history' }, from: '15552220002@c.us' })]; } },
  ];
  const result = await channel.sync();
  assert.equal(result.conversations, 2);
  assert.equal(result.totalConversations, 2);
  assert.equal(result.messages, 1);
  assert.equal(result.failedConversations, 1);
  assert.equal(result.incompleteConversations, 1); assert.equal(result.exhaustedConversations, 1);
  assert.equal(metadata.length, 2);
  assert.ok(metadata.every(event => event.isHistorical));
  assert.equal(incoming.length, 1);
  assert.equal(incoming[0].isHistorical, true);
  assert.equal(channel.getStatus().syncing, false);
  assert.deepEqual(channel.getStatus().syncProgress, { phase: 'history', conversations: 2, totalConversations: 2, messages: 1, failedConversations: 1, pendingConversations: 0, incompleteConversations: 1, exhaustedConversations: 1 });
  assert.doesNotMatch(channel.getStatus().syncError, /private browser internals/);
  assert.deepEqual(client.sent, []);
});

test('acknowledgements are forwarded with external message identity', async t => {
  const { channel, client } = await ready(t);
  const acks = [];
  channel.on('ack', value => acks.push(value));
  client.emit('message_ack', message(), 3);
  assert.deepEqual(acks, [{ externalId: 'incoming-1', ack: 3 }]);
});

test('logout closes active client and clears the displayed account', async t => {
  const { channel, client } = await ready(t);
  await channel.logout();
  assert.equal(client.logoutCalls, 1);
  assert.equal(client.destroyCalls, 1);
  assert.equal(channel.getStatus().state, 'disconnected');
  assert.equal(channel.getStatus().accountId, '');
});

test('offline logout explains how to revoke the linked device', async t => {
  const { channel } = fixture(t);
  await assert.rejects(channel.logout(), /已关联的设备/);
  assert.equal(channel.getStatus().state, 'disconnected');
});

test('failed logout still closes the client and reports manual revocation', async t => {
  const { channel, client } = await ready(t);
  client.logout = async () => { throw new Error('browser unavailable'); };
  await assert.rejects(channel.logout(), /已关联的设备/);
  assert.equal(client.destroyCalls, 1);
  assert.equal(channel.client, null);
  assert.equal(channel.getStatus().state, 'disconnected');
  assert.match(channel.getStatus().error, /未能确认/);
});

test('reconnecting waits for an in-flight logout before opening a new client', async t => {
  const { channel, client } = await ready(t);
  const gate = deferred();
  client.logout = () => gate.promise;
  const loggingOut = channel.logout();
  await channel.connect(); await flush();
  assert.equal(channel.client, null);
  gate.resolve(); await loggingOut; await flush();
  const replacement = channel.client;
  replacement.emit('ready');
  assert.equal(channel.getStatus().state, 'ready');
  assert.equal(channel.client, replacement);
});

test('a stalled contact lookup cannot indefinitely block a customer reply', async t => {
  const {channel,client}=await ready(t,{metadataTimeoutMs:10});const incoming=[];channel.on('message',m=>incoming.push(m));
  client.emit('message_create',message({getContact:()=>new Promise(()=>{})}));
  await new Promise(resolve=>setTimeout(resolve,35));assert.equal(incoming.length,1);assert.equal(incoming[0].body,'你好');assert.equal(incoming[0].direction,'in');
});

test('a stalled LID phone lookup does not discard the reply or relabel the LID as a phone',async t=>{
  const {channel,client}=await ready(t,{metadataTimeoutMs:10});const incoming=[];channel.on('message',m=>incoming.push(m));client.getContactLidAndPhone=()=>new Promise(()=>{});
  client.emit('message_create',message({from:'888888@lid'}));await new Promise(resolve=>setTimeout(resolve,35));assert.equal(incoming.length,1);assert.equal(incoming[0].phone,'');assert.equal(incoming[0].chatId,'888888@lid');
});

test('system events are filtered before contact lookups and never appear as customer text',async t=>{
  const {channel}=await ready(t);let lookups=0;const incoming=[];channel.on('message',m=>incoming.push(m));
  for(const type of ['e2e_notification','notification_template','protocol','gp2'])await channel.ingest(message({type,body:'',getContact:async()=>{lookups++;return{};}}),false);
  assert.equal(lookups,0);assert.equal(incoming.length,0);
});

test('cache reconciliation recovers missed callbacks and later-decrypted content without a thirty-chat cap',async t=>{
  const {channel,client}=await ready(t);channel.connectedAt=Date.now()-2000;
  const chatId='15552223333@c.us',now=Math.floor(Date.now()/1000);
  const cached=[historyModel('old-cached',chatId,1700000000),{...historyModel('delayed-cached',chatId,now),type:'ciphertext',body:''}];
  const raw={id:{_serialized:chatId},t:now,formattedTitle:'Fixture',msgs:{getModelsArray:()=>cached}};
  const chats=Array.from({length:35},(_,i)=>({id:{_serialized:`1555000${String(i).padStart(4,'0')}@c.us`},t:now-i-1,formattedTitle:'Fixture empty',msgs:{getModelsArray:()=>[]}}));chats.push(raw);
  installHistoryBrowser(client,chats,new Map());const incoming=[];channel.on('message',m=>incoming.push(m));
  await channel.reconcileCache();assert.equal(incoming.length,2);assert.equal(channel.cacheVersions.size,36);assert.equal(incoming.find(m=>m.externalId==='old-cached').isHistorical,true);
  const pending=incoming.find(m=>m.externalId==='delayed-cached');assert.equal(pending.body,'[消息内容等待手机同步]');assert.equal(pending.isHistorical,false);
  cached[1]={...cached[1],type:'chat',body:'已经解密的真实回复'};await channel.reconcileCache();assert.equal(incoming.length,3);assert.equal(incoming[2].body,'已经解密的真实回复');
  await channel.reconcileCache();assert.equal(incoming.length,3);
  cached.push(historyModel('missed-new-event',chatId,now));await channel.reconcileCache();assert.equal(incoming.length,4);assert.equal(incoming[3].isHistorical,false);assert.equal(client.sent.length,0);
});

test('message edits are forwarded as updates instead of creating a duplicate reply',async t=>{
  const {channel,client}=await ready(t);const incoming=[];channel.on('message',m=>incoming.push(m));
  client.emit('message_edit',message(),'客户修改后的回复');await flush();assert.equal(incoming.length,1);assert.equal(incoming[0].body,'客户修改后的回复');assert.equal(incoming[0].isEdit,true);
});
