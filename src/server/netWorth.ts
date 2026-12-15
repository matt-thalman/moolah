import type { DatabaseSync } from 'node:sqlite';
import type { AssetKind, NetWorth, NetWorthItemDetails, NetWorthItemInfo } from '../core/api.ts';
import { isDay, spreadDays } from '../core/day.ts';
import {
  type Balance,
  changeBetween,
  firstDay,
  type KnownBalance,
  type NetWorthItem,
  netWorthOn,
  rangeStart,
} from '../core/netWorth.ts';
import { inTransaction } from './database.ts';
import { UserError } from './userError.ts';

const CURRENCY = 'USD';
const MOST_POINTS = 120;

export type Item = NetWorthItem & { info: NetWorthItemInfo };
type Target = { table: 'account' | 'asset'; id: number };

/** `days` is how far back to go, or null for everything. */
export function getNetWorth(db: DatabaseSync, today: string, days: number | null): NetWorth {
  const items = readItems(db);
  const counted = items.filter(({ info }) => info.included);
  const from = rangeStart(counted, today, days);
  return {
    today,
    points: spreadDays(from, today, MOST_POINTS).map((date) => netWorthOn(counted, date)),
    change: changeBetween(counted, from, today),
    items: items.map(({ info }) => info),
    hasOtherCurrencies:
      db.prepare('SELECT 1 FROM accounts WHERE currency <> ? LIMIT 1').get(CURRENCY) !== undefined,
  };
}

export function getNetWorthItem(db: DatabaseSync, id: string): NetWorthItemDetails {
  const item = readItems(db).find((candidate) => candidate.id === id);
  if (!item) throw new UserError('That item no longer exists. Go back to Net worth.');
  const balances = item.balances.filter(({ cents, entered }, index) => {
    const previous = item.balances[index - 1];
    return entered || !previous || previous.entered || previous.cents !== cents;
  });
  return { item: item.info, balances: balances.reverse() };
}

/** Records a balance or value that the user knows for one day. */
export function enterBalance(db: DatabaseSync, id: string, balance: Balance, today: string): void {
  const target = parseId(id);
  requireItem(db, target);
  requireDate(balance.date, today);
  if (target.table === 'asset') {
    saveAssetValue(db, target.id, balance);
    return;
  }
  const { changes } = db
    .prepare(
      `INSERT INTO balance_snapshots (account_id, date, balance_cents, entered) VALUES (?, ?, ?, 1)
       ON CONFLICT (account_id, date) DO UPDATE SET balance_cents = excluded.balance_cents
         WHERE entered = 1`,
    )
    .run(target.id, balance.date, balance.cents);
  if (changes === 0) {
    throw new UserError('Your institution reported a balance for that day, so it was kept.');
  }
}

/** Removes a balance that the user entered. Reported ones are kept. */
export function removeBalance(db: DatabaseSync, id: string, date: string): void {
  const target = parseId(id);
  if (target.table === 'account') {
    db.prepare(
      'DELETE FROM balance_snapshots WHERE account_id = ? AND date = ? AND entered = 1',
    ).run(target.id, date);
    return;
  }
  const others = db
    .prepare('SELECT 1 FROM asset_values WHERE asset_id = ? AND date <> ? LIMIT 1')
    .get(target.id, date);
  if (!others) throw new UserError('This is the only value. Remove the whole item instead.');
  db.prepare('DELETE FROM asset_values WHERE asset_id = ? AND date = ?').run(target.id, date);
}

export function setIncluded(db: DatabaseSync, accountId: number, included: boolean): void {
  requireItem(db, { table: 'account', id: accountId });
  db.prepare('UPDATE accounts SET counts_in_net_worth = ? WHERE id = ?').run(
    included ? 1 : 0,
    accountId,
  );
}

export function addAsset(
  db: DatabaseSync,
  { name, kind, date, cents }: { name: string; kind: AssetKind } & Balance,
  today: string,
): string {
  const trimmed = name.trim();
  if (!trimmed) throw new UserError('Enter a name.');
  requireDate(date, today);
  return inTransaction(db, () => {
    const { lastInsertRowid } = db
      .prepare('INSERT INTO assets (name, kind) VALUES (?, ?)')
      .run(trimmed, kind);
    saveAssetValue(db, Number(lastInsertRowid), { date, cents });
    return `asset-${lastInsertRowid}`;
  });
}

