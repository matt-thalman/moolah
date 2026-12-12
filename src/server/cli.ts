import { createInterface } from 'node:readline';
import { AppKey } from './appKey.ts';
import { createBackup, restoreBackup } from './backup.ts';
import { openDatabase } from './database.ts';
import { openDataFolder } from './dataFolder.ts';
import { osKeyStore } from './keyStore.ts';
import { readOptions } from './options.ts';
import { isKeyFor } from './secrets.ts';
import { openStore } from './store.ts';
import { UserError } from './userError.ts';

const USAGE = `Usage:
  npm run backup                    Save an encrypted backup
  npm run restore -- <backup file>  Replace your data with a backup
  npm run unlock                    Enter your recovery key on this computer`;

async function run(): Promise<void> {
  const options = readOptions();
  const [command, file] = options.arguments;
  if (!command || !['backup', 'restore', 'unlock'].includes(command)) throw new UserError(USAGE);
  if (command === 'restore' && !file) throw new UserError(USAGE);

  const folder = openDataFolder(options.dataFolder);
  const keys = osKeyStore(folder.root);

  if (command === 'backup') {
    const store = await openStore(folder, keys);
    try {
      console.log(`Backup saved to ${await createBackup(store.db, store.key, folder)}`);
    } finally {
      store.db.close();
    }
  } else if (command === 'restore' && file) {
    // Always asked for, which also proves the saved copy of the recovery key works.
    const key = await askForRecoveryKey();
    const setAside = await restoreBackup(file, key, folder);
    keys.save(key);
    console.log('Your data was restored.');
    if (setAside) console.log(`The data it replaced is in ${setAside}`);
  } else {
    const key = await askForRecoveryKey();
    const db = openDatabase(folder.database);
    try {
      if (!isKeyFor(db, key)) throw new UserError('That recovery key is not for this data.');
    } finally {
      db.close();
    }
    keys.save(key);
    console.log('Unlocked. You can start Finance Tracker now.');
  }
}

async function askForRecoveryKey(): Promise<AppKey> {
  process.stdout.write('Recovery key: ');
  for await (const line of createInterface({ input: process.stdin })) {
    return AppKey.fromRecoveryKey(line);
  }
  throw new UserError('No recovery key was entered, so nothing was changed.');
}

try {
  await run();
} catch (error) {
  if (!(error instanceof UserError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
