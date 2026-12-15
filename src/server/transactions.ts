import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type { SortOrder, TransactionInfo, TransactionPage, TransactionSort } from '../core/api.ts';
import type { DecidedBy, Flow } from '../core/classify.ts';

const PAGE_SIZE = 100;

/** Use with `WITH` to read rows that `toTransactionInfo` accepts. */
export const TRANSACTION_VIEW = `
  links AS (
    SELECT out_id AS id, in_id AS partner_id FROM transfer_links
      WHERE status IN ('automatic', 'confirmed')
    UNION ALL
    SELECT in_id, out_id FROM transfer_links WHERE status IN ('automatic', 'confirmed')
  ),
  view AS (
    SELECT t.id, t.account_id, t.date, t.description, t.merchant, t.amount_cents, t.currency,
      t.pending, c.category_id, categories.name AS category_name, c.decided_by, c.flow,
      links.partner_id, partner.account_id AS partner_account_id
    FROM transactions t
    JOIN classifications c ON c.transaction_id = t.id
    LEFT JOIN categories ON categories.id = c.category_id
    LEFT JOIN links ON links.id = t.id
    LEFT JOIN transactions partner ON partner.id = links.partner_id
  )`;

export function toTransactionInfo(row: Record<string, SQLOutputValue>): TransactionInfo {
  return {
    id: row.id as number,
    accountId: row.account_id as number,
    date: row.date as string,
    description: row.description as string,
    merchant: row.merchant as string | null,
    categoryId: row.category_id as string | null,
    decidedBy: row.decided_by as DecidedBy,
    flow: row.flow as Flow,
    amountCents: row.amount_cents as number,
    currency: row.currency as string,
    pending: row.pending === 1,
    transfer:
      row.partner_id === null
        ? null
        : {
            transactionId: row.partner_id as number,
            accountId: row.partner_account_id as number,
          },
  };
}

export interface TransactionFilter {
  search?: string;
  accountId?: number;
  /** A category's id, or `none` for transactions without one. */
  category?: string;
  flow?: Flow;
  /** Inclusive, as YYYY-MM-DD. */
  from?: string;
  to?: string;
  /** Only these transactions, as ids joined by commas. */
  ids?: string;
  sort?: TransactionSort;
  order?: SortOrder;
  offset?: number;
}

/** What each column shows, so that the order makes sense to the reader. */
const SORT_VALUES: Record<Exclude<TransactionSort, 'date'>, string> = {
  description: 'coalesce(merchant, description) COLLATE NOCASE',
  category: 'category_name COLLATE NOCASE',
  account: `(
    SELECT concat_ws(' ', institution_name, accounts.name, mask)
    FROM accounts JOIN connections ON connections.id = connection_id
    WHERE accounts.id = view.account_id
  ) COLLATE NOCASE`,
  // By size, whichever direction the money went.
  amount: 'abs(amount_cents)',
};

/** Equal values are listed newest first. Uncategorized ones come last in either direction. */
function orderBy(sort: TransactionSort = 'date', order: SortOrder = 'desc'): string {
  const direction = order === 'asc' ? 'ASC' : 'DESC';
  if (sort === 'date') return `date ${direction}, id ${direction}`;
  return `${SORT_VALUES[sort]} ${direction} NULLS LAST, date DESC, id DESC`;
}

/** Newest first, unless sorted in another way. */
export function listTransactions(db: DatabaseSync, filter: TransactionFilter): TransactionPage {
  const conditions = ['1 = 1'];
  const values: Record<string, string | number> = {};
  const search = filter.search?.trim();
  if (search) {
    const matches = ['description', 'merchant', 'category_name'].map(
      (column) => `${column} LIKE :search ESCAPE '\\'`,
    );
    values.search = `%${search.replace(/[\\%_]/g, '\\$&')}%`;

    // "12.50" or "$1,200" also finds amounts, whichever direction the money went.
    const amount = /^[-+]?\$?([\d,]+(?:\.\d{1,2})?)$/.exec(search)?.[1]?.replaceAll(',', '');
    if (amount) {
      matches.push('abs(amount_cents) = :amount');
      values.amount = Math.round(Number(amount) * 100);
    }
    conditions.push(`(${matches.join(' OR ')})`);
  }
  if (filter.accountId !== undefined) {
    conditions.push('account_id = :accountId');
    values.accountId = filter.accountId;
  }
  if (filter.category === 'none') conditions.push('category_id IS NULL');
  else if (filter.category) {
    conditions.push('category_id = :category');
    values.category = filter.category;
  }
  if (filter.flow) {
    conditions.push('flow = :flow');
    values.flow = filter.flow;
  }
  if (filter.from) {
    conditions.push('date >= :from');
    values.from = filter.from;
  }
  if (filter.to) {
    conditions.push('date <= :to');
    values.to = filter.to;
  }

  if (filter.ids) {
    const ids = filter.ids.split(',').map(Number).filter(Number.isSafeInteger);
    conditions.push(`id IN (${ids.join(', ') || 'NULL'})`);
  }

  const where = conditions.join(' AND ');
  const totals = db
    .prepare(
      `WITH ${TRANSACTION_VIEW}
       SELECT count(*) AS total, coalesce(sum(amount_cents), 0) AS sum,
         min(currency) AS currency, count(DISTINCT currency) AS currencies
       FROM view WHERE ${where}`,
    )
    .get(values);
  const rows = db
    .prepare(
      `WITH ${TRANSACTION_VIEW}
       SELECT * FROM view WHERE ${where}
       ORDER BY ${orderBy(filter.sort, filter.order)} LIMIT ${PAGE_SIZE} OFFSET :offset`,
    )
    .all({ ...values, offset: filter.offset ?? 0 });
  const sameCurrency = totals?.currencies === 1;
  return {
    transactions: rows.map(toTransactionInfo),
    total: totals?.total as number,
    sumCents: sameCurrency ? (totals.sum as number) : null,
    currency: sameCurrency ? (totals.currency as string) : null,
  };
}
