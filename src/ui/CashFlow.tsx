import { useEffect, useState } from 'react';
import type { CashFlow as CashFlowData, Review } from '../core/api.ts';
import { type CategoryTotal, lastDayOf, type MonthTotals } from '../core/cashFlow.ts';
import { AmountRow } from './AmountRow.tsx';
import type { ChangeAddress } from './address.ts';
import { getCashFlow, getReview, messageFor } from './client.ts';
import { Figure, Totals } from './Figure.tsx';
import { formatDay, formatMoney, formatMonth, formatMonths } from './format.ts';
import { MonthChart } from './MonthChart.tsx';

const CURRENCY = 'USD';
/** How many months can be shown at once. */
const RANGES = [6, 12, 24];
const DEFAULT_RANGE = 12;

interface Props {
  /** The month to look at and how many to show, such as `month=2026-11&range=24`. */
  query: string;
  onQueryChange: ChangeAddress;
  categoryNames: Map<string, string>;
  /** Changes whenever new data has arrived. */
  version: string;
}

export function CashFlow({ query, onQueryChange, categoryNames, version }: Props) {
  const [data, setData] = useState<CashFlowData>();
  const [review, setReview] = useState<Review>();
  const [problem, setProblem] = useState<string>();

  // biome-ignore lint/correctness/useExhaustiveDependencies: new data must reload the totals
  useEffect(() => {
    let current = true;
    Promise.all([getCashFlow(), getReview()]).then(
      ([cashFlow, review]) => {
        if (!current) return;
        setData(cashFlow);
        setReview(review);
        setProblem(undefined);
      },
      (error) => current && setProblem(messageFor(error)),
    );
    return () => {
      current = false;
    };
  }, [version]);

  if (problem) {
    return (
      <p className="warning" role="alert">
        {problem}
      </p>
    );
  }
  // Holds the board's place, so that the page doesn't jump when the months arrive.
  if (!data) return <div className="board waiting" />;

  const given = new URLSearchParams(query);
  const wanted = Number(given.get('range'));
  // How many months back the chosen one is, counting the latest as one.
  const position = data.months.findIndex(({ month }) => month === given.get('month'));
  const needed = position === -1 ? 0 : data.months.length - position;
  // A link can ask for an older month than the range shows.
  const range = Math.max(
    RANGES.includes(wanted) ? wanted : DEFAULT_RANGE,
    RANGES.find((length) => length >= needed) ?? 0,
  );
  const months = data.months.slice(-range);
  const month = months.find((candidate) => candidate.month === given.get('month')) ?? months.at(-1);

  const chooseMonth = (chosen: string) => {
    given.set('month', chosen);
    onQueryChange(given);
  };
  const chooseRange = (length: number) => {
    given.set('range', String(length));
    if (needed > length) given.delete('month');
    onQueryChange(given);
  };
  return (
    <>
      {month && (
        <div className="board">
          <div className="board-bar">
            <p className="key">
              <span className="series income">Income</span>
              <span className="series spending">Spending</span>
            </p>
            <label className="inline">
              Show
              <select value={range} onChange={(event) => chooseRange(Number(event.target.value))}>
                {RANGES.map((length) => (
                  <option key={length} value={length}>
                    Last {length} months
                  </option>
                ))}
              </select>
            </label>
          </div>
          <MonthChart months={months} selected={month.month} onSelect={chooseMonth} />
        </div>
      )}

      {review && review.total > 0 && (
        <p className="notice">
          <span>
            {review.total === 1
              ? 'One possible transfer needs your review.'
              : `${review.total.toLocaleString()} possible transfers need your review.`}{' '}
            Until then, the totals for {formatMonths(review.months)} may be off.
          </span>
          <a className="button primary" href="#review">
            Review
          </a>
        </p>
      )}

      {month ? (
        <>
          <Month
            totals={month}
            isLatest={month === data.months.at(-1)}
            since={month === data.months[0] ? data.since : null}
            // Kept for every month if any has it, so that the totals stay in place.
            hasInvested={months.some(({ investedCents }) => investedCents !== 0)}
            categoryNames={categoryNames}
          />
          <MonthTable months={months} />
        </>
      ) : (
        <>
          <div className="heading">
            <h1>Cash flow</h1>
          </div>
          <p className="empty">There's no income or spending in your connected accounts yet.</p>
        </>
      )}
      {data.hasOtherCurrencies && (
        <p className="footnote">Transactions that aren't in US dollars are left out.</p>
      )}
    </>
  );
}

