import { useCallback, useEffect, useState } from 'react';
import type { TransactionInfo, TransactionPage } from '../core/api.ts';
import type { Category } from '../core/classify.ts';
import { CategoryOptions, CategoryPicker } from './CategoryPicker.tsx';
import { decideTransfer, getTransactions, messageFor, saveRule, setCategory } from './client.ts';
import { formatDay, formatMoney } from './format.ts';
import { type Choice, nameOf, RuleOffer, ruleTextFor } from './RuleOffer.tsx';

const TYPING_PAUSE_MS = 200;
const NO_FILTERS = { search: '', accountId: '', category: '', flow: '', from: '', to: '' };
type Filters = typeof NO_FILTERS;

interface Props {
  /** The filters to start with, such as `flow=income&from=2026-01-01`. */
  query: string;
  accountNames: Map<number, string>;
  categories: Category[];
  /** Whether more transactions are expected shortly. */
  busy: boolean;
  version: string;
}

export function Transactions({ query, accountNames, categories, busy, version }: Props) {
  const [filters, setFilters] = useState(() => readFilters(query));
  const [page, setPage] = useState<TransactionPage>();
  const [problem, setProblem] = useState<string>();
  const [changed, setChanged] = useState<Choice>();
  const filtered = Object.values(filters).some(Boolean);

  // biome-ignore lint/correctness/useExhaustiveDependencies: new data must reload the list
  useEffect(() => {
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const loaded = await getTransactions(toQuery(filters));
        if (!current) return;
        setPage(loaded);
        setProblem(undefined);
      } catch (error) {
        if (current) setProblem(messageFor(error));
      }
    }, TYPING_PAUSE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [filters, version]);

  /** Adds the next page, or reads everything on screen again after a change. */
  const load = useCallback(
    async (from: TransactionPage | undefined, count: number) => {
      let loaded = from;
      do {
        const next = toQuery(filters);
        next.set('offset', String(loaded?.transactions.length ?? 0));
        const result = await getTransactions(next);
        loaded = {
          ...result,
          transactions: [...(loaded?.transactions ?? []), ...result.transactions],
        };
      } while (loaded.transactions.length < Math.min(count, loaded.total));
      // Ignored if the filters changed or a sync finished while this was loading.
      setPage((shown) => (shown === page ? loaded : shown));
    },
    [filters, page],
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
      await setCategory(transaction.id, categoryId);
      setChanged(categoryId === null ? undefined : { text: ruleTextFor(transaction), categoryId });
      await reload();
    });

  const unlink = ({ id, transfer, amountCents }: TransactionInfo) =>
    attempt(async () => {
      if (!transfer) return;
      const [outId, inId] =
        amountCents < 0 ? [id, transfer.transactionId] : [transfer.transactionId, id];
      await decideTransfer(outId, inId, false);
      await reload();
    });

  const addRule = ({ text, categoryId }: Choice) =>
    attempt(async () => {
      await saveRule(text, categoryId);
      setChanged(undefined);
      await reload();
    });

  const set = (change: Partial<Filters>) => setFilters({ ...filters, ...change });
  return (
    <>
      <div className="heading">
        <h1>Transactions</h1>
        <p role="status">
          {page && summarize(page, filtered)}
          {busy && ' · Updating…'}
        </p>
      </div>

      <search className="filters">
        <label className="grow">
          Search
          <input
            type="search"
            placeholder="Name, category or amount"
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
            <option value="investing">Investing</option>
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
        <button type="button" disabled={!filtered} onClick={() => setFilters(NO_FILTERS)}>
          Clear
        </button>
      </search>

      {problem && (
        <p className="warning" role="alert">
          {problem}
        </p>
      )}

      {page?.total === 0 && <p className="empty">{emptyMessage(filtered, busy)}</p>}

      {page && page.total > 0 && (
        <table className="transactions">
          <thead>
            <tr>
              <th>Date</th>
              <th>Description</th>
              <th>Category</th>
              <th>Account</th>
              <th className="amount">Amount</th>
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
                    <span className="badge neutral" title="Subtracted from spending">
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
                    categories={categories}
                    value={transaction.categoryId}
                    placeholder="Uncategorized"
                    label={`Category for ${nameOf(transaction)}`}
                    canReset={transaction.decidedBy === 'edit'}
                    onChange={(categoryId) => choose(transaction, categoryId)}
                  />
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
        <button
          type="button"
          className="more"
          onClick={() => attempt(() => load(page, page.transactions.length + 1))}
        >
          Show more
        </button>
      )}

      {changed && (
        <RuleOffer
          choice={changed}
          categories={categories}
          onAccept={() => addRule(changed)}
          onDismiss={() => setChanged(undefined)}
        />
      )}
    </>
  );
}

/** Money back for a purchase, which lowers spending instead of adding income. */
function isRefund({ amountCents, flow }: TransactionInfo): boolean {
  return amountCents > 0 && flow === 'spending';
}

function summarize({ total, sumCents, currency }: TransactionPage, filtered: boolean): string {
  const count = `${total.toLocaleString()} ${total === 1 ? 'result' : 'results'}`;
  if (!filtered || sumCents === null || currency === null) return count;
  return `${count} · ${formatMoney(sumCents, currency, true)} in total`;
}

function emptyMessage(filtered: boolean, busy: boolean): string {
  if (filtered) return 'Nothing matches. Try fewer filters.';
  if (busy) return 'Plaid is still gathering transactions. They can take a few minutes to arrive.';
  return 'There are no transactions in your connected accounts.';
}

function readFilters(query: string): Filters {
  const given = new URLSearchParams(query);
  const filters = { ...NO_FILTERS };
  for (const name of Object.keys(filters) as (keyof Filters)[]) {
    filters[name] = given.get(name) ?? '';
  }
  return filters;
}

function toQuery(filters: Filters): URLSearchParams {
  return new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
}
