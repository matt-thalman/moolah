import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import type { CashFlow, Review, TransactionInfo, TransactionPage } from '../src/core/api.ts';
import type { MonthTotals } from '../src/core/cashFlow.ts';
import { connectBank } from './app.ts';
import { fakeAccount, fakeTransaction } from './fakePlaid.ts';

const label = (primary: string, detailed: string) => ({
  personal_finance_category: { primary, detailed: `${primary}_${detailed}` },
});
const PAY = label('INCOME', 'SALARY');
const GROCERIES = label('FOOD_AND_DRINK', 'GROCERIES');
const FLIGHT = label('TRAVEL', 'FLIGHTS');
const RENT = label('RENT_AND_UTILITIES', 'RENT');
const CARD_PAYMENT = label('LOAN_PAYMENTS', 'CREDIT_CARD_PAYMENT');
const CAR_PAYMENT = label('LOAN_PAYMENTS', 'CAR_PAYMENT');
const TRANSFER_OUT = label('TRANSFER_OUT', 'ACCOUNT_TRANSFER');
const INVEST = label('TRANSFER_OUT', 'INVESTMENT_AND_RETIREMENT_FUNDS');

async function connected(t: TestContext) {
  const app = await connectBank(t, [
    fakeAccount('checking'),
    fakeAccount('savings', { subtype: 'savings' }),
    fakeAccount('card', { type: 'credit' }),
  ]);
  const months = async (): Promise<MonthTotals[]> =>
    ((await app.get('/api/cash-flow')) as CashFlow).months;
  const list = async (query = ''): Promise<TransactionInfo[]> =>
    ((await app.get(`/api/transactions?${query}`)) as TransactionPage).transactions;
  const find = async (name: string): Promise<TransactionInfo> => {
    const [found] = await list(`search=${encodeURIComponent(name)}`);
    assert.ok(found, name);
    return found;
  };
  const review = async (): Promise<Review> => app.get('/api/review');
  const choose = (id: number, categoryId: string | null) =>
    app.post(`/api/transactions/${id}/category`, { categoryId });
  return { ...app, months, list, find, review, choose };
}

/** January by hand: 3,000.00 in; 1,200.00 + 250.75 + 400.00 − 100.00 + 300.00 = 2,050.75 out. */
const JANUARY = [
  fakeTransaction('pay', { date: '2026-01-02', amount: -3000, ...PAY }),
  fakeTransaction('rent', { date: '2026-01-03', amount: 1200, ...RENT }),
  fakeTransaction('food', { date: '2026-01-10', amount: 250.75, account_id: 'card', ...GROCERIES }),
  fakeTransaction('flight', { date: '2026-01-11', amount: 400, account_id: 'card', ...FLIGHT }),
  fakeTransaction('refund', { date: '2026-01-20', amount: -100, account_id: 'card', ...FLIGHT }),
  fakeTransaction('car', { date: '2026-01-25', amount: 300, ...CAR_PAYMENT }),
];

const MOVEMENTS = [
  fakeTransaction('pay-card', { date: '2026-01-28', amount: 550.75, ...CARD_PAYMENT }),
  fakeTransaction('card-paid', {
    date: '2026-01-30',
    amount: -550.75,
    account_id: 'card',
    ...CARD_PAYMENT,
  }),
  fakeTransaction('save', { date: '2026-01-31', amount: 500, ...TRANSFER_OUT }),
  fakeTransaction('saved', { date: '2026-02-01', amount: -500, account_id: 'savings' }),
  // The other account of this one isn't connected.
  fakeTransaction('elsewhere', { date: '2026-01-15', amount: 75, ...TRANSFER_OUT }),
  fakeTransaction('invest', { date: '2026-01-16', amount: 200, ...INVEST }),
];

test('card payments and transfers do not change the monthly totals', async (t) => {
  const { item, syncer, months } = await connected(t);
  item.add(...JANUARY);
  await syncer.syncAll();
  const [before] = await months();
  assert.equal(before?.month, '2026-01');
  assert.equal(before?.incomeCents, 300000);
  assert.equal(before?.spendingCents, 205075);
  assert.deepEqual(before?.spending, [
    { categoryId: 'housing', cents: 120000 },
    { categoryId: 'loan-payments', cents: 30000 },
    { categoryId: 'travel', cents: 30000 },
    { categoryId: 'groceries', cents: 25075 },
  ]);

  item.add(...MOVEMENTS);
  await syncer.syncAll();
  const [january, february] = await months();
  assert.deepEqual({ ...january, investedCents: 0 }, before);
  assert.equal(january?.investedCents, 20000);
  assert.equal(february?.incomeCents, 0);
  assert.equal(february?.spendingCents, 0);
});

