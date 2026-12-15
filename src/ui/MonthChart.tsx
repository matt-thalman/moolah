import type { CSSProperties } from 'react';
import type { MonthTotals } from '../core/cashFlow.ts';
import { formatCompactMoney, formatMoney, formatMonth } from './format.ts';
import { keepInside } from './ticks.ts';
import { useDismiss } from './useDismiss.ts';

const CURRENCY = 'USD';

interface Props {
  months: MonthTotals[];
  selected: string;
  onSelect: (month: string) => void;
}

/** A column for each month, like a timetable. Choosing one shows its details. */
export function MonthChart({ months, selected, onSelect }: Props) {
  const highest = Math.max(
    ...months.flatMap(({ incomeCents, spendingCents }) => [incomeCents, spendingCents]),
    1,
  );
  const { dismissed, reset } = useDismiss();
  const sizeOf = (cents: number) => ({
    height: `${(Math.max(cents, 0) / highest) * 100}%`,
    // A small amount beside large ones would otherwise look like nothing at all.
    minHeight: cents > 0 ? '3px' : 0,
  });
  const years = [...Map.groupBy(months, ({ month }) => month.slice(0, 4))];
  const layout = {
    '--count': months.length,
    '--chosen': months.findIndex(({ month }) => month === selected),
  } as CSSProperties;

  return (
    <div className="timetable" style={layout}>
      <div className="years" aria-hidden="true">
        {years.map(([year, { length }]) => (
          <span key={year} style={{ gridColumn: `span ${length}` }}>
            {/* There may not be room for it above a single month. */}
            {length > 1 && year}
          </span>
        ))}
      </div>
      <div className={dismissed ? 'months dismissed' : 'months'}>
        <span className="marker" />
        {months.map(({ month, incomeCents, spendingCents }, index) => {
          const income = formatMoney(incomeCents, CURRENCY);
          const spending = formatMoney(spendingCents, CURRENCY);
          const netCents = incomeCents - spendingCents;
          const net = formatMoney(netCents, CURRENCY, true);
          const startsQuarter = Number(month.slice(5)) % 3 === 1;
          return (
            <button
              key={month}
              type="button"
              className={startsQuarter ? 'month' : 'month minor'}
              aria-label={`${formatMonth(month)}: ${income} income, ${spending} spending, ${net} net`}
              aria-pressed={month === selected}
              onClick={() => onSelect(month)}
              onFocus={reset}
              onPointerEnter={reset}
            >
              <span className="column">
                <span className="month-name">{formatMonth(month, 'short')}</span>
                <span className="month-net">{formatCompactMoney(netCents, CURRENCY, true)}</span>
                <span className="bars">
                  <span className="bar income" style={sizeOf(incomeCents)} />
                  <span className="bar spending" style={sizeOf(spendingCents)} />
                </span>
              </span>
              <span
                className="tooltip"
                style={{ translate: `${keepInside((index + 0.5) / months.length)} 0` }}
              >
                <strong>{formatMonth(month)}</strong>
                <span>
                  <b>{income}</b> income
                </span>
                <span>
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
  );
}
