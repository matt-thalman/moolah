import { type FormEvent, type MouseEvent, useEffect, useRef, useState } from 'react';
import type { AppStatus } from '../core/api.ts';
import {
  type CommandKind,
  type CommandSettings,
  DEFAULT_SETTINGS,
  destinationOf,
  needsAgreement,
  type ProgramInfo,
  type InsightsSettings as Saved,
  type TestResult,
} from '../core/insights/types.ts';
import {
  findPrograms,
  getInsightsSettings,
  messageFor,
  saveInsightsSettings,
  testCommand,
} from './client.ts';
import { announce } from './focus.ts';

const KINDS: { kind: CommandKind; name: string; program: string }[] = [
  { kind: 'claude', name: 'Claude Code', program: 'claude' },
  { kind: 'copilot', name: 'GitHub Copilot', program: 'copilot' },
  { kind: 'ollama', name: 'Ollama', program: 'ollama' },
  { kind: 'custom', name: 'Custom command', program: '' },
];

const DESTINATIONS: Record<CommandKind, string> = {
  claude: 'Your data goes to Anthropic, under the terms of your Claude account.',
  copilot: 'Your data goes to GitHub, under the terms of your Copilot plan.',
  ollama: 'Your data stays on this computer.',
  custom: 'Your data goes wherever this program sends it.',
};

const MODEL_HINTS: Record<CommandKind, string> = {
  claude: "Empty uses Claude Code's default, such as sonnet or haiku",
  copilot: "Empty uses Copilot's default",
  ollama: 'Required',
  custom: 'Replaces {model} in the arguments',
};

/** What the form holds, as text, while it's being changed. */
interface Form {
  enabled: boolean;
  kind: CommandKind;
  program: string;
  model: string;
  budget: string;
  credits: string;
  arguments: string;
  timeout: string;
}

function toForm(saved: Saved): Form {
  return {
    enabled: saved.enabled,
    kind: saved.kind,
    program: saved.program ?? '',
    model: saved.model ?? '',
    budget: saved.budgetCents === null ? '' : (saved.budgetCents / 100).toFixed(2),
    credits: saved.maxAiCredits === null ? '' : String(saved.maxAiCredits),
    arguments: saved.arguments.join('\n'),
    timeout: String(saved.timeoutSeconds),
  };
}

function toCommand(form: Form): CommandSettings {
  const wholeCents = (text: string) => (text.trim() ? Math.round(Number(text) * 100) : null);
  return {
    kind: form.kind,
    program: form.program.trim() || null,
    model: form.model.trim() || null,
    budgetCents: form.kind === 'claude' ? wholeCents(form.budget) : null,
    maxAiCredits: form.kind === 'copilot' && form.credits.trim() ? Number(form.credits) : null,
    arguments:
      form.kind === 'custom' ? form.arguments.split('\n').filter((line) => line.trim()) : [],
    timeoutSeconds: Number(form.timeout) || DEFAULT_SETTINGS.timeoutSeconds,
  };
}

