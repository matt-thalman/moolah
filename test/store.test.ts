import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { AppKey } from '../src/server/appKey.ts';
import { openDatabase, setSetting } from '../src/server/database.ts';
import { openDataFolder } from '../src/server/dataFolder.ts';
import { memoryKeyStore } from '../src/server/keyStore.ts';
import { getSecret, setSecret } from '../src/server/secrets.ts';
import { openStore } from '../src/server/store.ts';
import { temporaryFolder } from './helpers.ts';

test('a data folder inside a Git repository is refused before it is created', () => {
  const repo = temporaryFolder();
  mkdirSync(join(repo, '.git'));
  const inside = join(repo, 'nested', 'data');
  assert.throws(() => openDataFolder(inside), /inside the Git repository/);
  assert.equal(existsSync(inside), false);
});

test('a link to a data folder inside a Git repository is refused', () => {
  const repo = temporaryFolder();
  mkdirSync(join(repo, '.git'));
  const target = join(repo, 'data');
  mkdirSync(target);
  const link = join(temporaryFolder(), 'link');
  symlinkSync(target, link, 'junction');
  assert.throws(() => openDataFolder(link), /inside the Git repository/);
});

test('data and secrets are still there after a restart', async () => {
  const folder = openDataFolder(temporaryFolder());
  const keys = memoryKeyStore();
  const first = await openStore(folder, keys);
  setSecret(first.db, first.key, 'plaid', 'top-secret-value');
  first.db.close();

  const second = await openStore(folder, keys);
  assert.equal(getSecret(second.db, second.key, 'plaid'), 'top-secret-value');
  second.db.close();
  assert.equal(readFileSync(folder.database).includes('top-secret-value'), false);
});

test('a missing or wrong key never replaces the original', async () => {
  const folder = openDataFolder(temporaryFolder());
  const keys = memoryKeyStore();
  (await openStore(folder, keys)).db.close();

  const empty = memoryKeyStore();
  await assert.rejects(openStore(folder, empty), /recovery key/);
  assert.equal(empty.load(), undefined);

  const wrong = memoryKeyStore();
  wrong.save(AppKey.generate());
  await assert.rejects(openStore(folder, wrong), /does not match/);

  (await openStore(folder, keys)).db.close();
});

test('a first run that stopped halfway can be finished', async () => {
  const folder = openDataFolder(temporaryFolder());
  const keys = memoryKeyStore();
  const store = await openStore(folder, keys);
  store.db.exec('DELETE FROM secrets');
  store.db.close();
  (await openStore(folder, keys)).db.close();
  (await openStore(folder, keys)).db.close();
});

test('only one copy of the app can use the data', async () => {
  const folder = openDataFolder(temporaryFolder());
  const store = await openStore(folder, memoryKeyStore());
  setSetting(store.db, 'example', 'value');
  assert.throws(() => openDatabase(folder.database), /already running/);
  store.db.close();
  openDatabase(folder.database).close();
});

test('data from a newer version of the app is refused', async () => {
  const folder = openDataFolder(temporaryFolder());
  const keys = memoryKeyStore();
  const store = await openStore(folder, keys);
  store.db.exec('PRAGMA user_version = 999');
  store.db.close();
  await assert.rejects(openStore(folder, keys), /newer version/);
});
