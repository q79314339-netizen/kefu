/** Materialize IDs before browser objects cross the DevTools JSON boundary. */
export async function installMessageSerialization(client) {
  if (typeof client?.pupPage?.evaluate !== 'function') return false;
  return client.pupPage.evaluate(() => {
    const api = window.WWebJS;
    if (typeof api?.getMessageModel !== 'function') throw new Error('WhatsApp message serializer unavailable');
    if (api.getMessageModel.__haiqiaoMaterializedIds) return false;
    const original = api.getMessageModel;
    const bool = value => typeof value === 'boolean' ? value : value === 'true' ? true : value === 'false' ? false : null;
    const wid = value => {
      if (typeof value === 'string') return value;
      if (!value || typeof value !== 'object') return '';
      if (typeof value._serialized === 'string' && value._serialized) return value._serialized;
      if (value.user != null && typeof value.server === 'string') return `${value.user}@${value.server}`;
      try { const result = value.toString(); if (typeof result === 'string' && result.includes('@') && result !== '[object Object]') return result; } catch {}
      return '';
    };
    const serializedKey = key => {
      if (!key || typeof key !== 'object') return '';
      if (typeof key._serialized === 'string' && key._serialized) return key._serialized;
      try { const result = key.toString(); if (typeof result === 'string' && /^(true|false)_.+_.+/.test(result)) return result; } catch {}
      const remote = wid(key.remote);
      return remote && typeof key.id === 'string' && key.id ? `${bool(key.fromMe) === true}_${remote}_${key.id}` : '';
    };
    const wrapped = function(...args) {
      const message = args[0], serialized = original.apply(this, args);
      if (!serialized || typeof serialized !== 'object') return serialized;
      const model = { ...serialized };
      const rawKey = message?.id, key = model.id;
      const externalId = serializedKey(rawKey) || serializedKey(key);
      const remote = wid(rawKey?.remote) || wid(key?.remote);
      const fromMe = bool(key?.fromMe) ?? bool(rawKey?.fromMe) ?? externalId.startsWith('true_');
      if (externalId) {
        model.id = { ...(key && typeof key === 'object' ? key : {}),
          fromMe,
          id: key?.id || rawKey?.id,
          ...(remote ? { remote } : {}), _serialized: externalId };
      }
      for (const field of ['from', 'to', 'author']) {
        const serialized = wid(model[field]) || wid(message?.[field]);
        if (serialized) model[field] = serialized;
      }
      if (remote && fromMe && !wid(model.to)) model.to = remote;
      if (remote && !fromMe && !wid(model.from)) model.from = remote;
      return model;
    };
    Object.defineProperty(wrapped, '__haiqiaoMaterializedIds', { value: true });
    api.getMessageModel = wrapped;
    return true;
  });
}