export function InsightsSettings({ status }: { status: AppStatus }) {
  const [saved, setSaved] = useState<Saved>();
  const [form, setForm] = useState<Form>();
  const [programs, setPrograms] = useState<ProgramInfo[]>();
  const [problem, setProblem] = useState<string>();
  const [isAsking, setAsking] = useState(false);
  const [test, setTest] = useState<TestResult | string | 'running'>();
  const [message, setMessage] = useState<string>();
  const question = useRef<HTMLHeadingElement>(null);
  const isDemo = status.mode === 'demo';

  useEffect(() => {
    getInsightsSettings().then(
      (loaded) => {
        setSaved(loaded);
        setForm(toForm(loaded));
      },
      (error) => setProblem(messageFor(error)),
    );
    findPrograms().then(setPrograms, () => setPrograms([]));
  }, []);

  if (!form || !saved) {
    return (
      <section className="section">
        <h2>Insights</h2>
        {problem && <p className="problem">{problem}</p>}
      </section>
    );
  }

  const change = (changes: Partial<Form>) => {
    setForm({ ...form, ...changes });
    setTest(undefined);
    setMessage(undefined);
  };
  const command = toCommand(form);
  const found = programs?.find(({ kind }) => kind === form.kind);
  const mustAgree =
    form.enabled && !isDemo && needsAgreement(command) && saved.agreedTo !== destinationOf(command);

  const save = async (agree: boolean) => {
    try {
      const result = await saveInsightsSettings({ ...command, enabled: form.enabled, agree });
      setSaved(result);
      setForm(toForm(result));
      setAsking(false);
      setProblem(undefined);
      setMessage(result.enabled ? 'Saved. Insights are on.' : 'Saved. Insights are off.');
      announce(result.enabled ? 'Saved. Insights are on.' : 'Saved. Insights are off.');
    } catch (error) {
      setProblem(messageFor(error));
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (mustAgree) {
      setAsking(true);
      setTimeout(() => question.current?.focus());
    } else {
      void save(false);
    }
  };

  const runTest = async (event: MouseEvent<HTMLButtonElement>) => {
    // The same checks as Save, so that a limit that isn't a number never becomes no limit.
    if (!event.currentTarget.form?.reportValidity()) return;
    setTest('running');
    try {
      setTest(await testCommand(command));
    } catch (error) {
      setTest(messageFor(error));
    }
  };

  if (isAsking) {
    const name = KINDS.find(({ kind }) => kind === form.kind)?.name;
    return (
      <section className="section consent">
        <h2 ref={question} tabIndex={-1}>
          Send your data to {form.kind === 'custom' ? form.program : name}?
        </h2>
        <p>{DESTINATIONS[form.kind]}</p>
        <p>
          Each run sends what that analysis needs: amounts, dates and categories, and for most
          analyses the descriptions and payees of transactions. Accounts are called “Card 1” or
          “Checking 2”. Institution names, account names and numbers, keys and tokens are never
          sent.
        </p>
        <p>
          Descriptions are sent as they are, so they can include people's names, for example from
          payment apps. You can see exactly what will be sent before each run.
        </p>
        <div className="inline">
          <button type="button" className="primary" onClick={() => save(true)}>
            Agree and turn on
          </button>
          <button type="button" onClick={() => setAsking(false)}>
            Cancel
          </button>
        </div>
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
      </section>
    );
  }

  return (
    <section className="section">
      <h2>Insights</h2>
      <p>
        Insights use an AI command-line tool to review months, recurring charges and categories, and
        to answer questions. The app works out every figure itself.
      </p>
      <form onSubmit={submit}>
        <label className="check">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(event) => change({ enabled: event.target.checked })}
          />
          Turn on Insights
        </label>

        <fieldset className="choices">
          <legend>Command</legend>
          {KINDS.map(({ kind, name }) => {
            const info = programs?.find((program) => program.kind === kind);
            return (
              <label key={kind} className="check">
                <input
                  type="radio"
                  name="kind"
                  checked={form.kind === kind}
                  // A program chosen for another command would get this one's arguments.
                  onChange={() => change({ kind, model: '', program: '', arguments: '' })}
                />
                <span>
                  {name}
                  {kind !== 'custom' && (
                    <small>
                      {!programs
                        ? 'Looking for it…'
                        : info?.path
                          ? `Found${info.version ? `, version ${info.version}` : ''}`
                          : 'Not found on this computer'}
                    </small>
                  )}
                </span>
              </label>
            );
          })}
        </fieldset>

        {form.kind === 'ollama' && (found?.models.length ?? 0) > 0 ? (
          <label>
            Model
            <select value={form.model} onChange={(event) => change({ model: event.target.value })}>
              <option value="">Choose a model</option>
              {found?.models.map((model) => (
                <option key={model}>{model}</option>
              ))}
            </select>
          </label>
        ) : (
          <label>
            Model
            <input
              value={form.model}
              maxLength={200}
              required={form.kind === 'ollama'}
              onChange={(event) => change({ model: event.target.value })}
            />
            <small>{MODEL_HINTS[form.kind]}</small>
          </label>
        )}

        {form.kind === 'claude' && (
          <label>
            Spending limit for each run, in dollars
            <input
              inputMode="decimal"
              pattern="\d*(\.\d{1,2})?"
              value={form.budget}
              onChange={(event) => change({ budget: event.target.value })}
            />
            <small>Only applies when Claude Code bills an API key. Empty means no limit.</small>
          </label>
        )}

        {form.kind === 'copilot' && (
          <label>
            Most AI credits for each run
            <input
              inputMode="numeric"
              pattern="\d*"
              value={form.credits}
              onChange={(event) => change({ credits: event.target.value })}
            />
            <small>Empty means no limit.</small>
          </label>
        )}

        <label>
          Program
          <input
            value={form.program}
            maxLength={1000}
            required={form.kind === 'custom'}
            onChange={(event) => change({ program: event.target.value })}
          />
          <small>
            {form.kind === 'custom'
              ? 'The full path of the program. It gets the prompt on stdin and prints JSON.'
              : `Empty finds ${KINDS.find(({ kind }) => kind === form.kind)?.program} on your PATH.`}
          </small>
        </label>

        {form.kind === 'custom' && (
          <label>
            Arguments, one on each line
            <textarea
              rows={4}
              value={form.arguments}
              onChange={(event) => change({ arguments: event.target.value })}
            />
          </label>
        )}

        <label>
          Time limit, in seconds
          <input
            inputMode="numeric"
            pattern="\d+"
            value={form.timeout}
            onChange={(event) => change({ timeout: event.target.value })}
          />
        </label>

        <p className="note">{DESTINATIONS[form.kind]}</p>

        <div className="inline">
          <button type="submit" className="primary">
            Save
          </button>
          <button type="button" onClick={runTest} disabled={test === 'running'}>
            {test === 'running' ? 'Testing…' : 'Test the command'}
          </button>
        </div>
        <p
          role="status"
          className={typeof test === 'string' && test !== 'running' ? 'problem' : undefined}
        >
          {typeof test === 'object' &&
            `Worked in ${test.seconds} seconds.${test.cost ? ` Cost ${test.cost}.` : ''} The test uses made-up figures.`}
          {typeof test === 'string' && test !== 'running' && test}
          {message}
        </p>
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
      </form>
    </section>
  );
}
