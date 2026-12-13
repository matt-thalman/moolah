import { useCallback, useEffect, useState } from 'react';
import type { Review, TransactionInfo } from '../core/api.ts';
import type { Category } from '../core/classify.ts';
import { CategoryPicker } from './CategoryPicker.tsx';
import { decideTransfer, getReview, messageFor, saveRule, setCategory } from './client.ts';
import { formatDay, formatMoney } from './format.ts';
import { type Choice, nameOf, RuleOffer, ruleTextFor } from './RuleOffer.tsx';

interface Props {
  categories: Category[];
  accountNames: Map<number, string>;
  version: string;
}

export function ReviewTransfers({ categories, accountNames, version }: Props) {
  const [review, setReview] = useState<Review>();
  const [problem, setProblem] = useState<string>();
  const [working, setWorking] = useState(false);
  const [chosen, setChosen] = useState<Choice>();

  const attempt = useCallback(async (work?: () => Promise<void>) => {
    setWorking(true);
    try {
      await work?.();
      setReview(await getReview());
      setProblem(undefined);
    } catch (error) {
      setProblem(messageFor(error));
    } finally {
      setWorking(false);
    }
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: new data must reload the list
  useEffect(() => {
    void attempt();
  }, [attempt, version]);

  const shown = review ? review.pairs.length + review.unmatched.length : 0;
  return (
    <>
      <div className="heading">
        <h1>Review transfers</h1>
        <a href="#cash-flow">Back to cash flow</a>
      </div>
      {problem && (
        <p className="warning" role="alert">
          {problem}
        </p>
      )}
      {review?.total === 0 && <p className="empty">Nothing to review. You're all caught up.</p>}

      {review && review.pairs.length > 0 && (
        <section className="review">
          <h2>Is this one transfer?</h2>
          <p>The same amount left one account and arrived in another.</p>
          <ul>
            {review.pairs.map(({ out, in: into }) => {
              const decide = (isTransfer: boolean) =>
                attempt(() => decideTransfer(out.id, into.id, isTransfer));
              return (
                <li key={`${out.id}-${into.id}`} className="card wide">
                  <Line transaction={out} accountNames={accountNames} />
                  <Line transaction={into} accountNames={accountNames} />
                  <div className="actions">
                    <button type="button" disabled={working} onClick={() => decide(true)}>
                      Yes, one transfer
                    </button>
                    <button type="button" disabled={working} onClick={() => decide(false)}>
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
            {review.unmatched.map((transaction) => {
              const choose = (categoryId: string | null) =>
                attempt(async () => {
                  await setCategory(transaction.id, categoryId);
                  setChosen(
                    categoryId === null
                      ? undefined
                      : { text: ruleTextFor(transaction), categoryId },
                  );
                });
              return (
                <li key={transaction.id} className="card wide">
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

      {chosen && (
        <RuleOffer
          choice={chosen}
          categories={categories}
          onAccept={() =>
            attempt(async () => {
              await saveRule(chosen.text, chosen.categoryId);
              setChosen(undefined);
            })
          }
          onDismiss={() => setChosen(undefined)}
        />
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
    <div className="line">
      <span>
        {nameOf(transaction)}
        <small>
          {formatDay(date)} · {accountNames.get(accountId)}
        </small>
      </span>
      <span className={amountCents > 0 ? 'amount in' : 'amount'}>
        {formatMoney(amountCents, currency, true)}
      </span>
    </div>
  );
}
