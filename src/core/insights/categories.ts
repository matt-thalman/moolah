import type { Category, Rule } from '../classify.ts';
import { type Analysis, AnswerError, COMMON_RULES, checked, knownIds } from './analysis.ts';
import { FactBook } from './facts.ts';
import { list, object, type Schema, text } from './schema.ts';
import type { CategoriesResult, Suggestion } from './types.ts';

/** At most this many transactions are sent in one run. */
export const MOST_SUGGESTIONS = 200;

export interface Uncategorized {
  id: number;
  date: string;
  /** Positive means money in. */
  amountCents: number;
  description: string;
  merchant: string | null;
  /** Such as "Card 1" or "Checking 1". */
  account: string;
}

const SCHEMA: Schema = object({
  suggestions: list(
    object({
      transactionId: { type: 'integer' },
      categoryId: { type: ['string', 'null'], maxLength: 200 },
      confident: { type: 'boolean' },
      reason: text(160),
    }),
    MOST_SUGGESTIONS,
  ),
  rules: list(
    object({
      text: text(100),
      categoryId: text(200),
      transactionIds: list({ type: 'integer' }, MOST_SUGGESTIONS),
    }),
    20,
  ),
});

const INSTRUCTIONS = `${COMMON_RULES}

These transactions have no category. For each one, suggest the id of one of the categories given, or null if the description doesn't say what it was for. Payment apps, checks and transfers to people often say nothing about their purpose: give those null rather than a guess, unless the payee's name makes it clear. Set confident to true only when the description leaves little doubt. Give a reason of a few words, such as "Name of a grocery chain".

Then suggest rules for payees that come up more than once. A rule is a short piece of text that appears in the description of every transaction it should cover, such as "Sunrise Daycare", and a category id. Don't suggest a rule for text that would also match unrelated transactions, or that an existing rule already has. List the transactions each rule covers.`;

export function categoriesAnalysis(
  transactions: Uncategorized[],
  categories: Category[],
  rules: Rule[],
): Analysis<CategoriesResult> {
  const book = new FactBook();
  const byId = new Map(transactions.map((transaction) => [transaction.id, transaction]));
  const categoryIds = new Set(categories.map(({ id }) => id));
  const names = new Map(categories.map(({ id, name }) => [id, name]));
  const input = {
    categories: categories.map(({ id, name, kind }) => ({ id, name, countsAs: kind })),
    existingRules: rules.map((rule) => ({
      text: rule.text,
      category: names.get(rule.categoryId) ?? rule.categoryId,
    })),
    transactions: transactions.map((transaction) => ({
      transactionId: transaction.id,
      date: transaction.date,
      description: transaction.description,
      merchant: transaction.merchant,
      account: transaction.account,
      direction: transaction.amountCents < 0 ? 'money out' : 'money in',
      amount: book.add(
        `${transaction.description} on ${transaction.date}`,
        transaction.amountCents,
      ),
    })),
  };
  const factIds = new Set(book.facts.map(({ id }) => id));
  const texts = [
    ...transactions.flatMap(({ description, merchant }) => [description, merchant ?? '']),
    ...names.values(),
  ];
  const requireCategory = (id: string, where: string) => {
    if (!categoryIds.has(id))
      throw new AnswerError(`In ${where}: ${id} isn't one of the categories given.`);
    return id;
  };
  return {
    instructions: INSTRUCTIONS,
    input,
    schema: SCHEMA,
    facts: book.facts,
    read(answer) {
      const given = answer as {
        suggestions: Omit<Suggestion, 'date' | 'description' | 'amountCents'>[];
        rules: CategoriesResult['rules'];
      };
      const suggestions = new Map<number, Suggestion>();
      for (const suggestion of given.suggestions) {
        const where = `the suggestion for ${suggestion.transactionId}`;
        const transaction = byId.get(suggestion.transactionId);
        if (!transaction)
          throw new AnswerError(`${suggestion.transactionId} isn't one of the transactions given.`);
        suggestions.set(transaction.id, {
          transactionId: transaction.id,
          categoryId:
            suggestion.categoryId === null ? null : requireCategory(suggestion.categoryId, where),
          confident: suggestion.confident && suggestion.categoryId !== null,
          reason: checked(suggestion.reason, factIds, where, texts),
          date: transaction.date,
          description: transaction.merchant ?? transaction.description,
          amountCents: transaction.amountCents,
        });
      }
      const existing = new Set(rules.map((rule) => rule.text.toLowerCase()));
      // A rule matches text in the merchant or description, as classify does.
      const contains = (id: number, text: string) => {
        const transaction = byId.get(id);
        const words = `${transaction?.merchant ?? ''}\n${transaction?.description ?? ''}`;
        return words.toLowerCase().includes(text.toLowerCase());
      };
      return {
        kind: 'categories',
        suggestions: [...suggestions.values()],
        rules: given.rules
          .map((rule, index) => ({
            text: rule.text.trim(),
            categoryId: requireCategory(rule.categoryId, `rule ${index + 1}`),
            transactionIds: knownIds(
              rule.transactionIds,
              new Set(byId.keys()),
              `rule ${index + 1}`,
            ).filter((id) => contains(id, rule.text.trim())),
          }))
          .filter(
            (rule) =>
              rule.text.length >= 2 &&
              rule.transactionIds.length > 0 &&
              !existing.has(rule.text.toLowerCase()),
          ),
        decisions: {},
      };
    },
  };
}
