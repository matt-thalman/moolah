export function formatMoney(cents: number, currency: string, showPlus = false): string {
  const signDisplay = showPlus ? 'exceptZero' : 'auto';
  try {
    const format = new Intl.NumberFormat(undefined, { style: 'currency', currency, signDisplay });
    return format.format(cents / 100);
  } catch {
    // Not every currency that an institution reports has an official code.
    return `${new Intl.NumberFormat(undefined, { signDisplay }).format(cents / 100)} ${currency}`;
  }
}

/** For charts, such as $2.5K. */
export function formatCompactMoney(cents: number, currency: string, showPlus = false): string {
  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency,
    notation: 'compact',
    signDisplay: showPlus ? 'exceptZero' : 'auto',
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  }).format(cents / 100);
}

// Dates are calendar days, so the time zone must not shift them.
const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

export function formatDay(date: string): string {
  return day.format(new Date(`${date}T00:00:00Z`));
}

const months = {
  long: new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }),
  short: new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' }),
};

const nameOnly = new Intl.DateTimeFormat(undefined, { month: 'long', timeZone: 'UTC' });

/** Formats a month given as YYYY-MM. The short form leaves out the year. */
export function formatMonth(month: string, length: 'long' | 'short' = 'long'): string {
  return months[length].format(new Date(`${month}-01T00:00:00Z`));
}

/** Lists months given as YYYY-MM, such as "November and December 2026". */
export function formatMonths(list: string[]): string {
  const [first = '', last = ''] = [list[0], list.at(-1)];
  if (list.length > 3) return `${formatMonth(first)} to ${formatMonth(last)}`;
  const sameYear = first.slice(0, 4) === last.slice(0, 4);
  const names = list.map((month) =>
    sameYear && month !== last
      ? nameOnly.format(new Date(`${month}-01T00:00:00Z`))
      : formatMonth(month),
  );
  return new Intl.ListFormat(undefined, { type: 'conjunction' }).format(names);
}

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function formatDateTime(date: string): string {
  return dateTime.format(new Date(date));
}

/** Turns "credit card" into "Credit card". */
export function capitalize(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function accountLabel(account: { name: string; mask: string | null }): string {
  // The space doesn't break, so that the digits never end up on a line of their own.
  return account.mask ? `${account.name}\u00a0••${account.mask}` : account.name;
}

/** Formats exact decimal text, such as a number of shares. */
export function formatNumber(decimal: string | null): string {
  if (decimal === null) return '–';
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 8 }).format(Number(decimal));
}

/** Formats the price of one share, which can have more decimals than cents. */
export function formatPrice(decimal: string | null, currency: string): string {
  if (decimal === null) return '–';
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: 8,
    }).format(Number(decimal));
  } catch {
    return `${formatNumber(decimal)} ${currency}`;
  }
}

export function formatPercent(fraction: number): string {
  return new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(
    fraction,
  );
}
