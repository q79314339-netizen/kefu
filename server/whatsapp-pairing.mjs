import { setTimeout as delay } from 'node:timers/promises';

const origin = 'https://web.whatsapp.com';
const isLoginPage = value => {
  const url = URL.parse(value);
  return url?.origin === origin && /^\/login\/?$/.test(url.pathname);
};

async function readLoginQr(page) {
  return page.evaluate(() => {
    if (location.origin !== 'https://web.whatsapp.com' || !/^\/login\/?$/.test(location.pathname)) return null;
    const canvas = document.querySelector('[data-testid="link-device-qr-code"][data-ref] canvas');
    if (!canvas?.getClientRects().length || !canvas.width || !canvas.height || canvas.width > 512 || canvas.height > 512) return null;
    return canvas.toDataURL('image/png');
  });
}

export function withWhatsAppWebPairing(Client, { pollMs = 1000, firstQrTimeoutMs = 45000, refreshTimeoutMs = 90000 } = {}) {
  return class extends Client {
    pairingTask = null;

    async inject() {
      if (this.pairingTask) return this.pairingTask;
      const page = this.pupPage;
      if (!isLoginPage(page.url())) return super.inject();

      // The SDK installs its navigation listener after the first inject returns.
      // Watch the official login page here so the first post-scan navigation is seen.
      const task = this.finishWebPairing(page);
      this.pairingTask = task;
      try { await task; }
      finally { if (this.pairingTask === task) this.pairingTask = null; }
    }

    async finishWebPairing(page) {
      let lastQr = null;
      let deadline = Date.now() + firstQrTimeoutMs;
      try {
        while (!page.isClosed() && isLoginPage(page.url())) {
          // The document can disappear between observing the URL and evaluating.
          const qr = await readLoginQr(page).catch(() => null);
          if (qr?.startsWith('data:image/png;base64,') && qr !== lastQr) {
            lastQr = qr;
            deadline = Date.now() + refreshTimeoutMs;
            this.emit('web-login-qr', qr);
          } else if (Date.now() >= deadline) {
            if (page.isClosed() || !isLoginPage(page.url())) break;
            this.emit('web-login-error', 'WhatsApp 页面未显示新的二维码，请点击重新连接。');
            return;
          }
          await delay(pollMs, undefined, { ref: false });
        }
        if (page.isClosed()) return;
        if (URL.parse(page.url())?.origin !== origin) {
          this.emit('web-login-error', 'WhatsApp 登录页意外跳转，请重新连接。');
          return;
        }
        this.emit('web-login-complete');
        await page.waitForFunction(() => {
          try { return Boolean(window.require?.('WAWebSocketModel')?.Socket); }
          catch { return false; }
        }, { polling: 250, timeout: this.options.authTimeoutMs || 45000 });
        if (page.isClosed()) return;
        let authenticated = false;
        const markAuthenticated = () => { authenticated = true; };
        this.once('authenticated', markAuthenticated);
        try {
          await super.inject();
          // The chat app can finish syncing before the SDK subscribes to changes.
          if (!authenticated && !page.isClosed()) await page.evaluate(async () => {
            if (window.require?.('WAWebSocketModel')?.Socket?.hasSynced && !window.WWebJS && typeof window.onAppStateHasSyncedEvent === 'function') {
              await window.onAppStateHasSyncedEvent();
            }
          });
        } finally { this.off('authenticated', markAuthenticated); }
      } catch {
        if (!page.isClosed()) this.emit('web-login-error', 'WhatsApp 关联后的加载未完成，请在手机查看关联状态后重试。');
      }
    }
  };
}
