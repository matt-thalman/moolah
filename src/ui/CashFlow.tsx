import { useEffect, useState } from 'react';
import type { CashFlow as CashFlowData } from '../core/api.ts';
import { type CategoryTotal, lastDayOf, type MonthTotals } from '../core/cashFlow.ts';
import { getCashFlow, getReview, messageFor } from './client.ts';
import { formatDay, formatMoney, formatMonth } from './format.ts';
import { MonthChart } from './MonthChart.tsx';

const CURRENCY = 'USD';

interface Props {
  categoryNames: Map<string, string>;
  /** Changes whenever new data has arrived. */
  version: string;
}

export function CashFlow({ categoryNames, version }: Props) {
  const [data, setData] = useState<CashFlowData>();
  const [toReview, setToReview] = useState(0);
  const [problem, setProblem] = useState<string>();
  const [range, setRange] = useState(12);
  const [chosen, setChosen] = useState<string>();

  // biome-ignore lint/correctness/useExhaustiveDependencies: new data must reload the totals
  useEffect(() => {
    let current = true;
    Promise.all([getCashFlow(), getReview()]).then(
      ([cashFlow, review]) => {
        if (!current) return;
        setData(cashFlow);
        setToReview(review.total);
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
  if (!data) return null;

  const months = data.months.slice(-range);
  const month = months.find((candidate) => candidate.month === chosen) ?? months.at(-1);
  return (
    <>
      <div className="heading">
        <h1>Cash flow</h1>
        <label className="inline">
          Show
          <select value={range} onChange={(event) => setRange(Number(event.target.value))}>
            <option value={6}>Last 6 months</option>
            <option value={12}>Last 12 months</option>
            <option value={24}>Last 24 months</option>
          </select>
        </label>
      </div>

      {toReview > 0 && (
        <p className="notice">
          <span>
            {toReview === 1
              ? 'One possible transfer needs your review.'
              : `${toReview.toLocaleString()} possible transfers need your review.`}{' '}
            Until then, these totals may be off.
          </span>
          <a className="button" href="#review">
            Review
          </a>
        </p>
      )}

      {month ? (
        <>
          <section className="card wide">
            <MonthChart months={months} selected={month.month} onSelect={setChosen} />
            <MonthTable months={months} />
          </section>
          <Month
            totals={month}
            isLatest={month === data.months.at(-1)}
            since={month === data.months[0] ? data.since : null}
            categoryNames={categoryNames}
          />
        </>
      ) : (
        <p className="empty">There's no income or spending in your connected accounts yet.</p>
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
      <summary>Show as a table</summary>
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
              <td className="amount">{formatMoney(incomeCents - spendingCents, CURRENCY, true)}</td>
              <td className="amount">{formatMoney(investedCents, CURRENCY)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

interface MonthProps {
  totals: MonthTotals;
  isLatest: boolean;
  /** When the data starts, if it is partway through this month. */
  since: string | null;
  categoryNames: Map<string, string>;
}

function Month({ totals, isLatest, since, categoryNames }: MonthProps) {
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
      <div className="heading month-heading">
        <h2>
          {formatMonth(month)}
          {isLatest && ' so far'}
        </h2>
        {since && !since.endsWith('-01') && <p>Data starts on {formatDay(since)}</p>}
      </div>
      <div className="stats">
        <Stat label="Income" value={formatMoney(incomeCents, CURRENCY)} href={link('income')} />
        <Stat
          label="Spending"
          value={formatMoney(spendingCents, CURRENCY)}
          href={link('spending')}
        />
        <Stat label="Net" value={formatMoney(incomeCents - spendingCents, CURRENCY, true)} />
        {investedCents !== 0 && (
          <Stat
            label="Moved to investments"
            value={formatMoney(investedCents, CURRENCY)}
            href={link('investing')}
          />
        )}
      </div>
      <div className="split">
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

function Stat({ label, value, href }: { label: string; value: string; href?: string }) {
  const content = (
    <>
      <span>{label}</span>
      <strong>{value}</strong>
    </>
  );
  return href ? (
    <a className="card stat" href={href}>
      {content}
    </a>
  ) : (
    <div className="card stat">{content}</div>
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
    <section className="card wide">
      <h3>{title} by category</h3>
      {totals.length === 0 && <p>Nothing this month.</p>}
      <ul className="breakdown">
        {totals.map(({ categoryId, cents }) => (
          <li key={categoryId ?? 'none'}>
            <a href={link(flow, categoryId ?? 'none')}>
              <span>
                {categoryId ? (categoryNames.get(categoryId) ?? 'Unknown') : 'Uncategorized'}
              </span>
              <span className="amount">{formatMoney(cents, CURRENCY)}</span>
              <span
                className={`bar ${flow}`}
                style={{ width: `${(Math.max(cents, 0) / largest) * 100}%` }}
              />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
