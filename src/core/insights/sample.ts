import { type Analysis, COMMON_RULES, checked } from './analysis.ts';
import { FactBook } from './facts.ts';
import { object, text } from './schema.ts';

/** A made-up request for "Test the command", so that it can run before you agree to send anything. */
export function sampleAnalysis(): Analysis<string> {
  const book = new FactBook();
  const input = {
    note: 'Made-up figures, to test the command.',
    groceries: book.add('Groceries in March', 41_250),
    usual: book.add('Groceries, average month', 36_800),
  };
  const factIds = new Set(book.facts.map(({ id }) => id));
  return {
    instructions: `${COMMON_RULES}\n\nWrite one sentence comparing this month's groceries with the usual month.`,
    input,
    schema: object({ sentence: text(300) }),
    facts: book.facts,
    read: (answer) => checked((answer as { sentence: string }).sentence, factIds, 'the sentence'),
  };
}
