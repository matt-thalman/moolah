import type { TestContext } from 'node:test';
import type { InjectOptions } from 'fastify';
import type { AppStatus } from '../src/core/api.ts';
import { openDataFolder } from '../src/server/dataFolder.ts';
import { memoryKeyStore } from '../src/server/keyStore.ts';
import type { PlaidAccount } from '../src/server/plaid.ts';
import { plaidSource } from '../src/server/plaidSetup.ts';
import { createServer } from '../src/server/server.ts';
import { openStore } from '../src/server/store.ts';
import { Syncer } from '../src/server/sync.ts';
import { FAKE_KEYS, FakePlaid } from './fakePlaid.ts';
import { temporaryFolder } from './helpers.ts';

export const HOST = '127.0.0.1:4783';
export const ORIGIN = `http://${HOST}`;

export async function startApp(
  t: TestContext,
  url = 'http://127.0.0.1:1',
  mode: AppStatus['mode'] = 'real',
) {
  const plaid = { name: 'sandbox', url } as const;
  const store = await openStore(openDataFolder(temporaryFolder()), memoryKeyStore());
  const syncer = new Syncer(store, () => plaidSource(store, plaid));
  const app = await createServer({
    store,
    port: 4783,
    token: 'launch-token',
    mode,
    plaid,
    syncer,
    diskEncryption: () => 'on',
  });
  t.after(async () => {
    // As when the app stops, so a sync still under way leaves the closed database alone.
    syncer.stop();
    await app.close();
    store.db.close();
  });

  const send = (url: string, options: InjectOptions = {}) =>
    app.inject({ url, ...options, headers: { host: HOST, ...options.headers } });
  const launch = await send('/launch?token=launch-token');
  const cookie = String(launch.headers['set-cookie']).split(';')[0] ?? '';
  const get = async (url: string) => (await send(url, { headers: { cookie } })).json();
  const post = (url: string, payload: object = {}) =>
    send(url, { method: 'POST', payload, headers: { cookie, origin: ORIGIN } });
  return { app, store, syncer, send, get, post, launch, cookie };
}

export async function startWithPlaid(t: TestContext) {
  const plaid = new FakePlaid();
  const app = await startApp(t, await plaid.start());
  t.after(() => plaid.stop());
  return { plaid, ...app };
}

export const CONNECT = {
  publicToken: 'public-bank',
  institution: { id: 'ins_1', name: 'Test Bank' },
  accounts: [{ name: 'Checking', mask: '1234' }],
};

/** Starts the app with one connected bank that has no transactions yet. */
export async function connectBank(t: TestContext, accounts: PlaidAccount[]) {
  const app = await startWithPlaid(t);
  const item = app.plaid.addItem('bank', accounts);
  await app.post('/api/plaid/keys', FAKE_KEYS);
  await app.syncer.sync((await app.post('/api/connections', CONNECT)).json().id);
  return { item, ...app };
}
