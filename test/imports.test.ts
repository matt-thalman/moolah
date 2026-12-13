import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ImportPreview, ImportRow, TransactionInfo } from '../src/core/api.ts';
import { CONNECT, connectBank } from './app.ts';
import { fakeAccount, fakeTransaction } from './fakePlaid.ts';

const CHECKING = fakeAccount('checking', { name: 'Checking', mask: '1234' });
type App = Awaited<ReturnType<typeof connectBank>>;

/** Amounts are money in, in dollars. */
const csv = (...rows: [day: string, description: string, amount: number][]) =>
  `Date,Description,Amount\n${rows.map((row) => row.join()).join('\n')}`;

async function preview(app: App, text: string, accountId = 1, options = {}) {
  const url = `/api/accounts/${accountId}/import/preview`;
  return (await app.post(url, { text, ...options })).json() as ImportPreview;
}

const statuses = ({ rows }: ImportPreview) => rows.map(({ status }) => status);

/** Adds what the preview suggests. */
async function importFile(app: App, text: string, accountId = 1) {
  const { rows } = await preview(app, text, accountId);
  const lines = rows.filter(({ status }) => status === 'new').map(({ line }: ImportRow) => line);
  return app.post(`/api/accounts/${accountId}/import`, { name: 'bank.csv', text, lines });
}

async function list(app: App): Promise<TransactionInfo[]> {
  return (await app.get('/api/transactions')).transactions;
}

const brief = (rows: TransactionInfo[]) =>
  rows.map(({ date, description, amountCents }) => `${date} ${description} ${amountCents}`);

const HISTORY = csv(
  ['2026-01-05', 'Old Cafe', -5],
  ['2026-01-05', 'Old Cafe', -5],
  ['2026-02-10', 'Old Payroll', 2000],
  ['2026-03-02', 'Already here', -20],
  ['2026-03-09', 'Plaid lacks this', -33],
);

async function withRecentHistory(t: Parameters<typeof connectBank>[0]) {
  const app = await connectBank(t, [CHECKING]);
  app.item.add(
    fakeTransaction('first', { date: '2026-03-01', amount: 7 }),
    fakeTransaction('both', { date: '2026-03-03', amount: 20, name: 'Same purchase' }),
  );
  await app.syncer.sync(1);
  return app;
}

test('importing fills in older days, and importing again adds nothing', async (t) => {
  const app = await withRecentHistory(t);
  const before = await preview(app, HISTORY);
  assert.deepEqual(statuses(before), ['new', 'new', 'new', 'here', 'covered']);
  assert.deepEqual(before.rows[3]?.match, { description: 'Same purchase', date: '2026-03-03' });
  assert.equal(before.connectedSince, '2026-03-01');
  assert.equal((await list(app)).length, 2);

  assert.deepEqual((await importFile(app, HISTORY)).json(), { added: 3 });
  assert.deepEqual(brief(await list(app)).slice(2), [
    '2026-02-10 Old Payroll 200000',
    '2026-01-05 Old Cafe -500',
    '2026-01-05 Old Cafe -500',
  ]);
  assert.deepEqual(statuses(await preview(app, HISTORY)), [
    'here',
    'here',
    'here',
    'here',
    'covered',
  ]);
  assert.equal((await importFile(app, HISTORY)).statusCode, 400);

  // A purchase the day after one from an earlier file is another purchase.
  assert.deepEqual(statuses(await preview(app, csv(['2026-01-06', 'Old Cafe', -5]))), ['new']);

  const [info] = await app.get('/api/imports');
  const { id, count, from, to, fileName } = info;
  assert.deepEqual([count, from, to, fileName], [3, '2026-01-05', '2026-02-10', 'bank.csv']);
  assert.equal((await app.post(`/api/imports/${id}/undo`)).statusCode, 204);
  assert.equal((await list(app)).length, 2);
  assert.deepEqual(await app.get('/api/imports'), []);
});

