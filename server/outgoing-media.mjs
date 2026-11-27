/** Apply the upstream Msg/MediaData ID collision fix to the pinned SDK runtime. */
export async function installOutgoingMediaCompatibility(client) {
  if (typeof client?.pupPage?.evaluate !== 'function') return false;
  const source = await client.pupPage.evaluate(() => {
    const send = window.WWebJS?.sendMessage;
    if (typeof send !== 'function') throw new Error('Media sender unavailable');
    return send.__haiqiaoCorrelatedMediaId ? null : send.toString();
  });
  if (source === null) return false;
  const boundary = "// Bot's won't reply if canonicalUrl is set (linking)";
  if (!source.includes('const message = {') || source.split(boundary).length !== 2 || source.indexOf('const message = {') > source.indexOf(boundary)) throw new Error('Unsupported media sender');
  let patched = source.includes('delete message.__x_id') ? source : source.replace(boundary, `delete message.__x_id;\n        ${boundary}`);
  const idFactory = "const newId = await window.require('WAWebMsgKey').newId();";
  if (!patched.includes(idFactory)) throw new Error('Unsupported media message identity');
  patched = patched.replace(idFactory, `const newId = options.extraOptions?.__haiqiaoMessageId || await window.require('WAWebMsgKey').newId();\n        if (options.extraOptions) delete options.extraOptions.__haiqiaoMessageId;`);
  // A DevTools expression follows the SDK's injection path. In-page eval is
  // blocked by WhatsApp CSP; no page policy or browser sandbox is changed.
  return client.pupPage.evaluate(`(() => { const send = (${patched}); Object.defineProperty(send, '__haiqiaoCorrelatedMediaId', { value: true }); window.WWebJS.sendMessage = send; return true; })()`);
}

/** Reserve an exact native message key without adding or sending any message. */
export async function reserveOutgoingMediaId(client, chatId) {
  return client.pupPage.evaluate(async target => {
    const chat = await window.WWebJS.getChat(target, { getAsModel: false });
    if (!chat || chat.isGroup || chat.groupMetadata) throw new Error('Private recipient unavailable');
    const remote = chat.id?._serialized || (chat.id?.user != null && chat.id?.server ? `${chat.id.user}@${chat.id.server}` : '');
    if (!/^\d+@(c\.us|lid)$/.test(remote)) throw new Error('Private recipient unavailable');
    const Key = window.require('WAWebMsgKey'), messageId = await Key.newId();
    const prefs = window.require('WAWebUserPrefsMeUser');
    const from = chat.id.isLid() ? prefs.getMaybeMeLidUser() : prefs.getMaybeMePnUser();
    const key = new Key({ from, to: chat.id, id: messageId, participant: undefined, selfDir: 'out' });
    const externalId = typeof key._serialized === 'string' ? key._serialized : key.toString();
    if (typeof messageId !== 'string' || !messageId || messageId.length > 128 || externalId !== `true_${remote}_${messageId}`) throw new Error('Message identity unavailable');
    return { messageId, externalId };
  }, chatId);
}
