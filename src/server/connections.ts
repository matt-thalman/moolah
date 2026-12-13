import type { DatabaseSync } from 'node:sqlite';
import type { AccountInfo, ConnectionInfo } from '../core/api.ts';
import { localDay } from '../core/day.ts';
import { matchKnown, SAME_WITHIN_DAYS } from '../core/match.ts';
import type { SourceAccount, SourceChanges, SourceTransaction } from '../core/model.ts';
import type { AppKey } from './appKey.ts';
import { reclassify } from './classification.ts';
import { inTransaction } from './database.ts';
import { saveHoldings } from './holdings.ts';
import { deleteSecret, getSecret, setSecret } from './secrets.ts';

/** How long a pending transaction can take to post. */
const MAX_POSTING_MS = 10 * 24 * 60 * 60 * 1000;

export interface Connection {
  id: number;
  syncCursor: string | null;
  createdAt: string;
  historyComplete: boolean;
  lastAttemptAt: string | null;
  problem: string | null;
}

export interface NewConnection {
  sourceId: string;
  accessToken: string;
  institution: { id: string | null; name: string };
}

/** Saves the connection and its token together, so neither can exist without the other. */
export function addConnection(db: DatabaseSync, key: AppKey, added: NewConnection): number {
  return inTransaction(db, () => {
    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO connections (source_id, institution_id, institution_name, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(added.sourceId, added.institution.id, added.institution.name, new Date().toISOString());
    const id = Number(lastInsertRowid);
    setSecret(db, key, accessTokenName(id), added.accessToken);
    return id;
  });
}

export function getAccessToken(db: DatabaseSync, key: AppKey, id: number): string | undefined {
  return getSecret(db, key, accessTokenName(id));
}

function accessTokenName(id: number): string {
  return `connection-${id}-access-token`;
}

/** Leaves out the ones that were disconnected. */
export function getConnections(db: DatabaseSync): Connection[] {
  return db
    .prepare('SELECT * FROM connections WHERE disconnected_at IS NULL ORDER BY id')
    .all()
    .map((row) => ({
      id: row.id as number,
      syncCursor: row.sync_cursor as string | null,
      createdAt: row.created_at as string,
      historyComplete: row.history_complete === 1,
      lastAttemptAt: row.last_attempt_at as string | null,
      problem: row.problem as string | null,
    }));
}

export function countConnectionsUsed(db: DatabaseSync): number {
  return db.prepare('SELECT count(*) AS used FROM connections').get()?.used as number;
}

export function countTransactions(db: DatabaseSync, id: number): number {
  return db
    .prepare(
      `SELECT count(*) AS total FROM transactions JOIN accounts ON accounts.id = account_id
       WHERE connection_id = ?`,
    )
    .get(id)?.total as number;
}

/** Forgets the access token. The accounts and their history stay until `deleteHistory`. */
export function disconnect(db: DatabaseSync, id: number): void {
  inTransaction(db, () => {
    db.prepare(
      `UPDATE connections SET disconnected_at = ?, problem = NULL, holdings_problem = NULL,
         consent_expires_at = NULL
       WHERE id = ?`,
    ).run(new Date().toISOString(), id);
    deleteSecret(db, accessTokenName(id));
  });
}

export function deleteHistory(db: DatabaseSync, id: number): void {
  inTransaction(db, () => {
    db.prepare('DELETE FROM accounts WHERE connection_id = ?').run(id);
    reclassify(db);
  });
}

/**
 * Whether the same institution is already connected with one of these accounts. Plaid's account ids
 * differ between connections, so names and last digits are compared.
 */
export function isConnected(
  db: DatabaseSync,
  institutionId: string | null,
  accounts: { name: string; mask: string | null }[],
): boolean {
  const query = db.prepare(
    `SELECT 1 FROM accounts JOIN connections ON connections.id = accounts.connection_id
     WHERE disconnected_at IS NULL AND institution_id = ? AND name = ? AND mask IS ?`,
  );
  return accounts.some(({ name, mask }) => query.get(institutionId, name, mask) !== undefined);
}

export function recordFailure(db: DatabaseSync, id: number, problem: string): void {
  db.prepare('UPDATE connections SET problem = ?, last_attempt_at = ? WHERE id = ?').run(
    problem,
    new Date().toISOString(),
    id,
  );
}

/** Applies a complete set of changes and the new cursor together, or nothing at all. */
export function applyChanges(
  db: DatabaseSync,
  id: number,
  changes: SourceChanges,
  at = new Date(),
): void {
  const today = localDay(at);
  inTransaction(db, () => {
    for (const account of changes.accounts) {
      continueDisconnected(db, id, account);
      saveAccount(db, id, account, today);
    }
    const holdingsProblem = saveHoldings(db, id, changes.holdings, today);
    const transactions = withInferredReplacements(db, id, changes);
    for (const transaction of withTakeovers(db, id, transactions)) {
      saveTransaction(db, id, transaction);
    }

    // Last, because Plaid also lists a pending transaction here when its posted version arrives.
    const remove = db.prepare(
      `DELETE FROM transactions WHERE source_id = ?
       AND account_id IN (SELECT id FROM accounts WHERE connection_id = ?)`,
    );
    for (const sourceId of changes.removedSourceIds) remove.run(sourceId, id);

    reclassify(db);

    const now = at.toISOString();
    db.prepare(
      `UPDATE connections SET sync_cursor = ?, history_complete = ?, last_attempt_at = ?,
         last_synced_at = ?, problem = NULL, holdings_problem = ?,
         consent_expires_at = ?
       WHERE id = ?`,
    ).run(
      changes.cursor,
      changes.historyComplete ? 1 : 0,
      now,
      now,
      holdingsProblem,
      changes.consentExpiresAt,
      id,
    );
  });
}

/**
 * Some posted transactions don't say which pending one they replace. If exactly one fits, it is
 * treated as the same transaction, so that the user's choices for it are kept.
 */
function withInferredReplacements(
  db: DatabaseSync,
  connectionId: number,
  { transactions, removedSourceIds }: SourceChanges,
): SourceTransaction[] {
  const claimed = new Set(transactions.map(({ replacesSourceId }) => replacesSourceId));
  const find = db.prepare(
    `SELECT transactions.source_id AS sourceId, accounts.source_id AS account, amount_cents AS amount,
       posted_date AS date
     FROM transactions JOIN accounts ON accounts.id = account_id
     WHERE transactions.source_id = ? AND connection_id = ? AND pending = 1`,
  );
  const disappearing = removedSourceIds
    .filter((sourceId) => !claimed.has(sourceId))
    .map((sourceId) => find.get(sourceId, connectionId))
    .filter((row) => row !== undefined);
  if (disappearing.length === 0) return transactions;

  const exists = db.prepare('SELECT 1 FROM transactions WHERE source_id = ?');
  const arriving = transactions.filter(
    ({ pending, replacesSourceId, sourceId }) =>
      !pending &&
      !replacesSourceId &&
      !exists.get(sourceId) &&
      !removedSourceIds.includes(sourceId),
  );
  const fits = (gone: (typeof disappearing)[number], posted: SourceTransaction) =>
    gone.account === posted.accountSourceId &&
    gone.amount === posted.amountCents &&
    Math.abs(Date.parse(gone.date as string) - Date.parse(posted.postedDate)) <= MAX_POSTING_MS;

  const replacements = new Map<SourceTransaction, string>();
  for (const gone of disappearing) {
    const [posted, ...others] = arriving.filter((candidate) => fits(gone, candidate));
    if (!posted || others.length > 0) continue;
    if (disappearing.filter((other) => fits(other, posted)).length === 1) {
      replacements.set(posted, gone.sourceId as string);
    }
  }
  return transactions.map((transaction) => {
    const replacesSourceId = replacements.get(transaction);
    return replacesSourceId ? { ...transaction, replacesSourceId } : transaction;
  });
}

/** Lets transactions from a file or an earlier connection become the ones that arrive now. */
function withTakeovers(
  db: DatabaseSync,
  connectionId: number,
  transactions: SourceTransaction[],
): SourceTransaction[] {
  const unreported = db
    .prepare(
      `SELECT transactions.source_id AS sourceId, accounts.source_id AS account,
         amount_cents AS amountCents, posted_date AS postedDate, authorized_date AS authorizedDate
       FROM transactions JOIN accounts ON accounts.id = account_id
       WHERE connection_id = ? AND reported = 0`,
    )
    .all(connectionId)
    .map((row) => ({
      sourceId: row.sourceId as string,
      account: row.account as string,
      amountCents: row.amountCents as number,
      postedDate: row.postedDate as string,
      authorizedDate: row.authorizedDate as string | null,
      withinDays: SAME_WITHIN_DAYS,
    }));
  if (unreported.length === 0) return transactions;

  const exists = db.prepare('SELECT 1 FROM transactions WHERE source_id = ?');
  // The same one can arrive twice, as added and then modified, and the later version counts.
  const latest = new Map(transactions.map((transaction) => [transaction.sourceId, transaction]));
  const arriving = [...latest.values()].filter(
    ({ replacesSourceId, sourceId }) =>
      !exists.get(sourceId) && !(replacesSourceId && exists.get(replacesSourceId)),
  );
  const takeovers = new Map<string, string>();
  for (const account of new Set(unreported.map((known) => known.account))) {
    const matches = matchKnown(
      arriving.filter(({ accountSourceId }) => accountSourceId === account),
      unreported.filter((known) => known.account === account),
    );
    for (const [{ sourceId }, known] of matches) takeovers.set(sourceId, known.sourceId);
  }
  return transactions.map((transaction) => {
    const replacesSourceId = takeovers.get(transaction.sourceId);
    return replacesSourceId ? { ...transaction, replacesSourceId } : transaction;
  });
}

/**
 * Moves a disconnected account to this connection if it is clearly the same one, which keeps its
 * history and the user's choices. Otherwise the user can do it with `combineAccounts`.
 */
function continueDisconnected(
  db: DatabaseSync,
  connectionId: number,
  { sourceId, name, mask, type, currency }: SourceAccount,
): void {
  if (mask === null || db.prepare('SELECT 1 FROM accounts WHERE source_id = ?').get(sourceId)) {
    return;
  }
  const [found, ...others] = db
    .prepare(
      `SELECT accounts.id FROM accounts JOIN connections ON connections.id = connection_id
       WHERE disconnected_at IS NOT NULL
         AND institution_id = (SELECT institution_id FROM connections WHERE id = ?)
         AND name = ? AND mask = ? AND type = ? AND currency = ?`,
    )
    .all(connectionId, name, mask, type, currency);
  if (!found || others.length > 0) return;
  const id = found.id as number;
  releaseTransactions(db, id);
  db.prepare('UPDATE accounts SET connection_id = ?, source_id = ? WHERE id = ?').run(
    connectionId,
    sourceId,
    id,
  );
}

/** Call inside a database transaction, before another connection starts reporting the account. */
export function releaseTransactions(db: DatabaseSync, accountId: number): void {
  // The old connection can no longer say what became of these, and the new one reports them itself.
  db.prepare('DELETE FROM transactions WHERE account_id = ? AND pending = 1').run(accountId);
  db.prepare('UPDATE transactions SET reported = 0 WHERE account_id = ?').run(accountId);
}

function saveAccount(
  db: DatabaseSync,
  connectionId: number,
  account: SourceAccount,
  today: string,
): void {
  db.prepare(
    `INSERT INTO accounts
       (connection_id, source_id, name, mask, type, subtype, currency, balance_cents)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (source_id) DO UPDATE SET
       name = excluded.name, mask = excluded.mask, type = excluded.type,
       subtype = excluded.subtype, currency = excluded.currency,
       balance_cents = excluded.balance_cents`,
  ).run(
    connectionId,
    account.sourceId,
    account.name,
    account.mask,
    account.type,
    account.subtype,
    account.currency,
    account.balanceCents,
  );
  if (account.balanceCents === null) return;
  // Keeps the last balance of the day, which also replaces one that the user entered for today.
  db.prepare(
    `INSERT INTO balance_snapshots (account_id, date, balance_cents, entered)
     SELECT id, ?, ?, 0 FROM accounts WHERE source_id = ?
     ON CONFLICT (account_id, date) DO UPDATE SET
       balance_cents = excluded.balance_cents, entered = 0`,
  ).run(today, account.balanceCents, account.sourceId);
}

function saveTransaction(
  db: DatabaseSync,
  connectionId: number,
  transaction: SourceTransaction,
): void {
  const account = db
    .prepare('SELECT id FROM accounts WHERE source_id = ? AND connection_id = ?')
    .get(transaction.accountSourceId, connectionId);
  if (!account) throw new Error('A transaction arrived for an unknown account');

  if (transaction.replacesSourceId) {
    // Keeps the same row, and so anything attached to it, when a pending transaction posts.
    db.prepare(
      `UPDATE transactions SET source_id = :posted
       WHERE source_id = :pending AND account_id = :account
       AND NOT EXISTS (SELECT 1 FROM transactions WHERE source_id = :posted)`,
    ).run({
      posted: transaction.sourceId,
      pending: transaction.replacesSourceId,
      account: account.id as number,
    });
  }

  db.prepare(
    `INSERT INTO transactions
       (account_id, source_id, amount_cents, currency, posted_date, authorized_date,
        description, merchant, category, category_detail, pending)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (source_id) DO UPDATE SET
       account_id = excluded.account_id, amount_cents = excluded.amount_cents,
       currency = excluded.currency, posted_date = excluded.posted_date,
       authorized_date = excluded.authorized_date, description = excluded.description,
       merchant = excluded.merchant, category = excluded.category,
       category_detail = excluded.category_detail, pending = excluded.pending,
       reported = 1, import_id = NULL`,
  ).run(
    account.id as number,
    transaction.sourceId,
    transaction.amountCents,
    transaction.currency,
    transaction.postedDate,
    transaction.authorizedDate,
    transaction.description,
    transaction.merchant,
    transaction.category,
    transaction.categoryDetail,
    transaction.pending ? 1 : 0,
  );
}

/** Includes disconnected ones that still have history. */
export function listConnections(
  db: DatabaseSync,
  isSyncing: (id: number) => boolean,
): ConnectionInfo[] {
  const accounts = db.prepare(
    `SELECT id, name, mask, type, subtype, currency, balance_cents FROM accounts
     WHERE connection_id = ? ORDER BY type, name, id`,
  );
  return db
    .prepare(
      `SELECT * FROM connections
       WHERE disconnected_at IS NULL
         OR EXISTS (SELECT 1 FROM accounts WHERE connection_id = connections.id)
       ORDER BY disconnected_at IS NOT NULL, institution_name, id`,
    )
    .all()
    .map((row) => ({
      id: row.id as number,
      institution: row.institution_name as string,
      historyComplete: row.history_complete === 1,
      lastSyncedAt: row.last_synced_at as string | null,
      problem: row.problem as string | null,
      holdingsProblem: row.holdings_problem as string | null,
      consentExpiresAt: row.consent_expires_at as string | null,
      disconnectedAt: row.disconnected_at as string | null,
      syncing: isSyncing(row.id as number),
      accounts: accounts.all(row.id as number).map(
        (account): AccountInfo => ({
          id: account.id as number,
          name: account.name as string,
          mask: account.mask as string | null,
          type: account.type as AccountInfo['type'],
          subtype: account.subtype as string | null,
          currency: account.currency as string,
          balanceCents: account.balance_cents as number | null,
        }),
      ),
    }));
}
