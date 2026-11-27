import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePrice, roundUpToTen, formatQuotePrice, formatGuidePrice, detectCountry, convertPrice,
  detectCategory, detectBrandTier, guideTiers, guidePriceUsd, qualityTierForProfile, recommendedTierForProfile,
  detectTierChoice, detectPriceAcceptance, detectRangeChoice, priceRangeForCosts, middleCostsForRange,
  loadPricingSettings, savePricingSettings, getQuoteProfile, mergeQuoteProfile, resetQuoteProfileForNewMedia,
  recordOfferedTiers, recordOfferedRange,
} from '../server/pricing.mjs';

function mockStore() {
  const values = new Map();
  return { getSetting: (key, fallback) => (values.has(key) ? structuredClone(values.get(key)) : fallback), setSetting: (key, value) => values.set(key, structuredClone(value)), values };
}

test('computePrice: 500 -> 1200 RMB / $179, premium $228; 1000 -> $328 / $417', () => {
  const a = computePrice(500);
  assert.equal(a.priceCny, 1200); assert.equal(a.priceUsd, 179); assert.equal(a.tiers.standard, 179); assert.equal(a.tiers.premium, 228);
  const b = computePrice(1000);
  assert.equal(b.priceCny, 2200); assert.equal(b.priceUsd, 328); assert.equal(b.tiers.premium, 417);
  assert.throws(() => computePrice(0), /拿货价/);
  assert.throws(() => computePrice(-5), /拿货价/);
});

test('roundUpToTen: 61-69 -> 70, 71-79 -> 80, already round stays', () => {
  assert.equal(roundUpToTen(61), 70); assert.equal(roundUpToTen(69), 70); assert.equal(roundUpToTen(71), 80);
  assert.equal(roundUpToTen(72), 80); assert.equal(roundUpToTen(70), 70); assert.equal(roundUpToTen(80), 80);
  assert.equal(roundUpToTen(110), 110); assert.equal(roundUpToTen(170), 170);
});

test('formatQuotePrice rounds to ten in both currencies; guide price does not', () => {
  assert.match(formatQuotePrice(72, 'USD'), /80/);
  assert.match(formatQuotePrice(110, 'GBP'), /110/);
  assert.match(formatQuotePrice(110, 'GBP'), /90/);
  assert.equal(formatGuidePrice(169, 'USD'), '$169.00');
});

test('detectCountry uses calling code only for currency, defaults to US/USD', () => {
  assert.equal(detectCountry('447911123456').currency, 'GBP');
  assert.equal(detectCountry('8613912345678').currency, 'CNY');
  assert.equal(detectCountry('15550000001').currency, 'USD');
  assert.equal(convertPrice(100, 'GBP'), 79);
});

test('guideTiers: luxury three tiers, sport 80/90/100, unknown category null', () => {
  assert.deepEqual(guideTiers('shoes', 'luxury').map(x => x.usd), [100, 125, 150]);
  assert.deepEqual(guideTiers('bag', 'luxury').map(x => x.usd), [100, 169, 238]);
  assert.deepEqual(guideTiers('down', 'luxury').map(x => x.usd), [138, 168, 208]);
  assert.deepEqual(guideTiers('tshirt', 'luxury').map(x => x.usd), [45, 55, 65]);
  assert.deepEqual(guideTiers('shoes', 'sport').map(x => x.usd), [80, 90, 100]);
  assert.equal(guideTiers('jacket', 'luxury'), null);
  assert.equal(guidePriceUsd('shoes', 'mid', 'luxury'), 125);
});

test('detectCategory and detectBrandTier', () => {
  assert.equal(detectCategory(['How much are these sneakers?']), 'shoes');
  assert.equal(detectCategory(['这个包多少钱']), 'bag');
  assert.equal(detectCategory(['羽绒服价格']), 'down');
  assert.equal(detectCategory(['hello, how are you?']), '');
  assert.equal(detectBrandTier(['Nike Air Jordan shoes']), 'sport');
  assert.equal(detectBrandTier(['Louis Vuitton bag']), 'luxury');
  assert.equal(detectBrandTier(['hello']), '');
});

test('qualityTier / recommendedTier follow budget and quality signals', () => {
  assert.equal(qualityTierForProfile({ budgetSignal: 'high', qualitySignal: 'high' }), 'high');
  assert.equal(qualityTierForProfile({ budgetSignal: 'low' }), 'low');
  assert.equal(qualityTierForProfile({ budgetSignal: 'medium' }), 'mid');
  assert.equal(qualityTierForProfile({}), null);
  assert.equal(recommendedTierForProfile({ budgetSignal: 'low' }), 'low');
  assert.equal(recommendedTierForProfile({}), 'mid');
});

