import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../server/store.mjs';
import { createAIController } from '../server/ai-controller.mjs';

const tick = () => new Promise(resolve => setTimeout(resolve, 15));
const until = async predicate => { for (let i = 0; i < 80; i++) { if (predicate()) return; await tick(); } assert.fail('AI fixture did not settle'); };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
async function fixture(t, generate = async () => ({ action: 'reply', reply: '知识库中的回答', reason: '' })) {
  const dir = await mkdtemp(join(tmpdir(), 'hq-ai-control-')), store = createStore(dir);
  const conv = store.ensureConversation({ chatId: '15550000001@c.us', phone: '15550000001', name: 'Fixture' });
  let enabled = true, ready = true, account = 'fixture', sequence = 0, calls = 0;
  const sent = [], settings = { cooldownSeconds: 0, maxRepliesPerConversation: 20 };
  const service = { isEnabled: () => enabled, getSettings: () => settings, async generate(input) { calls++; return generate(input); } };
  const controller = createAIController({ store, service, debounceMs: 0, isReady: () => ready, accountKey: () => account, send: async (conversation, body, author, clientId) => { sent.push({ conversation, body, author, clientId }); return store.addMessage(conversation.id, { body, direction: 'out', status: 'sent', authorName: author.name, clientId }); } });
  t.after(async () => { controller.close(); store.close(); await rm(dir, { recursive: true, force: true }); });
  const incoming = (body = '咨询产品', extras = {}) => { const event = { externalId: `in-${++sequence}`, chatId: '15550000001@c.us', body, direction: 'in', type: 'chat', timestamp: Date.now(), isHistorical: false, ...extras }; const result = store.ingest(event); controller.onIncoming(event, result); return { event, result }; };
  return { store, conv, controller, sent, settings, incoming, service, get calls() { return calls; }, set enabled(value) { enabled = value; }, set ready(value) { ready = value; }, set account(value) { account = value; } };
}

test('AI auto replies once to genuine new text and excludes notes from context', async t => {
  let context;
  const f = await fixture(t, async input => { context = input.messages; return { action: 'reply', reply: '答复', reason: '' }; });
  f.store.addMessage(f.conv.id, { body: '内部保密备注', direction: 'note', status: 'saved' });
  const original = f.incoming(); await until(() => f.sent.length === 1 && !f.controller.getState(f.conv.id).processing);
  f.controller.onIncoming(original.event, { ...original.result, inserted: false }); await tick();
  assert.equal(f.sent.length, 1); assert.equal(f.calls, 1); assert.equal(f.controller.getState(f.conv.id).replyCount, 1);
  assert.equal(f.sent[0].author.name, 'AI 客服'); assert.equal(f.sent[0].clientId, `ai:${original.event.externalId}`);
  assert(context.every(m => m.direction !== 'note')); assert.equal(f.store.messages(f.conv.id).at(-1).body, '答复');
});

test('disabled, historical, outbound, non-text and demo records never invoke AI', async t => {
  const f = await fixture(t);
  f.enabled = false; f.incoming(); f.enabled = true;
  f.incoming('旧消息', { isHistorical: true }); f.incoming('团队发送', { direction: 'out' }); f.incoming('图片', { type: 'image' });
  const demo = f.store.ensureConversation({ chatId: 'demo@demo', phone: 'demo-001', name: 'Demo', isDemo: true });
  const result = f.store.addMessage(demo.id, { body: '示例', direction: 'in' });
  f.controller.onIncoming({ body: '示例', direction: 'in', type: 'chat', externalId: 'demo' }, { ...result, conversationId: demo.id });
  await tick(); assert.equal(f.calls, 0); assert.equal(f.sent.length, 0);
});

