/** Match the pinned SDK's download path, forwarding MIME required by current WA Web. */
export async function downloadWhatsAppMedia(client, externalId, maximumBytes = 100 * 1024 * 1024) {
  const result = await client.pupPage.evaluate(async (id, maximum) => {
    const collection = window.require('WAWebCollections').Msg;
    const msg = collection.get(id) || (await collection.getMessagesById([id]))?.messages?.[0];
    if (!msg || !['image', 'video', 'sticker'].includes(msg.type) || !msg.mediaData || msg.mediaData.mediaStage === 'REUPLOADING') return null;
    if (Number(msg.size) > maximum) return { tooLarge: true };
    if (msg.mediaData.mediaStage !== 'RESOLVED') await msg.downloadMedia({ downloadEvenIfExpensive: true, rmrReason: 1 });
    if (/ERROR|FETCHING/.test(msg.mediaData.mediaStage)) return null;
    const qpl = { addAnnotations() { return this; }, addPoint() { return this; } };
    try {
      const bytes = await window.require('WAWebDownloadManager').downloadManager.downloadAndMaybeDecrypt({
        directPath: msg.directPath, encFilehash: msg.encFilehash, filehash: msg.filehash,
        mediaKey: msg.mediaKey, mediaKeyTimestamp: msg.mediaKeyTimestamp, type: msg.type,
        mimetype: msg.mimetype, signal: new AbortController().signal, downloadQpl: qpl,
      });
      if (bytes.byteLength > maximum) return { tooLarge: true };
      return { data: await window.WWebJS.arrayBufferToBase64Async(bytes), mimetype: msg.mimetype };
    } catch (cause) { if ([404, 410].includes(cause?.status)) return null; throw new Error('WhatsApp media unavailable'); }
  }, externalId, maximumBytes);
  if (result?.tooLarge) throw Object.assign(new Error('Media too large'), { status: 413, publicMessage: '附件超过 100 MB，暂不支持预览' });
  return result;
}
