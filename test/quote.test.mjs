import test from 'node:test';
import assert from 'node:assert/strict';
import { createQuoteEngine } from '../server/quote.mjs';
import { getQuoteProfile, recordSupplyMatch, mergeQuoteProfile } from '../server/pricing.mjs';

function mockStore() {
  const values = new Map();
  return { getSetting: (key, fallback) => (values.has(key) ? structuredClone(values.get(key)) : fallback), setSetting: (key, value) => values.set(key, structuredClone(value)), values };
}
function engine(store, overrides = {}) {
  return createQuoteEngine({
    store,
    downloadMedia: overrides.downloadMedia || (async () => null),
    searchByImage: overrides.searchByImage || (async () => ({ ok: false, error: 'no mock image search', items: [] })),
    searchByText: overrides.searchByText || (async () => ({ ok: false, error: 'no mock text search', items: [] })),
  });
}
const GB_PHONE = '447911123456';
function seedSupply(store, convId = 'conv-1') {
  recordSupplyMatch(store, convId, {
    item: { title: 'LV bag', priceCny: 270, imageUrl: 'https://example.test/1.jpg' },
    items: [
      { title: 'LV bag low', priceCny: 270, imageUrl: 'https://example.test/1.jpg' },
      { title: 'LV bag high', priceCny: 470, imageUrl: 'https://example.test/2.jpg' },
    ],
    method: 'image', query: 'LV bag', imageKey: 'img-1',
    priceRange: { lowCny: 270, highCny: 470, count: 2, prices: [270, 470] },
  });
}

test('price question first asks for budget, then quotes the supply range $110/$170', async () => {
  const store = mockStore();
  const q = engine(store);
  seedSupply(store);
  const first = await q.handle({ conversationId: 'conv-1', phone: GB_PHONE, text: 'How much is this bag?', type: 'chat' });
  assert.equal(first.action, 'reply');
  assert.match(first.reply, /budget/i);
  assert.equal(getQuoteProfile(store, 'conv-1').quotePresentedAt, '');
  const second = await q.handle({ conversationId: 'conv-1', phone: GB_PHONE, text: 'My budget is around $150, how much is it?', type: 'chat' });
  assert.equal(second.action, 'reply');
  assert.match(second.reply, /110/);
  assert.match(second.reply, /170/);
  const profile = getQuoteProfile(store, 'conv-1');
  assert.equal(profile.offeredRange.lowUsd, 110);
  assert.equal(profile.offeredRange.highUsd, 170);
  // 区间呈现本身不是单个报价：光秃秃的 ok 不能拿区间当确认。
  assert.equal(profile.quotePresentedAt, '');
});

test('range choice locks the high tier and enters closing; bare ok does not confirm a range', async () => {
  const store = mockStore();
  const q = engine(store);
  seedSupply(store);
  await q.handle({ conversationId: 'conv-1', phone: GB_PHONE, text: 'How much?', type: 'chat' });
  await q.handle({ conversationId: 'conv-1', phone: GB_PHONE, text: 'Budget $150, how much?', type: 'chat' });
  const bareOk = await q.handle({ conversationId: 'conv-1', phone: GB_PHONE, text: 'ok', type: 'chat' });
  assert.equal(bareOk.action, 'reply');
  assert.equal(getQuoteProfile(store, 'conv-1').stage, '');
  const pick = await q.handle({ conversationId: 'conv-1', phone: GB_PHONE, text: 'the higher one', type: 'chat' });
  assert.equal(pick.action, 'reply');
  assert.match(pick.reply, /size/i);
  const profile = getQuoteProfile(store, 'conv-1');
  assert.equal(profile.stage, 'closing');
  assert.equal(profile.chosenPriceUsd, 170);
  assert.equal(profile.closingStep, 'payToday');
});