export function removeAsset(db: DatabaseSync, id: number): void {
  db.prepare('DELETE FROM assets WHERE id = ?').run(id);
}

function saveAssetValue(db: DatabaseSync, assetId: number, { date, cents }: Balance): void {
  db.prepare(
    `INSERT INTO asset_values (asset_id, date, value_cents) VALUES (?, ?, ?)
     ON CONFLICT (asset_id, date) DO UPDATE SET value_cents = excluded.value_cents`,
  ).run(assetId, date, cents);
}

function requireDate(date: string, today: string): void {
  if (!isDay(date)) throw new UserError('Enter a date that exists.');
  if (date > today) throw new UserError('Enter a date that is not in the future.');
}

function parseId(id: string): Target {
  const [table, number] = id.split('-');
  return { table: table === 'asset' ? 'asset' : 'account', id: Number(number) };
}

function requireItem(db: DatabaseSync, { table, id }: Target): void {
  if (!db.prepare(`SELECT 1 FROM ${table}s WHERE id = ?`).get(id)) {
    throw new UserError('That item no longer exists. Go back to Net worth.');
  }
}

/** Every account and asset, with what is known of its value over time. */
export function readItems(db: DatabaseSync): Item[] {
  const balances = groupById(
    db
      .prepare(
        `SELECT account_id AS id, date, balance_cents AS cents, entered
         FROM balance_snapshots ORDER BY date`,
      )
      .all(),
  );
  // Market changes and interest move other types of balance without any transaction.
  const changes = groupById(
    db
      .prepare(
        `SELECT account_id AS id, posted_date AS date, sum(amount_cents) AS cents, 0 AS entered
         FROM transactions JOIN accounts ON accounts.id = account_id
         WHERE type IN ('cash', 'credit') AND pending = 0
         AND transactions.currency = accounts.currency
         GROUP BY account_id, posted_date ORDER BY posted_date`,
      )
      .all(),
  );
  const accounts = db
    .prepare(
      `SELECT accounts.id, name, mask, type AS kind, institution_name AS institution,
         counts_in_net_worth AS included
       FROM accounts JOIN connections ON connections.id = connection_id
       WHERE currency = ? ORDER BY institution_name, name, accounts.id`,
    )
    .all(CURRENCY)
    .map((row) =>
      toItem(
        {
          id: `account-${row.id}`,
          name: row.name as string,
          mask: row.mask as string | null,
          institution: row.institution as string,
          kind: row.kind as NetWorthItemInfo['kind'],
          included: row.included === 1,
        },
        balances.get(row.id as number),
        changes.get(row.id as number),
      ),
    );

  const values = groupById(
    db
      .prepare(
        `SELECT asset_id AS id, date, value_cents AS cents, 1 AS entered
         FROM asset_values ORDER BY date`,
      )
      .all(),
  );
  const assets = db
    .prepare('SELECT id, name, kind FROM assets ORDER BY name, id')
    .all()
    .map((row) =>
      toItem(
        {
          id: `asset-${row.id}`,
          name: row.name as string,
          mask: null,
          institution: null,
          kind: row.kind as AssetKind,
          included: true,
        },
        values.get(row.id as number),
      ),
    );
  return [...accounts, ...assets];
}

function toItem(
  described: Omit<NetWorthItemInfo, 'cents' | 'asOf' | 'since'>,
  balances: KnownBalance[] = [],
  changes: Balance[] = [],
): Item {
  const item: NetWorthItem = { id: described.id, balances, changes };
  const latest = balances.at(-1);
  const info: NetWorthItemInfo = {
    ...described,
    cents: latest?.cents ?? null,
    asOf: latest?.date ?? null,
    since: firstDay(item) ?? null,
  };
  return { ...item, info };
}

function groupById(rows: Record<string, unknown>[]): Map<number, KnownBalance[]> {
  const groups = new Map<number, KnownBalance[]>();
  for (const { id, date, cents, entered } of rows) {
    const group = groups.get(id as number) ?? [];
    group.push({ date: date as string, cents: cents as number, entered: entered === 1 });
    groups.set(id as number, group);
  }
  return groups;
}
