// pricing.mjs — 定价引擎（从 WhatsApp 智能体移植，Ethan 2026-11-18/20/21/23 确认的规则）
// 纯函数为主；设置与客户画像经 store.getSetting/setSetting 持久化（SQLite settings 表）。
// 规则摘要：
// - 公式价：售价(RMB) = 拿货价 x 2 + 200 运费；美元 = 售价 / 6.7；高端 = 标准 x 1.27 向上取整；
//   底线不低于拿货价 + 运费，否则按成本价 + 5% 兜底。
// - 公式报价按 10 取整上浮（61-69 -> 70，71-79 -> 80，已整不变），主货币与约美元价都要取整；
//   品类指引价是固定档位价，不取整。
// - 品类指引（美元售价）：鞋 100/125/150、包 100/169/238、短袖 45/55/65、羽绒服 138/168/208；
//   运动品牌（Nike/Adidas/Jordan/Yeezy/New Balance/Puma/Vans/Converse）所有品类 80/90/100。
// - 报价优先级：已知货源成本公式价 > 品类+品牌指引三档 > 都未知时不编价。
// - 同款多个拿货价时报最低和最高两个公式价；本轮亲口确认有钱时顶级价 = 最高档 + $40。
// - 已知的高质量老客户（knownHighQuality）报供应区间中部；新客户不直接报顶价，先挖需求。

export const DEFAULT_SETTINGS = {
  shippingCny: 200,
  profitMultiplier: 1,
  costRate: 6.7,
  premiumMultiplier: 1.27,
  floorProtection: true,
  categoryGuide: {
    shoes: { low: 100, mid: 125, high: 150 },
    bag: { low: 100, mid: 169, high: 238 },
    tshirt: { low: 45, mid: 55, high: 65 },
    down: { low: 138, mid: 168, high: 208 },
  },
  sportGuide: { low: 80, mid: 90, high: 100 },
};
export const RICH_PREMIUM_USD = 40;
const FLOOR_PROFIT_RATE = 0.05;
const LAST_ITEMS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const invalid = message => { throw Object.assign(new Error(message), { status: 422 }); };