test('detectTierChoice by amount, ordinal and acceptance; range choice needs explicit pick', () => {
  const offered = { tiers: { low: 100, mid: 169, high: 238 }, recommended: 'mid', currency: 'USD' };
  assert.equal(detectTierChoice('169', offered, 'USD'), 'mid');
  assert.equal(detectTierChoice('the third one', offered, 'USD'), 'high');
  assert.equal(detectTierChoice('2', offered, 'USD'), 'mid');
  assert.equal(detectTierChoice('ok', offered, 'USD'), 'mid');
  assert.equal(detectTierChoice('maybe later', offered, 'USD'), null);
  assert.equal(detectPriceAcceptance('ok'), true);
  assert.equal(detectPriceAcceptance('maybe later'), false);
  const range = { lowUsd: 110, highUsd: 170, currency: 'USD' };
  assert.equal(detectRangeChoice('the higher one', range, 'USD'), 'high');
  assert.equal(detectRangeChoice('110', range, 'USD'), 'low');
  assert.equal(detectRangeChoice('ok', range, 'USD'), null);
});

test('priceRangeForCosts and middleCostsForRange', () => {
  const range = priceRangeForCosts([270, 470]);
  assert.equal(range.lowCny, 270); assert.equal(range.highCny, 470);
  assert.equal(range.lowUsd, 110); assert.equal(range.highUsd, 170);
  assert.deepEqual(middleCostsForRange([160, 260, 300, 480]), [260, 300]);
  assert.deepEqual(middleCostsForRange([100, 200]), [100, 200]);
  assert.equal(priceRangeForCosts([]), null);
});

test('pricing settings persist, validate and merge category guide per category', () => {
  const store = mockStore();
  const defaults = loadPricingSettings(store);
  assert.equal(defaults.shippingCny, 200); assert.equal(defaults.costRate, 6.7);
  assert.deepEqual(defaults.categoryGuide.shoes, { low: 100, mid: 125, high: 150 });
  const saved = savePricingSettings(store, { shippingCny: 150, categoryGuide: { shoes: { low: 90, mid: 110, high: 140 } } });
  assert.equal(saved.shippingCny, 150);
  assert.deepEqual(saved.categoryGuide.shoes, { low: 90, mid: 110, high: 140 });
  assert.deepEqual(saved.categoryGuide.bag, { low: 100, mid: 169, high: 238 });
  assert.equal(loadPricingSettings(store).shippingCny, 150);
  assert.throws(() => savePricingSettings(store, { costRate: 0 }), e => e.status === 422);
  assert.throws(() => savePricingSettings(store, { categoryGuide: { shoes: { low: 150, mid: 100, high: 90 } } }), e => e.status === 422);
  assert.throws(() => savePricingSettings(store, { categoryGuide: { unknown: { low: 1, mid: 2, high: 3 } } }), e => e.status === 422);
});

test('new media resets this round but keeps knownHighQuality', () => {
  const store = mockStore();
  mergeQuoteProfile(store, 'c1', { budgetSignal: 'high', qualitySignal: 'high', richSignal: true });
  recordOfferedTiers(store, 'c1', { category: 'bag', brandTier: 'luxury', tiers: { low: 100, mid: 169, high: 238 }, recommended: 'high', currency: 'USD' });
  updateProfileKnownHighQuality(store);
  function updateProfileKnownHighQuality(s) {
    const p = getQuoteProfile(s, 'c1');
    p.knownHighQuality = true; p.knownHighQualityAt = new Date().toISOString();
    s.setSetting('quoteProfile:c1', p);
  }
  assert.equal(getQuoteProfile(store, 'c1').qualityTier, 'high');
  resetQuoteProfileForNewMedia(store, 'c1');
  const after = getQuoteProfile(store, 'c1');
  assert.equal(after.budgetSignal, 'unknown'); assert.equal(after.qualityTier, null);
  assert.equal(after.richSignal, false); assert.equal(after.offeredTiers, null);
  assert.equal(after.knownHighQuality, true);
  recordOfferedRange(store, 'c1', { lowUsd: 110, highUsd: 170, lowCny: 270, highCny: 470, currency: 'USD' });
  assert.equal(getQuoteProfile(store, 'c1').quotePresentedAt, '');
});
