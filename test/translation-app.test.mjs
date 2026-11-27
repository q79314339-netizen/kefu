import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createApplication } from '../server/app.mjs';
import { createLocalTranslator } from '../server/local-translation.mjs';
import { createTranslationService, detectKnownLanguage } from '../server/translation.mjs';

test('short greetings and everyday replies can be recognized without guessing unknown text', () => {
  assert.equal(detectKnownLanguage('Ok dear'), 'en');
  assert.equal(detectKnownLanguage('Thanks for your message.'), 'en');
  assert.equal(detectKnownLanguage('We can deliver your new parcel tomorrow.'), 'en');
  assert.equal(detectKnownLanguage('Bonjour'), 'fr');
  assert.equal(detectKnownLanguage('Goedemorgen'), 'nl');
  assert.equal(detectKnownLanguage('qrxy 123'), null);
});

test('the installed local models recognize typographic apostrophes without changing the original', async t => {
  const local = createLocalTranslator({ dataDir: fileURLToPath(new URL('../.data/', import.meta.url)) });
  if (!local) { t.skip('Local model files and Python runtime are optional'); return; }
  const service = createTranslationService({ localTranslator: local });
  t.after(() => { service.close(); local.close(); });
  for (const [text, language] of [["It's too late", 'en'], ['It’s too late', 'en'], ['It＇s too late', 'en'], ['C’est trop tard', 'fr']]) {
    assert.equal(await service.detectLanguage({ text, allowCloud: false }), language);
    const result = await service.translate({ text, targetLanguage: 'zh-CN' });
    assert.equal(result.provider, 'local');
    assert.match(result.translation, /晚|迟|来不及/);
    assert.equal((await service.translate({ text, targetLanguage: language })).translation, text);
  }
});

async function fixture(t, options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'hq-translation-test-'));
  const deliveries = [];
  const channel = {
    getStatus: () => ({ state: options.ready ? 'ready' : 'disconnected', accountId: 'fixture-account' }),
    async sendText(chatId, body) {
      deliveries.push({ chatId, body });
      return { externalId: `fixture-message-${deliveries.length}`, ack: 1 };
    },
  };
  const app = createApplication({ dataDir, channel, publicDir: dataDir, ...options });
  const admin = app.store.setup({ name: 'Admin', email: 'admin@example.com', password: 'fixture-password', workspaceName: 'Fixture' });
  const agent = app.store.createUser({ name: 'Agent', email: 'agent@example.com', role: 'agent', password: 'fixture-password' });
  const token = app.store.createSession(agent.id), adminToken = app.store.createSession(admin.id);
  const conv = app.store.ensureConversation({ chatId: '15550000001@c.us' });
  const other = app.store.ensureConversation({ chatId: '15550000002@c.us' });
  const original = app.store.addMessage(conv.id, { body: 'Is this available?', direction: 'in' }).message;
  const note = app.store.addMessage(conv.id, { body: 'Private note', direction: 'note' }).message;
  const image = app.store.addMessage(conv.id, { body: '[图片]', direction: 'in', type: 'image' }).message;
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const translate = async (input, { id = conv.id, cookie = token } = {}) => {
    const response = await fetch(`http://127.0.0.1:${app.server.address().port}/api/conversations/${id}/translate`, {
      method: 'POST', headers: { Cookie: `hq_session=${cookie}`, 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    });
    return { status: response.status, body: await response.json() };
  };
  const configure = async input => {
    const response = await fetch(`http://127.0.0.1:${app.server.address().port}/api/ai/settings`, {
      method: 'PUT', headers: { Cookie: `hq_session=${adminToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    });
    assert.equal(response.status, 200);
  };
  const request = async (id, route, method, input) => {
    const response = await fetch(`http://127.0.0.1:${app.server.address().port}/api/conversations/${id}/${route}`, {
      method, headers: { Cookie: `hq_session=${token}`, 'Content-Type': 'application/json' },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    });
    return { status: response.status, body: await response.json() };
  };
  const googleSettings = async ({ method = 'GET', input, admin = true, testing = false } = {}) => {
    const response = await fetch(`http://127.0.0.1:${app.server.address().port}/api/translation/google${testing ? '/test' : ''}`, {
      method, headers: { Cookie: `hq_session=${admin ? adminToken : token}`, 'Content-Type': 'application/json' },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    });
    return { status: response.status, body: await response.json() };
  };
  return { app, conv, other, original, note, image, translate, configure, request, googleSettings, deliveries, sends: () => deliveries.length };
}

test('translation reads the selected chat message or draft without modifying the conversation or sending', async t => {
  const requests = [];
  const fallbackTranslator = {
    supports: () => true,
    async translate({ text, targetLanguage }) {
      requests.push({ text, targetLanguage });
      return targetLanguage === 'en' ? 'Thanks for asking.' : '这款还有货吗？';
    },
  };
  const f = await fixture(t, { fallbackTranslator });
  const saved = await f.translate({ messageId: f.original.id, targetLanguage: 'zh-CN' });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body, { translation: '这款还有货吗？', targetLanguage: 'zh-CN', provider: 'local' });
  assert.equal((await f.translate({ text: '感谢咨询。', targetLanguage: 'en' })).body.translation, 'Thanks for asking.');
  assert.deepEqual(requests, [{ text: 'Is this available?', targetLanguage: 'zh-CN' }, { text: '感谢咨询。', targetLanguage: 'en' }]);
  assert.equal(f.app.store.message(f.original.id).body, f.original.body);
  assert.equal(f.app.store.messages(f.conv.id).length, 3);
  assert.equal(f.sends(), 0);
});

