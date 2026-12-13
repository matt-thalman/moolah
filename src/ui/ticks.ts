const STEPS = 4;
/** In cents. Keeps a balance that hardly moves from looking dramatic. */
const SMALLEST_SPAN = 10_000;

function roundStep(atLeast: number): number {
  const scale = 10 ** Math.floor(Math.log10(atLeast));
  return [1, 2, 2.5, 5].map((size) => size * scale).find((size) => size >= atLeast) ?? 10 * scale;
}

/** Round amounts from zero to at least `highest`, about four steps apart. */
export function axisTicks(highest: number): number[] {
  return rangeTicks(0, Math.max(highest, SMALLEST_SPAN));
}

/** Round amounts that reach from `lowest` or below to `highest` or above. */
export function rangeTicks(lowest: number, highest: number): number[] {
  const step = roundStep(Math.max(highest - lowest, SMALLEST_SPAN) / STEPS);
  const first = Math.floor(lowest / step);
  const last = Math.max(Math.ceil(highest / step), first + 1);
  return Array.from({ length: last - first + 1 }, (_, index) => (first + index) * step);
}
