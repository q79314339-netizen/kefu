import { EventEmitter } from 'node:events';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { findBrowser, browserLaunchOptions, browserDisplayName } from './browser.mjs';
import { getAllPrivateChats, getCachedPrivateMessages, fetchEarlierPrivateMessages } from './history.mjs';
import { installMessageSerialization } from './compatibility.mjs';
import { isSystemMessage, isPendingContent, waitingMessage } from './message-types.mjs';
import { downloadWhatsAppMedia } from './whatsapp-media.mjs';
import { installOutgoingMediaCompatibility, reserveOutgoingMediaId } from './outgoing-media.mjs';
import { withWhatsAppWebPairing } from './whatsapp-pairing.mjs';
export { findBrowser } from './browser.mjs';

function browserInfo() { try { const executablePath = findBrowser(); return { browserFound: !!executablePath, browserName: browserDisplayName(executablePath) }; } catch { return { browserFound: false, browserName: '浏览器配置无效' }; } }

const placeholders = { image: '[图片]', video: '[视频]', audio: '[音频]', ptt: '[语音]', document: '[文件]', sticker: '[贴纸]', location: '[位置]', vcard: '[联系人]' };
const text = value => typeof value === 'string' ? value : '';
const sentMessageId = (message, target) => {
  const key = message?.id;
  if (typeof key === 'string' && key) return key;
  if (typeof key?._serialized === 'string' && key._serialized) return key._serialized;
  try { const value = key?.toString(); if (typeof value === 'string' && /^(true|false)_.+_.+/.test(value)) return value; } catch {}
  const remote = typeof key?.remote === 'string' ? key.remote : text(key?.remote?._serialized) || (key?.remote?.user != null && typeof key.remote.server === 'string' ? `${key.remote.user}@${key.remote.server}` : target);
  if (typeof key?.id === 'string' && key.id && /@(c\.us|lid)$/.test(remote)) return `true_${remote}_${key.id}`;
  return '';
};
const bounded = (operation, milliseconds) => {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('History operation timed out'), { code: 'HISTORY_TIMEOUT' })), milliseconds).unref(); });
  return Promise.race([operation, timeout]).finally(() => clearTimeout(timer));
};

