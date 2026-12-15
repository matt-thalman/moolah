import { type PointerEvent, useState } from 'react';
import { addDays, daysBetween } from '../core/day.ts';
import type { NetWorthPoint } from '../core/netWorth.ts';
import { formatCompactMoney, formatDay, formatMoney, formatMonth } from './format.ts';
import { keepInside, rangeTicks } from './ticks.ts';
import { useDismiss } from './useDismiss.ts';

const CURRENCY = 'USD';
const DATE_LABELS = 5;

interface Run {
  estimated: boolean;
  points: NetWorthPoint[];
}

export function NetWorthChart({ points }: { points: NetWorthPoint[] }) {
  const [index, setIndex] = useState<number>();
  const { dismissed, reset } = useDismiss();
  const first = points[0]?.date ?? '';
  const last = points.at(-1)?.date ?? '';
  const length = Math.max(daysBetween(first, last), 1);

  const values = points.map(netOf);
  const ticks = rangeTicks(Math.min(...values), Math.max(...values));
  const bottom = ticks[0] ?? 0;
  const height = (ticks.at(-1) ?? 1) - bottom;

  // A single day sits at the right, where today always is.
  const x = ({ date }: NetWorthPoint) =>
    first === last ? 100 : (daysBetween(first, date) / length) * 100;
  const y = (cents: number) => 100 - ((cents - bottom) / height) * 100;

  const runs = toRuns(points);
  const chosen = index === undefined ? undefined : points[index];
  const shown = dismissed ? undefined : chosen;
  // The totals below the chart are today's, so today is marked until another day is pointed at.
  const marked = chosen ?? points.at(-1);
  const choose = (event: PointerEvent<HTMLInputElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const position = ((event.clientX - left) / width) * 100;
    const distances = points.map((point) => Math.abs(x(point) - position));
    setIndex(distances.indexOf(Math.min(...distances)));
  };
  const leave = () => {
    setIndex(undefined);
    reset();
  };

  return (
    <div className="trend">
      <div className="plot">
        {/* Not on the input, so that the pointer can move onto the tooltip. */}
        <div className="grid-area" onPointerLeave={leave}>
          {ticks.map((tick) => (
            <div
              key={tick}
              className={tick === 0 ? 'gridline zero' : 'gridline'}
              style={{ top: `${y(tick)}%` }}
            >
              <span>{formatCompactMoney(tick, CURRENCY)}</span>
            </div>
          ))}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {runs.map((run) => (
              <polyline
                key={`${run.points[0]?.date}-${run.estimated}`}
                className={run.estimated ? 'estimated' : undefined}
                points={run.points.map((point) => `${x(point)},${y(netOf(point))}`).join(' ')}
              />
            ))}
          </svg>
          {runs
            .filter((run) => run.points.length === 1)
            .flatMap((run) => run.points)
            .map((point) => (
              <Dot key={point.date} left={x(point)} top={y(netOf(point))} />
            ))}
          {marked && (
            <>
              <div className="crosshair" style={{ left: `${x(marked)}%` }} />
              <Dot left={x(marked)} top={y(netOf(marked))} />
            </>
          )}
          {shown && <Tooltip point={shown} position={x(shown)} />}
          {/* Invisible, but it makes the chart work with a keyboard and a screen reader. */}
          <input
            type="range"
            aria-label="Day"
            aria-valuetext={describe(chosen ?? points.at(-1))}
            min={0}
            max={points.length - 1}
            value={index ?? points.length - 1}
            onChange={(event) => {
              setIndex(Number(event.target.value));
              reset();
            }}
            onFocus={() => setIndex(index ?? points.length - 1)}
            onBlur={leave}
            onPointerMove={choose}
          />
        </div>
        <div className="dates" aria-hidden="true">
          {labelDays(first, last).map((day) => (
            <span key={day}>{length > 120 ? shortMonth(day) : formatDay(day)}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

function Dot({ left, top }: { left: number; top: number }) {
  return <div className="dot" style={{ left: `${left}%`, top: `${top}%` }} />;
}

function Tooltip({ point, position }: { point: NetWorthPoint; position: number }) {
  const { date, assetsCents, debtsCents, estimated, missing } = point;
  return (
    <div
      className="tooltip shown"
      style={{ left: `${position}%`, translate: `${keepInside(position / 100)} 0` }}
    >
      <strong>{formatDay(date)}</strong>
      <span>
        <b>{formatMoney(netOf(point), CURRENCY)}</b> net worth
      </span>
      <span>
        <b>{formatMoney(assetsCents, CURRENCY)}</b> assets
      </span>
      <span>
        <b>{formatMoney(-debtsCents, CURRENCY)}</b> debts
      </span>
      {estimated && <span>Partly estimated</span>}
      {missing.length > 0 && <span>Leaves out {countItems(missing.length)}</span>}
    </div>
  );
}

export function netOf({ assetsCents, debtsCents }: NetWorthPoint): number {
  return assetsCents + debtsCents;
}

function describe(point: NetWorthPoint | undefined): string {
  if (!point) return '';
  const missing = point.missing.length;
  return [
    `${formatDay(point.date)}: ${formatMoney(netOf(point), CURRENCY)}`,
    point.estimated && 'partly estimated',
    missing > 0 && `leaves out ${countItems(missing)}`,
  ]
    .filter(Boolean)
    .join(', ');
}

export function countItems(count: number): string {
  return count === 1 ? '1 account or asset' : `${count} accounts or assets`;
}

/**
 * Splits the line where it changes style, and breaks it where an account starts or stops being
 * counted, because joining those points would look like a sudden gain or loss.
 */
function toRuns(points: NetWorthPoint[]): Run[] {
  const runs: Run[] = [];
  let previous: NetWorthPoint | undefined;
  for (const point of points) {
    const run = runs.at(-1);
    const joined = previous && previous.missing.join() === point.missing.join();
    if (run && joined && run.estimated === point.estimated) run.points.push(point);
    else {
      const start = previous && joined ? [previous, point] : [point];
      runs.push({ estimated: point.estimated, points: start });
    }
    previous = point;
  }
  return runs;
}

function labelDays(from: string, to: string): string[] {
  const length = daysBetween(from, to);
  if (length < DATE_LABELS) return from === to ? [to] : [from, to];
  return Array.from({ length: DATE_LABELS }, (_, index) =>
    addDays(from, Math.round((length * index) / (DATE_LABELS - 1))),
  );
}

function shortMonth(day: string): string {
  return `${formatMonth(day.slice(0, 7), 'short')} ${day.slice(0, 4)}`;
}