test('imported history counts toward cash flow and estimated balances', async (t) => {
  const app = await withRecentHistory(t);
  await importFile(app, HISTORY);
  const { months } = await app.get('/api/cash-flow');
  const january = months.find(({ month }: { month: string }) => month === '2026-01');
  assert.equal(january.spendingCents, 1000);
  const { item } = await app.get('/api/net-worth/items/account-1');
  assert.equal(item.since, '2026-01-05');
});

test('Plaid takes over an imported transaction when it finds it later', async (t) => {
  const app = await withRecentHistory(t);
  await importFile(app, HISTORY);
  const payroll = (await list(app)).find(({ amountCents }) => amountCents === 200_000);
  await app.post(`/api/transactions/${payroll?.id}/category`, { categoryId: 'other-income' });

  app.item.add(
    fakeTransaction('late-cafe', { date: '2026-01-06', amount: 5, name: 'Cafe' }),
    fakeTransaction('late-pay', { date: '2026-02-11', amount: -2000, name: 'Payroll' }),
    fakeTransaction('late-new', { date: '2026-02-11', amount: 2000, name: 'Not the payroll' }),
  );
  await app.syncer.sync(1);
  const rows = await list(app);
  assert.deepEqual(brief(rows).slice(2), [
    '2026-02-11 Not the payroll -200000',
    '2026-02-11 Payroll 200000',
    '2026-01-06 Cafe -500',
    '2026-01-05 Old Cafe -500',
  ]);
  const same = rows.find(({ id }) => id === payroll?.id);
  assert.deepEqual([same?.description, same?.categoryId], ['Payroll', 'other-income']);

  // Undoing only removes what is still the file's.
  const [info] = await app.get('/api/imports');
  assert.equal(info.count, 1);
  await app.post(`/api/imports/${info.id}/undo`);
  assert.equal((await list(app)).length, 5);
});

test('works out which way round a card file is', async (t) => {
  const card = fakeAccount('card', { name: 'Card', mask: '9', type: 'credit' });
  const app = await connectBank(t, [CHECKING, card]);
  const { id } = app.store.db.prepare("SELECT id FROM accounts WHERE type = 'credit'").get() ?? {};
  const accountId = id as number;
  const text = csv(
    ['2026-01-01', 'Shop', 10],
    ['2026-01-02', 'Cafe', 5],
    ['2026-01-03', 'Paid', -15],
  );
  const guessed = await preview(app, text, accountId);
  assert.equal(guessed.reversed, true);
  assert.deepEqual(
    guessed.rows.map(({ amountCents }) => amountCents),
    [-1000, -500, 1500],
  );
  assert.equal((await preview(app, text, accountId, { reversed: false })).reversed, false);
  assert.equal((await preview(app, text, 1)).reversed, false);

  // What is already here says more than the kind of account.
  app.item.add(fakeTransaction('refund', { account_id: 'card', date: '2026-01-01', amount: -10 }));
  await app.syncer.sync(1);
  assert.equal((await preview(app, text, accountId)).reversed, false);
});

test('refuses files that do not fit the account', async (t) => {
  const app = await connectBank(t, [CHECKING, fakeAccount('ira', { type: 'investment' })]);
  const problem = async (text: string, accountId = 1) => {
    const url = `/api/accounts/${accountId}/import/preview`;
    return (await app.post(url, { text })).json().error;
  };
  const ira = app.store.db.prepare("SELECT id FROM accounts WHERE type = 'investment'").get();
  assert.match(await problem(HISTORY, ira?.id as number), /bank and card accounts/);
  assert.match(await problem(HISTORY, 99), /no longer exists/);
  assert.match(
    await problem('<OFX><CURDEF>EUR<STMTTRN><DTPOSTED>20260101<TRNAMT>1'),
    /in EUR, but the account is in USD/,
  );
});

