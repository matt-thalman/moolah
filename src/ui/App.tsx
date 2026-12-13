import { type ReactNode, useCallback, useEffect, useState } from 'react';
import type { AppStatus } from '../core/api.ts';
import type { Category } from '../core/classify.ts';
import { Accounts } from './Accounts.tsx';
import { CashFlow } from './CashFlow.tsx';
import { getCategories, getStatus, SignedOutError } from './client.ts';
import { actionFor } from './connectionHealth.ts';
import { accountLabel } from './format.ts';
import { ImportFile } from './ImportFile.tsx';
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
  investments: 'Investments',
  transactions: 'Transactions',
  accounts: 'Accounts',
  settings: 'Settings',
};

/** Screens that are reached from another one instead of the menu. */
const INNER_SCREENS = ['review', 'item', 'import'];
/** Screens that are useful before anything is connected. */
const ALWAYS_USEFUL = ['net-worth', 'item', 'accounts', 'settings'];

/** An address such as `#transactions?flow=income` names a screen and what to show on it. */
function currentLocation(): { screen: string; query: string } {
  const [name = '', query = ''] = window.location.hash.slice(1).split('?');
  const known = Object.hasOwn(SCREENS, name) || INNER_SCREENS.includes(name);
  return { screen: known ? name : 'cash-flow', query };
}

export function App() {
  const [status, setStatus] = useState<AppStatus>();
  const [problem, setProblem] = useState<'signed-out' | 'unreachable'>();
  const [location, setLocation] = useState(currentLocation);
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
    const onNavigate = () => {
      setLocation(currentLocation());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onNavigate);
    return () => window.removeEventListener('hashchange', onNavigate);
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

  const { screen, query } = location;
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

  return (
    <>
      <header className="top">
        <img src="/icon.svg" alt="" width="28" height="28" />
        <strong className="brand">Finance Tracker</strong>
        {ready && (
          <nav>
            {Object.entries(SCREENS).map(([name, label]) => (
              <a key={name} href={`#${name}`} aria-current={name === screen ? 'page' : undefined}>
                {label}
              </a>
            ))}
          </nav>
        )}
        {status?.mode === 'development' && <span className="badge">Test data</span>}
        {status?.mode === 'demo' && <span className="badge">Demo · made-up data</span>}
      </header>
      <main>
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
            {needAction.length > 0 && screen !== 'accounts' && (
              <p className="warning">
                Needs attention: {needAction.map(({ institution }) => institution).join(', ')}.{' '}
                <a href="#accounts">See what to do in Accounts</a>
              </p>
            )}
            {isEmpty && !ALWAYS_USEFUL.includes(screen) && <NoAccounts />}
            {screen === 'cash-flow' && !isEmpty && (
              <CashFlow categoryNames={categoryNames} version={version} />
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
            {screen === 'review' && !isEmpty && (
              <ReviewTransfers
                categories={categories}
                accountNames={accountNames}
                version={version}
              />
            )}
            {screen === 'transactions' && !isEmpty && (
              <Transactions
                key={query}
                query={query}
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
    <section className="card narrow">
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
    <section className="card narrow" role="alert">
      <h1>{title}</h1>
      <p>{children}</p>
    </section>
  );
}
