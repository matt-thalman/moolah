import type { AppStatus } from '../core/api.ts';
import { getConnections } from './connections.ts';
import { getSetting, inTransaction, setSetting } from './database.ts';
import { type PlaidKeys, PlaidSource } from './plaid.ts';
import { getSecret, setSecret } from './secrets.ts';
import { SourceError } from './sourceError.ts';
import type { Store } from './store.ts';
import { UserError } from './userError.ts';

const KEYS = 'plaid-keys';
const ENVIRONMENT = 'plaid-environment';

/** Plaid's test banks, or real ones. Keys and connections only work in the one they came from. */
export interface PlaidEnvironment {
  name: 'sandbox' | 'production';
  url: string;
}

export const SANDBOX: PlaidEnvironment = { name: 'sandbox', url: 'https://sandbox.plaid.com' };
export const PRODUCTION: PlaidEnvironment = {
  name: 'production',
  url: 'https://production.plaid.com',
};

/** Stops test data from being opened as real data, or the other way around. */
export function requireEnvironment({ db }: Store, { name }: PlaidEnvironment): void {
  const saved = getSetting(db, ENVIRONMENT);
  if (saved === undefined || saved === name) return;
  throw new UserError(
    saved === 'sandbox'
      ? 'This data folder holds test data. Open it with "npm run dev", or choose another folder.'
      : 'This data folder holds real data. Open it with "npm start", or choose another folder.',
  );
}

/** The user's Plaid access, or undefined if there are no keys yet. */
export function plaidSource(store: Store, { url }: PlaidEnvironment): PlaidSource | undefined {
  const keys = readKeys(store);
  return keys && new PlaidSource(keys, url);
}

export function plaidStatus(store: Store): AppStatus['plaid'] {
  return readKeys(store) ? 'ready' : 'needs-keys';
}

export async function savePlaidKeys(
  store: Store,
  { name, url }: PlaidEnvironment,
  keys: PlaidKeys,
): Promise<void> {
  const { db, key } = store;
  const current = readKeys(store);
  if (current && current.clientId !== keys.clientId && getConnections(db).length > 0) {
    throw new UserError(
      'Your connected accounts belong to a different Plaid client ID. Use the same one.',
    );
  }
  try {
    await new PlaidSource(keys, url).checkKeys();
  } catch (error) {
    if (error instanceof SourceError && error.code === 'INVALID_API_KEYS') {
      const secret = name === 'sandbox' ? 'Sandbox' : 'Production';
      throw new UserError(
        `Plaid didn't accept those keys. Check that you copied the client ID and the ${secret} secret.`,
      );
    }
    throw error;
  }
  inTransaction(db, () => {
    setSecret(db, key, KEYS, JSON.stringify(keys));
    setSetting(db, ENVIRONMENT, name);
  });
}

function readKeys({ db, key }: Store): PlaidKeys | undefined {
  const saved = getSecret(db, key, KEYS);
  return saved === undefined ? undefined : JSON.parse(saved);
}
