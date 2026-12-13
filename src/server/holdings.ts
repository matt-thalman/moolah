import type { DatabaseSync } from 'node:sqlite';
import type { HoldingInfo, InvestmentAccount, Investments } from '../core/api.ts';
import type { SourceChanges } from '../core/model.ts';

/**
 * Records what a connection's investment accounts hold today. If that couldn't be read, the last
 * known holdings stay current and the problem is returned.
 */
export function saveHoldings(
  db: DatabaseSync,
  connectionId: number,
  holdings: SourceChanges['holdings'],
  today: string,
): string | null {
  if (holdings === null) return null;
  if (!Array.isArray(holdings)) return holdings.problem;

  db.prepare(
    `DELETE FROM holdings WHERE date = ?
     AND account_id IN (SELECT id FROM accounts WHERE connection_id = ?)`,
  ).run(today, connectionId);
  db.prepare(
    "UPDATE accounts SET holdings_date = ? WHERE connection_id = ? AND type = 'investment'",
  ).run(today, connectionId);

  const saveSecurity = db.prepare(
    `INSERT INTO securities (source_id, name, ticker, type) VALUES (?, ?, ?, ?)
     ON CONFLICT (source_id) DO UPDATE SET
       name = excluded.name, ticker = excluded.ticker, type = excluded.type`,
  );
  const addHolding = db.prepare(
    `INSERT INTO holdings
       (account_id, date, security_id, quantity, price, value_cents, cost_cents, currency)
     SELECT accounts.id, ?, securities.id, ?, ?, ?, ?, ? FROM accounts, securities
     WHERE accounts.source_id = ? AND accounts.connection_id = ? AND securities.source_id = ?`,
  );
  for (const { accountSourceId, security, ...holding } of holdings) {
    saveSecurity.run(security.sourceId, security.name, security.ticker, security.type);
    addHolding.run(
      today,
      holding.quantity,
      holding.price,
      holding.valueCents,
      holding.costCents,
      holding.currency,
      accountSourceId,
      connectionId,
      security.sourceId,
    );
  }
  return null;
}

export function getInvestments(db: DatabaseSync): Investments {
  const accounts = db
    .prepare(
      `SELECT accounts.id, name, mask, institution_name AS institution, currency,
         balance_cents AS balanceCents, holdings_date AS holdingsDate,
         holdings_problem AS holdingsProblem
       FROM accounts JOIN connections ON connections.id = connection_id
       WHERE type = 'investment' ORDER BY institution_name, name, accounts.id`,
    )
    .all() as unknown as InvestmentAccount[];
  const holdings = db
    .prepare(
      `SELECT holdings.id, account_id AS accountId, securities.name, ticker, securities.type,
         quantity, price, value_cents AS valueCents, cost_cents AS costCents, holdings.currency
       FROM holdings
       JOIN accounts ON accounts.id = account_id AND holdings_date = date
       JOIN securities ON securities.id = security_id
       ORDER BY value_cents DESC, securities.name, holdings.id`,
    )
    .all() as unknown as HoldingInfo[];
  return { accounts, holdings };
}
