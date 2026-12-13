import type { DatabaseSync } from 'node:sqlite';
import { getSetting, setSetting } from './database.ts';

const SAVED_AT = 'recovery-key-saved-at';

/** Records that the user has kept a copy of the recovery key. */
export function confirmRecoveryKey(db: DatabaseSync): void {
  setSetting(db, SAVED_AT, new Date().toISOString());
}

export function isRecoveryKeySaved(db: DatabaseSync): boolean {
  return getSetting(db, SAVED_AT) !== undefined;
}
