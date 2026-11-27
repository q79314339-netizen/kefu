import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { withWhatsAppWebPairing } from '../server/whatsapp-pairing.mjs';

const qrImage = suffix => `data:image/png;base64,${suffix}`;

class FakeClient extends EventEmitter {
  options = {};
  injections = 0;

  async inject() { this.injections++; }
}

test('official login QR changes are forwarded and chat initialization runs once after navigation', async t => {
  const keepAlive = setTimeout(() => {}, 1000);
  t.after(() => clearTimeout(keepAlive));
  const PairingClient = withWhatsAppWebPairing(FakeClient, { pollMs: 1 });
  const client = new PairingClient();
  let location = new URL('https://web.whatsapp.com/login/');
  let reads = 0;
  let completions = 0;
  const screenshots = [];
  const socket = { hasSynced: true };
  const window = {
    require: () => ({ Socket: socket }),
    onAppStateHasSyncedEvent: async () => { completions++; client.emit('authenticated'); },
  };
  const document = {
    querySelector(selector) {
      assert.match(selector, /link-device-qr-code/);
      return { width: 228, height: 228, getClientRects: () => [{}], toDataURL: () => qrImage(++reads >= 3 ? 'BBBB' : 'AAAA') };
    },
  };
  const evaluate = expression => runInNewContext(`(${expression.toString()})()`, { location, document, window });
  client.pupPage = { url: () => location.href, isClosed: () => false, evaluate, async waitForFunction(expression) { assert.ok(evaluate(expression)); } };
  client.on('web-login-qr', image => {
    screenshots.push(image);
    if (screenshots.length === 2) location = new URL('https://web.whatsapp.com/');
  });
  let transitioned = false;
  client.on('web-login-complete', () => { transitioned = true; });
  await Promise.all([client.inject(), client.inject()]);
  assert.deepEqual(screenshots, [qrImage('AAAA'), qrImage('BBBB')]);
  assert.equal(transitioned, true);
  assert.equal(client.injections, 1);
  assert.equal(completions, 1);
});

test('the original SDK path still initializes a restored session', async () => {
  const PairingClient = withWhatsAppWebPairing(FakeClient);
  const client = new PairingClient();
  client.pupPage = { url: () => 'https://web.whatsapp.com/' };
  await client.inject();
  assert.equal(client.injections, 1);
});
