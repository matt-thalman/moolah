import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CashFlow, Review, RuleReach } from '../core/api.ts';
import { type CashFlowSum, totalMonths } from '../core/cashFlow.ts';
import type { CategoryKind } from '../core/classify.ts';
import { previewRule, reclassify } from './classification.ts';
import { inTransaction } from './database.ts';
import { TRANSACTION_VIEW, toTransactionInfo } from './transactions.ts';
import { UserError } from './userError.ts';

const CURRENCY = 'USD';
const REVIEW_LIST_SIZE = 50;

/** Puts back what was there before a change. */
export type Undo = () => void;

export function getCashFlow(db: DatabaseSync, lastMonth: string): CashFlow {
  const counted = `transactions JOIN classifications ON transaction_id = transactions.id
     WHERE flow IN ('income', 'spending', 'investing')`;
  const sums = db
    .prepare(
      `SELECT substr(date, 1, 7) AS month, flow, category_id AS categoryId,
         sum(amount_cents) AS amountCents
       FROM ${counted} AND currency = ? GROUP BY month, flow, categoryId`,
    )
    .all(CURRENCY) as unknown as CashFlowSum[];
  const first = db
    .prepare(`SELECT min(date) AS date FROM ${counted} AND currency = ?`)
    .get(CURRENCY);
  const others = db.prepare(`SELECT 1 FROM ${counted} AND currency <> ? LIMIT 1`).get(CURRENCY);
  return {
    months: totalMonths(sums, lastMonth),
    since: (first?.date as string | null | undefined) ?? null,
    hasOtherCurrencies: others !== undefined,
  };
}

/** `settledBefore` leaves out recent transfers whose other half may still arrive. */
export function getReview(db: DatabaseSync, settledBefore: string): Review {
  const suggested = db
    .prepare(
      `SELECT out_id, in_id FROM transfer_links JOIN transactions ON id = out_id
       WHERE status = 'suggested' ORDER BY date DESC, out_id DESC, in_id`,
    )
    .all();
  const unmatched = `FROM view WHERE flow IN ('transfer', 'investing') AND decided_by = 'source'
    AND partner_id IS NULL AND date < ?
    AND id NOT IN (SELECT out_id FROM transfer_links WHERE status = 'suggested')
    AND id NOT IN (SELECT in_id FROM transfer_links WHERE status = 'suggested')`;
  const unmatchedCount = db
    .prepare(`WITH ${TRANSACTION_VIEW} SELECT count(*) AS n ${unmatched}`)
    .get(settledBefore)?.n as number;

  const months = db
    .prepare(
      `WITH ${TRANSACTION_VIEW}
       SELECT substr(date, 1, 7) AS month FROM transactions WHERE id IN (
         SELECT out_id FROM transfer_links WHERE status = 'suggested'
         UNION SELECT in_id FROM transfer_links WHERE status = 'suggested'
       )
       UNION SELECT substr(date, 1, 7) ${unmatched} ORDER BY month`,
    )
    .all(settledBefore)
    .map(({ month }) => month as string);

  const find = db.prepare(`WITH ${TRANSACTION_VIEW} SELECT * FROM view WHERE id = ?`);
  const read = (id: unknown) => {
    const row = find.get(id as number);
    if (!row) throw new Error('A link refers to a transaction that does not exist');
    return toTransactionInfo(row);
  };
  return {
    pairs: suggested
      .slice(0, REVIEW_LIST_SIZE)
      .map(({ out_id, in_id }) => ({ out: read(out_id), in: read(in_id) })),
    unmatched: db
      .prepare(
        `WITH ${TRANSACTION_VIEW} SELECT * ${unmatched}
         ORDER BY date DESC, id DESC LIMIT ${REVIEW_LIST_SIZE}`,
      )
      .all(settledBefore)
      .map(toTransactionInfo),
    total: suggested.length + unmatchedCount,
    months,
  };
}

