import { type ReactNode, useCallback, useEffect, useState } from 'react';
import type { ConnectionInfo, ImportInfo, ImportPreview, ImportRow } from '../core/api.ts';
import { type Columns, canRead } from '../core/importFile.ts';
import { getImports, importFile, messageFor, previewImport, undoImport } from './client.ts';
import { useQuestion } from './focus.ts';
import { accountLabel, formatDateTime, formatDay, formatMoney } from './format.ts';

const MOST_BYTES = 5 * 1024 * 1024;
const MOST_LINES_LISTED = 10;

const COLUMN_LABELS = {
  date: 'Date',
  description: 'Description',
  amount: 'Amount',
  moneyOut: 'Money out',
  moneyIn: 'Money in',
};

interface Props {
  connections: ConnectionInfo[];
  accountNames: Map<number, string>;
  /** The account to start with, if the user came from one. */
  accountId: number | undefined;
  onChange: () => Promise<void>;
}

interface ChosenFile {
  name: string;
  text: string;
}

/** Accounts whose transactions count toward cash flow, which is what banks' files hold. */
export function importableAccounts(connections: ConnectionInfo[]) {
  return connections
    .flatMap(({ accounts }) => accounts)
    .filter(({ type }) => type === 'cash' || type === 'credit');
}

export function ImportFile({ connections, accountNames, accountId, onChange }: Props) {
  const accounts = importableAccounts(connections);
  const [chosenId, setChosenId] = useState(
    accountId ?? (accounts.length === 1 ? accounts[0]?.id : undefined),
  );
  const [file, setFile] = useState<ChosenFile>();
  const [columns, setColumns] = useState<Columns>();
  const [reversed, setReversed] = useState<boolean>();
  const [preview, setPreview] = useState<ImportPreview>();
  const [lines, setLines] = useState<ReadonlySet<number>>(new Set());
  const [imports, setImports] = useState<ImportInfo[]>([]);
  const [problem, setProblem] = useState<string>();
  const [done, setDone] = useState<string>();
  const [working, setWorking] = useState(false);
  const account = accounts.find(({ id }) => id === chosenId);
  const isReadable = !columns || canRead(columns);

  const refreshImports = useCallback(async () => setImports(await getImports()), []);
  useEffect(() => {
    refreshImports().catch((error) => setProblem(messageFor(error)));
  }, [refreshImports]);

  useEffect(() => {
    if (chosenId === undefined || !file || (columns && !canRead(columns))) return;
    let current = true;
    previewImport(chosenId, file.text, { columns, reversed }).then(
      (loaded) => {
        if (!current) return;
        setPreview(loaded);
        setLines(linesWith(loaded.rows, 'new'));
        setProblem(undefined);
      },
      (error) => {
        if (current) setProblem(messageFor(error));
      },
    );
    return () => {
      current = false;
    };
  }, [chosenId, file, columns, reversed]);

  function clearFile() {
    setFile(undefined);
    setPreview(undefined);
    setColumns(undefined);
    setReversed(undefined);
  }

  async function choose(chosen: File | undefined) {
    clearFile();
    setDone(undefined);
    setProblem(undefined);
    if (!chosen) return;
    if (chosen.size > MOST_BYTES) {
      setProblem('That file is larger than 5 MB. Download a shorter period and import each part.');
      return;
    }
    setFile({ name: chosen.name, text: decode(await chosen.arrayBuffer()) });
  }

  async function attempt(work: () => Promise<string>) {
    setWorking(true);
    setProblem(undefined);
    setDone(undefined);
    try {
      setDone(await work());
      await Promise.all([refreshImports(), onChange()]);
    } catch (error) {
      setProblem(messageFor(error));
    } finally {
      setWorking(false);
    }
  }

  const add = () =>
    attempt(async () => {
      if (chosenId === undefined || !file || !preview) return '';
      const reading = { columns: preview.csv?.columns, reversed: preview.reversed };
      const added = await importFile(chosenId, { ...file, lines: [...lines] }, reading);
      clearFile();
      return `Added ${count(added)} to ${accountNames.get(chosenId)}.`;
    });

  const undo = (info: ImportInfo) =>
    attempt(async () => {
      await undoImport(info.id);
      clearFile();
      return `Removed ${count(info.count)} that came from ${info.fileName}.`;
    });

  return (
    <>
      <div className="heading">
        <div>
          <h1>Import a file</h1>
          <p>Add older transactions that your bank's connection didn't include.</p>
          <p>
            <a href="#accounts">Back to Accounts</a>
          </p>
        </div>
      </div>
      {problem && (
        <p className="warning" role="alert">
          {problem}
        </p>
      )}
      <div role="status">
        {done && (
          <p className="notice">
            <span>{done}</span>
            <a href="#transactions">See transactions</a>
          </p>
        )}
      </div>

      <section className="section">
        <div className="filters">
          <label className="grow">
            Account
            <select
              value={chosenId ?? ''}
              onChange={(event) => {
                setChosenId(event.target.value ? Number(event.target.value) : undefined);
                setPreview(undefined);
                setReversed(undefined);
              }}
            >
              <option value="">Choose an account</option>
              {accounts.map(({ id }) => (
                <option key={id} value={id}>
                  {accountNames.get(id)}
                </option>
              ))}
            </select>
          </label>
          {file ? (
            <button type="button" onClick={() => void choose(undefined)}>
              Choose another file
            </button>
          ) : (
            <label className="grow">
              CSV, OFX or QFX file from your bank
              <input
                type="file"
                accept=".csv,.ofx,.qfx,.txt"
                onChange={(event) => void choose(event.target.files?.[0])}
              />
            </label>
          )}
        </div>
        {file ? (
          <h2>{file.name}</h2>
        ) : (
          <p>
            Nothing is added until you've seen what's in the file. The file stays on this computer.
          </p>
        )}
        {preview && account && (
          <>
            {preview.accountEnding && account.mask && preview.accountEnding !== account.mask && (
              <p className="warning" role="alert">
                This file is for an account ending in {preview.accountEnding}, but you chose{' '}
                {accountLabel(account)}.
              </p>
            )}
            {preview.csv && (
              <ColumnChoices
                names={preview.csv.names}
                columns={columns ?? preview.csv.columns}
                isChosen={columns !== undefined}
                onChange={setColumns}
              />
            )}
            {isReadable && (
              <Rows
                preview={preview}
                currency={account.currency}
                lines={lines}
                onLinesChange={setLines}
              />
            )}
            {isReadable && preview.rows.length > 0 && (
              <div className="actions">
                <button
                  type="button"
                  className="primary"
                  disabled={working || lines.size === 0}
                  onClick={add}
                >
                  Add {count(lines.size)}
                </button>
                <button type="button" onClick={() => setReversed(!preview.reversed)}>
                  Swap money in and out
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {imports.length > 0 && (
        <section className="section">
          <h2>Files you've imported</h2>
          <ul className="lines">
            {imports.map((info) => (
              <PastImport
                key={info.id}
                info={info}
                account={accountNames.get(info.accountId)}
                disabled={working}
                onUndo={() => undo(info)}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

interface ColumnChoicesProps {
  names: string[];
  columns: Columns;
  /** Whether the user has changed them, so that the list stays open while they do. */
  isChosen: boolean;
  onChange: (columns: Columns) => void;
}

function ColumnChoices({ names, columns, isChosen, onChange }: ColumnChoicesProps) {
  return (
    <details open={isChosen || !canRead(columns) || columns.description === null}>
      <summary>Which column is which</summary>
      <div className="filters spaced">
        {Object.entries(COLUMN_LABELS).map(([key, label]) => (
          <label key={key} className="grow">
            {label}
            <select
              value={columns[key as keyof Columns] ?? ''}
              onChange={(event) =>
                onChange({
                  ...columns,
                  [key]: event.target.value === '' ? null : Number(event.target.value),
                })
              }
            >
              <option value="">None</option>
              {names.map((name, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a column is its position
                <option key={index} value={index}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <p>Choose a date, and either an amount or the columns for money out and money in.</p>
    </details>
  );
}

interface RowsProps {
  preview: ImportPreview;
  currency: string;
  lines: ReadonlySet<number>;
  onLinesChange: (lines: ReadonlySet<number>) => void;
}

function Rows({ preview, currency, lines, onLinesChange }: RowsProps) {
  const { rows, unreadable, connectedSince } = preview;
  const having = (status: ImportRow['status']) => rows.filter((row) => row.status === status);
  const days = rows.map(({ postedDate }) => postedDate).sort();
  const [first, last] = [days[0], days.at(-1)];
  const table = (shown: ImportRow[]) => (
    <RowTable rows={shown} currency={currency} lines={lines} onLinesChange={onLinesChange} />
  );
  const [fresh, covered, here] = [having('new'), having('covered'), having('here')];
  return (
    <>
      {first && last && (
        <p>
          This file has {count(rows.length)}, from {formatDay(first)} to {formatDay(last)}.
          {connectedSince && ` Your bank's connection goes back to ${formatDay(connectedSince)}.`}
        </p>
      )}
      {unreadable.length > 0 && (
        <p>
          Left out, because no date and amount could be read:{' '}
          {unreadable.length === 1 ? 'line' : 'lines'}{' '}
          {unreadable.slice(0, MOST_LINES_LISTED).join(', ')}
          {unreadable.length > MOST_LINES_LISTED &&
            ` and ${unreadable.length - MOST_LINES_LISTED} more`}
          .
        </p>
      )}
      {fresh.length > 0 && (
        <Group title={`New (${fresh.length})`} open>
          {table(fresh)}
        </Group>
      )}
      {covered.length > 0 && (
        <Group title={`Not in your bank's connection (${covered.length})`} open>
          <p>
            These are from days the connection covers, but it doesn't have them. They may be
            pending, or have a different amount there. Select any that are really missing.
          </p>
          {table(covered)}
        </Group>
      )}
      {here.length > 0 && (
        <Group title={`Already here (${here.length})`}>
          <p>
            These have the same amount as a transaction from about the same day, so they won't be
            added again. Select one if it's really a different transaction.
          </p>
          {table(here)}
        </Group>
      )}
    </>
  );
}

function Group({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details className="import-group" open={open}>
      <summary>{title}</summary>
      {children}
    </details>
  );
}

function RowTable({
  rows,
  currency,
  lines,
  onLinesChange,
}: Omit<RowsProps, 'preview'> & { rows: ImportRow[] }) {
  const isAll = rows.every(({ line }) => lines.has(line));
  const set = (changed: ImportRow[], isChosen: boolean) => {
    const next = new Set(lines);
    for (const { line } of changed) {
      if (isChosen) next.add(line);
      else next.delete(line);
    }
    onLinesChange(next);
  };
  return (
    <div className="scroll">
      <table className="figures">
        <thead>
          <tr>
            <th>
              <input
                type="checkbox"
                aria-label="All of these"
                checked={isAll}
                onChange={() => set(rows, !isAll)}
              />
            </th>
            <th>Date</th>
            <th>Description</th>
            <th className="amount">Amount</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.line}>
              <td>
                <input
                  type="checkbox"
                  aria-label={`${row.description}, ${formatDay(row.postedDate)}`}
                  checked={lines.has(row.line)}
                  onChange={(event) => set([row], event.target.checked)}
                />
              </td>
              <td className="date">{formatDay(row.authorizedDate ?? row.postedDate)}</td>
              <td className="description">
                {row.description}
                {row.match && (
                  <small>
                    Here as {row.match.description}, {formatDay(row.match.date)}
                  </small>
                )}
              </td>
              <td className={row.amountCents > 0 ? 'amount in' : 'amount'}>
                {formatMoney(row.amountCents, currency, true)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface PastImportProps {
  info: ImportInfo;
  account: string | undefined;
  disabled: boolean;
  onUndo: () => void;
}

function PastImport({ info, account, disabled, onUndo }: PastImportProps) {
  const { isAsking, button, question, ask, cancel, finish } = useQuestion<HTMLElement>();
  return (
    <li>
      <span>
        {info.fileName}
        <small>
          {account} · {count(info.count)}, {formatDay(info.from)} to {formatDay(info.to)} · imported{' '}
          {formatDateTime(info.importedAt)}
        </small>
        {isAsking && (
          <small ref={question} tabIndex={-1}>
            This removes those transactions and any categories you chose for them.
          </small>
        )}
      </span>
      {isAsking ? (
        <span className="actions">
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              finish();
              onUndo();
            }}
          >
            Remove them
          </button>
          <button type="button" onClick={cancel}>
            Keep them
          </button>
        </span>
      ) : (
        <button type="button" ref={button} disabled={disabled} onClick={ask}>
          Undo
        </button>
      )}
    </li>
  );
}

function linesWith(rows: ImportRow[], status: ImportRow['status']): Set<number> {
  return new Set(rows.filter((row) => row.status === status).map(({ line }) => line));
}

function count(transactions: number): string {
  return transactions === 1 ? '1 transaction' : `${transactions.toLocaleString()} transactions`;
}

/** Older bank files use Windows' own encoding instead of UTF-8. */
function decode(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}
