import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { serviceConfig, healthStatus, supervise } from '../server/service.mjs';

const tick = () => new Promise(resolve => setTimeout(resolve, 5));
const until = async predicate => { for (let i = 0; i < 100; i++) { if (predicate()) return; await tick(); } assert.fail('Service fixture did not settle'); };
class Worker extends EventEmitter {
  connected = true; messages = []; pid = 12345;
  send(message) { this.messages.push(message); this.connected = false; setImmediate(() => this.emit('exit', 0)); }
}

test('service configuration keeps runtime files under the configured data directory', () => {
  const config = serviceConfig({ PORT: '4321', DATA_DIR: 'fixture-data', HOST: '::1' }, process.cwd());
  assert.equal(config.dataDir, path.join(process.cwd(), 'fixture-data'));
  assert.equal(config.health, 'http://[::1]:4321/api/health'); assert.equal(config.url, 'http://[::1]:4321');
  assert.equal(path.dirname(config.lock), config.runtime);
  assert.throws(() => serviceConfig({ PORT: '0' })); assert.throws(() => serviceConfig({ PORT: 'bad' }));
});

test('readiness identifies this application and rejects an unrelated occupied port', async () => {
  const config = serviceConfig({}); let options;
  assert.equal(await healthStatus(config, async (url, value) => { assert.equal(url, config.health); options = value; return { ok: true, json: async () => ({ ok: true, service: 'haiqiao-crm' }) }; }), 'ready');
  assert.equal(options.redirect, 'error'); assert(options.signal);
  assert.equal(await healthStatus(config, async () => ({ ok: true, json: async () => ({ ok: true, service: 'other' }) })), 'occupied');
  assert.equal(await healthStatus(config, async () => ({ ok: true, json: async () => { throw new Error('HTML from another service'); } })), 'occupied');
  assert.equal(await healthStatus(config, async () => { throw new Error('offline'); }), 'offline');
});

test('supervisor restarts an unexpectedly exited worker and gracefully stops only its own child', async t => {
  const workers = [], states = []; let finished = 0;
  const supervisor = supervise({ launch: () => { const worker = new Worker(); workers.push(worker); return worker; }, isStopRequested: () => false, restartDelay: () => 5, pollMs: 5, onState: state => states.push(state.state), onFinish: () => { finished++; } });
  t.after(() => supervisor.stop());
  workers[0].emit('exit', 1); await until(() => workers.length === 2);
  supervisor.stop(); supervisor.stop(); await until(() => finished === 1);
  assert.deepEqual(workers[1].messages, [{ type: 'shutdown' }]); assert.equal(workers[0].messages.length, 0);
  assert.deepEqual(states, ['running', 'restarting', 'running', 'stopping']); assert.equal(finished, 1);
});

test('stop during restart backoff cancels the restart instead of launching another worker', async t => {
  let launches = 0, finished = 0; const first = new Worker();
  const supervisor = supervise({ launch: () => { launches++; return first; }, isStopRequested: () => false, restartDelay: () => 50, pollMs: 5, onFinish: () => { finished++; } });
  t.after(() => supervisor.stop()); first.emit('exit', 1); supervisor.stop();
  await until(() => finished === 1); await new Promise(resolve => setTimeout(resolve, 65)); assert.equal(launches, 1);
});

test('a local stop request uses graceful IPC rather than terminating an arbitrary process', async t => {
  const worker = new Worker(); let requested = false, finished = false;
  const supervisor = supervise({ launch: () => worker, isStopRequested: () => requested, pollMs: 5, onFinish: () => { finished = true; } });
  t.after(() => supervisor.stop()); requested = true; await until(() => finished);
  assert.deepEqual(worker.messages, [{ type: 'shutdown' }]); assert.equal(supervisor.stopping, true);
});

test('a child startup error followed by exit schedules one restart', async t => {
  const workers = []; let finished = false;
  const supervisor = supervise({ launch: () => { const worker = new Worker(); workers.push(worker); return worker; }, isStopRequested: () => false, restartDelay: () => 5, pollMs: 5, onFinish: () => { finished = true; } });
  t.after(() => supervisor.stop()); workers[0].emit('error', new Error('fixture')); workers[0].emit('exit', 1);
  await until(() => workers.length === 2); supervisor.stop(); await until(() => finished); assert.equal(workers.length, 2);
});