// ---- 货币：区号猜测只用于换算，绝不当作已确认的国家说给客户 ----
const COUNTRY_BY_CODE = {
  '353': { country: 'Ireland', countryCode: 'IE', currency: 'EUR' },
  '351': { country: 'Portugal', countryCode: 'PT', currency: 'EUR' },
  '352': { country: 'Luxembourg', countryCode: 'LU', currency: 'EUR' },
  '971': { country: 'United Arab Emirates', countryCode: 'AE', currency: 'AED' },
  '966': { country: 'Saudi Arabia', countryCode: 'SA', currency: 'SAR' },
  '852': { country: 'Hong Kong', countryCode: 'HK', currency: 'HKD' },
  '886': { country: 'Taiwan', countryCode: 'TW', currency: 'TWD' },
  '44': { country: 'United Kingdom', countryCode: 'GB', currency: 'GBP' },
  '33': { country: 'France', countryCode: 'FR', currency: 'EUR' },
  '49': { country: 'Germany', countryCode: 'DE', currency: 'EUR' },
  '34': { country: 'Spain', countryCode: 'ES', currency: 'EUR' },
  '39': { country: 'Italy', countryCode: 'IT', currency: 'EUR' },
  '31': { country: 'Netherlands', countryCode: 'NL', currency: 'EUR' },
  '32': { country: 'Belgium', countryCode: 'BE', currency: 'EUR' },
  '46': { country: 'Sweden', countryCode: 'SE', currency: 'SEK' },
  '48': { country: 'Poland', countryCode: 'PL', currency: 'PLN' },
  '41': { country: 'Switzerland', countryCode: 'CH', currency: 'CHF' },
  '47': { country: 'Norway', countryCode: 'NO', currency: 'NOK' },
  '45': { country: 'Denmark', countryCode: 'DK', currency: 'DKK' },
  '86': { country: 'China', countryCode: 'CN', currency: 'CNY' },
  '81': { country: 'Japan', countryCode: 'JP', currency: 'JPY' },
  '82': { country: 'South Korea', countryCode: 'KR', currency: 'KRW' },
  '91': { country: 'India', countryCode: 'IN', currency: 'INR' },
  '61': { country: 'Australia', countryCode: 'AU', currency: 'AUD' },
  '64': { country: 'New Zealand', countryCode: 'NZ', currency: 'NZD' },
  '55': { country: 'Brazil', countryCode: 'BR', currency: 'BRL' },
  '52': { country: 'Mexico', countryCode: 'MX', currency: 'MXN' },
  '65': { country: 'Singapore', countryCode: 'SG', currency: 'SGD' },
  '1': { country: 'United States', countryCode: 'US', currency: 'USD' },
  '7': { country: 'Russia', countryCode: 'RU', currency: 'RUB' },
};
const CURRENCY_SYMBOLS = {
  USD: '$', EUR: '€', GBP: '£', CAD: 'C$', AUD: 'A$', NZD: 'NZ$', CNY: '¥', JPY: '¥',
  KRW: '₩', INR: '₹', BRL: 'R$', MXN: 'MX$', CHF: 'CHF ', SEK: 'kr', NOK: 'kr',
  DKK: 'kr', PLN: 'zł', CZK: 'Kč', HUF: 'Ft', SGD: 'S$', HKD: 'HK$', TWD: 'NT$',
  AED: 'AED ', SAR: 'SAR ', ILS: '₪', TRY: '₺', ZAR: 'R', RUB: '₽',
};
const RATES = {
  USD: 1, EUR: 0.92, GBP: 0.79, CAD: 1.36, AUD: 1.52, NZD: 1.68, CNY: 7.24, JPY: 156,
  KRW: 1380, INR: 84.5, BRL: 5.75, MXN: 20.4, CHF: 0.88, SEK: 10.4, NOK: 10.9,
  DKK: 6.86, PLN: 3.98, CZK: 23.2, HUF: 365, SGD: 1.34, HKD: 7.78, TWD: 32.1,
  AED: 3.67, SAR: 3.75, ILS: 3.72, TRY: 34.5, ZAR: 18.1, RUB: 97,
};
const ZERO_DECIMAL = new Set(['JPY', 'KRW', 'HUF']);
export function detectCountry(phone) {
  const digits = String(phone || '').replace(/\D/g, '').replace(/^00/, '');
  if (!digits || digits.length < 7) return { country: 'United States', countryCode: 'US', currency: 'USD', symbol: '$', detected: false };
  for (const len of [3, 2, 1]) {
    const hit = COUNTRY_BY_CODE[digits.slice(0, len)];
    if (hit) return { ...hit, symbol: CURRENCY_SYMBOLS[hit.currency] || hit.currency, detected: true };
  }
  return { country: 'United States', countryCode: 'US', currency: 'USD', symbol: '$', detected: false };
}
export function convertPrice(amountUsd, toCurrency) {
  const num = Number(amountUsd);
  if (!Number.isFinite(num)) return null;
  const target = toCurrency || 'USD';
  if (target === 'USD') return Math.round(num * 100) / 100;
  const rate = RATES[target];
  if (!rate) return Math.round(num * 100) / 100;
  const out = num * rate;
  return ZERO_DECIMAL.has(target) ? Math.round(out) : Math.round(out * 100) / 100;
}
export function formatPrice(amount, currency, lang = 'en') {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '';
  const cur = currency || 'USD';
  const decimals = ZERO_DECIMAL.has(cur) ? 0 : 2;
  const commaLang = ['fr', 'de', 'es', 'it', 'pt'].includes(lang);
  let s = num.toFixed(decimals);
  if (commaLang) s = s.replace('.', ',');
  const parts = s.split(commaLang ? ',' : '.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, commaLang ? ' ' : ',');
  s = parts.join(commaLang ? ',' : '.');
  const sym = CURRENCY_SYMBOLS[cur] || `${cur} `;
  if (cur === 'EUR' && !commaLang) return `€${s}`;
  if (['EUR', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'TRY', 'ZAR', 'RUB'].includes(cur)) return `${s} ${sym.trim()}`;
  return `${sym}${s}`;
}
// 公式报价的双币种显示：主货币与约美元价都按 10 取整上浮。品类指引价不要走这里。
export function formatQuotePrice(amountUsd, toCurrency, lang = 'en') {
  const target = toCurrency || 'USD';
  if (target === 'USD') return formatPrice(roundUpToTen(amountUsd), 'USD', lang);
  const local = roundUpToTen(convertPrice(amountUsd, target));
  const about = { en: 'about', zh: '约', es: 'aprox.', fr: 'environ', de: 'ca.', pt: 'cerca de' }[lang] || 'about';
  return `${formatPrice(local, target, lang)} (${about} ${formatPrice(roundUpToTen(amountUsd), 'USD', lang)})`;
}
// 品类指引价的双币种显示：固定档位价，不取整。
export function formatGuidePrice(amountUsd, toCurrency, lang = 'en') {
  const target = toCurrency || 'USD';
  if (target === 'USD') return formatPrice(amountUsd, 'USD', lang);
  const about = { en: 'about', zh: '约', es: 'aprox.', fr: 'environ', de: 'ca.', pt: 'cerca de' }[lang] || 'about';
  return `${formatPrice(convertPrice(amountUsd, target), target, lang)} (${about} ${formatPrice(amountUsd, 'USD', lang)})`;
}

// ---- 设置 ----
function normalizeSettings(input) {
  const s = { ...DEFAULT_SETTINGS, ...(input || {}) };
  const normTier = (v, dflt) => {
    const t = v && typeof v === 'object' ? v : {};
    const low = Number(t.low), mid = Number(t.mid), high = Number(t.high);
    if (!Number.isFinite(low) || !Number.isFinite(mid) || !Number.isFinite(high) || low <= 0 || mid < low || high < mid) return { ...dflt };
    return { low, mid, high };
  };
  const cg = s.categoryGuide && typeof s.categoryGuide === 'object' ? s.categoryGuide : {};
  s.categoryGuide = {};
  for (const cat of Object.keys(DEFAULT_SETTINGS.categoryGuide)) s.categoryGuide[cat] = normTier(cg[cat], DEFAULT_SETTINGS.categoryGuide[cat]);
  s.sportGuide = normTier(s.sportGuide, DEFAULT_SETTINGS.sportGuide);
  s.shippingCny = Number(s.shippingCny) >= 0 ? Number(s.shippingCny) : DEFAULT_SETTINGS.shippingCny;
  s.costRate = Number(s.costRate) > 0 ? Number(s.costRate) : DEFAULT_SETTINGS.costRate;
  s.profitMultiplier = Number.isFinite(Number(s.profitMultiplier)) && Number(s.profitMultiplier) >= 0 ? Number(s.profitMultiplier) : DEFAULT_SETTINGS.profitMultiplier;
  s.premiumMultiplier = Number.isFinite(Number(s.premiumMultiplier)) && Number(s.premiumMultiplier) >= 1 ? Number(s.premiumMultiplier) : DEFAULT_SETTINGS.premiumMultiplier;
  s.floorProtection = s.floorProtection !== false;
  return s;
}
export function loadPricingSettings(store) {
  try { return normalizeSettings(store.getSetting('pricing', null) || {}); } catch { return normalizeSettings({}); }
}
export function getPricingSettings(store) { return loadPricingSettings(store); }
export function savePricingSettings(store, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) invalid('定价设置必须是对象。');
  const out = {};
  const checkTier = (v, label) => {
    if (!v || typeof v !== 'object') invalid(`${label}必须是 {low, mid, high} 三档价格`);
    const low = Number(v.low), mid = Number(v.mid), high = Number(v.high);
    if (!Number.isFinite(low) || !Number.isFinite(mid) || !Number.isFinite(high) || low <= 0 || mid < low || high < mid) invalid(`${label}三档价必须是大于 0 的数字，且低端 <= 中间 <= 高端`);
    return { low, mid, high };
  };
  if (patch.shippingCny !== undefined) { const v = Number(patch.shippingCny); if (!Number.isFinite(v) || v < 0) invalid('运费必须是大于等于 0 的数字（人民币）'); out.shippingCny = v; }
  if (patch.costRate !== undefined) { const v = Number(patch.costRate); if (!Number.isFinite(v) || v <= 0) invalid('成本汇率必须是大于 0 的数字'); out.costRate = v; }
  if (patch.profitMultiplier !== undefined) { const v = Number(patch.profitMultiplier); if (!Number.isFinite(v) || v < 0) invalid('利润倍数必须是大于等于 0 的数字'); out.profitMultiplier = v; }
  if (patch.premiumMultiplier !== undefined) { const v = Number(patch.premiumMultiplier); if (!Number.isFinite(v) || v < 1) invalid('高端加价倍数必须大于等于 1'); out.premiumMultiplier = v; }
  if (patch.floorProtection !== undefined) out.floorProtection = !!patch.floorProtection;
  if (patch.categoryGuide !== undefined) {
    if (!patch.categoryGuide || typeof patch.categoryGuide !== 'object') invalid('品类售价指引格式不对');
    const cg = {};
    for (const cat of Object.keys(patch.categoryGuide)) {
      if (!DEFAULT_SETTINGS.categoryGuide[cat]) invalid(`没有这个品类：${cat}`);
      cg[cat] = checkTier(patch.categoryGuide[cat], `品类 ${cat} `);
    }
    out.categoryGuide = cg;
  }
  if (patch.sportGuide !== undefined) out.sportGuide = checkTier(patch.sportGuide, '运动品牌');
  const current = loadPricingSettings(store);
  const merged = { ...current, ...out };
  if (out.categoryGuide) merged.categoryGuide = { ...current.categoryGuide, ...out.categoryGuide };
  const next = normalizeSettings(merged);
  store.setSetting('pricing', next);
  return next;
}

