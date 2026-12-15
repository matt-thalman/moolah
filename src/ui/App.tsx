import { type ReactNode, useCallback, useEffect, useState } from 'react';
import type { AppStatus } from '../core/api.ts';
import type { Category } from '../core/classify.ts';
import { Accounts } from './Accounts.tsx';
import { addressOf, useAddress } from './address.ts';
import { CashFlow } from './CashFlow.tsx';
import { getCategories, getStatus, SignedOutError } from './client.ts';
import { actionFor } from './connectionHealth.ts';
import { accountLabel } from './format.ts';
import { ImportFile } from './ImportFile.tsx';
import { Insights } from './Insights.tsx';
import { Investments } from './Investments.tsx';
import { NetWorth } from './NetWorth.tsx';
import { NetWorthItem } from './NetWorthItem.tsx';
import { ReviewTransfers } from './ReviewTransfers.tsx';
import { Settings } from './Settings.tsx';
import { Setup } from './Setup.tsx';
import { Transactions } from './Transactions.tsx';
import { isBusy, useConnections } from './useConnections.ts';

const SCREENS = {
  'cash-flow': 'Cash flow',
  'net-worth': 'Net worth',
  transactions: 'Transactions',
  investments: 'Investments',
  insights: 'Insights',
  accounts: 'Accounts',
  settings: 'Settings',
};

/**
 * Screens that are reached from another one instead of the menu. Their names end up in the browser's
 * history, which may be synced elsewhere, so they never include an account's name.
 */
const INNER_SCREENS = {
  review: 'Review transfers',
  item: 'Account or asset',
  import: 'Import a file',
};
/** The menu item that each of those belongs to. */
const PARENTS: Record<string, string> = {
  review: 'cash-flow',
  item: 'net-worth',
  import: 'accounts',
};
const TITLES: Record<string, string> = { ...SCREENS, ...INNER_SCREENS };
/** Screens that are useful before anything is connected. */
const ALWAYS_USEFUL = ['net-worth', 'item', 'accounts', 'settings'];

