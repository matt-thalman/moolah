import { addDays, daysBetween } from '../day.ts';
import { type Analysis, AnswerError, COMMON_RULES, checked, knownIds } from './analysis.ts';
import { FactBook } from './facts.ts';
import { list, object, type Schema, text } from './schema.ts';
import type { RecurringResult } from './types.ts';

/** Money spent. Positive here. */
export interface Spend {
  id: number;
  date: string;
  cents: number;
  /** The merchant if known, else the description. */
  payee: string;
}

export type Cadence =
  | 'weekly'
  | 'every 2 weeks'
  | 'monthly'
  | 'quarterly'
  | 'every 6 months'
  | 'yearly';

/** Charges from one payee at a steady interval. */
export interface Series {
  /** Stays the same between runs, so that names from an earlier run still fit. */
  key: string;
  payee: string;
  cadence: Cadence;
  count: number;
  firstDate: string;
  lastDate: string;
  lastCents: number;
  /** What it cost before the latest change, if it changed after a steady time. */
  previousCents: number | null;
  /** The first charge at the latest amount, if it changed. */
  changedOn: string | null;
  nextDate: string;
  status: 'active' | 'stopped' | 'increased' | 'decreased';
  /** About what a year costs at the latest amount. */
  yearlyCents: number;
  /** The newest first, at most 12. */
  transactionIds: number[];
}

const CADENCES: { name: Cadence; days: number; slack: number; least: number }[] = [
  { name: 'weekly', days: 7, slack: 1, least: 4 },
  { name: 'every 2 weeks', days: 14, slack: 2, least: 3 },
  { name: 'monthly', days: 30.44, slack: 4, least: 3 },
  { name: 'quarterly', days: 91.3, slack: 10, least: 3 },
  { name: 'every 6 months', days: 182.6, slack: 15, least: 2 },
  { name: 'yearly', days: 365.25, slack: 15, least: 2 },
];

/** How many recent charges are looked at. */
const RECENT = 12;
/** A series that ended longer ago than this is left out. */
const FORGOTTEN_DAYS = 400;

/** Such as "netflix com" for "NETFLIX.COM 866-579-7172", so that charges group together. */
export function payeeKey(payee: string): string {
  return payee
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .split(' ')
    .filter((word) => word.length > 1)
    .join(' ');
}

/** Finds charges that repeat at a steady interval, with similar amounts. */
export function findSeries(spends: Spend[], today: string): Series[] {
  const groups = new Map<string, Spend[]>();
  for (const spend of spends) {
    if (spend.cents <= 0) continue;
    const key = payeeKey(spend.payee);
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), spend]);
  }

  const found: Series[] = [];
  for (const [key, group] of groups) {
    const charges = group
      .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
      .slice(-RECENT);
    const series = seriesOf(key, charges, today);
    if (series) found.push(series);
  }
  return found.sort((a, b) => b.yearlyCents - a.yearlyCents || a.payee.localeCompare(b.payee));
}

function seriesOf(key: string, charges: Spend[], today: string): Series | undefined {
  const last = charges.at(-1);
  if (!last || daysBetween(last.date, today) > FORGOTTEN_DAYS) return undefined;
  const gaps = charges.slice(1).map((charge, index) => {
    const before = charges[index];
    return before ? daysBetween(before.date, charge.date) : 0;
  });
  const typical = median(gaps);
  const cadence = CADENCES.find(({ days, slack }) => Math.abs(typical - days) <= slack);
  if (!cadence || charges.length < cadence.least) return undefined;
  const steadyGaps = gaps.filter((gap) => Math.abs(gap - cadence.days) <= cadence.slack);
  if (steadyGaps.length < gaps.length * 0.75) return undefined;

  const amounts = charges.map(({ cents }) => cents);
  // A bill that comes monthly can vary with use, but one that comes rarely and varies is more
  // likely a habit, such as trips twice a year.
  const leeway = cadence.days > 40 ? 1.1 : 1.5;
  if (!isSteady(amounts.slice(-6), leeway)) return undefined;

  // A change counts if the amount before it held for at least two charges.
  let start = charges.length - 1;
  while (start > 0 && amounts[start - 1] === last.cents) start--;
  const before = amounts[start - 1];
  const changed = before !== undefined && amounts[start - 2] === before && before !== last.cents;
  const isLate = daysBetween(last.date, today) > cadence.days * 1.5 + 3;

  return {
    key,
    payee: last.payee,
    cadence: cadence.name,
    count: charges.length,
    firstDate: charges[0]?.date ?? last.date,
    lastDate: last.date,
    lastCents: last.cents,
    previousCents: changed ? before : null,
    changedOn: changed ? (charges[start]?.date ?? null) : null,
    nextDate: addDays(last.date, Math.round(cadence.days)),
    status: isLate
      ? 'stopped'
      : changed && last.cents > before
        ? 'increased'
        : changed
          ? 'decreased'
          : 'active',
    yearlyCents: Math.round((average(amounts.slice(-6)) * 365.25) / cadence.days),
    transactionIds: charges.map(({ id }) => id).reverse(),
  };
}