// ---- 公式价 ----
export function roundUpToTen(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  if (n % 10 === 0) return n;
  return Math.ceil(n / 10) * 10;
}
export function computePrice(costCny, overrides = {}) {
  const cost = Number(costCny);
  if (!Number.isFinite(cost) || cost <= 0) throw new Error('拿货价必须是大于 0 的数字（人民币）');
  const s = { ...DEFAULT_SETTINGS, ...(overrides.settings || {}), ...(overrides || {}) };
  // overrides.settings 优先于 overrides 的零散字段，避免把 settings 对象本身当数字用
  if (overrides.settings) Object.assign(s, overrides.settings);
  const shipping = Math.max(0, Number(s.shippingCny) || 0);
  const costRate = Number(s.costRate) > 0 ? Number(s.costRate) : DEFAULT_SETTINGS.costRate;
  const profitMult = Number.isFinite(Number(s.profitMultiplier)) ? Number(s.profitMultiplier) : DEFAULT_SETTINGS.profitMultiplier;
  const premiumMult = Number.isFinite(Number(s.premiumMultiplier)) && Number(s.premiumMultiplier) >= 1 ? Number(s.premiumMultiplier) : DEFAULT_SETTINGS.premiumMultiplier;
  let priceCny = Math.round(cost + cost * profitMult + shipping);
  const floorCny = Math.round(cost + shipping);
  let floorApplied = false;
  if (s.floorProtection !== false && priceCny < floorCny) { priceCny = Math.ceil(floorCny * (1 + FLOOR_PROFIT_RATE)); floorApplied = true; }
  const standard = Math.round(priceCny / costRate);
  const premium = Math.ceil(standard * premiumMult);
  return { costCny: cost, shippingCny: shipping, priceCny, priceUsd: standard, floorPriceCny: floorCny, floorUsd: Math.round(floorCny / costRate), floorApplied, costRate, premiumMultiplier: premiumMult, tiers: { standard, premium } };
}
// 同款多个拿货价 -> { lowCny, highCny, lowUsd, highUsd, count, prices }
export function priceRangeForCosts(costs, settings) {
  const distinct = [...new Set((costs || []).map(x => Number(x)).filter(x => Number.isFinite(x) && x > 0))].sort((a, b) => a - b);
  if (!distinct.length) return null;
  const s = settings || DEFAULT_SETTINGS;
  return { lowCny: distinct[0], highCny: distinct[distinct.length - 1], lowUsd: computePrice(distinct[0], { settings: s }).priceUsd, highUsd: computePrice(distinct[distinct.length - 1], { settings: s }).priceUsd, count: distinct.length, prices: distinct };
}
// 熟客中档价：供应区间中部的 1-2 个拿货价（160/260/300/480 -> 260/300）。
export function middleCostsForRange(costs) {
  const distinct = [...new Set((costs || []).map(x => Number(x)).filter(x => Number.isFinite(x) && x > 0))].sort((a, b) => a - b);
  if (distinct.length <= 2) return distinct;
  const start = Math.floor((distinct.length - 2) / 2);
  return distinct.slice(start, start + 2);
}

