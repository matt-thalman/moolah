import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConnectionInfo } from '../src/core/api.ts';
import { checkStatement } from '../src/core/statement.ts';
import { getAccessToken } from '../src/server/connections.ts';
import { migrate } from '../src/server/database.ts';
import { openDataFolder } from '../src/server/dataFolder.ts';
import { memoryKeyStore } from '../src/server/keyStore.ts';
import {
  PRODUCTION,
  requireEnvironment,
  SANDBOX,
  savePlaidKeys,
} from '../src/server/plaidSetup.ts';
import { openStore } from '../src/server/store.ts';
import { actionFor } from '../src/ui/connectionHealth.ts';
import { CONNECT, connectBank, startWithPlaid } from './app.ts';
import { FAKE_KEYS, FakePlaid, fakeAccount, fakeTransaction } from './fakePlaid.ts';
import { oldDatabase, temporaryFolder } from './helpers.ts';

const CHECKING = fakeAccount('checking', { name: 'Checking', mask: '1234' });
const count = (app: Awaited<ReturnType<typeof connectBank>>, table: string) =>
  app.store.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n;

test('test data and real data cannot be mixed up', async (t) => {
  const plaid = new FakePlaid();
  const url = await plaid.start();
  for (const [used, other] of [
    [SANDBOX, PRODUCTION],
    [PRODUCTION, SANDBOX],
  ] as const) {
    const store = await openStore(openDataFolder(temporaryFolder()), memoryKeyStore());
    t.after(() => store.db.close());
    // A new folder can become either one.
    requireEnvironment(store, used);
    requireEnvironment(store, other);
    const wrong = savePlaidKeys(store, { ...used, url }, { ...FAKE_KEYS, secret: 'wrong' });
    await assert.rejects(wrong, /the (Sandbox|Production) secret/);
    requireEnvironment(store, other);

    await savePlaidKeys(store, { ...used, url }, FAKE_KEYS);
    requireEnvironment(store, used);
    assert.throws(
      () => requireEnvironment(store, other),
      /This data folder holds (test|real) data/,
    );
  }
  await plaid.stop();
});

test('keys saved before real accounts were supported are known to be test keys', () => {
  for (const hasKeys of [true, false]) {
    const db = oldDatabase(4);
    if (hasKeys) db.exec("INSERT INTO secrets VALUES ('plaid-keys', x'00')");
    migrate(db);
    const saved = db.prepare("SELECT value FROM settings WHERE name = 'plaid-environment'").get();
    assert.equal(saved?.value, hasKeys ? 'sandbox' : undefined);
    db.close();
  }
});

test('disconnecting ends access at Plaid, and can keep the history', async (t) => {
  const app = await connectBank(t, [CHECKING]);
  const { item, plaid, store, syncer, get, post } = app;
  item.add(fakeTransaction('one'));
  await syncer.sync(1);

  assert.equal((await post('/api/connections/1/remove', { keepHistory: true })).statusCode, 204);
  assert.equal(plaid.items.has('bank'), false);
  assert.equal(getAccessToken(store.db, store.key, 1), undefined);
  const [connection] = await get('/api/connections');
  assert.notEqual(connection.disconnectedAt, null);
  assert.equal(connection.accounts.length, 1);
  assert.equal((await get('/api/transactions')).total, 1);

  // It is left alone from then on.
  const before = plaid.requests.length;
  await syncer.syncAll();
  assert.equal((await post('/api/connections/1/sync')).statusCode, 400);
  assert.equal((await post('/api/plaid/link-token', { connectionId: 1 })).statusCode, 400);
  assert.equal(plaid.requests.length, before);

  assert.equal((await post('/api/connections/1/remove', { keepHistory: false })).statusCode, 204);
  assert.deepEqual(await get('/api/connections'), []);
  for (const table of ['accounts', 'transactions', 'classifications', 'balance_snapshots']) {
    assert.equal(count(app, table), 0, table);
  }

  // Plaid doesn't give the first one back.
  plaid.addItem('again', [CHECKING]);
  const reconnect = { ...CONNECT, publicToken: 'public-again' };
  assert.equal((await post('/api/connections', reconnect)).statusCode, 201);
  assert.equal((await get('/api/status')).connectionsUsed, 2);
});

test('nothing is forgotten unless Plaid has ended the access', async (t) => {
  const { plaid, store, get, post } = await connectBank(t, [CHECKING]);
  plaid.failures.push({ path: '/item/remove', after: 0, code: 'INTERNAL_SERVER_ERROR' });
  const failed = await post('/api/connections/1/remove', { keepHistory: false });
  assert.equal(failed.statusCode, 502);
  assert.equal(getAccessToken(store.db, store.key, 1), 'access-bank');
  assert.equal((await get('/api/connections'))[0].accounts.length, 1);

  // Access that already ended on Plaid's side can still be cleared here.
  plaid.failures.push({ path: '/item/remove', after: 0, code: 'ITEM_NOT_FOUND' });
  const removed = await post('/api/connections/1/remove', { keepHistory: false });
  assert.equal(removed.statusCode, 204);
  assert.deepEqual(await get('/api/connections'), []);
});

test('a sync that finishes after disconnecting does not bring the history back', async (t) => {
  const app = await connectBank(t, [CHECKING]);
  const { item, plaid, syncer, post } = app;
  item.add(fakeTransaction('late'));
  const release = plaid.hold('/accounts/get');
  const syncing = syncer.sync(1);
  await release.reached;
  await post('/api/connections/1/remove', { keepHistory: false });
  release.now();
  await syncing;
  assert.equal(count(app, 'accounts'), 0);
  assert.equal(count(app, 'transactions'), 0);
});