export class WhatsAppChannel extends EventEmitter {
  constructor({ dataDir, clientFactory, qrEncoder, metadataTimeoutMs = 2000 } = {}) {
    super();
    this.dataDir = path.resolve(dataDir || '.data');
    this.clientFactory = clientFactory;
    this.qrEncoder = qrEncoder;
    this.metadataTimeoutMs = metadataTimeoutMs;
    this.cacheTimer = null;
    this.cacheTask = null;
    this.cacheVersions = new Map();
    this.seenMessages = new Map();
    this.connectedAt = 0;
    this.client = null;
    this.generation = 0;
    this.qrRevision = 0;
    this.reconnectTimer = null;
    this.connectTask = null;
    this.teardownTask = null;
    this.status = { state: 'disconnected', qrDataUrl: null, phone: '', name: '', accountId: '', error: '', errorCode: '', syncing: false, syncError: '', syncProgress: null, syncResult: null, updatedAt: Date.now(), transport: 'whatsapp-web', ...browserInfo() };
  }
  getStatus() { return { ...this.status }; }
  setStatus(values) {
    this.status = { ...this.status, ...values, updatedAt: Date.now() };
    this.emit('status', this.getStatus());
  }
  async retireClient(client, logout = false) {
    client.removeAllListeners();
    const previous = this.teardownTask;
    const task = (async () => {
      await previous;
      try { if (logout) await client.logout(); }
      finally { await client.destroy().catch(() => {}); }
    })();
    // A new browser must wait until the previous LocalAuth profile is released.
    const settled = task.catch(() => {});
    this.teardownTask = settled;
    try { await task; }
    finally { if (this.teardownTask === settled) this.teardownTask = null; }
  }
  async connect() {
    if (this.client && ['connecting', 'qr', 'authenticated', 'ready'].includes(this.status.state)) return this.getStatus();
    if (this.connectTask) return this.getStatus();
    clearTimeout(this.reconnectTimer);
    clearInterval(this.cacheTimer); this.cacheVersions.clear(); this.seenMessages.clear();
    const generation = ++this.generation;
    this.setStatus({ state: 'connecting', qrDataUrl: null, error: '', errorCode: '', syncing: false, syncError: '', syncProgress: null });
    const task = this.initialize(generation);
    this.connectTask = task;
    task.finally(() => { if (this.connectTask === task) this.connectTask = null; });
    // Initialization continues asynchronously so HTTP callers can poll the QR state.
    return this.getStatus();
  }
  async initialize(generation) {
    let client;
    try {
      mkdirSync(this.dataDir, { recursive: true });
      await this.teardownTask;
      if (generation !== this.generation) return;
      if (this.client) {
        const previous = this.client;
        this.client = null;
        await this.retireClient(previous);
      }
      if (generation !== this.generation) return;
      if (this.clientFactory) {
        client = await this.clientFactory();
      } else {
        const imported = await import('whatsapp-web.js');
        const { Client, LocalAuth } = imported.default || imported;
        if (!this.qrEncoder) {
          const qr = await import('qrcode');
          this.qrEncoder = value => (qr.default || qr).toDataURL(value, { width: 320, margin: 2, errorCorrectionLevel: 'M' });
        }
        const launchOptions = browserLaunchOptions({ dataDir: this.dataDir });
        const PairingClient = withWhatsAppWebPairing(Client);
        // The optional custom device name depends on a Web module that can be
        // absent on the pairing page. Keep the browser's default device label.
        client = new PairingClient({
          authStrategy: new LocalAuth({ clientId: 'primary', dataPath: path.join(this.dataDir, 'whatsapp-session') }),
          puppeteer: launchOptions,
          webVersionCache: { type: 'local', path: path.join(this.dataDir, 'web-cache') },
          authTimeoutMs: 120000, qrMaxRetries: 10, takeoverOnConflict: false,
        });
      }
      if (generation !== this.generation) { await this.retireClient(client); return; }
      this.client = client;
      const current = () => this.client === client && generation === this.generation;
      client.on('qr', async value => {
        if (!current() || ['authenticated', 'ready'].includes(this.status.state)) return;
        const revision = ++this.qrRevision;
        try {
          const qrDataUrl = await this.qrEncoder(value);
          if (current() && revision === this.qrRevision) this.setStatus({ state: 'qr', qrDataUrl, qrExpiresAt: Date.now() + 55000, error: '' });
        } catch { if (current() && revision === this.qrRevision) this.setStatus({ state: 'error', error: '二维码生成失败，请重新连接。', qrDataUrl: null }); }
      });
      client.on('web-login-qr', qrDataUrl => {
        if (!current() || ['authenticated', 'ready'].includes(this.status.state)) return;
        ++this.qrRevision;
        this.setStatus({ state: 'qr', qrDataUrl, qrExpiresAt: Date.now() + 55000, error: '', errorCode: '' });
      });
      client.on('web-login-complete', () => {
        if (current()) {
          ++this.qrRevision;
          this.setStatus({ state: 'connecting', qrDataUrl: null, error: '', errorCode: '' });
        }
      });
      client.on('web-login-error', error => {
        if (current()) {
          ++this.qrRevision;
          this.setStatus({ state: 'error', qrDataUrl: null, error, errorCode: 'WHATSAPP_WEB_PAIRING_FAILED' });
        }
      });
      client.on('authenticated', () => { if (current()) { ++this.qrRevision; this.setStatus({ state: 'authenticated', qrDataUrl: null, error: '' }); } });
      client.on('loading_screen', percent => { if (current()) this.setStatus({ progress: Number(percent) || 0 }); });
      client.on('ready', () => {
        if (!current()) return;
        const complete = () => {
          if (!current()) return;
          ++this.qrRevision;
          this.setStatus({ state: 'ready', qrDataUrl: null, error: '', phone: text(client.info?.wid?.user), name: text(client.info?.pushname), accountId: text(client.info?.wid?._serialized), progress: 100 });
          this.connectedAt = Date.now();
          clearInterval(this.cacheTimer);
          if (client.pupPage?.evaluate) this.cacheTimer = setInterval(() => { void this.reconcileCache().catch(() => {}); }, 15000).unref();
        };
        if (client.pupPage?.evaluate) {
          void installMessageSerialization(client).then(complete).catch(() => {
            if (current()) this.setStatus({ state: 'error', qrDataUrl: null, error: 'WhatsApp 消息格式兼容层未能初始化，请重新连接后重试。', errorCode: 'MESSAGE_SERIALIZER_FAILED' });
          });
        } else complete();
      });
      client.on('auth_failure', () => {
        if (current()) {
          ++this.generation;
          ++this.qrRevision;
          this.connectTask = null;
          clearInterval(this.cacheTimer);
          this.setStatus({ state: 'error', error: 'WhatsApp 登录失效，请在手机上检查关联设备后重新连接。', qrDataUrl: null, syncing: false });
        }
      });
      client.on('disconnected', reason => {
        if (!current()) return;
        const disconnectedGeneration = ++this.generation;
        ++this.qrRevision;
        this.connectTask = null;
        clearInterval(this.cacheTimer);
        const loggedOut = /LOGOUT|UNPAIRED/i.test(String(reason));
        this.setStatus({ state: 'disconnected', qrDataUrl: null, error: loggedOut ? '手机已解除关联，请重新扫码。' : '连接已断开，15 秒后尝试恢复。', syncing: false });
        if (!loggedOut) {
          this.reconnectTimer = setTimeout(() => {
            if (this.generation === disconnectedGeneration && this.client === client && this.status.state === 'disconnected') this.connect().catch(() => {});
          }, 15000).unref();
        }
      });
      client.on('message_create', msg => {
        if (!current()) return;
        this.ingest(msg, false, client).catch(() => this.emit('adapter-warning', '一条消息未能同步，可稍后手动同步客户会话。'));
      });
      client.on('message_edit', (msg, newBody) => {
        if (!current() || typeof newBody !== 'string') return;
        const updated = Object.assign(Object.create(msg), { body: newBody, isEdit: true });
        this.ingest(updated, false, client).catch(() => {});
      });
      client.on('message_ack', (msg, ack) => {
        if (current()) this.emit('ack', { externalId: msg.id?._serialized, ack });
      });
      await client.initialize();
    } catch (error) {
      if (generation !== this.generation) return;
      if (client) await this.retireClient(client);
      if (generation !== this.generation) return;
      this.client = null;
      const missing = error.code === 'ERR_MODULE_NOT_FOUND';
      const publicMessage = typeof error.publicMessage === 'string' ? error.publicMessage : '';
      const browserLaunchFailed = /Failed to launch|Target closed|TargetCloseError|browser process|EPERM|EACCES/i.test(error.message);
      const message = publicMessage || (missing ? 'WhatsApp 依赖尚未安装，请运行「启动海桥客服.cmd」安装。'
        : /没有找到/.test(error.message) ? error.message
        : browserLaunchFailed ? '后台浏览器进程未能启动，请检查浏览器兼容性或运行环境权限后重新连接。'
        : /ERR_PROXY|ERR_CONNECTION|ERR_TUNNEL|ERR_NAME|net::|Navigation|Timeout/i.test(error.message) ? '浏览器无法连接 WhatsApp Web，请确认本机浏览器可以访问 web.whatsapp.com，再重新连接。'
        : 'WhatsApp 启动失败，请确认浏览器可用、关联会话未被其他进程占用后重新连接。');
      this.setStatus({ state: 'error', qrDataUrl: null, error: message, errorCode: error.code || (browserLaunchFailed ? 'BROWSER_LAUNCH_FAILED' : 'WHATSAPP_INITIALIZE_FAILED'), syncing: false });
    }
  }
  async ingest(msg, isHistorical, client = this.client, peer = null) {
    const generation = this.generation;
    const current = () => client && this.client === client && this.generation === generation && this.status.state === 'ready';
    if (!current()) return false;
    const remote = text(msg.id?.remote);
    const chatId = peer?.chatId || (/@(c\.us|lid)$/.test(remote) ? remote : text(msg.fromMe ? msg.to : msg.from));
    if (!chatId || !/@(c\.us|lid)$/.test(chatId) || msg.isStatus || !msg.id?._serialized || isSystemMessage(msg)) return false;
    let contact;
    if (peer) contact = { pushname: peer.name };
    else if (!msg.fromMe) { try { contact = await bounded(Promise.resolve().then(() => msg.getContact()), this.metadataTimeoutMs); } catch {} }
    if (!current()) return false;
    let phone = peer?.phone || (chatId.endsWith('@c.us') ? chatId.split('@')[0] : '');
    if (!phone && !peer?.phoneLookupDone && (!msg.fromMe || peer) && typeof client?.getContactLidAndPhone === 'function') {
      if (peer) peer.phoneLookupDone = true;
      try {
        const mappings = await bounded(client.getContactLidAndPhone([chatId]), this.metadataTimeoutMs);
        const mapping = mappings?.find(item => item.lid === chatId);
        if (mapping?.pn?.endsWith('@c.us')) phone = mapping.pn.split('@')[0];
      } catch {}
    }
    if (peer && phone) peer.phone = phone;
    if (!current()) return false;
    const name = msg.fromMe ? '' : text(contact?.pushname || contact?.name);
    this.emit('message', {
      externalId: msg.id._serialized, chatId, phone, name,
      body: text(msg.body) || (isPendingContent(msg) ? waitingMessage : placeholders[msg.type] || `[${text(msg.type) || '消息'}]`),
      type: text(msg.type) || 'chat', direction: msg.fromMe ? 'out' : 'in',
      timestamp: (Number(msg.timestamp) || Math.floor(Date.now() / 1000)) * 1000,
      ack: Number(msg.ack) || 0, isHistorical, isGroup: false, isEdit: msg.isEdit === true,
    });
    this.seenMessages.set(msg.id._serialized, JSON.stringify([msg.type, msg.body, msg.ack]));
    if (this.seenMessages.size > 50000) this.seenMessages.delete(this.seenMessages.keys().next().value);
    return true;
  }
  async reconcileCache() {
    if (this.cacheTask || this.status.state !== 'ready' || !this.client?.pupPage?.evaluate || this.status.syncing) return;
    const client = this.client, generation = this.generation;
    const current = () => this.client === client && this.generation === generation && this.status.state === 'ready';
    let task;
    task = (async () => {
      const chats = await bounded(getAllPrivateChats(client), 10000);
      for (const chat of chats) {
        if (!current()) return;
        const id = chat.id._serialized, version = chat.cacheVersion || String(chat.timestamp || '');
        if (this.cacheVersions.get(id) === version) continue;
        let cached;
        try { cached = await bounded(getCachedPrivateMessages(client, chat), 10000); }
        catch { if (!current()) return; continue; }
        if (!current()) return;
        const peer = { chatId: id, name: text(chat.name), phone: id.endsWith('@c.us') ? id.split('@')[0] : '', phoneLookupDone: true };
        for (const msg of cached) {
          if (!current()) return;
          if (this.seenMessages.get(msg.id._serialized) === JSON.stringify([msg.type, msg.body, msg.ack])) continue;
          await this.ingest(msg, Number(msg.timestamp) * 1000 < this.connectedAt - 1000, client, peer);
        }
        this.cacheVersions.set(id, version);
      }
    })().finally(() => { if (this.cacheTask === task) this.cacheTask = null; });
    this.cacheTask = task; return task;
  }
  async downloadMedia(externalId, expectedChatId) {
    const client = this.client, generation = this.generation;
    const requireCurrent = () => {
      if (!client || this.client !== client || this.generation !== generation || this.status.state !== 'ready') throw Object.assign(new Error('WhatsApp disconnected'), { status: 409, publicMessage: '请先连接 WhatsApp，再加载附件' });
    };
    requireCurrent();
    const message = await bounded(client.getMessageById(externalId), 20000);
    requireCurrent();
    if (!message) return null;
    const peer = typeof message.id?.remote === 'string' ? message.id.remote : message.id?.remote?._serialized || (message.fromMe ? message.to : message.from);
    if (message.id?._serialized !== externalId || peer !== expectedChatId || !['image', 'video', 'sticker'].includes(message.type)) throw new Error('Media message mismatch');
    if (Number(message._data?.size) > 100 * 1024 * 1024) throw Object.assign(new Error('Media too large'), { status: 413, publicMessage: '附件超过 100 MB，暂不支持预览' });
    const media = await bounded(client.pupPage?.evaluate ? downloadWhatsAppMedia(client, externalId) : message.downloadMedia(), 60000);
    requireCurrent();
    return media;
  }
  async sendText(chatId, body, { shouldSend, attachment, onPrepared } = {}) {
    let dispatched = false;
    try {
    if (this.status.state !== 'ready' || !this.client) throw new Error('WhatsApp 尚未连接，请先扫码登录。');
    const client = this.client;
    const generation = this.generation;
    const requireCurrent = () => { if (this.client !== client || this.generation !== generation || this.status.state !== 'ready') throw new Error('WhatsApp 连接已中断，请重新连接后重试。'); };
    const requireAuthorizedSend = () => {
      requireCurrent();
      if (typeof shouldSend === 'function' && shouldSend() !== true) throw Object.assign(new Error('本次自动回复已取消，客户消息或接管状态已更新。'), { code: 'SEND_CANCELLED' });
    };
    requireAuthorizedSend();
    if (typeof body !== 'string' || !body.trim() || body.length > 10000) throw new Error('消息长度应在 1–10000 字符之间。');
    let target = text(chatId).trim();
    if (!target.includes('@')) target = `${target.replace(/\D/g, '')}@c.us`;
    if (!/^\d+@(c\.us|lid)$/.test(target)) throw new Error('仅支持有效的 WhatsApp 私聊联系人。');
    if (target.endsWith('@c.us')) {
      const number = await client.getNumberId(target.split('@')[0]);
      requireCurrent();
      if (!number) throw new Error('这个号码尚未注册 WhatsApp，请检查国家区号和号码。');
      target = text(number._serialized) || (number.user != null && typeof number.server === 'string' ? `${number.user}@${number.server}` : '');
      if (!/^\d+@(c\.us|lid)$/.test(target)) throw new Error('WhatsApp 号码解析暂不可用，请重试。');
    }
    requireAuthorizedSend();
    let content=body;
    if(attachment){const imported=await import('whatsapp-web.js');const {MessageMedia}=imported.default||imported;content=new MessageMedia(attachment.mimetype,attachment.data);}
    if(attachment){ await bounded(installOutgoingMediaCompatibility(client), 10000); requireAuthorizedSend(); }
    const identity = attachment && client.pupPage?.evaluate ? await bounded(reserveOutgoingMediaId(client, target), 10000) : null;
    requireCurrent();
    if (identity && onPrepared) await onPrepared({ externalId: identity.externalId });
    if (attachment) requireAuthorizedSend();
    dispatched = true;
    const msg = await client.sendMessage(target, content, { sendSeen: false, ...(attachment?{caption:attachment.caption||''}:{}), ...(identity?{extra:{__haiqiaoMessageId:identity.messageId}}:{}) });
    requireCurrent();
    const externalId = sentMessageId(msg, target);
    if (!externalId) throw new Error('WhatsApp 未返回可确认的消息标识，请检查设备上的消息状态。');
    if (identity && externalId !== identity.externalId) throw new Error('WhatsApp 消息编号不一致，请检查设备回执。');
    return { externalId, chatId: target, body, timestamp: (Number(msg?.timestamp) || Math.floor(Date.now() / 1000)) * 1000, ack: Number(msg?.ack) || 0 };
    } catch (error) {
      if (attachment && !dispatched) error.safeToRetry = true;
      throw error;
    }
  }
  async sync() {
    if (this.status.state !== 'ready' || !this.client) throw new Error('WhatsApp 尚未连接。');
    if (this.status.syncing) return { syncing: true };
    this.setStatus({ syncing: true, syncError: '', syncResult: null, syncProgress: { phase: 'index', conversations: 0, totalConversations: 0, messages: 0, failedConversations: 0, pendingConversations: 0 } });
    const client = this.client;
    const generation = this.generation;
    let conversations = 0, messages = 0, failedConversations = 0, totalConversations = 0, incompleteConversations = 0, exhaustedConversations = 0, phase = 'index';
    const seen = new Set();
    const requireCurrent = () => { if (this.client !== client || this.generation !== generation || this.status.state !== 'ready') throw new Error('同步期间连接已断开，请重新连接后重试。'); };
    const progress = () => this.setStatus({ syncProgress: { phase, conversations, totalConversations, messages, failedConversations, pendingConversations: Math.max(0, totalConversations - conversations), incompleteConversations, exhaustedConversations } });
    const importMessages = async (history, peer) => {
      let imported = 0;
      for (const msg of history) {
        requireCurrent();
        const id = msg.id?._serialized;
        if (!id || seen.has(id)) continue;
        if (await this.ingest(msg, true, client, peer)) { seen.add(id); messages++; imported++; }
        requireCurrent();
      }
      return imported;
    };
    const readPage = async operation => {
      for (let attempt = 0; ; attempt++) {
        requireCurrent();
        try { return await bounded(operation(), 20000); }
        catch (error) {
          requireCurrent();
          // A timed-out browser operation can still be finishing; leave this
          // chat for a later run instead of issuing an overlapping request.
          if (error.code === 'HISTORY_TIMEOUT' || attempt >= 1) throw error;
        }
      }
    };
    try {
      const chats = await bounded(getAllPrivateChats(client), 20000);
      requireCurrent();
      totalConversations = chats.length;
      progress();
      const peers = new Map();
      // Register every customer's conversation before reading slower history.
      // Old messages are committed individually, so retries preserve all rows.
      for (const chat of chats) {
        requireCurrent();
        const chatId = chat.id._serialized;
        const peer = { chatId, name: text(chat.name).slice(0, 80), phone: chatId.endsWith('@c.us') ? chatId.split('@')[0] : '' };
        peers.set(chatId, peer);
        this.emit('conversation', { chatId, phone: peer.phone, name: peer.name, timestamp: (Number(chat.timestamp) || Math.floor(Date.now() / 1000)) * 1000, isHistorical: true });
        conversations++;
        if (conversations % 25 === 0 || conversations === totalConversations) progress();
      }
      phase = 'cached'; conversations = 0; progress();
      for (const chat of chats) {
        requireCurrent();
        const peer = peers.get(chat.id._serialized);
        if (client.pupPage?.evaluate) {
          try { const cached = await readPage(() => getCachedPrivateMessages(client, chat, { limit: null })); requireCurrent(); await importMessages(cached, peer); }
          catch { requireCurrent(); }
        }
        conversations++;
        if (conversations % 10 === 0 || conversations === totalConversations) progress();
      }
      phase = 'history'; conversations = 0; progress();
      let cursor = 0;
      const worker = async () => {
        while (cursor < chats.length) {
          requireCurrent();
          const chat = chats[cursor++], peer = peers.get(chat.id._serialized);
          let exhausted = false, incomplete = false, failed = false;
          try {
            if (client.pupPage?.evaluate) {
              let stalls = 0;
              // Read earlier pages until WhatsApp explicitly has no more
              // available records. There is no conversation/message count cap.
              while (true) {
                const page = await readPage(() => fetchEarlierPrivateMessages(client, chat));
                requireCurrent();
                const added = await importMessages(page.messages, peer);
                progress();
                if (page.exhausted) { exhausted = true; break; }
                stalls = added ? 0 : stalls + 1;
                if (stalls >= 2) { incomplete = true; break; }
              }
            } else {
              // Public-client fallback for alternate adapters and fixtures.
              // Increase the requested window rather than imposing a total cap.
              let limit = 100;
              while (true) {
                const history = await readPage(() => chat.fetchMessages({ limit }));
                requireCurrent();
                const added = await importMessages(history, peer);
                progress();
                if (history.length < limit) { exhausted = true; break; }
                if (!added) { incomplete = true; break; }
                limit += 100;
              }
            }
          } catch { requireCurrent(); failed = true; incomplete = true; }
          if (client.pupPage?.evaluate) {
            try {
              // Loading older pages can also hydrate adjacent cached records
              // that are absent from the loader's returned page (including its
              // final empty response). Capture those before completing a chat.
              const cached = await readPage(() => getCachedPrivateMessages(client, chat, { limit: null }));
              requireCurrent(); await importMessages(cached, peer);
            } catch { requireCurrent(); failed = true; incomplete = true; }
          }
          if (failed) failedConversations++;
          if (exhausted) exhaustedConversations++;
          if (incomplete) incompleteConversations++;
          conversations++;
          progress();
        }
      };
      await Promise.all(Array.from({ length: Math.min(2, chats.length) }, worker));
      requireCurrent();
      const syncResult = { conversations, messages, failedConversations, totalConversations, incompleteConversations, exhaustedConversations };
      this.setStatus({ lastSyncAt: Date.now(), syncResult, syncError: incompleteConversations ? `全部客户会话已建立，${incompleteConversations} 个会话仍有历史未完成读取，可再次同步重试。` : '' });
      return { ...syncResult, note: incompleteConversations ? '全部客户会话已建立，部分可用历史仍未完成，请再次同步重试。' : '已读取当前 WhatsApp 网页端可提供的全部客户私聊和历史；手机未向关联设备提供的历史不在可读取范围。' };
    } catch (error) {
      if (generation === this.generation && this.client === client) this.setStatus({ syncError: '客户会话同步未能全部完成，已导入的记录会保留，请重试。' });
      throw error;
    } finally { if (generation === this.generation) this.setStatus({ syncing: false }); }
  }
  async disconnect() {
    clearTimeout(this.reconnectTimer);
    clearInterval(this.cacheTimer);
    const generation = ++this.generation;
    ++this.qrRevision;
    this.connectTask = null;
    const client = this.client;
    this.client = null;
    if (client) await this.retireClient(client);
    if (generation === this.generation) this.setStatus({ state: 'disconnected', qrDataUrl: null, error: '', syncing: false });
    return this.getStatus();
  }
  async logout() {
    if (!this.client) throw new Error('当前未连接，无法撤销手机关联。请先连接后退出，或在手机 WhatsApp「已关联的设备」中移除海桥客服。');
    clearTimeout(this.reconnectTimer);
    clearInterval(this.cacheTimer);
    const generation = ++this.generation;
    ++this.qrRevision;
    this.connectTask = null;
    const client = this.client;
    this.client = null;
    let logoutError;
    if (client) { try { await this.retireClient(client, true); } catch (error) { logoutError = error; } }
    const error = logoutError ? '连接已关闭，但未能确认手机解除关联。请在手机 WhatsApp「已关联的设备」中移除海桥客服。' : '';
    if (generation === this.generation) this.setStatus({ state: 'disconnected', qrDataUrl: null, phone: '', name: '', accountId: '', error, syncing: false });
    if (logoutError) throw new Error(error);
    return this.getStatus();
  }
}
