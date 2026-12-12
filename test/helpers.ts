import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppKey } from '../src/server/appKey.ts';
import type { KeyStore } from '../src/server/keyStore.ts';

/** Removed when the test file ends, because Windows cannot delete a database that is still open. */
export function temporaryFolder(): string {
  const path = mkdtempSync(join(tmpdir(), 'finance-tracker-test-'));
  process.once('exit', () => rmSync(path, { recursive: true, force: true }));
  return path;
}

/** Stands in for the operating system's credential store on one computer. */
export function memoryKeyStore(): KeyStore {
  let saved: AppKey | undefined;
  return {
    load: () => saved,
    save(key) {
      saved = key;
    },
  };
}
