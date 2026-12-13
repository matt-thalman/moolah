import { addDays } from './day.ts';

export interface Balance {
  /** YYYY-MM-DD */
  date: string;
  /** Debts are negative. */
  cents: number;
}

export interface KnownBalance extends Balance {
  /** Whether the user typed it in, rather than the institution reporting it. */
  entered: boolean;
}

/** Anything that counts toward net worth: an account, or an asset the user added. */
export interface NetWorthItem {
  id: string;
  /** Oldest first, with at most one for each day. */
  balances: KnownBalance[];
  /**
   * Posted transactions, oldest first. They are used to work out balances before the first
   * reported one, so leave them out where they don't explain every change in the balance.
   */
  changes: Balance[];
}

export interface Value {
  cents: number;
  /** Worked out from transactions, rather than reported or entered. */
  estimated: boolean;
}

export interface NetWorthPoint {
  date: string;
  assetsCents: number;
  /** Zero or negative. */
  debtsCents: number;
  /** Whether any part of it was worked out from transactions. */
  estimated: boolean;
  /** Items whose value on this day isn't known, so the total leaves them out. */
  missing: string[];
}

export interface NetWorthChange {
  since: string;
  cents: number;
  /** Left out because their value at the start isn't known. */
  missing: string[];
}

/** The item's value at the end of a day, or undefined if there is nothing to base it on. */
export function valueOn({ balances, changes }: NetWorthItem, date: string): Value | undefined {
  const latest = balances.findLast((balance) => balance.date <= date);
  const known = latest && { cents: latest.cents, estimated: false };

  const reported = balances.find(({ entered }) => !entered);
  if (!reported || date >= reported.date) return known;

  const earlier = changes.filter((change) => change.date <= reported.date);
  const [first] = earlier;
  if (!first) return known;
  if (date >= first.date) {
    const since = earlier.filter((change) => change.date > date);
    return { cents: reported.cents - total(since), estimated: true };
  }
  if (known) return known;
  // An account that held nothing before its first transaction was most likely opened then.
  return reported.cents === total(earlier) ? { cents: 0, estimated: true } : undefined;
}

/** The first day with a value that rests on data, or undefined if there is none. */
export function firstDay({ balances, changes }: NetWorthItem): string | undefined {
  const reported = balances.find(({ entered }) => !entered);
  const days = [balances[0]?.date];
  if (reported) days.push(changes.find(({ date }) => date <= reported.date)?.date);
  return days.filter((day) => day !== undefined).sort()[0];
}

export function netWorthOn(items: NetWorthItem[], date: string): NetWorthPoint {
  const point: NetWorthPoint = {
    date,
    assetsCents: 0,
    debtsCents: 0,
    estimated: false,
    missing: [],
  };
  for (const item of items) {
    const value = valueOn(item, date);
    if (!value) {
      point.missing.push(item.id);
      continue;
    }
    if (value.cents > 0) point.assetsCents += value.cents;
    else point.debtsCents += value.cents;
    if (value.estimated) point.estimated = true;
  }
  return point;
}

/**
 * How much net worth changed between two days. Items without a value on the first day are left
 * out, because connecting an account doesn't make anyone richer.
 */
export function changeBetween(items: NetWorthItem[], since: string, until: string): NetWorthChange {
  const change: NetWorthChange = { since, cents: 0, missing: [] };
  for (const item of items) {
    const before = valueOn(item, since);
    const after = valueOn(item, until);
    if (before && after) change.cents += after.cents - before.cents;
    else if (after) change.missing.push(item.id);
  }
  return change;
}

/** The first day to show for a range that ends today. `days` is its length, or null for all. */
export function rangeStart(items: NetWorthItem[], today: string, days: number | null): string {
  const first = items
    .map(firstDay)
    .filter((day) => day !== undefined)
    .sort()[0];
  if (!first || first > today) return today;
  if (days === null) return first;
  const start = addDays(today, -days);
  if (first > start) return first;
  return start;
}

function total(changes: Balance[]): number {
  return changes.reduce((sum, { cents }) => sum + cents, 0);
}
