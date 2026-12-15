import { checkText, type Fact } from './facts.ts';
import type { Schema } from './schema.ts';

/** An answer that can't be used. The message is sent back to the LLM once, to try again. */
export class AnswerError extends Error {}

/** Everything one call to an LLM needs, and how to read its answer. */
export interface Analysis<Result> {
  /** What to do. The same for every run of this kind. */
  instructions: string;
  /** The data, as JSON. */
  input: unknown;
  schema: Schema;
  facts: Fact[];
  /** Checks an answer that matches the schema, and turns it into the result. Throws AnswerError. */
  read(answer: unknown): Result;
}

/** Rules for every analysis, so that no figure on screen comes from the LLM. */
export const COMMON_RULES = `You help someone understand their own finances, using figures that their personal finance app worked out.

Every figure in the input has an id, such as "f12", and a value, such as "$1,234.56". When a sentence mentions a figure, write its id in braces, such as {f12}, and never the value: the app fills in its own. Never write a dollar amount, a percentage or any other number that you work out yourself, because it would be refused. Small counts, days of the month and years are fine.

The input gives dates as YYYY-MM-DD. Write them in words, such as "September 2", or "September 2, 2026" when the year isn't clear, and never as 2026-09-02.

Describe what the data shows, in short, plain sentences, as if to a friend. Don't give advice about investments, debt or taxes, and don't guess about anything the data doesn't show.`;

/** The text for the input, as the command receives it. */
export function inputText(analysis: Analysis<unknown>): string {
  return `Input:\n\`\`\`json\n${JSON.stringify(analysis.input, null, 1)}\n\`\`\``;
}

/** One prompt with everything, for commands that can't take instructions and a schema apart. */
export function wholePrompt(analysis: Analysis<unknown>, retry?: string): string {
  return [
    analysis.instructions,
    `Reply with only one JSON object, which must match this JSON Schema:\n\`\`\`json\n${JSON.stringify(analysis.schema)}\n\`\`\``,
    inputText(analysis),
    retry && retryText(retry),
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function retryText(problem: string): string {
  return `Your previous answer couldn't be used: ${problem} Answer again, following every instruction.`;
}

/** Checks a sentence and returns it, or throws AnswerError. `names` come from the input. */
export function checked(
  text: string,
  factIds: ReadonlySet<string>,
  where: string,
  names: readonly string[] = [],
): string {
  const problem = checkText(text, factIds, names);
  if (problem) throw new AnswerError(`In ${where}: ${problem}`);
  return text.trim();
}

/** Checks that every id is one that was sent. */
export function knownIds<T>(ids: T[], known: ReadonlySet<T>, where: string): T[] {
  const unknown = ids.find((id) => !known.has(id));
  if (unknown !== undefined) {
    throw new AnswerError(`In ${where}: ${String(unknown)} isn't one of the ids given.`);
  }
  return [...new Set(ids)];
}
