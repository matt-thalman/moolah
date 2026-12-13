import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CashFlow, NetWorth } from '../src/core/api.ts';
import { localDay } from '../src/core/day.ts';
import { fillWithDemoData } from '../src/server/demo.ts';
import { readOptions } from '../src/server/options.ts';
import { startApp } from './app.ts';

test('the demo fills every screen and never reaches Plaid', async (t) => {
  const { store, get, post } = await startApp(t, undefined, 'demo');
  fillWithDemoData(store, localDay(new Date()));

  const status = await get('/api/status');
  assert.equal(status.mode, 'demo');
  assert.equal(status.recoveryKeySaved, true);
  assert.equal((await get('/api/connections')).length, 4);
  assert.ok((await get('/api/transactions')).total > 500);
  assert.ok((await get('/api/investments')).accounts.length === 2);
  const worth: NetWorth = await get('/api/net-worth');
  assert.ok(worth.items.length >= 8);
  const flow: CashFlow = await get('/api/cash-flow');
  assert.ok(flow.months.length >= 12);
  // Enough to show what reviewing is, without burying the reader.
  assert.equal((await get('/api/review')).total, 2);

  const keys = { clientId: 'a', secret: 'b' };
  assert.equal((await post('/api/plaid/link-token')).statusCode, 400);
  assert.equal((await post('/api/plaid/keys', keys)).statusCode, 400);
});

test('the demo looks the same however it is started on a given day, at any time of year', async (t) => {
  const totals = [];
  for (const day of ['2026-03-01', '2026-03-01', '2028-02-29']) {
    const { store } = await startApp(t, undefined, 'demo');
    fillWithDemoData(store, day);
    const row = store.db
      .prepare('SELECT sum(amount_cents) AS total, max(posted_date) AS latest FROM transactions')
      .get();
    assert.equal(row?.latest, day);
    totals.push(row?.total);
  }
  assert.equal(totals[0], totals[1]);
});

test("the demo can't be pointed at saved data", () => {
  assert.equal(readOptions(['--demo']).mode, 'demo');
  assert.throws(() => readOptions(['--demo', '--dev']), /temporary data folder/);
  assert.throws(() => readOptions(['--demo', '--data-folder', 'x']), /temporary data folder/);
});
