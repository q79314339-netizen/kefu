import wweb from 'whatsapp-web.js';

const privateId = value => typeof value === 'string' && /@(c\.us|lid)$/.test(value);
const countLimit = value => {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : null;
};
const recent = (chats, limit) => {
  const ordered = chats
    .filter(chat => chat && !chat.isGroup && privateId(chat.id?._serialized))
    .sort((a, b) => (Number(b.timestamp ?? b.t) || 0) - (Number(a.timestamp ?? a.t) || 0));
  return limit === null ? ordered : ordered.slice(0, limit);
};

/** Read only private-chat metadata, avoiding getChatModel's group/last-message work. */
export async function getRecentPrivateChats(client, { limit = null } = {}) {
  const maximum = countLimit(limit);
  if (maximum === 0) return [];
  if (typeof client?.pupPage?.evaluate === 'function') {
    try {
      const models = await client.pupPage.evaluate(maximum => {
        const collection = window.require('WAWebCollections')?.Chat;
        if (typeof collection?.getModelsArray !== 'function') throw new Error('Private chat cache unavailable');
        const rawChats = collection.getModelsArray();
        if (!Array.isArray(rawChats)) throw new Error('Private chat cache unavailable');
        const result = [];
        for (const chat of rawChats) {
          try {
            const serialized = typeof chat?.id === 'string' ? chat.id : chat?.id?._serialized;
            if (typeof serialized !== 'string' || !/@(c\.us|lid)$/.test(serialized)) continue;
            if (chat.groupMetadata || chat.isGroup) continue;
            const title = typeof chat.formattedTitle === 'string' ? chat.formattedTitle : typeof chat.name === 'string' ? chat.name : serialized;
            let cacheVersion = String(Number(chat.t ?? chat.timestamp) || 0);
            try { const cached = chat.msgs?.getModelsArray?.(); if (Array.isArray(cached)) cacheVersion += ':' + cached.map(m => `${m.id?.id || ''}:${m.type || ''}:${String(m.body || m.caption || '').length}:${m.ack ?? ''}`).join('|'); } catch { /* Cache inspection must never hide readable chat metadata. */ }
            result.push({ id: { _serialized: serialized }, formattedTitle: title, t: Number(chat.t ?? chat.timestamp) || 0, unreadCount: Math.max(0, Number(chat.unreadCount) || 0), isGroup: false, cacheVersion });
          } catch { /* A malformed cached chat must not hide other private chats. */ }
        }
        const ordered = result.sort((a, b) => b.t - a.t);
        return maximum === null ? ordered : ordered.slice(0, maximum);
      }, maximum);
      if (!Array.isArray(models)) throw new Error('Private chat cache unavailable');
      return recent(models, maximum).map(model => Object.assign(new wweb.Chat(client, {
        id: { _serialized: model.id._serialized },
        formattedTitle: typeof model.formattedTitle === 'string' ? model.formattedTitle : '',
        t: Number(model.t ?? model.timestamp) || 0,
        unreadCount: Math.max(0, Number(model.unreadCount) || 0),
        isGroup: false,
      }), { cacheVersion: typeof model.cacheVersion === 'string' ? model.cacheVersion : '' }));
    } catch { /* Older or changed browser runtimes may need the public API fallback. */ }
  }
  try {
    const chats = await client.getChats();
    if (!Array.isArray(chats)) throw new Error('Private chat list unavailable');
    return recent([...chats], maximum);
  } catch {
    throw new Error('WhatsApp 客户私聊暂时无法读取，请稍后重新同步。');
  }
}

/** Every private chat currently available to the connected WhatsApp client. */
export const getAllPrivateChats = client => getRecentPrivateChats(client, { limit: null });

/** Cached-only fallback; null/default returns all currently cached messages. */
export async function getCachedPrivateMessages(client, chat, { limit = null } = {}) {
  const maximum = countLimit(limit);
  if (maximum === 0) return [];
  const chatId = chat?.id?._serialized;
  if (!privateId(chatId) || chat?.isGroup || typeof client?.pupPage?.evaluate !== 'function') {
    throw new Error('WhatsApp 当前私聊的缓存记录暂时无法读取。');
  }
  try {
    const models = await client.pupPage.evaluate(async (chatId, maximum) => {
      const collection = window.require('WAWebCollections')?.Chat;
      if (typeof collection?.get !== 'function') throw new Error('Private message cache unavailable');
      let rawChat;
      try { rawChat = collection.get(chatId); } catch {}
      if (!rawChat) {
        try {
          const wid = window.require('WAWebWidFactory').createWid(chatId);
          rawChat = collection.get(wid);
        } catch {}
      }
      if (!rawChat || rawChat.groupMetadata || rawChat.isGroup || typeof rawChat.msgs?.getModelsArray !== 'function' || typeof window.WWebJS?.getMessageModel !== 'function') {
        throw new Error('Private message cache unavailable');
      }
      const rawMessages = rawChat.msgs.getModelsArray();
      if (!Array.isArray(rawMessages)) throw new Error('Private message cache unavailable');
      const candidates = [];
      for (const message of rawMessages) {
        try { if (message && !message.isNotification) candidates.push({ message, timestamp: Number(message.t) || 0 }); }
        catch { /* Skip malformed cached messages independently. */ }
      }
      candidates.sort((a, b) => b.timestamp - a.timestamp);
      const result = [];
      for (const candidate of candidates) {
        try {
          const model = await window.WWebJS.getMessageModel(candidate.message);
          if (!model?.id?._serialized || typeof model.id._serialized !== 'string') continue;
          result.push(model);
          if (maximum !== null && result.length >= maximum) break;
        } catch { /* One failed serializer must not discard the remaining history. */ }
      }
      return result.reverse();
    }, chatId, maximum);
    if (!Array.isArray(models)) throw new Error('Private message cache unavailable');
    const messages = [];
    for (const model of maximum === null ? models : models.slice(-maximum)) {
      try {
        if (!model?.id?._serialized) continue;
        messages.push(new wweb.Message(client, model));
      } catch { /* Keep usable public Message instances even if one model is bad. */ }
    }
    return messages;
  } catch {
    throw new Error('WhatsApp 当前私聊的缓存记录暂时无法读取。');
  }
}