test('translation rejects inaccessible messages, internal notes, media placeholders, and invalid input before using a provider', async t => {
  let requests = 0;
  const f = await fixture(t, { fallbackTranslator: { supports: () => true, translate() { requests++; } } });
  const saved = { messageId: f.original.id, targetLanguage: 'zh-CN' };
  for (const [input, options, expected] of [
    [saved, { cookie: '' }, 401], [saved, { id: f.other.id }, 404],
    [{ ...saved, messageId: f.note.id }, {}, 422], [{ ...saved, messageId: f.image.id }, {}, 422],
    [{ ...saved, text: 'Also translate this' }, {}, 422], [{ text: 'test', targetLanguage: 'invalid' }, {}, 422],
    [{ text: 'x'.repeat(4001), targetLanguage: 'en' }, {}, 422],
  ]) assert.equal((await f.translate(input, options)).status, expected);
  assert.equal(requests, 0);
});

test('configured AI customer service does not receive keyless chat translations or language detection', async t => {
  let aiRequests = 0;
  const f = await fixture(t, {
    aiFetch: async () => {
      aiRequests++;
      throw new Error('Chat translation must stay local');
    },
  });
  const input = { messageId: f.original.id, targetLanguage: 'zh-CN' };
  assert.equal((await f.translate(input)).status, 409);
  await f.configure({ provider: 'compatible', baseUrl: 'https://model.example/v1', model: 'fixture-model', apiKey: 'fixture-key-not-real', enabled: false });
  const result = await f.translate(input);
  assert.equal(result.status, 409);
  assert.match(result.body.error, /本机/);
  f.app.store.addMessage(f.other.id, { direction: 'in', body: 'Livraison disponible jusqu’au mercredi.' });
  assert.equal((await f.request(f.other.id, 'language', 'GET')).body.targetLanguage, null);
  assert.equal(aiRequests, 0);
  assert.equal(f.sends(), 0);
});

