/** The sum of one month's transactions that share a flow and a category. */
export interface CashFlowSum {
  /** YYYY-MM */
  month: string;
  flow: 'income' | 'spending' | 'investing';
  categoryId: string | null;
  /** Positive means money in. */
  amountCents: number;
}

export interface CategoryTotal {
  categoryId: string | null;
  /** Positive for money earned or spent. Negative when refunds or corrections outweigh it. */
  cents: number;
}

export interface MonthTotals {
  month: string;
  incomeCents: number;
  spendingCents: number;
  /** Moved from everyday accounts to investments. Part of neither income nor spending. */
  investedCents: number;
  income: CategoryTotal[];
  spending: CategoryTotal[];
}

/** Adds up every month from the first one with data to `lastMonth`, including empty ones. */
export function totalMonths(sums: CashFlowSum[], lastMonth: string): MonthTotals[] {
  const months = new Map<string, MonthTotals>();
  const first = sums.map(({ month }) => month).sort()[0] ?? nextMonth(lastMonth);
  for (let month = first; month <= lastMonth; month = nextMonth(month)) {
    months.set(month, {
      month,
      incomeCents: 0,
      spendingCents: 0,
      investedCents: 0,
      income: [],
      spending: [],
    });
  }

  for (const { month, flow, categoryId, amountCents } of sums) {
    const totals = months.get(month);
    if (!totals) continue;
    if (flow === 'income') {
      totals.incomeCents += amountCents;
      totals.income.push({ categoryId, cents: amountCents });
    } else {
      // Avoids negative zero.
      const cents = 0 - amountCents;
      if (flow === 'investing') totals.investedCents += cents;
      else {
        totals.spendingCents += cents;
        totals.spending.push({ categoryId, cents });
      }
    }
  }
  for (const { income, spending } of months.values()) {
    income.sort((a, b) => b.cents - a.cents);
    spending.sort((a, b) => b.cents - a.cents);
  }
  return [...months.values()];
}

export function nextMonth(month: string): string {
  const [year = 0, number = 0] = month.split('-').map(Number);
  return number === 12
    ? `${year + 1}-01`
    : `${String(year).padStart(4, '0')}-${String(number + 1).padStart(2, '0')}`;
}

/** The last day of a month, as YYYY-MM-DD. */
export function lastDayOf(month: string): string {
  const nextStart = Date.parse(`${nextMonth(month)}-01T00:00:00Z`);
  return new Date(nextStart - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
