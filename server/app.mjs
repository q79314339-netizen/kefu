import { validateUpload } from './upload.mjs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createStore } from './store.mjs';
import { isMaskedPhone, maskFallbackName, publicContact, publicConversation, publicMessage } from './privacy.mjs';
import { createAIService } from './ai.mjs';
import { createAIController } from './ai-controller.mjs';
import { getPricingSettings, savePricingSettings } from './pricing.mjs';
import { createQuoteEngine } from './quote.mjs';
import { createMediaCache, mediaTypes, streamMedia } from './media.mjs';
import { isPendingContent } from './message-types.mjs';
import { createTranslationService, normalizeTranslationLanguage } from './translation.mjs';
import { createGoogleTranslationService } from './google-translation.mjs';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const text = (value, name, max = 200, { required = false, trim = true } = {}) => { if (value === undefined && !required) return undefined; if (typeof value !== 'string') fail(422, `${name}必须是文本`); const result = trim ? value.trim() : value; if ((required && !result) || result.length > max) fail(422, `${name}${required ? '不能为空，且' : ''}不能超过 ${max} 个字符`); return result; };
const phone = value => { if (typeof value === 'string' && value.includes('*')) fail(422, '已脱敏号码不能保存，请保留原号码或输入完整的新号码'); const result = text(value, '电话号码', 50, { required: true }).replace(/[\s()+.-]/g, ''); if (!/^\d{6,20}$/.test(result)) fail(422, '请输入包含国家区号的电话号码，例如 8613812345678'); return result; };
const email = value => { const result = text(value, '邮箱', 254, { required: true }).toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result)) fail(422, '请输入有效邮箱'); return result; };
const password = value => { const result = text(value, '密码', 200, { required: true, trim: false }); if (result.length < 8) fail(422, '密码至少需要 8 个字符'); return result; };
const tags = value => { if (!Array.isArray(value) || value.length > 20) fail(422, '标签必须是最多 20 项的数组'); return [...new Set(value.map(item => text(item, '标签', 32, { required: true })))]; };
const parseCookie = header => { try { return decodeURIComponent((header || '').split(';').find(item => item.trim().startsWith('hq_session='))?.trim().slice(11) || ''); } catch { return ''; } };
const cookie = (token, secure = false) => `hq_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${token ? 604800 : 0}${secure ? '; Secure' : ''}`;
const safeCell = value => { const string = String(value ?? ''); return `"${(/^[\s]*[=+@\-\t\r]/.test(string) ? `'${string}` : string).replace(/"/g, '""')}"`; };
const timestamp = value => new Date(Number.isFinite(value) ? value : Date.now()).toISOString();

export function createApplication({ dataDir, channel, publicDir, allowedHosts = ['localhost', '127.0.0.1', '[::1]'], appOrigin, aiService, aiFetch, aiDebounceMs = 800, fallbackTranslator, googleFetch }) {
  const canonicalOrigin = appOrigin ? new URL(appOrigin).origin : null;
  if (canonicalOrigin && !['http:', 'https:'].includes(new URL(canonicalOrigin).protocol)) throw new Error('APP_ORIGIN must use http or https');
  const secureCookie = canonicalOrigin?.startsWith('https:') || false;
  const store = createStore(dataDir);
  const mediaCache = createMediaCache({ dataDir, download: message => channel.downloadMedia(message.external_id, message.chat_id) });
  const localMediaCache = createMediaCache({ dataDir, download: async () => { throw new Error('Local upload unavailable'); } });
  const cacheLocalUpload = async (message, attachment) => {
    await createMediaCache({ dataDir, download: async () => attachment }).get({ external_id: `local:${message.id}`, type: attachment.type });
    store.setSetting(`uploadMessage:${message.id}`, true);
    if (typeof attachment.caption === 'string') store.setSetting(`uploadCaption:${message.id}`, attachment.caption);
  };
  const messageResponse = value => {
    const safe = publicMessage(value);
    if (!value || value.direction !== 'out' || !['image', 'video'].includes(value.type)) return safe;
    const hasLocalMedia = store.getSetting(`uploadMessage:${value.id}`) === true;
    const canRetryUpload = value.status === 'failed' && !value.externalId && hasLocalMedia;
    return { ...safe, hasLocalMedia, canRetryUpload, ...(canRetryUpload ? { confirmationRequired: store.getSetting(`uploadRetry:${value.id}`) !== true } : {}) };
  };
  const ai = aiService || createAIService({ store, dataDir, fetchImpl: aiFetch || globalThis.fetch });
  const googleTranslation = createGoogleTranslationService({ dataDir, fetchImpl: googleFetch });
  const translations = createTranslationService({ fallbackTranslator, googleService: googleTranslation });
  const translating = new Set(), detectedLanguages = new Map(), messageTranslations = new Map();
  let translationRevision = 0;
  const invalidateTranslations = () => { translationRevision++; detectedLanguages.clear(); messageTranslations.clear(); };
  const languagePreference = id => store.getSetting(`replyLanguage:${id}`, 'auto');
  const normalizePreference = value => ['auto', 'original'].includes(value) ? value : normalizeTranslationLanguage(value);
  const remember = (cache, key, value, max) => {
    cache.delete(key);
    cache.set(key, value);
    if (cache.size > max) cache.delete(cache.keys().next().value);
  };
  async function getLanguage(id) {
    const preference = languagePreference(id);
    if (preference !== 'auto') return { preference, detectedLanguage: null, targetLanguage: preference === 'original' ? null : preference };
    const samples = store.recentIncomingText(id).filter(message => !isPendingContent(message) && /\p{L}/u.test(message.body)).map(message => message.body.slice(0, 360));
    const signature = JSON.stringify(samples);
    let record = detectedLanguages.get(id);
    if (record?.signature !== signature) {
      const meaningful = samples.filter(sample => (sample.replace(/https?:\/\/\S+/g, '').match(/\p{L}/gu) || []).length >= 14);
      const ordered = [...new Set([...meaningful, ...samples])].slice(0, 8);
      const promise = (async () => {
        for (const sample of ordered) {
          const code = await translations.detectLanguage({ text: sample, allowCloud: false });
          if (code) return code;
        }
        return meaningful.length ? translations.detectLanguage({ text: meaningful[0] }) : null;
      })().catch(() => null);
      record = { signature, promise };
      remember(detectedLanguages, id, record, 192);
    }
    const detectedLanguage = await record.promise;
    const current = languagePreference(id);
    return { preference: current, detectedLanguage, targetLanguage: current === 'auto' ? detectedLanguage : current === 'original' ? null : current };
  }
  const streams = new Set(), throttles = new Map(), autoCooldown = new Map();
  let closed = false, syncTask = null, syncWarning = '', readyAccount = null, readyRevision = 0;
  const rawStatus = () => channel?.getStatus?.() || { state: 'disconnected' };
  const channelStatus = () => {
    const status = { ...rawStatus() }, boundAccountId = store.getSetting('boundAccountId');
    const mismatch = !!(boundAccountId && status.accountId && boundAccountId !== status.accountId);
    return { ...status, ...(syncWarning ? { syncError: syncWarning } : {}), accountMismatch: mismatch, ...(mismatch ? { error: '当前 WhatsApp 号码与数据库绑定号码不同。请重新连接原号码，避免向旧联系人误发消息。' } : {}) };
  };
  const checkAccount = () => { const status = channelStatus(); if (status.accountMismatch) fail(409, status.error); return status; };
  const bindAccount = status => { if (status?.state === 'ready' && status.accountId && !store.getSetting('boundAccountId')) store.setSetting('boundAccountId', status.accountId); };
  bindAccount(rawStatus());
  const broadcast = (type = 'update', data) => {
    for (const stream of streams) {
      if (!store.session(stream.token)) { stream.response.end(); streams.delete(stream); continue; }
      stream.response.write(`data: ${JSON.stringify({ type, ...(data === undefined ? {} : { data }) })}\n\n`);
    }
  };
  const syncChannel = () => {
    // Automatic import and a simultaneous manual request share the same work.
    if (syncTask) return syncTask;
    const status = checkAccount();
    if (status.state !== 'ready') fail(409, 'WhatsApp 尚未连接，请先扫码登录');
    if (typeof channel?.sync !== 'function') fail(503, 'WhatsApp 通道暂不可用');
    syncWarning = '';
    let task;
    task = Promise.resolve().then(() => {
      if (closed) return;
      checkAccount();
      return channel.sync();
    }).then(result => {
      if (!closed) broadcast('channel', channelStatus());
      return result;
    }).catch(() => {
      // Adapter failures can contain profile paths or browser internals. Expose
      // a fixed user-facing message while retaining previously imported data.
      const message = '客户会话同步失败，请在渠道连接中重试。';
      if (!closed) { syncWarning = message; broadcast('channel', channelStatus()); }
      throw Object.assign(new Error(message), { status: 502, publicMessage: message });
    }).finally(() => { if (syncTask === task) syncTask = null; });
    syncTask = task;
    return task;
  };
  const sendConfirmations = new Map(), sendRequests = new Map();
  const confirmedSend = message => !!message?.externalId && ['sent', 'delivered', 'read'].includes(message.status);
  const notifySend = message => { if (confirmedSend(message)) sendConfirmations.get(message.id)?.(message); };
  const sendMessage = async (conv, body, user, clientId, { shouldSend, attachment, confirmRetry = false, translation } = {}) => {
    let retryMessage = null;
    if (clientId) {
      const existing = store.messageByClientId(clientId);
      if (existing) {
        if (existing.conversationId !== conv.id || existing.direction !== 'out' || existing.body !== body || existing.originalText !== translation?.originalText || (attachment && store.getSetting(`upload:${clientId}`)!==attachment.hash)) fail(409, '此请求编号已用于不同消息');
        if (confirmedSend(existing) || existing.status === 'demo') return existing;
        if (sendRequests.has(clientId)) return sendRequests.get(clientId);
        if (attachment && existing.status === 'failed' && !existing.externalId) {
          if (store.getSetting(`uploadRetry:${existing.id}`) === true || confirmRetry === true) retryMessage = existing;
          else throw Object.assign(new Error('此附件发送结果尚未确认，请先核对手机 WhatsApp，再选择确认重发'), { status: 409, messageData: existing, confirmationRequired: true });
        } else throw Object.assign(new Error(existing.status === 'failed' ? '此消息之前发送失败，请检查消息状态后再重试' : '此消息仍待设备确认，请刷新状态后再重试，避免重复发送'), { status: existing.status === 'failed' ? 502 : 409, messageData: existing });
      }
    }
    if (!conv.isDemo && checkAccount().state !== 'ready') fail(409, 'WhatsApp 尚未连接，请先扫码登录');
    if(attachment&&clientId)store.setSetting(`upload:${clientId}`,attachment.hash);
    const pending = retryMessage ? store.updateMessage(retryMessage.id, { status: 'pending' }) : store.addMessage(conv.id, { body, type:attachment?.type||'chat', direction: 'out', status: conv.isDemo ? 'demo' : 'pending', authorName: user.name, clientId, ...translation }).message;
    if (attachment) store.setSetting(`uploadRetry:${pending.id}`, false);
    else broadcast();
    if (conv.isDemo) return pending;
    let confirm;
    const confirmation = new Promise(resolve => { confirm = resolve; });
    sendConfirmations.set(pending.id, confirm);
    const transport = Promise.resolve().then(async () => {
      let enteredChannel = false;
      try {
        if (attachment) { await cacheLocalUpload(pending, attachment); broadcast(); }
        enteredChannel = true;
        if (shouldSend && !shouldSend()) throw Object.assign(new Error('AI 回复已取消'), { code: 'SEND_CANCELLED' });
        const result = await channel.sendText(store.conversationRaw(conv.id).chat_id, body, { shouldSend, attachment, onPrepared: identity => {
          if (closed) throw new Error('Application closed');
          checkAccount();
          if (typeof identity?.externalId !== 'string' || !identity.externalId) throw new Error('Missing prepared message identity');
          store.updateMessage(pending.id, { externalId: identity.externalId, status: 'pending' });
          broadcast();
        } });
        if (closed) return pending;
        if (!result?.externalId) throw new Error('Missing WhatsApp message identifier');
        const ack = result.ack ?? 1;
        const status = ack < 0 ? 'failed' : ack >= 3 ? 'read' : ack >= 2 ? 'delivered' : ack >= 1 ? 'sent' : 'pending';
        const message = store.updateMessage(pending.id, { externalId: result.externalId, status, createdAt: timestamp(result.timestamp) });
        broadcast();
        if (message.status === 'failed') throw Object.assign(new Error('WhatsApp 未能发送消息'), { savedMessage: message });
        return message;
      } catch (error) {
        if (closed) throw Object.assign(new Error('服务已关闭，请重新打开后检查消息状态'), { status: 503 });
        const current = store.message(pending.id);
        const safeToRetry = !!attachment && !current?.externalId && (error.safeToRetry === true || !enteredChannel);
        if (attachment) store.setSetting(`uploadRetry:${pending.id}`, safeToRetry);
        // A server/device acknowledgement is stronger evidence than a browser
        // transport or serialization failure occurring after that acknowledgement.
        if (confirmedSend(current)) return current;
        // An external ID with ACK=0 is still awaiting confirmation. Preserve it
        // so a later acknowledgement updates this row; do not report it as sent.
        const message = error.savedMessage || (current?.externalId ? current : store.updateMessage(pending.id, { status: 'failed' }));
        broadcast();
        throw Object.assign(new Error(safeToRetry ? '附件尚未发出，请重试发送' : '消息发送未获确认，请检查 WhatsApp 消息状态后重试'), { status: 502, messageData: message, safeToRetry, confirmationRequired: !!attachment && !message.externalId && !safeToRetry });
      }
    });
    const completion = Promise.race([transport, confirmation]);
    if (clientId) sendRequests.set(clientId, completion);
    try {
      const completed = await completion;
      const latest = closed ? null : store.message(pending.id);
      if (latest?.status === 'failed') throw Object.assign(new Error('消息发送失败，请检查 WhatsApp 消息状态后重试'), { status: 502, messageData: latest });
      return latest || completed;
    }
    finally { sendConfirmations.delete(pending.id); if (clientId && sendRequests.get(clientId) === completion) sendRequests.delete(clientId); }
  };
  const quoteEngine = createQuoteEngine({ store, fetchImpl: aiFetch || globalThis.fetch, downloadMedia: async (externalId, chatId) => channel.downloadMedia(externalId, chatId) });
  const aiControl = createAIController({ store, service: ai, send: sendMessage, broadcast, debounceMs: aiDebounceMs, quoteEngine, isReady: () => !closed && channelStatus().state === 'ready' && !channelStatus().accountMismatch, accountKey: () => rawStatus().accountId || '' });
  const translatedSends = new Map(), preparingSends = new Set();
  async function sendTranslatedReply(conv, originalText, user, clientId, explicitTarget, signal, authorized) {
    const existing = store.messageByClientId(clientId);
    if (existing) {
      if (existing.conversationId !== conv.id || existing.direction !== 'out' || existing.originalText !== originalText || (explicitTarget && existing.translationLanguage !== explicitTarget)) fail(409, '此请求编号已用于不同消息');
      return sendMessage(conv, existing.body, user, clientId, { translation: { originalText, translationLanguage: existing.translationLanguage } });
    }
    const inFlight = translatedSends.get(clientId);
    if (inFlight) {
      if (inFlight.id !== conv.id || inFlight.originalText !== originalText || inFlight.target !== explicitTarget) fail(409, '此请求编号已用于不同消息');
      return inFlight.task;
    }
    if (!conv.isDemo && checkAccount().state !== 'ready') fail(409, 'WhatsApp 尚未连接，请先扫码登录');
    if (translating.size + preparingSends.size >= 6 || preparingSends.size >= 2) fail(429, '正在处理其他翻译，请稍后重试');
    preparingSends.add(clientId);
    const revision = translationRevision;
    const task = (async () => {
      const needsLanguage = /\p{L}/u.test(originalText);
      const language = explicitTarget ? { preference: explicitTarget, targetLanguage: explicitTarget } : needsLanguage ? await getLanguage(conv.id) : { preference: 'original', targetLanguage: null };
      if (!language.targetLanguage && language.preference !== 'original') fail(409, '暂时无法确定客户语言，请在会话顶部选择客户语言或「发送原文」。');
      let deliveryText = originalText;
      if (language.targetLanguage && needsLanguage) {
        const result = await translations.translate({ text: originalText, targetLanguage: language.targetLanguage, signal });
        deliveryText = text(result.translation, '译文', 10000, { required: true });
      }
      if (signal.aborted) fail(409, '本次发送已取消，草稿可重新提交。');
      if (!authorized()) fail(401, '请先登录');
      if (revision !== translationRevision) fail(409, '翻译服务已切换，请重新提交草稿。');
      if (!conv.isDemo && ai.isEnabled()) aiControl.setMode(conv.id, 'human');
      preparingSends.delete(clientId);
      return sendMessage(conv, deliveryText, user, clientId, { translation: { originalText, translationLanguage: language.targetLanguage } });
    })();
    translatedSends.set(clientId, { id: conv.id, originalText, target: explicitTarget, task });
    try { return await task; }
    finally { preparingSends.delete(clientId); translatedSends.delete(clientId); }
  }
  const aiSummary = () => ({ enabled: ai.isEnabled(), configured: ai.isConfigured() });
  const conversationView = value => value && ({ ...publicConversation(value), ai: aiControl.getState(value.id) });
  const aiPreviews = new Map();
  const onConversation = event => {
    try {
      if (closed || channelStatus().accountMismatch || !event || typeof event.chatId !== 'string' || !event.chatId || event.isGroup || /@g\.us$|@broadcast$/.test(event.chatId)) return;
      // Genuine chat metadata can exist even when WhatsApp has no locally
      // available message history. It never represents an unread message.
      store.ensureConversation({ chatId: event.chatId, phone: typeof event.phone === 'string' ? event.phone : '', name: typeof event.name === 'string' ? event.name : '', createdAt: timestamp(event.timestamp) });
      broadcast();
    } catch { /* An unavailable chat must not abort import of other chats. */ }
  };
  const onMessage = async event => {
    try {
      if (closed || channelStatus().accountMismatch) return;
      const result = store.ingest(event);
      if (!result) return;
      notifySend(result.message);
      if (result.inserted || result.changed) broadcast();
      if (!result.inserted && !result.becameReadable) return;
      aiControl.onOutgoing(event, result);
      aiControl.onIncoming(event, result.becameReadable ? { ...result, inserted: true } : result);
      // AI and keyword automation never compete for the same incoming message.
      if (ai.isEnabled()) return;
      const automation = store.automation();
      if (!automation.enabled || event.direction !== 'in' || event.isHistorical || event.isGroup || event.type !== 'chat' || !event.body || !automation.reply || !automation.keywords.some(keyword => event.body.toLowerCase().includes(keyword.toLowerCase()))) return;
      const lastReply = autoCooldown.get(event.chatId) || store.getSetting(`autoCooldown:${event.chatId}`, 0);
      if (Date.now() - lastReply < automation.cooldownSeconds * 1000) return;
      const now = Date.now(); autoCooldown.set(event.chatId, now); store.setSetting(`autoCooldown:${event.chatId}`, now);
      await sendMessage(store.conversation(result.conversationId), automation.reply, { name: '自动回复' }, `auto:${event.externalId}`);
    } catch { /* Failed sends are persisted; device events never crash the HTTP process. */ }
  };
  const onAck = event => { if (closed || channelStatus().accountMismatch) return; const message = store.acknowledge(event); if (message) { notifySend(message); broadcast(); } };
  const onStatus = status => {
    if (closed) return;
    if (status?.state !== 'ready') aiControl.reset();
    bindAccount(status);
    const key = status?.state === 'ready' ? String(status.accountId || 'ready') : null;
    const newlyReady = key !== null && key !== readyAccount;
    if (key !== readyAccount) readyRevision++;
    readyAccount = key; // Set before sync can emit ready/progress status events.
    broadcast('channel', channelStatus());
    if (newlyReady) {
      try {
        checkAccount();
        const revision = readyRevision;
        const start = () => { if (!closed && revision === readyRevision && rawStatus().state === 'ready') { try { checkAccount(); void syncChannel().catch(() => {}); } catch {} } };
        // A reconnect may finish before the previous connection's import has
        // unwound. Wait for it, then import exactly once for the new connection.
        if (syncTask) void syncTask.catch(() => {}).then(start); else start();
      }
      catch { /* Account mismatches stay quarantined, including history import. */ }
    }
  };
  channel?.on?.('conversation', onConversation); channel?.on?.('message', onMessage); channel?.on?.('ack', onAck); channel?.on?.('status', onStatus);
  // Already-connected adapters can be supplied by a host. Defer until message
  // handlers are installed so their historical message events are persisted.
  queueMicrotask(() => { if (!closed && rawStatus().state === 'ready') onStatus(rawStatus()); });
  const heartbeat = setInterval(() => { if (closed) return; for (const stream of streams) { if (!store.session(stream.token)) { stream.response.end(); streams.delete(stream); } else stream.response.write(': heartbeat\n\n'); } for (const [key, value] of throttles) if (value.reset < Date.now()) throttles.delete(key); }, 15000);
  heartbeat.unref();
  const server = createServer({ maxHeaderSize: 16384, requestTimeout: 30000, headersTimeout: 15000 }, async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    const respond = (status, body) => { if (response.writableEnded) return; response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); response.end(JSON.stringify(body)); };
    try {
      const authority = new URL(`http://${request.headers.host || 'invalid'}`);
      if (!allowedHosts.includes(authority.hostname.toLowerCase())) fail(403, '此服务仅允许本机访问');
      const url = new URL(request.url, authority), path = url.pathname;
      const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
      if (mutation && request.headers.origin && request.headers.origin !== (canonicalOrigin || authority.origin)) fail(403, '请求来源不匹配，请从本机应用页面操作');
      if (path.startsWith('/api/')) {
        const token = parseCookie(request.headers.cookie), user = store.session(token);
        const publicRoute = ['/api/me', '/api/login', '/api/setup', '/api/health'].includes(path);
        if (!publicRoute && !user) fail(401, '请先登录');
        const admin = () => { if (user?.role !== 'admin') fail(403, '只有管理员可以执行此操作'); };
        const body = async () => {
          const type = request.headers['content-type'] || '';
          if (!type.toLowerCase().startsWith('application/json')) fail(415, '请使用 application/json');
          const chunks = []; let length = 0; const maximumBody = path === '/api/ai/settings' ? 131072 : /\/attachments$/.test(path) ? 24 * 1024 * 1024 : 65536;
          await new Promise((resolve, reject) => {
            let overflow = false;
            const onData = chunk => { length += chunk.length; if (length > maximumBody) { if (!overflow) { overflow = true; reject(Object.assign(new Error(`请求内容不能超过 ${maximumBody / 1024} KB`), { status: 413 })); } return; } if (!overflow) chunks.push(chunk); };
            request.on('data', onData);
            request.once('end', resolve);
            request.once('error', reject);
            request.once('aborted', () => reject(Object.assign(new Error('请求已中断'), { status: 400 })));
          });
          const buffer = Buffer.concat(chunks).toString('utf8');
          let result; try { result = JSON.parse(buffer || '{}'); } catch { fail(400, 'JSON 格式无效'); }
          if (!result || Array.isArray(result) || typeof result !== 'object') fail(422, '请求必须是 JSON 对象');
          return result;
        };
        const only = method => { if (request.method !== method) fail(405, '不支持此请求方法'); };
        const checkThrottle = () => { const key = request.socket.remoteAddress || 'local'; const record = throttles.get(key); if (record && record.reset > Date.now() && record.attempts >= 8) { response.setHeader('Retry-After', Math.ceil((record.reset - Date.now()) / 1000)); fail(429, '登录尝试过多，请稍后再试'); } return key; };
        if (path === '/api/health') { only('GET'); respond(200, { ok: true, service: 'haiqiao-crm' }); return; }
        if (path === '/api/me') { only('GET'); respond(200, { setupRequired: store.setupRequired(), ...(user ? { user } : {}) }); return; }
        const mediaMatch = path.match(/^\/api\/messages\/([a-f0-9-]{36})\/media$/i);
        if (mediaMatch) {
          if (!['GET', 'HEAD'].includes(request.method)) fail(405, '不支持此请求方法');
          const message = store.mediaMessage(mediaMatch[1]);
          const localUpload = message && store.getSetting(`uploadMessage:${message.id}`) === true;
          if (!message || message.is_demo || (!message.external_id && !localUpload) || message.direction === 'note' || !mediaTypes.has(message.type)) fail(404, '此消息没有可预览的照片或视频');
          checkAccount();
          const file = localUpload ? await localMediaCache.get({ external_id: `local:${message.id}`, type: message.type }) : await mediaCache.get(message);
          if (closed || !store.session(token)) fail(401, '请先登录');
          checkAccount();
          if (url.searchParams.get('info') === '1') { respond(200, { mime: file.mime, size: file.size }); return; }
          streamMedia(request, response, file); return;
        }
        const retryUploadMatch = path.match(/^\/api\/messages\/([a-f0-9-]{36})\/retry$/i);
        if (retryUploadMatch) {
          only('POST'); const input = await body();
          if (input.confirmRetry !== undefined && typeof input.confirmRetry !== 'boolean') fail(422, 'confirmRetry 必须为布尔值');
          const raw = store.db.prepare('SELECT m.*,c.is_demo FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE m.id=?').get(retryUploadMatch[1]);
          if (!raw || raw.is_demo || raw.direction !== 'out' || !raw.client_id || !['image','video'].includes(raw.type) || !store.getSetting(`uploadMessage:${raw.id}`)) fail(404, '此消息没有可重试的本地附件');
          const conv = store.conversation(raw.conversation_id); checkAccount();
          const file = await localMediaCache.get({ external_id: `local:${raw.id}`, type: raw.type });
          const attachment = validateUpload({ data: (await readFile(file.file)).toString('base64') });
          const caption = store.getSetting(`uploadCaption:${raw.id}`, ['[图片]','[视频]'].includes(raw.body) ? '' : raw.body);
          if (ai.isEnabled()) aiControl.setMode(conv.id, 'human');
          const message = await sendMessage(conv, raw.body, user, raw.client_id, { attachment: { ...attachment, caption }, confirmRetry: input.confirmRetry === true });
          respond(201, messageResponse(message)); return;
        }
        if (path === '/api/setup' || path === '/api/login') {
          only('POST'); const throttleKey = checkThrottle(), input = await body();
          let authenticated;
          if (path === '/api/setup') authenticated = store.setup({ name: text(input.name, '姓名', 80, { required: true }), email: email(input.email), password: password(input.password), workspaceName: text(input.workspaceName, '工作空间名称', 80, { required: true }) });
          else {
            const loginEmail = email(input.email), loginPassword = text(input.password, '密码', 200, { required: true, trim: false });
            authenticated = store.verifyUser(loginEmail, loginPassword);
            if (!authenticated) { const old = throttles.get(throttleKey); throttles.set(throttleKey, { attempts: old?.reset > Date.now() ? old.attempts + 1 : 1, reset: old?.reset > Date.now() ? old.reset : Date.now() + 15 * 60000 }); fail(401, '邮箱或密码不正确'); }
          }
          throttles.delete(throttleKey); if (token) store.deleteSession(token);
          response.setHeader('Set-Cookie', cookie(store.createSession(authenticated.id), secureCookie)); respond(200, { user: authenticated }); return;
        }
        if (path === '/api/logout') { only('POST'); store.deleteSession(token); for (const stream of streams) if (stream.token === token) { stream.response.end(); streams.delete(stream); } response.setHeader('Set-Cookie', cookie('', secureCookie)); respond(200, { ok: true }); return; }
        if (path === '/api/bootstrap') { only('GET'); respond(200, { user, settings: { workspaceName: store.getSetting('workspaceName', '海桥客服') }, team: store.team(), quickReplies: store.quickReplies(), automation: store.automation(), channel: channelStatus(), ai: aiSummary(), translation: translations.getStatus() }); return; }
        if (path === '/api/events') {
          only('GET'); response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', Connection: 'keep-alive' }); response.write('retry: 2000\n\n');
          const stream = { token, response }; streams.add(stream); response.write(`data: ${JSON.stringify({ type: 'channel', data: channelStatus() })}\n\n`); request.on('close', () => streams.delete(stream)); return;
        }
        if (path === '/api/conversations') {
          if (request.method === 'GET') { const filter = url.searchParams.get('filter') || 'all'; if (!['all', 'unread', 'mine', 'unassigned', 'resolved'].includes(filter)) fail(422, '会话筛选无效'); respond(200, store.conversations({ filter, query: (url.searchParams.get('q') || '').slice(0, 200), userId: user.id }).map(conversationView)); return; }
          only('POST'); const input = await body(), number = phone(input.phone); const conv = store.ensureConversation({ chatId: `${number}@c.us`, phone: number, name: text(input.name, '姓名', 80) || number }); broadcast(); respond(201, conversationView(conv)); return;
        }
        const languageMatch = path.match(/^\/api\/conversations\/([^/]+)\/language$/);
        if (languageMatch) {
          const conv = store.conversation(languageMatch[1]);
          if (!conv) fail(404, '会话不存在');
          if (request.method !== 'GET') {
            only('PUT');
            const input = await body();
            const preference = normalizePreference(input.preference);
            store.setSetting(`replyLanguage:${conv.id}`, preference);
          }
          const result = await getLanguage(conv.id);
          if (closed || !store.session(token)) fail(401, '请先登录');
          respond(200, result); return;
        }
        const messagesMatch = path.match(/^\/api\/conversations\/([^/]+)\/messages$/);
        if (messagesMatch) {
          const conv = store.conversation(messagesMatch[1]); if (!conv) fail(404, '会话不存在');
          if (request.method === 'GET') { respond(200, store.messages(conv.id).map(messageResponse)); return; }
          only('POST'); const input = await body(), content = text(input.body, '消息', 10000, { required: true });
          if (input.note !== undefined && typeof input.note !== 'boolean') fail(422, 'note 必须为布尔值');
          if (input.translateReply !== undefined && typeof input.translateReply !== 'boolean') fail(422, 'translateReply 必须为布尔值');
          const clientId = input.clientId === undefined ? null : text(input.clientId, '请求编号', 150, { required: true });
          if ((!input.translateReply || input.note) && translatedSends.has(clientId)) fail(409, '此请求正在翻译发送中，请稍后查看消息状态');
          let message;
          if (input.note) {
            if (clientId) { const existing = store.messageByClientId(clientId); if (existing && (existing.conversationId !== conv.id || existing.direction !== 'note' || existing.body !== content)) fail(409, '此请求编号已用于不同消息'); }
            message = store.addMessage(conv.id, { body: content, direction: 'note', status: conv.isDemo ? 'demo' : 'saved', authorName: user.name, clientId }).message; broadcast();
          } else if (input.translateReply) {
            if (!clientId) fail(422, '自动翻译发送需要请求编号');
            const explicitTarget = input.targetLanguage === undefined ? null : normalizeTranslationLanguage(input.targetLanguage);
            const controller = new AbortController();
            const cancel = () => controller.abort();
            response.once('close', cancel);
            try { message = await sendTranslatedReply(conv, content, user, clientId, explicitTarget, controller.signal, () => !closed && !!store.session(token)); }
            finally { response.off('close', cancel); }
          } else {
            if (!conv.isDemo && ai.isEnabled()) aiControl.setMode(conv.id, 'human');
            message = await sendMessage(conv, content, user, clientId);
          }
          respond(201, messageResponse(message)); return;
        }
        const attachmentMatch=path.match(/^\/api\/conversations\/([^/]+)\/attachments$/);
        if(attachmentMatch){
          only('POST');const conv=store.conversation(attachmentMatch[1]);if(!conv)fail(404,'会话不存在');if(conv.isDemo)fail(422,'请在真实客户会话中发送附件');
          checkAccount();const input=await body(),attachment=validateUpload(input);const clientId=text(input.clientId,'请求编号',36,{required:true});if(!/^[a-f0-9-]{36}$/i.test(clientId))fail(422,'请求编号无效');
          const caption=text(input.caption||'','说明',10000)||'',content=caption||(attachment.type==='image'?'[图片]':'[视频]');
          if(input.confirmRetry!==undefined&&typeof input.confirmRetry!=='boolean')fail(422,'confirmRetry 必须为布尔值');
          const existing=store.messageByClientId(clientId);
          if(existing){
            if(existing.conversationId!==conv.id||existing.direction!=='out'||existing.body!==content||store.getSetting(`upload:${clientId}`)!==attachment.hash)fail(409,'此请求编号已用于不同消息');
            await cacheLocalUpload(existing,{...attachment,caption});
          }
          if(ai.isEnabled())aiControl.setMode(conv.id,'human');
          const message=await sendMessage(conv,content,user,clientId,{attachment:{...attachment,caption},confirmRetry:input.confirmRetry===true});
          if(message.externalId)await createMediaCache({dataDir,download:async()=>attachment}).get({external_id:message.externalId,type:attachment.type}).catch(()=>{});
          respond(201,messageResponse(message));return;
        }
        const convMatch = path.match(/^\/api\/conversations\/([^/]+)$/);
        if (convMatch) {
          if (request.method === 'GET') { const conv = store.conversation(convMatch[1]); if (!conv) fail(404, '会话不存在'); respond(200, conversationView(conv)); return; }
          only('PATCH'); const input = await body(), values = {};
          if (input.status !== undefined) { if (!['open', 'resolved'].includes(input.status)) fail(422, '会话状态无效'); values.status = input.status; }
          if (input.assigneeId !== undefined) { if (input.assigneeId !== null && !store.team().some(member => member.id === input.assigneeId)) fail(422, '指派的成员不存在'); values.assigneeId = input.assigneeId; }
          if (input.read !== undefined) { if (typeof input.read !== 'boolean') fail(422, 'read 必须为布尔值'); values.read = input.read; }
          const conv = store.updateConversation(convMatch[1], values); if (!conv) fail(404, '会话不存在'); if (values.status === 'resolved') aiControl.handoff(conv.id, '会话已解决，AI 自动回复已暂停'); broadcast(); respond(200, conversationView(conv)); return;
        }
        if (path === '/api/contacts/export') {
          only('GET'); const rows = [['姓名', '电话号码', '邮箱', '标签', '备注'], ...store.contacts().map(publicContact).map(contact => [contact.name, contact.phone, contact.email, contact.tags.join(', '), contact.notes])];
          response.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="contacts.csv"', 'Cache-Control': 'no-store' }); response.end('\uFEFF' + rows.map(row => row.map(safeCell).join(',')).join('\r\n')); return;
        }
        const contactInput = (input, partial = false) => {
          const values = {};
          if (!partial || input.name !== undefined) values.name = text(input.name, '姓名', 80, { required: true });
          if (!partial || input.phone !== undefined) values.phone = phone(input.phone);
          if (input.email !== undefined) values.email = input.email === '' ? '' : email(input.email);
          if (input.tags !== undefined) values.tags = tags(input.tags);
          if (input.notes !== undefined) values.notes = text(input.notes, '备注', 5000);
          return values;
        };
        if (path === '/api/contacts') {
          if (request.method === 'GET') { respond(200, store.contacts((url.searchParams.get('q') || '').slice(0, 200)).map(publicContact)); return; }
          only('POST'); const contact = store.createContact(contactInput(await body())); broadcast(); respond(201, publicContact(contact)); return;
        }
        const contactMatch = path.match(/^\/api\/contacts\/([^/]+)$/);
        if (contactMatch) {
          const current = store.contact(contactMatch[1]); if (!current) fail(404, '联系人不存在');
          if (request.method === 'GET') { respond(200, publicContact(current)); return; }
          only('PATCH'); const values = contactInput(await body(), true);
          // Older clients may echo an unchanged, masked numeric fallback name.
          // Preserve its original value rather than persisting presentation text.
          if (values.name !== undefined && values.name === maskFallbackName(current.name, current.phone) && values.name !== current.name && isMaskedPhone(values.name)) delete values.name;
          const contact = store.updateContact(contactMatch[1], values); broadcast(); respond(200, publicContact(contact)); return;
        }
        if (path === '/api/stats') { only('GET'); respond(200, store.stats()); return; }
        if (path === '/api/team') {
          if (request.method === 'GET') { respond(200, store.team()); return; }
          only('POST'); admin(); const input = await body(); if (!['admin', 'agent'].includes(input.role)) fail(422, '成员角色无效'); const member = store.createUser({ name: text(input.name, '姓名', 80, { required: true }), email: email(input.email), password: password(input.password), role: input.role }); broadcast(); respond(201, member); return;
        }
        if (path === '/api/quick-replies') {
          only('PUT'); admin(); const input = await body(); if (!Array.isArray(input.items) || input.items.length > 100) fail(422, '快捷回复最多 100 条');
          const items = input.items.map(item => { if (!item || typeof item !== 'object' || Array.isArray(item)) fail(422, '快捷回复格式无效'); return { ...(item.id ? { id: text(item.id, '编号', 100, { required: true }) } : {}), title: text(item.title, '标题', 80, { required: true }), body: text(item.body, '回复', 10000, { required: true }) }; });
          if (new Set(items.filter(item => item.id).map(item => item.id)).size !== items.filter(item => item.id).length) fail(422, '快捷回复编号重复'); respond(200, store.setQuickReplies(items)); broadcast(); return;
        }
        if (path === '/api/ai/settings') {
          admin();
          if (request.method === 'GET') { respond(200, ai.getSettings()); return; }
          only('PUT'); const settings = ai.saveSettings(await body()); aiControl.reset(); broadcast(); respond(200, settings); return;
        }
        if (path === '/api/pricing/settings') {
          admin();
          if (request.method === 'GET') { respond(200, getPricingSettings(store)); return; }
          only('PUT'); const settings = savePricingSettings(store, await body()); broadcast(); respond(200, settings); return;
        }
        if (path === '/api/translation/google' || path === '/api/translation/google/test') {
          admin();
          if (path === '/api/translation/google' && request.method === 'GET') { respond(200, googleTranslation.getSettings()); return; }
          const testing = path.endsWith('/test');
          only(testing ? 'POST' : 'PUT');
          const controller = new AbortController();
          const cancel = () => controller.abort();
          response.once('close', cancel);
          try {
            const input = await body();
            const settings = testing ? await googleTranslation.test({ signal: controller.signal }) : await googleTranslation.saveSettings(input, { signal: controller.signal });
            if (!testing) { invalidateTranslations(); broadcast(); }
            respond(200, settings);
          } finally { response.off('close', cancel); }
          return;
        }
        if (path === '/api/ai/test') {
          only('POST'); admin(); const input = await body(), message = text(input.message, '测试问题', 4000, { required: true });
          if (!ai.isConfigured()) fail(409, '请先保存 AI 服务、模型、密钥和业务知识，再测试对话');
          respond(200, await ai.generate({ testMessage: message })); return;
        }
        const translateMatch = path.match(/^\/api\/conversations\/([^/]+)\/translate$/);
        if (translateMatch) {
          only('POST');
          const conv = store.conversation(translateMatch[1]);
          if (!conv) fail(404, '会话不存在');
          const input = await body();
          const hasMessage = Object.hasOwn(input, 'messageId');
          if (hasMessage === Object.hasOwn(input, 'text')) fail(422, '请选择一条消息或输入需要翻译的草稿');
          let source = input.text, cacheKey;
          if (hasMessage) {
            const messageId = text(input.messageId, '消息编号', 100, { required: true });
            const message = store.conversationMessage(conv.id, messageId);
            if (!message) fail(404, '会话中没有找到这条消息');
            if (message.type !== 'chat' || !['in', 'out'].includes(message.direction) || isPendingContent(message)) fail(422, '这条消息没有可翻译的聊天文字');
            source = message.body;
            cacheKey = `${messageId}:${normalizeTranslationLanguage(input.targetLanguage)}`;
            const cached = messageTranslations.get(cacheKey);
            if (cached?.source === source) { respond(200, cached.result); return; }
          }
          if (translating.size >= 4) fail(429, '正在翻译其他消息，请稍后重试');
          const controller = new AbortController();
          const revision = translationRevision;
          const cancel = () => controller.abort();
          translating.add(controller);
          response.once('close', cancel);
          try {
            const result = await translations.translate({ text: source, targetLanguage: input.targetLanguage, signal: controller.signal });
            if (closed || !store.session(token)) fail(401, '请先登录');
            if (revision !== translationRevision) fail(409, '翻译服务已切换，请重新翻译。');
            if (cacheKey) remember(messageTranslations, cacheKey, { source, result }, 480);
            respond(200, result);
          } finally {
            response.off('close', cancel);
            translating.delete(controller);
          }
          return;
        }
        const aiConversationMatch = path.match(/^\/api\/conversations\/([^/]+)\/(ai|ai-suggest)$/);
        if (aiConversationMatch) {
          const conv = store.conversation(aiConversationMatch[1]); if (!conv) fail(404, '会话不存在');
          if (aiConversationMatch[2] === 'ai') {
            if (request.method === 'GET') { respond(200, aiControl.getState(conv.id)); return; }
            only('PUT'); const input = await body(); respond(200, aiControl.setMode(conv.id, input.mode)); return;
          }
          only('POST');
          if (!ai.isConfigured()) fail(409, '请管理员先完成 AI 客服配置');
          if (!aiPreviews.has(conv.id) && aiPreviews.size >= 4) fail(429, '正在生成较多 AI 建议，请稍后重试');
          let task = aiPreviews.get(conv.id);
          if (!task) {
            const messages = store.messages(conv.id).filter(m => m.direction !== 'note' && !['failed', 'pending'].includes(m.status)).slice(-12);
            task = Promise.resolve().then(() => ai.generate({ messages, preview: true })).finally(() => { if (aiPreviews.get(conv.id) === task) aiPreviews.delete(conv.id); });
            aiPreviews.set(conv.id, task);
          }
          respond(200, await task); return;
        }
        if (path === '/api/automation') {
          only('PUT'); admin(); const input = await body(); if (typeof input.enabled !== 'boolean') fail(422, 'enabled 必须为布尔值'); if (!Array.isArray(input.keywords) || input.keywords.length > 30) fail(422, '关键词最多 30 条'); const keywords = [...new Set(input.keywords.map(keyword => text(keyword, '关键词', 80, { required: true })))]; const reply = text(input.reply, '自动回复', 10000, { required: input.enabled }) || ''; if (input.enabled && !keywords.length) fail(422, '启用自动回复至少需要一个关键词'); if (!Number.isInteger(input.cooldownSeconds) || input.cooldownSeconds < 10 || input.cooldownSeconds > 86400) fail(422, '冷却时间必须为 10 至 86400 秒'); const saved = { enabled: input.enabled, keywords, reply, cooldownSeconds: input.cooldownSeconds }; store.setSetting('automation', saved); broadcast(); respond(200, saved); return;
        }
        if (path === '/api/settings') { only('PATCH'); admin(); const input = await body(); const workspaceName = text(input.workspaceName, '工作空间名称', 80, { required: true }); store.setSetting('workspaceName', workspaceName); broadcast(); respond(200, { workspaceName }); return; }
        if (path === '/api/channel') { only('GET'); respond(200, channelStatus()); return; }
        const channelMatch = path.match(/^\/api\/channel\/(connect|disconnect|logout|sync)$/);
        if (channelMatch) {
          only('POST'); admin(); const method = channelMatch[1]; if (method === 'sync') checkAccount(); if (!channel || typeof channel[method] !== 'function') fail(503, 'WhatsApp 通道暂不可用');
          if (method === 'sync') {
            // Full history can take minutes. Acknowledge the shared background
            // job immediately; its progress and errors arrive through SSE/GET.
            void syncChannel().catch(() => {});
            respond(202, { ...channelStatus(), syncing: true }); return;
          }
          try { await channel[method](); } catch (error) { fail(error.status || 502, typeof error.publicMessage === 'string' && error.publicMessage.length <= 240 ? error.publicMessage : method === 'logout' && rawStatus().state !== 'ready' ? '当前未连接 WhatsApp。请先连接后退出登录，或在手机 WhatsApp「已关联的设备」中解除此设备。' : 'WhatsApp 操作失败，请查看连接状态后重试'); }
          broadcast('channel', channelStatus()); respond(200, channelStatus()); return;
        }
        if (path === '/api/demo') { admin(); if (request.method === 'POST') { const result = store.demo(); broadcast(); respond(201, result); return; } if (request.method === 'DELETE') { const result = store.clearDemo(); broadcast(); respond(200, result); return; } fail(405, '不支持此请求方法'); }
        fail(404, '接口不存在');
      }
      if (!['GET', 'HEAD'].includes(request.method)) fail(405, '不支持此请求方法');
      const files = { '/': ['index.html', 'text/html; charset=utf-8'], '/index.html': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/style.css': ['style.css', 'text/css; charset=utf-8'] };
      const file = files[path]; if (!file) fail(404, '文件不存在');
      let content; try { content = await readFile(join(publicDir, file[0])); } catch { fail(404, '页面文件不存在'); }
      response.writeHead(200, { 'Content-Type': file[1], 'Cache-Control': 'no-cache' }); response.end(request.method === 'HEAD' ? undefined : content);
    } catch (error) {
      const status = error.status || (String(error.code || '').includes('CONSTRAINT') || /UNIQUE constraint failed/.test(error.message) ? 409 : 500);
      respond(status, { error: status === 500 ? '服务器暂时无法处理请求' : status === 409 && !error.status ? '记录已存在，请检查邮箱或编号' : error.message, ...(error.messageData ? { message: messageResponse(error.messageData) } : {}), ...(error.safeToRetry === true ? { safeToRetry: true } : {}), ...(error.confirmationRequired === true ? { confirmationRequired: true } : {}) });
    }
  });
  const close = async () => {
    if (closed) return; closed = true; clearInterval(heartbeat); aiControl.close(); ai.close?.();
    translations.close();
    googleTranslation.close();
    for (const controller of translating) controller.abort();
    await fallbackTranslator?.close?.();
    channel?.off?.('conversation', onConversation); channel?.off?.('message', onMessage); channel?.off?.('ack', onAck); channel?.off?.('status', onStatus);
    for (const stream of streams) stream.response.end(); streams.clear();
    await new Promise(resolve => { if (!server.listening) resolve(); else { server.close(resolve); server.closeIdleConnections?.(); } });
    store.close();
  };
  return { server, store, close };
}
