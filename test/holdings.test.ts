import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConnectionInfo, Investments } from '../src/core/api.ts';
import { connectBank } from './app.ts';
import { fakeAccount, fakeHolding, fakeSecurity, fakeTransaction } from './fakePlaid.ts';

const HOLDINGS = '/investments/holdings/get';
const ACCOUNTS = [
  fakeAccount('checking'),
  fakeAccount('ira', { type: 'investment', subtype: 'ira' }),
];

test('holdings are read for investment accounts and replaced by each sync', async (t) => {
  const app = await connectBank(t, ACCOUNTS);
  const read = async (): Promise<Investments> => app.get('/api/investments');
  assert.deepEqual((await read()).holdings, []);

  app.item.securities = [
    fakeSecurity('fund', { name: 'Index Fund', ticker_symbol: 'INDX', type: 'etf' }),
    fakeSecurity('sweep', { name: 'Cash', type: 'mutual fund', is_cash_equivalent: true }),
    fakeSecurity('coin', { name: null, ticker_symbol: 'COIN', type: 'cryptocurrency' }),
  ];
  app.item.holdings = [
    fakeHolding('ira', 'fund', { quantity: 10.5, institution_price: 100.1, cost_basis: 900 }),
    fakeHolding('ira', 'sweep', { quantity: 25, institution_price: 1, institution_value: 25 }),
    // The same security twice, such as shares held in two lots.
    fakeHolding('ira', 'fund', { quantity: 1, institution_price: 100.1, institution_value: 100 }),
    fakeHolding('ira', 'coin', { quantity: 0.00000001, institution_price: 60000 }),
  ];
  await app.syncer.syncAll();
  const { accounts, holdings } = await read();
  assert.deepEqual(
    accounts.map(({ name, holdingsProblem }) => [name, holdingsProblem]),
    [['Account ira', null]],
  );
  assert.deepEqual(
    holdings.map(({ name, type, quantity, valueCents, costCents }) => [
      name,
      type,
      quantity,
      valueCents,
      costCents,
    ]),
    [
      // Without a reported value: 10.5 x 100.10.
      ['Index Fund', 'fund', '10.5', 105_105, 90_000],
      ['Index Fund', 'fund', '1', 10_000, null],
      ['Cash', 'cash', '25', 2_500, null],
      ['COIN', 'crypto', '0.00000001', 0, null],
    ],
  );

  app.item.holdings = [];
  await app.syncer.syncAll();
  assert.deepEqual((await read()).holdings, []);
});

test('a problem with holdings does not stop the rest of a sync', async (t) => {
  const app = await connectBank(t, ACCOUNTS);
  app.item.securities = [fakeSecurity('fund')];
  app.item.holdings = [fakeHolding('ira', 'fund')];
  await app.syncer.syncAll();

  app.item.holdings = [];
  app.item.add(fakeTransaction('new'));
  app.plaid.failures.push({ path: HOLDINGS, after: 0, code: 'ADDITIONAL_CONSENT_REQUIRED' });
  await app.syncer.syncAll();

  const [connection] = (await app.get('/api/connections')) as ConnectionInfo[];
  assert.equal(connection?.problem, null);
  assert.equal(connection?.holdingsProblem, 'ADDITIONAL_CONSENT_REQUIRED');
  assert.equal((await app.get('/api/transactions')).total, 1);
  // The last known holdings are still shown.
  assert.equal(((await app.get('/api/investments')) as Investments).holdings.length, 1);

  await app.syncer.syncAll();
  const [repaired] = (await app.get('/api/connections')) as ConnectionInfo[];
  assert.equal(repaired?.holdingsProblem, null);
});

test('holdings are only requested when there is an investment account', async (t) => {
  const app = await connectBank(t, [fakeAccount('checking')]);
  assert.ok(!app.plaid.requests.some(({ path }) => path === HOLDINGS));
});

test('consent for holdings is requested without hiding any institutions', async (t) => {
  const app = await connectBank(t, ACCOUNTS);
  const [connection] = (await app.get('/api/connections')) as ConnectionInfo[];
  await app.post('/api/plaid/link-token');
  await app.post('/api/plaid/link-token', { connectionId: connection?.id });

  const bodies = app.plaid.requests
    .filter(({ path }) => path === '/link/token/create')
    .map(({ body }) => body);
  assert.deepEqual(
    bodies.map((body) => [body.products, body.additional_consented_products]),
    [
      [['transactions'], ['investments']],
      [undefined, ['investments']],
    ],
  );
});
