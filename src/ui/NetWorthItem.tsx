import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { NetWorthItemDetails } from '../core/api.ts';
import { localDay } from '../core/day.ts';
import { parseMoney } from '../core/money.ts';
import {
  enterBalance,
  getNetWorthItem,
  messageFor,
  removeAsset,
  removeBalance,
  setIncluded,
} from './client.ts';
import { announce, replaceLostFocus, useQuestion } from './focus.ts';
import { accountLabel, formatDay, formatMoney } from './format.ts';
import { MoneyField } from './MoneyField.tsx';
import { StatementCheck } from './StatementCheck.tsx';

const CURRENCY = 'USD';
const FIRST_ROWS = 25;

interface Props {
  /** Such as `account-3` or `asset-1`. */
  id: string;
  version: string;
}

/** The balances known for one account or asset, and the ones the user adds. */
export function NetWorthItem({ id, version }: Props) {
  const [data, setData] = useState<NetWorthItemDetails>();
  const [problem, setProblem] = useState<string>();
  const [working, setWorking] = useState(false);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const removal = useQuestion();
  const balancesHeading = useRef<HTMLHeadingElement>(null);
  const [rows, setRows] = useState(FIRST_ROWS);
  const today = localDay(new Date());

  const attempt = useCallback(
    async (work?: () => Promise<void>, done?: string) => {
      setWorking(true);
      try {
        await work?.();
        const loaded = await getNetWorthItem(id);
        flushSync(() => setData(loaded));
        setProblem(undefined);
        if (done) {
          announce(done);
          replaceLostFocus(() => balancesHeading.current);
        }
      } catch (error) {
        setProblem(messageFor(error));
      } finally {
        setWorking(false);
      }
    },
    [id],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: new data must reload the balances
  useEffect(() => {
    void attempt();
  }, [attempt, version]);

  const item = data?.item;
  const isAccount = id.startsWith('account-');
  const numericId = Number(id.split('-')[1]);
  const owes = item && ['credit', 'loan', 'debt'].includes(item.kind);
  const sign = owes ? -1 : 1;
  /** Only these can be removed, so without any there's no column for it. */
  const hasEntered = data?.balances.some(({ entered }) => entered);
  const amountLabel = owes ? 'Amount owed' : isAccount ? 'Balance' : 'Value';

  const add = (event: FormEvent) => {
    event.preventDefault();
    const cents = parseMoney(amount);
    if (cents === undefined) return;
    void attempt(
      async () => {
        await enterBalance(id, { date, cents: sign * cents || 0 });
        setAmount('');
        setDate('');
      },
      `Saved for ${formatDay(date)}.`,
    );
  };

  const remove = async () => {
    setWorking(true);
    try {
      await removeAsset(numericId);
      announce('Removed.');
      window.location.hash = '#net-worth';
    } catch (error) {
      setProblem(messageFor(error));
      setWorking(false);
    }
  };

  return (
    <>
      <div className="heading">
        <div>
          <h1>{item ? accountLabel(item) : ' '}</h1>
          {item?.institution && <p>{item.institution}</p>}
          <p>
            <a href="#net-worth">Back to net worth</a>
          </p>
        </div>
      </div>
      {problem && (
        <p className="warning" role="alert">
          {problem}
        </p>
      )}

      {data && item && (
        <div className="split uneven">
          <section className="section">
            <h2 ref={balancesHeading} tabIndex={-1}>
              {isAccount ? 'Balances' : 'Values'}
            </h2>
            {isAccount && <p>Days without a change are left out.</p>}
            {data.balances.length === 0 && <p>No balances are known yet.</p>}
            <table className="figures">
              {data.balances.length > 0 && (
                <thead>
                  <tr>
                    <th>Day</th>
                    <th className="amount">{amountLabel}</th>
                    {hasEntered && <td />}
                  </tr>
                </thead>
              )}
              <tbody>
                {data.balances.slice(0, rows).map((balance) => (
                  <tr key={balance.date}>
                    <td>{formatDay(balance.date)}</td>
                    <td className="amount">{formatMoney(sign * balance.cents || 0, CURRENCY)}</td>
                    {hasEntered && (
                      <td className="amount">
                        {balance.entered && (isAccount || data.balances.length > 1) && (
                          <button
                            type="button"
                            className="link-button"
                            disabled={working}
                            aria-label={`Remove the one for ${formatDay(balance.date)}`}
                            onClick={() =>
                              attempt(
                                () => removeBalance(id, balance.date),
                                `Removed the one for ${formatDay(balance.date)}.`,
                              )
                            }
                          >
                            Remove
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {data.balances.length > rows && (
              <button type="button" onClick={() => setRows(rows + 100)}>
                Show more
              </button>
            )}
          </section>

          <div className="stack">
            <form className="section" onSubmit={add}>
              <h2>{isAccount ? 'Add a balance you know' : 'Update the value'}</h2>
              <p>
                {isAccount
                  ? 'Use an old statement to extend the history. If you closed the account, enter 0 for the day you did.'
                  : 'It counts from that day until the next value.'}
              </p>
              <MoneyField label={amountLabel} value={amount} onChange={setAmount} />
              <label>
                As of
                <input
                  type="date"
                  required
                  max={today}
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                />
              </label>
              <button type="submit" className="primary" disabled={working}>
                Save
              </button>
            </form>

            {isAccount ? (
              <section className="section">
                <label className="inline">
                  <input
                    type="checkbox"
                    checked={item.included}
                    disabled={working}
                    onChange={(event) => {
                      const included = event.target.checked;
                      void attempt(() => setIncluded(numericId, included));
                    }}
                  />
                  Count this account in net worth
                </label>
              </section>
            ) : (
              <section className="section">
                {removal.isAsking ? (
                  <>
                    <p ref={removal.question} tabIndex={-1}>
                      Remove {item.name} and all its values? This can't be undone.
                    </p>
                    <div className="actions">
                      <button type="button" disabled={working} onClick={remove}>
                        Remove
                      </button>
                      <button type="button" onClick={removal.cancel}>
                        Keep
                      </button>
                    </div>
                  </>
                ) : (
                  <button type="button" ref={removal.button} onClick={removal.ask}>
                    Remove {item.name}
                  </button>
                )}
              </section>
            )}
          </div>
        </div>
      )}
      {item && isAccount && ['cash', 'credit'].includes(item.kind) && (
        <>
          <StatementCheck accountId={numericId} today={today} owes={item.kind === 'credit'} />
          <section className="section">
            <h2>Missing older transactions?</h2>
            <p>Download them from your bank's site, then add the file here.</p>
            <a href={`#import?account=${numericId}`}>Import a file</a>
          </section>
        </>
      )}
    </>
  );
}
