import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, stat, unlink } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';

export const mediaTypes = new Set(['image', 'video', 'sticker']);
const maximumBytes = 100 * 1024 * 1024;
const error = (status, message) => Object.assign(new Error(message), { status });
const mimeFor = (type, mime) => {
  const value = String(mime || '').split(';')[0].trim().toLowerCase();
  const allowed = type === 'video' ? ['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime', 'video/3gpp'] : ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];
  if (!allowed.includes(value)) throw error(415, '此附件的格式暂不支持预览');
  return value;
};

/** Media is private, lazily retrieved and addressed only by an opaque message ID. */
export function createMediaCache({ dataDir, download }) {
  const root = path.join(dataDir, 'media'), pending = new Map();
  return {
    async get(message) {
      const key = createHash('sha256').update(message.external_id).digest('hex');
      const file = path.join(root, `${key}.bin`), metadata = path.join(root, `${key}.json`);
      try {
        const info = JSON.parse(await readFile(metadata, 'utf8')), stored = await stat(file);
        if (Number.isSafeInteger(info.size) && info.size > 0 && info.size <= maximumBytes && stored.size === info.size) return { file, size: info.size, mime: mimeFor(message.type, info.mime) };
      } catch { /* Incomplete or invalid caches can be downloaded again. */ }
      if (pending.has(key)) return pending.get(key);
      if (pending.size >= 3) throw error(429, '正在加载其他附件，请稍后重试');
      const task = (async () => {
        let media;
        try { media = await download(message); }
        catch (cause) { throw error([409, 413, 415].includes(cause.status) ? cause.status : 502, [409, 413, 415].includes(cause.status) && cause.publicMessage ? cause.publicMessage : '附件暂时无法读取，请确认 WhatsApp 已连接后重试'); }
        if (!media?.data) throw error(410, 'WhatsApp 暂未提供此附件，可能已过期。请在手机打开原附件后重试，或请对方重新发送');
        const mime = mimeFor(message.type, media.mimetype);
        if (typeof media.data !== 'string' || media.data.length > Math.ceil(maximumBytes / 3) * 4) throw error(413, '附件超过 100 MB，暂不支持预览');
        const buffer = Buffer.from(media.data, 'base64');
        if (!buffer.length) throw error(410, '附件内容为空，请稍后重试');
        if (buffer.length > maximumBytes) throw error(413, '附件超过 100 MB，暂不支持预览');
        await mkdir(root, { recursive: true });
        const temporary = path.join(root, `${randomUUID()}.tmp`);
        try { await writeFile(temporary, buffer, { mode: 0o600 }); await rename(temporary, file); }
        finally { await unlink(temporary).catch(() => {}); }
        await writeFile(metadata, JSON.stringify({ mime, size: buffer.length }), { mode: 0o600 });
        return { file, mime, size: buffer.length };
      })().finally(() => pending.delete(key));
      pending.set(key, task); return task;
    },
  };
}

export function mediaRange(header, size) {
  if (header === undefined) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return false;
  let start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  let end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start || (!match[1] && Number(match[2]) === 0)) return false;
  return { start, end };
}

export function streamMedia(request, response, media) {
  const range = mediaRange(request.headers.range, media.size);
  const headers = { 'Content-Type': media.mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', 'Content-Disposition': 'inline', 'Cross-Origin-Resource-Policy': 'same-origin' };
  if (range === false) { response.writeHead(416, { ...headers, 'Content-Range': `bytes */${media.size}`, 'Content-Length': 0 }); response.end(); return; }
  const length = range ? range.end - range.start + 1 : media.size;
  response.writeHead(range ? 206 : 200, { ...headers, 'Content-Length': length, ...(range ? { 'Content-Range': `bytes ${range.start}-${range.end}/${media.size}` } : {}) });
  if (request.method === 'HEAD') { response.end(); return; }
  const source = createReadStream(media.file, range || {});
  source.once('error', () => response.destroy()); response.once('close', () => source.destroy()); source.pipe(response);
}
