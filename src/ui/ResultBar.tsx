import { useEffect, useRef } from 'react';
import type { RuleReach, TransactionInfo } from '../core/api.ts';
import type { Category } from '../core/classify.ts';
import { steadyPart } from '../core/guessCategory.ts';
import { getRuleReach, saveRule } from './client.ts';
import { announce, replaceLostFocus } from './focus.ts';
import { formatDay } from './format.ts';

/** A rule that would repeat a choice for other transactions like it. */
export interface Offer {
  /** What the rule would look for. */
  text: string;
  category: Category;
  reach: RuleReach;
}

/** What a change did, and what can be done about it. */
export interface Result {
  message: string;
  /** Set while it can be undone. */
  undoId?: number;
  offer?: Offer;
  /** Where the change was made, if its transaction may still be in the list. */
  transactionId?: number;
}

interface Props {
  result: Result;
  onUndo: (undoId: number) => void;
  onAlways: (offer: Offer) => void;
  onClose: () => void;
}

/**
 * Stays at the bottom of the window wherever it is placed, so place it where Tab should reach it:
 * right after what was changed.
 */
export function ResultBar({ result, onUndo, onAlways, onClose }: Props) {
  const { message, undoId, offer } = result;
  const bar = useRef<HTMLFieldSetElement>(null);
  const question = offer && `Always use ${offer.category.name} for “${offer.text}”?`;
  const reach = offer && describeReach(offer.reach);

  // biome-ignore lint/correctness/useExhaustiveDependencies: every result is news, even with the same words
  useEffect(() => {
    announce([message, question, reach].filter(Boolean).join(' '));
    // What was changed may have left the list, and taken the focus with it.
    replaceLostFocus(() => bar.current);
  }, [result]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // In a category picker or the search field, Escape may already have a job.
      const isBusy = event.target instanceof HTMLInputElement && event.target.value !== '';
      if (event.key === 'Escape' && !event.defaultPrevented && !isBusy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <fieldset ref={bar} className="result-bar" aria-label={question ?? message} tabIndex={-1}>
      <div>
        <p>
          {message}{' '}
          {undoId !== undefined && (
            <button type="button" className="link-button" onClick={() => onUndo(undoId)}>
              Undo
            </button>
          )}
        </p>
        {offer && (
          <p>
            <strong>{question}</strong>
            <small>{reach}</small>
          </p>
        )}
      </div>
      <div className="actions">
        {offer && (
          <button type="button" onClick={() => onAlways(offer)}>
            Always
          </button>
        )}
        <button type="button" onClick={onClose}>
          {offer ? 'Just this one' : 'Close'}
        </button>
      </div>
    </fieldset>
  );
}

function describeReach({ count, earliest }: RuleReach): string {
  if (earliest === null) return 'Nothing else changes now, only future transactions.';
  const changes =
    count === 1
      ? `1 other transaction, from ${formatDay(earliest)}`
      : `${count.toLocaleString()} others, back to ${formatDay(earliest)}`;
  return `Changes ${changes}, and future ones.`;
}

/**
 * The result of choosing a category. There is no offer for a transfer, because banks give unrelated
 * transfers the same name, and a rule would keep all of them out of the totals and the review.
 */
export async function resultOfChoice(
  transaction: TransactionInfo,
  category: Category | undefined,
  undoId: number,
): Promise<Result> {
  const transactionId = transaction.id;
  if (!category) return { message: 'Category chosen automatically again.', undoId, transactionId };
  const message = `Saved as ${category.name}.`;
  if (category.kind === 'transfer') return { message, undoId, transactionId };
  const text = transaction.merchant ?? steadyPart(transaction.description);
  const reach = await getRuleReach(text, category.id);
  return { message, undoId, transactionId, offer: { text, category, reach } };
}

export async function addOfferedRule({ text, category }: Offer): Promise<Result> {
  const { undoId, changed } = await saveRule(text, category.id);
  const others = changed === 1 ? '1 other transaction' : `${changed.toLocaleString()} others`;
  const message = `Added the rule${changed > 0 ? ` and changed ${others}` : ''}. Rules are in Settings.`;
  return { message, undoId };
}

export function nameOf({ merchant, description }: TransactionInfo): string {
  return merchant ?? description;
}