test('every total matches the transactions it opens', async (t) => {
  const { item, syncer, months, get } = await connected(t);
  item.add(...JANUARY, ...MOVEMENTS);
  item.add(fakeTransaction('unknown', { date: '2026-01-05', amount: 12.34 }));
  await syncer.syncAll();
  const [january] = await months();
  assert.ok(january);
  const sum = async (query: string) =>
    (await get(`/api/transactions?from=2026-01-01&to=2026-01-31&${query}`)).sumCents;
  assert.equal(await sum('flow=income'), january.incomeCents);
  assert.equal(await sum('flow=spending'), -january.spendingCents);
  assert.equal(await sum('flow=investing'), -january.investedCents);
  for (const { categoryId, cents } of january.spending) {
    assert.equal(await sum(`flow=spending&category=${categoryId ?? 'none'}`), -cents);
  }
});

test('linked transfers show their other half, and can be unlinked', async (t) => {
  const { item, syncer, find, list, months, post } = await connected(t);
  item.add(...MOVEMENTS);
  await syncer.syncAll();
  const saved = await find('Transaction saved');
  const save = (await list()).find(({ description }) => description === 'Transaction save');
  assert.ok(save);
  assert.equal(saved.transfer?.transactionId, save.id);
  assert.equal(saved.flow, 'transfer');

  const unlink = { outId: save.id, inId: saved.id, isTransfer: false };
  assert.equal((await post('/api/transfers', unlink)).statusCode, 204);
  assert.equal((await find('Transaction saved')).transfer, null);
  assert.equal((await months()).at(1)?.incomeCents, 50000);

  // The choice outlives later syncs.
  await syncer.syncAll();
  assert.equal((await find('Transaction saved')).transfer, null);
  await post('/api/transfers', { ...unlink, isTransfer: true });
  assert.equal((await months()).at(1)?.incomeCents, 0);

  const backwards = { outId: saved.id, inId: save.id, isTransfer: true };
  assert.equal((await post('/api/transfers', backwards)).statusCode, 400);
});

test('choices survive syncing, posting and changed details', async (t) => {
  const { item, syncer, find, choose } = await connected(t);
  item.add(
    fakeTransaction('hold-a', { pending: true, amount: 10, name: 'Alpha', ...GROCERIES }),
    fakeTransaction('hold-b', { pending: true, amount: 20, name: 'Beta', ...GROCERIES }),
  );
  await syncer.syncAll();
  for (const name of ['Alpha', 'Beta']) await choose((await find(name)).id, 'pets');

  // One names the pending transaction it replaces, and the other does not.
  item.remove('hold-a');
  item.remove('hold-b');
  item.add(
    fakeTransaction('a', { amount: 12, name: 'Alpha', pending_transaction_id: 'hold-a' }),
    fakeTransaction('b', { amount: 20, name: 'Beta posted', date: '2026-01-18', ...GROCERIES }),
  );
  await syncer.syncAll();
  for (const name of ['Alpha', 'Beta posted']) {
    const { categoryId, decidedBy } = await find(name);
    assert.deepEqual([categoryId, decidedBy], ['pets', 'edit'], name);
  }

  const alpha = await find('Alpha');
  item.modify(fakeTransaction('a', { amount: 13, name: 'Alpha', ...FLIGHT }));
  await syncer.syncAll();
  assert.equal((await find('Alpha')).categoryId, 'pets');
  await choose(alpha.id, null);
  assert.equal((await find('Alpha')).categoryId, 'travel');
});

test('an unclear replacement is not guessed', async (t) => {
  const { item, syncer, find, choose, list } = await connected(t);
  item.add(fakeTransaction('hold', { pending: true, name: 'Alpha' }));
  await syncer.syncAll();
  await choose((await find('Alpha')).id, 'pets');
  item.remove('hold');
  item.add(fakeTransaction('x', { name: 'One' }), fakeTransaction('y', { name: 'Two' }));
  await syncer.syncAll();
  assert.deepEqual(
    (await list()).map(({ decidedBy }) => decidedBy),
    ['nothing', 'nothing'],
  );
});

