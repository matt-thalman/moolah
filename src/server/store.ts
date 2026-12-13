import { existsSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { AppKey } from './appKey.ts';
import { createBackup } from './backup.ts';
import { reclassify } from './classification.ts';
import {
  inTransaction,
  migrate,
  openDatabase,
  pendingMigrations,
  schemaVersion,
} from './database.ts';
import type { DataFolder } from './dataFolder.ts';
import type { KeyStore } from './keyStore.ts';
import { hasKeyCheck, isKeyFor, writeKeyCheck } from './secrets.ts';
import { UserError } from './userError.ts';

export interface Store {
  db: DatabaseSync;
  key: AppKey;
  folder: DataFolder;
}

/** Opens the user's data, creating the key and database the first time. */
export async function openStore(folder: DataFolder, keys: KeyStore): Promise<Store> {
  let key = keys.load();
  if (!key) {
    // A new key could never open the existing data, so ask for the original instead.
    if (existsSync(folder.database)) {
      throw new UserError(
        'The key for your data is missing from this computer. Run "npm run unlock" and enter your recovery key.',
      );
    }
    key = AppKey.generate();
    keys.save(key);
  }

  const db = openDatabase(folder.database);
  try {
    // A first run that was interrupted can leave tables without a key check.
    const isNew = schemaVersion(db) === 0 || !hasKeyCheck(db);
    if (!isNew && !isKeyFor(db, key)) {
      throw new UserError(
        'The key on this computer does not match your data. Run "npm run unlock" and enter your recovery key.',
      );
    }
    if (!isNew && pendingMigrations(db).length > 0) await createBackup(db, key, folder);
    migrate(db);
    if (isNew) writeKeyCheck(db, key);
    // The way transactions are classified can change between versions of the app.
    inTransaction(db, () => reclassify(db));
    return { db, key, folder };
  } catch (error) {
    db.close();
    throw error;
  }
}
