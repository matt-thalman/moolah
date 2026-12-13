import { type FormEvent, useState } from 'react';
import type { StatementPeriod } from '../core/api.ts';
import { parseMoney } from '../core/money.ts';
import { checkStatement } from '../core/statement.ts';
import { AMOUNT_HELP } from './AssetForm.tsx';
import { getStatementPeriod, messageFor } from './client.ts';
import { formatDay, formatMoney } from './format.ts';

const CURRENCY = 'USD';

interface Props {
  accountId: number;
  today: string;
  /** True for a card, whose statement lists what is owed. */
  owes: boolean;
}

interface Result {
  from: string;
  period: StatementPeriod;
  startCents: number;
  endCents: number;
}

/** Shows whether the transactions explain how a statement's balance changed. */
export function StatementCheck({ accountId, today, owes }: Props) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [result, setResult] = useState<Result>();
  const [problem, setProblem] = useState<string>();
  const [working, setWorking] = useState(false);

  async function check(event: FormEvent) {
    event.preventDefault();
    setResult(undefined);
    const startCents = parseMoney(start);
    const endCents = parseMoney(end);
    if (startCents === undefined || endCents === undefined) {
      setProblem(AMOUNT_HELP);
      return;
    }
    setWorking(true);
    try {
      const period = await getStatementPeriod(accountId, from, to);
      const sign = owes ? -1 : 1;
      setResult({ from, period, startCents: sign * startCents, endCents: sign * endCents });
      setProblem(undefined);
    } catch (error) {
      setProblem(messageFor(error));
    } finally {
      setWorking(false);
    }
  }

  return (
    <section className="card wide spaced">
      <h2>Check against a statement</h2>
      <p>Copy these from a statement to see whether any transactions are missing or repeated.</p>
      <form className="statement" onSubmit={check}>
        <label>
          First day
          <input
            type="date"
            required
            max={today}
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
        </label>
        <label>
          Last day
          <input
            type="date"
            required
            max={today}
            value={to}
            onChange={(event) => setTo(event.target.value)}
          />
        </label>
        <label>
          {owes ? 'Previous balance' : 'Starting balance'}
          <input
            required
            inputMode="decimal"
            placeholder="0.00"
            value={start}
            onChange={(event) => setStart(event.target.value)}
          />
        </label>
        <label>
          {owes ? 'New balance' : 'Ending balance'}
          <input
            required
            inputMode="decimal"
            placeholder="0.00"
            value={end}
            onChange={(event) => setEnd(event.target.value)}
          />
        </label>
        <button type="submit" disabled={working}>
          Check
        </button>
      </form>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      <div role="status">{result && <Outcome {...result} />}</div>
    </section>
  );
}

function Outcome({ from, period, startCents, endCents }: Result) {
  const { transactions, earliest } = period;
  const { statementCents, transactionsCents, differenceCents } = checkStatement(
    startCents,
    endCents,
    transactions,
  );
  const total = formatMoney(transactionsCents, CURRENCY, true);
  const isIncomplete = earliest === null || earliest > from;
  return (
    <>
      {differenceCents === 0 ? (
        <p>
          <strong>It matches.</strong> The transactions here ({transactions.length}) add up to{' '}
          {total}, as they should.
        </p>
      ) : (
        <>
          <p>
            <strong>It's off by {formatMoney(Math.abs(differenceCents), CURRENCY)}.</strong> Going
            by the statement, the transactions should add up to{' '}
            {formatMoney(statementCents, CURRENCY, true)}. The ones here ({transactions.length}) add
            up to {total}.
          </p>
          <p>
            {isIncomplete
              ? `The app's transactions for this account ${earliest ? `start on ${formatDay(earliest)}` : "haven't arrived"}, so some of this period may be missing.`
              : 'Compare the list below with the statement. Look for one that is missing, repeated or near the first or last day.'}
          </p>
        </>
      )}
      {transactions.length > 0 && (
        <details open={differenceCents !== 0}>
          <summary>Transactions by the day they posted</summary>
          <table className="figures">
            <tbody>
              {transactions.map(({ id, postedDate, description, amountCents }) => (
                <tr key={id}>
                  <td>{formatDay(postedDate)}</td>
                  <td>{description}</td>
                  <td className="amount">{formatMoney(amountCents, CURRENCY, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </>
  );
}