test('customer human request and model handoff stop automatic replies persistently', async t => {
  const f = await fixture(t, async () => ({ action: 'handoff', reply: '', reason: '知识库没有答案' }));
  f.incoming(); await until(() => f.controller.getState(f.conv.id).mode === 'human');
  assert.equal(f.sent.length, 0); f.incoming('再问一次'); await tick(); assert.equal(f.calls, 1);
  f.controller.setMode(f.conv.id, 'auto'); f.incoming('请转人工客服'); await tick();
  assert.equal(f.calls, 1); assert.equal(f.controller.getState(f.conv.id).reason, '客户要求人工服务');
});

test('manual takeover cancels an answer still being generated', async t => {
  const task = deferred(), f = await fixture(t, () => task.promise);
  f.incoming(); await until(() => f.calls === 1); f.controller.setMode(f.conv.id, 'human');
  task.resolve({ action: 'reply', reply: '过期答复', reason: '' }); await tick();
  assert.equal(f.sent.length, 0); assert.equal(f.controller.getState(f.conv.id).mode, 'human');
  f.enabled = false; assert.throws(() => f.controller.setMode(f.conv.id, 'auto'), error => error.status === 409);
});

test('new incoming text supersedes a running generation without replying to stale context', async t => {
  const task = deferred(); let attempt = 0;
  const f = await fixture(t, () => ++attempt === 1 ? task.promise : { action: 'reply', reply: '最新答复', reason: '' });
  f.incoming('第一段'); await until(() => f.calls === 1); f.incoming('补充第二段');
  task.resolve({ action: 'reply', reply: '过期答复', reason: '' });
  await until(() => f.sent.length === 1); assert.equal(f.sent[0].body, '最新答复'); assert.equal(f.calls, 2);
});

test('reply limit, provider errors and a new human outbound message hand off safely', async t => {
  const f = await fixture(t); f.settings.maxRepliesPerConversation = 1;
  f.incoming(); await until(() => f.sent.length === 1 && !f.controller.getState(f.conv.id).processing);
  f.incoming('继续问'); await until(() => f.controller.getState(f.conv.id).mode === 'human'); assert.equal(f.calls, 1);
  const broken = await fixture(t, async () => { throw new Error('do-not-expose-secret'); }); broken.incoming();
  await until(() => broken.controller.getState(broken.conv.id).mode === 'human'); assert(!JSON.stringify(broken.controller.getState(broken.conv.id)).includes('secret'));
  const task = deferred(), manual = await fixture(t, () => task.promise); manual.incoming(); await until(() => manual.calls === 1);
  manual.store.addMessage(manual.conv.id, { direction: 'out', body: '人工答复', status: 'sent', authorName: '客服' });
  task.resolve({ action: 'reply', reply: '不应发送', reason: '' }); await until(() => manual.controller.getState(manual.conv.id).mode === 'human'); assert.equal(manual.sent.length, 0);
});

test('configuration reset, account change and disconnect discard running decisions', async t => {
  for (const change of ['reset', 'account', 'ready']) {
    const task = deferred(), f = await fixture(t, () => task.promise); f.incoming(); await until(() => f.calls === 1);
    if (change === 'reset') f.controller.reset(); else if (change === 'account') f.account = 'other'; else f.ready = false;
    task.resolve({ action: 'reply', reply: '不应发送', reason: '' }); await tick(); assert.equal(f.sent.length, 0);
  }
});

test('external human replies take over while AI echoes and historical sends do not', async t => {
  const f = await fixture(t);
  f.controller.onOutgoing({ direction: 'out', isHistorical: true }, { conversationId: f.conv.id, message: { authorName: 'WhatsApp' } });
  f.controller.onOutgoing({ direction: 'out', isHistorical: false }, { conversationId: f.conv.id, message: { authorName: 'AI 客服' } });
  assert.equal(f.controller.getState(f.conv.id).mode, 'auto');
  f.controller.onOutgoing({ direction: 'out', isHistorical: false }, { conversationId: f.conv.id, message: { authorName: 'WhatsApp' } });
  assert.equal(f.controller.getState(f.conv.id).mode, 'human');
});