/**
 * Read one earlier page using the same loader as the installed Chat.fetchMessages.
 * exhausted only describes this provider's empty-array/null/undefined end signal,
 * not phone-wide historical completeness. The caller owns timeouts, retries and
 * ID deduplication. Provider exceptions remain failures, never end signals.
 */
export async function fetchEarlierPrivateMessages(client, chat) {
  const safeError = 'WhatsApp 当前私聊的较早记录暂时无法读取，请稍后重新同步。';
  const chatId = chat?.id?._serialized;
  if (!privateId(chatId) || chat?.isGroup || typeof client?.pupPage?.evaluate !== 'function') throw new Error(safeError);
  try {
    const page = await client.pupPage.evaluate(async chatId => {
      const wid = value => {
        if (typeof value === 'string') return value;
        if (typeof value?._serialized === 'string') return value._serialized;
        if (typeof value?.user === 'string' && typeof value?.server === 'string') return `${value.user}@${value.server}`;
        return null;
      };
      const collection = window.require('WAWebCollections')?.Chat;
      if (typeof collection?.get !== 'function') throw new Error('Private history provider unavailable');
      let rawChat;
      try { rawChat = collection.get(chatId); } catch {}
      if (!rawChat) {
        try { rawChat = collection.get(window.require('WAWebWidFactory').createWid(chatId)); } catch {}
      }
      if (!rawChat || rawChat.groupMetadata || rawChat.isGroup || (wid(rawChat.id) && wid(rawChat.id) !== chatId)) throw new Error('Private history chat unavailable');
      const loader = window.require('WAWebChatLoadMessages');
      if (typeof loader?.loadEarlierMsgs !== 'function' || typeof window.WWebJS?.getMessageModel !== 'function') throw new Error('Private history provider unavailable');
      const loaded = await loader.loadEarlierMsgs({ chat: rawChat });
      // The installed Chat.fetchMessages treats a nullish loader result as the
      // normal end of available history. Preserve that supported provider signal.
      if (loaded === null || loaded === undefined) return { models: [], loadedCount: 0, exhausted: true };
      if (!Array.isArray(loaded)) throw new Error('Private history provider returned an invalid page');
      const models = [];
      let notifications = 0, wrongPeer = false;
      for (const raw of loaded) {
        try {
          if (raw?.isNotification) { notifications++; continue; }
          const model = await window.WWebJS.getMessageModel(raw);
          if (!model?.id?._serialized || typeof model.id._serialized !== 'string') continue;
          const remote = wid(model.id.remote);
          const directionalPeer = wid(model.id.fromMe === true ? model.to : model.id.fromMe === false ? model.from : null);
          if ((remote && remote !== chatId) || (directionalPeer && directionalPeer !== chatId)) { wrongPeer = true; continue; }
          models.push(model);
        } catch { /* A broken serializer must not discard other usable models. */ }
      }
      if (wrongPeer) throw new Error('Private history page belongs to a different chat');
      if (loaded.length > notifications && models.length === 0) throw new Error('Private history page could not be serialized');
      models.sort((a, b) => (Number(a.t) || 0) - (Number(b.t) || 0));
      return { models, loadedCount: loaded.length, exhausted: loaded.length === 0 };
    }, chatId);
    if (!page || !Array.isArray(page.models) || !Number.isInteger(page.loadedCount) || page.loadedCount < 0 || page.exhausted !== (page.loadedCount === 0)) throw new Error('Invalid private history page');
    const messages = [];
    for (const model of page.models) {
      try { if (typeof model?.id?._serialized === 'string' && model.id._serialized) messages.push(new wweb.Message(client, model)); }
      catch { /* Keep usable public Message objects when one malformed model fails. */ }
    }
    if (page.models.length && !messages.length) throw new Error('Invalid private history models');
    return { messages, loadedCount: page.loadedCount, exhausted: page.exhausted };
  } catch {
    throw new Error(safeError);
  }
}
