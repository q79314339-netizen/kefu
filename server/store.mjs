import { DatabaseSync } from 'node:sqlite';
import { randomUUID, randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { isSystemMessage, isPendingContent, systemMessageSQL } from './message-types.mjs';

const iso = (value = Date.now()) => new Date(value).toISOString();
const id = () => randomUUID();
const json = (value, fallback) => { try { return JSON.parse(value); } catch { return fallback; } };
export const hashToken = token => createHash('sha256').update(token).digest('hex');
const dayFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
const day = date => dayFormatter.format(new Date(date));

export function createStore(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'crm.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE, password TEXT NOT NULL, role TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS contacts (id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', notes TEXT NOT NULL DEFAULT '', is_demo INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE, chat_id TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'open', assignee_id TEXT REFERENCES users(id), unread INTEGER NOT NULL DEFAULT 0, is_demo INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, external_id TEXT UNIQUE, client_id TEXT UNIQUE, body TEXT NOT NULL, direction TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'chat', status TEXT NOT NULL, author_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS messages_conversation ON messages(conversation_id, created_at);
    CREATE INDEX IF NOT EXISTS contacts_phone ON contacts(phone);
    CREATE INDEX IF NOT EXISTS sessions_expiration ON sessions(expires_at);`);
  const tx = fn => { db.exec('BEGIN IMMEDIATE'); try { const value = fn(); db.exec('COMMIT'); return value; } catch (error) { db.exec('ROLLBACK'); throw error; } };
  tx(() => {
    const fields = new Set(db.prepare('PRAGMA table_info(messages)').all().map(field => field.name));
    if (!fields.has('original_text')) db.exec('ALTER TABLE messages ADD COLUMN original_text TEXT');
    if (!fields.has('translation_language')) db.exec('ALTER TABLE messages ADD COLUMN translation_language TEXT');
  });
  const getSetting = (key, fallback = null) => { const row = db.prepare('SELECT value FROM settings WHERE key=?').get(key); return row ? json(row.value, fallback) : fallback; };
  const setSetting = (key, value) => db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value));
  const userView = user => user && ({ id: user.id, name: user.name, email: user.email, role: user.role });
  const contactView = row => row && ({ id: row.id, name: row.name, phone: row.phone, email: row.email, tags: json(row.tags, []), notes: row.notes, isDemo: !!row.is_demo, createdAt: row.created_at, updatedAt: row.updated_at });
  const messageView = row => row && ({ id: row.id, externalId: row.external_id, body: row.body, direction: row.direction, type: row.type, createdAt: row.created_at, status: row.status, authorName: row.author_name, ...(row.original_text !== null && row.original_text !== undefined ? { originalText: row.original_text, translationLanguage: row.translation_language } : {}), ...(typeof row.client_id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.client_id) ? { clientRequestId: row.client_id } : {}) });
  const conversationView = row => row && ({ id: row.id, contactId: row.contact_id, name: row.name, phone: row.phone, tags: json(row.tags, []), lastMessage: row.last_message || '', unread: row.unread, status: row.status, assigneeId: row.assignee_id, createdAt: row.created_at, updatedAt: row.updated_at, isDemo: !!row.is_demo, channel: 'whatsapp' });
  const conversationSQL = `SELECT c.*,p.name,p.phone,p.tags,(SELECT body FROM messages m WHERE m.conversation_id=c.id AND m.type NOT IN (${systemMessageSQL}) ORDER BY created_at DESC,rowid DESC LIMIT 1) last_message FROM conversations c JOIN contacts p ON p.id=c.contact_id`;
  const findConversation = convId => db.prepare(`${conversationSQL} WHERE c.id=?`).get(convId);
  const hashPassword = password => { const salt = randomBytes(16).toString('hex'); return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`; };
  const createUser = ({ name, email, password, role = 'agent' }) => {
    const userId = id();
    db.prepare('INSERT INTO users(id,name,email,password,role,created_at) VALUES(?,?,?,?,?,?)').run(userId, name, email.toLowerCase(), hashPassword(password), role, iso());
    return userView(db.prepare('SELECT * FROM users WHERE id=?').get(userId));
  };
  const createContact = ({ name, phone = '', email = '', tags = [], notes = '', isDemo = false }) => {
    const contactId = id(), now = iso();
    db.prepare('INSERT INTO contacts(id,name,phone,email,tags,notes,is_demo,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(contactId, name || phone || 'WhatsApp 联系人', phone, email, JSON.stringify(tags), notes, Number(isDemo), now, now);
    return contactView(db.prepare('SELECT * FROM contacts WHERE id=?').get(contactId));
  };
  const ensureConversation = ({ chatId, phone = '', name = '', isDemo = false, createdAt }) => {
    let row = db.prepare('SELECT * FROM conversations WHERE chat_id=?').get(chatId);
    if (row) return conversationView(findConversation(row.id));
    let contact = phone && db.prepare('SELECT * FROM contacts WHERE phone=? AND is_demo=? LIMIT 1').get(phone, Number(isDemo));
    if (!contact) contact = createContact({ phone, name, isDemo });
    const convId = id(), now = createdAt || iso();
    db.prepare('INSERT INTO conversations(id,contact_id,chat_id,is_demo,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(convId, contact.id, chatId, Number(isDemo), now, now);
    return conversationView(findConversation(convId));
  };
  const updateMessage = (messageId, values) => {
    const existing = db.prepare('SELECT * FROM messages WHERE id=?').get(messageId);
    if (!existing) return null;
    const externalId = values.externalId ?? existing.external_id;
    if (existing.external_id && externalId !== existing.external_id) throw Object.assign(new Error('发送消息标识不一致，已保留设备确认的记录'), { status: 409 });
    // A device echo can arrive before sendText resolves. Merge the echo into the pending row.
    const duplicate = externalId && db.prepare('SELECT * FROM messages WHERE external_id=? AND id<>?').get(externalId, messageId);
    if (duplicate && (duplicate.direction !== existing.direction || duplicate.body !== existing.body || (duplicate.client_id && duplicate.client_id !== existing.client_id))) throw Object.assign(new Error('发送消息标识已用于另一条消息'), { status: 409 });
    const ranks = { pending: 0, sent: 1, delivered: 2, read: 3 };
    let nextStatus = values.status ?? existing.status;
    if (nextStatus === 'failed' && (ranks[existing.status] ?? -1) >= 1) nextStatus = existing.status;
    if (ranks[existing.status] !== undefined && ranks[nextStatus] !== undefined && ranks[existing.status] > ranks[nextStatus]) nextStatus = existing.status;
    if (duplicate && ranks[duplicate.status] > (ranks[nextStatus] ?? -1)) nextStatus = duplicate.status;
    db.exec('SAVEPOINT reconcile_message');
    try {
      if (duplicate) db.prepare('DELETE FROM messages WHERE id=?').run(duplicate.id);
      db.prepare('UPDATE messages SET external_id=?,status=?,created_at=? WHERE id=?').run(externalId, nextStatus, values.createdAt ?? existing.created_at, messageId);
      db.exec('RELEASE reconcile_message');
    } catch (error) { db.exec('ROLLBACK TO reconcile_message'); db.exec('RELEASE reconcile_message'); throw error; }
    return messageView(db.prepare('SELECT * FROM messages WHERE id=?').get(messageId));
  };
  const addMessage = (convId, { body, direction, type = 'chat', status = 'sent', externalId = null, clientId = null, authorName = '', createdAt = iso(), unread = false, reopen = false, reconcilePending = true, originalText = null, translationLanguage = null }) => {
    if (externalId) { const old = db.prepare('SELECT * FROM messages WHERE external_id=?').get(externalId); if (old) return { message: messageView(old), inserted: false }; }
    if (clientId) { const old = db.prepare('SELECT * FROM messages WHERE client_id=?').get(clientId); if (old) return { message: messageView(old), inserted: false, conversationId: old.conversation_id }; }
    if (direction === 'out' && externalId && reconcilePending) {
      // A delayed device echo can follow a local transport failure. Only merge
      // one recent unclaimed send; historical or ambiguous matches stay separate
      // until an exact external ID is returned by the transport.
      const time = new Date(createdAt).getTime();
      const candidates = db.prepare("SELECT * FROM messages WHERE conversation_id=? AND body=? AND direction='out' AND status IN ('pending','failed') AND external_id IS NULL AND created_at>=? AND created_at<=? ORDER BY created_at,rowid").all(convId, body, iso(time - 120000), iso(time + 5000));
      if (candidates.length === 1) return { message: updateMessage(candidates[0].id, { externalId, status, createdAt }), inserted: false, changed: true };
    }
    const messageId = id();
    db.prepare('INSERT INTO messages(id,conversation_id,external_id,client_id,body,direction,type,status,author_name,created_at,original_text,translation_language) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(messageId, convId, externalId, clientId, body, direction, type, status, authorName, createdAt, originalText, translationLanguage);
    db.prepare('UPDATE conversations SET updated_at=MAX(updated_at,?),unread=unread+?,status=CASE WHEN ? THEN \'open\' ELSE status END WHERE id=?').run(createdAt, Number(unread), Number(reopen), convId);
    return { message: messageView(db.prepare('SELECT * FROM messages WHERE id=?').get(messageId)), inserted: true };
  };
  const ackStatus = ack => Number(ack) < 0 ? 'failed' : Number(ack) >= 3 ? 'read' : Number(ack) >= 2 ? 'delivered' : Number(ack) >= 1 ? 'sent' : 'pending';
  const ingest = event => tx(() => {
    if (!event.externalId || !event.chatId || event.isGroup || isSystemMessage(event)) return null;
    const old = db.prepare('SELECT * FROM messages WHERE external_id=?').get(event.externalId);
    if (old) {
      const becameReadable = (isPendingContent(old) || isSystemMessage(old)) && !isPendingContent(event);
      const updateContent = becameReadable || (event.isEdit === true && old.body !== event.body);
      if (updateContent) {
        db.prepare('UPDATE messages SET body=?,type=?,original_text=NULL,translation_language=NULL WHERE id=?').run(event.body || '', event.type || 'chat', old.id);
        if (becameReadable && old.direction === 'in' && !event.isHistorical) db.prepare("UPDATE conversations SET unread=unread+1,status='open' WHERE id=?").run(old.conversation_id);
      }
      const message = old.direction === 'out' ? updateMessage(old.id, { status: ackStatus(event.ack ?? 1) }) : messageView(old);
      const current = updateContent ? messageView(db.prepare('SELECT * FROM messages WHERE id=?').get(old.id)) : message;
      return { conversationId: old.conversation_id, message: current, inserted: false, changed: updateContent || message.status !== old.status, becameReadable };
    }
    const createdAt = iso(Number.isFinite(event.timestamp) ? event.timestamp : Date.now());
    const conv = ensureConversation({ chatId: event.chatId, phone: event.phone || '', name: event.name || '', createdAt });
    const result = addMessage(conv.id, { body: event.body || (event.type === 'chat' ? '' : `[${event.type || '媒体消息'}]`), direction: event.direction === 'out' ? 'out' : 'in', type: event.type || 'chat', status: event.direction === 'out' ? ackStatus(event.ack ?? 1) : 'received', externalId: event.externalId, createdAt, unread: event.direction !== 'out' && !event.isHistorical && !isPendingContent(event), reopen: event.direction !== 'out' && !event.isHistorical && !isPendingContent(event), authorName: event.direction === 'out' ? 'WhatsApp' : event.name || '', reconcilePending: !event.isHistorical && (!event.type || event.type === 'chat') });
    return { ...result, conversationId: conv.id };
  });
  const stats = () => {
    const conversations = db.prepare('SELECT c.*,u.name assignee FROM conversations c LEFT JOIN users u ON u.id=c.assignee_id WHERE c.is_demo=0').all();
    const messages = db.prepare(`SELECT m.direction,m.created_at FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.is_demo=0 AND m.direction<>'note' AND m.status NOT IN ('pending','failed') AND m.type NOT IN (${systemMessageSQL})`).all();
    const today = day(Date.now()), days = Array.from({ length: 7 }, (_, index) => { const date = day(Date.now() - (6 - index) * 86400000); return { date, inbound: 0, outbound: 0 }; });
    let inboundToday = 0, outboundToday = 0;
    for (const message of messages) { const date = day(message.created_at), bucket = days.find(item => item.date === date); if (bucket) bucket[message.direction === 'in' ? 'inbound' : 'outbound']++; if (date === today) { if (message.direction === 'in') inboundToday++; else outboundToday++; } }
    const team = db.prepare('SELECT id,name FROM users ORDER BY created_at').all().map(user => ({ name: user.name, open: conversations.filter(c => c.assignee_id === user.id && c.status === 'open').length, resolved: conversations.filter(c => c.assignee_id === user.id && c.status === 'resolved').length }));
    return { totalContacts: db.prepare('SELECT COUNT(*) count FROM contacts WHERE is_demo=0').get().count, openConversations: conversations.filter(c => c.status === 'open').length, unreadMessages: conversations.reduce((n, c) => n + c.unread, 0), messagesToday: inboundToday + outboundToday, inboundToday, outboundToday, resolvedConversations: conversations.filter(c => c.status === 'resolved').length, daily: days, team, channels: [{ name: 'WhatsApp', count: conversations.length }] };
  };
  return {
    db, close: () => db.close(), transaction: tx, getSetting, setSetting,
    setupRequired: () => db.prepare('SELECT COUNT(*) count FROM users').get().count === 0,
    setup: ({ workspaceName, ...user }) => tx(() => { if (db.prepare('SELECT COUNT(*) count FROM users').get().count) throw Object.assign(new Error('系统已完成初始化'), { status: 409 }); const result = createUser({ ...user, role: 'admin' }); setSetting('workspaceName', workspaceName); return result; }),
    createUser,
    verifyUser: (email, password) => { const row = db.prepare('SELECT * FROM users WHERE email=? COLLATE NOCASE').get(email); const [salt, hash] = row ? row.password.split(':') : ['00000000000000000000000000000000', '00'.repeat(64)]; const candidate = scryptSync(password, salt, 64); return timingSafeEqual(candidate, Buffer.from(hash, 'hex')) && row ? userView(row) : null; },
    team: () => db.prepare('SELECT * FROM users ORDER BY created_at').all().map(userView),
    createSession: userId => { const token = randomBytes(32).toString('hex'); db.prepare('DELETE FROM sessions WHERE expires_at<?').run(Date.now()); db.prepare('INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,?)').run(hashToken(token), userId, Date.now() + 7 * 86400000); return token; },
    session: token => { if (!token) return null; return userView(db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires_at>?').get(hashToken(token), Date.now())); },
    deleteSession: token => { if (token) db.prepare('DELETE FROM sessions WHERE token=?').run(hashToken(token)); },
    contact: contactId => contactView(db.prepare('SELECT * FROM contacts WHERE id=?').get(contactId)),
    contacts: (query = '') => db.prepare('SELECT * FROM contacts ORDER BY updated_at DESC').all().map(contactView).filter(c => `${c.name} ${c.phone} ${c.email} ${c.tags.join(' ')}`.toLowerCase().includes(query.toLowerCase())),
    createContact,
    updateContact: (contactId, values) => {
      const old = db.prepare('SELECT * FROM contacts WHERE id=?').get(contactId);
      if (!old) return null;
      if (values.phone !== undefined && values.phone !== old.phone && db.prepare('SELECT id FROM conversations WHERE contact_id=? LIMIT 1').get(contactId)) {
        throw Object.assign(new Error('已有会话的客户号码不可修改，新号码请新建会话。'), { status: 409 });
      }
      const current = contactView(old), next = { ...current, ...values };
      db.prepare('UPDATE contacts SET name=?,phone=?,email=?,tags=?,notes=?,updated_at=? WHERE id=?').run(next.name, next.phone, next.email, JSON.stringify(next.tags), next.notes, iso(), contactId);
      return contactView(db.prepare('SELECT * FROM contacts WHERE id=?').get(contactId));
    },
    ensureConversation: values => tx(() => ensureConversation(values)),
    conversation: convId => conversationView(findConversation(convId)),
    conversationRaw: convId => db.prepare('SELECT * FROM conversations WHERE id=?').get(convId),
    conversations: ({ filter = 'all', query = '', userId } = {}) => db.prepare(`${conversationSQL} ORDER BY c.updated_at DESC`).all().filter(c => (filter !== 'unread' || c.unread > 0) && (filter !== 'mine' || c.assignee_id === userId) && (filter !== 'unassigned' || !c.assignee_id) && (filter !== 'resolved' || c.status === 'resolved') && `${c.name} ${c.phone} ${c.last_message || ''}`.toLowerCase().includes(query.toLowerCase())).map(conversationView),
    updateConversation: (convId, values) => { const old = db.prepare('SELECT * FROM conversations WHERE id=?').get(convId); if (!old) return null; db.prepare('UPDATE conversations SET status=?,assignee_id=?,unread=? WHERE id=?').run(values.status ?? old.status, values.assigneeId === undefined ? old.assignee_id : values.assigneeId, values.read ? 0 : old.unread, convId); return conversationView(findConversation(convId)); },
    messages: convId => db.prepare(`SELECT * FROM messages WHERE conversation_id=? AND type NOT IN (${systemMessageSQL}) ORDER BY created_at,rowid`).all(convId).map(messageView),
    message: messageId => messageView(db.prepare('SELECT * FROM messages WHERE id=?').get(messageId)),
    conversationMessage: (convId, messageId) => messageView(db.prepare('SELECT * FROM messages WHERE conversation_id=? AND id=?').get(convId, messageId)),
    recentIncomingText: convId => db.prepare("SELECT id,body,type FROM messages WHERE conversation_id=? AND direction='in' AND type='chat' ORDER BY created_at DESC,rowid DESC LIMIT 12").all(convId),
    mediaMessage: messageId => db.prepare('SELECT m.id,m.external_id,m.type,m.direction,c.chat_id,c.is_demo FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE m.id=?').get(messageId),
    messageByClientId: clientId => { const row = db.prepare('SELECT * FROM messages WHERE client_id=?').get(clientId); return row && { ...messageView(row), conversationId: row.conversation_id }; },
    addMessage, updateMessage, ingest,
    acknowledge: ({ externalId, ack }) => { const row = db.prepare('SELECT * FROM messages WHERE external_id=?').get(externalId); if (!row) return null; const next = ackStatus(ack), ranks = { failed: -1, pending: 0, sent: 1, delivered: 2, read: 3 }; if (next === 'failed' || ranks[next] > (ranks[row.status] ?? -1)) return updateMessage(row.id, { status: next }); return messageView(row); },
    quickReplies: () => getSetting('quickReplies', []),
    setQuickReplies: items => { const result = items.map(item => ({ id: item.id || id(), title: item.title, body: item.body })); setSetting('quickReplies', result); return result; },
    automation: () => getSetting('automation', { enabled: false, keywords: [], reply: '', cooldownSeconds: 300 }),
    stats,
    demo: () => tx(() => {
      const existing = db.prepare('SELECT COUNT(*) count FROM conversations WHERE is_demo=1').get().count;
      if (existing) return { created: 0, count: existing };
      const examples = [ ['林女士', 'demo-001', '你好，请问这款产品还有库存吗？', ['高意向', '待跟进']], ['Alex Chen', 'demo-002', 'Hi, could you send me the latest product catalog?', ['新客户']], ['王先生', 'demo-003', '订单已经收到，谢谢！', ['已成交']], ['Maria Garcia', 'demo-004', 'Can you help me check the shipping status?', ['售后']] ];
      for (const [index, [name, phone, text, tags]] of examples.entries()) {
        const conv = ensureConversation({ chatId: `${phone}@demo`, phone, name, isDemo: true });
        db.prepare('UPDATE contacts SET tags=? WHERE id=?').run(JSON.stringify(tags), conv.contactId);
        addMessage(conv.id, { body: text, direction: 'in', status: 'demo', createdAt: iso(Date.now() - (4 - index) * 600000), unread: index < 2 });
        if (index === 2) db.prepare("UPDATE conversations SET status='resolved' WHERE id=?").run(conv.id);
      }
      return { created: 4, count: 4 };
    }),
    clearDemo: () => tx(() => { const count = db.prepare('SELECT COUNT(*) count FROM conversations WHERE is_demo=1').get().count; db.prepare('DELETE FROM contacts WHERE is_demo=1').run(); return { removed: count }; }),
  };
}
