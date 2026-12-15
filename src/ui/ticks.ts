const STEPS = 4;
/** In cents. Keeps a balance that hardly moves from looking dramatic. */
const SMALLEST_SPAN = 10_000;

function roundStep(atLeast: number): number {
  const scale = 10 ** Math.floor(Math.log10(atLeast));
  return [1, 2, 2.5, 5].map((size) => size * scale).find((size) => size >= atLeast) ?? 10 * scale;
}

/** Round amounts that reach from `lowest` or below to `highest` or above. */
export function rangeTicks(lowest: number, highest: number): number[] {
  const step = roundStep(Math.max(highest - lowest, SMALLEST_SPAN) / STEPS);
  const first = Math.floor(lowest / step);
  const last = Math.max(Math.ceil(highest / step), first + 1);
  return Array.from({ length: last - first + 1 }, (_, index) => (first + index) * step);
}

/**
 * How far to move a tooltip that starts at `position`, from 0 at the chart's left to 1 at its
 * right. It stays inside the chart, whatever its width.
 */
export function keepInside(position: number): string {
  return `${-100 * position}%`;
}
