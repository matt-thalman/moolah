import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import type { NetWorth, NetWorthItemDetails, NetWorthItemInfo } from '../src/core/api.ts';
import { addDays, isDay, localDay, spreadDays } from '../src/core/day.ts';
import type { SourceAccount, SourceTransaction } from '../src/core/model.ts';
import { parseMoney, toDecimalText } from '../src/core/money.ts';
import { netWorthOn } from '../src/core/netWorth.ts';
import { addConnection, applyChanges } from '../src/server/connections.ts';
import { migrate } from '../src/server/database.ts';
import { openDataFolder } from '../src/server/dataFolder.ts';
import { memoryKeyStore } from '../src/server/keyStore.ts';
import { addAsset, enterBalance, getNetWorth } from '../src/server/netWorth.ts';
import { openStore } from '../src/server/store.ts';
import { connectBank } from './app.ts';
import { fakeAccount, fakeTransaction } from './fakePlaid.ts';
import { oldDatabase, temporaryFolder } from './helpers.ts';

const account = (
  sourceId: string,
  type: SourceAccount['type'],
  dollars: number,
): SourceAccount => ({
  sourceId,
  name: sourceId,
  mask: null,
  type,
  subtype: null,
  currency: 'USD',
  balanceCents: dollars * 100,
});

let nextId = 0;
const posted = (accountSourceId: string, date: string, dollars: number): SourceTransaction => ({
  sourceId: `t${nextId++}`,
  accountSourceId,
  replacesSourceId: null,
  amountCents: dollars * 100,
  currency: 'USD',
  postedDate: date,
  authorizedDate: null,
  description: 'Made up',
  merchant: null,
  category: null,
  categoryDetail: null,
  pending: false,
});

/** Noon, so that the day is the same in every time zone that a test might run in. */
const noon = (day: string) => new Date(`${day}T12:00:00`);

async function household(t: TestContext) {
  const { db, key } = await openStore(openDataFolder(temporaryFolder()), memoryKeyStore());
  t.after(() => db.close());
  const id = addConnection(db, key, {
    sourceId: 'bank',
    accessToken: 'token',
    institution: { id: null, name: 'Bank' },
  });
  const sync = (
    day: string,
    accounts: SourceAccount[],
    transactions: SourceTransaction[] = [],
  ): void =>
    applyChanges(
      db,
      id,
      {
        accounts,
        transactions,
        holdings: null,
        removedSourceIds: [],
        cursor: null,
        consentExpiresAt: null,
        historyComplete: true,
      },
      noon(day),
    );

  sync(
    '2026-03-10',
    [
      account('checking', 'cash', 5_000),
      account('card', 'credit', -800),
      account('ira', 'investment', 20_000),
      account('mortgage', 'loan', -250_000),
    ],
    [
      posted('checking', '2026-03-01', 2_000),
      posted('checking', '2026-03-05', -1_200),
      posted('checking', '2026-03-08', -300),
      { ...posted('checking', '2026-03-09', -50), pending: true },
      posted('checking', '2026-03-10', -100),
      posted('card', '2026-03-02', -500),
      posted('card', '2026-03-06', 200),
      // Contributions don't explain how an investment's value changed.
      posted('ira', '2026-03-03', 1_000),
    ],
  );
  addAsset(
    db,
    { name: 'House', kind: 'property', date: '2026-02-01', cents: 40_000_000 },
    '2026-03-10',
  );
  enterBalance(db, 'asset-1', { date: '2026-03-11', cents: 41_000_000 }, '2026-03-11');
  sync('2026-03-12', [
    account('checking', 'cash', 5_500),
    account('card', 'credit', -900),
    account('ira', 'investment', 21_000),
    account('mortgage', 'loan', -249_500),
  ]);

  const netWorth = getNetWorth(db, '2026-03-15', null);
  const names = new Map(netWorth.items.map((item) => [item.id, item.name]));
  const on = (date: string) => {
    const point = netWorth.points.find((candidate) => candidate.date === date);
    assert.ok(point, date);
    return {
      assets: point.assetsCents / 100,
      debts: point.debtsCents / 100,
      estimated: point.estimated,
      missing: point.missing.map((item) => names.get(item)),
    };
  };
  return { db, sync, netWorth, names, on };
}

test('totals match the ones worked out by hand', async (t) => {
  const { on } = await household(t);

  // Reported: 5,000 + 20,000 + 400,000 and 800 + 250,000.
  assert.deepEqual(on('2026-03-10'), {
    assets: 425_000,
    debts: -250_800,
    estimated: false,
    missing: [],
  });
  // No sync on this day, so only the new value of the house is different.
  assert.deepEqual(on('2026-03-11'), {
    assets: 435_000,
    debts: -250_800,
    estimated: false,
    missing: [],
  });
  // Reported: 5,500 + 21,000 + 410,000 and 900 + 249,500. It still holds three days later.
  const latest = { assets: 436_500, debts: -250_400, estimated: false, missing: [] };
  assert.deepEqual(on('2026-03-12'), latest);
  assert.deepEqual(on('2026-03-15'), latest);
});

