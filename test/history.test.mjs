import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import wweb from 'whatsapp-web.js';
import { getRecentPrivateChats, getAllPrivateChats, getCachedPrivateMessages, fetchEarlierPrivateMessages } from '../server/history.mjs';

function browserClient(window, additional = {}) {
  const calls = [];
  return {
    calls,
    pupPage: {
      async evaluate(callback, ...args) {
        calls.push(args);
        const value = await runInNewContext(`(${callback.toString()})(...args)`, { window, args });
        return structuredClone(value);
      },
    },
    ...additional,
  };
}

const rawChat = (id, t, changes = {}) => ({ id: { _serialized: id }, t, formattedTitle: `Synthetic ${id}`, unreadCount: 2, ...changes });
function messageModel(id, t, { fromMe = false } = {}) {
  return {
    id: { _serialized: id, id: `synthetic-${id}`, fromMe, remote: '15552220000@c.us' },
    type: 'chat', body: `synthetic fixture ${id}`, t, ack: 2,
    from: fromMe ? '15550000000@c.us' : '15552220000@c.us',
    to: fromMe ? '15552220000@c.us' : '15550000000@c.us',
  };
}

test('raw metadata filters poisoned groups before serialization and keeps latest private IDs', async () => {
  let fullSerializations = 0, fallbackCalls = 0;
  const group = rawChat('900@g.us', 999);
  Object.defineProperty(group, 'groupMetadata', { get() { throw new Error('poisoned group metadata'); } });
  const privateChats = [rawChat('15550000001@c.us', 1), rawChat('777777@lid', 5), rawChat('15550000002@c.us', 3)];
  privateChats[0].serialize = () => { throw new Error('full chat serialization must not run'); };
  const window = {
    require(name) { assert.equal(name, 'WAWebCollections'); return { Chat: { getModelsArray: () => [group, ...privateChats, rawChat('status@broadcast', 99), rawChat('900@newsletter', 100)] } }; },
    WWebJS: { getChatModel() { fullSerializations++; throw new Error('must never run'); } },
  };
  const client = browserClient(window, { async getChats() { fallbackCalls++; throw new Error('must not use fallback'); } });
  const chats = await getRecentPrivateChats(client, { limit: 2 });
  assert.equal(fallbackCalls, 0);
  assert.equal(fullSerializations, 0);
  assert.ok(chats.every(chat => chat instanceof wweb.Chat));
  assert.deepEqual(chats.map(chat => chat.id._serialized), ['777777@lid', '15550000002@c.us']);
  assert.equal(chats[0].name, 'Synthetic 777777@lid');
  assert.equal(chats[0].timestamp, 5);
  assert.equal(chats[0].unreadCount, 2);
  assert.equal(chats[0].lastMessage, undefined);
});

test('an empty readable raw collection stays empty without public API fallback', async () => {
  let fallbackCalls = 0;
  const client = browserClient({ require: () => ({ Chat: { getModelsArray: () => [] } }) }, { async getChats() { fallbackCalls++; return [rawChat('15550000001@c.us', 1)]; } });
  assert.deepEqual(await getRecentPrivateChats(client), []);
  assert.equal(fallbackCalls, 0);
});

test('public API fallback is used when the browser evaluator is unavailable', async () => {
  const first = { id: { _serialized: '15550000001@c.us' }, timestamp: 1, isGroup: false };
  const latest = { id: { _serialized: '777777@lid' }, timestamp: 7, isGroup: false };
  const chats = [first, latest, { id: { _serialized: '888@g.us' }, timestamp: 99, isGroup: true }];
  const result = await getRecentPrivateChats({ getChats: async () => chats }, { limit: 1 });
  assert.equal(result[0], latest);
  assert.equal(chats[0], first, 'fallback must not mutate client chat order');
});

test('raw evaluation failure falls back once and retains private filtering', async () => {
  let calls = 0;
  const client = { pupPage: { async evaluate() { throw new Error('synthetic private diagnostics'); } }, async getChats() { calls++; return [{ id: { _serialized: '777777@lid' }, timestamp: 7 }, { id: { _serialized: '888@broadcast' }, timestamp: 99 }]; } };
  assert.deepEqual((await getRecentPrivateChats(client)).map(chat => chat.id._serialized), ['777777@lid']);
  assert.equal(calls, 1);
});

