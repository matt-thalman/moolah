import type { DatabaseSync } from 'node:sqlite';
import { matchKnown, SAME_WITHIN_DAYS } from '../core/match.ts';
import { reclassify } from './classification.ts';
import { releaseTransactions } from './connections.ts';
import { inTransaction } from './database.ts';
import { UserError } from './userError.ts';

/**
 * Moves a disconnected account's history into the connected account that replaces it, such as after
 * one bank took over another. Transactions that are in both become one.
 */
export function combineAccounts(db: DatabaseSync, oldId: number, newId: number): void {
  const find = db.prepare(
    `SELECT type, currency, disconnected_at FROM accounts
     JOIN connections ON connections.id = connection_id WHERE accounts.id = ?`,
  );
  const [before, after] = [find.get(oldId), find.get(newId)];
  if (!before || !after) throw new UserError('That account no longer exists.');
  if (before.disconnected_at === null || after.disconnected_at !== null) {
    throw new UserError('Only a disconnected account can be continued, in one that is connected.');
  }
  if (before.type !== after.type || before.currency !== after.currency) {
    throw new UserError("Those accounts aren't the same kind, so they can't be combined.");
  }

  inTransaction(db, () => {
    releaseTransactions(db, oldId);
    for (const [arrived, kept] of matchKnown(read(db, newId), read(db, oldId))) {
      takeOver(db, kept.id, arrived.id);
    }
    const ids = { oldId, newId };
    db.prepare('UPDATE transactions SET account_id = :newId WHERE account_id = :oldId').run(ids);
    db.prepare('UPDATE imports SET account_id = :newId WHERE account_id = :oldId').run(ids);
    db.prepare(
      `UPDATE OR IGNORE balance_snapshots SET account_id = :newId WHERE account_id = :oldId`,
    ).run(ids);
    db.prepare(
      `UPDATE holdings SET account_id = :newId WHERE account_id = :oldId
       AND date NOT IN (SELECT date FROM holdings WHERE account_id = :newId)`,
    ).run(ids);
    db.prepare(
      `UPDATE accounts SET counts_in_net_worth =
         (SELECT counts_in_net_worth FROM accounts WHERE id = :oldId) WHERE id = :newId`,
    ).run(ids);
    db.prepare('DELETE FROM accounts WHERE id = ?').run(oldId);
    reclassify(db);
  });
}

function read(db: DatabaseSync, accountId: number) {
  return db
    .prepare(
      `SELECT id, amount_cents, posted_date, authorized_date FROM transactions WHERE account_id = ?`,
    )
    .all(accountId)
    .map((row) => ({
      id: row.id as number,
      amountCents: row.amount_cents as number,
      postedDate: row.posted_date as string,
      authorizedDate: row.authorized_date as string | null,
      withinDays: SAME_WITHIN_DAYS,
    }));
}

/** Keeps the older row and its place in the user's decisions, with the newer one's details. */
function takeOver(db: DatabaseSync, keptId: number, arrivedId: number): void {
  const ids = { keptId, arrivedId };
  // What the user chose most recently wins.
  db.prepare(
    `INSERT OR REPLACE INTO transaction_edits (transaction_id, category_id)
     SELECT :keptId, category_id FROM transaction_edits WHERE transaction_id = :arrivedId`,
  ).run(ids);
  for (const side of ['out_id', 'in_id']) {
    db.prepare(
      `UPDATE OR IGNORE transfer_links SET ${side} = :keptId
       WHERE ${side} = :arrivedId AND status IN ('confirmed', 'rejected')`,
    ).run(ids);
  }
  // Frees the source id, which has to be unique.
  db.prepare(`UPDATE transactions SET source_id = 'replaced-' || source_id WHERE id = ?`).run(
    arrivedId,
  );
  db.prepare(
    `UPDATE transactions SET (source_id, posted_date, authorized_date, description, merchant,
       category, category_detail, pending, reported, import_id) =
       (SELECT substr(source_id, length('replaced-') + 1), posted_date, authorized_date,
          description, merchant, category, category_detail, pending, reported, import_id
        FROM transactions WHERE id = :arrivedId)
     WHERE id = :keptId`,
  ).run(ids);
  db.prepare('DELETE FROM transactions WHERE id = ?').run(arrivedId);
}
