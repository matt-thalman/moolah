import type { DownloadResult } from '../core/api.ts';
import {
  applyChanges,
  type Connection,
  countTransactions,
  getAccessToken,
  getConnections,
  recordFailure,
} from './connections.ts';
import type { PlaidSource } from './plaid.ts';
import { SourceError } from './sourceError.ts';
import type { Store } from './store.ts';

const SECOND_MS = 1000;
const HOUR_MS = 60 * 60 * SECOND_MS;
const REGULAR_INTERVAL_MS = 12 * HOUR_MS;
const RETRY_INTERVAL_MS = HOUR_MS;
/** Plaid gathers older transactions for a few minutes after an account is connected. */
const FIRST_HISTORY_INTERVAL_MS = 15 * SECOND_MS;

export function isSyncDue(connection: Connection, now: number): boolean {
  if (!connection.lastAttemptAt) return true;
  const sinceAttempt = now - Date.parse(connection.lastAttemptAt);
  if (connection.problem === null && !connection.historyComplete) {
    const isNew = now - Date.parse(connection.createdAt) < HOUR_MS;
    return sinceAttempt >= (isNew ? FIRST_HISTORY_INTERVAL_MS : RETRY_INTERVAL_MS);
  }
  return sinceAttempt >= (connection.problem ? RETRY_INTERVAL_MS : REGULAR_INTERVAL_MS);
}

export class Syncer {
  readonly #store: Store;
  readonly #source: () => PlaidSource | undefined;
  readonly #running = new Map<number, Promise<void>>();
  #stopped = false;

  constructor(store: Store, source: () => PlaidSource | undefined) {
    this.#store = store;
    this.#source = source;
  }

  isSyncing(id: number): boolean {
    return this.#running.has(id);
  }

  /** Joins the sync already under way for this connection, if there is one. Never rejects. */
  sync(id: number): Promise<void> {
    const current = this.#running.get(id);
    if (current) return current;
    const started = this.#sync(id).finally(() => this.#running.delete(id));
    this.#running.set(id, started);
    return started;
  }

  async syncAll(): Promise<void> {
    await Promise.all(getConnections(this.#store.db).map(({ id }) => this.sync(id)));
  }

  async syncDue(now = Date.now()): Promise<void> {
    const due = getConnections(this.#store.db).filter((connection) => isSyncDue(connection, now));
    await Promise.all(due.map(({ id }) => this.sync(id)));
  }

  /**
   * Reads everything Plaid has instead of only what changed, to find transactions that are missing
   * here. Existing ones keep their rows, and so the user's choices. Rejects if Plaid does.
   */
  async downloadAgain(id: number): Promise<DownloadResult> {
    // First, because starting over skips the news that a transaction was removed.
    await this.sync(id);
    while (this.#running.has(id)) await this.#running.get(id);

    const { db } = this.#store;
    const before = countTransactions(db, id);
    const download = this.#download(id, true);
    const settled = download.then(
      () => {},
      () => {},
    );
    this.#running.set(
      id,
      settled.finally(() => this.#running.delete(id)),
    );
    const received = await download;
    return { received, added: countTransactions(db, id) - before };
  }

  /** Call before closing the database. Results that arrive later are dropped and fetched next time. */
  stop(): void {
    this.#stopped = true;
  }

  async #sync(id: number): Promise<void> {
    try {
      await this.#download(id, false);
    } catch (error) {
      if (this.#stopped) return;
      if (!(error instanceof SourceError)) console.error('A sync failed unexpectedly:', error);
      recordFailure(this.#store.db, id, error instanceof SourceError ? error.code : 'UNEXPECTED');
    }
  }

  /** Returns how many new or changed transactions arrived. */
  async #download(id: number, everything: boolean): Promise<number> {
    const { db, key } = this.#store;
    const source = this.#source();
    const connection = getConnections(db).find((candidate) => candidate.id === id);
    const accessToken = getAccessToken(db, key, id);
    if (!source || !connection || !accessToken) throw new SourceError('NOT_SET_UP');

    const cursor = everything ? null : connection.syncCursor;
    const changes = await source.fetchChanges(accessToken, cursor);
    // It may have been disconnected, and its history deleted, in the meantime.
    const isWanted = !this.#stopped && getConnections(db).some((current) => current.id === id);
    if (isWanted) applyChanges(db, id, changes);
    return new Set(changes.transactions.map(({ sourceId }) => sourceId)).size;
  }
}