test('invalid raw result falls back and total failure exposes a fixed error only', async () => {
  let calls = 0;
  const client = { pupPage: { evaluate: async () => undefined }, async getChats() { calls++; throw new Error('DO-NOT-EXPOSE-CUSTOMER-CONTENT'); } };
  await assert.rejects(getRecentPrivateChats(client), error => error.message === 'WhatsApp 客户私聊暂时无法读取，请稍后重新同步。' && !error.cause);
  assert.equal(calls, 1);
});

test('metadata failure on one private chat does not hide healthy chats', async () => {
  const poison = rawChat('15550000001@c.us', 8);
  Object.defineProperty(poison, 'formattedTitle', { get() { throw new Error('bad title'); } });
  const client = browserClient({ require: () => ({ Chat: { getModelsArray: () => [poison, rawChat('777777@lid', 2), rawChat('15550000002@c.us', 9, { groupMetadata: {} })] } }) });
  assert.deepEqual((await getRecentPrivateChats(client)).map(chat => chat.id._serialized), ['777777@lid']);
});

test('constructed public Chat fetchMessages uses getAsModel:false and public Message', async () => {
  const raw = rawChat('15552220000@c.us', 5, { msgs: { getModelsArray: () => [messageModel('one', 5)] } });
  let fullSerializations = 0;
  const window = {
    require: name => { assert.equal(name, 'WAWebCollections'); return { Chat: { getModelsArray: () => [raw] } }; },
    WWebJS: {
      async getChat(id, options) { assert.equal(id, '15552220000@c.us'); assert.equal(options.getAsModel, false); return raw; },
      getChatModel() { fullSerializations++; throw new Error('must not serialize full chat'); },
      getMessageModel: value => value,
    },
  };
  const client = browserClient(window);
  const [chat] = await getRecentPrivateChats(client);
  const [message] = await chat.fetchMessages({ limit: 1 });
  assert.equal(fullSerializations, 0);
  assert.ok(message instanceof wweb.Message);
  assert.equal(message.id._serialized, 'one');
  assert.equal(message.timestamp, 5);
  assert.equal(typeof message.getContact, 'function');
});

test('cached message fallback skips poison and notifications while preserving latest order and limit', async () => {
  const rawMessages = [messageModel('old', 1), messageModel('new', 8, { fromMe: true }), messageModel('middle', 5), { ...messageModel('notification', 99), isNotification: true }, messageModel('poison', 10)];
  let fullChatSerializations = 0, fetchCalls = 0;
  const raw = { msgs: { getModelsArray: () => rawMessages } };
  const client = browserClient({
    require(name) { assert.equal(name, 'WAWebCollections'); return { Chat: { get(id) { assert.equal(id, '15552220000@c.us'); return raw; } } }; },
    WWebJS: { getChatModel() { fullChatSerializations++; throw new Error('must never run'); }, getMessageModel(value) { if (value.id._serialized === 'poison') throw new Error('poisoned serializer'); return value; } },
  }, { getContactById: async id => ({ id }) });
  const chat = { id: { _serialized: '15552220000@c.us' }, fetchMessages() { fetchCalls++; throw new Error('helper must only access cache'); } };
  const messages = await getCachedPrivateMessages(client, chat, { limit: 2 });
  assert.equal(fetchCalls, 0);
  assert.equal(fullChatSerializations, 0);
  assert.ok(messages.every(message => message instanceof wweb.Message));
  assert.deepEqual(messages.map(message => message.id._serialized), ['middle', 'new']);
  assert.equal(messages[1].fromMe, true);
  assert.equal(messages[1].to, '15552220000@c.us');
  assert.deepEqual(await messages[0].getContact(), { id: '15552220000@c.us' });
});