test('earlier cash and card balances are worked out from transactions', async (t) => {
  const { on } = await household(t);

  // Checking: 5,000 + 100, because the payment that posted on the 10th hadn't happened yet.
  assert.deepEqual(on('2026-03-09'), {
    assets: 405_100,
    debts: -800,
    estimated: true,
    missing: ['ira', 'mortgage'],
  });
  // Checking: 5,000 + 100 + 300 + 1,200. Card: -800 - 200, before the refund.
  assert.deepEqual(on('2026-03-04'), {
    assets: 406_600,
    debts: -1_000,
    estimated: true,
    missing: ['ira', 'mortgage'],
  });
  // The card has no transactions this early, so what it owed isn't known.
  assert.deepEqual(on('2026-03-01').missing, ['card', 'ira', 'mortgage']);
  assert.deepEqual(on('2026-02-28'), {
    assets: 400_000,
    debts: 0,
    estimated: false,
    missing: ['card', 'checking', 'ira', 'mortgage'],
  });
});

test('connecting an account does not look like a gain', async (t) => {
  const { db, names } = await household(t);
  const { change } = getNetWorth(db, '2026-03-15', 11);

  // Checking: -1,100. Card: +100. House: +10,000. The others were first seen on the 10th.
  assert.equal(change.since, '2026-03-04');
  assert.equal(change.cents, 900_000);
  assert.deepEqual(
    change.missing.map((id) => names.get(id)),
    ['ira', 'mortgage'],
  );
});

test('balances from before the first sync can be entered', async (t) => {
  const { db } = await household(t);
  const ira = getNetWorth(db, '2026-03-15', null).items.find(({ name }) => name === 'ira');
  assert.ok(ira);
  enterBalance(db, ira.id, { date: '2026-03-01', cents: 1_900_000 }, '2026-03-15');
  const { change } = getNetWorth(db, '2026-03-15', 11);
  // The 2,000 gain since then now counts too.
  assert.equal(change.cents, 900_000 + 200_000);

  const refused = /reported a balance for that day/;
  assert.throws(
    () => enterBalance(db, ira.id, { date: '2026-03-10', cents: 1 }, '2026-03-15'),
    refused,
  );
  const future = /not in the future/;
  assert.throws(
    () => enterBalance(db, ira.id, { date: '2026-03-16', cents: 1 }, '2026-03-15'),
    future,
  );
  assert.throws(
    () => enterBalance(db, ira.id, { date: '2026-02-30', cents: 1 }, '2026-03-15'),
    /date that exists/,
  );
});

test('an account that stops being reported can be closed with a zero balance', async (t) => {
  const { db, sync } = await household(t);
  sync('2026-03-14', [account('checking', 'cash', 5_500)]);
  const item = (name: string): NetWorthItemInfo => {
    const found = getNetWorth(db, '2026-03-15', null).items.find((each) => each.name === name);
    assert.ok(found);
    return found;
  };
  assert.deepEqual([item('checking').asOf, item('card').asOf], ['2026-03-14', '2026-03-12']);

  enterBalance(db, item('card').id, { date: '2026-03-13', cents: 0 }, '2026-03-15');
  assert.equal(item('card').cents, 0);
  assert.equal(getNetWorth(db, '2026-03-15', null).points.at(-1)?.debtsCents, -24_950_000);
});

test('an account opened during the history counts as zero before that', () => {
  const opened = {
    id: 'savings',
    balances: [{ date: '2026-03-10', cents: 70_000, entered: false }],
    changes: [
      { date: '2026-03-02', cents: 50_000 },
      { date: '2026-03-05', cents: 20_000 },
    ],
  };
  assert.deepEqual(netWorthOn([opened], '2026-03-01').missing, []);
  assert.equal(netWorthOn([opened], '2026-03-01').assetsCents, 0);
  assert.equal(netWorthOn([opened], '2026-03-02').assetsCents, 50_000);
});

