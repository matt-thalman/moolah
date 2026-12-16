/**
 * Gathers the data for each analysis, runs it with the chosen command, checks the answer and saves
 * the result. See docs/insights.md.
 */

import { createHash } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { AppStatus } from '../core/api.ts';
import { addDays, localDay } from '../core/day.ts';
import {
  type Analysis,
  AnswerError,
  inputText,
  retryText,
  wholePrompt,
} from '../core/insights/analysis.ts';
import { categoriesAnalysis, MOST_SUGGESTIONS } from '../core/insights/categories.ts';
import type { Fact } from '../core/insights/facts.ts';
import { daysOf, type MonthData, monthAnalysis, monthName } from '../core/insights/month.ts';
import {
  accountLabels,
  answerAnalysis,
  describeQuery,
  MOST_ROWS,
  type Query,
  type QueryAnswer,
  type QueryResult,
  type QueryRow,
  queryAnalysis,
} from '../core/insights/questions.ts';
import { findSeries, recurringAnalysis, type Series } from '../core/insights/recurring.ts';
import { sampleAnalysis } from '../core/insights/sample.ts';
import { mismatch } from '../core/insights/schema.ts';
import {
  COMMAND_KINDS,
  type CommandKind,
  type CommandSettings,
  DEFAULT_SETTINGS,
  type Decision,
  destinationOf,
  type InsightInfo,
  type InsightKind,
  type InsightResult,
  type InsightsOverview,
  type InsightsSettings,
  needsAgreement,
  type Preview,
  type QuestionResult,
  type TestResult,
} from '../core/insights/types.ts';
import { valueOn } from '../core/netWorth.ts';
import { getCashFlow } from './cashFlow.ts';
import { getCategories } from './classification.ts';
import { getSetting, inTransaction, setSetting } from './database.ts';
import { ask, describeCommand, findProgram, LlmError, type LlmRequest } from './llm.ts';
import { readItems } from './netWorth.ts';
import { TRANSACTION_VIEW } from './transactions.ts';
import { UserError } from './userError.ts';

const SETTING = 'insights';
const QUESTIONS_KEPT = 20;
/** How far back recurring charges are looked for. */
const RECURRING_DAYS = 800;
const MOST_PAYEES = 8;

type Mode = AppStatus['mode'];

/** What can be saved in Settings, before it is checked. */
export interface SettingsInput extends CommandSettings {
  enabled: boolean;
  /** Set when you agreed, on screen, to where the data goes. */
  agree?: boolean;
}

export function readSettings(db: DatabaseSync, mode: Mode): InsightsSettings {
  const saved = getSetting(db, SETTING);
  if (saved) return { ...DEFAULT_SETTINGS, ...JSON.parse(saved) };
  // The demo's data is made up, so it is ready to try with whatever is installed.
  if (mode === 'demo') return { ...DEFAULT_SETTINGS, enabled: true, kind: firstInstalled() };
  return DEFAULT_SETTINGS;
}

function firstInstalled(): CommandKind {
  return (['claude', 'copilot', 'ollama'] as const).find((name) => findProgram(name)) ?? 'claude';
}

export function saveSettings(db: DatabaseSync, mode: Mode, input: SettingsInput): InsightsSettings {
  const command = checkCommand(input);
  const destination = destinationOf(command);
  let { agreedTo } = readSettings(db, mode);
  if (input.enabled && needsAgreement(command) && mode !== 'demo' && agreedTo !== destination) {
    if (!input.agree) {
      throw new UserError(
        'Agree to where your data goes before turning on Insights with this command.',
      );
    }
    agreedTo = destination;
  }
  const settings: InsightsSettings = { ...command, enabled: input.enabled, agreedTo };
  setSetting(db, SETTING, JSON.stringify(settings));
  return settings;
}

export function isReady(settings: InsightsSettings, mode: Mode): boolean {
  if (!settings.enabled) return false;
  return (
    mode === 'demo' || !needsAgreement(settings) || settings.agreedTo === destinationOf(settings)
  );
}

