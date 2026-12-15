import { lastDayOf, type MonthTotals } from '../cashFlow.ts';
import { type Analysis, AnswerError, COMMON_RULES, checked, knownIds } from './analysis.ts';
import { FactBook, type FactRef } from './facts.ts';
import { list, object, type Schema, text } from './schema.ts';
import type { MonthResult } from './types.ts';

/** What the server gathers for one month. Spending is positive here. */
export interface MonthData {
  /** YYYY-MM */
  month: string;
  today: string;
  /** Every month up to and including `month`, oldest first. */
  months: MonthTotals[];
  categoryNames: Record<string, string>;
  /** The payees with the most spending in the month. */
  payees: { name: string; cents: number; usualCents: number | null; transactionIds: number[] }[];
  largest: {
    id: number;
    date: string;
    payee: string;
    category: string | null;
    cents: number;
  }[];
  /** Payees with spending in the month and nothing at all before it. */
  newPayees: { name: string; cents: number; transactionIds: number[] }[];
  /** Null if no account or asset has a value at both ends of the month. */
  netWorth: {
    from: string;
    to: string;
    kinds: { kind: string; startCents: number; endCents: number }[];
    /** Moved from everyday accounts to investments during the month. */
    investedCents: number;
  } | null;
}

const MOST_CATEGORIES = 12;

const SCHEMA: Schema = object({
  headline: text(160),
  points: list(
    object({
      text: text(400),
      tone: { type: 'string', enum: ['good', 'neutral', 'attention'] },
      transactionIds: list({ type: 'integer' }, 20),
    }),
    6,
  ),
});

const INSTRUCTIONS = `${COMMON_RULES}

This is a review of one month. Write a headline of one sentence, then three to six points about what stood out: how spending and income compared with the averages for earlier months, which categories or payees made the difference, unusually large purchases, new payees, and how net worth changed. Put the most important first.

Give each point a tone: "good" for something the person would be glad of, "attention" for something worth a look, and "neutral" otherwise. List the ids of the transactions a point is about, if any, from those in the input.`;