function MonthTable({ months }: { months: MonthTotals[] }) {
  return (
    <details>
      <summary>Show every month as a table</summary>
      <div className="sideways">
        <table className="figures">
          <thead>
            <tr>
              <th>Month</th>
              <th className="amount">Income</th>
              <th className="amount">Spending</th>
              <th className="amount">Net</th>
              <th className="amount">Invested</th>
            </tr>
          </thead>
          <tbody>
            {months.map(({ month, incomeCents, spendingCents, investedCents }) => (
              <tr key={month}>
                <td>{formatMonth(month)}</td>
                <td className="amount">{formatMoney(incomeCents, CURRENCY)}</td>
                <td className="amount">{formatMoney(spendingCents, CURRENCY)}</td>
                <td className="amount">
                  {formatMoney(incomeCents - spendingCents, CURRENCY, true)}
                </td>
                <td className="amount">{formatMoney(investedCents, CURRENCY)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

interface MonthProps {
  totals: MonthTotals;
  isLatest: boolean;
  /** When the data starts, if it is partway through this month. */
  since: string | null;
  hasInvested: boolean;
  categoryNames: Map<string, string>;
}

function Month({ totals, isLatest, since, hasInvested, categoryNames }: MonthProps) {
  const { month, incomeCents, spendingCents, investedCents } = totals;
  const link = (flow: string, category?: string) =>
    `#transactions?${new URLSearchParams({
      from: `${month}-01`,
      to: lastDayOf(month),
      flow,
      ...(category && { category }),
    })}`;
  return (
    <section aria-label={formatMonth(month)}>
      <div className="sum">
        <h1>{formatMonth(month)}</h1>
        {since && !since.endsWith('-01') && (
          <p className="note">Data starts on {formatDay(since)}</p>
        )}
        <Figure
          name={isLatest ? 'Net so far' : 'Net'}
          amount={formatMoney(incomeCents - spendingCents, CURRENCY, true)}
          isMain
        />
        <Totals
          figures={[
            { name: 'Income', amount: formatMoney(incomeCents, CURRENCY), href: link('income') },
            {
              name: 'Spending',
              amount: formatMoney(spendingCents, CURRENCY),
              href: link('spending'),
            },
            ...(hasInvested
              ? [
                  {
                    name: 'Invested',
                    amount: formatMoney(investedCents, CURRENCY),
                    href: link('investing'),
                  },
                ]
              : []),
          ]}
        />
      </div>
      <div className="split uneven">
        <Breakdown
          title="Spending"
          flow="spending"
          totals={totals.spending}
          categoryNames={categoryNames}
          link={link}
        />
        <Breakdown
          title="Income"
          flow="income"
          totals={totals.income}
          categoryNames={categoryNames}
          link={link}
        />
      </div>
    </section>
  );
}

interface BreakdownProps {
  title: string;
  flow: 'income' | 'spending';
  totals: CategoryTotal[];
  categoryNames: Map<string, string>;
  link: (flow: string, category: string) => string;
}

function Breakdown({ title, flow, totals, categoryNames, link }: BreakdownProps) {
  const largest = Math.max(...totals.map(({ cents }) => cents), 1);
  return (
    <section className="section">
      <h2>{title}</h2>
      {totals.length === 0 && <p>Nothing this month.</p>}
      <ul className="rows">
        {totals.map(({ categoryId, cents }) => (
          <AmountRow
            key={categoryId ?? 'none'}
            name={categoryId ? (categoryNames.get(categoryId) ?? 'Unknown') : 'Uncategorized'}
            amount={formatMoney(cents, CURRENCY)}
            href={link(flow, categoryId ?? 'none')}
            bar={{ color: flow, cents, largest }}
          />
        ))}
      </ul>
    </section>
  );
}
