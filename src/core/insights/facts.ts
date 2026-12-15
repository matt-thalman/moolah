/**
 * The app works out every figure itself. The LLM sees each one with an id and writes `{f12}` where
 * it belongs, and the screen fills in the app's own value. See docs/insights.md.
 */

export type FactUnit = 'cents' | 'percent' | 'count';

export interface Fact {
  id: string;
  label: string;
  /** Whole cents, a fraction such as 0.25 for 25%, or a whole number. */
  value: number;
  unit: FactUnit;
}

/** How a figure appears in the input, so that the LLM can reason about it. */
export interface FactRef {
  fact: string;
  value: string;
}

/** Collects the figures for one analysis and gives each an id. */
export class FactBook {
  readonly facts: Fact[] = [];

  add(label: string, value: number, unit: FactUnit = 'cents'): FactRef {
    const id = `f${this.facts.length + 1}`;
    this.facts.push({ id, label, value, unit });
    return { fact: id, value: describeValue(value, unit) };
  }
}

/** Such as "$1,234.56", "-$12.00", "25%" or "3". The same in every locale, for the prompt. */
export function describeValue(value: number, unit: FactUnit): string {
  if (unit === 'percent') return `${Math.round(value * 1000) / 10}%`;
  if (unit === 'count') return String(value);
  const sign = value < 0 ? '-' : '';
  const cents = Math.abs(value);
  const dollars = Math.floor(cents / 100).toLocaleString('en-US');
  return `${sign}$${dollars}.${String(cents % 100).padStart(2, '0')}`;
}

const PLACEHOLDER = /\{([^{}\s]*)\}/g;

/**
 * Why a sentence from the LLM can't be shown, or undefined if it can. It may refer to figures only
 * through placeholders, so a dollar amount, a percentage or a large number of its own is refused.
 * `names` are names from the input, such as "Check 1042", whose own digits may be repeated.
 */
export function checkText(
  text: string,
  factIds: ReadonlySet<string>,
  names: readonly string[] = [],
): string | undefined {
  for (const [, id = ''] of text.matchAll(PLACEHOLDER)) {
    if (!factIds.has(id)) return `It refers to {${id}}, which isn't one of the figures given.`;
  }
  let rest = text.replace(PLACEHOLDER, '');
  // Before names are taken out, so that a name's digits can't hide an amount such as $100.
  if (/[$€£¥]\s?\d|\d\s?%|\d\s?(dollars|percent|cents)\b/i.test(rest)) {
    return 'It wrote an amount or a percentage itself instead of using a placeholder.';
  }
  for (const word of new Set(names.flatMap(wordsWithDigits))) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    rest = rest.replace(new RegExp(`(?<![\\w/-])${escaped}(?![\\w/-])`, 'gi'), ' ');
  }
  // Dates read better in words, and their digits would otherwise pass for small counts.
  const date = /\b\d{4}-\d\d(-\d\d)?\b|\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/.exec(rest)?.[0];
  if (date)
    return `It wrote the date ${date} in digits. Write dates in words, such as September 2.`;
  // Years and small counts are fine. Anything else could be a figure it worked out.
  for (const [number = ''] of rest.matchAll(/\d[\d,.]*\d|\d/g)) {
    const isYear = /^(19|20)\d\d$/.test(number);
    if (!isYear && (/[,.]/.test(number) || number.length > 2)) {
      return `It wrote the number ${number} itself instead of using a placeholder.`;
    }
  }
  return undefined;
}

/** The words of a name that hold digits, such as "1042" in "Check 1042", or "7-Eleven". */
function wordsWithDigits(name: string): string[] {
  return name
    .split(/\s+/)
    .map((word) => word.replace(/^[^\w$€£¥]+|[^\w%]+$/g, ''))
    .filter((word) => /\d/.test(word));
}

export interface TextPart {
  text: string;
  /** Set where a figure belongs. */
  fact?: Fact;
}

/** Splits a checked sentence into text and figures, for the screen to format. */
export function splitText(text: string, facts: Fact[]): TextPart[] {
  const byId = new Map(facts.map((fact) => [fact.id, fact]));
  const parts: TextPart[] = [];
  let start = 0;
  for (const match of text.matchAll(PLACEHOLDER)) {
    if (match.index > start) parts.push({ text: text.slice(start, match.index) });
    const fact = byId.get(match[1] ?? '');
    parts.push(fact ? { text: match[0], fact } : { text: match[0] });
    start = match.index + match[0].length;
  }
  if (start < text.length) parts.push({ text: text.slice(start) });
  return parts;
}