// ---- 品类 / 品牌 ----
const CATEGORY_PATTERNS = [
  { cat: 'down', re: /羽绒服|羽绒|down\s*jacket|puffer\s*jacket|\bpuffer\b|doudoune|daunenjacke|chaqueta de plum[oó]n|plum[ií]fero|jaqueta de plumas/i },
  { cat: 'tshirt', re: /短袖|T恤|t[-\s]?shirt|short[-\s]?sleeve|camiseta|tee[-\s]?shirt/i },
  { cat: 'bag', re: /背包|手提包|钱包|(?<!面)包(?!括|装|邮|含)|\bbags?\b|handbags?|backpacks?|bolsos?|sacs?\b|bolsas?|taschen?/i },
  { cat: 'shoes', re: /老爹鞋|运动鞋|跑鞋|拖鞋|凉鞋|高跟鞋|靴子|鞋|sneakers?|trainers?|\bshoes?\b|boots?|sandals?|slippers?|slides?|heels?|zapat(os|illa)s?|chaussures?|schuhe?|sapatos?|t[eê]nis/i },
];
export const CATEGORY_LABELS = {
  shoes: { en: 'Shoes', zh: '鞋子' }, bag: { en: 'Bags', zh: '包包' },
  tshirt: { en: 'T-shirts', zh: '短袖' }, down: { en: 'Down jackets', zh: '羽绒服' },
};
export function detectCategory(texts) {
  const s = (Array.isArray(texts) ? texts : [texts]).filter(Boolean).join('\n');
  if (!s.trim()) return '';
  const hit = CATEGORY_PATTERNS.find(p => p.re.test(s));
  return hit ? hit.cat : '';
}
const SPORT_BRANDS = ['nike', 'adidas', 'jordan', 'yeezy', 'new balance', 'puma', 'vans', 'converse'];
const BRAND_PATTERNS = [
  { re: /balenciaga|巴黎世家/i, en: 'balenciaga' }, { re: /nike|耐克/i, en: 'nike' },
  { re: /adidas|阿迪达斯/i, en: 'adidas' }, { re: /jordan|乔丹/i, en: 'jordan' },
  { re: /yeezy|椰子/i, en: 'yeezy' }, { re: /gucci|古驰/i, en: 'gucci' },
  { re: /louis\s*vuitton|\blv\b|路易威登/i, en: 'louis vuitton' },
  { re: /chanel|香奈儿/i, en: 'chanel' }, { re: /prada|普拉达/i, en: 'prada' },
  { re: /dior|迪奥/i, en: 'dior' }, { re: /new\s*balance|新百伦/i, en: 'new balance' },
  { re: /puma|彪马/i, en: 'puma' }, { re: /vans|范斯/i, en: 'vans' },
  { re: /converse|匡威/i, en: 'converse' }, { re: /herm[eè]s|爱马仕/i, en: 'hermes' },
  { re: /burberry|巴宝莉/i, en: 'burberry' }, { re: /moncler|蒙口/i, en: 'moncler' },
];
export function detectBrandTier(texts) {
  const s = (Array.isArray(texts) ? texts : [texts]).filter(Boolean).join('\n');
  if (!s.trim()) return '';
  let best = null;
  for (const b of BRAND_PATTERNS) {
    const idx = s.search(b.re);
    if (idx >= 0 && (best === null || idx < best.idx)) best = { idx, en: b.en };
  }
  if (!best) return '';
  return SPORT_BRANDS.includes(best.en) ? 'sport' : 'luxury';
}
export function guidePriceUsd(category, tier, brandTier, settings) {
  const s = settings || DEFAULT_SETTINGS;
  const t = tier === 'high' ? 'high' : tier === 'low' ? 'low' : 'mid';
  if (brandTier === 'sport') { const g = s.sportGuide || DEFAULT_SETTINGS.sportGuide; return Number(g[t]) || null; }
  const g = (s.categoryGuide || DEFAULT_SETTINGS.categoryGuide)[category];
  if (!g) return null;
  const v = Number(g[t]);
  return Number.isFinite(v) && v > 0 ? v : null;
}
export function guideTiers(category, brandTier, settings) {
  const tiers = ['low', 'mid', 'high'].map(tier => ({ tier, usd: guidePriceUsd(category, tier, brandTier, settings) }));
  if (tiers.some(t => !t.usd)) return null;
  return tiers;
}
export function qualityTierForProfile(profile) {
  const p = profile || {};
  if (p.qualitySignal === 'high' || p.budgetSignal === 'high') return 'high';
  if (p.budgetSignal === 'low') return 'low';
  if (p.budgetSignal === 'medium' || p.qualitySignal === 'standard') return 'mid';
  if (typeof p.budgetUsd === 'number' && Number.isFinite(p.budgetUsd)) return p.budgetUsd >= 200 ? 'high' : p.budgetUsd <= 80 ? 'low' : 'mid';
  return null;
}
export function guideTierForProfile(profile) {
  const p = profile || {};
  if (p.budgetSignal === 'high' && p.qualitySignal === 'high') return 'high';
  if (p.budgetSignal === 'low') return 'low';
  return 'mid';
}
export function recommendedTierForProfile(profile) {
  return qualityTierForProfile(profile) || guideTierForProfile(profile);
}

