import type { DatabaseSync } from 'node:sqlite';
import type { StatementPeriod } from '../core/api.ts';
import { isDay } from '../core/day.ts';
import { UserError } from './userError.ts';

/**
 * What posted to an account between two days, for comparing with a statement. Statements go by the
 * day a transaction posted, and leave out pending ones.
 */
export function getStatementPeriod(
  db: DatabaseSync,
  accountId: number,
  from: string,
  to: string,
): StatementPeriod {
  if (!isDay(from) || !isDay(to)) throw new UserError('Enter dates that exist.');
  if (from > to) throw new UserError('The first day has to be before the last day.');
  const earliest = db
    .prepare(
      'SELECT min(posted_date) AS day FROM transactions WHERE account_id = ? AND pending = 0',
    )
    .get(accountId)?.day as string | null;
  const transactions = db
    .prepare(
      `SELECT id, posted_date AS postedDate, description, amount_cents AS amountCents
       FROM transactions WHERE account_id = ? AND pending = 0 AND posted_date BETWEEN ? AND ?
       ORDER BY posted_date, id`,
    )
    .all(accountId, from, to) as unknown as StatementPeriod['transactions'];
  return { earliest, transactions };
}
