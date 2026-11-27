// supply.mjs — 共享货源站 gxhy1688.com 搜索（无登录，无新依赖，只用 Node 内置 fetch/crypto）
// 以图搜图：searchByAliyun 两步式（站点前端公开配方，实测无登录跑通）。
// 文字搜：Screening 页解析 + 搜索参数探测，15 秒超时。
// 失败一律返回 { ok:false, error }，绝不编商品、绝不编价格。一次最多留 3 件。
import crypto from 'node:crypto';

export const SUPPLY_BASE_URL = 'https://gxhy1688.com';
export const SUPPLY_IMG_BASE_URL = 'https://shop.gxhy1688.com';
export const WXT_KEY_TEXT = 'wxtdefgabcdawn12';
const SEARCH_TIMEOUT_MS = 15000;
const IMG_SEARCH_TIMEOUT_MS = 60000;
const MAX_ITEMS = 3;
const PARAM_CANDIDATES = ['keyword', 'key', 'search', 'q', 'word', 'name', 'title'];
const PROBE_KEYWORD = '巴黎世家';
const PROBE_NONEXISTENT = '不存在的牌子ZZZ999';

export function supplyBase() { return String(process.env.SUPPLY_BASE_URL || SUPPLY_BASE_URL).replace(/\/$/, ''); }
export function imgSearchBase() { return String(process.env.SUPPLY_IMG_BASE_URL || SUPPLY_IMG_BASE_URL).replace(/\/$/, ''); }

// ---- wxt 加解密：AES-128-ECB/PKCS7，密钥是站点前端公开常量，不是账号凭据 ----
export function wxtEncrypt(value) {
  const cipher = crypto.createCipheriv('aes-128-ecb', Buffer.from(WXT_KEY_TEXT, 'utf8'), null);
  return Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]).toString('base64');
}
export function wxtDecrypt(b64) {
  const decipher = crypto.createDecipheriv('aes-128-ecb', Buffer.from(WXT_KEY_TEXT, 'utf8'), null);
  const data = Buffer.concat([decipher.update(Buffer.from(String(b64 || '').trim(), 'base64')), decipher.final()]);
  return JSON.parse(data.toString('utf8'));
}

// ---- 品牌 / 款式 / 颜色词典（英文品牌映射成中文再搜，站里标题是中文） ----
export const BRANDS = [
  { re: /balenciaga/i, cn: '巴黎世家', en: 'Balenciaga' }, { re: /nike/i, cn: '耐克', en: 'Nike' },
  { re: /adidas/i, cn: '阿迪达斯', en: 'Adidas' }, { re: /jordan/i, cn: '乔丹', en: 'Jordan' },
  { re: /yeezy/i, cn: '椰子', en: 'Yeezy' }, { re: /gucci/i, cn: '古驰', en: 'Gucci' },
  { re: /louis\s*vuitton|\blv\b/i, cn: '路易威登', en: 'Louis Vuitton' },
  { re: /chanel/i, cn: '香奈儿', en: 'Chanel' }, { re: /prada/i, cn: '普拉达', en: 'Prada' },
  { re: /dior/i, cn: '迪奥', en: 'Dior' }, { re: /new\s*balance|\bnb\b/i, cn: '新百伦', en: 'New Balance' },
  { re: /puma/i, cn: '彪马', en: 'Puma' }, { re: /vans/i, cn: '范斯', en: 'Vans' },
  { re: /converse/i, cn: '匡威', en: 'Converse' }, { re: /herm[eè]s/i, cn: '爱马仕', en: 'Hermes' },
  { re: /burberry/i, cn: '巴宝莉', en: 'Burberry' }, { re: /moncler/i, cn: '蒙口', en: 'Moncler' },
  { re: /巴黎世家/, cn: '巴黎世家', en: 'Balenciaga' }, { re: /耐克/, cn: '耐克', en: 'Nike' },
  { re: /路易威登/, cn: '路易威登', en: 'Louis Vuitton' }, { re: /香奈儿/, cn: '香奈儿', en: 'Chanel' },
];
const STYLES = [
  { re: /老爹鞋|dad\s*shoe|chunky\s*sneaker/i, cn: '老爹鞋' }, { re: /运动鞋|sneaker|trainers?/i, cn: '运动鞋' },
  { re: /跑鞋|running\s*shoe/i, cn: '跑鞋' }, { re: /靴子|boots?/i, cn: '靴子' },
  { re: /羽绒服|down\s*jacket|puffer/i, cn: '羽绒服' }, { re: /夹克|jacket/i, cn: '夹克' },
  { re: /卫衣|hoodie/i, cn: '卫衣' }, { re: /t恤|t[-\s]?shirt/i, cn: 'T恤' },
  { re: /包|bag|handbag/i, cn: '包' }, { re: /背包|backpack/i, cn: '背包' },
  { re: /皮带|belt/i, cn: '皮带' }, { re: /鞋|shoes?/i, cn: '鞋' },
];
const COLORS = [
  { re: /黑色|black/i, cn: '黑色' }, { re: /白色|white/i, cn: '白色' }, { re: /红色|red/i, cn: '红色' },
  { re: /蓝色|blue/i, cn: '蓝色' }, { re: /绿色|green/i, cn: '绿色' }, { re: /灰色|gr[ae]y/i, cn: '灰色' },
  { re: /棕色|brown/i, cn: '棕色' }, { re: /粉色|pink/i, cn: '粉色' },
];
export function extractKeywords(ocrText, caption) {
  const hay = `${String(ocrText || '')}\n${String(caption || '')}`;
  const brand = BRANDS.find(b => b.re.test(hay)) || null;
  const style = STYLES.find(s => s.re.test(hay)) || null;
  const color = COLORS.find(c => c.re.test(hay)) || null;
  const queries = [];
  const push = q => { const s = String(q || '').replace(/\s+/g, ' ').trim(); if (s && !queries.includes(s)) queries.push(s); };
  if (brand) {
    if (style && color) push(`${brand.cn} ${style.cn} ${color.cn}`);
    if (style) push(`${brand.cn} ${style.cn}`);
    if (color) push(`${brand.cn} ${color.cn}`);
    push(brand.cn);
  } else if (style) {
    if (color) push(`${style.cn} ${color.cn}`);
    push(style.cn);
  }
  return { brand: brand ? brand.en : '', brandCn: brand ? brand.cn : '', style: style ? style.cn : '', color: color ? color.cn : '', queries: queries.slice(0, 4) };
}

