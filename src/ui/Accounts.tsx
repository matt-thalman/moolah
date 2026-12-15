import { useState } from 'react';
import {
  type AccountInfo,
  type AppStatus,
  type ConnectionInfo,
  TRIAL_CONNECTIONS,
} from '../core/api.ts';
import { AmountRow } from './AmountRow.tsx';
import {
  addConnection,
  combineAccounts,
  createLinkToken,
  downloadAgain,
  messageFor,
  removeConnection,
  syncConnection,
} from './client.ts';
import { actionFor, describeConnection } from './connectionHealth.ts';
import { announce, useQuestion } from './focus.ts';
import { accountLabel, capitalize, formatMoney } from './format.ts';
import { importableAccounts } from './ImportFile.tsx';
import { openPlaidLink } from './plaidLink.ts';

interface Props {
  status: AppStatus;
  connections: ConnectionInfo[];
  onChange: () => Promise<void>;
}

export function Accounts({ status, connections, onChange }: Props) {
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [downloaded, setDownloaded] = useState<string>();
  const isReal = status.mode === 'real';
  const isDemo = status.mode === 'demo';

  async function attempt(work: () => Promise<void>, done?: string) {
    setWorking(true);
    setProblem(undefined);
    setDownloaded(undefined);
    try {
      await work();
      if (done) announce(done);
    } catch (error) {
      setProblem(messageFor(error));
    } finally {
      await onChange();
      setWorking(false);
    }
  }

  const add = () =>
    attempt(async () => {
      const linked = await openPlaidLink(await createLinkToken());
      if (linked) await addConnection(linked);
    });

  const signInAgain = (id: number, chooseAccounts = false) =>
    attempt(async () => {
      if (await openPlaidLink(await createLinkToken(id, chooseAccounts))) await syncConnection(id);
    });

  const download = ({ id, institution }: ConnectionInfo) =>
    attempt(async () => {
      const { received, added } = await downloadAgain(id);
      const found = added === 0 ? 'None were missing here.' : `${added} of them were missing here.`;
      setDownloaded(`Plaid has ${received} transactions for ${institution}. ${found}`);
    });

  return (
    <>
      <div className="heading">
        <h1>Accounts</h1>
        <div className="actions">
          {importableAccounts(connections).length > 0 && (
            <a className="button" href="#import">
              Import a file
            </a>
          )}
          {status.plaid === 'ready' && (
            <button type="button" className="primary" disabled={working} onClick={add}>
              Add account
            </button>
          )}
        </div>
      </div>

      {problem && (
        <p className="warning" role="alert">
          {problem}
        </p>
      )}

      <p className="connections-used" role="status">
        {downloaded}
      </p>

      {isDemo && (
        <p className="connections-used">
          These accounts are made up, and this demo can't connect to a bank. Changes you make are
          gone when you stop it.
        </p>
      )}

      {status.plaid === 'needs-keys' && !isDemo && (
        <section className="section narrow">
          <h2>Add your Plaid keys first</h2>
          <p>Finance Tracker uses your own Plaid account to download transactions.</p>
          <a className="button primary" href="#settings">
            Go to Settings
          </a>
        </section>
      )}

      {status.plaid === 'ready' && isReal && <ConnectionsUsed used={status.connectionsUsed} />}

      {status.plaid === 'ready' && connections.length === 0 && (
        <section className="section narrow">
          {isReal ? (
            <>
              <h2>Connect your first account</h2>
              <p>
                Start with one account you know well. In Plaid's window, select every account you
                want from that bank, because they share one connection.
              </p>
              <p>
                Once its transactions arrive, open the account and check it against a statement
                before you connect the rest.
              </p>
            </>
          ) : (
            <>
              <h2>Connect a test bank</h2>
              <p>
                Select <strong>Add account</strong>. In Plaid's window, choose{' '}
                <strong>First Platypus Bank</strong>, then sign in as{' '}
                <code>user_transactions_dynamic</code> with any password.
              </p>
            </>
          )}
        </section>
      )}

      <div className="split">
        {connections.map((connection) => (
          <Connection
            key={connection.id}
            connection={connection}
            isReal={isReal}
            isDemo={isDemo}
            disabled={working || status.plaid !== 'ready'}
            onSync={() => attempt(() => syncConnection(connection.id))}
            onSignIn={() => signInAgain(connection.id)}
            onDownload={() => download(connection)}
            onChooseAccounts={() => signInAgain(connection.id, true)}
            onRemove={(keepHistory) =>
              attempt(
                () => removeConnection(connection.id, keepHistory),
                keepHistory ? 'Disconnected. Its history is kept.' : 'Its history is deleted.',
              )
            }
            connected={connections.filter(({ disconnectedAt }) => disconnectedAt === null)}
            onCombine={(id, intoId) =>
              attempt(() => combineAccounts(id, intoId), 'The accounts are combined.')
            }
          />
        ))}
      </div>
    </>
  );
}

