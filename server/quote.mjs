// quote.mjs — 报价决策流（自动回复 + 自动报价的核心）
// 优先级：已知货源成本公式价 > 品类+品牌指引三档 > 都未知时不编价（回落 DeepSeek，不说“正在确认价格”）。
// 流程：问价/发图先挖需求和预算（最多 1-2 个问题，问过的不重复问），挖完再报；
// 新客户不直接报顶价；指引价一次报三档并标推荐档，选档后锁定进入成交；
// 报价呈现后客户紧跟着说 ok/好的才算确认价格，否则不进成交；
// 国家只确认不臆断（区号猜测只用于货币换算，不当事实说）。
import {
  loadPricingSettings, computePrice, roundUpToTen, formatQuotePrice, formatGuidePrice,
  detectCountry, detectCategory, detectBrandTier, guideTiers, recommendedTierForProfile,
  detectTierChoice, detectRangeChoice, detectPriceAcceptance, priceRangeForCosts, middleCostsForRange,
  getQuoteProfile, mergeQuoteProfile, updateQuoteProfile, resetQuoteProfileForNewMedia,
  recordOfferedTiers, recordOfferedRange, recordQuotePresented, recordTierChoice, confirmPrice,
  exitClosing, getSupplyMatch, recordSupplyMatch, detectProfileSignals,
  AFTERSALES_RE, WANTS_HUMAN_RE, PRICE_INTENT_RE, RICH_PREMIUM_USD, CATEGORY_LABELS,
} from './pricing.mjs';
import { searchSupplyByImage, searchSupplyQueries, extractKeywords, priceRangeForItems } from './supply.mjs';

const isZh = text => /[\u4e00-\u9fa5]/.test(String(text || ''));
const ADDRESS_TEMPLATE = 'Contact Name / Address Line 1 / City / Province / Country / Postal Code / Phone Number';
const SIZE_RE = /\b(XXL|XL|L|M|S|XS|3XL|2XL|36|37|38|39|40|41|42|43|44|45|46)\b/i;

function langOf(text, messages) {
  const hay = [text, ...(messages || []).slice(-3).map(m => m.body || m.content || '')].join('\n');
  return isZh(hay) ? 'zh' : 'en';
}
function t(lang, en, zh) { return lang === 'zh' ? zh : en; }

