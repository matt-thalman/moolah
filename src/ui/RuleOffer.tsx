import type { TransactionInfo } from '../core/api.ts';
import type { Category } from '../core/classify.ts';
import { steadyPart } from '../core/guessCategory.ts';

/** A category just chosen for one transaction, which a rule could repeat for others like it. */
export interface Choice {
  /** What the rule would look for. */
  text: string;
  categoryId: string;
}

interface Props {
  choice: Choice;
  categories: Category[];
  onAccept: () => void;
  onDismiss: () => void;
}

export function RuleOffer({ choice, categories, onAccept, onDismiss }: Props) {
  return (
    <div className="offer" role="status">
      <span>
        Always use {categories.find(({ id }) => id === choice.categoryId)?.name} for “{choice.text}
        ”?
      </span>
      <span className="actions">
        <button type="button" className="primary" onClick={onAccept}>
          Always
        </button>
        <button type="button" onClick={onDismiss}>
          Just this one
        </button>
      </span>
    </div>
  );
}

/** What to look for in order to find others like it. */
export function ruleTextFor({ merchant, description }: TransactionInfo): string {
  return merchant ?? steadyPart(description);
}

export function nameOf({ merchant, description }: TransactionInfo): string {
  return merchant ?? description;
}