test('rules apply to past and future transactions until they are removed', async (t) => {
  const { item, syncer, find, get, post } = await connected(t);
  item.add(fakeTransaction('1', { name: 'ACME 001' }));
  await syncer.syncAll();
  assert.equal((await post('/api/rules', { text: 'acme', categoryId: 'pets' })).statusCode, 204);
  item.add(fakeTransaction('2', { name: 'Acme 002' }));
  await syncer.syncAll();
  for (const name of ['ACME 001', 'Acme 002']) assert.equal((await find(name)).categoryId, 'pets');

  // The same text again replaces the rule rather than adding a second one.
  await post('/api/rules', { text: 'ACME', categoryId: 'travel' });
  const rules = await get('/api/rules');
  assert.equal(rules.length, 1);
  assert.equal((await find('ACME 001')).categoryId, 'travel');
  await post(`/api/rules/${rules[0].id}/delete`);
  assert.equal((await find('ACME 001')).categoryId, null);

  assert.equal((await post('/api/rules', { text: ' a ', categoryId: 'pets' })).statusCode, 400);
  assert.equal((await post('/api/rules', { text: 'abc', categoryId: 'no' })).statusCode, 400);
});

test('new categories can be added and used', async (t) => {
  const { item, syncer, find, get, post, choose, months } = await connected(t);
  item.add(fakeTransaction('1', { name: 'Yarn' }));
  await syncer.syncAll();
  const { id } = (await post('/api/categories', { name: ' Hobbies ', kind: 'spending' })).json();
  assert.equal((await choose((await find('Yarn')).id, id)).statusCode, 204);
  assert.deepEqual((await months())[0]?.spending, [{ categoryId: id, cents: 1000 }]);
  const names = (await get('/api/categories')).map(({ name }: { name: string }) => name);
  assert.equal(names.includes('Hobbies'), true);
  assert.equal((await find('hobbies')).categoryId, id);

  const again = await post('/api/categories', { name: 'HOBBIES', kind: 'income' });
  assert.equal(again.statusCode, 400);
  assert.equal((await choose(999, id)).statusCode, 400);
});

test('only transfers that need a decision are up for review', async (t) => {
  const { item, syncer, find, review, choose, post } = await connected(t);
  item.add(
    ...MOVEMENTS,
    fakeTransaction('maybe-out', { date: '2026-01-04', amount: 33, name: 'Maybe out' }),
    fakeTransaction('maybe-in', {
      date: '2026-01-04',
      amount: -33,
      account_id: 'savings',
      name: 'Maybe in',
    }),
  );
  await syncer.syncAll();
  const before = await review();
  assert.deepEqual(
    before.pairs.map((pair) => [pair.out.description, pair.in.description]),
    [['Maybe out', 'Maybe in']],
  );
  assert.deepEqual(
    before.unmatched.map(({ description }) => description),
    ['Transaction invest', 'Transaction elsewhere'],
  );
  assert.equal(before.total, 3);

  const [pair] = before.pairs;
  assert.ok(pair);
  await post('/api/transfers', { outId: pair.out.id, inId: pair.in.id, isTransfer: true });
  await choose((await find('Transaction invest')).id, 'investing');
  await choose((await find('Transaction elsewhere')).id, 'pets');
  assert.equal((await review()).total, 0);
});

test('a later ordinary category undoes a confirmed transfer', async (t) => {
  const { item, syncer, find, choose, post } = await connected(t);
  item.add(
    fakeTransaction('1', { amount: 33, name: 'Leaving' }),
    fakeTransaction('2', { amount: -33, account_id: 'savings', name: 'Arriving' }),
  );
  await syncer.syncAll();
  const [out, into] = [await find('Leaving'), await find('Arriving')];
  await post('/api/transfers', { outId: out.id, inId: into.id, isTransfer: true });
  assert.equal((await find('Leaving')).flow, 'transfer');
  await choose(out.id, 'pets');
  assert.equal((await find('Leaving')).flow, 'spending');
  assert.equal((await find('Arriving')).flow, 'income');
});

test('other currencies are left out and mentioned', async (t) => {
  const { item, syncer, get } = await connected(t);
  item.add(fakeTransaction('1'), fakeTransaction('2', { iso_currency_code: 'CAD', amount: 99 }));
  await syncer.syncAll();
  const { months, hasOtherCurrencies }: CashFlow = await get('/api/cash-flow');
  assert.equal(months[0]?.spendingCents, 1000);
  assert.equal(hasOtherCurrencies, true);
  assert.equal((await get('/api/transactions')).sumCents, null);
});
