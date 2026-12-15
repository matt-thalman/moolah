/** Types for Insights that the server and the UI share. See docs/insights.md. */

import type { Fact } from './facts.ts';
import type { Query } from './questions.ts';
import type { Series } from './recurring.ts';

export const INSIGHT_KINDS = ['month', 'recurring', 'categories', 'question'] as const;
export type InsightKind = (typeof INSIGHT_KINDS)[number];

export const COMMAND_KINDS = ['claude', 'copilot', 'ollama', 'custom'] as const;
export type CommandKind = (typeof COMMAND_KINDS)[number];

/** The command that runs an analysis, as chosen in Settings. */
export interface CommandSettings {
  kind: CommandKind;
  /** Null finds the program on PATH. Required for a custom command. */
  program: string | null;
  model: string | null;
  /** Claude Code only. Whole cents, like every other amount. */
  budgetCents: number | null;
  /** GitHub Copilot only. */
  maxAiCredits: number | null;
  /** Custom only. Each one is passed as it is, with `{model}` replaced. */
  arguments: string[];
  timeoutSeconds: number;
}

export interface InsightsSettings extends CommandSettings {
  enabled: boolean;
  /** Where you agreed your data may go, from `destinationOf`. */
  agreedTo: string | null;
}

export const DEFAULT_TIMEOUT_SECONDS = 180;

export const DEFAULT_SETTINGS: InsightsSettings = {
  enabled: false,
  kind: 'claude',
  program: null,
  model: null,
  budgetCents: null,
  maxAiCredits: null,
  arguments: [],
  timeoutSeconds: DEFAULT_TIMEOUT_SECONDS,
  agreedTo: null,
};

/** Where a command sends your data. Agreeing to one doesn't cover another. */
export function destinationOf(settings: Pick<CommandSettings, 'kind' | 'program'>): string {
  switch (settings.kind) {
    case 'claude':
      return 'anthropic';
    case 'copilot':
      return 'github';
    case 'ollama':
      return 'this-computer';
    case 'custom':
      return `custom:${settings.program ?? ''}`;
  }
}

/** Whether a command can send data off this computer, so that you must agree first. */
export function needsAgreement(settings: Pick<CommandSettings, 'kind'>): boolean {
  return settings.kind !== 'ollama';
}

/** A program that Settings looked for. */
export interface ProgramInfo {
  kind: Exclude<CommandKind, 'custom'>;
  /** Where it was found, or null if it wasn't. */
  path: string | null;
  version: string | null;
  /** Ollama only: the models it has downloaded. */
  models: string[];
}

export interface TestResult {
  seconds: number;
  /** Such as "$0.01" or "1 premium request", if the command said. */
  cost: string | null;
}

export interface MonthResult {
  kind: 'month';
  headline: string;
  points: { text: string; tone: 'good' | 'neutral' | 'attention'; transactionIds: number[] }[];
}

export interface RecurringResult {
  kind: 'recurring';
  /** By each series' key, which stays the same between runs. */
  series: Record<string, { name: string; note: string | null; worthALook: boolean }>;
  overlaps: { keys: string[]; note: string }[];
  fees: string | null;
}

export interface Suggestion {
  transactionId: number;
  categoryId: string | null;
  confident: boolean;
  reason: string;
  /** What was sent about it, so that the list reads the same later. */
  date: string;
  description: string;
  amountCents: number;
}

export interface SuggestedRule {
  text: string;
  categoryId: string;
  transactionIds: number[];
}

export type Decision = 'accepted' | 'rejected';

export interface CategoriesResult {
  kind: 'categories';
  suggestions: Suggestion[];
  rules: SuggestedRule[];
  /** What you decided, by transaction id or `rule:<text>`. */
  decisions: Record<string, Decision>;
}

export interface QuestionResult {
  kind: 'question';
  /** Null if the question can't be answered from transactions. */
  query: Query | null;
  /** The query in words, such as "Spending in Travel, by month". */
  described: string | null;
  answer: string;
  rows: { label: string; fact: string }[];
  /** Whether more rows matched than were kept. */
  cut: boolean;
}

export type InsightResult = MonthResult | RecurringResult | CategoriesResult | QuestionResult;

export interface InsightInfo {
  id: number;
  kind: InsightKind;
  subject: string | null;
  dataThrough: string;
  createdAt: string;
  madeBy: string;
  status: 'running' | 'done' | 'failed' | 'cancelled';
  /** Null unless it is done. */
  result: InsightResult | null;
  /** The app's own figures, which fill in the placeholders. */
  facts: Fact[];
  /** What the run cost in whole cents, if the command reported it. */
  costCents: number | null;
  problem: string | null;
  /** Whether a sync, import or change happened after it was made. */
  outOfDate: boolean;
}

export interface InsightsOverview {
  settings: InsightsSettings;
  /** Whether a run can start: on, and agreed to where the data goes. */
  ready: boolean;
  /** Months with data, newest first, as YYYY-MM. */
  months: string[];
  /** The newest result for each month, the newest of the others, and the 20 newest questions. */
  insights: InsightInfo[];
  /** Found by the app itself, without an LLM. */
  series: Series[];
  uncategorized: number;
  /** Which transactions those are, so that suggestions for others can be left out. */
  uncategorizedIds: number[];
}

export interface Preview {
  instructions: string;
  input: string;
  /** Questions are answered in two steps, and the second depends on the first. */
  note: string | null;
}