test('net worth can be explored and adjusted through the API', async (t) => {
  const today = localDay(new Date());
  const app = await connectBank(t, [
    fakeAccount('checking', {
      name: 'Checking',
      balances: { current: 900, iso_currency_code: 'USD', unofficial_currency_code: null },
    }),
    fakeAccount('euros', {
      balances: { current: 50, iso_currency_code: 'EUR', unofficial_currency_code: null },
    }),
  ]);
  app.item.add(
    fakeTransaction('in', { date: addDays(today, -20), amount: -1000 }),
    fakeTransaction('out', { date: addDays(today, -5), amount: 100 }),
  );
  await app.syncer.syncAll();
  const read = async (query = ''): Promise<NetWorth> => app.get(`/api/net-worth${query}`);

  const first = await read();
  assert.equal(first.hasOtherCurrencies, true);
  assert.deepEqual(
    first.items.map(({ name, cents }) => [name, cents]),
    [['Checking', 90_000]],
  );
  assert.equal(first.points[0]?.date, addDays(today, -20));
  assert.equal(first.points[0]?.assetsCents, 100_000);
  assert.equal((await read('?days=7')).points.length, 8);

  const car = { name: ' Car ', kind: 'vehicle', date: today, cents: 800_000 };
  const { id } = (await app.post('/api/assets', car)).json();
  const loan = { name: 'From family', kind: 'debt', date: today, cents: -300_000 };
  assert.equal((await app.post('/api/assets', loan)).statusCode, 201);
  const latest = async () => {
    const { points } = await read();
    const point = points.at(-1);
    return [point?.assetsCents, point?.debtsCents];
  };
  assert.deepEqual(await latest(), [890_000, -300_000]);

  // The only value of an asset can't be removed, but an older one can.
  const balances = `/api/net-worth/items/${id}/balances`;
  assert.equal((await app.post(`${balances}/delete`, { date: today })).statusCode, 400);
  const earlier = addDays(today, -300);
  await app.post(balances, { date: earlier, cents: 1_000_000 });
  const details: NetWorthItemDetails = await app.get(`/api/net-worth/items/${id}`);
  assert.equal(details.item.name, 'Car');
  assert.deepEqual(
    details.balances.map(({ date }) => date),
    [today, earlier],
  );
  assert.equal((await app.post(`${balances}/delete`, { date: earlier })).statusCode, 204);

  const checking = first.items[0]?.id.replace('account-', '');
  await app.post(`/api/accounts/${checking}/included`, { included: false });
  assert.deepEqual(await latest(), [800_000, -300_000]);
  await app.post(`/api/assets/${id.replace('asset-', '')}/delete`);
  assert.deepEqual(await latest(), [0, -300_000]);

  assert.equal((await app.post('/api/assets', { ...car, name: ' ' })).statusCode, 400);
  assert.equal((await app.post('/api/assets', { ...car, cents: 1.5 })).statusCode, 400);
  assert.equal((await app.post('/api/net-worth/items/asset-99/balances', car)).statusCode, 400);
  assert.equal((await app.send('/api/net-worth')).statusCode, 401);
});

test('upgrading keeps the balances that were already known', () => {
  const db = oldDatabase(3);
  db.exec(`
    INSERT INTO connections (id, source_id, institution_name, created_at, last_synced_at) VALUES
      (1, 'a', 'Bank', '2026-01-01', '${noon('2026-03-10').toISOString()}'),
      (2, 'b', 'New bank', '2026-01-01', NULL);
    INSERT INTO accounts (connection_id, source_id, name, type, currency, balance_cents) VALUES
      (1, 'checking', 'Checking', 'cash', 'USD', 1234),
      (1, 'unknown', 'Unknown', 'cash', 'USD', NULL),
      (2, 'never', 'Never synced', 'cash', 'USD', 99);`);
  migrate(db);
  const saved = db.prepare('SELECT date, balance_cents, entered FROM balance_snapshots').all();
  assert.deepEqual(
    saved.map((row) => ({ ...row })),
    [{ date: '2026-03-10', balance_cents: 1234, entered: 0 }],
  );
  db.close();
});

test('days are spread evenly and keep both ends', () => {
  assert.deepEqual(spreadDays('2026-03-01', '2026-03-01', 5), ['2026-03-01']);
  assert.deepEqual(spreadDays('2026-02-27', '2026-03-02', 10), [
    '2026-02-27',
    '2026-02-28',
    '2026-03-01',
    '2026-03-02',
  ]);
  const long = spreadDays('2016-03-01', '2026-03-01', 120);
  assert.ok(long.length <= 120);
  assert.deepEqual([long[0], long.at(-1)], ['2016-03-01', '2026-03-01']);
  assert.deepEqual(['2026-02-28', '2026-02-30', '2026-2-3', 'today'].map(isDay), [
    true,
    false,
    false,
    false,
  ]);
});

test('typed amounts are read exactly', () => {
  assert.deepEqual(
    ['1234.5', ' $1,234.56 ', '-40', '0', '-0', '1,00', '1.234', 'abc', ''].map(parseMoney),
    [123_450, 123_456, -4_000, 0, 0, undefined, undefined, undefined, undefined],
  );
  assert.deepEqual([0.00000001, 12.345, 1000].map(toDecimalText), ['0.00000001', '12.345', '1000']);
});
