import { execFile } from 'node:child_process';
import { Agent, request } from 'node:https';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const googleOrigin = 'https://translation.googleapis.com';
const maxResponseBytes = 512 * 1024;
let proxyLookup;
let proxyExpiresAt = 0;

async function windowsProxy() {
  if (Date.now() >= proxyExpiresAt) {
    proxyExpiresAt = Date.now() + 30_000;
    const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const command = `[System.Net.WebRequest]::GetSystemWebProxy().GetProxy([Uri]'${googleOrigin}/').AbsoluteUri`;
    proxyLookup = run(powershell, ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, timeout: 3000, maxBuffer: 2048 })
      .then(({ stdout }) => {
        const url = URL.parse(stdout.trim());
        return url && ['http:', 'https:'].includes(url.protocol) && url.origin !== googleOrigin ? url.href : '';
      }).catch(() => '');
  }
  return proxyLookup;
}

export async function fetchGoogleTranslation(url, options) {
  if (new URL(url).origin !== googleOrigin) throw new Error('Invalid Google translation endpoint');
  const configured = process.env.HTTPS_PROXY || process.env.https_proxy;
  const proxy = configured || (process.platform === 'win32' ? await windowsProxy() : '');
  options.signal?.throwIfAborted();
  if (!proxy) return fetch(url, options);

  // Honor the existing proxy for Google only. The TLS connection still verifies
  // Google's certificate and the request does not follow redirects.
  const agent = new Agent({ proxyEnv: { HTTPS_PROXY: proxy, NO_PROXY: process.env.NO_PROXY || process.env.no_proxy || '' } });
  try {
    const response = await new Promise((resolve, reject) => {
      const outgoing = request(url, {
        agent, method: options.method, signal: options.signal,
        headers: { ...options.headers, 'Content-Length': Buffer.byteLength(options.body) },
      }, resolve);
      outgoing.on('error', reject);
      outgoing.end(options.body);
    });
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response) {
      bytes += chunk.length;
      if (bytes > maxResponseBytes) throw new Error('Google translation response is too large');
      chunks.push(chunk);
    }
    const status = response.statusCode;
    const payload = Buffer.concat(chunks).toString('utf8');
    return { status, ok: status >= 200 && status < 300, async json() { return JSON.parse(payload); } };
  } finally {
    agent.destroy();
  }
}