/** Connects the bank again after its first connection ended. */
async function reconnect(app: App, name: string, mask: string) {
  const account = fakeAccount('new-checking', { name, mask });
  const item = app.plaid.addItem('again', [account]);
  item.add(
    fakeTransaction('again-first', {
      account_id: 'new-checking',
      date: '2026-03-01',
      amount: 7,
      name: 'First, again',
    }),
    fakeTransaction('again-next', { account_id: 'new-checking', date: '2026-04-01', amount: 9 }),
  );
  const accounts = [{ name, mask }];
  const body = { ...CONNECT, publicToken: 'public-again', accounts };
  const response = await app.post('/api/connections', body);
  assert.equal(response.statusCode, 201);
  await app.syncer.sync(response.json().id);
  return item;
}

async function withEndedConnection(t: Parameters<typeof connectBank>[0]) {
  const app = await withRecentHistory(t);
  await importFile(app, HISTORY);
  app.item.add(fakeTransaction('hold', { date: '2026-03-04', amount: 1, pending: true }));
  await app.syncer.sync(1);
  const first = (await list(app)).find(({ date }) => date === '2026-03-01');
  await app.post(`/api/transactions/${first?.id}/category`, { categoryId: 'travel' });
  await app.post('/api/connections/1/remove', { keepHistory: true });
  return { app, firstId: first?.id };
}

const CONTINUED = [
  '2026-04-01 Transaction again-next -900',
  '2026-03-03 Same purchase -2000',
  '2026-03-01 First, again -700',
  '2026-02-10 Old Payroll 200000',
  '2026-01-05 Old Cafe -500',
  '2026-01-05 Old Cafe -500',
];

test('connecting the same account again continues its history', async (t) => {
  const { app, firstId } = await withEndedConnection(t);
  const item = await reconnect(app, 'Checking', '1234');
  const rows = await list(app);
  assert.deepEqual(brief(rows), CONTINUED);
  assert.equal(rows.find(({ id }) => id === firstId)?.categoryId, 'travel');
  const connections = await app.get('/api/connections');
  assert.equal(connections.length, 1);
  assert.equal(connections[0].disconnectedAt, null);

  // Older history that Plaid gathers afterward doesn't repeat what was kept either.
  item.add(
    fakeTransaction('again-late', { account_id: 'new-checking', date: '2026-03-03', amount: 20 }),
  );
  await app.syncer.sync(2);
  assert.equal((await list(app)).length, CONTINUED.length);
});

test('an account with a new name is combined when the user says so', async (t) => {
  const { app, firstId } = await withEndedConnection(t);
  await app.post('/api/net-worth/items/account-1/balances', { date: '2026-01-31', cents: 12_300 });
  await reconnect(app, '360 Checking', '9876');
  assert.equal((await app.get('/api/connections')).length, 2);
  const newId = (await list(app)).find(({ date }) => date === '2026-04-01')?.accountId;

  const backwards = await app.post(`/api/accounts/${newId}/combine`, { intoId: 1 });
  assert.equal(backwards.statusCode, 400);
  const combined = await app.post('/api/accounts/1/combine', { intoId: newId });
  assert.equal(combined.statusCode, 204);
  const rows = await list(app);
  assert.deepEqual(brief(rows), CONTINUED);
  assert.equal(rows.find(({ id }) => id === firstId)?.categoryId, 'travel');
  assert.ok(rows.every(({ accountId }) => accountId === newId));
  assert.equal((await app.get('/api/connections')).length, 1);
  assert.equal((await app.get('/api/imports'))[0].accountId, newId);
  const { balances } = await app.get(`/api/net-worth/items/account-${newId}`);
  assert.ok(balances.some(({ date }: { date: string }) => date === '2026-01-31'));

  // The new connection still recognizes its own transactions.
  const again = await app.post('/api/connections/2/download-again');
  assert.deepEqual(again.json(), { received: 2, added: 0 });
});
