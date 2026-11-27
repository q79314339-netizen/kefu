import { createQuoteEngine } from './quote.mjs';

const agentName = 'AI 客服';
const wantsHuman = /转(?:接)?人工|人工客服|找(?:人|客服)|投诉|human\s*(?:agent|support)?|talk\s+to\s+(?:a\s+)?(?:person|agent)|real\s+person/i;
const stamp = () => new Date().toISOString();

/** Owns real-time AI work; historical records and manual previews never enter it. */
export function createAIController({ store, service, send, broadcast = () => {}, isReady = () => false, accountKey = () => '', debounceMs = 800, quoteEngine, downloadMedia, quoteFetch } = {}) {
  // 报价决策优先于 DeepSeek：只有显式传入 quoteEngine 或 downloadMedia 时才启用，
  // 不传时保持原有行为（图片/视频消息不触发 AI，现有测试不受影响）。
  const quote = quoteEngine || (typeof downloadMedia === 'function' ? createQuoteEngine({ store, fetchImpl: quoteFetch, downloadMedia }) : null);
  const jobs = new Map(), active = new Set();
  let closed = false, revision = 0;
  const getState = id => ({ mode: 'auto', reason: '', replyCount: 0, ...store.getSetting(`aiConversation:${id}`, {}), processing: jobs.has(id) });
  const save = (id, values) => { const { processing, ...old } = getState(id); const next = { ...old, ...values, updatedAt: stamp() }; store.setSetting(`aiConversation:${id}`, next); broadcast(); return getState(id); };
  const cancel = id => { const job = jobs.get(id); if (job) clearTimeout(job.timer); jobs.delete(id); };
  const handoff = (id, reason, values = {}) => { cancel(id); return save(id, { mode: 'human', reason, lastAction: 'handoff', ...values }); };
  const setMode = (id, mode) => {
    if (!['auto', 'human'].includes(mode)) throw Object.assign(new Error('AI 接待模式无效'), { status: 422 });
    if (mode === 'auto' && !service.isEnabled()) throw Object.assign(new Error('请管理员先完成配置并启用 AI 客服'), { status: 409 });
    cancel(id);
    return save(id, { mode, reason: mode === 'human' ? '客服已人工接管' : '', lastAction: mode === 'human' ? 'handoff' : 'resumed', lastError: '' });
  };
  const latest = (id, direction) => store.messages(id).filter(m => m.direction === direction && !['failed', 'pending'].includes(m.status)).at(-1)?.id || '';
  const current = (id, job) => !closed && jobs.get(id) === job && job.revision === revision && service.isEnabled() && getState(id).mode === 'auto' && isReady() && accountKey() === job.account && latest(id, 'in') === job.inbound;
  const finish = (id, job) => { if (jobs.get(id) === job) { jobs.delete(id); broadcast(); } };
  const pump = () => {
    if (closed || active.size >= 2) return;
    for (const [id, job] of jobs) {
      if (active.size >= 2) break;
      if (job.waiting && !active.has(id)) { job.waiting = false; active.add(id); void run(id, job).finally(() => { active.delete(id); pump(); }); }
    }
  };
  const run = async (id, job) => {
    try {
      if (!current(id, job)) return;
      const state = getState(id), settings = service.getSettings();
      if (state.replyCount >= settings.maxRepliesPerConversation) { handoff(id, '本会话已达到 AI 自动回复上限，请人工继续处理'); return; }
      const beforeOut = latest(id, 'out');
      const conv = store.conversation(id);
      if (!conv || conv.isDemo || conv.status === 'resolved') return;
      // 报价决策先走：能确定报价/挖需求问题/成交步骤时直接发该回复，跳过 DeepSeek；
      // 不能确定时回落 DeepSeek。图片/视频不走 DeepSeek（它看不到图）。
      if (quote) {
        let decision = { action: 'none' };
        try {
          decision = await quote.handle({
            conversationId: id, phone: conv.phone || '', text: job.body || '', type: job.type || 'chat',
            externalId: job.externalId, chatId: job.chatId || '',
            messages: store.messages(id).filter(m => m.direction !== 'note' && !['failed', 'pending'].includes(m.status)).slice(-12),
          });
        } catch { decision = { action: 'none' }; }
        if (!current(id, job)) return;
        if (decision.action === 'handoff') { handoff(id, decision.handoffReason || '请人工处理'); return; }
        if (decision.action === 'reply' && decision.reply?.trim()) {
          if (latest(id, 'out') !== beforeOut) { handoff(id, '客服已发送新消息，交由人工继续处理'); return; }
          await send(conv, decision.reply, { name: agentName }, `ai:${job.externalId}`, { shouldSend: () => current(id, job) && latest(id, 'out') === beforeOut });
          if (!closed && jobs.get(id) === job) save(id, { lastAction: 'replied', lastReplyAt: Date.now(), replyCount: getState(id).replyCount + 1, lastError: '', reason: '' });
          return;
        }
        if ((job.type === 'image' || job.type === 'video')) return;
      }
      const decision = await service.generate({ messages: store.messages(id).filter(m => m.direction !== 'note' && !['failed', 'pending'].includes(m.status)).slice(-12) });
      if (!current(id, job)) return;
      if (latest(id, 'out') !== beforeOut) { handoff(id, '客服已发送新消息，交由人工继续处理'); return; }
      if (decision.action !== 'reply' || !decision.reply?.trim()) { handoff(id, decision.reason || 'AI 无法可靠回答，请人工处理'); return; }
      if (!conv || conv.isDemo || conv.status === 'resolved') return;
      // The application send path persists and deduplicates exactly like a
      // human send. Never retry a send automatically after an uncertain result.
      await send(conv, decision.reply, { name: agentName }, `ai:${job.externalId}`, { shouldSend: () => current(id, job) && latest(id, 'out') === beforeOut });
      if (!closed && jobs.get(id) === job) save(id, { lastAction: 'replied', lastReplyAt: Date.now(), replyCount: getState(id).replyCount + 1, lastError: '', reason: '' });
    } catch {
      if (!closed && jobs.get(id) === job) handoff(id, 'AI 回复未能完成，请人工检查后继续处理', { lastError: 'AI 回复失败，已停止本会话自动回复' });
    } finally { finish(id, job); }
  };
  const onIncoming = (event, result) => {
    const isMedia = event.type === 'image' || event.type === 'video';
    if (closed || !result?.inserted || !service.isEnabled() || !isReady() || event.direction !== 'in' || event.isHistorical || event.isGroup) return;
    // 文字消息必须有正文；图片/视频只有在报价引擎可用时才触发（走图搜），否则保持原有不触发行为。
    if (event.type === 'chat' && !event.body?.trim()) return;
    if (isMedia && !quote) return;
    if (!['chat', 'image', 'video'].includes(event.type)) return;
    const id = result.conversationId, conv = store.conversation(id);
    if (!conv || conv.isDemo || conv.status === 'resolved' || getState(id).mode === 'human') return;
    if (!isMedia && wantsHuman.test(event.body)) { handoff(id, '客户要求人工服务'); return; }
    if (!jobs.has(id) && jobs.size >= 100) { handoff(id, 'AI 正在处理较多会话，请人工接待'); return; }
    cancel(id);
    const settings = service.getSettings(), previous = getState(id);
    const wait = Math.max(debounceMs, (Number(previous.lastReplyAt) || 0) + settings.cooldownSeconds * 1000 - Date.now());
    const rawChatId = typeof store.conversationRaw === 'function' ? store.conversationRaw(id)?.chat_id : '';
    const phoneDigits = String(conv.phone || '').replace(/\D/g, '');
    const job = { revision, account: accountKey(), inbound: latest(id, 'in'), externalId: event.externalId, waiting: false, timer: null, type: event.type, body: event.body || '', chatId: rawChatId || (phoneDigits ? `${phoneDigits}@c.us` : '') };
    jobs.set(id, job);
    job.timer = setTimeout(() => { if (jobs.get(id) !== job) return; job.waiting = true; pump(); }, wait).unref();
    broadcast();
  };
  const onOutgoing = (event, result) => {
    if (!closed && service.isEnabled() && !event.isHistorical && event.direction === 'out' && result?.message?.authorName !== agentName && result?.conversationId) handoff(result.conversationId, '客服已发送消息，交由人工继续处理');
  };
  const reset = () => { revision++; for (const id of jobs.keys()) cancel(id); broadcast(); };
  const close = () => { closed = true; revision++; for (const id of jobs.keys()) cancel(id); };
  return { getState, setMode, handoff, onIncoming, onOutgoing, reset, close, quote };
}