/** Such as "Credit card" or "IRA". */
function describeType({ subtype, type }: AccountInfo): string {
  return capitalize(subtype ?? type).replace(/\b(ira|hsa|cd)\b/gi, (name) => name.toUpperCase());
}

function ConnectionsUsed({ used }: { used: number }) {
  return (
    <p className="connections-used">
      {used >= TRIAL_CONNECTIONS
        ? `All ${TRIAL_CONNECTIONS} connections on Plaid's free Trial plan are used, so it won't accept another bank.`
        : `${used} of the ${TRIAL_CONNECTIONS} connections on Plaid's free Trial plan are used. Each sign-in you add uses one for good, even if you disconnect it later.`}
    </p>
  );
}

interface ConnectionProps {
  connection: ConnectionInfo;
  isReal: boolean;
  isDemo: boolean;
  disabled: boolean;
  onSync: () => void;
  onSignIn: () => void;
  onDownload: () => void;
  onChooseAccounts: () => void;
  onRemove: (keepHistory: boolean) => void;
  connected: ConnectionInfo[];
  onCombine: (id: number, intoId: number) => void;
}

function Connection({
  connection,
  isReal,
  isDemo,
  disabled,
  onSync,
  onSignIn,
  onDownload,
  onChooseAccounts,
  onRemove,
  connected,
  onCombine,
}: ConnectionProps) {
  const action = actionFor(connection);
  const isConnected = connection.disconnectedAt === null;
  const needsConsent = connection.holdingsProblem === 'ADDITIONAL_CONSENT_REQUIRED';
  return (
    <section className="section">
      <div className="title">
        <h2>{connection.institution}</h2>
        {action === 'sign-in' && (
          <button type="button" className="primary" disabled={disabled} onClick={onSignIn}>
            Sign in again
          </button>
        )}
        {isConnected && !action && !isDemo && (
          <button type="button" disabled={disabled || connection.syncing} onClick={onSync}>
            {connection.syncing ? 'Syncing…' : 'Sync now'}
          </button>
        )}
      </div>
      <p className={action || connection.problem ? 'problem' : undefined}>
        {describeConnection(connection)}
      </p>
      {isConnected && needsConsent && !action && (
        <div className="line">
          <p>Your institution needs your permission to share what your investments hold.</p>
          <button type="button" disabled={disabled} onClick={onSignIn}>
            Allow holdings
          </button>
        </div>
      )}
      <ul className="rows">
        {connection.accounts.map((account) => (
          <AmountRow
            key={account.id}
            amount={
              account.balanceCents === null
                ? 'No balance'
                : formatMoney(account.balanceCents, account.currency)
            }
            name={accountLabel(account)}
            details={describeType(account)}
            href={`#item?id=account-${account.id}`}
          />
        ))}
      </ul>
      {!isConnected && (
        <Continue
          accounts={connection.accounts}
          connected={connected}
          disabled={disabled}
          onCombine={onCombine}
        />
      )}
      {!isDemo && (
        <details className="manage">
          <summary>Manage</summary>
          {isConnected && action !== 'replace' && (
            <div>
              <p>
                Add an account from this bank, or stop sharing one. This doesn't use another
                connection.
              </p>
              <button type="button" disabled={disabled} onClick={onChooseAccounts}>
                Choose accounts
              </button>
            </div>
          )}
          {isConnected && !action && (
            <div>
              <p>
                If transactions seem to be missing, download everything Plaid has and compare. Your
                categories are kept.
              </p>
              <button type="button" disabled={disabled || connection.syncing} onClick={onDownload}>
                Download everything again
              </button>
            </div>
          )}
          <Remove
            connection={connection}
            isReal={isReal}
            disabled={disabled || connection.syncing}
            onRemove={onRemove}
          />
        </details>
      )}
    </section>
  );
}