// ---- 选档 / 接受 ----
const TIER_ORDINAL_PATTERNS = {
  high: [/\b(third|3rd|best|top|premium|highest|higher|high)\b/i, /第三个|最好|顶级|高端|最高档|品质最好|更高|高档/, /tercer[oa]|mejor|opci[oó]n 3/i, /troisième|meilleur|option 3/i, /dritte|beste|option 3/i, /terceir[oa]|melhor|opção 3/i],
  mid: [/\b(second|2nd|middle|upgraded|mid)\b/i, /第二个|中间(的|那)?(个|档)?|升级档/, /segund[oa]|del medio|opci[oó]n 2/i, /deuxième|du milieu|option 2/i, /zweite|mittlere|option 2/i, /segund[oa]|do meio|opção 2/i],
  low: [/\b(cheapest|lowest|first|1st|basic|lower|low)\b/i, /第一个|最便宜|便宜的那个|低档|基础档|更低/, /m[aá]s barato|primer[oa]|opci[oó]n 1/i, /moins cher|premier|première|option 1/i, /günstigste|erste|option 1/i, /mais barato|primeir[oa]|opção 1|básic/i],
};
const ACCEPTANCE_PATTERNS = [
  /^(ok|okay|yes|yeah|sure|fine|alright|all right|great|perfect|deal|sounds good|let'?s do it|i'?ll take it|agreed|good)[\s.!]*$/i,
  /^(可以|好的|好|行|就这个|就它了|没问题|成交|定了|就要这个|好吧)[\s。！!]*$/,
  /^(vale|de acuerdo|perfecto|está bien|me lo quedo|acepto|ok)[\s.!]*$/i,
  /^(d'accord|ça marche|parfait|je le prends|ok)[\s.!]*$/i,
  /^(einverstanden|in ordnung|okay|ok|passt|nehme ich)[\s.!]*$/i,
  /^(combinado|fechado|aceito|tá bom|ok)[\s.!]*$/i,
];
export function detectPriceAcceptance(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  if (s.length <= 40 && ACCEPTANCE_PATTERNS.some(re => re.test(s))) return true;
  if (s.length <= 60 && /i'?ll take it|let'?s do it|sounds good|就要这个|就这个吧|me lo quedo|je le prends/i.test(s)) return true;
  return false;
}
export function detectTierChoiceDetail(text, offered, targetCurrency, opts) {
  if (!offered || !offered.tiers) return null;
  const s = String(text || '').trim();
  if (!s) return null;
  const nums = s.match(/\d[\d,]*\.?\d*/g) || [];
  for (const raw of nums) {
    const v = Number(String(raw).replace(/,/g, ''));
    if (!Number.isFinite(v) || v <= 0) continue;
    for (const t of ['low', 'mid', 'high']) {
      const usd = Number(offered.tiers[t]);
      if (!usd) continue;
      if (Math.abs(v - usd) <= 1) return { tier: t, via: 'amount' };
      const local = targetCurrency && targetCurrency !== 'USD' ? Math.round(convertPrice(usd, targetCurrency) || 0) : 0;
      if (local && Math.abs(v - local) <= Math.max(1, local * 0.02)) return { tier: t, via: 'amount' };
      if (opts && opts.roundToTen) {
        if (Math.abs(v - roundUpToTen(usd)) <= 1) return { tier: t, via: 'amount' };
        if (local && Math.abs(v - roundUpToTen(local)) <= 1) return { tier: t, via: 'amount' };
      }
    }
  }
  const onlyNum = s.match(/^\s*([123])\s*[.)]?\s*$/);
  if (onlyNum) return { tier: ['low', 'mid', 'high'][Number(onlyNum[1]) - 1], via: 'ordinal' };
  for (const t of ['high', 'mid', 'low']) {
    if (TIER_ORDINAL_PATTERNS[t].some(re => re.test(s))) return { tier: t, via: 'ordinal' };
  }
  if (detectPriceAcceptance(s)) return { tier: offered.recommended || 'mid', via: 'acceptance' };
  return null;
}
export function detectTierChoice(text, offered, targetCurrency, opts) {
  const d = detectTierChoiceDetail(text, offered, targetCurrency, opts);
  return d ? d.tier : null;
}
export function tierChoiceIsExplicit(text, offered, targetCurrency, opts) {
  const d = detectTierChoiceDetail(text, offered, targetCurrency, opts);
  return !!d && d.via !== 'acceptance';
}
export function detectRangeChoice(text, offeredRange, targetCurrency) {
  if (!offeredRange || !Number.isFinite(Number(offeredRange.lowUsd)) || !Number.isFinite(Number(offeredRange.highUsd))) return null;
  const synth = { tiers: { low: Number(offeredRange.lowUsd), mid: Number(offeredRange.highUsd), high: Number(offeredRange.highUsd) }, recommended: 'mid', currency: offeredRange.currency || 'USD' };
  const d = detectTierChoiceDetail(text, synth, targetCurrency, { roundToTen: true });
  if (!d || d.via === 'acceptance') return null;
  return d.tier === 'low' ? 'low' : 'high';
}

