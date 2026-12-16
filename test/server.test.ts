import assert from 'node:assert/strict';
import { type AddressInfo, connect } from 'node:net';
import { test } from 'node:test';
import { AppKey } from '../src/server/appKey.ts';
import { CONNECT, HOST, ORIGIN, startApp, startWithPlaid } from './app.ts';
import { FAKE_KEYS, fakeAccount, fakeTransaction } from './fakePlaid.ts';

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

test('another way of writing an API address still needs a session', async (t) => {
  const { app, send } = await startApp(t);
  // The router decodes these to /api/..., so a check of the address as sent would miss them.
  for (const url of ['/%61pi/status', '/%61%70%69/status', '/%61pi/transactions']) {
    assert.equal((await send(url)).statusCode, 401, url);
  }
  // An encoded slash stays encoded, so this names no route at all.
  assert.equal((await send('/api%2Fstatus')).statusCode, 404);
  const headers = { origin: ORIGIN };
  const key = await send('/%61pi/recovery-key', { method: 'POST', headers });
  assert.equal(key.statusCode, 401);

  // A full address in the request line, as sent to a proxy, is refused, because the router
  // would route it by its path.
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address() as AddressInfo;
  const status = await sendRaw(port, `GET http://${HOST}/api/status HTTP/1.1\r\nHost: ${HOST}`);
  assert.equal(status, 400);
});

test('the demo refuses Plaid however its address is written', async (t) => {
  const { post } = await startApp(t, undefined, 'demo');
  const response = await post('/%61pi/plaid/keys', FAKE_KEYS);
  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error, "The demo can't connect to Plaid.");
});

/** Sends a request exactly as written, which `inject` would tidy up, and returns its status. */
function sendRaw(port: number, head: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () =>
      socket.write(`${head}\r\nConnection: close\r\n\r\n`),
    );
    let reply = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      reply += chunk;
    });
    socket.on('error', reject);
    socket.on('end', () => resolve(Number(reply.split(' ')[1])));
  });
}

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

test('nothing can be connected before Plaid keys are saved', async (t) => {
  const { get, post } = await startApp(t);
  assert.equal((await get('/api/status')).plaid, 'needs-keys');
  assert.equal((await post('/api/plaid/link-token')).statusCode, 400);
  assert.equal((await post('/api/connections', CONNECT)).statusCode, 400);
});

