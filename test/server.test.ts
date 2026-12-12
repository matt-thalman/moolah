import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import type { InjectOptions } from 'fastify';
import { AppKey } from '../src/server/appKey.ts';
import { openDataFolder } from '../src/server/dataFolder.ts';
import { createServer } from '../src/server/server.ts';
import { openStore } from '../src/server/store.ts';
import { memoryKeyStore, temporaryFolder } from './helpers.ts';

const HOST = '127.0.0.1:4783';
const ORIGIN = `http://${HOST}`;

async function startApp(t: TestContext) {
  const store = await openStore(openDataFolder(temporaryFolder()), memoryKeyStore());
  const app = await createServer({
    store,
    port: 4783,
    token: 'launch-token',
    dev: false,
    diskEncryption: () => 'on',
  });
  t.after(async () => {
    await app.close();
    store.db.close();
  });

  const send = (url: string, options: InjectOptions = {}) =>
    app.inject({ url, ...options, headers: { host: HOST, ...options.headers } });
  const launch = await send('/launch?token=launch-token');
  const cookie = String(launch.headers['set-cookie']).split(';')[0] ?? '';
  return { store, send, launch, cookie };
}

test('the launch link signs the browser in', async (t) => {
  const { send, launch, cookie } = await startApp(t);
  assert.equal(launch.statusCode, 302);
  assert.match(String(launch.headers['set-cookie']), /HttpOnly; SameSite=Strict/);
  const status = await send('/api/status', { headers: { cookie } });
  assert.equal(status.statusCode, 200);
  assert.equal(status.json().recoveryKeySaved, false);
  assert.equal(status.headers['cache-control'], 'no-store');
});

test('the API needs a session', async (t) => {
  const { send, cookie } = await startApp(t);
  assert.equal((await send('/launch?token=wrong')).statusCode, 401);
  assert.equal((await send('/launch')).statusCode, 401);
  assert.equal((await send('/api/status')).statusCode, 401);
  const wrong = { cookie: `${cookie.split('=')[0]}=wrong` };
  assert.equal((await send('/api/status', { headers: wrong })).statusCode, 401);
});

test('other websites cannot use the API, even with the session cookie', async (t) => {
  const { send, cookie } = await startApp(t);
  const rebinding = { cookie, host: 'evil.example:4783' };
  assert.equal((await send('/api/status', { headers: rebinding })).statusCode, 403);

  for (const origin of ['https://evil.example', 'http://localhost:3000', 'null']) {
    const headers = { cookie, origin };
    assert.equal((await send('/api/status', { headers })).statusCode, 403);
    assert.equal((await send('/api/backups', { method: 'POST', headers })).statusCode, 403);
  }
  const noOrigin = await send('/api/recovery-key', { method: 'POST', headers: { cookie } });
  assert.equal(noOrigin.statusCode, 403);
});

test('the recovery key can be shown, confirmed and used', async (t) => {
  const { store, send, cookie } = await startApp(t);
  const headers = { cookie, origin: ORIGIN };
  const shown = await send('/api/recovery-key', { method: 'POST', headers });
  assert.ok(AppKey.fromRecoveryKey(shown.json().recoveryKey).equals(store.key));
  await send('/api/recovery-key/saved', { method: 'POST', headers });
  const status = await send('/api/status', { headers });
  assert.equal(status.json().recoveryKeySaved, true);
});

test('a backup can be made from the app', async (t) => {
  const { send, cookie } = await startApp(t);
  const headers = { cookie, origin: ORIGIN };
  assert.equal((await send('/api/backups', { method: 'POST', headers })).statusCode, 204);
  assert.equal((await send('/api/status', { headers })).json().backups.length, 1);
});