test('closing gate: ok without any quote presented does not enter closing', async () => {
  const store = mockStore();
  const q = engine(store);
  const result = await q.handle({ conversationId: 'conv-2', phone: GB_PHONE, text: 'ok', type: 'chat' });
  assert.equal(result.action, 'none');
  assert.equal(getQuoteProfile(store, 'conv-2').stage, '');
  assert.equal(getQuoteProfile(store, 'conv-2').priceConfirmed, false);
});

test('single formula quote: ok right after the quote confirms and asks for size', async () => {
  const store = mockStore();
  const q = engine(store);
  recordSupplyMatch(store, 'conv-3', {
    item: { title: 'Track shoes', priceCny: 330, imageUrl: 'https://example.test/1.jpg' },
    items: [{ title: 'Track shoes', priceCny: 330, imageUrl: 'https://example.test/1.jpg' }],
    method: 'image', query: 'Track', imageKey: 'img-9',
    priceRange: { lowCny: 330, highCny: 330, count: 1, prices: [330] },
  });
  await q.handle({ conversationId: 'conv-3', phone: GB_PHONE, text: 'How much?', type: 'chat' });
  const quoted = await q.handle({ conversationId: 'conv-3', phone: GB_PHONE, text: 'Budget $150, how much?', type: 'chat' });
  assert.equal(quoted.action, 'reply');
  // 330 x 2 + 200 = 860 / 6.7 = 128.35 -> $128, rounded to ten in GBP display is about $130.
  assert.match(quoted.reply, /130/);
  assert.ok(getQuoteProfile(store, 'conv-3').quotePresentedUsd);
  const ok = await q.handle({ conversationId: 'conv-3', phone: GB_PHONE, text: 'ok', type: 'chat' });
  assert.equal(ok.action, 'reply');
  assert.equal(getQuoteProfile(store, 'conv-3').stage, 'closing');
});

test('guide tiers: no supply falls back to category guide, three tiers with recommended', async () => {
  const store = mockStore();
  const q = engine(store);
  const first = await q.handle({ conversationId: 'conv-4', phone: GB_PHONE, text: 'How much are these shoes?', type: 'chat' });
  assert.equal(first.action, 'reply');
  assert.match(first.reply, /budget/i);
  const quoted = await q.handle({ conversationId: 'conv-4', phone: GB_PHONE, text: 'I want a mid-range one, how much?', type: 'chat' });
  assert.equal(quoted.action, 'reply');
  assert.match(quoted.reply, /100/); assert.match(quoted.reply, /125/); assert.match(quoted.reply, /150/);
  assert.match(quoted.reply, /recommended/i);
  const profile = getQuoteProfile(store, 'conv-4');
  assert.deepEqual(profile.offeredTiers.tiers, { low: 100, mid: 125, high: 150 });
  const pick = await q.handle({ conversationId: 'conv-4', phone: GB_PHONE, text: '2', type: 'chat' });
  assert.equal(pick.action, 'reply');
  assert.equal(getQuoteProfile(store, 'conv-4').chosenTier, 'mid');
  assert.equal(getQuoteProfile(store, 'conv-4').chosenPriceUsd, 125);
});

test('closing flow: size then address template, then PayPal/bank and awaiting payment', async () => {
  const store = mockStore();
  const q = engine(store);
  seedSupply(store, 'conv-5');
  await q.handle({ conversationId: 'conv-5', phone: GB_PHONE, text: 'How much?', type: 'chat' });
  await q.handle({ conversationId: 'conv-5', phone: GB_PHONE, text: 'Budget $150, how much?', type: 'chat' });
  await q.handle({ conversationId: 'conv-5', phone: GB_PHONE, text: 'the lower one', type: 'chat' });
  const size = await q.handle({ conversationId: 'conv-5', phone: GB_PHONE, text: 'L', type: 'chat' });
  assert.match(size.reply, /Contact Name/);
  assert.equal(getQuoteProfile(store, 'conv-5').closingStep, 'address');
  const address = await q.handle({ conversationId: 'conv-5', phone: GB_PHONE, text: 'John Smith, 1 Main Street, London, London, UK, SW1A 1AA, 447911123456', type: 'chat' });
  assert.match(address.reply, /PayPal/);
  assert.match(address.reply, /bank transfer/i);
  assert.equal(getQuoteProfile(store, 'conv-5').awaitingPayment, true);
});

