import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { NetWorth as NetWorthData, NetWorthItemInfo } from '../core/api.ts';
import { addDays } from '../core/day.ts';
import { AmountRow } from './AmountRow.tsx';
import { AssetForm } from './AssetForm.tsx';
import { getNetWorth, messageFor } from './client.ts';
import { Figure, Totals } from './Figure.tsx';
import { announce } from './focus.ts';
import { accountLabel, formatDay, formatMoney } from './format.ts';
import { countItems, NetWorthChart, netOf } from './NetWorthChart.tsx';

const CURRENCY = 'USD';
const RANGES = { 90: 'Last 3 months', 365: 'Last 12 months', 730: 'Last 24 months', 0: 'All' };
/** A balance older than this is shown with its date. */
const STALE_DAYS = 3;

const KINDS: Record<NetWorthItemInfo['kind'], string> = {
  cash: 'Cash',
  investment: 'Investments',
  property: 'Property',
  vehicle: 'Vehicles',
  other: 'Other',
  credit: 'Credit cards',
  loan: 'Loans',
  debt: 'Other debts',
};

interface Props {
  /** Changes whenever new data has arrived. */
  version: string;
}

export function NetWorth({ version }: Props) {
  const [data, setData] = useState<NetWorthData>();
  const [problem, setProblem] = useState<string>();
  const [days, setDays] = useState(365);
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);

  const closeForm = () => {
    flushSync(() => setAdding(false));
    addButton.current?.focus();
  };

  const load = useCallback(async () => {
    try {
      setData(await getNetWorth(days || null));
      setProblem(undefined);
    } catch (error) {
      setProblem(messageFor(error));
    }
  }, [days]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: new data must reload the totals
  useEffect(() => {
    void load();
  }, [load, version]);

  if (problem) {
    return (
      <p className="warning" role="alert">
        {problem}
      </p>
    );
  }
  // Holds the board's place, so that the page doesn't jump when the balances arrive.
  if (!data) return <div className="board waiting" />;

  const { today, points, change, items } = data;
  const latest = points.at(-1);
  const counted = items.filter(({ included, cents }) => included && cents !== null);
  const leftOut = items.filter(({ included, cents }) => !included || cents === null);
  const isShown = latest !== undefined && counted.length > 0;
  const names = new Map(items.map((item) => [item.id, nameOf(item)]));

  return (
    <>
      {isShown && (
        <div className="board">
          <div className="board-bar">
            <p className="key">
              <span className="line-key">Net worth</span>
              {points.some(({ estimated }) => estimated) && (
                <span className="line-key estimated">Partly estimated</span>
              )}
            </p>
            <label className="inline">
              Show
              <select value={days} onChange={(event) => setDays(Number(event.target.value))}>
                {Object.entries(RANGES)
                  .sort(([a], [b]) => (Number(a) || 9999) - (Number(b) || 9999))
                  .map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <NetWorthChart key={days} points={points} />
        </div>
      )}

      <div className="sum">
        <h1>Net worth</h1>
        {!adding && (
          <p className="note">
            <button type="button" ref={addButton} onClick={() => setAdding(true)}>
              Add property or debt
            </button>
          </p>
        )}
        {isShown && (
          <>
            <Figure name="Today" amount={formatMoney(netOf(latest), CURRENCY)} isMain>
              {change.since < today && change.missing.length < counted.length && (
                <>
                  <b>{formatMoney(change.cents, CURRENCY, true)}</b> since {formatDay(change.since)}
                  {change.missing.length > 0 && (
                    <small>Leaves out {countItems(change.missing.length)}</small>
                  )}
                </>
              )}
            </Figure>
            <Totals
              figures={[
                { name: 'Assets', amount: formatMoney(latest.assetsCents, CURRENCY) },
                { name: 'Debts', amount: formatMoney(-latest.debtsCents, CURRENCY) },
              ]}
            />
          </>
        )}
      </div>

      {adding && (
        <AssetForm
          today={today}
          onCancel={closeForm}
          onAdded={async () => {
            closeForm();
            await load();
            announce('Added to your net worth.');
          }}
        />
      )}

      {counted.length === 0 && !adding && (
        <section className="section narrow">
          <h2>Nothing to add up yet</h2>
          <p>Connect an account, or add something you own or owe.</p>
          <a className="button primary" href="#accounts">
            Go to Accounts
          </a>
        </section>
      )}

      {isShown && (
        <>
          <div className="split uneven">
            <Side
              title="Assets"
              items={counted.filter(({ cents }) => (cents ?? 0) >= 0)}
              today={today}
            />
            <Side
              title="Debts"
              items={counted.filter(({ cents }) => (cents ?? 0) < 0)}
              today={today}
            />
          </div>

          <div className="disclosures">
            {change.missing.length > 0 && (
              <details>
                <summary>
                  Earlier totals leave out {countItems(change.missing.length)}, because no balance
                  is known for then
                </summary>
                <p>Open one to enter balances you know, such as from old statements.</p>
                <ul>
                  {change.missing.map((id) => (
                    <li key={id}>
                      <a href={`#item?id=${id}`}>{names.get(id)}</a>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <details>
              <summary>Show every day as a table</summary>
              <div className="sideways">
                <table className="figures">
                  <thead>
                    <tr>
                      <th>Day</th>
                      <th className="amount">Assets</th>
                      <th className="amount">Debts</th>
                      <th className="amount">Net worth</th>
                      <th>Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {points.toReversed().map((point) => (
                      <tr key={point.date}>
                        <td>{formatDay(point.date)}</td>
                        <td className="amount">{formatMoney(point.assetsCents, CURRENCY)}</td>
                        <td className="amount">{formatMoney(-point.debtsCents, CURRENCY)}</td>
                        <td className="amount">{formatMoney(netOf(point), CURRENCY)}</td>
                        <td>
                          {[
                            point.estimated && 'Partly estimated',
                            point.missing.length > 0 && `Leaves out ${point.missing.length}`,
                          ]
                            .filter(Boolean)
                            .join(', ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </div>
        </>
      )}

      {leftOut.length > 0 && (
        <section className="section">
          <h2>Not counted</h2>
          <ul className="rows">
            {leftOut.map((item) => (
              <Row key={item.id} item={item} today={today} sign={1} />
            ))}
          </ul>
        </section>
      )}
      {data.hasOtherCurrencies && (
        <p className="footnote">Accounts that aren't in US dollars are left out.</p>
      )}
    </>
  );
}

export function nameOf({ name, mask, institution }: NetWorthItemInfo): string {
  const label = accountLabel({ name, mask });
  return institution ? `${institution} · ${label}` : label;
}

function Side({
  title,
  items,
  today,
}: {
  title: string;
  items: NetWorthItemInfo[];
  today: string;
}) {
  // Debts are listed as amounts owed, so that a larger number is a larger debt.
  const sign = title === 'Debts' ? -1 : 1;
  const groups = Object.entries(KINDS)
    .map(([kind, label]) => {
      const members = items
        .filter((item) => item.kind === kind)
        .sort((a, b) => sign * ((b.cents ?? 0) - (a.cents ?? 0)));
      const cents = members.reduce((sum, item) => sum + (item.cents ?? 0), 0);
      return { label, members, cents };
    })
    .filter(({ members }) => members.length > 0);
  return (
    <section className="section">
      <h2>{title}</h2>
      {groups.length === 0 && <p>None.</p>}
      {groups.map(({ label, members, cents }) => (
        <div key={label}>
          <h3 className="subtotal">
            {/* Read after the name, but shown first, like the amounts below it. */}
            <span>{label}</span>{' '}
            <span className="amount">{formatMoney(sign * cents, CURRENCY)}</span>
          </h3>
          <ul className="rows">
            {members.map((item) => (
              <Row key={item.id} item={item} today={today} sign={sign} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function Row({ item, today, sign }: { item: NetWorthItemInfo; today: string; sign: 1 | -1 }) {
  const { id, name, mask, institution, cents, asOf } = item;
  const isOld = asOf !== null && asOf < addDays(today, -STALE_DAYS);
  const details = [institution, isOld && `As of ${formatDay(asOf)}`].filter(Boolean).join(' · ');
  return (
    <AmountRow
      amount={cents === null ? 'No balance' : formatMoney(sign * cents || 0, CURRENCY)}
      name={accountLabel({ name, mask })}
      details={details}
      href={`#item?id=${id}`}
    />
  );
}