/** Checks what was entered in Settings. Throws UserError. */
export function checkCommand(input: CommandSettings): CommandSettings {
  if (!COMMAND_KINDS.includes(input.kind)) throw new UserError('Choose a command.');
  const program = input.program?.trim() || null;
  if (input.kind === 'custom' && !program) throw new UserError('Enter the program to run.');
  const whole = (value: number | null, name: string) => {
    if (value === null) return null;
    if (!Number.isSafeInteger(value) || value <= 0)
      throw new UserError(`Enter a ${name} above zero, or leave it empty.`);
    return value;
  };
  if (
    !Number.isSafeInteger(input.timeoutSeconds) ||
    input.timeoutSeconds < 10 ||
    input.timeoutSeconds > 1800
  ) {
    throw new UserError('Enter a time limit between 10 and 1,800 seconds.');
  }
  return {
    kind: input.kind,
    program,
    model: input.model?.trim() || null,
    budgetCents: input.kind === 'claude' ? whole(input.budgetCents, 'spending limit') : null,
    maxAiCredits:
      input.kind === 'copilot' ? whole(input.maxAiCredits, 'limit on AI credits') : null,
    arguments:
      input.kind === 'custom'
        ? input.arguments.map((argument) => argument.trim()).filter(Boolean)
        : [],
    timeoutSeconds: input.timeoutSeconds,
  };
}

/** Changes whenever transactions, categories or balances do, so a result can say it's out of date. */
export function fingerprint(db: DatabaseSync): string {
  const hash = createHash('sha256');
  for (const sql of [
    'SELECT count(*), total(id), total(amount_cents), total(id * pending), max(date) FROM transactions',
    'SELECT count(*), total(balance_cents), max(date) FROM balance_snapshots',
    'SELECT count(*), total(value_cents), max(date) FROM asset_values',
  ]) {
    hash.update(JSON.stringify(Object.values(db.prepare(sql).get() ?? {})));
  }
  // Every category and flow itself, because sums of them can stay the same after a change.
  const classifications = db.prepare(
    'SELECT transaction_id, category_id, flow FROM classifications ORDER BY transaction_id',
  );
  for (const row of classifications.iterate()) {
    hash.update(`${row.transaction_id},${row.category_id ?? ''},${row.flow}\n`);
  }
  return hash.digest('hex').slice(0, 32);
}

/** Runs analyses one at a time, and keeps their results. */
export class Insights {
  readonly #db: DatabaseSync;
  readonly #mode: Mode;
  readonly #runs = new Map<number, { controller: AbortController; ended: Promise<void> }>();

  constructor(db: DatabaseSync, mode: Mode) {
    this.#db = db;
    this.#mode = mode;
    // The app stopped while these ran, so they will never finish.
    db.prepare("UPDATE insights SET status = 'failed', problem = ? WHERE status = 'running'").run(
      'The app stopped before this finished. Run it again.',
    );
  }