/** Remembers everything the user has decided about these transactions. */
function rememberDecisions(db: DatabaseSync, ids: number[]): Undo {
  const readEdit = db.prepare('SELECT category_id FROM transaction_edits WHERE transaction_id = ?');
  const readLinks = db.prepare(
    `SELECT out_id, in_id, status FROM transfer_links
     WHERE status IN ('confirmed', 'rejected') AND (out_id = :id OR in_id = :id)`,
  );
  const edits = ids.flatMap((id) => {
    const edit = readEdit.get(id);
    return edit ? [{ id, categoryId: edit.category_id as string }] : [];
  });
  const links = ids.flatMap((id) => readLinks.all({ id }));

  return () =>
    inTransaction(db, () => {
      // The app's own links are worked out again below. Until then, one could be in the way.
      db.exec("DELETE FROM transfer_links WHERE status IN ('automatic', 'suggested')");
      for (const id of ids) {
        db.prepare('DELETE FROM transaction_edits WHERE transaction_id = ?').run(id);
        db.prepare('DELETE FROM transfer_links WHERE out_id = :id OR in_id = :id').run({ id });
      }
      // A sync may have removed a pending transaction since.
      const addEdit = db.prepare(
        `INSERT INTO transaction_edits (transaction_id, category_id)
         SELECT id, :categoryId FROM transactions WHERE id = :id`,
      );
      for (const edit of edits) addEdit.run(edit);
      // Ignores a repeat, because a link between two of these was read from both sides.
      const addLink = db.prepare(
        `INSERT OR IGNORE INTO transfer_links (out_id, in_id, status)
         SELECT o.id, i.id, :status FROM transactions o JOIN transactions i
         WHERE o.id = :out_id AND i.id = :in_id`,
      );
      for (const link of links) addLink.run(link);
      reclassify(db);
    });
}

/** Records the user's category for one transaction, or returns it to automatic with null. */
export function setCategory(db: DatabaseSync, id: number, categoryId: string | null): Undo {
  const undo = rememberDecisions(db, [id]);
  inTransaction(db, () => {
    requireTransaction(db, id);
    if (categoryId === null) {
      db.prepare('DELETE FROM transaction_edits WHERE transaction_id = ?').run(id);
    } else {
      const { kind } = requireCategory(db, categoryId);
      db.prepare(
        `INSERT INTO transaction_edits (transaction_id, category_id) VALUES (?, ?)
         ON CONFLICT (transaction_id) DO UPDATE SET category_id = excluded.category_id`,
      ).run(id, categoryId);
      // Choosing an ordinary category says that this was not a transfer after all.
      if (kind !== 'transfer') {
        db.prepare(
          `UPDATE transfer_links SET status = 'rejected'
           WHERE status = 'confirmed' AND (out_id = :id OR in_id = :id)`,
        ).run({ id });
      }
    }
    reclassify(db);
  });
  return undo;
}

/** Records the user's category for several transactions at once, as one change. */
export function setCategories(
  db: DatabaseSync,
  changes: { id: number; categoryId: string }[],
): Undo {
  const undo = rememberDecisions(
    db,
    changes.map(({ id }) => id),
  );
  inTransaction(db, () => {
    const save = db.prepare(
      `INSERT INTO transaction_edits (transaction_id, category_id) VALUES (?, ?)
       ON CONFLICT (transaction_id) DO UPDATE SET category_id = excluded.category_id`,
    );
    const reject = db.prepare(
      `UPDATE transfer_links SET status = 'rejected'
       WHERE status = 'confirmed' AND (out_id = :id OR in_id = :id)`,
    );
    for (const { id, categoryId } of changes) {
      requireTransaction(db, id);
      const { kind } = requireCategory(db, categoryId);
      save.run(id, categoryId);
      if (kind !== 'transfer') reject.run({ id });
    }
    reclassify(db);
  });
  return undo;
}

