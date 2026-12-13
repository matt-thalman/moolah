import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type TestContext, test } from 'node:test';
import { inspect } from 'node:util';
import { toCents } from '../src/core/money.ts';
import { addConnection, getConnections } from '../src/server/connections.ts';
import { openDataFolder } from '../src/server/dataFolder.ts';
import { memoryKeyStore } from '../src/server/keyStore.ts';
import { PlaidSource } from '../src/server/plaid.ts';
import { SourceError } from '../src/server/sourceError.ts';
import { openStore } from '../src/server/store.ts';
import { isSyncDue, Syncer } from '../src/server/sync.ts';
import { FAKE_KEYS, type FakeItem, FakePlaid, fakeAccount, fakeTransaction } from './fakePlaid.ts';
import { temporaryFolder } from './helpers.ts';

async function connected(t: TestContext) {
  const plaid = new FakePlaid();
  const url = await plaid.start();
  const store = await openStore(openDataFolder(temporaryFolder()), memoryKeyStore());
  t.after(async () => {
    store.db.close();
    await plaid.stop();
  });

  const connect = (name: string, accounts = [fakeAccount('checking')]) => {
    const item = plaid.addItem(name, accounts);
    const institution = { id: 'ins_1', name };
    const added = { sourceId: `item-${name}`, accessToken: `access-${name}`, institution };
    return { item, id: addConnection(store.db, store.key, added) };
  };
  const newSyncer = () => new Syncer(store, () => new PlaidSource(FAKE_KEYS, url));
  const rows = () =>
    store.db
      .prepare(
        `SELECT transactions.source_id AS id, accounts.source_id AS account, amount_cents, date,
           description, pending
         FROM transactions JOIN accounts ON accounts.id = account_id ORDER BY transactions.source_id`,
      )
      .all()
      .map((row) => ({ ...row }));
  return { plaid, store, connect, newSyncer, syncer: newSyncer(), rows };
}