interface ContinueProps {
  accounts: AccountInfo[];
  connected: ConnectionInfo[];
  disabled: boolean;
  onCombine: (id: number, intoId: number) => void;
}

/** Offers to join an old account with the one that replaces it, if there is one it could be. */
function Continue({ accounts, connected, disabled, onCombine }: ContinueProps) {
  const [oldId, setOldId] = useState('');
  const [newId, setNewId] = useState('');
  const { isAsking, button, question, ask, cancel, finish } = useQuestion();
  const candidatesFor = (old: AccountInfo) =>
    connected.flatMap(({ institution, accounts: current }) =>
      current
        .filter(({ type, currency }) => type === old.type && currency === old.currency)
        .map((account) => ({ id: account.id, name: `${institution} · ${accountLabel(account)}` })),
    );
  const replaceable = accounts.filter((account) => candidatesFor(account).length > 0);
  if (replaceable.length === 0) return null;
  const old = replaceable.find(({ id }) => String(id) === oldId);
  const candidates = old ? candidatesFor(old) : [];
  const replacement = candidates.find(({ id }) => String(id) === newId);
  return (
    <details className="manage">
      <summary>Connected again under another name?</summary>
      <div>
        <p>
          Combine the old account with the new one, so that its history continues and nothing is
          counted twice.
        </p>
      </div>
      <div className="filters">
        <label className="grow">
          Old account
          <select
            value={oldId}
            disabled={isAsking}
            onChange={(event) => {
              setOldId(event.target.value);
              setNewId('');
            }}
          >
            <option value="">Choose an account</option>
            {replaceable.map((account) => (
              <option key={account.id} value={account.id}>
                {accountLabel(account)}
              </option>
            ))}
          </select>
        </label>
        <label className="grow">
          Is now
          <select
            value={newId}
            disabled={!old || isAsking}
            onChange={(event) => setNewId(event.target.value)}
          >
            <option value="">Choose an account</option>
            {candidates.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {!isAsking && (
          <button
            type="button"
            ref={button}
            disabled={disabled || !old || !replacement}
            onClick={ask}
          >
            Combine
          </button>
        )}
      </div>
      {isAsking && old && replacement && (
        <div>
          <p ref={question} tabIndex={-1}>
            <strong>
              Combine {accountLabel(old)} into {replacement.name}?
            </strong>{' '}
            This can't be undone.
          </p>
          <div className="actions">
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                finish();
                onCombine(old.id, replacement.id);
              }}
            >
              Combine them
            </button>
            <button type="button" onClick={cancel}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </details>
  );
}

interface RemoveProps {
  connection: ConnectionInfo;
  isReal: boolean;
  disabled: boolean;
  onRemove: (keepHistory: boolean) => void;
}

function Remove({ connection, isReal, disabled, onRemove }: RemoveProps) {
  const { isAsking, button, question, ask, cancel, finish } = useQuestion();
  const isConnected = connection.disconnectedAt === null;
  const label = isConnected ? 'Disconnect' : 'Delete history';
  const remove = (keepHistory: boolean) => {
    // Otherwise this would go straight on to asking about the history that was just kept.
    finish();
    onRemove(keepHistory);
  };
  if (!isAsking) {
    return (
      <div>
        <p>
          {isConnected
            ? 'Stop downloading from this bank.'
            : 'Remove these accounts and their transactions from the app.'}
        </p>
        <button type="button" ref={button} disabled={disabled} onClick={ask}>
          {label}
        </button>
      </div>
    );
  }
  return (
    <div>
      {isConnected ? (
        <p ref={question} tabIndex={-1}>
          <strong>Disconnect {connection.institution}?</strong> This can't be undone.
          {isReal && " You won't get this Plaid connection back, so reconnecting uses another one."}{' '}
          If you keep the history, it continues when you connect the same account again. Its last
          balances still count in net worth until then.
        </p>
      ) : (
        <p ref={question} tabIndex={-1}>
          <strong>Delete the history of {connection.institution}?</strong> Its transactions,
          balances and the categories you chose for them are removed.
        </p>
      )}
      <div className="actions">
        {isConnected && (
          <button type="button" disabled={disabled} onClick={() => remove(true)}>
            Disconnect, keep history
          </button>
        )}
        <button type="button" disabled={disabled} onClick={() => remove(false)}>
          {isConnected ? 'Disconnect, delete history' : 'Delete history'}
        </button>
        <button type="button" onClick={cancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
