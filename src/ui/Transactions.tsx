import { useCallback, useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  type SortOrder,
  TRANSACTION_SORTS,
  type TransactionInfo,
  type TransactionPage,
  type TransactionSort,
} from '../core/api.ts';
import type { Category } from '../core/classify.ts';
import { backToCashFlow, type ChangeAddress, wholeMonth } from './address.ts';
import { CategoryOptions, CategoryPicker } from './CategoryPicker.tsx';
import { decideTransfer, getTransactions, messageFor, setCategory, undo } from './client.ts';
import { Totals } from './Figure.tsx';
import { replaceLostFocus } from './focus.ts';
import { formatDay, formatMoney } from './format.ts';
import {
  addOfferedRule,
  nameOf,
  type Offer,
  type Result,
  ResultBar,
  resultOfChoice,
} from './ResultBar.tsx';

/** Waits for a pause in typing before searching. */
const TYPING_PAUSE_MS = 200;
/** `ids` shows only the transactions behind a result in Insights. */
const NO_FILTERS = { search: '', accountId: '', category: '', flow: '', from: '', to: '', ids: '' };
type Filters = typeof NO_FILTERS;
interface Sorting {
  sort: TransactionSort;
  order: SortOrder;
}
const NEWEST_FIRST: Sorting = { sort: 'date', order: 'desc' };
const PICKERS = '.transactions .category-picker';

interface Props {
  /** The filters and order, such as `flow=income&from=2026-01-01&sort=amount&order=asc`. */
  query: string;
  search: string;
  onQueryChange: ChangeAddress;
  cashFlowQuery: string;
  accountNames: Map<number, string>;
  categories: Category[];
  /** Whether more transactions are expected shortly. */
  busy: boolean;
  version: string;
}