export function createQuoteEngine({ store, fetchImpl = globalThis.fetch, downloadMedia, searchByImage, searchByText } = {}) {
  if (!store || typeof store.getSetting !== 'function') throw new Error('报价需要 store。');
  const imageSearch = searchByImage || (image => searchSupplyByImage(image, fetchImpl));
  const textSearch = searchByText || (queries => searchSupplyQueries(queries, fetchImpl));

  function discoveryQuestion(profile, lang) {
    if (!profile.asked.budget) return t(lang, 'Got it — before I quote, could you tell me roughly what budget you have in mind for this one?', '好的，报价前先确认一下，你这件大概想控制在多少预算？');
    return t(lang, 'And do you prefer the best quality, or a good mid-range one?', '那你更想要最好的品质，还是性价比高的中档？');
  }
  function askDiscovery(profile, lang, conversationId) {
    const reply = discoveryQuestion(profile, lang);
    const asked = { ...profile.asked };
    if (!asked.budget) asked.budget = true; else asked.like = true;
    mergeQuoteProfile(store, conversationId, { asked, askedDiscovery: true, awaitingDiscovery: true, discoveryHoldCount: (profile.discoveryHoldCount || 0) + 1 });
    return { action: 'reply', reply };
  }
  function payTodayReply(lang) {
    return t(lang,
      'Great, that price works. Would you like to pay today? Either way, what size would you like?',
      '好的，这个价格可以。那你今天方便付款吗？不管今天付还是稍后付，先问一下，你想要什么尺码？');
  }
  function addressReply(lang) {
    return t(lang,
      `Thanks. Could you send your shipping address in this format?\n${ADDRESS_TEMPLATE}`,
      `谢谢。请按这个格式发一下收货地址：\n${ADDRESS_TEMPLATE}`);
  }
  function paymentReply(lang) {
    return t(lang,
      'We accept PayPal and bank transfer. Once you send the address, I will confirm the payment details with you.',
      '我们支持 PayPal 和银行转账。你发完地址后，我再跟你确认付款信息。');
  }

  function quoteFromSupply(profile, conversationId, currency, lang) {
    const settings = loadPricingSettings(store);
    const supply = getSupplyMatch(store, conversationId);
    if (!supply || !supply.costCny) return { action: 'none' };
    const range = supply.priceRange && Number(supply.priceRange.lowCny) > 0 && Number(supply.priceRange.highCny) > 0
      ? supply.priceRange
      : priceRangeForCosts((profile.lastItems?.items || []).map(i => i.priceCny), settings);
    // 熟客中档价：供应区间中部
    if (range && range.lowCny !== range.highCny && profile.knownHighQuality && Array.isArray(range.prices) && range.prices.length >= 3) {
      const middle = middleCostsForRange(range.prices);
      const midRange = priceRangeForCosts(middle, settings);
      if (midRange && midRange.lowUsd !== midRange.highUsd) {
        recordOfferedRange(store, conversationId, { lowUsd: midRange.lowUsd, highUsd: midRange.highUsd, lowCny: midRange.lowCny, highCny: midRange.highCny, currency });
        return { action: 'reply', reply: t(lang,
          `For the same item, the middle options are ${formatQuotePrice(midRange.lowUsd, currency, lang)} and ${formatQuotePrice(midRange.highUsd, currency, lang)}, shipping included. Which one would you like?`,
          `同款中间档的价格是 ${formatQuotePrice(midRange.lowUsd, currency, lang)} 和 ${formatQuotePrice(midRange.highUsd, currency, lang)}，含运费。你想要哪一个？`) };
      }
    }
    if (range && range.lowCny !== range.highCny) {
      const lowUsd = computePrice(range.lowCny, { settings }).priceUsd;
      const highUsd = computePrice(range.highCny, { settings }).priceUsd;
      if (profile.richSignal) {
        const topUsd = highUsd + RICH_PREMIUM_USD;
        recordQuotePresented(store, conversationId, { usd: topUsd, kind: 'formula-rich' });
        updateQuoteProfile(store, conversationId, cur => { cur.lastQuoteUsd = topUsd; });
        return { action: 'reply', reply: t(lang,
          `For the best quality of this item, the price is ${formatQuotePrice(topUsd, currency, lang)}, shipping included. Would you like to go ahead with it?`,
          `这件最好的品质，价格是 ${formatQuotePrice(topUsd, currency, lang)}，含运费。要定这个吗？`) };
      }
      recordOfferedRange(store, conversationId, { lowUsd, highUsd, lowCny: range.lowCny, highCny: range.highCny, currency });
      return { action: 'reply', reply: t(lang,
        `Here are the prices for the same item, shipping included: ${formatQuotePrice(lowUsd, currency, lang)} and ${formatQuotePrice(highUsd, currency, lang)}. Which one would you like?`,
        `同款的价格是 ${formatQuotePrice(lowUsd, currency, lang)} 和 ${formatQuotePrice(highUsd, currency, lang)}，含运费。你想要哪一个？`) };
    }
    const price = computePrice(supply.costCny, { settings });
    const usd = profile.richSignal ? price.tiers.premium : price.priceUsd;
    recordQuotePresented(store, conversationId, { usd, kind: 'formula' });
    updateQuoteProfile(store, conversationId, cur => { cur.lastQuoteUsd = usd; });
    return { action: 'reply', reply: t(lang,
      `For this one, the price is ${formatQuotePrice(usd, currency, lang)}, shipping included. Would you like to go ahead with it?`,
      `这件的价格是 ${formatQuotePrice(usd, currency, lang)}，含运费。要定这个吗？`) };
  }

  function quoteFromGuide(profile, conversationId, category, brandTier, currency, lang) {
    const settings = loadPricingSettings(store);
    const tiers = guideTiers(category, brandTier, settings);
    if (!tiers) return { action: 'none' };
    const recommended = recommendedTierForProfile(profile);
    const byTier = Object.fromEntries(tiers.map(x => [x.tier, x.usd]));
    recordOfferedTiers(store, conversationId, { category, brandTier, tiers: byTier, recommended, currency });
    updateQuoteProfile(store, conversationId, cur => { cur.lastQuoteUsd = byTier[recommended]; });
    const label = (CATEGORY_LABELS[category] || {})[lang] || (CATEGORY_LABELS[category] || {}).en || category;
    const lines = tiers.map((x, i) => `${i + 1}. ${formatGuidePrice(x.usd, currency, lang)}${x.tier === recommended ? t(lang, ' (recommended)', '（推荐）') : ''}`).join('\n');
    return { action: 'reply', reply: t(lang,
      `Here are the three options for ${label}:\n${lines}\nWhich one would you like?`,
      `${label}有三个档位：\n${lines}\n你想要哪一个？`) };
  }

  async function handleMedia({ conversationId, phone, type, externalId, chatId, text }) {
    const lang = langOf(text, []);
    if (type === 'video') {
      // 新视频 = 新一轮：先清掉上一轮的货源成本/报价呈现，再请客户发照片。
      resetQuoteProfileForNewMedia(store, conversationId);
      // 本机没有视频抽帧：不报价，请客户发照片（原视频事故的教训：绝不拿上一轮的价格报新产品）。
      return { action: 'reply', reply: t(lang, 'Could you send a photo of the exact item you want? Once I see it I can check the price for you.', '方便发一张你想要的那款产品的照片吗？看到实物我才能帮你确认价格。') };
    }
    if (type !== 'image') return { action: 'none' };
    const profile = getQuoteProfile(store, conversationId);
    const searched = (profile.imageSearches || []).some(s => s.imageKey === externalId);
    if (searched) return { action: 'none' };
    resetQuoteProfileForNewMedia(store, conversationId);
    if (typeof downloadMedia !== 'function') {
      return { action: 'reply', reply: t(lang, 'Could you send a photo of the exact item you want? Once I see it I can check the price for you.', '方便发一张你想要的那款产品的照片吗？看到实物我才能帮你确认价格。') };
    }
    let media = null;
    try { media = await downloadMedia(externalId, chatId); } catch { media = null; }
    if (!media || !media.data || !String(media.mimetype || '').startsWith('image/')) {
      return { action: 'reply', reply: t(lang, 'I could not open that photo. Could you send it again as a photo?', '这张照片我打不开，能再发一次照片吗？') };
    }
    const imageData = `data:${media.mimetype};base64,${media.data}`;
    let result;
    try { result = await imageSearch(imageData); } catch { result = { ok: false, error: '图搜失败' }; }
    // 图搜无果：回落文字搜（用客户配文里的品牌/款式词）；都没有就只挖需求，不编价。
    if ((!result || !result.ok || !result.items?.length) && text && !/^\[图片\]$/.test(String(text).trim())) {
      const kw = extractKeywords('', text);
      if (kw.queries.length) {
        try { const r2 = await textSearch(kw.queries); if (r2 && r2.ok && r2.items?.length) result = { ok: true, method: 'text', items: r2.items, total: r2.items.length, query: r2.query }; } catch { /* 回落挖需求 */ }
      }
    }
    updateQuoteProfile(store, conversationId, cur => { cur.imageSearches = [...(cur.imageSearches || []), { imageKey: externalId, found: !!(result && result.ok && result.items?.length), at: new Date().toISOString() }].slice(-20); });
    if (!result || !result.ok || !result.items?.length) return { action: 'none' };
    const items = result.items.filter(it => it && Number(it.priceCny) > 0).slice(0, 3);
    if (!items.length) return { action: 'none' };
    const allPrices = (result.items || []).map(it => Number(it.priceCny)).filter(n => n > 0);
    const priceRange = priceRangeForItems(result.items);
    recordSupplyMatch(store, conversationId, { item: items[0], items, method: result.method || 'image', query: result.query || '', imageKey: externalId, priceRange });
    // 发图这轮不报价：先认图 + 挖需求。
    const fresh = getQuoteProfile(store, conversationId);
    const q = discoveryQuestion(fresh, lang);
    mergeQuoteProfile(store, conversationId, { asked: { budget: true }, askedDiscovery: true, awaitingDiscovery: true, discoveryHoldCount: (fresh.discoveryHoldCount || 0) + 1 });
    return { action: 'reply', reply: t(lang, `Got it, I found a similar item. ${q}`, `收到，我找到相似的款了。${q}`) };
  }

  async function handle({ conversationId, phone, text, type = 'chat', externalId, chatId, messages = [] } = {}) {
    if (!conversationId) return { action: 'none' };
    const body = String(text || '');
    const lang = langOf(body, messages);
    const currency = detectCountry(phone).currency || 'USD';

    // 媒体消息：图搜 / 请发照片，绝不拿旧价报新产品。
    if (type === 'image' || type === 'video') return handleMedia({ conversationId, phone, type, externalId, chatId, text: body });
    if (type !== 'chat' || !body.trim()) return { action: 'none' };

    let profile = getQuoteProfile(store, conversationId);
    // 付款方式问题是正常销售问题，直接答，不转人工。
    if (/how (do i|to) pay|payment method|怎么付|怎么付款|支持.*付|paypal|银行转账/i.test(body) && !/paid|付款失败|退款|refund|double/i.test(body)) {
      return { action: 'reply', reply: paymentReply(lang) };
    }
    if (AFTERSALES_RE.test(body)) return { action: 'handoff', handoffReason: '售后问题，请人工处理' };
    if (WANTS_HUMAN_RE.test(body)) return { action: 'handoff', handoffReason: '客户要求人工服务' };

    // 先合并不为 unknown 的信号（预算/品质/用途/付款方式）。
    const signals = detectProfileSignals(body);
    if (Object.keys(signals).length) profile = mergeQuoteProfile(store, conversationId, signals);

    // 成交流程：价格已确认后，payToday -> 尺码 -> 地址 -> 待付款。
    if (profile.stage === 'closing') {
      if (/还没看到价格|没看到价格|不知道价格|haven't seen (the )?price|don't know the price/i.test(body)) {
        exitClosing(store, conversationId);
        return { action: 'reply', reply: t(lang, 'No problem — let me send the price again. Which item would you like me to quote?', '没问题，我再把价格发你一次。你想让我报哪件的价格？') };
      }
      if (profile.closingStep === 'payToday') {
        const size = body.match(SIZE_RE);
        if (size) {
          updateQuoteProfile(store, conversationId, cur => { cur.orderInfo = { ...(cur.orderInfo || {}), size: size[0].toUpperCase(), at: new Date().toISOString() }; cur.closingStep = 'address'; });
          return { action: 'reply', reply: addressReply(lang) };
        }
        return { action: 'reply', reply: t(lang, 'No problem either way. What size would you like?', '没关系，付不付今天都可以。你想要什么尺码？') };
      }
      if (profile.closingStep === 'address') {
        if (body.length >= 12 && /\d/.test(body)) {
          updateQuoteProfile(store, conversationId, cur => { cur.orderInfo = { ...(cur.orderInfo || {}), address: { raw: body.slice(0, 1200) }, addressReminded: true, at: new Date().toISOString() }; cur.closingStep = 'done'; cur.awaitingPayment = true; cur.awaitingPaymentAt = new Date().toISOString(); });
          return { action: 'reply', reply: paymentReply(lang) };
        }
        return { action: 'reply', reply: addressReply(lang) };
      }
      return { action: 'none' };
    }

    // 已报三档：客户选档即锁定。
    if (profile.offeredTiers) {
      const tier = detectTierChoice(body, profile.offeredTiers, currency, { roundToTen: false });
      if (tier) {
        const usd = profile.offeredTiers.tiers[tier];
        recordTierChoice(store, conversationId, tier, usd);
        return { action: 'reply', reply: payTodayReply(lang) };
      }
    }
    // 已报区间：只有明确指着低档/高档选才算，光秃秃的 ok 不算。
    if (profile.offeredRange) {
      const choice = detectRangeChoice(body, profile.offeredRange, currency);
      if (choice) {
        const usd = choice === 'low' ? profile.offeredRange.lowUsd : profile.offeredRange.highUsd;
        confirmPrice(store, conversationId, usd);
        return { action: 'reply', reply: payTodayReply(lang) };
      }
      if (detectPriceAcceptance(body)) {
        return { action: 'reply', reply: t(lang, 'Which one would you like — the lower one or the higher one?', '你想要低档那一个，还是高档那一个？') };
      }
    }
    // 单个公式报价已呈现：紧跟着说 ok/好的才算确认。
    if (profile.quotePresentedUsd && detectPriceAcceptance(body)) {
      confirmPrice(store, conversationId, profile.quotePresentedUsd);
      return { action: 'reply', reply: payTodayReply(lang) };
    }

    const wasAwaitingDiscovery = profile.awaitingDiscovery;
    if (wasAwaitingDiscovery) {
      // 客户回了挖需求的问题：清掉等待标记，下面按已挖到的信号直接报价。
      profile = mergeQuoteProfile(store, conversationId, { awaitingDiscovery: false });
    }

    const recentText = [...(messages || []).slice(-4).map(m => m.body || m.content || ''), body];
    let category = detectCategory(recentText);
    let brandTier = detectBrandTier(recentText);
    // 品类/品牌记进画像：下一轮客户只说“多少钱”时也能接着报，不用重复问品类。
    if (category || brandTier) {
      profile = mergeQuoteProfile(store, conversationId, { ...(category ? { category } : {}), ...(brandTier ? { brandTier } : {}) });
    } else {
      category = profile.category || '';
      brandTier = profile.brandTier || '';
    }
    const isPriceIntent = PRICE_INTENT_RE.test(body) || (category && /多少钱|price|报价|how much/i.test(body));
    const asksPrice = isPriceIntent || (!!category && PRICE_INTENT_RE.test(body));

    if (asksPrice) {
      const supply = getSupplyMatch(store, conversationId);
      if (supply) {
        if (!profile.askedDiscovery && (profile.discoveryHoldCount || 0) === 0) return askDiscovery(profile, lang, conversationId);
        return quoteFromSupply(profile, conversationId, currency, lang);
      }
      // 具体品牌/款式只用文字描述来问价、还没发过图：先请客户发照片，不编价。
      // 通用品类（只说“鞋子”）走品类指引，不用照片。
      const brandMentioned = !!brandTier;
      if (brandMentioned && !(profile.imageSearches || []).length) {
        const lastAsked = profile.photoAskedAt ? Date.now() - new Date(profile.photoAskedAt).getTime() : Infinity;
        if (lastAsked > 2 * 60 * 60 * 1000) {
          updateQuoteProfile(store, conversationId, cur => { cur.photoAskedAt = new Date().toISOString(); });
          return { action: 'reply', reply: t(lang, 'Could you send a photo of the exact item you want? Once I see it I can check the price for you.', '方便发一张你想要的那款产品的照片吗？看到实物我才能帮你确认价格。') };
        }
        return { action: 'none' };
      }
      if (category) {
        if (!profile.askedDiscovery && (profile.discoveryHoldCount || 0) === 0) return askDiscovery(profile, lang, conversationId);
        return quoteFromGuide(profile, conversationId, category, brandTier, currency, lang);
      }
      // 没图、没品类、没货源：只用文字描述具体产品来问价时，先请客户发照片，不编价、不说“正在确认价格”。
      const describesProduct = /lv|louis|gucci|chanel|nike|adidas|balenciaga|hermes|prada|dior|包|鞋|羽绒|短袖|jacket|shoes|bag/i.test(body);
      if (describesProduct) {
        const lastAsked = profile.photoAskedAt ? Date.now() - new Date(profile.photoAskedAt).getTime() : Infinity;
        if (lastAsked > 2 * 60 * 60 * 1000) {
          updateQuoteProfile(store, conversationId, cur => { cur.photoAskedAt = new Date().toISOString(); });
          return { action: 'reply', reply: t(lang, 'Could you send a photo of the exact item you want? Once I see it I can check the price for you.', '方便发一张你想要的那款产品的照片吗？看到实物我才能帮你确认价格。') };
        }
      }
      return { action: 'none' };
    }
    // 客户回了挖需求但没问价：不再追问，回落 DeepSeek 正常聊。
    return { action: 'none' };
  }

  return { handle, handleMedia, quoteFromSupply, quoteFromGuide };
}
export { roundUpToTen };
