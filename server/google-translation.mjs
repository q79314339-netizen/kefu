import { mkdirSync, readFileSync, openSync, writeFileSync, fsyncSync, closeSync, renameSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { validateTranslationInput, normalizeTranslationLanguage, canonicalDetectedLanguage, detectionText, usefulLanguageDetection } from './translation.mjs';
import { fetchGoogleTranslation } from './google-network.mjs';

// Google Cloud Basic v2: official fixed endpoints; credentials never enter URLs.
// https://docs.cloud.google.com/translate/docs/reference/rest/v2/translate
// https://docs.cloud.google.com/docs/authentication/api-keys-use
const ENDPOINT = 'https://translation.googleapis.com/language/translate/v2';
const TEST_TEXT = 'Hello, how are you?';
const MAX_BATCH = 128;
const MAX_OUTPUT = 24000;
const TIMEOUT_MS = 30000;
// Common references returned by the text endpoint; uncommon names stay literal.
// Decode references as characters only; no DOM, markup parser, or HTML rendering.
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const messages = {
  GOOGLE_KEY_INVALID: '请输入有效的 Google Cloud Translation API 密钥。',
  GOOGLE_NOT_CONFIGURED: '请管理员先配置并验证 Google Cloud Translation API 密钥。',
  GOOGLE_AUTH_FAILED: 'Google 翻译验证失败，请检查密钥权限及 Cloud Translation API 配置。',
  GOOGLE_QUOTA: 'Google 翻译额度或请求频率受限，请稍后重试。',
  GOOGLE_PERSIST_FAILED: 'Google 翻译密钥未能保存，请检查本地数据目录后重试。',
  TRANSLATION_FAILED: 'Google 翻译暂时无法完成，请稍后重试。',
  TRANSLATION_INVALID_RESULT: 'Google 翻译未返回有效的纯文本译文，请重试。',
  TRANSLATION_CANCELLED: '本次翻译已取消，请重新操作。',
  TRANSLATION_TIMEOUT: 'Google 翻译请求超时，请稍后重试。',
  TRANSLATION_CONFIG_CHANGED: 'Google 翻译配置已更新，请重新操作。',
  TRANSLATION_CLOSED: 'Google 翻译服务暂不可用，请稍后重试。',
};
const failure = (code, status = 502) => Object.assign(new Error(messages[code] || messages.TRANSLATION_FAILED), { code: Object.hasOwn(messages, code) ? code : 'TRANSLATION_FAILED', status, publicMessage: messages[code] || messages.TRANSLATION_FAILED });
const validKey = key => typeof key === 'string' && key.length > 0 && key.length <= 4096 && /^[\x21-\x7e]+$/.test(key);

function decodeEntities(value) {
  return value.replace(/&(#(?:x[0-9a-f]+|[0-9]+)|[a-z][a-z0-9]*);/gi, (match, name) => {
    if (name[0] !== '#') return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : match;
    let code = name[1]?.toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    if (!Number.isSafeInteger(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) throw failure('TRANSLATION_INVALID_RESULT');
    if ((code < 32 && code !== 9) || (code >= 0x7f && code <= 0x9f)) throw failure('TRANSLATION_INVALID_RESULT');
    return String.fromCodePoint(code);
  });
}

function linePlan(text) {
  const lines = text.split(/\r\n|\r|\n/), separators = text.match(/\r\n|\r|\n/g) || [];
  const indices = lines.flatMap((line, index) => line.trim() ? [index] : []);
  return { lines, separators, indices };
}

export function createGoogleTranslationService({ dataDir, fetchImpl = fetchGoogleTranslation } = {}) {
  if (typeof dataDir !== 'string' || !dataDir.trim()) throw new Error('Google 翻译配置存储不可用。');
  const directory = path.resolve(dataDir), secretFile = path.join(directory, 'google-translation-secret.json');
  let apiKey = '', closed = false, revision = 0, saveEpoch = 0;
  const pending = new Set();
  try { const saved = JSON.parse(readFileSync(secretFile, 'utf8')); if (validKey(saved.apiKey)) apiKey = saved.apiKey; } catch {}
  const getSettings = () => ({ configured: !closed && !!apiKey });
  const check = context => {
    if (closed) throw failure('TRANSLATION_CLOSED', 503);
    if (context.saveTicket !== undefined && context.saveTicket !== saveEpoch) throw failure('TRANSLATION_CONFIG_CHANGED', 409);
    if (context.expectedRevision !== undefined && context.expectedRevision !== revision) throw failure('TRANSLATION_CONFIG_CHANGED', 409);
    if (context.signal?.aborted) throw failure('TRANSLATION_CANCELLED', 409);
    if (context.timedOut) throw failure('TRANSLATION_TIMEOUT');
  };
  const abortAll = () => { for (const context of pending) context.controller.abort(); };
  const run = async (key, options, operation) => {
    const controller = new AbortController();
    const context = { controller, signal: options.signal, expectedRevision: options.expectedRevision, saveTicket: options.saveTicket, timedOut: false };
    check(context);
    if (typeof fetchImpl !== 'function') throw failure('TRANSLATION_FAILED');
    const onExternalAbort = () => controller.abort();
    options.signal?.addEventListener?.('abort', onExternalAbort, { once: true });
    let rejectAbort;
    const abortResult = new Promise((_, reject) => { rejectAbort = reject; });
    const onAbort = () => { try { check(context); rejectAbort(failure('TRANSLATION_FAILED')); } catch (error) { rejectAbort(error); } };
    controller.signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => { context.timedOut = true; controller.abort(); }, TIMEOUT_MS);
    timer.unref?.(); pending.add(context);
    const post = async (suffix, payload) => {
      check(context);
      let response;
      try {
        response = await fetchImpl(ENDPOINT + suffix, { method: 'POST', redirect: 'error', signal: controller.signal, headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Goog-Api-Key': key }, body: JSON.stringify(payload) });
      } catch { check(context); throw failure('TRANSLATION_FAILED'); }
      check(context);
      if (!response?.ok) throw failure([401, 403].includes(response?.status) ? 'GOOGLE_AUTH_FAILED' : response?.status === 429 ? 'GOOGLE_QUOTA' : 'TRANSLATION_FAILED', response?.status === 429 ? 429 : 502);
      let result;
      try { result = await response.json(); } catch { check(context); throw failure('TRANSLATION_INVALID_RESULT'); }
      check(context);
      if (result?.error) throw failure('TRANSLATION_FAILED');
      return result;
    };
    try { return await Promise.race([Promise.resolve().then(() => operation(post, context)), abortResult]); }
    finally { clearTimeout(timer); pending.delete(context); controller.signal.removeEventListener('abort', onAbort); options.signal?.removeEventListener?.('abort', onExternalAbort); }
  };
  const translateUsingKey = async (key, input, options = {}) => {
    const request = validateTranslationInput(input);
    const source = input.sourceLanguage == null ? null : normalizeTranslationLanguage(input.sourceLanguage);
    if (source === request.targetLanguage) return request.text;
    return run(key, { ...options, signal: input.signal || options.signal }, async post => {
      const plan = linePlan(request.text), resultLines = [...plan.lines];
      let outputLength = 0;
      for (let offset = 0; offset < plan.indices.length; offset += MAX_BATCH) {
        const indices = plan.indices.slice(offset, offset + MAX_BATCH);
        const payload = { q: indices.map(index => plan.lines[index]), target: request.targetLanguage, format: 'text', ...(source ? { source } : {}) };
        const response = await post('', payload), translations = response?.data?.translations;
        if (!Array.isArray(translations) || translations.length !== indices.length) throw failure('TRANSLATION_INVALID_RESULT');
        for (let index = 0; index < indices.length; index++) {
          const raw = translations[index]?.translatedText;
          if (typeof raw !== 'string' || !raw.trim() || raw.length > MAX_OUTPUT || raw.includes(key)) throw failure('TRANSLATION_INVALID_RESULT');
          const value = decodeEntities(raw);
          if (!value.trim() || /[\r\n\u0000]/.test(value) || value.includes(key) || (outputLength += value.length) > MAX_OUTPUT) throw failure('TRANSLATION_INVALID_RESULT');
          resultLines[indices[index]] = value;
        }
      }
      const text = resultLines.map((line, index) => line + (plan.separators[index] || '')).join('');
      if (text.length > MAX_OUTPUT) throw failure('TRANSLATION_INVALID_RESULT');
      return text;
    });
  };
  const persist = key => {
    let temporary = null, handle = null;
    try {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      if (!key) { try { unlinkSync(secretFile); } catch (error) { if (error.code !== 'ENOENT') throw error; } return; }
      temporary = path.join(directory, '.google-translation-' + randomUUID() + '.tmp');
      handle = openSync(temporary, 'wx', 0o600);
      writeFileSync(handle, JSON.stringify({ apiKey: key }) + '\n', 'utf8'); fsyncSync(handle); closeSync(handle); handle = null;
      renameSync(temporary, secretFile); temporary = null;
    } catch { throw failure('GOOGLE_PERSIST_FAILED', 500); }
    finally { if (handle !== null) { try { closeSync(handle); } catch {} } if (temporary) { try { unlinkSync(temporary); } catch {} } }
  };
  return {
    getSettings,
    isConfigured: () => !closed && !!apiKey,
    async saveSettings(input, { signal } = {}) {
      if (closed) throw failure('TRANSLATION_CLOSED', 503);
      if (signal?.aborted) throw failure('TRANSLATION_CANCELLED', 409);
      if (!input || typeof input !== 'object' || Array.isArray(input) || (input.clearApiKey !== undefined && typeof input.clearApiKey !== 'boolean') || (input.apiKey !== undefined && typeof input.apiKey !== 'string')) throw failure('GOOGLE_KEY_INVALID', 422);
      const candidate = input.apiKey?.trim() || '';
      if ((candidate && !validKey(candidate)) || (candidate && input.clearApiKey)) throw failure('GOOGLE_KEY_INVALID', 422);
      const ticket = ++saveEpoch;
      for (const context of pending) if (context.saveTicket !== undefined) context.controller.abort();
      if (input.clearApiKey) { persist(''); apiKey = ''; revision++; abortAll(); return getSettings(); }
      if (!candidate) { if (!apiKey) throw failure('GOOGLE_KEY_INVALID', 422); return getSettings(); }
      await translateUsingKey(candidate, { text: TEST_TEXT, targetLanguage: 'zh-CN', sourceLanguage: 'en', signal }, { saveTicket: ticket });
      check({ saveTicket: ticket, signal });
      // No await between the version check and atomic commit: a stale verify can
      // never overwrite a newer save or restore a key after it was cleared.
      persist(candidate); apiKey = candidate; revision++; abortAll(); return getSettings();
    },
    async test({ signal } = {}) {
      if (closed) throw failure('TRANSLATION_CLOSED', 503);
      if (!apiKey) throw failure('GOOGLE_NOT_CONFIGURED', 409);
      return { translation: await translateUsingKey(apiKey, { text: TEST_TEXT, targetLanguage: 'zh-CN', sourceLanguage: 'en', signal }, { expectedRevision: revision }), provider: 'google' };
    },
    async translate(input = {}) {
      if (closed) throw failure('TRANSLATION_CLOSED', 503);
      if (input.signal?.aborted) throw failure('TRANSLATION_CANCELLED', 409);
      if (!apiKey) throw failure('GOOGLE_NOT_CONFIGURED', 409);
      return translateUsingKey(apiKey, input, { expectedRevision: revision });
    },
    async detectLanguage(input = {}) {
      const text = detectionText(input), signal = typeof input === 'string' ? undefined : input.signal;
      if (closed) throw failure('TRANSLATION_CLOSED', 503);
      if (signal?.aborted) throw failure('TRANSLATION_CANCELLED', 409);
      if (!apiKey || !usefulLanguageDetection(text)) return null;
      try {
        return await run(apiKey, { signal, expectedRevision: revision }, async post => {
          const result = await post('/detect', { q: [text] }), rows = result?.data?.detections;
          if (!Array.isArray(rows) || rows.length !== 1 || !Array.isArray(rows[0]) || !rows[0].length) return null;
          const codes = rows[0].map(row => canonicalDetectedLanguage(row?.language));
          // confidence/isReliable are deprecated; Google recommends no thresholds:
          // https://docs.cloud.google.com/translate/docs/reference/rest/v2/detect
          return codes.every(Boolean) && new Set(codes).size === 1 ? codes[0] : null;
        });
      } catch (error) { if (signal?.aborted || closed) throw error; return null; }
    },
    close() { if (closed) return; closed = true; revision++; saveEpoch++; abortAll(); },
  };
}