export function App() {
  const [status, setStatus] = useState<AppStatus>();
  const [problem, setProblem] = useState<'signed-out' | 'unreachable'>();
  const [address, changeAddress] = useAddress();
  const [categories, setCategories] = useState<Category[]>();

  const refresh = useCallback(async () => {
    try {
      setStatus(await getStatus());
      setProblem(undefined);
    } catch (error) {
      setProblem(error instanceof SignedOutError ? 'signed-out' : 'unreachable');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const ready = !problem && status?.recoveryKeySaved === true;
  const { connections, refresh: refreshConnections } = useConnections(ready);

  const refreshCategories = useCallback(async () => setCategories(await getCategories()), []);
  useEffect(() => {
    if (ready) refreshCategories().catch(() => setProblem('unreachable'));
  }, [ready, refreshCategories]);

  const refreshAccounts = async () => {
    await Promise.all([refresh(), refreshConnections()]);
  };

  const { query, search, visit, cashFlowQuery } = address;
  const screen = Object.hasOwn(TITLES, address.screen) ? address.screen : 'cash-flow';
  const needAction = (connections ?? []).filter((connection) => actionFor(connection));
  const accounts = (connections ?? []).flatMap((connection) =>
    connection.accounts.map(({ id, ...account }) => ({
      id,
      name: `${connection.institution} · ${accountLabel(account)}`,
    })),
  );
  const accountNames = new Map(accounts.map(({ id, name }) => [id, name]));
  const categoryNames = new Map(categories?.map(({ id, name }) => [id, name]));
  // Changes after every sync, so that new data appears without a reload.
  const version = (connections ?? []).map(({ lastSyncedAt }) => lastSyncedAt).join();
  const isEmpty = connections?.length === 0;

  const title = ready ? TITLES[screen] : undefined;
  useEffect(() => {
    document.title = title ? `${title} · Finance Tracker` : 'Finance Tracker';
  }, [title]);

  return (
    <>
      <header className="top">
        <strong className="brand">Finance Tracker</strong>
        {ready && (
          <nav>
            {Object.entries(SCREENS).map(([name, label]) => (
              <a
                key={name}
                data-label={label}
                // Returns to the month that was being looked at.
                href={addressOf(name, name === 'cash-flow' ? cashFlowQuery : '')}
                aria-current={name === screen ? 'page' : PARENTS[screen] === name || undefined}
              >
                {label}
              </a>
            ))}
          </nav>
        )}
        {status?.mode === 'development' && <span className="badge">Test data</span>}
        {status?.mode === 'demo' && <span className="badge">Demo · made-up data</span>}
        {ready && needAction.length > 0 && screen !== 'accounts' && (
          <p className="attention">
            <strong>Needs attention:</strong>{' '}
            {needAction.map(({ institution }) => institution).join(', ')}.{' '}
            <a href="#accounts">See what to do in Accounts</a>
          </p>
        )}
      </header>
      <main tabIndex={-1} aria-label={title}>
        {problem === 'signed-out' && (
          <Message title="Open the app from the terminal">
            This window isn't signed in. Use the link shown in the terminal where Finance Tracker is
            running.
          </Message>
        )}
        {problem === 'unreachable' && (
          <Message title="Finance Tracker isn't responding">
            Check that it's still running in the terminal, then reload this page.
          </Message>
        )}
        {!problem && status && !status.recoveryKeySaved && <Setup onDone={refresh} />}
        {ready && status && connections && categories && (
          <>
            {isEmpty && !ALWAYS_USEFUL.includes(screen) && <NoAccounts />}
            {screen === 'cash-flow' && !isEmpty && (
              <CashFlow
                query={query}
                onQueryChange={changeAddress}
                categoryNames={categoryNames}
                version={version}
              />
            )}
            {screen === 'net-worth' && <NetWorth version={version} />}
            {screen === 'item' && (
              <NetWorthItem
                key={query}
                id={new URLSearchParams(query).get('id') ?? ''}
                version={version}
              />
            )}
            {screen === 'import' && !isEmpty && (
              <ImportFile
                key={query}
                connections={connections}
                accountNames={accountNames}
                accountId={Number(new URLSearchParams(query).get('account')) || undefined}
                onChange={refreshAccounts}
              />
            )}
            {screen === 'investments' && !isEmpty && <Investments version={version} />}
            {screen === 'insights' && !isEmpty && (
              <Insights categories={categories} version={version} query={query} />
            )}
            {screen === 'review' && !isEmpty && (
              <ReviewTransfers
                cashFlowQuery={cashFlowQuery}
                categories={categories}
                accountNames={accountNames}
                version={version}
              />
            )}
            {screen === 'transactions' && !isEmpty && (
              <Transactions
                key={visit}
                query={query}
                search={search}
                onQueryChange={changeAddress}
                cashFlowQuery={cashFlowQuery}
                accountNames={accountNames}
                categories={categories}
                busy={connections.some(isBusy)}
                version={version}
              />
            )}
            {screen === 'accounts' && (
              <Accounts status={status} connections={connections} onChange={refreshAccounts} />
            )}
            {screen === 'settings' && (
              <Settings
                status={status}
                categories={categories}
                onChange={refresh}
                onCategoriesChange={refreshCategories}
              />
            )}
          </>
        )}
      </main>
    </>
  );
}

function NoAccounts() {
  return (
    <section className="section narrow">
      <h1>Nothing to show yet</h1>
      <p>Connect an account to see your cash flow, investments and transactions.</p>
      <a className="button primary" href="#accounts">
        Go to Accounts
      </a>
    </section>
  );
}

function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="section narrow" role="alert">
      <h1>{title}</h1>
      <p>{children}</p>
    </section>
  );
}