test('cached chat lookup retries a Wid when string lookup is unavailable', async () => {
  const lookedUp = [];
  const raw = { msgs: { getModelsArray: () => [messageModel('wid-message', 1)] } };
  const client = browserClient({
    require(name) {
      if (name === 'WAWebWidFactory') return { createWid: id => ({ _serialized: id }) };
      assert.equal(name, 'WAWebCollections');
      return { Chat: { get(id) { lookedUp.push(id); if (typeof id === 'string') throw new Error('expects Wid'); return raw; } } };
    },
    WWebJS: { getMessageModel: value => value },
  });
  const messages = await getCachedPrivateMessages(client, { id: { _serialized: '777777@lid' } });
  assert.equal(lookedUp.length, 2);
  assert.equal(lookedUp[0], '777777@lid');
  assert.equal(lookedUp[1]._serialized, '777777@lid');
  assert.equal(messages[0].id._serialized, 'wid-message');
});

test('nonprivate cached requests never evaluate browser state', async () => {
  let calls = 0;
  const client = { pupPage: { async evaluate() { calls++; throw new Error('must not run'); } } };
  await assert.rejects(getCachedPrivateMessages(client, { id: { _serialized: '123@g.us' } }), /缓存记录暂时无法读取/);
  assert.equal(calls, 0);
});

test('cached errors expose no browser exception details', async () => {
  const client = browserClient({ require() { throw new Error('DO-NOT-EXPOSE-CUSTOMER-CONTENT'); } });
  await assert.rejects(getCachedPrivateMessages(client, { id: { _serialized: '777777@lid' } }), error => error.message === 'WhatsApp 当前私聊的缓存记录暂时无法读取。' && !error.cause);
});

test('zero limit avoids all collection and message work', async () => {
  const client = { pupPage: { evaluate() { throw new Error('must not run'); } }, getChats() { throw new Error('must not run'); } };
  assert.deepEqual(await getRecentPrivateChats(client, { limit: 0 }), []);
  assert.deepEqual(await getCachedPrivateMessages(client, { id: { _serialized: '777777@lid' } }, { limit: 0 }), []);
});

test('default, null and all alias return more than thirty raw private chats without a cap', async () => {
  const privateChats = Array.from({ length: 67 }, (_, index) => rawChat(`${15550000000 + index}@${index % 2 ? 'lid' : 'c.us'}`, index + 1));
  const poisonedGroup = rawChat('group@g.us', 1000);
  Object.defineProperty(poisonedGroup, 'groupMetadata', { get() { throw new Error('group metadata must not be touched'); } });
  const client = browserClient({ require: () => ({ Chat: { getModelsArray: () => [poisonedGroup, rawChat('status@broadcast', 1001), rawChat('channel@newsletter', 1002), ...privateChats] } }) });
  for (const read of [() => getRecentPrivateChats(client), () => getRecentPrivateChats(client, { limit: null }), () => getAllPrivateChats(client)]) {
    const chats = await read();
    assert.equal(chats.length, 67);
    assert.equal(chats[0].id._serialized, privateChats[66].id._serialized);
    assert.equal(chats.at(-1).id._serialized, privateChats[0].id._serialized);
    assert.ok(chats.every(chat => /@(c\.us|lid)$/.test(chat.id._serialized)));
  }
  assert.ok(client.calls.every(([maximum]) => maximum === null));
  assert.equal((await getRecentPrivateChats(client, { limit: 31 })).length, 31);
});

test('uncapped public API fallback preserves every private chat and original collection order', async () => {
  const original = Array.from({ length: 45 }, (_, index) => ({ id: { _serialized: `${15550000000 + index}@c.us` }, timestamp: index }));
  const client = { getChats: async () => original };
  assert.equal((await getRecentPrivateChats(client)).length, 45);
  assert.equal((await getRecentPrivateChats(client, { limit: null })).length, 45);
  assert.equal((await getRecentPrivateChats(client, { limit: 35 })).length, 35);
  assert.equal(original[0].timestamp, 0);
});

test('default and null cached message limits retain all available history beyond thirty', async () => {
  const history = Array.from({ length: 73 }, (_, index) => messageModel(`all-${index}`, index + 1, { fromMe: index % 2 === 0 }));
  const raw = { msgs: { getModelsArray: () => [...history, { ...messageModel('notification', 500), isNotification: true }] } };
  const client = browserClient({ require: () => ({ Chat: { get: () => raw } }), WWebJS: { getMessageModel: value => value } });
  const chat = { id: { _serialized: '15552220000@c.us' } };
  for (const options of [undefined, { limit: null }]) {
    const messages = await getCachedPrivateMessages(client, chat, options);
    assert.equal(messages.length, 73);
    assert.deepEqual(messages.map(message => message.id._serialized), history.map(message => message.id._serialized));
    assert.ok(messages.every(message => message instanceof wweb.Message));
  }
  assert.ok(client.calls.every(([, maximum]) => maximum === null));
  const limited = await getCachedPrivateMessages(client, chat, { limit: 35 });
  assert.equal(limited.length, 35); assert.equal(limited[0].id._serialized, 'all-38'); assert.equal(limited.at(-1).id._serialized, 'all-72');
});