export function Transactions(props: Props) {
  const { query, search, onQueryChange, cashFlowQuery } = props;
  const { accountNames, categories, busy, version } = props;
  const filters = useMemo(() => readFilters(query, search), [query, search]);
  const sorting = useMemo(() => readSorting(query), [query]);
  const [page, setPage] = useState<TransactionPage>();
  const [problem, setProblem] = useState<string>();
  const [result, setResult] = useState<Result>();
  const filtered = Object.values(filters).some(Boolean);

  // biome-ignore lint/correctness/useExhaustiveDependencies: new data must reload the list
  useEffect(() => {
    let current = true;
    const load = async () => {
      try {
        const loaded = await getTransactions(toQuery(filters, sorting));
        if (!current) return;
        setPage(loaded);
        setProblem(undefined);
      } catch (error) {
        if (current) setProblem(messageFor(error));
      }
    };
    const timer = setTimeout(load, page ? TYPING_PAUSE_MS : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [filters, sorting, version]);

  /** Adds the next page, or reads everything on screen again after a change. */
  const load = useCallback(
    async (from: TransactionPage | undefined, count: number) => {
      let loaded = from;
      do {
        const next = toQuery(filters, sorting);
        next.set('offset', String(loaded?.transactions.length ?? 0));
        const result = await getTransactions(next);
        loaded = {
          ...result,
          transactions: [...(loaded?.transactions ?? []), ...result.transactions],
        };
      } while (loaded.transactions.length < Math.min(count, loaded.total));
      // Ignored if the filters changed or a sync finished while this was loading.
      flushSync(() => setPage((shown) => (shown === page ? loaded : shown)));
    },
    [filters, sorting, page],
  );

  async function attempt(work: () => Promise<void>) {
    try {
      await work();
      setProblem(undefined);
    } catch (error) {
      setProblem(messageFor(error));
    }
  }

  const reload = () => load(undefined, page?.transactions.length ?? 0);

  const choose = (transaction: TransactionInfo, categoryId: string | null) =>
    attempt(async () => {
      const { undoId } = await setCategory(transaction.id, categoryId);
      const category = categories.find(({ id }) => id === categoryId);
      const done = await resultOfChoice(transaction, category, undoId);
      await reload();
      // Shown last, so that it takes the focus if the transaction has left the list.
      setResult(done);
    });

  const unlink = ({ id, transfer, amountCents }: TransactionInfo) =>
    attempt(async () => {
      if (!transfer) return;
      const [outId, inId] =
        amountCents < 0 ? [id, transfer.transactionId] : [transfer.transactionId, id];
      const { undoId } = await decideTransfer(outId, inId, false);
      await reload();
      const message = 'Unlinked. These are two separate transactions now.';
      setResult({ message, undoId, transactionId: id });
    });

  /** Keeps the bar where it was, so that the next Tab goes on from there. */
  const update = (work: () => Promise<Result>) =>
    attempt(async () => {
      const done = await work();
      await reload();
      setResult({ ...done, transactionId: result?.transactionId });
    });

  const undoChange = (undoId: number) =>
    update(async () => {
      await undo(undoId);
      return { message: 'Undone.' };
    });

  const addRule = (offer: Offer) => update(() => addOfferedRule(offer));

  const closeResult = useCallback(() => {
    flushSync(() => setResult(undefined));
    replaceLostFocus(() => pickerFor(result?.transactionId));
  }, [result]);

  const showMore = () =>
    attempt(async () => {
      if (!page) return;
      const shown = page.transactions.length;
      await load(page, shown + 1);
      // The button goes away with the last page.
      replaceLostFocus(() => document.querySelectorAll<HTMLElement>(PICKERS)[shown]);
    });

  const bar = result && (
    <ResultBar result={result} onUndo={undoChange} onAlways={addRule} onClose={closeResult} />
  );
  const isChangeInList = page?.transactions.some(({ id }) => id === result?.transactionId);

  const show = ({ search, ...shown }: Filters, sorted = sorting) =>
    onQueryChange(toQuery({ ...shown, search: '' }, sorted), search);
  const set = (change: Partial<Filters>) => show({ ...filters, ...change });
  const heading = { sorting, onSort: (sorted: Sorting) => show(filters, sorted) };
  const month = wholeMonth(filters.from, filters.to);
  const back = month && backToCashFlow(cashFlowQuery, month);
  const total = page && filtered && sumOf(page);
  return (
    <>
      <search className="board">
        <div className="filters">
          <label className="grow search">
            Search
            <input
              type="search"
              placeholder="Name, category, amount"
              value={filters.search}
              onChange={(event) => set({ search: event.target.value })}
            />
          </label>
          <label className="grow">
            Account
            <select
              value={filters.accountId}
              onChange={(event) => set({ accountId: event.target.value })}
            >
              <option value="">All accounts</option>
              {[...accountNames].map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="grow">
            Category
            <select
              value={filters.category}
              onChange={(event) => set({ category: event.target.value })}
            >
              <option value="">All categories</option>
              <option value="none">Uncategorized</option>
              <CategoryOptions categories={categories} />
            </select>
          </label>
          <label>
            Counts as
            <select value={filters.flow} onChange={(event) => set({ flow: event.target.value })}>
              <option value="">Anything</option>
              <option value="income">Income</option>
              <option value="spending">Spending</option>
              <option value="transfer">Transfer</option>
              <option value="investing">Invested</option>
            </select>
          </label>
          <label>
            From
            <input
              type="date"
              value={filters.from}
              onChange={(event) => set({ from: event.target.value })}
            />
          </label>
          <label>
            To
            <input
              type="date"
              value={filters.to}
              onChange={(event) => set({ to: event.target.value })}
            />
          </label>
          <button type="button" disabled={!filtered} onClick={() => show(NO_FILTERS)}>
            Clear
          </button>
        </div>
      </search>

      <div className="sum">
        <h1>Transactions</h1>
        <div className="note count">
          <p role="status">
            {page && countOf(page.total)}
            {page && busy && ' · updating…'}
          </p>
          {back && <a href={back.href}>{back.label}</a>}
          {filters.ids && (
            <p>
              Only those from Insights.{' '}
              <button type="button" className="link-button" onClick={() => set({ ids: '' })}>
                Show all
              </button>
            </p>
          )}
        </div>
        <Totals role="status" figures={total ? [{ name: 'Total', amount: total }] : []} />
      </div>

      {problem && (
        <p className="warning" role="alert">
          {problem}
        </p>
      )}

      {!isChangeInList && bar}

      {page?.total === 0 && (
        <p className="empty">{emptyMessage(filters, result !== undefined, busy)}</p>
      )}

      {page && page.total > 0 && (
        <table className="transactions">
          <thead>
            <tr>
              <SortHeading {...heading} sort="date" name="Date" />
              <SortHeading {...heading} sort="description" name="Description" />
              <SortHeading {...heading} sort="category" name="Category" />
              <SortHeading {...heading} sort="account" name="Account" />
              <SortHeading {...heading} sort="amount" name="Amount" />
            </tr>
          </thead>
          <tbody>
            {page.transactions.map((transaction) => (
              <tr key={transaction.id}>
                <td className="date">{formatDay(transaction.date)}</td>
                <td className="description" title={transaction.description}>
                  {nameOf(transaction)}
                  {transaction.pending && <span className="badge">Pending</span>}
                  {isRefund(transaction) && (
                    <span className="badge" title="Subtracted from spending">
                      Refund
                    </span>
                  )}
                  {transaction.transfer && (
                    <small>
                      {transaction.amountCents < 0 ? 'To ' : 'From '}
                      {accountNames.get(transaction.transfer.accountId)}{' '}
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => unlink(transaction)}
                      >
                        Unlink
                      </button>
                    </small>
                  )}
                </td>
                <td className="category">
                  <CategoryPicker
                    id={`category-${transaction.id}`}
                    categories={categories}
                    value={transaction.categoryId}
                    placeholder="Uncategorized"
                    label={`Category for ${nameOf(transaction)}`}
                    canReset={transaction.decidedBy === 'edit'}
                    isSaved
                    onChange={(categoryId) => choose(transaction, categoryId)}
                  />
                  {transaction.id === result?.transactionId && bar}
                </td>
                <td className="account">{accountNames.get(transaction.accountId)}</td>
                <td className={transaction.flow === 'income' ? 'amount in' : 'amount'}>
                  {formatMoney(transaction.amountCents, transaction.currency, true)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {page && page.transactions.length < page.total && (
        <button type="button" className="more" onClick={showMore}>
          Show more
        </button>
      )}
    </>
  );
}

interface SortHeadingProps {
  sort: TransactionSort;
  name: string;
  sorting: Sorting;
  onSort: (sorting: Sorting) => void;
}

/**
 * Sorts by its column, and turns the order around if it already does. Dates and amounts start with
 * the newest or the largest, and names with A.
 */
function SortHeading({ sort, name, sorting, onSort }: SortHeadingProps) {
  const isSorted = sorting.sort === sort;
  const isAscending = sorting.order === 'asc';
  const first = sort === 'date' || sort === 'amount' ? 'desc' : 'asc';
  const next = isAscending ? 'desc' : 'asc';
  return (
    <th
      className={sort === 'amount' ? 'sortable amount' : 'sortable'}
      aria-sort={isSorted ? (isAscending ? 'ascending' : 'descending') : undefined}
    >
      <button type="button" onClick={() => onSort({ sort, order: isSorted ? next : first })}>
        {name}
      </button>
    </th>
  );
}

function pickerFor(transactionId: number | undefined): HTMLElement | null {
  return document.getElementById(`category-${transactionId}`);
}

/** Money back for a purchase, which lowers spending instead of adding income. */
function isRefund({ amountCents, flow }: TransactionInfo): boolean {
  return amountCents > 0 && flow === 'spending';
}

/** What the results add up to, unless they're in more than one currency. */
function sumOf({ sumCents, currency }: TransactionPage): string | undefined {
  if (sumCents === null || currency === null) return undefined;
  return formatMoney(sumCents, currency, true);
}

function countOf(count: number): string {
  return `${count.toLocaleString()} ${count === 1 ? 'transaction' : 'transactions'}`;
}

function emptyMessage(filters: Filters, isChanged: boolean, busy: boolean): string {
  if (filters.category === 'none' && !filters.search) return 'Nothing left to categorize here.';
  // The change that was just made can be why.
  if (isChanged) return 'Nothing matches these filters anymore.';
  if (Object.values(filters).some(Boolean)) return 'Nothing matches. Try fewer filters.';
  if (busy) return 'Plaid is still gathering transactions. They can take a few minutes to arrive.';
  return 'There are no transactions in your connected accounts.';
}

function readFilters(query: string, search: string): Filters {
  const given = new URLSearchParams(query);
  const filters = { ...NO_FILTERS };
  for (const name of Object.keys(filters) as (keyof Filters)[]) {
    filters[name] = given.get(name) ?? '';
  }
  return { ...filters, search: search || filters.search };
}

function readSorting(query: string): Sorting {
  const given = new URLSearchParams(query);
  const sort = TRANSACTION_SORTS.find((name) => name === given.get('sort'));
  return sort ? { sort, order: given.get('order') === 'asc' ? 'asc' : 'desc' } : NEWEST_FIRST;
}

function toQuery(filters: Filters, { sort, order }: Sorting): URLSearchParams {
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
  if (sort !== NEWEST_FIRST.sort || order !== NEWEST_FIRST.order) {
    query.set('sort', sort);
    query.set('order', order);
  }
  return query;
}
