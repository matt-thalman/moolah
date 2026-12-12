import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { BackupInfo } from '../core/api.ts';
import type { AppKey } from './appKey.ts';
import { openDatabase, pendingMigrations } from './database.ts';
import type { DataFolder } from './dataFolder.ts';
import { isKeyFor } from './secrets.ts';
import { UserError } from './userError.ts';

const HEADER = Buffer.from('FTBACKUP1');
const CONTEXT = 'finance.db';
const BACKUP_NAME = /^finance-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})Z\.ftbackup$/;
const KEEP = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Writes an encrypted copy of the database. Unencrypted data never reaches the disk. */
export async function createBackup(
  db: DatabaseSync,
  key: AppKey,
  folder: DataFolder,
): Promise<string> {
  const name = `finance-${stamp()}.ftbackup`;
  const path = join(folder.backups, name);
  const contents = Buffer.concat([HEADER, key.encrypt('backup', CONTEXT, db.serialize())]);

  // Renamed only once complete and flushed, so an interrupted backup is never mistaken for a good one.
  const partial = `${path}.partial`;
  await writeFile(partial, contents, { mode: 0o600, flush: true });
  renameSync(partial, path);

  for (const old of listBackups(folder).slice(KEEP)) rmSync(join(folder.backups, old.name));
  return path;
}

/** Newest first. */
export function listBackups(folder: DataFolder): BackupInfo[] {
  return readdirSync(folder.backups)
    .filter((name) => BACKUP_NAME.test(name))
    .sort()
    .reverse()
    .map((name) => ({
      name,
      size: statSync(join(folder.backups, name)).size,
      // Taken from the name because copying a file can change its modified time.
      createdAt: name.replace(BACKUP_NAME, '$1-$2-$3T$4:$5:$6.$7Z'),
    }));
}

export function isBackupDue(folder: DataFolder): boolean {
  const latest = listBackups(folder)[0];
  return !latest || Date.now() - Date.parse(latest.createdAt) > DAY_MS;
}

/**
 * Replaces the database with a backup. The current database is kept beside it.
 * Returns the path of the database that was set aside, if there was one.
 */
export async function restoreBackup(
  backupPath: string,
  key: AppKey,
  folder: DataFolder,
): Promise<string | undefined> {
  const contents = readBackup(backupPath, key);

  const incoming = `${folder.database}.incoming`;
  rmSync(incoming, { force: true });
  await writeFile(incoming, contents, { mode: 0o600, flush: true });
  try {
    verify(incoming, key);

    const setAside = setAsideCurrent(folder);
    try {
      renameSync(incoming, folder.database);
    } catch (error) {
      if (setAside) renameSync(setAside, folder.database);
      throw error;
    }
    return setAside;
  } finally {
    rmSync(incoming, { force: true });
  }
}

function setAsideCurrent(folder: DataFolder): string | undefined {
  const path = join(folder.root, `finance-before-restore-${stamp()}.db`);
  const exists = existsSync(folder.database);
  if (exists) {
    try {
      openDatabase(folder.database).close();
    } catch (error) {
      // "Already running" must stop the restore. A damaged database is a reason to carry on.
      if (error instanceof UserError) throw error;
    }
  }
  // SQLite would replay a leftover journal into the restored database and corrupt it.
  const journal = `${folder.database}-journal`;
  if (existsSync(journal)) renameSync(journal, `${path}-journal`);
  if (!exists) return undefined;
  renameSync(folder.database, path);
  return path;
}

function readBackup(path: string, key: AppKey): Buffer {
  if (!existsSync(path)) throw new UserError(`There is no backup at ${path}.`);
  const file = readFileSync(path);
  if (!file.subarray(0, HEADER.length).equals(HEADER)) {
    throw new UserError(`${path} is not a Finance Tracker backup.`);
  }
  try {
    return key.decrypt('backup', CONTEXT, file.subarray(HEADER.length));
  } catch {
    throw new UserError(
      'That recovery key does not open this backup, or the backup is damaged. Nothing was changed.',
    );
  }
}

function verify(path: string, key: AppKey): void {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const result = db.prepare('PRAGMA integrity_check').get()?.integrity_check;
    if (result !== 'ok' || !isKeyFor(db, key)) {
      throw new UserError('This backup is damaged. Nothing was changed.');
    }
    pendingMigrations(db);
  } finally {
    db.close();
  }
}

function stamp(): string {
  return new Date().toISOString().replace(/[-:.]/g, '');
}
