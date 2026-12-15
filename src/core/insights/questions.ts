import type { Category } from '../classify.ts';
import { isDay } from '../day.ts';
import type { AccountType } from '../model.ts';
import { type Analysis, AnswerError, COMMON_RULES, checked, knownIds } from './analysis.ts';
import { type Fact, FactBook, type FactUnit } from './facts.ts';
import { list, object, type Schema, text } from './schema.ts';

export const QUERY_FLOWS = ['income', 'spending', 'investing', 'transfer'] as const;
export const GROUPINGS = ['none', 'month', 'year', 'category', 'payee', 'account'] as const;
export const MEASURES = ['sum', 'count', 'average', 'list'] as const;

/** What the app counts to answer a question. The LLM writes it, and the app runs it. */
export interface Query {
  from: string;
  to: string;
  /** Empty means income, spending and investing. */
  flows: (typeof QUERY_FLOWS)[number][];
  /** Empty means every category. */
  categoryIds: string[];
  /** Labels such as "Card 1". Empty means every account. */
  accounts: string[];
  /** Matched against descriptions and payees, as the Transactions search does. */
  payeeText: string[];
  groupBy: (typeof GROUPINGS)[number];
  /** `average` is per month across the dates. */
  measure: (typeof MEASURES)[number];
}

/** At most this many rows go back to the LLM and onto the screen. */
export const MOST_ROWS = 100;

/** Labels that say what kind of account each is, without naming it. */
export function accountLabels(
  accounts: { id: number; type: AccountType; subtype: string | null }[],
): Map<number, string> {
  const counts = new Map<string, number>();
  const labels = new Map<number, string>();
  for (const account of [...accounts].sort((a, b) => a.id - b.id)) {
    const kind =
      account.type === 'cash'
        ? account.subtype === 'savings'
          ? 'Savings'
          : 'Checking'
        : { credit: 'Card', loan: 'Loan', investment: 'Investment', other: 'Account' }[
            account.type
          ];
    const count = (counts.get(kind) ?? 0) + 1;
    counts.set(kind, count);
    labels.set(account.id, `${kind} ${count}`);
  }
  return labels;
}

const QUERY_SCHEMA: Schema = object({
  answerable: { type: 'boolean' },
  reason: text(300),
  query: object({
    from: text(10),
    to: text(10),
    flows: list({ type: 'string', enum: [...QUERY_FLOWS] }, 4),
    categoryIds: list(text(200), 40),
    accounts: list(text(40), 20),
    payeeText: list(text(60), 5),
    groupBy: { type: 'string', enum: [...GROUPINGS] },
    measure: { type: 'string', enum: [...MEASURES] },
  }),
});

const QUERY_INSTRUCTIONS = `${COMMON_RULES}

Someone asked a question about their transactions. Don't answer it yet. Instead, write the query that the app should run to answer it, with these fields:

- from and to: the first and last day to include, as YYYY-MM-DD. Use the dates the data covers when the question doesn't say.
- flows: which of income, spending, investing (money moved to investment accounts) and transfer (between their own accounts) to count. An empty list means income, spending and investing.
- categoryIds: ids from the categories given, or an empty list for every category.
- accounts: labels from the accounts given, or an empty list for every account.
- payeeText: words that appear in the description of the transactions asked about, such as "hotel" or "Netflix", or an empty list.
- groupBy: none, month, year, category, payee or account.
- measure: sum, count, average (per month across the dates) or list (the transactions themselves).

If the question isn't about transactions, such as one about net worth, balances or investments, set answerable to false and say why in reason. Otherwise set answerable to true and reason to a few words about how you read the question.`;

export interface QueryContext {
  question: string;
  today: string;
  /** The first and last day with transactions, if any. */
  firstDay: string | null;
  lastDay: string | null;
  categories: Category[];
  accounts: { label: string; type: AccountType }[];
}

export type QueryAnswer = { query: Query; reason: string } | { query: null; reason: string };