test('Plaid keys are checked, then stored encrypted and never sent back', async (t) => {
  const { store, get, post } = await startWithPlaid(t);
  assert.equal((await get('/api/status')).plaid, 'needs-keys');
  const rejected = await post('/api/plaid/keys', { ...FAKE_KEYS, secret: 'wrong' });
  assert.equal(rejected.statusCode, 400);
  assert.match(rejected.json().error, /didn't accept/);
  assert.equal((await get('/api/status')).plaid, 'needs-keys');

  assert.equal((await post('/api/plaid/keys', FAKE_KEYS)).statusCode, 204);
  const status = await get('/api/status');
  assert.equal(status.plaid, 'ready');
  assert.equal(JSON.stringify(status).includes(FAKE_KEYS.secret), false);
  assert.equal(Buffer.from(store.db.serialize()).includes(FAKE_KEYS.secret), false);
});

test('an account is connected, backed up and synced', async (t) => {
  const { plaid, store, syncer, get, post } = await startWithPlaid(t);
  await post('/api/plaid/keys', FAKE_KEYS);
  const item = plaid.addItem('bank', [fakeAccount('checking', { name: 'Checking', mask: '1234' })]);
  item.add(fakeTransaction('one', { amount: 12.5, merchant_name: 'Corner Shop' }));

  const link = await post('/api/plaid/link-token');
  assert.equal(link.json().linkToken, 'link-token');
  const linkRequest = plaid.requests.find(({ path }) => path === '/link/token/create')?.body;
  assert.deepEqual(linkRequest?.transactions, { days_requested: 730 });

  const added = await post('/api/connections', CONNECT);
  assert.equal(added.statusCode, 201);
  assert.equal((await get('/api/status')).backups.length, 1);
  await syncer.sync(added.json().id);

  const [connection] = await get('/api/connections');
  assert.equal(connection.institution, 'Test Bank');
  assert.equal(connection.problem, null);
  assert.equal(connection.accounts[0].balanceCents, 10000);
  const page = await get('/api/transactions');
  assert.equal(page.total, 1);
  assert.equal(page.transactions[0].amountCents, -1250);

  assert.equal(JSON.stringify([connection, page]).includes('access-bank'), false);
  assert.equal(Buffer.from(store.db.serialize()).includes('access-bank'), false);
});

test('the same accounts cannot be connected twice', async (t) => {
  const { plaid, syncer, get, post } = await startWithPlaid(t);
  await post('/api/plaid/keys', FAKE_KEYS);
  plaid.addItem('bank', [fakeAccount('checking', { name: 'Checking', mask: '1234' })]);
  plaid.addItem('again', [fakeAccount('checking-2', { name: 'Checking', mask: '1234' })]);
  await syncer.sync((await post('/api/connections', CONNECT)).json().id);

  const again = await post('/api/connections', { ...CONNECT, publicToken: 'public-again' });
  assert.equal(again.statusCode, 400);
  assert.match(again.json().error, /already connected/);
  const exchanges = plaid.requests.filter(({ path }) => path === '/item/public_token/exchange');
  assert.equal(exchanges.length, 1);

  // Another person's accounts at the same bank are fine.
  const accounts = [{ name: 'Checking', mask: '9999' }];
  const other = { ...CONNECT, publicToken: 'public-again', accounts };
  assert.equal((await post('/api/connections', other)).statusCode, 201);
  assert.equal((await get('/api/connections')).length, 2);
});

test('an expired sign-in is repaired without making a new connection', async (t) => {
  const { plaid, syncer, get, post } = await startWithPlaid(t);
  await post('/api/plaid/keys', FAKE_KEYS);
  plaid.addItem('bank', [fakeAccount('checking')]);
  const { id } = (await post('/api/connections', CONNECT)).json();
  await syncer.sync(id);
  plaid.failures.push({ path: '/transactions/sync', after: 0, code: 'ITEM_LOGIN_REQUIRED' });
  await syncer.sync(id);
  assert.equal((await get('/api/connections'))[0].problem, 'ITEM_LOGIN_REQUIRED');

  assert.equal((await post('/api/plaid/link-token', { connectionId: id })).statusCode, 200);
  const repair = plaid.requests.at(-1)?.body;
  assert.equal(repair?.access_token, 'access-bank');
  assert.equal('products' in (repair ?? {}), false);
  assert.equal((await post(`/api/connections/${id}/sync`)).statusCode, 202);
  await syncer.sync(id);
  assert.equal((await get('/api/connections'))[0].problem, null);
  assert.equal((await post('/api/plaid/link-token', { connectionId: 999 })).statusCode, 400);
});

test('transactions can be searched, filtered and paged', async (t) => {
  const { plaid, syncer, get, post } = await startWithPlaid(t);
  await post('/api/plaid/keys', FAKE_KEYS);
  const item = plaid.addItem('bank', [fakeAccount('checking'), fakeAccount('card')]);
  const food = { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_COFFEE' };
  item.add(
    fakeTransaction('a', { date: '2026-01-31', amount: 1200, name: '100% Cotton Co' }),
    fakeTransaction('b', { date: '2026-02-01', authorized_date: '2026-01-30', name: 'RENT' }),
    fakeTransaction('c', { date: '2026-03-01', account_id: 'card', merchant_name: 'Café Uno' }),
    fakeTransaction('d', { date: '2026-03-02', amount: -1200, personal_finance_category: food }),
  );
  await syncer.sync((await post('/api/connections', CONNECT)).json().id);

  const find = async (query: string) =>
    (await get(`/api/transactions?${query}`)).transactions.map((found: { description: string }) =>
      found.description.at(-1),
    );
  assert.deepEqual(await find(''), ['d', 'c', 'o', 'T']);
  assert.deepEqual(await find('search=rent'), ['T']);
  assert.deepEqual(await find(`search=${encodeURIComponent('Café')}`), ['c']);
  assert.deepEqual(await find('search=restaurants+and'), ['d']);
  assert.deepEqual(await find('search=%25'), ['o']);
  assert.deepEqual(await find(`search=${encodeURIComponent('$1,200')}`), ['d', 'o']);
  assert.deepEqual(await find(`search=${encodeURIComponent("' OR 1=1 --")}`), []);
  assert.deepEqual(await find('from=2026-01-30&to=2026-01-30'), ['T']);
  const card = (await get('/api/connections'))[0].accounts.find(
    (account: { name: string }) => account.name === 'Account card',
  );
  assert.deepEqual(await find(`accountId=${card.id}`), ['c']);
  assert.equal(
    (await get('/api/transactions?from=yesterday')).error,
    'That request was not valid.',
  );

  for (let i = 0; i < 120; i++) item.add(fakeTransaction(`many-${i}`, { date: '2026-04-01' }));
  await syncer.syncAll();
  const first = await get('/api/transactions');
  const second = await get('/api/transactions?offset=100');
  assert.equal(first.total, 124);
  const ids = [...first.transactions, ...second.transactions].map(({ id }) => id);
  assert.equal(new Set(ids).size, 124);
});