test('running out of connections is explained', async (t) => {
  const { plaid, get, post } = await startWithPlaid(t);
  await post('/api/plaid/keys', FAKE_KEYS);
  plaid.addItem('bank', [CHECKING]);
  plaid.failures.push({
    path: '/item/public_token/exchange',
    after: 0,
    code: 'TRIAL_CONNECTION_LIMIT',
  });
  const refused = await post('/api/connections', CONNECT);
  assert.match(refused.json().error, /used every connection/);
  assert.equal((await get('/api/status')).connectionsUsed, 0);
});

test('accounts can be chosen again without a new connection', async (t) => {
  const { plaid, post } = await connectBank(t, [CHECKING]);
  await post('/api/plaid/link-token', { connectionId: 1, chooseAccounts: true });
  const request = plaid.requests.at(-1)?.body;
  assert.equal(request?.access_token, 'access-bank');
  assert.deepEqual(request?.update, { account_selection_enabled: true });

  await post('/api/plaid/link-token', { connectionId: 1 });
  assert.equal('update' in (plaid.requests.at(-1)?.body ?? {}), false);
});

test('the user is told when a connection needs them', async (t) => {
  const { item, syncer, get } = await connectBank(t, [CHECKING]);
  const read = async (): Promise<ConnectionInfo> => (await get('/api/connections'))[0];
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  assert.equal(actionFor(await read()), undefined);

  item.consentExpiresAt = inDays(60);
  await syncer.sync(1);
  assert.equal((await read()).consentExpiresAt, item.consentExpiresAt);
  assert.equal(actionFor(await read()), undefined);
  item.consentExpiresAt = inDays(5);
  await syncer.sync(1);
  assert.equal(actionFor(await read()), 'sign-in');

  const healthy = { ...(await read()), consentExpiresAt: null };
  const actions = ['ITEM_LOGIN_REQUIRED', 'ITEM_NOT_FOUND', 'UNREACHABLE', 'toString'].map(
    (problem) => actionFor({ ...healthy, problem }),
  );
  assert.deepEqual(actions, ['sign-in', 'replace', undefined, undefined]);
});

test('a statement is compared with what posted in its period', async (t) => {
  const { item, syncer, get, store } = await connectBank(t, [CHECKING]);
  item.add(
    fakeTransaction('before', { date: '2026-02-28', amount: 1 }),
    // Happened in February but posted in March, so it belongs to March's statement.
    fakeTransaction('first', { date: '2026-03-01', authorized_date: '2026-02-27', amount: 40.1 }),
    fakeTransaction('pay', { date: '2026-03-15', amount: -2000 }),
    fakeTransaction('last', { date: '2026-03-31', amount: 59.9 }),
    fakeTransaction('pending', { date: '2026-03-31', amount: 5, pending: true }),
    fakeTransaction('after', { date: '2026-04-01', authorized_date: '2026-03-31', amount: 7 }),
  );
  await syncer.sync(1);
  const account = store.db.prepare('SELECT id FROM accounts').get()?.id;
  const url = `/api/accounts/${account}/statement`;

  const march = await get(`${url}?from=2026-03-01&to=2026-03-31`);
  assert.equal(march.earliest, '2026-02-28');
  assert.deepEqual(
    march.transactions.map((row: { amountCents: number }) => row.amountCents),
    [-4010, 200_000, -5990],
  );
  // 500.00 + 2,000.00 − 40.10 − 59.90 = 2,400.00
  assert.equal(checkStatement(50_000, 240_000, march.transactions).differenceCents, 0);
  assert.deepEqual(checkStatement(50_000, 235_000, march.transactions), {
    statementCents: 185_000,
    transactionsCents: 190_000,
    differenceCents: -5_000,
  });

  assert.match((await get(`${url}?from=2026-04-01&to=2026-03-01`)).error, /first day/);
  assert.match((await get(`${url}?from=2026-02-30&to=2026-03-01`)).error, /dates that exist/);
});

test('downloading everything again finds what is missing and changes nothing else', async (t) => {
  const { item, plaid, syncer, store, get, post } = await connectBank(t, [CHECKING]);
  item.add(
    fakeTransaction('kept', { amount: 1 }),
    fakeTransaction('lost', { amount: 2 }),
    fakeTransaction('hold', { amount: 3, pending: true }),
  );
  await syncer.sync(1);
  const rows = async () => (await get('/api/transactions')).transactions;
  const kept = (await rows()).find((row: { amountCents: number }) => row.amountCents === -100);
  await post(`/api/transactions/${kept.id}/category`, { categoryId: 'travel' });

  const again = () => post('/api/connections/1/download-again');
  assert.deepEqual((await again()).json(), { received: 3, added: 0 });

  store.db.exec("DELETE FROM transactions WHERE source_id = 'lost'");
  // Dropped by the bank since the last sync.
  item.remove('hold');
  plaid.pageSize = 1;
  const result = (await again()).json();
  assert.equal(result.added, 1);
  const after = await rows();
  assert.deepEqual(
    after.map((row: { amountCents: number }) => row.amountCents).sort(),
    [-100, -200],
  );
  const same = after.find((row: { id: number }) => row.id === kept.id);
  assert.equal(same.categoryId, 'travel');

  // A failure is reported, and the next ordinary sync carries on.
  plaid.failures.push({ path: '/accounts/get', after: 1, code: 'INTERNAL_SERVER_ERROR' });
  assert.equal((await again()).statusCode, 502);
  item.add(fakeTransaction('new', { amount: 4 }));
  await syncer.sync(1);
  assert.equal((await rows()).length, 3);
  assert.equal((await post('/api/connections/9/download-again')).statusCode, 400);
});