/** What the database should hold once it has caught up with Plaid. */
function expected(item: FakeItem) {
  return [...item.current.values()]
    .map((transaction) => ({
      id: transaction.transaction_id,
      account: transaction.account_id,
      amount_cents: 0 - toCents(transaction.amount),
      date: transaction.authorized_date ?? transaction.date,
      description: transaction.name,
      pending: transaction.pending ? 1 : 0,
    }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

test('amounts and balances follow the sign rules', async (t) => {
  const { store, connect, syncer, rows } = await connected(t);
  const balances = (current: number | null) => ({ ...fakeAccount('x').balances, current });
  const { item, id } = connect('bank', [
    fakeAccount('checking', { balances: balances(1234.56) }),
    fakeAccount('card', { type: 'credit', balances: balances(410.1) }),
    fakeAccount('overpaid', { type: 'credit', balances: balances(-25) }),
    fakeAccount('mortgage', { type: 'loan', balances: balances(200000.99) }),
    fakeAccount('broker', { type: 'brokerage', balances: balances(0.07) }),
    fakeAccount('unknown', { type: 'new-type', balances: balances(null) }),
  ]);
  item.add(
    fakeTransaction('1-spent', { amount: 4.35 }),
    fakeTransaction('2-earned', { amount: -2500 }),
    fakeTransaction('3-nothing', { amount: 0 }),
  );
  await syncer.sync(id);

  assert.deepEqual(
    rows().map((row) => row.amount_cents),
    [-435, 250000, 0],
  );
  const accounts = store.db.prepare('SELECT source_id, type, balance_cents FROM accounts').all();
  assert.deepEqual(
    accounts.map((row) => Object.values(row)),
    [
      ['checking', 'cash', 123456],
      ['card', 'credit', -41010],
      ['overpaid', 'credit', 2500],
      ['mortgage', 'loan', -20000099],
      ['broker', 'investment', 7],
      ['unknown', 'other', null],
    ],
  );
});

test('syncing again, or twice at once, adds nothing', async (t) => {
  const { plaid, connect, syncer, rows } = await connected(t);
  const { item, id } = connect('bank');
  for (let i = 0; i < 25; i++) item.add(fakeTransaction(`t${i}`));
  plaid.pageSize = 10;

  await Promise.all([syncer.sync(id), syncer.sync(id)]);
  const syncRequests = plaid.requests.filter(({ path }) => path === '/transactions/sync');
  assert.equal(syncRequests.length, 3);
  await syncer.sync(id);
  assert.deepEqual(rows(), expected(item));
});

test('a sync that fails partway saves nothing, and the next one catches up', async (t) => {
  const { plaid, store, connect, syncer, rows } = await connected(t);
  const { item, id } = connect('bank');
  for (let i = 0; i < 25; i++) item.add(fakeTransaction(`t${i}`));
  plaid.pageSize = 10;

  plaid.failures.push({ path: '/transactions/sync', after: 2, code: 'INTERNAL_SERVER_ERROR' });
  await syncer.sync(id);
  assert.deepEqual(rows(), []);
  assert.equal(getConnections(store.db)[0]?.syncCursor, null);
  assert.equal(getConnections(store.db)[0]?.problem, 'INTERNAL_SERVER_ERROR');

  plaid.failures.push({ path: '/accounts/get', after: 0, code: 'RATE_LIMIT_EXCEEDED' });
  await syncer.sync(id);
  assert.deepEqual(rows(), []);

  await syncer.sync(id);
  assert.deepEqual(rows(), expected(item));
  assert.equal(getConnections(store.db)[0]?.problem, null);
});

test('data that changes between pages restarts the read from the first page', async (t) => {
  const { plaid, connect, syncer, rows } = await connected(t);
  const { item, id } = connect('bank');
  item.add(fakeTransaction('first'));
  await syncer.sync(id);
  for (let i = 0; i < 25; i++) item.add(fakeTransaction(`t${i}`));
  plaid.pageSize = 10;
  plaid.requests.length = 0;

  const code = 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION';
  plaid.failures.push({ path: '/transactions/sync', after: 1, code });
  await syncer.sync(id);
  const cursors = plaid.requests
    .filter(({ path }) => path === '/transactions/sync')
    .map(({ body }) => body.cursor);
  assert.deepEqual(cursors, ['cursor-1', 'cursor-11', 'cursor-1', 'cursor-11', 'cursor-21']);
  assert.deepEqual(rows(), expected(item));
});

test('a pending transaction keeps its row when it posts, even across pages', async (t) => {
  for (const pageSize of [500, 1]) {
    const { plaid, store, connect, syncer, rows } = await connected(t);
    const { item, id } = connect('bank');
    item.add(fakeTransaction('pending', { amount: 20, pending: true }));
    await syncer.sync(id);
    const rowId = () => store.db.prepare('SELECT id FROM transactions').get()?.id;
    const before = rowId();

    plaid.pageSize = pageSize;
    item.remove('pending');
    item.add(fakeTransaction('posted', { amount: 24, pending_transaction_id: 'pending' }));
    await syncer.sync(id);
    assert.deepEqual(rows(), expected(item));
    assert.equal(rowId(), before);
  }
});

test('a pending transaction that disappears is removed', async (t) => {
  const { connect, syncer, rows } = await connected(t);
  const { item, id } = connect('bank');
  item.add(fakeTransaction('hold', { pending: true }), fakeTransaction('kept'));
  await syncer.sync(id);
  item.remove('hold');
  await syncer.sync(id);
  assert.deepEqual(
    rows().map((row) => row.id),
    ['kept'],
  );
});

test('one failing connection does not stop the others', async (t) => {
  const { plaid, store, connect, syncer, rows } = await connected(t);
  const broken = connect('broken');
  const working = connect('working', [fakeAccount('other')]);
  working.item.add(fakeTransaction('fine', { account_id: 'other' }));
  plaid.items.delete('broken');

  await syncer.syncAll();
  assert.equal(rows().length, 1);
  const problems = getConnections(store.db).map(({ id, problem }) => [id, problem]);
  assert.deepEqual(problems, [
    [broken.id, 'INVALID_ACCESS_TOKEN'],
    [working.id, null],
  ]);
});

test('a transaction for an account we were not told about saves nothing', async (t) => {
  const { store, connect, syncer, rows } = await connected(t);
  t.mock.method(console, 'error', () => {});
  const { item, id } = connect('bank');
  item.add(fakeTransaction('fine'), fakeTransaction('orphan', { account_id: 'missing' }));
  await syncer.sync(id);
  assert.deepEqual(rows(), []);
  assert.equal(getConnections(store.db)[0]?.problem, 'UNEXPECTED');
});

test('waiting for Plaid to prepare transactions is not a problem', async (t) => {
  const { store, connect, syncer, rows } = await connected(t);
  const { item, id } = connect('bank');
  item.add(fakeTransaction('later'));
  item.status = 'NOT_READY';
  await syncer.sync(id);
  const [waiting] = getConnections(store.db);
  assert.equal(waiting?.historyComplete, false);
  assert.equal(waiting?.problem, null);
  assert.equal(waiting?.syncCursor, null);

  item.status = 'HISTORICAL_UPDATE_COMPLETE';
  await syncer.sync(id);
  assert.equal(getConnections(store.db)[0]?.historyComplete, true);
  assert.deepEqual(rows(), expected(item));
});

test('random changes and interruptions never cause duplicates or gaps', async (t) => {
  for (let seed = 1; seed <= 6; seed++) {
    const random = seededRandom(seed);
    const pick = (count: number) => Math.floor(random() * count);
    const { plaid, store, connect, newSyncer, rows } = await connected(t);
    // Waiting for the disk on every save would make this test take far longer.
    store.db.exec('PRAGMA synchronous = OFF');
    const { item, id } = connect('bank', [fakeAccount('checking'), fakeAccount('card')]);
    let syncer = newSyncer();
    let next = 0;
    const create = (changes = {}) =>
      fakeTransaction(`t${next++}`, {
        account_id: pick(2) ? 'checking' : 'card',
        amount: (pick(200_000) - 100_000) / 100,
        ...changes,
      });

    for (let step = 0; step < 40; step++) {
      for (let change = pick(8); change > 0; change--) {
        const existing = [...item.current.values()][pick(item.current.size || 1)];
        const action = pick(5);
        if (action <= 1 || !existing) item.add(create({ pending: pick(2) === 1 }));
        else if (action === 2) item.modify({ ...existing, name: `Changed ${step}` });
        else if (action === 3) item.remove(existing.transaction_id);
        else if (existing.pending) {
          const posted = create({
            account_id: existing.account_id,
            pending_transaction_id: pick(4) ? existing.transaction_id : null,
          });
          if (pick(2)) item.remove(existing.transaction_id);
          item.add(posted);
          if (item.current.has(existing.transaction_id)) item.remove(existing.transaction_id);
        }
      }
      plaid.pageSize = 1 + pick(6);

      const interruption = pick(4);
      if (interruption === 0) {
        const path = pick(3) ? '/transactions/sync' : '/accounts/get';
        plaid.failures.push({ path, after: pick(3), code: 'INTERNAL_SERVER_ERROR' });
      } else if (interruption === 1) {
        // The app closes while results are on their way, then starts again.
        const interrupted = syncer.sync(id);
        syncer.stop();
        await interrupted;
        syncer = newSyncer();
      }
      await syncer.sync(id);
      plaid.failures.length = 0;
    }
    await syncer.sync(id);
    assert.deepEqual(rows(), expected(item), `seed ${seed}`);
  }
});

test('errors keep only the code, not what Plaid said or the keys', async (t) => {
  const plaid = new FakePlaid();
  const url = await plaid.start();
  t.after(() => plaid.stop());
  const secret = 'c'.repeat(30);
  const source = new PlaidSource({ ...FAKE_KEYS, secret }, url);
  await assert.rejects(source.checkKeys(), (error) => {
    assert.ok(error instanceof SourceError);
    assert.equal(error.code, 'INVALID_API_KEYS');
    const everything = inspect(error, { depth: Infinity, showHidden: true });
    assert.equal(everything.includes(secret), false);
    assert.equal(everything.includes('private details'), false);
    return true;
  });
});

test('an unreachable or misbehaving server is reported simply', async (t) => {
  const answers = [
    { status: 503, body: 'Service unavailable', code: 'UNREACHABLE' },
    { status: 500, body: '{}', code: 'HTTP_500' },
    { status: 302, body: '', code: 'UNREACHABLE' },
  ];
  for (const { status, body, code } of answers) {
    const server = createServer((_request, response) => {
      response.writeHead(status, { Location: 'http://127.0.0.1:1/' }).end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const { port } = server.address() as AddressInfo;
    const source = new PlaidSource(FAKE_KEYS, `http://127.0.0.1:${port}`);
    await assert.rejects(source.checkKeys(), { code });
  }
});

test('syncs are due after 12 hours, sooner after a failure, and often while history loads', () => {
  const now = Date.parse('2026-06-01T12:00:00Z');
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const minute = 60_000;
  const hour = 60 * minute;
  const connection = {
    id: 1,
    syncCursor: null,
    createdAt: ago(100 * hour),
    historyComplete: true,
    holdings: null,
    lastAttemptAt: ago(11 * hour),
    problem: null as string | null,
  };
  assert.equal(isSyncDue({ ...connection, lastAttemptAt: null }, now), true);
  assert.equal(isSyncDue(connection, now), false);
  assert.equal(isSyncDue({ ...connection, lastAttemptAt: ago(12 * hour) }, now), true);

  const failed = { ...connection, problem: 'UNREACHABLE' };
  assert.equal(isSyncDue({ ...failed, lastAttemptAt: ago(59 * minute) }, now), false);
  assert.equal(isSyncDue({ ...failed, lastAttemptAt: ago(hour) }, now), true);

  const loading = { ...connection, historyComplete: false, createdAt: ago(5 * minute) };
  assert.equal(isSyncDue({ ...loading, lastAttemptAt: ago(5000) }, now), false);
  assert.equal(isSyncDue({ ...loading, lastAttemptAt: ago(15_000) }, now), true);
  const stuck = { ...loading, createdAt: ago(2 * hour), lastAttemptAt: ago(minute) };
  assert.equal(isSyncDue(stuck, now), false);
});

function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}