test('negative and nonfinite limits normalize to uncapped null before crossing CDP', async () => {
  const raw = rawChat('15552220000@c.us', 1, { msgs: { getModelsArray: () => Array.from({ length: 41 }, (_, index) => messageModel(`invalid-limit-${index}`, index)) } });
  const client = browserClient({ require: () => ({ Chat: { getModelsArray: () => Array.from({ length: 41 }, (_, index) => rawChat(`${15550000000 + index}@c.us`, index)), get: () => raw } }), WWebJS: { getMessageModel: value => value } });
  for (const limit of [-1, -30, Infinity, -Infinity, NaN]) {
    assert.equal((await getRecentPrivateChats(client, { limit })).length, 41);
    assert.equal((await getCachedPrivateMessages(client, raw, { limit })).length, 41);
  }
  assert.ok(client.calls.every(args => args.at(-1) === null));
});

test('earlier history reads one page per call for multiple uncapped pages and explicit exhaustion', async () => {
  const raw = rawChat('15552220000@c.us', 1000);
  const pages = [
    Array.from({ length: 47 }, (_, index) => messageModel(`page-one-${index}`, 300 + index)),
    Array.from({ length: 43 }, (_, index) => messageModel(`page-two-${index}`, 200 + index)),
    Array.from({ length: 38 }, (_, index) => messageModel(`page-three-${index}`, 100 + index)),
    [],
  ];
  let calls = 0, serializations = 0;
  const client = browserClient({
    require(name) {
      if (name === 'WAWebCollections') return { Chat: { get(id) { assert.equal(id, raw.id._serialized); return raw; } } };
      assert.equal(name, 'WAWebChatLoadMessages');
      return { async loadEarlierMsgs(options) { assert.deepEqual(Object.keys(options), ['chat']); assert.equal(options.chat, raw); return pages[calls++]; } };
    },
    WWebJS: { getChatModel() { throw new Error('must not serialize complete chat'); }, getMessageModel(model) { serializations++; return model; } },
  });
  for (let index = 0; index < 4; index++) {
    const result = await fetchEarlierPrivateMessages(client, raw);
    assert.equal(calls, index + 1);
    assert.equal(result.loadedCount, pages[index].length);
    assert.equal(result.exhausted, index === 3);
    assert.deepEqual(result.messages.map(message => message.id._serialized), pages[index].map(model => model.id._serialized));
    assert.ok(result.messages.every(message => message instanceof wweb.Message));
  }
  assert.equal(serializations, 128);
});

test('earlier history skips notifications and isolated bad serializers without losing original loaded count', async () => {
  const raw = rawChat('15552220000@c.us', 1);
  const loaded = [messageModel('later', 5), { ...messageModel('notice', 10), isNotification: true }, messageModel('bad', 4), messageModel('earlier', 2)];
  const client = browserClient({
    require: name => name === 'WAWebCollections' ? { Chat: { get: () => raw } } : { loadEarlierMsgs: async () => loaded },
    WWebJS: { getMessageModel(model) { if (model.id._serialized === 'bad') throw new Error('synthetic serializer failure'); return model; } },
  });
  const result = await fetchEarlierPrivateMessages(client, raw);
  assert.equal(result.loadedCount, 4); assert.equal(result.exhausted, false);
  assert.deepEqual(result.messages.map(message => message.id._serialized), ['earlier', 'later']);
  loaded.splice(0, loaded.length, { ...messageModel('only-notice', 10), isNotification: true });
  const notifications = await fetchEarlierPrivateMessages(client, raw);
  assert.equal(notifications.loadedCount, 1); assert.equal(notifications.exhausted, false); assert.deepEqual(notifications.messages, []);
});

