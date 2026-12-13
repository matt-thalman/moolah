import type { DatabaseSync } from 'node:sqlite';
import type { AppKey } from './appKey.ts';

const KEY_CHECK = 'key-check';

export function setSecret(db: DatabaseSync, key: AppKey, name: string, value: string): void {
  db.prepare(
    'INSERT INTO secrets (name, sealed) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET sealed = excluded.sealed',
  ).run(name, key.encrypt('secrets', name, Buffer.from(value)));
}

export function getSecret(db: DatabaseSync, key: AppKey, name: string): string | undefined {
  const row = db.prepare('SELECT sealed FROM secrets WHERE name = ?').get(name);
  return row && key.decrypt('secrets', name, row.sealed as Uint8Array).toString();
}

export function deleteSecret(db: DatabaseSync, name: string): void {
  db.prepare('DELETE FROM secrets WHERE name = ?').run(name);
}

/** Records which key this database belongs to, so a wrong key is caught before it is used. */
export function writeKeyCheck(db: DatabaseSync, key: AppKey): void {
  setSecret(db, key, KEY_CHECK, 'ok');
}

export function hasKeyCheck(db: DatabaseSync): boolean {
  return db.prepare('SELECT 1 FROM secrets WHERE name = ?').get(KEY_CHECK) !== undefined;
}

export function isKeyFor(db: DatabaseSync, key: AppKey): boolean {
  try {
    return getSecret(db, key, KEY_CHECK) === 'ok';
  } catch {
    return false;
  }
}