export function queryAnalysis(context: QueryContext): Analysis<QueryAnswer> {
  const categoryIds = new Set(context.categories.map(({ id }) => id));
  const labels = new Set(context.accounts.map(({ label }) => label));
  const names = [context.question, ...context.categories.map(({ name }) => name)];
  return {
    instructions: QUERY_INSTRUCTIONS,
    input: {
      question: context.question,
      today: context.today,
      dataCovers: { from: context.firstDay, to: context.lastDay },
      categories: context.categories.map(({ id, name, kind }) => ({ id, name, countsAs: kind })),
      accounts: context.accounts,
    },
    schema: QUERY_SCHEMA,
    facts: [],
    read(answer) {
      const { answerable, reason, query } = answer as {
        answerable: boolean;
        reason: string;
        query: Query;
      };
      if (!answerable)
        return { query: null, reason: checked(reason, new Set(), 'the reason', names) };
      if (!isDay(query.from) || !isDay(query.to) || query.from > query.to) {
        throw new AnswerError('from and to must be days as YYYY-MM-DD, with from first.');
      }
      return {
        reason: checked(reason, new Set(), 'the reason', names),
        query: {
          ...query,
          flows: [...new Set(query.flows)],
          categoryIds: knownIds(query.categoryIds, categoryIds, 'categoryIds'),
          accounts: knownIds(query.accounts, labels, 'accounts'),
          payeeText: query.payeeText
            .map((words) => words.trim())
            .filter((words) => words.length >= 2),
        },
      };
    },
  };
}

/** One line of what a query found. */
export interface QueryRow {
  label: string;
  value: number;
  unit: FactUnit;
}

export interface QueryResult {
  rows: QueryRow[];
  /** What all the rows add up to, when that means something. */
  total: QueryRow | null;
  /** Whether more rows matched than were kept. */
  cut: boolean;
}

const ANSWER_SCHEMA: Schema = object({ answer: text(800) });

const ANSWER_INSTRUCTIONS = `${COMMON_RULES}

Someone asked a question about their transactions. The app ran a query to answer it, and these are the results. Answer the question in one to three sentences, using the figures' ids. If the results can't fully answer it, say what they do show. If nothing matched, say so.`;

export function answerAnalysis(
  question: string,
  described: string,
  result: QueryResult,
): Analysis<{ answer: string; rows: { label: string; fact: string }[]; facts: Fact[] }> {
  const book = new FactBook();
  const rows = result.rows.map((row) => ({
    label: row.label,
    value: book.add(row.label, row.value, row.unit),
  }));
  const total = result.total && book.add(result.total.label, result.total.value, result.total.unit);
  const factIds = new Set(book.facts.map(({ id }) => id));
  return {
    instructions: ANSWER_INSTRUCTIONS,
    input: {
      question,
      whatWasCounted: described,
      rows,
      total,
      moreRowsMatchedThanShown: result.cut,
    },
    schema: ANSWER_SCHEMA,
    facts: book.facts,
    read(answer) {
      return {
        answer: checked((answer as { answer: string }).answer, factIds, 'the answer', [
          question,
          ...result.rows.map(({ label }) => label),
        ]),
        rows: rows.map(({ label, value }) => ({ label, fact: value.fact })),
        facts: book.facts,
      };
    },
  };
}

const MEASURE_WORDS: Record<Query['measure'], string> = {
  sum: 'Total of',
  count: 'Number of',
  average: 'Average a month of',
  list: 'List of',
};

/** The query in words, such as "Total of spending in Travel, 1 Jan 2025 to 31 Dec 2025, by month". */
export function describeQuery(
  query: Query,
  categoryNames: ReadonlyMap<string, string>,
  formatDay: (day: string) => string,
): string {
  const flows = query.flows.length > 0 ? query.flows : ['income', 'spending', 'investing'];
  const flowWords = flows.map((flow) =>
    flow === 'investing' ? 'money invested' : flow === 'transfer' ? 'transfers' : flow,
  );
  const parts = [`${MEASURE_WORDS[query.measure]} ${join(flowWords, 'and')}`];
  if (query.categoryIds.length > 0) {
    parts[0] += ` in ${join(
      query.categoryIds.map((id) => categoryNames.get(id) ?? id),
      'or',
    )}`;
  }
  if (query.payeeText.length > 0) {
    parts.push(
      `mentioning ${join(
        query.payeeText.map((words) => `"${words}"`),
        'or',
      )}`,
    );
  }
  if (query.accounts.length > 0) parts.push(`in ${join(query.accounts, 'or')}`);
  parts.push(`${formatDay(query.from)} to ${formatDay(query.to)}`);
  if (query.groupBy !== 'none' && query.measure !== 'list') parts.push(`by ${query.groupBy}`);
  return parts.join(', ');
}

function join(words: string[], conjunction: 'and' | 'or'): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} ${conjunction} ${words.at(-1)}`;
}