test('earlier history rejects nonprivate inputs and wrong-peer raw or serialized results', async () => {
  let calls = 0;
  const unavailable = { pupPage: { async evaluate() { calls++; } } };
  await assert.rejects(fetchEarlierPrivateMessages(unavailable, rawChat('group@g.us', 1)), /较早记录暂时无法读取/);
  assert.equal(calls, 0);
  const chat = rawChat('15552220000@c.us', 1);
  const wrongRaw = browserClient({ require: () => ({ Chat: { get: () => rawChat('15559990000@c.us', 1) } }) });
  await assert.rejects(fetchEarlierPrivateMessages(wrongRaw, chat), /较早记录暂时无法读取/);
  const wrongMessage = { ...messageModel('wrong-peer', 1), from: '15559990000@c.us' };
  const client = browserClient({
    require: name => name === 'WAWebCollections' ? { Chat: { get: () => chat } } : { loadEarlierMsgs: async () => [wrongMessage] },
    WWebJS: { getMessageModel: model => model },
  });
  await assert.rejects(fetchEarlierPrivateMessages(client, chat), /较早记录暂时无法读取/);
});

test('earlier history requires a provider and a valid array and never hides a fully broken page as exhausted', async () => {
  const chat = rawChat('15552220000@c.us', 1);
  for (const loader of [undefined, async () => false, async () => 0, async () => '', async () => ({}), async () => [messageModel('broken', 1)], async () => { throw new Error('DO-NOT-EXPOSE-CUSTOMER-CONTENT'); }]) {
    const client = browserClient({
      require: name => name === 'WAWebCollections' ? { Chat: { get: () => chat } } : { loadEarlierMsgs: loader },
      WWebJS: { getMessageModel() { throw new Error('DO-NOT-EXPOSE-CUSTOMER-CONTENT'); } },
    });
    await assert.rejects(fetchEarlierPrivateMessages(client, chat), error => error.message === 'WhatsApp 当前私聊的较早记录暂时无法读取，请稍后重新同步。' && !error.cause);
  }
  await assert.rejects(fetchEarlierPrivateMessages({}, chat), /较早记录暂时无法读取/);
});

test('earlier history accepts null and undefined provider end signals without treating errors as completion', async () => {
  const chat = rawChat('15552220000@c.us', 1);
  for (const end of [null, undefined]) {
    let calls = 0, serialized = 0;
    const client = browserClient({
      require: name => name === 'WAWebCollections' ? { Chat: { get: () => chat } } : { async loadEarlierMsgs() { calls++; return end; } },
      WWebJS: { getMessageModel() { serialized++; throw new Error('No message should be serialized at end of history'); } },
    });
    assert.deepEqual(await fetchEarlierPrivateMessages(client, chat), { messages: [], loadedCount: 0, exhausted: true });
    assert.equal(calls, 1); assert.equal(serialized, 0);
  }
  const failed = browserClient({
    require: name => name === 'WAWebCollections' ? { Chat: { get: () => chat } } : { async loadEarlierMsgs() { throw new Error('Synthetic provider error'); } },
    WWebJS: { getMessageModel: value => value },
  });
  await assert.rejects(fetchEarlierPrivateMessages(failed, chat), /较早记录暂时无法读取/);
});

test('earlier history raw lookup retries Wid and preserves the requested LID peer', async () => {
  const chat = rawChat('777777@lid', 1), model = messageModel('lid-earlier', 1);
  model.id.remote = '777777@lid'; model.from = '777777@lid';
  let lookups = 0;
  const client = browserClient({
    require(name) {
      if (name === 'WAWebWidFactory') return { createWid: id => ({ _serialized: id }) };
      if (name === 'WAWebChatLoadMessages') return { loadEarlierMsgs: async () => [model] };
      return { Chat: { get(value) { lookups++; if (typeof value === 'string') throw new Error('expects Wid'); assert.equal(value._serialized, chat.id._serialized); return chat; } } };
    },
    WWebJS: { getMessageModel: value => value },
  });
  const result = await fetchEarlierPrivateMessages(client, chat);
  assert.equal(lookups, 2); assert.equal(result.messages[0].from, '777777@lid'); assert.equal(result.exhausted, false);
});