// ---- 列表页解析 ----
export function collectImageUrls(html) {
  const urls = [], seen = new Set();
  const push = u => {
    let s = String(u || '').trim();
    if (!s) return;
    if (s.startsWith('//')) s = `https:${s}`;
    else if (!/^https?:\/\//i.test(s)) { try { s = new URL(s, `${supplyBase()}/`).href; } catch { return; } }
    if (!/^https?:\/\//i.test(s) || seen.has(s) || /qlogo\.cn/i.test(s) || /usericon|avatar/i.test(s)) return;
    seen.add(s); urls.push(s);
  };
  const imgRe = /<img[^>]+(?:src|data-src|data-original)\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = imgRe.exec(html)) !== null) push(m[1]);
  const styleRe = /url\(\s*["']?(https?:[^)"']+)["']?\s*\)/gi;
  while ((m = styleRe.exec(html)) !== null) push(m[1]);
  return urls;
}
export function collectDetailUrls(html) {
  const s = String(html || ''), urls = [], seen = new Set();
  const hrefRe = /<a[^>]+href\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = hrefRe.exec(s)) !== null) {
    let href = String(m[1] || '').trim();
    if (!href || href.startsWith('#') || /^javascript:/i.test(href) || /^mailto:/i.test(href)) continue;
    if (!/(detail|goods|product)/i.test(href) || /screening|login|register|cart/i.test(href)) continue;
    if (href.startsWith('//')) href = `https:${href}`;
    else if (!/^https?:\/\//i.test(href)) { try { href = new URL(href, `${supplyBase()}/`).href; } catch { continue; } }
    if (!/^https?:\/\//i.test(href) || seen.has(href)) continue;
    seen.add(href); urls.push(href);
  }
  return urls;
}
const CHROME_LINE_RE = /共享货源|请搜索关键字|搜橱窗|搜描述|更多筛选|切换列表|上一页|下一页|粤ICP备|登录|注册|首页|我的|购物车|全部商品|第\s*\d+\s*页/;
const CHROME_EXACT = new Set(['全部', '鞋靴', '箱包', '服装', '手表', '配饰', '皮带', '美妆', '母婴', '电子数码', '百货']);
export function parseListingHtml(html) {
  const s = String(html || '');
  const images = collectImageUrls(s), detailUrls = collectDetailUrls(s);
  const text = s
    .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<(div|p|li|tr|h\d|section|article|br)[^>]*>/gi, '\n')
    .replace(/<\/(div|p|li|tr|h\d|section|article|span|a|td|dd|dt)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'");
  const lines = text.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).filter(l => !CHROME_LINE_RE.test(l) && !CHROME_EXACT.has(l));
  const items = [];
  let buf = [];
  const flush = () => {
    if (!buf.length) return;
    const priceIdx = buf.findIndex(l => /￥/.test(l));
    if (priceIdx < 0) { buf = []; return; }
    const priceMatch = buf[priceIdx].match(/￥\s*([\d,]+(?:\.\d+)?)/);
    const priceCny = priceMatch ? Number(priceMatch[1].replace(/,/g, '')) : null;
    if (!priceCny || priceCny <= 0) { buf = []; return; }
    const before = buf.slice(0, priceIdx);
    const shop = before.length ? before[before.length - 1] : '';
    let title = before.slice(0, -1).join(' ').trim() || before.join(' ').trim();
    if (!title) title = buf[priceIdx].replace(/￥.*$/, '').trim();
    if (title) items.push({ title: title.slice(0, 200), shop: String(shop || '').slice(0, 60), priceCny, imageUrl: '', detailUrl: '' });
    buf = [];
  };
  for (const line of lines) { buf.push(line); if (/￥\s*[\d,]+/.test(line)) flush(); }
  flush();
  items.forEach((item, i) => { if (images[i]) item.imageUrl = images[i]; });
  items.forEach((item, i) => { if (detailUrls[i]) item.detailUrl = detailUrls[i]; });
  return items;
}

