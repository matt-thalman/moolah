/** Converts an amount such as 12.34, as sent in JSON, to whole cents. */
export function toCents(amount: number): number {
  const cents = Math.round(amount * 100);
  if (!Number.isSafeInteger(cents)) throw new RangeError('The amount is not a usable number');
  // Avoids negative zero.
  return cents === 0 ? 0 : cents;
}

/** Reads an amount that a person typed, such as "$1,234.50". Returns undefined if it isn't one. */
export function parseMoney(text: string): number | undefined {
  const match = /^(-?)\$?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return undefined;
  const [, sign, whole = '', fraction = ''] = match;
  const cents = Number(whole.replaceAll(',', '')) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents)) return undefined;
  return sign && cents ? -cents : cents;
}

/** Writes a number out in full, because very small ones would otherwise look like 1e-8. */
export function toDecimalText(value: number): string {
  return value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 });
}
