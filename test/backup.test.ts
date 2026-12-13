import assert from 'node:assert/strict';
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { AppKey } from '../src/server/appKey.ts';
import { createBackup, isBackupDue, listBackups, restoreBackup } from '../src/server/backup.ts';
import { getSetting, setSetting } from '../src/server/database.ts';
import { openDataFolder } from '../src/server/dataFolder.ts';
import { memoryKeyStore } from '../src/server/keyStore.ts';
import { getSecret, setSecret } from '../src/server/secrets.ts';
import { openStore } from '../src/server/store.ts';
import { temporaryFolder } from './helpers.ts';

async function storeWithBackup() {
  const folder = openDataFolder(temporaryFolder());
  const keys = memoryKeyStore();
  const store = await openStore(folder, keys);
  setSetting(store.db, 'note', 'saved-in-backup');
  setSecret(store.db, store.key, 'plaid', 'access-token');
  const backup = await createBackup(store.db, store.key, folder);
  return { folder, keys, store, backup };
}

test('a clean computer is restored from only a backup and the recovery key', async () => {
  const { store, backup } = await storeWithBackup();
  const recoveryKey = store.key.toRecoveryKey();
  store.db.close();

  const newComputer = openDataFolder(temporaryFolder());
  const copied = join(newComputer.root, 'copied.ftbackup');
  copyFileSync(backup, copied);
  const newKeys = memoryKeyStore();
  const key = AppKey.fromRecoveryKey(recoveryKey);
  assert.equal(await restoreBackup(copied, key, newComputer), undefined);
  newKeys.save(key);

  const restored = await openStore(newComputer, newKeys);
  assert.equal(getSetting(restored.db, 'note'), 'saved-in-backup');
  assert.equal(getSecret(restored.db, restored.key, 'plaid'), 'access-token');
  restored.db.close();
});

test('a backup file reveals nothing and leaves no unencrypted copy', async () => {
  const { folder, store, backup } = await storeWithBackup();
  store.db.close();
  const contents = readFileSync(backup);
  assert.equal(contents.includes('saved-in-backup'), false);
  assert.equal(contents.includes('SQLite format'), false);
  assert.deepEqual(readdirSync(folder.root).sort(), ['backups', 'finance.db']);
  assert.equal(readdirSync(folder.backups).length, 1);
});

test('restoring keeps the data it replaces', async () => {
  const { folder, keys, store, backup } = await storeWithBackup();
  setSetting(store.db, 'note', 'changed-later');
  store.db.close();

  const setAside = await restoreBackup(backup, store.key, folder);
  assert.ok(setAside && existsSync(setAside));
  assert.ok(readFileSync(setAside).includes('changed-later'));
  const restored = await openStore(folder, keys);
  assert.equal(getSetting(restored.db, 'note'), 'saved-in-backup');
  restored.db.close();
});

test('a wrong key or damaged backup changes nothing', async () => {
  const { folder, store, backup } = await storeWithBackup();
  store.db.close();
  const before = readFileSync(folder.database);

  await assert.rejects(restoreBackup(backup, AppKey.generate(), folder), /Nothing was changed/);
  const bytes = readFileSync(backup);
  writeFileSync(backup, bytes.subarray(0, bytes.length - 100));
  await assert.rejects(restoreBackup(backup, store.key, folder), /Nothing was changed/);
  writeFileSync(backup, 'something else');
  await assert.rejects(restoreBackup(backup, store.key, folder), /not a Finance Tracker backup/);

  assert.ok(readFileSync(folder.database).equals(before));
  assert.deepEqual(readdirSync(folder.root).sort(), ['backups', 'finance.db']);
});

test('restoring is refused while the app is running', async () => {
  const { store, backup, folder } = await storeWithBackup();
  await assert.rejects(restoreBackup(backup, store.key, folder), /already running/);
  assert.equal(getSetting(store.db, 'note'), 'saved-in-backup');
  store.db.close();
});

test('a damaged database and its leftover journal do not block or spoil a restore', async () => {
  const { folder, keys, store, backup } = await storeWithBackup();
  store.db.close();
  writeFileSync(folder.database, 'not a database at all'.repeat(500));
  writeFileSync(`${folder.database}-journal`, 'leftover');

  await restoreBackup(backup, store.key, folder);
  assert.equal(existsSync(`${folder.database}-journal`), false);
  const restored = await openStore(folder, keys);
  assert.equal(getSetting(restored.db, 'note'), 'saved-in-backup');
  restored.db.close();
});

test('only the newest 30 backups are kept, and other files are left alone', async () => {
  const { folder, store } = await storeWithBackup();
  writeFileSync(join(folder.backups, 'mine.txt'), 'keep');
  for (let day = 10; day < 40; day++) {
    writeFileSync(join(folder.backups, `finance-202001${day}T000000000Z.ftbackup`), '');
  }
  const newest = await createBackup(store.db, store.key, folder);
  const names = listBackups(folder).map((backup) => backup.name);
  assert.equal(names.length, 30);
  assert.ok(newest.endsWith(names[0] ?? 'missing'));
  assert.ok(existsSync(join(folder.backups, 'mine.txt')));
  store.db.close();
});

test('a backup is due when the newest is over a day old', async () => {
  const folder = openDataFolder(temporaryFolder());
  assert.equal(isBackupDue(folder), true);
  writeFileSync(join(folder.backups, 'finance-20200101T000000000Z.ftbackup'), '');
  assert.equal(isBackupDue(folder), true);
  const store = await openStore(folder, memoryKeyStore());
  await createBackup(store.db, store.key, folder);
  assert.equal(isBackupDue(folder), false);
  store.db.close();
});
