import { useEffect, useState } from 'react';
import type { Investments as Data, HoldingInfo, InvestmentAccount } from '../core/api.ts';
import type { SecurityType } from '../core/model.ts';
import { getInvestments, messageFor } from './client.ts';
import { Figure } from './Figure.tsx';
import {
  accountLabel,
  formatDay,
  formatMoney,
  formatNumber,
  formatPercent,
  formatPrice,
} from './format.ts';

const CURRENCY = 'USD';
/** Differences below this are only rounding. */
const ROUNDING_CENTS = 100;

const TYPES: Record<SecurityType, string> = {
  stock: 'Stocks',
  fund: 'Funds',
  bond: 'Bonds',
  cash: 'Cash',
  crypto: 'Crypto',
  option: 'Options',
  other: 'Other',
};

export function Investments({ version }: { version: string }) {
  const [data, setData] = useState<Data>();
  const [problem, setProblem] = useState<string>();

  // biome-ignore lint/correctness/useExhaustiveDependencies: new data must reload the holdings
  useEffect(() => {
    let current = true;
    getInvestments().then(
      (loaded) => {
        if (!current) return;
        setData(loaded);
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

  const accounts = data.accounts.map((account) => {
    const holdings = data.holdings.filter(({ accountId }) => accountId === account.id);
    return { account, holdings, unlisted: unlistedCents(account, holdings) };
  });
  const inDollars = accounts.filter(({ account }) => account.currency === CURRENCY);
  const total = inDollars.reduce((sum, { account }) => sum + (account.balanceCents ?? 0), 0);

  return (
    <>
      {data.holdings.length > 0 && <Allocation accounts={inDollars} />}
      <div className="sum">
        <h1>Investments</h1>
        {accounts.length > 0 && (
          <Figure name="Total" amount={formatMoney(total, CURRENCY)} isMain />
        )}
      </div>
      {accounts.length === 0 && (
        <p className="empty">None of your connected accounts are investment accounts.</p>
      )}
      <div className="stack">
        {accounts.map(({ account, holdings, unlisted }) => (
          <Account key={account.id} account={account} holdings={holdings} unlisted={unlisted} />
        ))}
      </div>
      {inDollars.length < accounts.length && (
        <p className="footnote">The totals leave out accounts that aren't in US dollars.</p>
      )}
    </>
  );
}

interface AccountHoldings {
  account: InvestmentAccount;
  holdings: HoldingInfo[];
  /** The part of the balance that the listed holdings don't explain. */
  unlisted: number;
}

function unlistedCents(account: InvestmentAccount, holdings: HoldingInfo[]): number {
  if (account.balanceCents === null) return 0;
  const listed = holdings
    .filter(({ currency }) => currency === account.currency)
    .reduce((sum, { valueCents }) => sum + (valueCents ?? 0), 0);
  const difference = account.balanceCents - listed;
  return Math.abs(difference) < ROUNDING_CENTS ? 0 : difference;
}

function Allocation({ accounts }: { accounts: AccountHoldings[] }) {
  const sums = new Map<string, number>();
  const add = (label: string, cents: number) => sums.set(label, (sums.get(label) ?? 0) + cents);
  for (const { holdings, unlisted } of accounts) {
    for (const { type, valueCents, currency } of holdings) {
      if (currency === CURRENCY) add(TYPES[type], valueCents ?? 0);
    }
    if (unlisted) add('Not itemized', unlisted);
  }
  const groups = [...sums].filter(([, cents]) => cents !== 0).sort(([, a], [, b]) => b - a);
  const total = groups.reduce((sum, [, cents]) => sum + cents, 0);
  return (
    <section className="board" aria-label="By type">
      <ul className="types">
        {groups.map(([label, cents]) => (
          <li key={label}>
            <span className="name">
              {label} {total > 0 && <small>{formatPercent(cents / total)}</small>}
            </span>
            <strong>{formatMoney(cents, CURRENCY)}</strong>
            <span className="share">
              <span
                className="bar income"
                style={{ width: `${(Math.max(cents, 0) / Math.max(total, 1)) * 100}%` }}
              />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Account({ account, holdings, unlisted }: AccountHoldings) {
  const note = describe(account, holdings.length);
  return (
    <section className="section">
      <div className="title leading">
        <h2>
          {accountLabel(account)} <small>{account.institution}</small>
        </h2>
        <strong className="amount">
          {account.balanceCents === null
            ? 'No balance'
            : formatMoney(account.balanceCents, account.currency)}
        </strong>
      </div>
      {note && <p>{note}</p>}
      {account.holdingsProblem === 'ADDITIONAL_CONSENT_REQUIRED' && (
        <a href="#accounts">Go to Accounts to allow it</a>
      )}
      {holdings.length > 0 && (
        <table className="figures holdings">
          <thead>
            <tr>
              <th>Holding</th>
              <th className="amount">Quantity</th>
              <th className="amount">Price</th>
              <th className="amount">Cost</th>
              <th className="amount">Value</th>
            </tr>
          </thead>
          <tbody>
            {holdings.map((holding) => (
              <tr key={holding.id}>
                <td>
                  {holding.name}
                  {holding.ticker && holding.ticker !== holding.name && (
                    <small> {holding.ticker}</small>
                  )}
                  {/* Only for narrow or zoomed windows, where these columns don't fit. */}
                  <small className="holding-details">
                    <span>Quantity {formatNumber(holding.quantity)}</span>{' '}
                    <span>Price {formatPrice(holding.price, holding.currency)}</span>{' '}
                    <span>
                      Cost{' '}
                      {holding.costCents === null
                        ? '–'
                        : formatMoney(holding.costCents, holding.currency)}
                    </span>
                  </small>
                </td>
                <td className="amount">{formatNumber(holding.quantity)}</td>
                <td className="amount">{formatPrice(holding.price, holding.currency)}</td>
                <td className="amount">
                  {holding.costCents === null
                    ? '–'
                    : formatMoney(holding.costCents, holding.currency)}
                </td>
                <td className="amount">
                  {holding.valueCents === null
                    ? '–'
                    : formatMoney(holding.valueCents, holding.currency)}
                </td>
              </tr>
            ))}
            {unlisted !== 0 && (
              <tr>
                <td colSpan={4}>Not itemized by the institution</td>
                <td className="amount">{formatMoney(unlisted, account.currency)}</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </section>
  );
}

function describe({ holdingsProblem, holdingsDate }: InvestmentAccount, count: number): string {
  const older = holdingsDate && count > 0 ? ` These are from ${formatDay(holdingsDate)}.` : '';
  switch (holdingsProblem) {
    case null:
      return holdingsDate && count === 0 ? 'The institution lists no holdings.' : '';
    case 'ADDITIONAL_CONSENT_REQUIRED':
      return `Your institution needs your permission to share holdings.${older}`;
    case 'PRODUCTS_NOT_SUPPORTED':
    case 'NO_INVESTMENT_ACCOUNTS':
      return `This institution doesn't share holdings, only the balance.${older}`;
    default:
      return `Holdings couldn't be read (${holdingsProblem}). The next sync tries again.${older}`;
  }
}
