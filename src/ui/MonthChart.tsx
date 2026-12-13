import type { MonthTotals } from '../core/cashFlow.ts';
import { formatCompactMoney, formatMoney, formatMonth } from './format.ts';
import { axisTicks } from './ticks.ts';

const CURRENCY = 'USD';
/** With more months than this, only the start of each quarter is labeled. */
const MAX_LABELS = 12;

interface Props {
  months: MonthTotals[];
  selected: string;
  onSelect: (month: string) => void;
}

/** Income and spending side by side for each month. Choosing a month shows its details. */
export function MonthChart({ months, selected, onSelect }: Props) {
  const highest = Math.max(
    ...months.flatMap(({ incomeCents, spendingCents }) => [incomeCents, spendingCents]),
  );
  const ticks = axisTicks(highest);
  const top = ticks.at(-1) ?? 1;
  const sizeOf = (cents: number) => ({
    height: `${(Math.max(cents, 0) / top) * 100}%`,
    // A small amount beside large ones would otherwise look like nothing at all.
    minHeight: cents > 0 ? '3px' : 0,
  });

  return (
    <figure className="chart">
      <figcaption className="legend">
        <span className="series income">Income</span>
        <span className="series spending">Spending</span>
      </figcaption>
      <div className="plot">
        {/* Covers the same height as the bars, so that both share one scale. */}
        <div className="grid-area">
          {ticks.map((tick) => (
            <div key={tick} className="gridline" style={{ bottom: `${(tick / top) * 100}%` }}>
              <span>{formatCompactMoney(tick, CURRENCY)}</span>
            </div>
          ))}
        </div>
        <div className="months">
          {months.map(({ month, incomeCents, spendingCents }, index) => {
            const number = Number(month.slice(5));
            const labeled = months.length <= MAX_LABELS || number % 3 === 1;
            const income = formatMoney(incomeCents, CURRENCY);
            const spending = formatMoney(spendingCents, CURRENCY);
            const net = formatMoney(incomeCents - spendingCents, CURRENCY, true);
            return (
              <button
                key={month}
                type="button"
                className={`month ${sideOf(index / months.length)}`}
                aria-label={`${formatMonth(month)}: ${income} income, ${spending} spending, ${net} net`}
                aria-pressed={month === selected}
                onClick={() => onSelect(month)}
              >
                <span className="bars">
                  <span className="bar income" style={sizeOf(incomeCents)} />
                  <span className="bar spending" style={sizeOf(spendingCents)} />
                </span>
                <span className="month-label">
                  {labeled && formatMonth(month, 'short')}
                  {labeled && (number === 1 || index === 0) && <small>{month.slice(0, 4)}</small>}
                </span>
                <span className="tooltip">
                  <strong>{formatMonth(month)}</strong>
                  <span className="series income">
                    <b>{income}</b> income
                  </span>
                  <span className="series spending">
                    <b>{spending}</b> spending
                  </span>
                  <span>
                    <b>{net}</b> net
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </figure>
  );
}

/** Keeps the tooltips of the outer months inside the chart. */
function sideOf(position: number): string {
  if (position < 0.34) return 'left';
  return position > 0.6 ? 'right' : '';
}