export function monthAnalysis(data: MonthData): Analysis<MonthResult> {
  const book = new FactBook();
  const name = monthName(data.month);
  const index = data.months.findIndex(({ month }) => month === data.month);
  const totals = data.months[index];
  if (!totals) throw new Error('The month has no totals');
  const earlier = data.months.slice(0, index);
  const average = (count: number, pick: (totals: MonthTotals) => number) => {
    const months = earlier.slice(-count);
    if (months.length === 0) return null;
    return Math.round(months.reduce((sum, month) => sum + pick(month), 0) / months.length);
  };
  const compared = (label: string, cents: number, pick: (totals: MonthTotals) => number) => {
    const usual = average(12, pick);
    return {
      thisMonth: book.add(`${label} in ${name}`, cents),
      averageOf3Months: maybe(average(3, pick), (value) =>
        book.add(`${label}, 3-month average`, value),
      ),
      averageOf12Months: maybe(usual, (value) => book.add(`${label}, 12-month average`, value)),
      differenceFrom12MonthAverage: maybe(usual, (value) =>
        book.add(`${label} compared with the 12-month average`, cents - value),
      ),
    };
  };

  const categories = totals.spending.slice(0, MOST_CATEGORIES).map(({ categoryId, cents }) => {
    const pick = (month: MonthTotals) =>
      month.spending.find((total) => total.categoryId === categoryId)?.cents ?? 0;
    const category = categoryId ? (data.categoryNames[categoryId] ?? 'Other') : 'Uncategorized';
    return { category, ...compared(`${category} spending`, cents, pick) };
  });

  const input = {
    month: name,
    monthIsComplete: data.month < data.today.slice(0, 7),
    monthsOfHistoryBefore: earlier.length,
    income: compared('Income', totals.incomeCents, (month) => month.incomeCents),
    spending: compared('Spending', totals.spendingCents, (month) => month.spendingCents),
    leftOver: book.add(
      `Income minus spending in ${name}`,
      totals.incomeCents - totals.spendingCents,
    ),
    invested: book.add(`Moved to investments in ${name}`, totals.investedCents),
    spendingByCategory: categories,
    topPayees: data.payees.map((payee) => ({
      payee: payee.name,
      spent: book.add(`${payee.name} in ${name}`, payee.cents),
      usualMonth: maybe(payee.usualCents, (value) =>
        book.add(`${payee.name}, average month before`, value),
      ),
      transactionIds: payee.transactionIds,
    })),
    largestPurchases: data.largest.map((purchase) => ({
      transactionId: purchase.id,
      date: purchase.date,
      payee: purchase.payee,
      category: purchase.category ?? 'Uncategorized',
      amount: book.add(`${purchase.payee} on ${purchase.date}`, purchase.cents),
    })),
    newPayees: data.newPayees.map((payee) => ({
      payee: payee.name,
      spent: book.add(`${payee.name}, new in ${name}`, payee.cents),
      transactionIds: payee.transactionIds,
    })),
    netWorth: data.netWorth && netWorthInput(book, data.netWorth),
  };

  const transactionIds = new Set([
    ...data.payees.flatMap((payee) => payee.transactionIds),
    ...data.largest.map(({ id }) => id),
    ...data.newPayees.flatMap((payee) => payee.transactionIds),
  ]);
  const factIds = new Set(book.facts.map(({ id }) => id));
  const names = [
    ...data.payees.map((payee) => payee.name),
    ...data.largest.map((purchase) => purchase.payee),
    ...data.newPayees.map((payee) => payee.name),
    ...Object.values(data.categoryNames),
  ];
  return {
    instructions: INSTRUCTIONS,
    input,
    schema: SCHEMA,
    facts: book.facts,
    read(answer) {
      const { headline, points } = answer as Omit<MonthResult, 'kind'>;
      if (points.length === 0) throw new AnswerError('There are no points.');
      return {
        kind: 'month',
        headline: checked(headline, factIds, 'the headline', names),
        points: points.map((point, index) => ({
          text: checked(point.text, factIds, `point ${index + 1}`, names),
          tone: point.tone,
          transactionIds: knownIds(point.transactionIds, transactionIds, `point ${index + 1}`),
        })),
      };
    },
  };
}

function netWorthInput(book: FactBook, netWorth: NonNullable<MonthData['netWorth']>) {
  const start = netWorth.kinds.reduce((sum, { startCents }) => sum + startCents, 0);
  const end = netWorth.kinds.reduce((sum, { endCents }) => sum + endCents, 0);
  const investments = netWorth.kinds.find(({ kind }) => kind === 'investment');
  return {
    from: netWorth.from,
    to: netWorth.to,
    start: book.add(`Net worth on ${netWorth.from}`, start),
    end: book.add(`Net worth on ${netWorth.to}`, end),
    change: book.add(`Change in net worth from ${netWorth.from} to ${netWorth.to}`, end - start),
    changeByKind: netWorth.kinds.map(({ kind, startCents, endCents }) => ({
      kind,
      change: book.add(
        `Change in ${kind} from ${netWorth.from} to ${netWorth.to}`,
        endCents - startCents,
      ),
    })),
    // Only an estimate, because some of the change can be fees, interest or withdrawals.
    estimatedMarketMovement: investments
      ? book.add(
          'Estimated market movement: the change in investment accounts minus the money moved into them',
          investments.endCents - investments.startCents - netWorth.investedCents,
        )
      : null,
  };
}

function maybe(value: number | null, add: (value: number) => FactRef): FactRef | null {
  return value === null ? null : add(value);
}

/** Such as "November 2026", the same in every locale, for the prompt. */
export function monthName(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** The first and last day of a month, but not later than `today`. */
export function daysOf(month: string, today: string): { from: string; to: string } {
  const last = lastDayOf(month);
  return { from: `${month}-01`, to: last < today ? last : today };
}