/** The same amount most of the time, or never more than `leeway` times the least. */
function isSteady(amounts: number[], leeway: number): boolean {
  const counts = new Map<number, number>();
  for (const amount of amounts) counts.set(amount, (counts.get(amount) ?? 0) + 1);
  if (Math.max(...counts.values()) * 2 >= amounts.length) return true;
  return Math.max(...amounts) <= Math.min(...amounts) * leeway;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

function average(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** A fee or interest charge from the last 12 months. Positive here. */
export interface Fee {
  id: number;
  date: string;
  description: string;
  cents: number;
}

const note: Schema = { type: ['string', 'null'], maxLength: 300 };
const SCHEMA: Schema = object({
  series: list(
    object({ id: text(12), name: text(80), note, worthALook: { type: 'boolean' } }),
    100,
  ),
  overlaps: list(object({ ids: list(text(12), 10), note: text(300) }), 10),
  fees: { type: ['string', 'null'], maxLength: 600 },
});

const INSTRUCTIONS = `${COMMON_RULES}

The app found these recurring charges. For each series, give a plain name for the service or payee, such as "Netflix" for "NETFLIX.COM 866-579-7172". Set worthALook to true when it deserves a look, and say why in a short note: a price increase, a charge that stopped when that seems unexpected, a new charge that started after what looks like a free trial, or two series that look like the same thing charged twice. Otherwise set the note to null.

List groups of series that overlap, such as two music streaming services, with a short note each.

If there are fees, summarize them in a sentence or two, including how fees like these are commonly avoided. Otherwise set fees to null.`;

export function recurringAnalysis(series: Series[], fees: Fee[]): Analysis<RecurringResult> {
  const book = new FactBook();
  const ids = new Map(series.map((one, index) => [`s${index + 1}`, one.key]));
  const input = {
    series: series.map((one, index) => ({
      id: `s${index + 1}`,
      payee: one.payee,
      cadence: one.cadence,
      charges: one.count,
      first: one.firstDate,
      latest: one.lastDate,
      latestAmount: book.add(`${one.payee}, latest charge`, one.lastCents),
      previousAmount:
        one.previousCents === null ? null : book.add(`${one.payee}, before`, one.previousCents),
      changedOn: one.changedOn,
      expectedNext: one.status === 'stopped' ? null : one.nextDate,
      status: one.status,
      aboutAYear: book.add(`${one.payee}, about a year`, one.yearlyCents),
    })),
    feesInLast12Months: fees.map((fee) => ({
      date: fee.date,
      description: fee.description,
      amount: book.add(`${fee.description} on ${fee.date}`, fee.cents),
    })),
    feesTotal:
      fees.length > 0
        ? book.add(
            'Fees and interest in the last 12 months',
            fees.reduce((sum, { cents }) => sum + cents, 0),
          )
        : null,
  };
  const factIds = new Set(book.facts.map(({ id }) => id));
  const known = new Set(ids.keys());
  const names = [
    ...series.map(({ payee }) => payee),
    ...fees.map(({ description }) => description),
  ];
  return {
    instructions: INSTRUCTIONS,
    input,
    schema: SCHEMA,
    facts: book.facts,
    read(answer) {
      const given = answer as {
        series: { id: string; name: string; note: string | null; worthALook: boolean }[];
        overlaps: { ids: string[]; note: string }[];
        fees: string | null;
      };
      const named: RecurringResult['series'] = {};
      for (const one of given.series) {
        const key = ids.get(one.id);
        if (!key) throw new AnswerError(`${one.id} isn't one of the series given.`);
        if (/[$€£¥]\s?\d|\d\s?%/.test(one.name)) {
          throw new AnswerError(`The name for ${one.id} contains an amount.`);
        }
        named[key] = {
          name: one.name.trim() || (series.find((found) => found.key === key)?.payee ?? key),
          note:
            one.note === null ? null : checked(one.note, factIds, `the note for ${one.id}`, names),
          worthALook: one.worthALook,
        };
      }
      return {
        kind: 'recurring',
        series: named,
        overlaps: given.overlaps.map((overlap, index) => ({
          keys: knownIds(overlap.ids, known, `overlap ${index + 1}`).map((id) => ids.get(id) ?? id),
          note: checked(overlap.note, factIds, `overlap ${index + 1}`, names),
        })),
        fees: given.fees === null ? null : checked(given.fees, factIds, 'the fees', names),
      };
    },
  };
}
