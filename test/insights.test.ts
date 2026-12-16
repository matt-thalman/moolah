import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { AppStatus, CashFlow, TransactionPage } from '../src/core/api.ts';
import { addDays, localDay } from '../src/core/day.ts';
import { checkText, splitText } from '../src/core/insights/facts.ts';
import { accountLabels, describeQuery } from '../src/core/insights/questions.ts';
import { findSeries } from '../src/core/insights/recurring.ts';
import { mismatch, readJson } from '../src/core/insights/schema.ts';
import type {
  CategoriesResult,
  CommandSettings,
  InsightInfo,
  InsightsOverview,
  MonthResult,
  QuestionResult,
  RecurringResult,
} from '../src/core/insights/types.ts';
import { fillWithDemoData } from '../src/server/demo.ts';
import { describeProblem, runQuery } from '../src/server/insights.ts';
import { askOverAcp, claudeArgs, copilotArgs, LlmError, readClaude } from '../src/server/llm.ts';
import { startApp } from './app.ts';
import { temporaryFolder } from './helpers.ts';

const FAKE = fileURLToPath(new URL('./fakeLlm.ts', import.meta.url));

function fakeCommand(mode: string, changes: Partial<CommandSettings> = {}): CommandSettings {
  return {
    kind: 'custom',
    program: process.execPath,
    model: null,
    budgetCents: null,
    maxAiCredits: null,
    arguments: [FAKE, mode],
    timeoutSeconds: 30,
    ...changes,
  };
}