test('verified Google credentials switch existing messages and outgoing drafts to Google, with admin-only controls', async t => {
  const key = 'AIza' + 'fixture'.repeat(5), googleCalls = [];
  const f = await fixture(t, { ready: true, fallbackTranslator: { supports: () => true, translate: () => '本地测试译文' },
    async googleFetch(url, options) {
      const input = JSON.parse(options.body);
      googleCalls.push({ url: String(url), input, keyHeader: new Headers(options.headers).get('x-goog-api-key') });
      const query = Array.isArray(input.q) ? input.q : [input.q];
      if (String(url).endsWith('/detect')) return { ok: true, json: async () => ({ data: { detections: query.map(() => [{ language: 'fr' }]) } }) };
      const translatedText = input.target === 'fr' ? 'Merci pour votre message.' : '谷歌测试译文';
      return { ok: true, json: async () => ({ data: { translations: query.map(() => ({ translatedText })) } }) };
    },
  });
  const original = { messageId: f.original.id, targetLanguage: 'zh-CN' };
  assert.equal((await f.translate(original)).body.provider, 'local');
  assert.equal((await f.googleSettings({ admin: false })).status, 403);
  assert.equal((await f.googleSettings({ method: 'PUT', input: { apiKey: key }, admin: false })).status, 403);
  assert.equal(googleCalls.length, 0);
  const saved = await f.googleSettings({ method: 'PUT', input: { apiKey: key } });
  assert.equal(saved.status, 200, saved.body.error);
  assert.deepEqual(saved.body, { configured: true });
  assert.equal(googleCalls.length, 1);
  assert.ok(!JSON.stringify(googleCalls[0].input).includes(f.original.body));
  assert.equal(googleCalls[0].keyHeader, key);
  assert.deepEqual((await f.googleSettings()).body, { configured: true });
  assert.deepEqual((await f.googleSettings({ method: 'POST', testing: true, input: {} })).body, { translation: '谷歌测试译文', provider: 'google' });
  assert.deepEqual((await f.translate(original)).body, { translation: '谷歌测试译文', targetLanguage: 'zh-CN', provider: 'google' });
  assert.ok(JSON.stringify(googleCalls.at(-1).input.q).includes(f.original.body));
  const customerText = 'Livraison disponible jusqu’au mercredi.';
  f.app.store.addMessage(f.other.id, { direction: 'in', body: customerText });
  assert.equal((await f.request(f.other.id, 'language', 'GET')).body.targetLanguage, 'fr');
  assert.ok(JSON.stringify(googleCalls.at(-1).input.q).includes(customerText));
  const outgoing = await f.request(f.other.id, 'messages', 'POST', { body: '感谢您的消息。', translateReply: true, clientId: randomUUID() });
  assert.equal(outgoing.status, 201, outgoing.body.error);
  assert.equal(f.deliveries[0].body, 'Merci pour votre message.');
  assert.equal(outgoing.body.originalText, '感谢您的消息。');
  assert.equal(googleCalls.at(-1).input.target, 'fr');
  assert.ok(googleCalls.every(({ url, input }) => !url.includes(key) && !JSON.stringify(input).includes(key) && !JSON.stringify(input).includes(f.note.body)));
  assert.deepEqual((await f.googleSettings({ method: 'PUT', input: { clearApiKey: true } })).body, { configured: false });
  assert.equal((await f.translate(original)).body.provider, 'local');
});

test('the customer language is detected from incoming text and a translated draft is sent only once', async t => {
  const detections = [], translations = [];
  const f = await fixture(t, { ready: true, fallbackTranslator: {
    detectLanguage({ text }) { detections.push(text); return /\p{Script=Han}/u.test(text) ? 'zh-CN' : 'en'; },
    supports: () => true,
    async translate({ text, targetLanguage }) {
      translations.push({ text, targetLanguage });
      await new Promise(resolve => setTimeout(resolve, 18));
      return 'Yes, we have it in stock.';
    },
  } });
  const language = await f.request(f.conv.id, 'language', 'GET');
  assert.deepEqual(language.body, { preference: 'auto', detectedLanguage: 'en', targetLanguage: 'en' });
  assert.deepEqual(detections, [f.original.body]);
  const input = { body: '有货。', translateReply: true, clientId: randomUUID() };
  const send = () => f.request(f.conv.id, 'messages', 'POST', input);
  const [first, second] = await Promise.all([send(), send()]);
  assert.equal(first.status, 201, first.body.error);
  assert.equal(second.status, 201, second.body.error);
  assert.equal(first.body.id, second.body.id);
  assert.equal((await send()).body.id, first.body.id);
  assert.deepEqual(translations, [{ text: input.body, targetLanguage: 'en' }]);
  assert.deepEqual(f.deliveries, [{ chatId: '15550000001@c.us', body: 'Yes, we have it in stock.' }]);
  assert.equal(first.body.body, f.deliveries[0].body);
  assert.equal(first.body.originalText, input.body);
  assert.equal(first.body.translationLanguage, 'en');
  assert.equal(f.app.store.message(first.body.id).originalText, input.body);
  assert.equal((await f.request(f.conv.id, 'messages', 'POST', { ...input, body: '另一句。' })).status, 409);
});

test('unknown or unsupported language prevents a send until a reply preference is chosen', async t => {
  const f = await fixture(t, { ready: true });
  const input = { body: '感谢您的咨询。', translateReply: true, clientId: randomUUID() };
  const send = () => f.request(f.other.id, 'messages', 'POST', input);
  assert.deepEqual((await f.request(f.other.id, 'language', 'GET')).body, { preference: 'auto', detectedLanguage: null, targetLanguage: null });
  assert.equal((await send()).status, 409);
  assert.equal((await f.request(f.other.id, 'language', 'PUT', { preference: 'fr' })).body.targetLanguage, 'fr');
  assert.equal((await send()).status, 409);
  assert.equal(f.sends(), 0);
  assert.equal(f.app.store.messages(f.other.id).length, 0);
  assert.equal((await f.request(f.other.id, 'language', 'PUT', { preference: 'original' })).body.preference, 'original');
  assert.equal((await send()).status, 201);
  assert.equal(f.deliveries[0].body, input.body);
});