// ---- 文字搜 ----
async function fetchHtml(url, fetchFn) {
  const fn = fetchFn || globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
  try {
    const res = await fn(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`货源站返回 HTTP ${res.status}`);
    return await res.text();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('货源站 15 秒没回应（超时），请稍后再试');
    throw new Error(`连不上货源站：${String(e.message || '').slice(0, 200)}`);
  } finally { clearTimeout(timer); }
}
function searchUrl(keyword, param) {
  return `${supplyBase()}/Screening?marketCode=gz&typeid=&${encodeURIComponent(param)}=${encodeURIComponent(keyword)}`;
}
async function probeSearchParam(fetchFn) {
  for (const param of PARAM_CANDIDATES) {
    try {
      const html = await fetchHtml(searchUrl(PROBE_KEYWORD, param), fetchFn);
      const items = parseListingHtml(html);
      if (items.length < 3) continue;
      const hit = items.filter(it => it.title.includes(PROBE_KEYWORD)).length;
      if (hit / items.length < 0.5) continue;
      const emptyHtml = await fetchHtml(searchUrl(PROBE_NONEXISTENT, param), fetchFn);
      if (parseListingHtml(emptyHtml).length > 1) continue;
      return param;
    } catch { /* 试下一个参数名 */ }
  }
  return '';
}
export async function searchSupply(query, fetchFn, cachedParam) {
  const q = String(query || '').trim();
  if (!q) return { ok: false, error: '没有关键词可搜' };
  // 调用方（quote.mjs）可把探测到的参数名存在画像里复用；不传时每次探测（测试用 mock 时无副作用）。
  let param = cachedParam || '';
  if (!param) param = await probeSearchParam(fetchFn);
  if (!param) return { ok: false, error: '货源站搜索参数没识别出来：试了常见的参数名，站里都没按关键词过滤结果。' };
  let html;
  try { html = await fetchHtml(searchUrl(q, param), fetchFn); } catch (e) { return { ok: false, error: String(e.message || '搜索失败') }; }
  const all = parseListingHtml(html);
  const tokens = q.split(/\s+/).filter(Boolean);
  const matched = all.filter(it => tokens.some(t => it.title.includes(t)));
  const items = (matched.length ? matched : all).slice(0, MAX_ITEMS);
  return { ok: true, query: q, items, detectedParam: param, searchedAt: new Date().toISOString() };
}
export async function searchSupplyQueries(queries, fetchFn) {
  let lastError = '';
  for (const q of queries || []) {
    const r = await searchSupply(q, fetchFn);
    if (r.ok && r.items.length) return r;
    if (!r.ok) lastError = r.error || lastError;
  }
  if (lastError) return { ok: false, error: lastError, query: (queries || []).join(' / ') };
  return { ok: true, query: (queries || []).join(' / '), items: [], detectedParam: '', searchedAt: new Date().toISOString() };
}

