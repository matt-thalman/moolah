import type { DatabaseSync } from 'node:sqlite';
import type { ImportInfo, ImportPreview, ImportRow, ReadingOptions } from '../core/api.ts';
import { type FileContents, readFileContents } from '../core/importFile.ts';
import { type KnownOccurrence, matchKnown, SAME_WITHIN_DAYS } from '../core/match.ts';
import type { AccountType } from '../core/model.ts';
import { reclassify } from './classification.ts';
import { inTransaction } from './database.ts';
import { UserError } from './userError.ts';

interface Account {
  type: AccountType;
  currency: string;
  isConnected: boolean;
}

interface Known extends KnownOccurrence {
  description: string;
  date: string;
}

/** Shows what importing a file would do, without changing anything. */
export function previewImport(
  db: DatabaseSync,
  accountId: number,
  text: string,
  options: ReadingOptions,
): ImportPreview {
  const account = requireAccount(db, accountId);
  const contents = readFileContents(text, options.columns);
  if (typeof contents === 'string') throw new UserError(contents);
  if (contents.currency && contents.currency !== account.currency) {
    throw new UserError(
      `That file is in ${contents.currency}, but the account is in ${account.currency}.`,
    );
  }

  const known = readKnown(db, accountId);
  const reversed = options.reversed ?? looksReversed(contents, account, known);
  const transactions = reversed ? contents.transactions.map(reverse) : contents.transactions;
  const matches = matchKnown(transactions, known);
  const connectedSince = account.isConnected ? firstReportedDay(db, accountId) : null;
  const rows = transactions.map((transaction): ImportRow => {
    const match = matches.get(transaction);
    if (match) {
      const { description, date } = match;
      return { ...transaction, status: 'here', match: { description, date } };
    }
    const isCovered = connectedSince !== null && transaction.postedDate >= connectedSince;
    return { ...transaction, status: isCovered ? 'covered' : 'new', match: null };
  });
  const { csv, unreadable, accountEnding } = contents;
  return { csv, reversed, rows, unreadable, accountEnding, connectedSince };
}

/** Adds the chosen lines of a file. Returns how many transactions that was. */
export function addImport(
  db: DatabaseSync,
  accountId: number,
  file: { name: string; text: string; lines: number[] },
  options: ReadingOptions,
): number {
  const chosen = new Set(file.lines);
  const rows = previewImport(db, accountId, file.text, options).rows.filter(({ line }) =>
    chosen.has(line),
  );
  if (rows.length === 0) throw new UserError('Choose at least one transaction to add.');
  return inTransaction(db, () => {
    const { lastInsertRowid } = db
      .prepare('INSERT INTO imports (account_id, file_name, imported_at) VALUES (?, ?, ?)')
      .run(accountId, file.name, new Date().toISOString());
    const add = db.prepare(
      `INSERT INTO transactions (account_id, source_id, amount_cents, currency, posted_date,
         authorized_date, description, category, pending, reported, import_id)
       SELECT id, ?, ?, currency, ?, ?, ?, ?, 0, 0, ? FROM accounts WHERE id = ?`,
    );
    for (const row of rows) {
      const { line, amountCents, postedDate, authorizedDate, description, category } = row;
      add.run(
        `import-${lastInsertRowid}-${line}`,
        amountCents,
        postedDate,
        authorizedDate,
        description,
        category,
        lastInsertRowid,
        accountId,
      );
    }
    reclassify(db);
    return rows.length;
  });
}

/** Newest first. Leaves out those whose transactions a connection has since taken over. */
export function listImports(db: DatabaseSync): ImportInfo[] {
  return db
    .prepare(
      `SELECT imports.id, imports.account_id AS accountId, file_name AS fileName,
         imported_at AS importedAt, count(*) AS count,
         min(posted_date) AS "from", max(posted_date) AS "to"
       FROM imports JOIN transactions ON import_id = imports.id
       GROUP BY imports.id ORDER BY imports.id DESC`,
    )
    .all() as unknown as ImportInfo[];
}

export function undoImport(db: DatabaseSync, id: number): void {
  inTransaction(db, () => {
    db.prepare('DELETE FROM imports WHERE id = ?').run(id);
    reclassify(db);
  });
}

function requireAccount(db: DatabaseSync, id: number): Account {
  const row = db
    .prepare(
      `SELECT type, currency, disconnected_at FROM accounts
       JOIN connections ON connections.id = connection_id WHERE accounts.id = ?`,
    )
    .get(id);
  if (!row) throw new UserError('That account no longer exists.');
  if (row.type !== 'cash' && row.type !== 'credit') {
    throw new UserError('Files can only be imported into bank and card accounts.');
  }
  return {
    type: row.type,
    currency: row.currency as string,
    isConnected: row.disconnected_at === null,
  };
}

function readKnown(db: DatabaseSync, accountId: number): Known[] {
  return db
    .prepare(
      `SELECT amount_cents, posted_date, authorized_date, date, description, import_id
       FROM transactions WHERE account_id = ?`,
    )
    .all(accountId)
    .map((row) => ({
      amountCents: row.amount_cents as number,
      postedDate: row.posted_date as string,
      authorizedDate: row.authorized_date as string | null,
      date: row.date as string,
      description: row.description as string,
      // The same bank gives the same dates in every file, so a different day is another purchase.
      withinDays: row.import_id === null ? SAME_WITHIN_DAYS : 0,
    }));
}

function firstReportedDay(db: DatabaseSync, accountId: number): string | null {
  return db
    .prepare(
      `SELECT min(posted_date) AS day FROM transactions
       WHERE account_id = ? AND reported = 1 AND pending = 0`,
    )
    .get(accountId)?.day as string | null;
}

/** Some card issuers write purchases as positive amounts. */
function looksReversed(
  { signed, transactions }: FileContents,
  { type }: Account,
  known: Known[],
): boolean {
  if (!signed) return false;
  const asWritten = matchKnown(transactions, known).size;
  const reversed = matchKnown(transactions.map(reverse), known).size;
  if (asWritten !== reversed) return reversed > asWritten;
  const purchases = transactions.filter(({ amountCents }) => amountCents > 0).length;
  return type === 'credit' && purchases > transactions.length / 2;
}

function reverse<T extends { amountCents: number }>(transaction: T): T {
  return { ...transaction, amountCents: transaction.amountCents && -transaction.amountCents };
}
