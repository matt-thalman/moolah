import { daysBetween } from './day.ts';

/** Banks, files and Plaid can disagree by a few days about when the same transaction happened. */
export const SAME_WITHIN_DAYS = 3;

export interface Occurrence {
  amountCents: number;
  /** YYYY-MM-DD */
  postedDate: string;
  authorizedDate: string | null;
}

export interface KnownOccurrence extends Occurrence {
  /** How many days apart it can be and still be the same transaction. */
  withinDays: number;
}

/**
 * Finds which arriving transactions are already known, by amount and date. Descriptions aren't
 * compared, because every source words them differently. Each one is matched at most once, so two
 * equal purchases stay two. The closest dates are matched first.
 */
export function matchKnown<Arriving extends Occurrence, Known extends KnownOccurrence>(
  arriving: Arriving[],
  known: Known[],
): Map<Arriving, Known> {
  const byAmount = new Map<number, Known[]>();
  for (const candidate of known) {
    const sameAmount = byAmount.get(candidate.amountCents);
    if (sameAmount) sameAmount.push(candidate);
    else byAmount.set(candidate.amountCents, [candidate]);
  }
  const pairs = arriving
    .flatMap((one) =>
      (byAmount.get(one.amountCents) ?? []).map((other) => ({
        one,
        other,
        days: daysApart(one, other),
      })),
    )
    .filter(({ other, days }) => days <= other.withinDays)
    .sort(
      (a, b) =>
        a.days - b.days ||
        compare(a.one.postedDate, b.one.postedDate) ||
        compare(a.other.postedDate, b.other.postedDate),
    );

  const matches = new Map<Arriving, Known>();
  const used = new Set<Known>();
  for (const { one, other } of pairs) {
    if (matches.has(one) || used.has(other)) continue;
    matches.set(one, other);
    used.add(other);
  }
  return matches;
}

function daysApart(a: Occurrence, b: Occurrence): number {
  const days = (occurrence: Occurrence) =>
    [occurrence.postedDate, occurrence.authorizedDate].filter((day) => day !== null);
  return Math.min(
    ...days(a).flatMap((one) => days(b).map((other) => Math.abs(daysBetween(one, other)))),
  );
}

function compare(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