// ---- 以图搜图 ----
export function normalizeImageInput(image) {
  if (!image) return null;
  if (Buffer.isBuffer(image)) return image.length ? { buffer: image, mime: 'image/jpeg', filename: 'file' } : null;
  if (typeof image === 'string') {
    const m = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(image.trim());
    if (!m || !m[2]) return null;
    try { const buffer = Buffer.from(m[3], 'base64'); return buffer.length ? { buffer, mime: m[1] || 'image/jpeg', filename: 'file' } : null; } catch { return null; }
  }
  if (typeof image === 'object' && Buffer.isBuffer(image.buffer) && image.buffer.length) {
    return { buffer: image.buffer, mime: image.mimeType || image.mime || 'image/jpeg', filename: image.filename || 'file' };
  }
  return null;
}
function normalizeAliyunItem(p) {
  const picList = (p && p.pics && Array.isArray(p.pics.picList)) ? p.pics.picList.map(u => String(u || '')).filter(Boolean) : [];
  return {
    title: String((p && p.title) || '').slice(0, 200), shop: String((p && p.address) || '').slice(0, 60),
    priceCny: Number(p && p.price) || 0, imageUrl: picList[0] || '', images: picList,
    detailUrl: '', description: String((p && p.description) || '').slice(0, 500),
    code: String((p && p.code) || ''), source: 'image',
  };
}
async function imgSearchFetch(url, opts, fetchFn) {
  const fn = fetchFn || globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), IMG_SEARCH_TIMEOUT_MS);
  try {
    const res = await fn(url, { ...(opts || {}), signal: controller.signal });
    if (res && res.ok === false) throw new Error(`货源站图搜返回 HTTP ${res.status}`);
    return await res.text();
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('货源站图搜 60 秒没回应（超时）');
    throw e;
  } finally { clearTimeout(timer); }
}
export async function searchSupplyByImage(image, fetchFn) {
  const img = normalizeImageInput(image);
  if (!img) return { ok: false, method: 'image', error: '没有可搜的客户图', items: [] };
  const base = imgSearchBase();
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
    Referer: 'https://shop.gxhy1688.com/Screening?marketCode=gz',
  };
  let ids;
  try {
    const fd = new FormData();
    fd.append('file', new Blob([img.buffer], { type: img.mime }), img.filename);
    const raw = await imgSearchFetch(`${base}/searchByAliyun/search?index=0&uid=`, { method: 'POST', body: fd, headers }, fetchFn);
    let step1;
    try { step1 = wxtDecrypt(raw); } catch { return { ok: false, method: 'image', error: '图搜第 1 步响应解密失败', items: [] }; }
    if (step1 && step1.success === false) return { ok: false, method: 'image', error: `图搜第 1 步被站里拒绝：${String(step1.msg || '').slice(0, 100)}`, items: [] };
    if (!step1 || !Array.isArray(step1.data)) return { ok: false, method: 'image', error: '图搜第 1 步没返回商品 ID 数组', items: [] };
    ids = step1.data;
  } catch (e) {
    return { ok: false, method: 'image', error: `图搜第 1 步失败：${String((e && e.message) || e).slice(0, 160)}`, items: [] };
  }
  if (!ids.length) return { ok: true, method: 'image', items: [], total: 0 };
  let list;
  try {
    const raw = await imgSearchFetch(`${base}/searchByAliyun/searchAliyunPicWithMarketByClient`, {
      method: 'POST', body: wxtEncrypt({ imageList: ids }),
      headers: { ...headers, 'Content-Type': 'application/wxt;charset=UTF-8' },
    }, fetchFn);
    let step2;
    try { step2 = wxtDecrypt(raw); } catch { return { ok: false, method: 'image', error: '图搜第 2 步响应解密失败', items: [] }; }
    if (step2 && step2.success === false) return { ok: false, method: 'image', error: `图搜第 2 步被站里拒绝：${String(step2.msg || '').slice(0, 100)}`, items: [] };
    list = step2 ? step2.data : null;
    if (typeof list === 'string') { try { list = JSON.parse(list); } catch { list = null; } }
    if (!Array.isArray(list)) return { ok: false, method: 'image', error: '图搜第 2 步没返回商品数组', items: [] };
  } catch (e) {
    return { ok: false, method: 'image', error: `图搜第 2 步失败：${String((e && e.message) || e).slice(0, 160)}`, items: [] };
  }
  const items = list.map(normalizeAliyunItem);
  return { ok: true, method: 'image', items, total: items.length };
}
// 同款价格区间：从图搜全部候选里算（只留 3 件的 lastItems 算不出区间）。
export function priceRangeForItems(items) {
  const priced = (Array.isArray(items) ? items : []).filter(it => it && Number.isFinite(Number(it.priceCny)) && Number(it.priceCny) > 0);
  if (!priced.length) return null;
  const prices = [...new Set(priced.map(it => Number(it.priceCny)))].sort((a, b) => a - b);
  return { lowCny: prices[0], highCny: prices[prices.length - 1], count: priced.length, prices };
}