// ---- 客户画像（quoteProfile:<conversationId>，经 store 持久化） ----
export function defaultQuoteProfile() {
  return {
    budgetSignal: 'unknown', qualitySignal: 'unknown', budgetUsd: null, use: 'unknown',
    shippingCountry: '', countryConfirmed: false, confirmedCountry: '', countryConfirmPending: false,
    knownBrand: '', asked: { budget: false, use: false, shipping: false, like: false, variant: false, payment: false },
    askedDiscovery: false, awaitingDiscovery: false, qualityTier: null, richSignal: false,
    knownHighQuality: false, knownHighQualityAt: '', discoveryHoldCount: 0, category: '', brandTier: '',
    offeredTiers: null, offeredRange: null, chosenTier: null, chosenPriceUsd: null, lastQuoteUsd: null,
    quotePresentedAt: '', quotePresentedUsd: null, quotePresentedKind: '', stage: '',
    priceConfirmed: false, priceConfirmedAt: '', closingStep: '', orderInfo: null,
    awaitingPayment: false, awaitingPaymentAt: '', paymentPreference: null,
    supplyMatch: null, lastItems: null, imageSearches: [], photoAskedAt: '', updatedAt: '',
  };
}
export function getQuoteProfile(store, conversationId) {
  const raw = store.getSetting(`quoteProfile:${conversationId}`, null);
  const d = defaultQuoteProfile();
  if (!raw || typeof raw !== 'object') return d;
  return { ...d, ...raw, asked: { ...d.asked, ...(raw.asked || {}) }, imageSearches: Array.isArray(raw.imageSearches) ? raw.imageSearches : [] };
}
export function saveQuoteProfile(store, conversationId, profile) {
  const next = { ...profile, updatedAt: new Date().toISOString() };
  store.setSetting(`quoteProfile:${conversationId}`, next);
  return next;
}
export function mergeQuoteProfile(store, conversationId, patch) {
  const cur = getQuoteProfile(store, conversationId);
  const next = { ...cur, ...patch };
  if (patch.asked) next.asked = { ...cur.asked, ...patch.asked };
  if (patch.asked?.budget) next.askedDiscovery = true;
  const qt = qualityTierForProfile(next);
  if (qt) next.qualityTier = qt;
  return saveQuoteProfile(store, conversationId, next);
}
export function updateQuoteProfile(store, conversationId, mutator) {
  const cur = getQuoteProfile(store, conversationId);
  mutator(cur);
  return saveQuoteProfile(store, conversationId, cur);
}
// 新图/新视频 = 新一轮：本轮挖到的预算/品质/有钱信号、待选报价、报价呈现、成交状态全部清掉。
// 问过的话题（asked）不清除，避免重复问；knownHighQuality 是持久老客户标记，不清。
export function resetQuoteProfileForNewMedia(store, conversationId) {
  const before = getQuoteProfile(store, conversationId);
  const had = !!(before.budgetSignal !== 'unknown' || before.qualitySignal !== 'unknown' || before.budgetUsd != null
    || before.qualityTier || before.richSignal || before.askedDiscovery || before.awaitingDiscovery
    || before.offeredRange || before.offeredTiers || before.quotePresentedAt || before.priceConfirmed || before.stage === 'closing');
  updateQuoteProfile(store, conversationId, cur => {
    cur.budgetSignal = 'unknown'; cur.qualitySignal = 'unknown'; cur.budgetUsd = null; cur.qualityTier = null;
    cur.richSignal = false; cur.askedDiscovery = false; cur.awaitingDiscovery = false; cur.offeredRange = null;
    cur.offeredTiers = null; cur.quotePresentedAt = ''; cur.quotePresentedUsd = null; cur.quotePresentedKind = '';
    cur.supplyMatch = null; cur.lastItems = null;
    if (cur.stage === 'closing') cur.stage = '';
    cur.priceConfirmed = false; cur.priceConfirmedAt = ''; cur.closingStep = ''; cur.chosenTier = null; cur.chosenPriceUsd = null;
    cur.awaitingPayment = false; cur.awaitingPaymentAt = ''; cur.discoveryHoldCount = 0;
  });
  return had;
}
export function recordOfferedTiers(store, conversationId, offer) {
  const o = offer || {};
  return updateQuoteProfile(store, conversationId, cur => {
    cur.offeredTiers = { category: o.category || '', brandTier: o.brandTier || 'luxury', tiers: { low: Number(o.tiers?.low) || 0, mid: Number(o.tiers?.mid) || 0, high: Number(o.tiers?.high) || 0 }, recommended: ['low', 'mid', 'high'].includes(o.recommended) ? o.recommended : 'mid', currency: o.currency || 'USD', at: new Date().toISOString() };
    cur.quotePresentedAt = new Date().toISOString(); cur.quotePresentedKind = 'tiers'; cur.offeredRange = null;
  });
}
export function recordOfferedRange(store, conversationId, offer) {
  const o = offer || {};
  return updateQuoteProfile(store, conversationId, cur => {
    cur.offeredRange = { lowUsd: Number(o.lowUsd) || 0, highUsd: Number(o.highUsd) || 0, lowCny: Number(o.lowCny) || 0, highCny: Number(o.highCny) || 0, currency: o.currency || 'USD', at: new Date().toISOString() };
    // 区间呈现本身不是单个报价：清掉成交门的报价呈现，光秃秃的 ok 不能拿区间当确认。
    cur.quotePresentedAt = ''; cur.quotePresentedUsd = null; cur.quotePresentedKind = ''; cur.offeredTiers = null;
  });
}
export function recordQuotePresented(store, conversationId, info) {
  const i = info || {};
  return updateQuoteProfile(store, conversationId, cur => {
    cur.quotePresentedAt = new Date().toISOString();
    cur.quotePresentedUsd = typeof i.usd === 'number' && i.usd > 0 ? i.usd : null;
    cur.quotePresentedKind = String(i.kind || '');
  });
}
export function recordTierChoice(store, conversationId, tier, usd) {
  return updateQuoteProfile(store, conversationId, cur => {
    cur.chosenTier = tier; cur.chosenPriceUsd = Number(usd) || null; cur.stage = 'closing';
    cur.priceConfirmed = true; cur.priceConfirmedAt = new Date().toISOString(); cur.closingStep = 'payToday';
    if (tier === 'high' && !cur.knownHighQuality) { cur.knownHighQuality = true; cur.knownHighQualityAt = new Date().toISOString(); }
  });
}
export function confirmPrice(store, conversationId, usd) {
  return updateQuoteProfile(store, conversationId, cur => {
    if (typeof usd === 'number' && usd > 0) cur.chosenPriceUsd = usd;
    cur.stage = 'closing'; cur.priceConfirmed = true; cur.priceConfirmedAt = new Date().toISOString();
    if (!cur.closingStep) cur.closingStep = 'payToday';
    if (cur.richSignal === true && !cur.knownHighQuality) { cur.knownHighQuality = true; cur.knownHighQualityAt = new Date().toISOString(); }
  });
}
export function exitClosing(store, conversationId) {
  return updateQuoteProfile(store, conversationId, cur => {
    if (cur.stage === 'closing') cur.stage = '';
    cur.priceConfirmed = false; cur.priceConfirmedAt = ''; cur.closingStep = '';
    cur.chosenTier = null; cur.chosenPriceUsd = null; cur.awaitingPayment = false; cur.awaitingPaymentAt = '';
  });
}
export function quotePresentedThisRound(store, conversationId) {
  const p = getQuoteProfile(store, conversationId);
  return !!(p.quotePresentedAt || (p.offeredTiers && p.offeredTiers.at));
}
export function getSupplyMatch(store, conversationId) {
  const p = getQuoteProfile(store, conversationId);
  const m = p.supplyMatch;
  if (!m) return null;
  if (Date.now() - new Date(m.at || 0).getTime() > LAST_ITEMS_TTL_MS) return null;
  return m;
}
export function recordSupplyMatch(store, conversationId, match) {
  const m = match || {};
  const items = Array.isArray(m.items) && m.items.length ? m.items : (m.item ? [m.item] : []);
  const first = items[0] || {};
  return updateQuoteProfile(store, conversationId, cur => {
    cur.supplyMatch = { title: String(first.title || '').slice(0, 200), costCny: Number(first.priceCny) || 0, imageUrl: String(first.imageUrl || ''), method: m.method || '', detailUrl: String(first.detailUrl || ''), shop: String(first.shop || '').slice(0, 60), query: String(m.query || ''), imageKey: String(m.imageKey || ''), priceRange: m.priceRange || null, at: new Date().toISOString() };
    cur.lastItems = { items: items.slice(0, 3).map(it => ({ title: String(it.title || '').slice(0, 200), priceCny: Number(it.priceCny) || 0, imageUrl: String(it.imageUrl || ''), detailUrl: String(it.detailUrl || ''), shop: String(it.shop || '').slice(0, 60) })), priceRange: m.priceRange || null, at: new Date().toISOString() };
  });
}
// 从客户一句话里提取预算/品质/用途/付款信号（只认明确表达，不猜）。
export function detectProfileSignals(text) {
  const s = String(text || '');
  const patch = {};
  const money = s.match(/[$€£]\s*([\d,]+(?:\.\d+)?)|\b(\d{2,4})\s*(?:dollars?|usd|eur|euros?|gbp|pounds?)\b/i);
  const num = money ? Number((money[1] || money[2] || '').replace(/,/g, '')) : null;
  if (num && num > 0 && num < 100000) {
    patch.budgetUsd = num;
    patch.budgetSignal = num >= 200 ? 'high' : num <= 80 ? 'low' : 'medium';
  }
  if (/最好|顶级|高端|最高品质|best quality|premium|top quality|highest quality/i.test(s)) patch.qualitySignal = 'high';
  else if (/性价比|普通|一般|standard|middle/i.test(s)) patch.qualitySignal = 'standard';
  if (/便宜|预算.*紧|预算不高|cheapest|low budget|tight budget/i.test(s) && !patch.budgetSignal) patch.budgetSignal = 'low';
  if (/预算高|不差钱|钱不是问题|money (is )?not (an |a )?issue|no budget limit|budget is not (an |a )?problem/i.test(s)) { patch.richSignal = true; patch.budgetSignal = 'high'; }
  if (/自己用|自用|for (myself|personal use)|personal/i.test(s)) patch.use = 'personal';
  else if (/卖|转卖|批发|resell|wholesale|for sale/i.test(s)) patch.use = 'resale';
  if (/paypal/i.test(s)) patch.paymentPreference = 'paypal';
  else if (/银行转账|bank transfer/i.test(s)) patch.paymentPreference = 'bank';
  return patch;
}
export const AFTERSALES_RE = /订单.*(没到|延迟|丢|错|坏|破损|质量问题|退款)|没收到|where is my order|order (delayed|not (received|arrived)|wrong|damaged)|defect|damaged|refund|退货|投诉|complaint/i;
export const WANTS_HUMAN_RE = /转(?:接)?人工|人工客服|找(?:人|客服)|投诉|human\s*(?:agent|support)?|talk\s+to\s+(?:a\s+)?(?:person|agent)|real\s+person/i;
export const PRICE_INTENT_RE = /how much|price|多少钱|多少米|价格|报价|怎么卖|什么价|cu[aá]nto|precio|combien|quel prix|wie viel|preis|quanto/i;
