import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import type { Category } from '../core/classify.ts';
import { localDay } from '../core/day.ts';
import { type Fact, splitText } from '../core/insights/facts.ts';
import type { Series } from '../core/insights/recurring.ts';
import type {
  CategoriesResult,
  InsightInfo,
  InsightKind,
  InsightsOverview,
  MonthResult,
  Preview,
  QuestionResult,
  RecurringResult,
  SuggestedRule,
  Suggestion,
} from '../core/insights/types.ts';
import { addressOf } from './address.ts';
import {
  cancelInsight,
  decideSuggestions,
  getInsights,
  getRuleReach,
  messageFor,
  previewInsight,
  runInsight,
  saveRule,
  setCategories,
  undo,
} from './client.ts';
import { announce } from './focus.ts';
import {
  capitalize,
  formatDateTime,
  formatDay,
  formatMoney,
  formatMonth,
  formatPercent,
} from './format.ts';
import { type Result, ResultBar } from './ResultBar.tsx';

const CURRENCY = 'USD';
/** How often a running analysis is checked on. */
const POLL_MS = 2000;

interface Props {
  categories: Category[];
  version: string;
  /** Which tab to show, as `tab=recurring`. */
  query: string;
}

export function Insights({ categories, version, query }: Props) {
  const [overview, setOverview] = useState<InsightsOverview>();
  const [problem, setProblem] = useState<string>();

  const load = useCallback(async () => {
    try {
      setOverview(await getInsights());
      setProblem(undefined);
    } catch (error) {
      setProblem(messageFor(error));
    }
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: new data can make results out of date
  useEffect(() => {
    void load();
  }, [load, version]);

  const isRunning = overview?.insights.some(({ status }) => status === 'running') ?? false;
  useEffect(() => {
    if (!isRunning) return;
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [isRunning, load]);

  if (problem) {
    return (
      <p className="warning" role="alert">
        {problem}
      </p>
    );
  }
  if (!overview) return null;

  const heading = (
    <div className="intro">
      <h1>Insights</h1>
      <p>
        An AI tool you pick in <a href={addressOf('settings', '')}>Settings</a> reads your
        transactions and tells you what stands out.
      </p>
    </div>
  );

  if (!overview.settings.enabled || !overview.ready) {
    return (
      <>
        {heading}
        <section className="section narrow">
          <h2>
            {overview.settings.enabled ? 'Agree to where your data goes' : 'Insights are off'}
          </h2>
          <p>
            Choose an AI tool, such as Claude Code or GitHub Copilot, and turn on Insights in
            Settings. You can see what would be sent before each run.
          </p>
          <a className="button primary" href={addressOf('settings', '')}>
            Set up Insights in Settings
          </a>
        </section>
      </>
    );
  }

  const run = { overview, isRunning, onChange: load };
  const requested = new URLSearchParams(query).get('tab');
  const chosen = TABS.find(({ name }) => name === requested)?.name ?? 'month';
  const running = new Set(
    overview.insights.filter(({ status }) => status === 'running').map(({ kind }) => kind),
  );
  return (
    <>
      {heading}
      <nav className="tabs" aria-label="Insights">
        {TABS.map(({ name, label }) => (
          <a
            key={name}
            data-label={label}
            href={addressOf('insights', name === 'month' ? '' : `tab=${name}`)}
            aria-current={name === chosen ? 'page' : undefined}
          >
            {label}
            {running.has(name) && <span className="busy"> · running</span>}
          </a>
        ))}
      </nav>
      {/* Every tab stays mounted, so that a chosen month or a typed question outlasts a switch. */}
      <div className="insights">
        <div hidden={chosen !== 'month'}>
          <MonthSection {...run} />
        </div>
        <div hidden={chosen !== 'recurring'}>
          <RecurringSection {...run} />
        </div>
        <div hidden={chosen !== 'categories'}>
          <CategoriesSection {...run} categories={categories} />
        </div>
        <div hidden={chosen !== 'question'}>
          <QuestionSection {...run} />
        </div>
      </div>
    </>
  );
}

/** Each analysis has a tab, named after its kind so that a running one can be marked. */
const TABS: { name: InsightKind; label: string }[] = [
  { name: 'month', label: 'Month in review' },
  { name: 'recurring', label: 'Recurring charges' },
  { name: 'categories', label: 'Categories' },
  { name: 'question', label: 'Questions' },
];

interface SectionProps {
  overview: InsightsOverview;
  /** Whether any analysis is running, since only one can run at a time. */
  isRunning: boolean;
  onChange: () => Promise<void>;
}

/** The newest result for a kind and subject, and the newest that worked. */
function resultsFor(overview: InsightsOverview, kind: InsightKind, subject: string | null) {
  const matching = overview.insights.filter(
    (insight) => insight.kind === kind && insight.subject === subject,
  );
  return { latest: matching[0], done: matching.find(({ status }) => status === 'done') };
}

/** Puts the app's own figures where the LLM wrote placeholders. */
function FactText({ text, facts }: { text: string; facts: Fact[] }) {
  return (
    <>
      {splitText(text, facts).map((part, index) =>
        part.fact ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts never move
          <b key={index} className="fact" title={part.fact.label}>
            {formatFact(part.fact)}
          </b>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts never move
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}

function formatFact({ value, unit }: Pick<Fact, 'value' | 'unit'>): string {
  if (unit === 'percent') return formatPercent(value);
  if (unit === 'count') return new Intl.NumberFormat().format(value);
  return formatMoney(value, CURRENCY);
}

function transactionsLink(ids: number[]): string {
  return addressOf('transactions', `ids=${ids.join(',')}`);
}

function countOf(count: number, one: string, many: string): string {
  return `${new Intl.NumberFormat().format(count)} ${count === 1 ? one : many}`;
}

interface RunProps extends SectionProps {
  kind: InsightKind;
  subject: string | null;
  /** Such as "Review this month". */
  action: string;
  disabled?: boolean;
}

/** When a result was made and by what, and the buttons to run it again, cancel it or preview it. */
function RunControls({ overview, isRunning, onChange, kind, subject, action, disabled }: RunProps) {
  const { latest, done } = resultsFor(overview, kind, subject);
  const [problem, setProblem] = useState<string>();
  const [preview, setPreview] = useState<Preview | string>();
  const [isPreviewOpen, setPreviewOpen] = useState(false);

  // A preview is for one subject.
  // biome-ignore lint/correctness/useExhaustiveDependencies: cleared when the subject changes
  useEffect(() => {
    setPreview(undefined);
    setPreviewOpen(false);
  }, [subject]);

  const attempt = async (work: () => Promise<unknown>) => {
    try {
      await work();
      setProblem(undefined);
      await onChange();
    } catch (error) {
      setProblem(messageFor(error));
    }
  };

  const openPreview = async (open: boolean) => {
    setPreviewOpen(open);
    if (!open || preview) return;
    try {
      setPreview(await previewInsight(kind, subject));
    } catch (error) {
      setPreview(messageFor(error));
    }
  };

  const running = latest?.status === 'running' ? latest : undefined;
  return (
    <div className="run">
      {done && <MadeBy insight={done} />}
      {latest && latest !== done && latest.status !== 'running' && (
        <p className={latest.status === 'failed' ? 'problem' : 'note'} role="status">
          {latest.status === 'failed' && <strong>The last run didn't work. </strong>}
          {latest.problem}
        </p>
      )}
      <div className="inline">
        {running ? (
          <>
            <p role="status" className="busy">
              Running… This can take a minute or two.
            </p>
            <button type="button" onClick={() => attempt(() => cancelInsight(running.id))}>
              Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            className={done ? undefined : 'primary'}
            disabled={isRunning || disabled}
            onClick={() => attempt(() => runInsight(kind, subject))}
          >
            {done ? 'Run again' : action}
          </button>
        )}
      </div>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {!disabled && (
        <details open={isPreviewOpen} onToggle={(event) => openPreview(event.currentTarget.open)}>
          <summary>Show what will be sent</summary>
          {typeof preview === 'string' && <p className="problem">{preview}</p>}
          {typeof preview === 'object' && (
            <div className="preview">
              {preview.note && <p>{preview.note}</p>}
              <h3>Instructions</h3>
              <pre>{preview.instructions}</pre>
              <h3>Your data</h3>
              <pre>{preview.input}</pre>
            </div>
          )}
        </details>
      )}
    </div>
  );
}

function MadeBy({ insight }: { insight: InsightInfo }) {
  return (
    <p className="note">
      Made {formatDateTime(insight.createdAt)} by {insight.madeBy}, from transactions through{' '}
      {formatDay(insight.dataThrough)}.
      {insight.outOfDate && (
        <>
          {' '}
          <strong>Your data has changed since.</strong>
        </>
      )}
    </p>
  );
}

/** Part of a tab: what to act on, or what is only worth knowing. */
function Group({
  title,
  empty,
  isEmpty = false,
  children,
}: {
  title: string;
  /** What to say when there is nothing in it. */
  empty?: string;
  isEmpty?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="group">
      <h3>{title}</h3>
      {isEmpty ? <p className="note">{empty}</p> : children}
    </div>
  );
}

function Points({ points, facts }: { points: MonthResult['points']; facts: Fact[] }) {
  return (
    <ul className="points">
      {points.map((point) => (
        <li key={point.text}>
          <FactText text={point.text} facts={facts} />
          {point.transactionIds.length > 0 && (
            <>
              {' '}
              <a href={transactionsLink(point.transactionIds)}>
                See {point.transactionIds.length === 1 ? 'it' : 'them'}
              </a>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function MonthSection(props: SectionProps) {
  const { months } = props.overview;
  // The month under way is still incomplete, so the one before it comes first.
  const [month, setMonth] = useState(() => {
    const current = localDay(new Date()).slice(0, 7);
    return months.find((choice) => choice < current) ?? months[0] ?? '';
  });
  const { done } = resultsFor(props.overview, 'month', month);
  const result = done?.result as MonthResult | undefined;
  const attention = result?.points.filter(({ tone }) => tone === 'attention') ?? [];
  const others = result?.points.filter(({ tone }) => tone !== 'attention') ?? [];

  return (
    <section className="section">
      <div className="title">
        <h2>Month in review</h2>
        <label className="inline">
          <span className="visually-hidden">Month</span>
          <select value={month} onChange={(event) => setMonth(event.target.value)}>
            {months.map((choice) => (
              <option key={choice} value={choice}>
                {formatMonth(choice)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {months.length === 0 && <p>There are no transactions to review yet.</p>}
      {result && done && (
        <div className="review-text">
          <p className="headline">
            <FactText text={result.headline} facts={done.facts} />
          </p>
          <Group
            title="Worth a look"
            empty="Nothing this month needs a look."
            isEmpty={attention.length === 0}
          >
            <Points points={attention} facts={done.facts} />
          </Group>
          {others.length > 0 && (
            <Group title="Also this month">
              <Points points={others} facts={done.facts} />
            </Group>
          )}
        </div>
      )}
      <RunControls
        {...props}
        kind="month"
        subject={month}
        action={`Review ${formatMonth(month)}`}
        disabled={months.length === 0}
      />
    </section>
  );
}

const STATUS: Record<Series['status'], string> = {
  active: '',
  stopped: 'Stopped',
  increased: 'Went up',
  decreased: 'Went down',
};

/** Recurring charges, with what the last run said about each. */
function SeriesList({
  series,
  names,
  done,
}: {
  series: Series[];
  names: Map<string, string>;
  done: InsightInfo | undefined;
}) {
  const result = done?.result as RecurringResult | undefined;
  return (
    <ul className="lines recurring">
      {series.map((one) => {
        const note = result?.series[one.key]?.note;
        return (
          <li key={one.key}>
            <span>
              <a href={transactionsLink(one.transactionIds)}>{names.get(one.key)}</a>
              <small>
                {capitalize(one.cadence)}
                {one.status === 'stopped'
                  ? `, last on ${formatDay(one.lastDate)}`
                  : `, next about ${formatDay(one.nextDate)}`}
                {one.previousCents !== null && `, was ${formatMoney(one.previousCents, CURRENCY)}`}
              </small>
              {note && done && (
                <small className="said">
                  <FactText text={note} facts={done.facts} />
                </small>
              )}
            </span>
            {STATUS[one.status] && <span className="badge">{STATUS[one.status]}</span>}
            <span className="amount">{formatMoney(one.lastCents, CURRENCY)}</span>
          </li>
        );
      })}
    </ul>
  );
}

function RecurringSection(props: SectionProps) {
  const { series } = props.overview;
  const { done } = resultsFor(props.overview, 'recurring', null);
  const result = done?.result as RecurringResult | undefined;
  const active = series.filter(({ status }) => status !== 'stopped');
  const yearly = active.reduce((sum, { yearlyCents }) => sum + yearlyCents, 0);
  const names = new Map(series.map(({ key, payee }) => [key, result?.series[key]?.name ?? payee]));
  const flagged = series.filter(({ key }) => result?.series[key]?.worthALook);
  const others = series.filter(({ key }) => !result?.series[key]?.worthALook);

  return (
    <section className="section">
      <div className="title">
        <h2>Recurring charges</h2>
        {active.length > 0 && <strong>{formatMoney(yearly, CURRENCY)} a year</strong>}
      </div>
      {series.length === 0 ? (
        <p>No charges repeat at a steady interval yet.</p>
      ) : (
        <p>
          The app found {countOf(series.length, 'charge', 'charges')} that repeat at a steady
          interval.{' '}
          {result
            ? 'The names and notes are from the last run.'
            : 'Run the analysis to name them and point out what is worth a look.'}
        </p>
      )}
      {result && done && (
        <Group
          title="Worth a look"
          empty="None of these charges needs a look."
          isEmpty={flagged.length === 0 && result.overlaps.length === 0 && !result.fees}
        >
          {flagged.length > 0 && <SeriesList series={flagged} names={names} done={done} />}
          {(result.overlaps.length > 0 || result.fees) && (
            <div className="review-text">
              {result.overlaps.map((overlap) => (
                <p key={overlap.keys.join()}>
                  <strong>
                    {overlap.keys.map((key) => names.get(key) ?? key).join(' and ')}:{' '}
                  </strong>
                  <FactText text={overlap.note} facts={done.facts} />
                </p>
              ))}
              {result.fees && (
                <p>
                  <strong>Fees: </strong>
                  <FactText text={result.fees} facts={done.facts} />
                </p>
              )}
            </div>
          )}
        </Group>
      )}
      {others.length > 0 &&
        (result ? (
          <Group title="Other charges">
            <SeriesList series={others} names={names} done={done} />
          </Group>
        ) : (
          <SeriesList series={others} names={names} done={done} />
        ))}
      <RunControls
        {...props}
        kind="recurring"
        subject={null}
        action="Look over these charges"
        disabled={series.length === 0}
      />
    </section>
  );
}

/** How many transactions a suggested rule would change, from the app's own rule preview. */
function RuleReachNote({ rule, version }: { rule: SuggestedRule; version: unknown }) {
  const [count, setCount] = useState<number | null>();

  // biome-ignore lint/correctness/useExhaustiveDependencies: new data can change the reach
  useEffect(() => {
    let isCurrent = true;
    getRuleReach(rule.text, rule.categoryId).then(
      (reach) => isCurrent && setCount(reach.count),
      () => isCurrent && setCount(null),
    );
    return () => {
      isCurrent = false;
    };
  }, [rule.text, rule.categoryId, version]);

  return (
    <small>
      {count === undefined
        ? 'A rule. Working out what it would change…'
        : count === null
          ? "A rule. Its reach couldn't be worked out."
          : `A rule, which would change ${countOf(count, 'transaction', 'transactions')} now and any like them later`}
    </small>
  );
}

function CategoriesSection(props: SectionProps & { categories: Category[] }) {
  const { overview, categories, onChange } = props;
  const { done } = resultsFor(overview, 'categories', null);
  const result = done?.result as CategoriesResult | undefined;
  const [outcome, setOutcome] = useState<Result & { keys?: string[] }>();
  const [problem, setProblem] = useState<string>();
  const names = new Map(categories.map(({ id, name }) => [id, name]));

  const attempt = async (work: () => Promise<Result & { keys?: string[] }>) => {
    try {
      setOutcome(await work());
      setProblem(undefined);
      await onChange();
    } catch (error) {
      setProblem(messageFor(error));
    }
  };

  const accept = (chosen: Suggestion[]) =>
    attempt(async () => {
      if (!done) throw new Error();
      const changes = chosen.flatMap(({ transactionId: id, categoryId }) =>
        categoryId ? [{ id, categoryId }] : [],
      );
      const { undoId } = await setCategories(changes);
      const keys = changes.map(({ id }) => String(id));
      await decideSuggestions(done.id, keys, 'accepted');
      return { message: `Set ${countOf(changes.length, 'category', 'categories')}.`, undoId, keys };
    });

  const reject = (keys: string[]) =>
    attempt(async () => {
      if (!done) throw new Error();
      await decideSuggestions(done.id, keys, 'rejected');
      return { message: 'Left it as it is.' };
    });

  const addRule = (rule: SuggestedRule) =>
    attempt(async () => {
      if (!done) throw new Error();
      const { undoId, changed } = await saveRule(rule.text, rule.categoryId);
      const keys = [`rule:${rule.text}`];
      await decideSuggestions(done.id, keys, 'accepted');
      const reach =
        changed === 1 ? 'It changed 1 transaction.' : `It changed ${changed} transactions.`;
      return { message: `Added the rule for ${rule.text}. ${reach}`, undoId, keys };
    });

  const undoOutcome = async (undoId: number) => {
    const keys = outcome?.keys ?? [];
    await attempt(async () => {
      await undo(undoId);
      if (done) await decideSuggestions(done.id, keys, null);
      return { message: 'Undone.' };
    });
  };

  // A transaction categorized since, by a rule or on another screen, needs nothing more.
  const stillOpen = new Set(overview.uncategorizedIds);
  const open = result?.suggestions.filter(
    ({ transactionId }) => !result.decisions[String(transactionId)] && stillOpen.has(transactionId),
  );
  const confident = open?.filter(({ categoryId, confident }) => categoryId && confident) ?? [];
  const rules = result?.rules.filter(({ text }) => !result.decisions[`rule:${text}`]) ?? [];
  const decidedRules = result?.rules.filter(({ text }) => result.decisions[`rule:${text}`]) ?? [];
  const decided =
    result?.suggestions.filter(({ transactionId }) => result.decisions[String(transactionId)]) ??
    [];

  return (
    <section className="section">
      <div className="title">
        <h2>Uncategorized</h2>
        <strong>{countOf(overview.uncategorized, 'transaction', 'transactions')}</strong>
      </div>
      {overview.uncategorized === 0 && !result && <p>Every transaction has a category.</p>}
      {result && (
        <Group
          title="To decide"
          empty="You've gone through every suggestion from the last run."
          isEmpty={open?.length === 0 && rules.length === 0}
        >
          {rules.length > 0 && (
            <ul className="lines">
              {rules.map((rule) => (
                <li key={rule.text}>
                  <span>
                    Always use {names.get(rule.categoryId)} for “{rule.text}”
                    <RuleReachNote rule={rule} version={overview} />
                  </span>
                  <span className="inline">
                    <button type="button" onClick={() => addRule(rule)}>
                      Add the rule
                    </button>
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => reject([`rule:${rule.text}`])}
                    >
                      No
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {open && open.length > 0 && (
            <>
              {confident.length > 1 && (
                <button type="button" onClick={() => accept(confident)}>
                  Accept the {confident.length} likely ones
                </button>
              )}
              <ul className="lines suggestions">
                {open.map((suggestion) => (
                  <li key={suggestion.transactionId}>
                    <span>
                      {suggestion.description}
                      <small>
                        {formatDay(suggestion.date)} ·{' '}
                        {formatMoney(suggestion.amountCents, CURRENCY)}
                      </small>
                      <small>
                        {suggestion.categoryId ? (
                          <>
                            <b>{names.get(suggestion.categoryId)}</b>
                            {suggestion.confident ? '' : ', maybe'}: {suggestion.reason}
                          </>
                        ) : (
                          <>No suggestion: {suggestion.reason}</>
                        )}
                      </small>
                    </span>
                    <span className="inline">
                      {suggestion.categoryId && (
                        <button type="button" onClick={() => accept([suggestion])}>
                          Accept
                        </button>
                      )}
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => reject([String(suggestion.transactionId)])}
                      >
                        {suggestion.categoryId ? 'No' : 'Dismiss'}
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Group>
      )}
      {result && decided.length + decidedRules.length > 0 && (
        <details>
          <summary>Decided ({decided.length + decidedRules.length})</summary>
          <ul className="lines">
            {decidedRules.map((rule) => (
              <li key={rule.text}>
                <span>
                  Always use {names.get(rule.categoryId)} for “{rule.text}”<small>A rule</small>
                </span>
                <span className="note">
                  {result.decisions[`rule:${rule.text}`] === 'accepted' ? 'Added' : 'Not added'}
                </span>
              </li>
            ))}
            {decided.map((suggestion) => (
              <li key={suggestion.transactionId}>
                <span>
                  {suggestion.description}
                  <small>
                    {formatDay(suggestion.date)} · {formatMoney(suggestion.amountCents, CURRENCY)}
                  </small>
                </span>
                <span className="note">
                  {result.decisions[String(suggestion.transactionId)] === 'accepted' &&
                  suggestion.categoryId
                    ? `Set to ${names.get(suggestion.categoryId)}`
                    : 'Left as it was'}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {outcome && (
        <ResultBar
          result={outcome}
          onUndo={undoOutcome}
          onAlways={() => {}}
          onClose={() => setOutcome(undefined)}
        />
      )}
      <RunControls
        {...props}
        kind="categories"
        subject={null}
        action="Suggest categories"
        disabled={overview.uncategorized === 0}
      />
    </section>
  );
}

function QuestionSection(props: SectionProps) {
  const { overview, isRunning, onChange } = props;
  const questions = overview.insights.filter(({ kind }) => kind === 'question');
  const [chosenId, setChosenId] = useState<number>();
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string>();
  const shown = questions.find(({ id }) => id === chosenId) ?? questions[0];

  const ask = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const id = await runInsight('question', text.trim());
      setChosenId(id);
      setText('');
      setProblem(undefined);
      announce('Asked. The answer appears here when it is ready.');
      await onChange();
    } catch (error) {
      setProblem(messageFor(error));
    }
  };

  return (
    <section className="section">
      <h2>Ask a question</h2>
      <form onSubmit={ask}>
        <label>
          Question
          <input
            required
            minLength={3}
            maxLength={500}
            placeholder="How much did we spend on travel each year?"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        <button type="submit" className="primary" disabled={isRunning}>
          Ask
        </button>
      </form>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {shown && <Answer insight={shown} onChange={onChange} />}
      {questions.length > 1 && (
        <details>
          <summary>Earlier questions</summary>
          <ul className="lines">
            {questions.map((question) => (
              <li key={question.id}>
                <span>
                  {question.subject}
                  <small>{formatDateTime(question.createdAt)}</small>
                </span>
                {question !== shown && (
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => setChosenId(question.id)}
                  >
                    Show
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function Answer({ insight, onChange }: { insight: InsightInfo; onChange: () => Promise<void> }) {
  const result = insight.result as QuestionResult | null;
  let body: ReactNode;
  if (insight.status === 'running') {
    body = (
      <div className="inline">
        <p role="status" className="busy">
          Working on it…
        </p>
        <button type="button" onClick={() => cancelInsight(insight.id).then(onChange, onChange)}>
          Cancel
        </button>
      </div>
    );
  } else if (!result) {
    body = (
      <p className={insight.status === 'failed' ? 'problem' : 'note'} role="status">
        {insight.problem}
      </p>
    );
  } else {
    const values = new Map(insight.facts.map((fact) => [fact.id, fact]));
    body = (
      <>
        <p className="headline">
          <FactText text={result.answer} facts={insight.facts} />
        </p>
        {result.described && <p className="note">The app counted: {result.described}.</p>}
        {result.rows.length > 1 && (
          <table className="answer-rows">
            <tbody>
              {result.rows.map((row) => {
                const fact = values.get(row.fact);
                return (
                  <tr key={row.label}>
                    <th scope="row">{row.label}</th>
                    <td className="amount">{fact && formatFact(fact)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {result.cut && <p className="note">Only the first 100 rows are shown.</p>}
        <MadeBy insight={insight} />
      </>
    );
  }
  return (
    <div className="answer" aria-live="polite">
      <h3>{insight.subject}</h3>
      {body}
    </div>
  );
}
