import { chmodSync, readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { UserError } from './userError.ts';

const SQLITE_BUSY = 5;
const MIGRATIONS = new URL('./migrations/', import.meta.url);

/** Opens the database for this process alone. Call `migrate` before using it. */
export function openDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  try {
    // Exclusive locking stops a second copy of the app, or a restore, from using the file.
    db.exec('PRAGMA locking_mode = EXCLUSIVE; PRAGMA foreign_keys = ON;');
    db.exec('BEGIN EXCLUSIVE; COMMIT;');
  } catch (error) {
    db.close();
    if ((error as { errcode?: number }).errcode === SQLITE_BUSY) {
      throw new UserError('Finance Tracker is already running. Close it and try again.');
    }
    throw error;
  }
  if (process.platform !== 'win32' && path !== ':memory:') chmodSync(path, 0o600);
  return db;
}

export function schemaVersion(db: DatabaseSync): number {
  return Number(db.prepare('PRAGMA user_version').get()?.user_version);
}

export function pendingMigrations(db: DatabaseSync): string[] {
  const names = readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  const version = schemaVersion(db);
  if (version > names.length) {
    throw new UserError(
      'This data was saved by a newer version of Finance Tracker. Update the app.',
    );
  }
  return names.slice(version);
}

/** Each migration fully applies or leaves the database as it was. */
export function migrate(db: DatabaseSync): void {
  for (const name of pendingMigrations(db)) {
    inTransaction(db, () => {
      db.exec(readFileSync(new URL(name, MIGRATIONS), 'utf8'));
      db.exec(`PRAGMA user_version = ${schemaVersion(db) + 1}`);
    });
  }
}

export function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

export function getSetting(db: DatabaseSync, name: string): string | undefined {
  const row = db.prepare('SELECT value FROM settings WHERE name = ?').get(name);
  return row?.value as string | undefined;
}

export function setSetting(db: DatabaseSync, name: string, value: string): void {
  db.prepare(
    'INSERT INTO settings (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value',
  ).run(name, value);
}
