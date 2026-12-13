/** Calendar days are text such as 2026-03-01, which sorts in date order. */

const DAY_MS = 24 * 60 * 60 * 1000;

/** The day it is for the person at this computer. */
export function localDay(moment: Date): string {
  const part = (value: number) => String(value).padStart(2, '0');
  return `${moment.getFullYear()}-${part(moment.getMonth() + 1)}-${part(moment.getDate())}`;
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

/** Whether the text is a day that exists, unlike 2026-02-30. */
export function isDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const time = Date.parse(text);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text);
}

/** Both days and evenly spaced ones between them, counted back from `to`. At most `most` days. */
export function spreadDays(from: string, to: string, most: number): string[] {
  const length = daysBetween(from, to);
  const step = Math.max(1, Math.ceil(length / (most - 2)));
  const days: string[] = [];
  for (let back = 0; back < length; back += step) days.push(addDays(to, -back));
  return [...days, from].reverse();
}
