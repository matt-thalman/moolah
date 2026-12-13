import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const folders: string[] = [];

// Done when the test file ends, because Windows cannot delete a database that is still open.
process.once('exit', () => {
  for (const path of folders) rmSync(path, { recursive: true, force: true });
});

export function temporaryFolder(): string {
  const path = mkdtempSync(join(tmpdir(), 'finance-tracker-test-'));
  folders.push(path);
  return path;
}

/** A database as an earlier version of the app left it, after its first `version` migrations. */
export function oldDatabase(version: number): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  const folder = new URL('../src/server/migrations/', import.meta.url);
  for (const name of readdirSync(folder).sort().slice(0, version)) {
    db.exec(readFileSync(new URL(name, folder), 'utf8'));
  }
  db.exec(`PRAGMA user_version = ${version}`);
  return db;
}
