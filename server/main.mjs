import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createApplication } from './app.mjs';
import { createLocalTranslator } from './local-translation.mjs';
import { WhatsAppChannel } from './whatsapp.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const envFile = path.join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
const dataDir = path.resolve(process.env.DATA_DIR || path.join(root, '.data'));
const channel = new WhatsAppChannel({ dataDir });
let lastChannelState = '', wasSyncing = false, lastSyncBucket = '';
channel.on('status', status => {
  if (status.syncing && !wasSyncing) { console.log('WhatsApp：正在同步全部客户会话'); lastSyncBucket = ''; }
  if (status.syncing && status.syncProgress) {
    const progress = status.syncProgress, bucket = `${progress.phase}:${Math.floor(progress.conversations / 25)}`;
    if (bucket !== lastSyncBucket) {
      lastSyncBucket = bucket;
      const phase = { index: '建立会话索引', cached: '读取缓存消息', history: '补全可用历史' }[progress.phase] || '同步';
      console.log(`WhatsApp：${phase} ${progress.conversations}/${progress.totalConversations} 个会话，已读取 ${progress.messages} 条消息。`);
    }
  }
  if (!status.syncing && wasSyncing) {
    const result = status.syncResult;
    console.log(result ? `WhatsApp：已处理 ${result.conversations} 个会话、${result.messages} 条消息；历史获取异常 ${result.failedConversations || 0} 个会话、未完成 ${result.incompleteConversations || 0} 个会话。` : `WhatsApp：${status.syncError || '会话同步已停止'}`);
  }
  wasSyncing = !!status.syncing;
  if (status.state === lastChannelState) return;
  lastChannelState = status.state;
  const labels = { disconnected: '已断开', connecting: '正在启动浏览器', qr: '真实二维码已生成，等待手机扫码', authenticated: '手机已授权，正在加载', ready: '已连接', error: '连接失败' };
  console.log(`WhatsApp：${labels[status.state] || status.state}${status.error ? `（${status.error}）` : ''}`);
});
const host = process.env.HOST || '127.0.0.1';
const appOrigin = process.env.APP_ORIGIN;
if (!['127.0.0.1', 'localhost', '::1'].includes(host) && !appOrigin) throw new Error('局域网或公网监听需要明确配置 APP_ORIGIN。');
const allowedHosts = ['localhost', '127.0.0.1', '[::1]'];
if (appOrigin) allowedHosts.push(new URL(appOrigin).hostname.toLowerCase());
const app = createApplication({ dataDir, channel, publicDir: path.join(root, 'public'), allowedHosts, appOrigin, fallbackTranslator: createLocalTranslator({ dataDir }) });
const port = Number(process.env.PORT || 3210);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 必须在 1–65535 之间');
app.server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? `端口 ${port} 已被占用，请打开已有工作台或更改 PORT。` : error.message);
  process.exitCode = 1;
  void stop(1);
});
app.server.listen(port, host, () => {
  const url = appOrigin || `http://${host === '0.0.0.0' ? '127.0.0.1' : host === '::1' ? '[::1]' : host}:${port}`;
  console.log(`海桥客服已启动：${url}\n首次打开请创建管理员，然后在「渠道集成」连接 WhatsApp。`);
  if (process.argv.includes('--connect-whatsapp')) channel.connect().catch(() => console.error('WhatsApp 连接未能启动，请在渠道页重试。'));
  if (process.argv.includes('--open')) {
    const browser = process.platform === 'win32'
      ? spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore', windowsHide: true })
      : spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' });
    browser.on('error', () => {});
    browser.unref();
  }
});
let closing = false;
async function stop(exitCode = 0) {
  if (closing) return;
  closing = true;
  const timer = setTimeout(() => process.exit(exitCode), 8000).unref();
  await channel.disconnect();
  await app.close();
  clearTimeout(timer);
  process.exit(exitCode);
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
process.on('message', message => { if (message?.type === 'shutdown') void stop(); });
process.on('disconnect', () => { if (process.send) void stop(); });
