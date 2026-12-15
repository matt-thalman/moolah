import { useCallback, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Review, TransactionInfo } from '../core/api.ts';
import type { Category } from '../core/classify.ts';
import { backToCashFlow } from './address.ts';
import { CategoryPicker } from './CategoryPicker.tsx';
import { decideTransfer, getReview, messageFor, setCategory, undo } from './client.ts';
import { replaceLostFocus } from './focus.ts';
import { formatDay, formatMoney } from './format.ts';
import { addOfferedRule, nameOf, type Result, ResultBar, resultOfChoice } from './ResultBar.tsx';

const ITEMS = '.review li';

interface Props {
  cashFlowQuery: string;
  categories: Category[];
  accountNames: Map<number, string>;
  version: string;
}

export function ReviewTransfers({ cashFlowQuery, categories, accountNames, version }: Props) {
  const [review, setReview] = useState<Review>();
  const [problem, setProblem] = useState<string>();
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<Result>();

  /**
   * Does the work and shows its result. What was decided leaves the list, so the focus goes to what
   * took its `position`, unless the result asks something.
   */
  const attempt = useCallback(async (work?: () => Promise<Result>, position = 0) => {
    setWorking(true);
    try {
      const done = await work?.();
      const loaded = await getReview();
      flushSync(() => {
        setReview(loaded);
        setWorking(false);
      });
      setProblem(undefined);
      if (!done) return;
      const items = document.querySelectorAll<HTMLElement>(ITEMS);
      const next = items[position] ?? items[items.length - 1];
      if (next && !done.offer) replaceLostFocus(() => next);
      const left = loaded.total === 0 ? 'Nothing' : loaded.total.toLocaleString();
      setResult({ ...done, message: `${done.message} ${left} left to review.` });
    } catch (error) {
      setProblem(messageFor(error));
    } finally {
      setWorking(false);
    }
  }, []);

  const closeResult = useCallback(() => {
    flushSync(() => setResult(undefined));
    replaceLostFocus(() => document.querySelector<HTMLElement>(ITEMS));
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: new data must reload the list
  useEffect(() => {
    void attempt();
  }, [attempt, version]);

  const back = backToCashFlow(cashFlowQuery);
  const shown = review ? review.pairs.length + review.unmatched.length : 0;
  return (
    <>
      <div className="heading">
        <div>
          <h1>Review transfers</h1>
          <p>
            <a href={back.href}>{back.label}</a>
          </p>
        </div>
      </div>
      {problem && (
        <p className="warning" role="alert">
          {problem}
        </p>
      )}
      {result && (
        <ResultBar
          result={result}
          onUndo={(undoId) =>
            attempt(async () => {
              await undo(undoId);
              return { message: 'Undone.' };
            })
          }
          onAlways={(offer) => attempt(() => addOfferedRule(offer))}
          onClose={closeResult}
        />
      )}

      {review?.total === 0 && <p className="empty">Nothing to review. You're all caught up.</p>}

      {review && review.pairs.length > 0 && (
        <section className="review">
          <h2>Is this one transfer?</h2>
          <p>The same amount left one account and arrived in another.</p>
          <ul>
            {review.pairs.map(({ out, in: into }, index) => {
              const answer = (isTransfer: boolean) =>
                attempt(async () => {
                  const { undoId } = await decideTransfer(out.id, into.id, isTransfer);
                  const message = isTransfer
                    ? 'Linked as one transfer, so your totals leave it out.'
                    : 'Kept apart, so your totals count both.';
                  return { message, undoId };
                }, index);
              return (
                <li key={`${out.id}-${into.id}`} tabIndex={-1}>
                  <div>
                    <Line transaction={out} accountNames={accountNames} />
                    <Line transaction={into} accountNames={accountNames} />
                  </div>
                  <div className="actions">
                    <button type="button" disabled={working} onClick={() => answer(true)}>
                      Yes, one transfer
                    </button>
                    <button type="button" disabled={working} onClick={() => answer(false)}>
                      No, unrelated
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {review && review.unmatched.length > 0 && (
        <section className="review">
          <h2>Did this stay in your own accounts?</h2>
          <p>
            These look like transfers, but the other account isn't connected. They're left out of
            your totals unless you choose a category.
          </p>
          <ul>
            {review.unmatched.map((transaction, index) => {
              const { id } = transaction;
              const choose = (categoryId: string | null) =>
                attempt(async () => {
                  const { undoId } = await setCategory(id, categoryId);
                  const category = categories.find((candidate) => candidate.id === categoryId);
                  return resultOfChoice(transaction, category, undoId);
                }, review.pairs.length + index);
              return (
                <li key={id} tabIndex={-1}>
                  <Line transaction={transaction} accountNames={accountNames} />
                  <div className="actions">
                    <button
                      type="button"
                      disabled={working}
                      onClick={() => choose(transaction.categoryId)}
                    >
                      Yes, my own account
                    </button>
                    <CategoryPicker
                      categories={categories}
                      value={null}
                      placeholder="No, choose a category"
                      label={`Category for ${nameOf(transaction)}`}
                      isSaved
                      onChange={choose}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {review && review.total > shown && (
        <p className="footnote">
          {(review.total - shown).toLocaleString()} more will appear as you go.
        </p>
      )}
    </>
  );
}

interface LineProps {
  transaction: TransactionInfo;
  accountNames: Map<number, string>;
}

function Line({ transaction, accountNames }: LineProps) {
  const { date, accountId, amountCents, currency } = transaction;
  return (
    <div className="movement">
      <span className={amountCents > 0 ? 'amount in' : 'amount'}>
        {formatMoney(amountCents, currency, true)}
      </span>
      <span>
        {nameOf(transaction)}
        <small>
          {formatDay(date)} · {accountNames.get(accountId)}
        </small>
      </span>
    </div>
  );
}