async function demo(t: TestContext, mode = 'answer', appMode: AppStatus['mode'] = 'demo') {
  const app = await startApp(t, undefined, appMode);
  fillWithDemoData(app.store, localDay(new Date()));
  const saved = await app.post('/api/insights/settings', {
    ...fakeCommand(mode),
    enabled: true,
    agree: true,
  });
  assert.equal(saved.statusCode, 200, saved.body);
  const overview = async (): Promise<InsightsOverview> => app.get('/api/insights');
  const run = async (kind: string, subject: string | null = null): Promise<InsightInfo> => {
    const started = await app.post('/api/insights/run', { kind, subject });
    assert.equal(started.statusCode, 202, started.body);
    return finished(started.json().id);
  };
  const finished = async (id: number): Promise<InsightInfo> => {
    for (let waited = 0; waited < 30_000; waited += 50) {
      const info: InsightInfo = await app.get(`/api/insights/${id}`);
      if (info.status !== 'running') return info;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('The run never finished');
  };
  return { ...app, overview, run, finished };
}

/** Every sentence with its placeholders filled in by the app's own figures. */
function filled(text: string, info: InsightInfo): string {
  return splitText(text, info.facts)
    .map((part) => (part.fact ? `[${part.fact.value}]` : part.text))
    .join('');
}

test('Insights stay off until turned on, and you agree before data can go somewhere new', async (t) => {
  const { get, post } = await startApp(t);
  assert.equal((await get('/api/insights/settings')).enabled, false);
  assert.equal(
    (await post('/api/insights/run', { kind: 'recurring', subject: null })).statusCode,
    400,
  );

  const custom = { ...fakeCommand('answer'), enabled: true };
  const refused = await post('/api/insights/settings', custom);
  assert.equal(refused.statusCode, 400);
  assert.match(refused.json().error, /Agree/);
  assert.equal((await post('/api/insights/settings', { ...custom, agree: true })).statusCode, 200);
  assert.equal(((await get('/api/insights')) as InsightsOverview).ready, true);

  // Another program is somewhere else, so it needs agreeing to again. A local model doesn't.
  const other = { ...custom, program: 'another-program' };
  assert.equal((await post('/api/insights/settings', other)).statusCode, 400);
  const ollama = {
    ...fakeCommand('answer', { kind: 'ollama', program: null, arguments: [] }),
    enabled: true,
  };
  assert.equal((await post('/api/insights/settings', ollama)).statusCode, 200);
  assert.equal((await post('/api/insights/settings', custom)).statusCode, 200);

  const missing = await post('/api/insights/settings', { ...custom, kind: 'custom', program: ' ' });
  assert.match(missing.json().error, /Enter the program/);
});

test('a month in review shows only figures that the app worked out', async (t) => {
  const record = join(temporaryFolder(), 'record.json');
  process.env.FAKE_LLM_RECORD = record;
  t.after(() => delete process.env.FAKE_LLM_RECORD);
  const app = await demo(t);
  const { months } = await app.overview();
  const month = months[1] ?? '';
  const info = await app.run('month', month);
  assert.equal(info.status, 'done', info.problem ?? '');
  const result = info.result as MonthResult;

  const cashFlow: CashFlow = await app.get('/api/cash-flow');
  const spending = cashFlow.months.find((totals) => totals.month === month)?.spendingCents;
  const [, figure] = /\{(f\d+)\}/.exec(result.headline) ?? [];
  assert.equal(info.facts.find(({ id }) => id === figure)?.value, spending);
  assert.match(filled(result.headline, info), /^Spending was \[\d+\] in /);
  assert.ok(result.points[1]?.transactionIds.length === 1);

  // The data went on stdin, never in the arguments, and the folder it ran in is gone.
  const seen = JSON.parse(readFileSync(record, 'utf8'));
  assert.deepEqual(seen.argv, [FAKE, 'answer'].slice(1));
  assert.deepEqual(seen.files, []);
  assert.match(seen.prompt, /review of one month/);
  assert.ok(seen.prompt.includes(`"value": "$`));
  assert.equal(existsSync(seen.cwd), false);

  // The newest result for each month is kept.
  await app.run('month', month);
  const kept = (await app.overview()).insights.filter((one) => one.subject === month);
  assert.equal(kept.length, 1);
});

test('a figure the LLM made up is refused, even after asking again', async (t) => {
  const app = await demo(t, 'made-up');
  const info = await app.run('month', (await app.overview()).months[0] ?? '');
  assert.equal(info.status, 'failed');
  assert.match(info.problem ?? '', /couldn't check/);
});

test("an answer that isn't JSON is asked for once more", async (t) => {
  const app = await demo(t, 'bad-once');
  const info = await app.run('recurring');
  assert.equal(info.status, 'done', info.problem ?? '');
});

test('a run can be cancelled, and a failing command says only how it ended', async (t) => {
  const app = await demo(t, 'slow');
  const started = await app.post('/api/insights/run', { kind: 'recurring', subject: null });
  const { id } = started.json();
  assert.equal(
    (await app.post('/api/insights/run', { kind: 'recurring', subject: null })).statusCode,
    400,
  );
  assert.equal((await app.post(`/api/insights/${id}/cancel`)).statusCode, 204);
  assert.equal((await app.finished(id)).status, 'cancelled');

  await app.post('/api/insights/settings', { ...fakeCommand('fail'), enabled: true });
  const failed = await app.run('recurring');
  assert.equal(failed.status, 'failed');
  assert.match(failed.problem ?? '', /exit code 3/);
  // A failure leaves no result in place of the last good one.
  assert.equal(failed.result, null);
});

test('nothing about the data is logged', async (t) => {
  const lines: string[] = [];
  for (const name of ['log', 'error', 'warn'] as const) {
    t.mock.method(console, name, (...args: unknown[]) => lines.push(args.join(' ')));
  }
  const app = await demo(t, 'made-up');
  await app.run('month', (await app.overview()).months[0] ?? '');
  await app.post('/api/insights/settings', { ...fakeCommand('fail'), enabled: true });
  await app.run('recurring');
  assert.ok(lines.length >= 2);
  for (const line of lines)
    assert.match(
      line,
      /^Insights: a (month|recurring) run [a-z ]+(\([A-Z_]+\))? after \d+ seconds\.$/,
    );
});

test('recurring charges in the demo are found, with a price rise and one that stopped', async (t) => {
  const app = await demo(t);
  const { series } = await app.overview();
  const find = (payee: string) => series.find((one) => one.payee === payee);
  assert.equal(find('Melody Stream')?.status, 'increased');
  assert.equal(find('Melody Stream')?.previousCents, 1099);
  assert.equal(find('FitLife Gym')?.status, 'stopped');
  assert.equal(find('Tunewave Music')?.cadence, 'monthly');
  assert.equal(find('CloudVault Storage')?.cadence, 'yearly');
  assert.equal(find('Streamline Video')?.status, 'active');
  // Groceries come every week, and trips twice a year, but their amounts vary too much to be bills.
  assert.equal(find('Green Grocer'), undefined);
  assert.equal(find('Sky High Airlines'), undefined);

  const info = await app.run('recurring');
  const result = info.result as RecurringResult;
  const melody = find('Melody Stream');
  assert.equal(result.series[melody?.key ?? '']?.name, 'Melody Stream (named)');
  assert.equal(result.series[melody?.key ?? '']?.worthALook, true);
  assert.match(filled(result.fees ?? '', info), /^Fees came to \[\d+\]\.$/);
});

test('category suggestions can be accepted together, and undone', async (t) => {
  const app = await demo(t);
  const before = (await app.overview()).uncategorized;
  assert.ok(before >= 9);
  const info = await app.run('categories');
  const result = info.result as CategoriesResult;
  const daycare = result.suggestions.filter((one) => one.categoryId === 'education');
  assert.equal(daycare.length, 6);
  assert.ok(daycare.every((one) => one.confident));
  assert.equal(result.rules[0]?.text, 'Sunrise Daycare');

  const changes = daycare.map(({ transactionId }) => ({
    id: transactionId,
    categoryId: 'education',
  }));
  const accepted = await app.post('/api/transactions/categories', { changes });
  assert.equal(accepted.statusCode, 200);
  const keys = daycare.map(({ transactionId }) => String(transactionId));
  assert.equal(
    (await app.post(`/api/insights/${info.id}/decide`, { keys, decision: 'accepted' })).statusCode,
    204,
  );

  const after = await app.overview();
  assert.equal(after.uncategorized, before - 6);
  const saved = after.insights.find((one) => one.id === info.id);
  assert.equal(
    (saved?.result as CategoriesResult | undefined)?.decisions[keys[0] ?? ''],
    'accepted',
  );
  assert.equal(saved?.outOfDate, true);

  assert.equal((await app.post('/api/undo', accepted.json())).statusCode, 204);
  assert.equal((await app.overview()).uncategorized, before);
});

test('a question is answered with what the database counted', async (t) => {
  const app = await demo(t);
  const info = await app.run('question', 'How much did we spend on travel by year?');
  assert.equal(info.status, 'done', info.problem ?? '');
  const result = info.result as QuestionResult;
  assert.deepEqual(result.query?.categoryIds, ['travel']);
  assert.match(result.described ?? '', /^Total of spending in Travel, .* by year$/);

  const travel: TransactionPage = await app.get('/api/transactions?category=travel&flow=spending');
  const total = info.facts.find(({ label }) => label.endsWith('all together'))?.value;
  assert.equal(total, -(travel.sumCents ?? 0));
  assert.equal(
    result.rows.reduce(
      (sum, row) => sum + (info.facts.find(({ id }) => id === row.fact)?.value ?? 0),
      0,
    ),
    total,
  );

  // A month's average is its total, and a year's is over its own months in the range.
  const year = Number(localDay(new Date()).slice(0, 4));
  const query = {
    from: `${year - 1}-01-01`,
    to: `${year}-06-30`,
    flows: ['spending' as const],
    categoryIds: [],
    accounts: [],
    payeeText: [],
  };
  const values = (groupBy: 'month' | 'year', measure: 'sum' | 'average') =>
    runQuery(app.store.db, { ...query, groupBy, measure }).rows.map(({ value }) => value);
  assert.deepEqual(values('month', 'average'), values('month', 'sum'));
  const [lastYear = 0, thisYear = 0] = values('year', 'sum');
  assert.deepEqual(values('year', 'average'), [
    Math.round(lastYear / 12),
    Math.round(thisYear / 6),
  ]);

  const unanswerable = await app.run('question', 'What was my net worth in March?');
  assert.equal((unanswerable.result as QuestionResult).query, null);
  assert.match((unanswerable.result as QuestionResult).answer, /Net worth/);
});

test('a run sends descriptions but no account details, and Transactions can show just some ids', async (t) => {
  const record = join(temporaryFolder(), 'record.json');
  process.env.FAKE_LLM_RECORD = record;
  t.after(() => delete process.env.FAKE_LLM_RECORD);
  const app = await demo(t);
  const info = await app.run('categories', null);
  assert.equal(info.status, 'done', info.problem ?? '');
  const { prompt } = JSON.parse(readFileSync(record, 'utf8'));
  assert.match(prompt, /Sunrise Daycare/i);
  assert.doesNotMatch(prompt, /Example Bank|Everyday Checking|1234/);

  const page: TransactionPage = await app.get('/api/transactions');
  const ids = page.transactions.slice(0, 3).map(({ id }) => id);
  const some: TransactionPage = await app.get(`/api/transactions?ids=${ids.join(',')}`);
  assert.deepEqual(
    some.transactions.map(({ id }) => id),
    ids,
  );
});

test('Claude Code runs with no tools and saves no session', () => {
  const settings = { ...fakeCommand('answer'), kind: 'claude' as const, budgetCents: 50 };
  const args = claudeArgs(settings, {
    instructions: 'Do it.',
    input: 'DATA',
    schema: { type: 'boolean' },
    whole: '',
  });
  const after = (option: string) => args[args.indexOf(option) + 1];
  assert.equal(after('--tools'), '');
  assert.equal(after('--max-budget-usd'), '0.50');
  for (const option of [
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--no-session-persistence',
  ]) {
    assert.ok(args.includes(option), option);
  }
  assert.ok(!args.some((argument) => argument.includes('DATA')));

  const answer = readClaude(
    JSON.stringify({
      subtype: 'success',
      is_error: false,
      total_cost_usd: 0.004,
      structured_output: { a: 1 },
    }),
  );
  assert.deepEqual(answer, { json: { a: 1 }, costUsd: 0.004 });
  assert.throws(
    () => readClaude(JSON.stringify({ subtype: 'error_max_budget_usd', is_error: true })),
    (error: LlmError) => error.code === 'LIMIT',
  );
  assert.throws(
    () => readClaude('not json'),
    (error: LlmError) => error.code === 'NOT_JSON',
  );
  assert.throws(
    () => readClaude('null'),
    (error: LlmError) => error.code === 'NOT_JSON',
  );
  // A failure is told apart by its codes, and never by its words.
  const expired = JSON.stringify({ is_error: true, api_error_status: 401, result: 'Expired' });
  assert.throws(
    () => readClaude(expired, 1),
    (error: LlmError) => error.code === 'SIGNED_OUT',
  );
  assert.throws(
    () => readClaude('', 2),
    (error: LlmError) => error.code === 'EXIT' && error.exitCode === 2,
  );
  // A token in the environment takes the place of the CLI's sign-in, so signing in again won't help.
  const signedOut = new LlmError('SIGNED_OUT');
  assert.match(describeProblem(signedOut, settings, {}), /isn't signed in/);
  const withToken = describeProblem(signedOut, settings, { CLAUDE_CODE_OAUTH_TOKEN: 'made-up' });
  assert.match(withToken, /CLAUDE_CODE_OAUTH_TOKEN/);
  assert.ok(!withToken.includes('made-up'));
  assert.match(
    describeProblem(signedOut, { ...settings, kind: 'ollama' }, { CLAUDE_CODE_OAUTH_TOKEN: 'x' }),
    /isn't signed in/,
  );

  const copilot = copilotArgs({ ...settings, kind: 'copilot', maxAiCredits: 3 });
  for (const option of [
    '--acp',
    '--available-tools=',
    '--deny-tool=read',
    '--sync-session=off',
    '--disable-builtin-mcps',
  ]) {
    assert.ok(copilot.includes(option), option);
  }
  // It makes Copilot run an older version that rejects the other options.
  assert.ok(!copilot.includes('--no-auto-update'));
});

test("Copilot's protocol is followed, and its request to use a tool is refused", async () => {
  const folder = temporaryFolder();
  const answer = await askOverAcp(
    {
      program: process.execPath,
      args: [FAKE, 'acp'],
      folder,
      signal: new AbortController().signal,
      timeoutMs: 20_000,
    },
    'Write one sentence.',
  );
  assert.deepEqual(answer.json, {
    sentence: 'Groceries cost {f1}, compared with {f2} in a usual month.',
  });
});

test('a sentence may only mention figures through placeholders', () => {
  const ids = new Set(['f1', 'f2']);
  assert.equal(checkText('Restaurants cost {f1}, up from {f2} in 2025.', ids), undefined);
  assert.equal(checkText('Two services overlap, charged on the 3rd and the 19th.', ids), undefined);
  assert.match(checkText('It cost {f3}.', ids) ?? '', /f3/);
  assert.match(checkText('It cost $12.', ids) ?? '', /amount/);
  assert.match(checkText('Spending rose 12%.', ids) ?? '', /amount or a percentage/);
  assert.match(checkText('You spent 1,250 on rent.', ids) ?? '', /1,250/);
  assert.match(checkText('That is 450 more.', ids) ?? '', /450/);
  assert.match(checkText('It stopped after 2026-09-02.', ids) ?? '', /date 2026-09-02/);
  assert.match(checkText('It stopped after 9/2/2026.', ids) ?? '', /date 9\/2\/2026/);
  assert.equal(checkText('It stopped after September 2, 2026.', ids), undefined);
  // Digits in names from the input are theirs, not figures the LLM worked out.
  const names = ['Check 1042', '24/7 Fitness', '7-ELEVEN 3321'];
  assert.equal(checkText('Check 1042 and 24/7 Fitness cost {f1}.', ids, names), undefined);
  assert.equal(checkText('A stop at 7-Eleven.', ids, names), undefined);
  assert.match(checkText('Check 1042 was 11042 more.', ids, names) ?? '', /11042/);
  assert.match(checkText('It cost $100.', ids, ['100 Montaditos']) ?? '', /amount/);
  assert.deepEqual(
    splitText('A {f1} B', [{ id: 'f1', label: 'x', value: 5, unit: 'cents' }]).map(
      (part) => part.text,
    ),
    ['A ', '{f1}', ' B'],
  );
});

test('answers are read from code blocks and checked against their schema', () => {
  assert.deepEqual(readJson('Sure!\n```json\n{"a": [1]}\n```'), { a: [1] });
  assert.deepEqual(readJson('{"a": 1} and that is all'), { a: 1 });
  assert.throws(() => readJson('no'));
  const schema = {
    type: 'object' as const,
    properties: { a: { type: 'array' as const, items: { type: 'integer' as const }, maxItems: 2 } },
    required: ['a'],
  };
  assert.equal(mismatch({ a: [1] }, schema), undefined);
  assert.match(mismatch({}, schema) ?? '', /has no a/);
  assert.match(mismatch({ a: [1, 2, 3] }, schema) ?? '', /more than 2/);
  assert.match(mismatch({ a: [1.5] }, schema) ?? '', /whole number/);
});

test('recurring charges need a steady interval and steady amounts', () => {
  const today = '2026-12-15';
  const monthly = (payee: string, amounts: number[], last = '2026-12-01') =>
    amounts.map((cents, index) => ({
      id: payee.length * 100 + index,
      date: addDays(last, -30 * (amounts.length - 1 - index)),
      cents,
      payee,
    }));
  const series = findSeries(
    [
      ...monthly('NETFLIX.COM 866-579-7172', [1599, 1599, 1599, 1799, 1799]),
      ...monthly('Corner Shop', [500, 4000, 1200, 9000]),
      ...monthly('Old Gym', [3900, 3900, 3900], '2026-08-01'),
      ...monthly('Two Charges', [999, 999]),
    ],
    today,
  );
  assert.deepEqual(series.map(({ payee, status }) => [payee, status]).sort(), [
    ['NETFLIX.COM 866-579-7172', 'increased'],
    ['Old Gym', 'stopped'],
  ]);
  const netflix = series.find(({ status }) => status === 'increased');
  assert.equal(netflix?.previousCents, 1599);
  assert.equal(netflix?.key, 'netflix com');
});

test('questions are described in words, and accounts by kind alone', () => {
  const labels = accountLabels([
    { id: 3, type: 'credit', subtype: null },
    { id: 1, type: 'cash', subtype: 'checking' },
    { id: 2, type: 'cash', subtype: 'savings' },
    { id: 4, type: 'credit', subtype: null },
  ]);
  assert.deepEqual([...labels.values()], ['Checking 1', 'Savings 1', 'Card 1', 'Card 2']);
  const described = describeQuery(
    {
      from: '2025-01-01',
      to: '2025-12-31',
      flows: ['spending'],
      categoryIds: ['travel', 'restaurants'],
      accounts: ['Card 1'],
      payeeText: ['hotel'],
      groupBy: 'month',
      measure: 'sum',
    },
    new Map([
      ['travel', 'Travel'],
      ['restaurants', 'Restaurants'],
    ]),
    (day) => day,
  );
  assert.equal(
    described,
    'Total of spending in Travel or Restaurants, mentioning "hotel", in Card 1, 2025-01-01 to 2025-12-31, by month',
  );
});