/** Records whether two transactions are one transfer. */
export function decideTransfer(
  db: DatabaseSync,
  { outId, inId, isTransfer }: { outId: number; inId: number; isTransfer: boolean },
): Undo {
  const undo = rememberDecisions(db, [outId, inId]);
  inTransaction(db, () => {
    const pair = db
      .prepare(
        `SELECT 1 FROM transactions o JOIN transactions i
         WHERE o.id = ? AND i.id = ? AND o.amount_cents < 0 AND i.amount_cents > 0
         AND o.account_id <> i.account_id`,
      )
      .get(outId, inId);
    if (!pair) throw new UserError('Those two transactions cannot be one transfer.');

    if (isTransfer) {
      // Each transaction can be part of only one transfer, and the latest choice wins.
      db.prepare(
        `DELETE FROM transfer_links WHERE status IN ('automatic', 'confirmed')
         AND (out_id = :outId OR in_id = :inId)`,
      ).run({ outId, inId });
      db.prepare('DELETE FROM transaction_edits WHERE transaction_id IN (?, ?)').run(outId, inId);
    }
    db.prepare(
      `INSERT INTO transfer_links (out_id, in_id, status) VALUES (?, ?, ?)
       ON CONFLICT (out_id, in_id) DO UPDATE SET status = excluded.status`,
    ).run(outId, inId, isTransfer ? 'confirmed' : 'rejected');
    reclassify(db);
  });
  return undo;
}

export function addCategory(db: DatabaseSync, name: string, kind: CategoryKind): string {
  const trimmed = name.trim();
  if (!trimmed) throw new UserError('Enter a name for the category.');
  if (db.prepare('SELECT 1 FROM categories WHERE name = ?').get(trimmed)) {
    throw new UserError(`There is already a category called ${trimmed}.`);
  }
  const id = randomUUID();
  db.prepare('INSERT INTO categories (id, name, kind) VALUES (?, ?, ?)').run(id, trimmed, kind);
  return id;
}

export function getRuleReach(db: DatabaseSync, text: string, categoryId: string): RuleReach {
  requireCategory(db, categoryId);
  return previewRule(db, requireRuleText(text), categoryId);
}

/** Adds a rule, or changes the category of the one with the same text. */
export function saveRule(
  db: DatabaseSync,
  text: string,
  categoryId: string,
): { undo: Undo; changed: number } {
  const trimmed = requireRuleText(text);
  const { count } = getRuleReach(db, trimmed, categoryId);
  const before = db.prepare('SELECT category_id FROM rules WHERE text = ?').get(trimmed);
  const write = (category: string) =>
    db
      .prepare(
        `INSERT INTO rules (text, category_id) VALUES (?, ?)
         ON CONFLICT (text) DO UPDATE SET category_id = excluded.category_id`,
      )
      .run(trimmed, category);
  inTransaction(db, () => {
    write(categoryId);
    reclassify(db);
  });
  const undo = () =>
    inTransaction(db, () => {
      if (before) write(before.category_id as string);
      else db.prepare('DELETE FROM rules WHERE text = ?').run(trimmed);
      reclassify(db);
    });
  return { undo, changed: count };
}

export function deleteRule(db: DatabaseSync, id: number): void {
  inTransaction(db, () => {
    db.prepare('DELETE FROM rules WHERE id = ?').run(id);
    reclassify(db);
  });
}

function requireRuleText(text: string): string {
  const trimmed = text.trim();
  // Shorter text would match almost everything.
  if (trimmed.length < 2) throw new UserError('Enter at least two characters to look for.');
  return trimmed;
}

function requireTransaction(db: DatabaseSync, id: number): void {
  if (!db.prepare('SELECT 1 FROM transactions WHERE id = ?').get(id)) {
    throw new UserError('That transaction no longer exists. Reload the page.');
  }
}

function requireCategory(db: DatabaseSync, id: string): { kind: CategoryKind } {
  const category = db.prepare('SELECT kind FROM categories WHERE id = ?').get(id);
  if (!category) throw new UserError('That category no longer exists. Reload the page.');
  return { kind: category.kind as CategoryKind };
}