test('text-only product description with no photo asks for a photo and never invents a price', async () => {
  const store = mockStore();
  const q = engine(store);
  const result = await q.handle({ conversationId: 'conv-6', phone: GB_PHONE, text: 'How much is this Louis Vuitton bag?', type: 'chat' });
  assert.equal(result.action, 'reply');
  assert.match(result.reply, /photo/i);
  assert.equal(getQuoteProfile(store, 'conv-6').quotePresentedAt, '');
});

test('aftersales and human requests hand off; payment-method questions answer directly', async () => {
  const store = mockStore();
  const q = engine(store);
  const after = await q.handle({ conversationId: 'conv-7', phone: GB_PHONE, text: 'My order is delayed, where is my order?', type: 'chat' });
  assert.equal(after.action, 'handoff');
  const human = await q.handle({ conversationId: 'conv-7', phone: GB_PHONE, text: 'I want a human agent', type: 'chat' });
  assert.equal(human.action, 'handoff');
  const pay = await q.handle({ conversationId: 'conv-7', phone: GB_PHONE, text: 'How do I pay?', type: 'chat' });
  assert.equal(pay.action, 'reply');
  assert.match(pay.reply, /PayPal/);
});

test('image message: search finds supply, records cost, asks discovery and does not quote yet', async () => {
  const store = mockStore();
  const q = engine(store, {
    downloadMedia: async () => ({ data: Buffer.from('fake-image').toString('base64'), mimetype: 'image/jpeg' }),
    searchByImage: async () => ({ ok: true, method: 'image', items: [{ title: 'Balenciaga Track', priceCny: 330, imageUrl: 'https://example.test/1.jpg' }], total: 1 }),
  });
  mergeQuoteProfile(store, 'conv-8', { budgetSignal: 'high', qualitySignal: 'high', richSignal: true });
  const result = await q.handle({ conversationId: 'conv-8', phone: GB_PHONE, text: '[图片]', type: 'image', externalId: 'img-100', chatId: '447911123456@c.us' });
  assert.equal(result.action, 'reply');
  assert.match(result.reply, /预算|budget/i);
  const profile = getQuoteProfile(store, 'conv-8');
  assert.equal(profile.supplyMatch.costCny, 330);
  assert.equal(profile.budgetSignal, 'unknown');
  assert.equal(profile.richSignal, false);
  assert.equal(profile.quotePresentedAt, '');
});

test('image message with no downloadable photo asks for a photo and never quotes', async () => {
  const store = mockStore();
  const q = engine(store, { downloadMedia: async () => null });
  const result = await q.handle({ conversationId: 'conv-9', phone: GB_PHONE, text: '[图片]', type: 'image', externalId: 'img-101', chatId: '447911123456@c.us' });
  assert.equal(result.action, 'reply');
  assert.match(result.reply, /照片|photo/i);
  assert.equal(getQuoteProfile(store, 'conv-9').supplyMatch, null);
});

test('video message asks for a photo instead of re-quoting an old price', async () => {
  const store = mockStore();
  const q = engine(store);
  seedSupply(store, 'conv-10');
  const result = await q.handle({ conversationId: 'conv-10', phone: GB_PHONE, text: '[视频]', type: 'video', externalId: 'vid-1', chatId: '447911123456@c.us' });
  assert.equal(result.action, 'reply');
  assert.match(result.reply, /照片|photo/i);
  assert.equal(getQuoteProfile(store, 'conv-10').supplyMatch, null);
});