  /** Cancels every run and waits for each to record that, so that the database can close. */
  async stop(): Promise<void> {
    const runs = [...this.#runs.values()];
    for (const { controller } of runs) controller.abort();
    await Promise.allSettled(runs.map(({ ended }) => ended));
  }

  overview(): InsightsOverview {
    const db = this.#db;
    const today = localDay(new Date());
    const settings = readSettings(db, this.#mode);
    const months = getCashFlow(db, today.slice(0, 7))
      .months.filter(({ incomeCents, spendingCents }) => incomeCents !== 0 || spendingCents !== 0)
      .map(({ month }) => month)
      .reverse();
    const current = fingerprint(db);
    const uncategorizedIds = db
      .prepare(
        `SELECT transaction_id AS id FROM classifications
         WHERE category_id IS NULL AND flow IN ('income', 'spending')`,
      )
      .all()
      .map(({ id }) => id as number);
    return {
      settings,
      ready: isReady(settings, this.#mode),
      months,
      insights: db
        .prepare('SELECT * FROM insights ORDER BY id DESC')
        .all()
        .map((row) => toInfo(row, current)),
      series: this.#series(today),
      uncategorized: uncategorizedIds.length,
      uncategorizedIds,
    };
  }

  get(id: number): InsightInfo {
    const row = this.#db.prepare('SELECT * FROM insights WHERE id = ?').get(id);
    if (!row) throw new UserError('That result no longer exists. Reload the page.');
    return toInfo(row, fingerprint(this.#db));
  }

  preview(kind: InsightKind, subject: string | null): Preview {
    const analysis = this.#build(kind, subject);
    return {
      instructions: analysis.instructions,
      input: inputText(analysis),
      note:
        kind === 'question'
          ? 'This is the first of two steps. The second sends the question again with what the app counted.'
          : null,
    };
  }

  /** Starts a run and returns its id. It finishes in the background. */
  start(kind: InsightKind, subject: string | null): number {
    const db = this.#db;
    const settings = readSettings(db, this.#mode);
    if (!isReady(settings, this.#mode)) throw new UserError('Turn on Insights in Settings first.');
    if (this.#runs.size > 0) {
      throw new UserError('Another analysis is running. Wait for it to finish, or cancel it.');
    }
    const analysis = this.#build(kind, subject);
    const latest = db.prepare('SELECT max(date) AS day FROM transactions').get()?.day;
    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO insights (kind, subject, data_through, fingerprint, created_at, made_by, status)
         VALUES (?, ?, ?, ?, ?, ?, 'running')`,
      )
      .run(
        kind,
        subject,
        (latest as string | null) ?? localDay(new Date()),
        fingerprint(db),
        new Date().toISOString(),
        describeCommand(settings),
      );
    const id = Number(lastInsertRowid);
    const controller = new AbortController();
    const started = Date.now();
    const ended = this.#finish(id, kind, subject, settings, analysis, controller.signal)
      .then((status) => {
        const seconds = Math.round((Date.now() - started) / 1000);
        console.log(`Insights: a ${kind} run ${status} after ${seconds} seconds.`);
      })
      .finally(() => this.#runs.delete(id));
    this.#runs.set(id, { controller, ended });
    return id;
  }

  cancel(id: number): void {
    const run = this.#runs.get(id);
    if (!run) throw new UserError('That analysis has already finished.');
    run.controller.abort();
  }

  /**
   * Records what you decided about category suggestions, by transaction id or `rule:<text>`. Null
   * forgets the decision, as when a change is undone.
   */
  decide(id: number, keys: string[], decision: Decision | null): void {
    const db = this.#db;
    inTransaction(db, () => {
      const row = db
        .prepare("SELECT result FROM insights WHERE id = ? AND kind = 'categories'")
        .get(id);
      if (!row?.result) throw new UserError('Those suggestions no longer exist. Reload the page.');
      const result = JSON.parse(row.result as string);
      for (const key of keys) {
        if (decision) result.decisions[key] = decision;
        else delete result.decisions[key];
      }
      db.prepare('UPDATE insights SET result = ? WHERE id = ?').run(JSON.stringify(result), id);
    });
  }

  /** Runs the command with a made-up request, to check that it works. Throws UserError. */
  async test(input: CommandSettings): Promise<TestResult> {
    const settings = checkCommand(input);
    const started = Date.now();
    try {
      const { costUsd } = await attempt(
        settings,
        sampleAnalysis(),
        AbortSignal.timeout(settings.timeoutSeconds * 1000 + 5000),
      );
      return { seconds: Math.round((Date.now() - started) / 1000), cost: describeCost(costUsd) };
    } catch (error) {
      throw new UserError(describeProblem(error, settings));
    }
  }

  async #finish(
    id: number,
    kind: InsightKind,
    subject: string | null,
    settings: InsightsSettings,
    analysis: Analysis<unknown>,
    signal: AbortSignal,
  ): Promise<string> {
    const db = this.#db;
    try {
      const { result, facts, costUsd } =
        kind === 'question'
          ? await this.#answer(subject ?? '', settings, analysis as Analysis<QueryAnswer>, signal)
          : await attempt(settings, analysis, signal).then(({ value, costUsd }) => ({
              result: value as InsightResult,
              facts: analysis.facts,
              costUsd,
            }));
      inTransaction(db, () => {
        db.prepare(
          `UPDATE insights SET status = 'done', result = ?, facts = ?, cost_cents = ?, problem = NULL
           WHERE id = ?`,
        ).run(
          JSON.stringify(result),
          JSON.stringify(facts),
          costUsd === null ? null : Math.round(costUsd * 100),
          id,
        );
        this.#prune(id, kind, subject, true);
      });
      return 'finished';
    } catch (error) {
      const cancelled = error instanceof LlmError && error.code === 'CANCELLED';
      if (
        !(error instanceof LlmError || error instanceof CheckError || error instanceof UserError)
      ) {
        // Only the kind of error, because its message could quote the data.
        console.error(`Insights: a ${kind} run failed unexpectedly (${(error as Error)?.name}).`);
      }
      inTransaction(db, () => {
        db.prepare('UPDATE insights SET status = ?, problem = ? WHERE id = ?').run(
          cancelled ? 'cancelled' : 'failed',
          describeProblem(error, settings),
          id,
        );
        this.#prune(id, kind, subject, false);
      });
      return cancelled
        ? 'was cancelled'
        : `failed (${error instanceof LlmError ? error.code : 'CHECK'})`;
    }
  }

  /** A question takes two steps: the LLM writes a query, and then explains what it found. */
  async #answer(
    question: string,
    settings: InsightsSettings,
    analysis: Analysis<QueryAnswer>,
    signal: AbortSignal,
  ): Promise<{ result: QuestionResult; facts: Fact[]; costUsd: number | null }> {
    const first = await attempt(settings, analysis, signal);
    const { query, reason } = first.value;
    if (!query) {
      const result: QuestionResult = {
        kind: 'question',
        query: null,
        described: null,
        answer: reason,
        rows: [],
        cut: false,
      };
      return { result, facts: [], costUsd: first.costUsd };
    }
    const names = new Map(getCategories(this.#db).map(({ id, name }) => [id, name]));
    const described = describeQuery(query, names, formatDay);
    const found = runQuery(this.#db, query);
    const second = await attempt(settings, answerAnalysis(question, described, found), signal);
    const costUsd =
      first.costUsd === null && second.costUsd === null
        ? null
        : (first.costUsd ?? 0) + (second.costUsd ?? 0);
    return {
      result: {
        kind: 'question',
        query,
        described,
        answer: second.value.answer,
        rows: second.value.rows,
        cut: found.cut,
      },
      facts: second.value.facts,
      costUsd,
    };
  }

  /** Keeps the newest result for each month, the newest of the others, and the newest questions. */
  #prune(id: number, kind: InsightKind, subject: string | null, done: boolean): void {
    const db = this.#db;
    if (kind === 'question') {
      db.prepare(
        `DELETE FROM insights WHERE kind = 'question' AND id NOT IN (
           SELECT id FROM insights WHERE kind = 'question' ORDER BY id DESC LIMIT ?)`,
      ).run(QUESTIONS_KEPT);
      return;
    }
    // A failed run leaves the last good result in place.
    const statuses = done ? "('done', 'failed', 'cancelled')" : "('failed', 'cancelled')";
    db.prepare(
      `DELETE FROM insights WHERE kind = ? AND subject IS ? AND id <> ? AND status IN ${statuses}`,
    ).run(kind, subject, id);
  }

  #build(kind: InsightKind, subject: string | null): Analysis<unknown> {
    const db = this.#db;
    const today = localDay(new Date());
    switch (kind) {
      case 'month':
        return monthAnalysis(this.#monthData(subject ?? '', today));
      case 'recurring': {
        const fees = db
          .prepare(
            `WITH ${TRANSACTION_VIEW}
             SELECT id, date, coalesce(merchant, description) AS description, -amount_cents AS cents
             FROM view WHERE category_id = 'fees' AND flow = 'spending' AND date >= ?
             ORDER BY date DESC LIMIT 100`,
          )
          .all(addDays(today, -365)) as unknown as {
          id: number;
          date: string;
          description: string;
          cents: number;
        }[];
        return recurringAnalysis(this.#series(today), fees);
      }
      case 'categories': {
        const labels = this.#accountLabels();
        const rows = db
          .prepare(
            `WITH ${TRANSACTION_VIEW}
             SELECT id, date, amount_cents, description, merchant, account_id FROM view
             WHERE category_id IS NULL AND flow IN ('income', 'spending')
             ORDER BY date DESC, id DESC LIMIT ?`,
          )
          .all(MOST_SUGGESTIONS);
        if (rows.length === 0) throw new UserError('Every transaction already has a category.');
        return categoriesAnalysis(
          rows.map((row) => ({
            id: row.id as number,
            date: row.date as string,
            amountCents: row.amount_cents as number,
            description: row.description as string,
            merchant: row.merchant as string | null,
            account: labels.get(row.account_id as number) ?? 'Account',
          })),
          getCategories(db),
          db.prepare('SELECT id, text, category_id AS categoryId FROM rules').all() as never,
        );
      }
      case 'question': {
        const question = (subject ?? '').trim();
        if (question.length < 3) throw new UserError('Enter a question.');
        const range = db
          .prepare('SELECT min(date) AS first, max(date) AS last FROM transactions')
          .get();
        const accounts = db.prepare('SELECT id, type FROM accounts').all();
        const labels = this.#accountLabels();
        return queryAnalysis({
          question,
          today,
          firstDay: (range?.first as string | null) ?? null,
          lastDay: (range?.last as string | null) ?? null,
          categories: getCategories(db),
          accounts: accounts.map((account) => ({
            label: labels.get(account.id as number) ?? 'Account',
            type: account.type as never,
          })),
        });
      }
    }
  }

  #accountLabels(): Map<number, string> {
    return accountLabels(this.#db.prepare('SELECT id, type, subtype FROM accounts').all() as never);
  }

  #series(today: string): Series[] {
    const spends = this.#db
      .prepare(
        `WITH ${TRANSACTION_VIEW}
         SELECT id, date, -amount_cents AS cents, coalesce(merchant, description) AS payee
         FROM view WHERE flow = 'spending' AND amount_cents < 0 AND pending = 0 AND date >= ?`,
      )
      .all(addDays(today, -RECURRING_DAYS)) as unknown as Parameters<typeof findSeries>[0];
    return findSeries(spends, today);
  }

  #monthData(month: string, today: string): MonthData {
    const db = this.#db;
    const all = getCashFlow(db, today.slice(0, 7)).months;
    const index = all.findIndex((totals) => totals.month === month);
    const totals = all[index];
    if (
      !/^\d{4}-\d{2}$/.test(month) ||
      !totals ||
      (totals.incomeCents === 0 && totals.spendingCents === 0)
    ) {
      throw new UserError('Choose a month that has transactions.');
    }
    const months = all.slice(0, index + 1);
    const { from, to } = daysOf(month, today);
    const yearBefore = `${all[Math.max(0, index - 12)]?.month ?? month}-01`;
    const earlierMonths = Math.min(12, index);
    const spending = `WITH ${TRANSACTION_VIEW} SELECT`;

    const payees = db
      .prepare(
        `${spending} coalesce(merchant, description) AS payee, -sum(amount_cents) AS cents,
           group_concat(id) AS ids
         FROM view WHERE flow = 'spending' AND date BETWEEN ? AND ?
         GROUP BY payee ORDER BY cents DESC LIMIT ?`,
      )
      .all(from, to, MOST_PAYEES);
    const usual = db.prepare(
      `${spending} -sum(amount_cents) AS cents FROM view
       WHERE flow = 'spending' AND coalesce(merchant, description) = ? AND date >= ? AND date < ?`,
    );

    const isFirstMonth = index === 0;
    const newPayees = isFirstMonth
      ? []
      : db
          .prepare(
            `${spending} * FROM (
               SELECT coalesce(merchant, description) AS payee, -sum(amount_cents) AS cents,
                 group_concat(id) AS ids
               FROM view WHERE flow = 'spending' AND date BETWEEN :from AND :to GROUP BY payee
             ) AS month
             WHERE cents > 0 AND NOT EXISTS (
               SELECT 1 FROM transactions t
               WHERE coalesce(t.merchant, t.description) = month.payee AND t.date < :from
             )
             ORDER BY cents DESC LIMIT :most`,
          )
          .all({ from, to, most: MOST_PAYEES });

    const largest = db
      .prepare(
        `${spending} id, date, coalesce(merchant, description) AS payee, category_name,
           -amount_cents AS cents
         FROM view WHERE flow = 'spending' AND amount_cents < 0 AND date BETWEEN ? AND ?
         ORDER BY amount_cents, id LIMIT ?`,
      )
      .all(from, to, MOST_PAYEES);

    return {
      month,
      today,
      months,
      categoryNames: Object.fromEntries(getCategories(db).map(({ id, name }) => [id, name])),
      payees: payees.map((row) => {
        const before = usual.get(row.payee as string, yearBefore, from)?.cents as number | null;
        return {
          name: row.payee as string,
          cents: row.cents as number,
          usualCents: earlierMonths === 0 ? null : Math.round((before ?? 0) / earlierMonths),
          transactionIds: idsOf(row.ids),
        };
      }),
      largest: largest.map((row) => ({
        id: row.id as number,
        date: row.date as string,
        payee: row.payee as string,
        category: row.category_name as string | null,
        cents: row.cents as number,
      })),
      newPayees: newPayees.map((row) => ({
        name: row.payee as string,
        cents: row.cents as number,
        transactionIds: idsOf(row.ids),
      })),
      netWorth: this.#netWorthChange(addDays(from, -1), to, totals.investedCents),
    };
  }

  #netWorthChange(from: string, to: string, investedCents: number): MonthData['netWorth'] {
    const kinds = new Map<string, { startCents: number; endCents: number }>();
    for (const item of readItems(this.#db)) {
      if (!item.info.included) continue;
      const before = valueOn(item, from);
      const after = valueOn(item, to);
      if (!before || !after) continue;
      const kind = kinds.get(item.info.kind) ?? { startCents: 0, endCents: 0 };
      kind.startCents += before.cents;
      kind.endCents += after.cents;
      kinds.set(item.info.kind, kind);
    }
    if (kinds.size === 0) return null;
    return {
      from,
      to,
      investedCents,
      kinds: [...kinds].map(([kind, values]) => ({ kind, ...values })),
    };
  }
}

function idsOf(text: unknown): number[] {
  return String(text ?? '')
    .split(',')
    .filter(Boolean)
    .slice(0, 20)
    .map(Number);
}

/** An answer that still failed its checks after asking again. */
class CheckError extends Error {}

/** Asks, checks the answer, and asks once more if it can't be used. */
async function attempt<T>(
  settings: CommandSettings,
  analysis: Analysis<T>,
  signal: AbortSignal,
): Promise<{ value: T; costUsd: number | null }> {
  let problem: string | undefined;
  let costUsd: number | null = null;
  for (let tries = 1; ; tries++) {
    try {
      const answer = await ask(settings, requestFor(analysis, problem), signal);
      if (answer.costUsd !== null) costUsd = (costUsd ?? 0) + answer.costUsd;
      const mismatched = mismatch(answer.json, analysis.schema);
      if (mismatched) throw new AnswerError(mismatched);
      return { value: analysis.read(answer.json), costUsd };
    } catch (error) {
      const isBadAnswer =
        error instanceof AnswerError || (error instanceof LlmError && error.code === 'NOT_JSON');
      if (!isBadAnswer) throw error;
      if (tries >= 2) throw error instanceof AnswerError ? new CheckError() : error;
      problem = error instanceof AnswerError ? error.message : "It wasn't a single JSON object.";
    }
  }
}

function requestFor(analysis: Analysis<unknown>, retry: string | undefined): LlmRequest {
  const input = inputText(analysis);
  return {
    instructions: analysis.instructions,
    input: retry ? `${input}\n\n${retryText(retry)}` : input,
    schema: analysis.schema,
    whole: wholePrompt(analysis, retry),
  };
}

const NAMES: Record<CommandKind, string> = {
  claude: 'Claude Code',
  copilot: 'GitHub Copilot',
  ollama: 'Ollama',
  custom: 'the program',
};

/**
 * What went wrong, in words that say what to do. Never what the command printed. `env` is where the
 * command's environment came from, since a token there takes the place of the CLI's own sign-in.
 */
export function describeProblem(
  error: unknown,
  settings: CommandSettings,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (error instanceof UserError) return error.message;
  if (error instanceof CheckError) {
    return "The answer included something the app couldn't check, such as a figure it didn't work out itself, even after asking again. Try again, or try another model.";
  }
  if (!(error instanceof LlmError)) return 'Something went wrong. Check the terminal for details.';
  const name =
    settings.kind === 'custom' ? (settings.program ?? NAMES.custom) : NAMES[settings.kind];
  switch (error.code) {
    case 'NOT_FOUND':
      return settings.kind === 'custom'
        ? `Finance Tracker couldn't find ${name}. Check the program in Settings.`
        : `Finance Tracker couldn't find ${name}. Install it, or enter where it is in Settings.`;
    case 'CMD_FILE':
      return `${name} is started by a .cmd or .bat file, which Finance Tracker won't run. Enter the path to the program itself in Settings.`;
    case 'SIGNED_OUT':
      // Claude Code prefers this token to its own sign-in, so signing in again wouldn't help.
      if (settings.kind === 'claude' && env.CLAUDE_CODE_OAUTH_TOKEN) {
        return 'Claude Code rejected the token in the CLAUDE_CODE_OAUTH_TOKEN environment variable, which it uses instead of its own sign-in. Make a new one with "claude setup-token", or remove the variable, then restart Finance Tracker from a new terminal.';
      }
      return `${name} isn't signed in, or its sign-in has expired. Run it in a terminal to sign in again.`;
    case 'NO_MODEL':
      return 'Choose a model for Ollama in Settings.';
    case 'TIMED_OUT':
      return `${name} didn't finish within ${settings.timeoutSeconds} seconds. Try again, or allow longer in Settings.`;
    case 'CANCELLED':
      return 'Cancelled.';
    case 'EXIT':
      return `${name} stopped with exit code ${error.exitCode ?? 'unknown'}. Run it in a terminal to see why, for example whether it's signed in.`;
    case 'LIMIT':
      return 'The run reached the spending limit set in Settings.';
    case 'REFUSED':
      return `${name} reported a problem instead of an answer. Run it in a terminal to check that it works and is signed in.`;
    case 'NOT_JSON':
      return `${name}'s answer wasn't in the form the app needs, even after asking again. Try again, or try another model.`;
  }
}

function describeCost(dollars: number | null): string | null {
  if (dollars === null) return null;
  return dollars < 0.01 ? 'Under $0.01' : `$${dollars.toFixed(2)}`;
}

const dayFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
function formatDay(day: string): string {
  return dayFormat.format(new Date(`${day}T00:00:00Z`));
}

function toInfo(row: Record<string, unknown>, current: string): InsightInfo {
  return {
    id: row.id as number,
    kind: row.kind as InsightKind,
    subject: row.subject as string | null,
    dataThrough: row.data_through as string,
    createdAt: row.created_at as string,
    madeBy: row.made_by as string,
    status: row.status as InsightInfo['status'],
    result: row.result ? JSON.parse(row.result as string) : null,
    facts: row.facts ? JSON.parse(row.facts as string) : [],
    costCents: row.cost_cents as number | null,
    problem: row.problem as string | null,
    outOfDate: row.status === 'done' && row.fingerprint !== current,
  };
}

/** Runs a question's query on this computer. */
export function runQuery(db: DatabaseSync, query: Query): QueryResult {
  const values: Record<string, SQLInputValue> = { from: query.from, to: query.to };
  const where = ['date >= :from', 'date <= :to'];
  const listOf = (name: string, items: SQLInputValue[]) => {
    items.forEach((item, index) => {
      values[`${name}${index}`] = item;
    });
    return items.map((_, index) => `:${name}${index}`).join(', ');
  };
  const flows = query.flows.length > 0 ? query.flows : ['income', 'spending', 'investing'];
  where.push(`flow IN (${listOf('flow', flows)})`);
  if (query.categoryIds.length > 0)
    where.push(`category_id IN (${listOf('category', query.categoryIds)})`);
  const labels = accountLabels(db.prepare('SELECT id, type, subtype FROM accounts').all() as never);
  const byLabel = new Map([...labels].map(([id, label]) => [label, id]));
  if (query.accounts.length > 0) {
    where.push(
      `account_id IN (${listOf(
        'account',
        query.accounts.map((label) => byLabel.get(label) ?? -1),
      )})`,
    );
  }
  if (query.payeeText.length > 0) {
    const patterns = query.payeeText.map((words) => `%${words.replace(/[\\%_]/g, '\\$&')}%`);
    const names = listOf('payee', patterns).split(', ');
    where.push(
      `(${names.map((name) => `description LIKE ${name} ESCAPE '\\' OR merchant LIKE ${name} ESCAPE '\\'`).join(' OR ')})`,
    );
  }
  // Spending reads better as money spent than as money out.
  const sign = flows.every((flow) => flow === 'spending') ? -1 : 1;
  const filter = `WITH ${TRANSACTION_VIEW} SELECT %s FROM view WHERE ${where.join(' AND ')}`;
  const select = (columns: string, rest = '') =>
    db.prepare(`${filter.replace('%s', columns)} ${rest}`).all(values);

  if (query.measure === 'list') {
    const rows = select(
      'date, coalesce(merchant, description) AS payee, amount_cents',
      `ORDER BY date DESC, id DESC LIMIT ${MOST_ROWS + 1}`,
    );
    const total = select('coalesce(sum(amount_cents), 0) AS cents')[0]?.cents as number;
    return {
      rows: rows.slice(0, MOST_ROWS).map((row) => ({
        label: `${formatDay(row.date as string)}, ${row.payee as string}`,
        value: sign * (row.amount_cents as number),
        unit: 'cents',
      })),
      total: { label: 'Total of every matching transaction', value: sign * total, unit: 'cents' },
      cut: rows.length > MOST_ROWS,
    };
  }

  const groups: Record<Query['groupBy'], string> = {
    none: "'all'",
    month: 'substr(date, 1, 7)',
    year: 'substr(date, 1, 4)',
    category: "coalesce(category_name, 'Uncategorized')",
    payee: 'coalesce(merchant, description)',
    account: 'account_id',
  };
  // How many months a group's average is over: a month is one, and a year is its months in range.
  const monthsOf = (name?: string) => {
    if (name === undefined || query.groupBy === 'none') return monthsBetween(query.from, query.to);
    if (query.groupBy === 'month') return 1;
    if (query.groupBy === 'year') {
      const from = query.from > `${name}-01-01` ? query.from : `${name}-01-01`;
      const to = query.to < `${name}-12-31` ? query.to : `${name}-12-31`;
      return monthsBetween(from, to);
    }
    return monthsBetween(query.from, query.to);
  };
  const measure = (cents: number, count: number, name?: string) =>
    query.measure === 'count'
      ? count
      : query.measure === 'average'
        ? Math.round((sign * cents) / monthsOf(name))
        : sign * cents;
  const unit = query.measure === 'count' ? 'count' : 'cents';
  const found = select(
    `${groups[query.groupBy]} AS name, coalesce(sum(amount_cents), 0) AS cents, count(*) AS n`,
    'GROUP BY name',
  ).map((row) => ({
    name: String(row.name),
    value: measure(row.cents as number, row.n as number, String(row.name)),
  }));
  const isTime = query.groupBy === 'month' || query.groupBy === 'year';
  found.sort((a, b) =>
    isTime ? a.name.localeCompare(b.name) : Math.abs(b.value) - Math.abs(a.value),
  );

  const measureName = {
    sum: 'Total',
    count: 'Number of transactions',
    average: 'Average a month',
    list: '',
  }[query.measure];
  const label = (name: string) => {
    if (query.groupBy === 'none') return measureName;
    if (query.groupBy === 'month') return monthName(name);
    if (query.groupBy === 'account') return labels.get(Number(name)) ?? 'Account';
    return name;
  };
  const rows: QueryRow[] = found
    .slice(0, MOST_ROWS)
    .map(({ name, value }) => ({ label: label(name), value, unit }));
  const all = select('coalesce(sum(amount_cents), 0) AS cents, count(*) AS n')[0];
  const total: QueryRow | null =
    query.groupBy === 'none' || found.length < 2
      ? null
      : {
          label: `${measureName}, all together`,
          value: measure(all?.cents as number, all?.n as number),
          unit,
        };
  if (query.groupBy === 'none' && rows.length === 0) {
    rows.push({ label: measureName, value: 0, unit });
  }
  return { rows, total, cut: found.length > MOST_ROWS };
}

function monthsBetween(from: string, to: string): number {
  const [fromYear = 0, fromMonth = 0] = from.split('-').map(Number);
  const [toYear = 0, toMonth = 0] = to.split('-').map(Number);
  return Math.max(1, (toYear - fromYear) * 12 + toMonth - fromMonth + 1);
}
