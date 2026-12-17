# Insights design

Status: built. This began as the design, and now describes what the app does, except for the [later ideas](#later-ideas).

An Insights screen asks an LLM command-line tool to explain your finances, find things worth acting on and answer questions. Claude Code's `claude` is the first tool it supports. The command can be changed, so a model that runs on your computer can be used instead.

## Goals

- Explain what changed in a month, in plain words, without making you dig through charts.
- Find recurring charges, fees and price increases you may have missed.
- Suggest categories for uncategorized transactions, and rules that would keep them categorized.
- Answer questions such as "How much did we spend on travel in 2025?"
- Never show a figure the app didn't work out itself.
- Send nothing anywhere until you turn the feature on.

## Not in the first version

- Changing data without your approval. Every change is a suggestion that you accept.
- Advice about what to buy, sell or invest in.
- Budgets, forecasts and tax lists. These are later ideas, listed at the end.
- Running on a schedule. A run starts only when you ask for it.
- Letting the LLM read files or the database, or run its own tools.

## Decisions

| Topic             | Decision                                                                                | Status |
| ----------------- | --------------------------------------------------------------------------------------- | ------ |
| How it's called   | A command-line tool, run as a child process, data on stdin, JSON on stdout              | Agreed |
| Commands          | Claude Code first, then GitHub Copilot, Ollama for a local model, or any custom command | Agreed |
| Who does the math | The app works out every figure. The LLM chooses, ranks and explains them                | Agreed |
| Tool access       | None. The LLM gets one prompt and returns one answer                                    | Agreed |
| Questions         | The LLM turns a question into a query, the app runs it, the LLM explains it             | Agreed |
| Turned on         | Off by default in each data folder. Always available in the demo                        | Agreed |
| Results           | Saved in the database with the date the data was current                                | Agreed |

**Why a command-line tool instead of an API.** Your CLI is already signed in, so the app needs no API key or other secret, and you choose the tool and model. A tool that runs a local model, such as Ollama, keeps everything on your computer with the same code.

**Why the app does the math.** LLMs make arithmetic mistakes and can misread long tables. The app already works out cash flow and net worth exactly, in whole cents. The LLM gets those figures, each with an id, and writes `{f12}` where a figure belongs. The screen fills in the app's own value. An answer that contains a dollar amount or a percentage of its own is rejected.

**Why no tools.** The CLI runs as you, so with file access it could read the data folder or anything else you can read. Sending only what the analysis needs also keeps each prompt small.

## How a run works

```mermaid
sequenceDiagram
  participant UI as Insights screen
  participant API as Local app
  participant CLI as LLM command
  UI->>API: Run "month in review" for 2026-11
  API->>API: Work out the figures and build the input
  API->>CLI: Input on stdin, in an empty temporary folder
  CLI-->>API: JSON on stdout
  API->>API: Check the JSON, check for figures it made up
  API-->>UI: Saved result, with figures filled in
```

1. You start a run from the Insights screen. Only one runs at a time.
2. The app builds the input for that analysis in `src/core`, from the same data its screens use.
3. It starts the command in a new, empty temporary folder, writes the input to stdin, and waits up to the time limit in Settings, three minutes unless you change it. You can cancel it, which ends the process.
4. It checks the output against the analysis's JSON schema, and checks that every placeholder refers to a figure it sent. If either check fails, it asks once more, saying what was wrong.
5. It saves the result and deletes the temporary folder.

## Choosing the command

Settings offers four kinds of command. Each kind is a profile in `src/server/llm.ts` that knows the program, its options and how to read its output. You pick a kind and fill in a few fields. You never type the options for Claude Code, Copilot or Ollama yourself, because those options are what keep a run from using tools or saving your data.

| Kind           | Where your data goes                     | You choose                                               | The app sets                                      |
| -------------- | ---------------------------------------- | -------------------------------------------------------- | ------------------------------------------------- |
| Claude Code    | Anthropic, under your Claude account     | Model, spending limit, where the program is              | Every option in [Claude Code](#claude-code)       |
| GitHub Copilot | GitHub, under your Copilot plan          | Model, limit on AI credits per run, where the program is | Every option in [GitHub Copilot](#github-copilot) |
| Ollama         | Nowhere. The model runs on this computer | Model, from the ones installed                           | `run <model> --format json`                       |
| Custom         | Wherever that command sends it           | Program, arguments and model                             | Input on stdin. JSON expected on stdout           |

Every kind also has a time limit, which you can set from 10 seconds to 30 minutes. A new data folder starts with Claude Code. The demo starts with the first one it finds: Claude Code, then GitHub Copilot, then Ollama.

Every kind is run without a shell, so nothing in the input can become part of a command.

### Claude Code

```text
claude -p --output-format json --json-schema <schema> --system-prompt <instructions>
  --tools "" --strict-mcp-config --disable-slash-commands --no-session-persistence
  [--model <model>] [--max-budget-usd <limit>]
```

| Option                     | Why                                                                                 |
| -------------------------- | ----------------------------------------------------------------------------------- |
| `--tools ""`               | No file, shell or web tools                                                         |
| `--strict-mcp-config`      | Your MCP servers aren't started, so the data can't reach them                       |
| `--disable-slash-commands` | Your skills and commands aren't loaded                                              |
| `--no-session-persistence` | No transcript is saved under `~/.claude`, which would be a second copy of your data |
| `--json-schema`            | The answer has the shape the screen expects                                         |
| `--system-prompt`          | Replaces Claude Code's coding instructions with the analysis's own                  |
| `--max-budget-usd`         | Only when you set a spending limit                                                  |

- **Model.** Empty uses Claude Code's default. Otherwise an alias such as `sonnet` or `opus`, or a full model name.
- **Spending limit per run.** Optional. It only matters if you pay per use with an API key rather than through a Claude plan.
- **Program.** Empty finds `claude` on your PATH. Otherwise the full path to it.

The app reads the result and any reported cost from Claude's JSON. It keeps the cost with the result, but the Insights screen doesn't show it.

Claude Code gets the app's environment, and a `CLAUDE_CODE_OAUTH_TOKEN` there, such as one made by `claude setup-token`, takes the place of its own sign-in. If that token has expired or been revoked, Claude Code fails with a 401 even though `claude` is signed in, and signing in again doesn't help. When the variable is set, the sign-in error names it and says to make a new token or remove the variable.

### GitHub Copilot

Copilot ignores stdin with `-p`, and its attachments must be images or documents, so the prompt can't be sent that way without putting it in the arguments, which other programs on the computer can see. Instead, Copilot runs as an [Agent Client Protocol](https://agentclientprotocol.com) server, which takes messages on stdin:

```text
copilot --acp --available-tools= --deny-tool=shell --deny-tool=write --deny-tool=read
  --deny-tool=memory --disable-builtin-mcps --no-custom-instructions --no-ask-user
  --sync-session=off --log-level none --disable-client-telemetry
  [--model <model>] [--max-ai-credits <limit>]
```

It runs with `COPILOT_HOME` set to a folder inside the run's temporary folder. The app sends `initialize`, `session/new` and one `session/prompt` with the instructions, the JSON schema and the input, and collects the answer from `session/update` messages. It says it can't read or write files or run a terminal, and refuses any request to use a tool.

| Option or setting                      | Why                                                                                                                                                                              |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--acp`                                | The prompt goes on stdin, as for every other kind                                                                                                                                |
| `--available-tools=`                   | The model sees no tools                                                                                                                                                          |
| `--deny-tool` rules                    | A second guard: shell commands, file reads and writes, and memories are refused even if a tool appears                                                                           |
| `--disable-builtin-mcps`               | The GitHub MCP server isn't started, so the data can't be sent on to GitHub by a tool                                                                                            |
| `--no-custom-instructions`             | Your `AGENTS.md` and other instructions aren't added to the prompt                                                                                                               |
| `--sync-session=off`                   | The run isn't copied to your GitHub account's session history                                                                                                                    |
| `COPILOT_HOME` in the temporary folder | Copilot saves every run as a session and never deletes them. Here the session is deleted with the folder. Your MCP servers, hooks, plugins and instructions aren't loaded either |
| `--log-level none`                     | Copilot's own logs don't record the run                                                                                                                                          |

Copilot has no option that enforces a JSON schema, so the app reads the JSON from its answer, which may be inside a Markdown code block, and checks it as it does for a custom command. It doesn't report a cost in this mode.

- **Model.** Empty uses Copilot's default. Otherwise a model name, or `auto`.
- **AI credit limit per run.** Optional, passed as `--max-ai-credits`.
- **Program.** Empty finds `copilot` on your PATH.

Confirmed with Copilot 1.0.124: it finds your sign-in with the temporary `COPILOT_HOME`, writes its session there, and reports no tools. Don't add `--no-auto-update`. It makes Copilot run the older version bundled with it, which rejects the newer options above.

### Ollama

```text
ollama run <model> --format json
```

The instructions, the JSON schema and the input go on stdin as one prompt. Run this way, Ollama has no tools, and the model runs on this computer, so nothing leaves it.

- **Model.** Required. Chosen from the models `ollama list` reports, or typed in if it reports none.
- **Program.** Empty finds `ollama` on your PATH.

Small models fail the checks more often than large ones. A failed check is shown as a failed run, never as a wrong figure.

### Custom command

For any other tool, such as Gemini CLI or Codex.

- **Program.** A full path, or a name on your PATH.
- **Arguments.** One per line. Each line is one argument, so nothing needs quoting. Spaces at the start and end of a line are removed, and empty lines are left out. `{model}` is replaced with the Model field.
- **Model.** Optional.

The command gets one prompt on stdin, with the instructions, the JSON schema and the input. It must print the JSON answer, which may be inside a Markdown code block. Its output gets the same checks as the other kinds.

The app can't know what a custom command does with your data, and Settings says your data goes wherever the program sends it. Choose one that only answers: with its tools and file access off, and saving no history. Gemini CLI and Codex could become kinds of their own once their options for that are confirmed.

### Finding the programs

When Settings opens, the app looks for `claude`, `copilot` and `ollama` itself. It searches PATH, using PATHEXT on Windows, and runs each one with `--version`. It shows each as found, with its version, or as not found on this computer.

**Test the command** sends a made-up prompt through the whole run: starting the program, checking the answer and filling in the figures. It shows whether that worked, how long it took and any cost. It uses made-up data, so it works before you agree to send anything.

### What is stored

The choice is one row in `settings`, named `insights`, holding JSON:

```ts
interface InsightsSettings {
  enabled: boolean;
  kind: 'claude' | 'copilot' | 'ollama' | 'custom';
  /** Null finds the program on PATH. */
  program: string | null;
  model: string | null;
  /** Claude only. Whole cents, like every other amount. */
  budgetCents: number | null;
  /** Copilot only. */
  maxAiCredits: number | null;
  /** Custom only. */
  arguments: string[];
  timeoutSeconds: number;
  /** Where you agreed your data may go: 'anthropic', 'github', or 'custom:' and the program's path. Ollama needs no agreement. */
  agreedTo: string | null;
}
```

- **Settings belong to the data folder,** so development, the demo and your real data each keep their own. The demo starts with Insights on and the first command it finds: Claude Code, then GitHub Copilot, then Ollama.
- **No keys are stored.** Each tool signs in its own way, and a custom command reads any key from its own settings or environment. Don't put a key in Arguments, because other programs on the computer can see a process's arguments.
- **Sending data somewhere new asks again.** Changing between Claude Code, GitHub Copilot and a custom command, or to a different custom program, asks for your agreement again. Changing to Ollama doesn't, because the data stays on this computer.

## The analyses

Each analysis has an input builder and an output schema in `src/core/insights/`, and a prompt. The builders are pure functions, so they're tested without an LLM.

### Month in review

For one month, which defaults to the last complete one.

**The app sends:**

- income and spending for the month, and their averages over the previous 3 and 12 months
- the amount invested for the month
- spending in the 12 largest categories, with the same averages
- the 8 payees with the most spending, and what each usually costs in a month
- the 8 largest transactions
- up to 8 payees seen for the first time
- net worth at the start and end of the month, and the change in each kind of account
- an estimate of market movement: the change in investment accounts minus the amount invested, labeled as an estimate

**The LLM returns** a headline and three to six points. Each point has a sentence with placeholders, a tone (good, neutral or worth a look) and the ids of the transactions it's about.

### Recurring charges and fees

The app finds the recurring series itself. It groups transactions by payee, with numbers such as store and reference numbers removed. A group is a series if its amounts are similar and its charges come at a steady interval: at least four weekly charges, three every two weeks, monthly or quarterly, or two every 6 months or yearly. For each series it works out the interval, the latest and previous amounts, the next expected date, and whether it has stopped, gone up or gone down.

**The app sends** the series, and up to 100 of the newest transactions in the Fees and interest charges category from the last 12 months, with their total.

**The LLM returns**:

- a plain name for each series, such as "Netflix" for `NETFLIX.COM 866-579-7172`
- groups of services that overlap, such as two music services
- the series worth a look, and why: a price increase, a trial that became paid, something charged twice, or a charge that stopped unexpectedly
- a short summary of fees, and how they could be avoided

The app's own list of series is shown even if the LLM fails, because finding them needs no LLM.

### Category suggestions

For uncategorized transactions, up to 200 a run, newest first.

**The app sends** each transaction's id, date, amount, description, payee and kind of account. It also sends the list of categories and your rules.

**The LLM returns**, for each transaction, a category or none, whether it is confident, and a few words of reason. It may also suggest rules, each with its text, category and the transactions it covers.

**You decide.** The screen lists the suggestions with Accept and Reject. When more than one is likely, **Accept the N likely ones** accepts those together. Accepting uses the same API calls as the Transactions screen and Rules, so `reclassify` runs and the change can be undone as usual. A suggested rule shows how many transactions it would change, using the existing rule preview.

Payment apps and checks often say nothing about what they were for. The prompt tells the LLM to return no category for those rather than guess.

### Questions

A question is answered in two steps, so the numbers come from the database and not from the LLM.

1. **The LLM turns the question into a query.** It gets the question, today's date, the range of dates with data, the categories and the accounts. It returns either a query or a reason it can't answer.

   ```ts
   interface Query {
     from: string; // YYYY-MM-DD
     to: string;
     flows: ('income' | 'spending' | 'investing' | 'transfer')[];
     categoryIds: string[]; // empty means all
     accounts: string[]; // the labels the LLM was given, such as "Card 1"
     payeeText: string[]; // matched as the Transactions search is
     groupBy: 'none' | 'month' | 'year' | 'category' | 'payee' | 'account';
     measure: 'sum' | 'count' | 'average' | 'list';
   }
   ```

2. **The app runs the query** on this computer and keeps at most 100 rows.
3. **The LLM explains the result.** It gets the question, the query and the rows as figures with ids, and returns an answer with placeholders.

The screen shows the query in words next to the answer and the table, such as "The app counted: Total of spending in Travel, Jan 1, 2025 to Dec 31, 2025". So you can see whether the question was understood.

Questions about something other than transactions, such as net worth on a date, can't be answered yet. The LLM says so instead of guessing.

## What is sent, and what isn't

| Sent                                                               | Not sent                                      |
| ------------------------------------------------------------------ | --------------------------------------------- |
| Amounts, dates and categories                                      | Institution names                             |
| Transaction descriptions and payees, where the analysis needs them | Account names and the last digits of accounts |
| Accounts as labels, such as "Card 1" and "Checking 2"              | Plaid tokens, keys, the recovery key          |
| Your rules' text, for category suggestions                         | Anything from the file system                 |

Descriptions can include people's names, for example from payment apps. They're sent as they are, because no rule removes names reliably. The consent screen says so.

**Turning it on.** In Settings, **Insights** is off in a new data folder. When you save it turned on, with a command that sends data off this computer, a consent screen first shows what is sent and where it goes (for Claude, to Anthropic under the terms of your Claude account). Ollama needs no agreement, because its model runs on this computer. What you agreed to is saved with the command, as described in [What is stored](#what-is-stored). The demo needs no consent, because its data is made up.

**Logs.** When a run ends, the app logs which analysis it was, how long it took, and whether it worked. It never logs the input, the output or the CLI's error text, which could repeat the input. A failure keeps only the exit code and the kind of problem, as `SourceError` does for Plaid.

## Data model

A new migration, `007_insights.sql`:

```sql
CREATE TABLE insights (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('month', 'recurring', 'categories', 'question')),
  -- The month for 'month', the question's text for 'question', otherwise NULL.
  subject TEXT,
  -- The newest day of data the run used, as YYYY-MM-DD.
  data_through TEXT NOT NULL,
  -- Changes when transactions, categories or balances change, so that a result can say it's out of date.
  fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL,
  -- Which command and model, as shown on screen.
  made_by TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'done', 'failed', 'cancelled')),
  -- The checked answer as JSON, and the app's own figures that fill in its placeholders.
  result TEXT,
  facts TEXT,
  -- What the run cost in whole cents, if the command reported it.
  cost_cents INTEGER,
  -- What went wrong, in words that say what to do. Never the command's own output.
  problem TEXT
) STRICT;

CREATE INDEX insights_by_kind ON insights (kind, subject, id);
```

- The newest result for each analysis and month is kept, and the 20 newest questions.
- A result is marked **out of date** when a sync, import or change happened after it was made. The app compares a fingerprint of transactions, categories and balances taken at the start of the run with the current one. It isn't rerun automatically.
- A run that fails or is cancelled keeps the last result that worked.
- When the app starts, a run left `running` by the previous start is marked failed.
- Accepting a category suggestion changes `transaction_edits` or `rules`, as now. The suggestion's row only records which were accepted or rejected, and undoing an accepted one forgets that it was accepted.

## Screens

**Insights** is a new menu item between Investments and Accounts. It has a tab for each analysis, with its own address, such as `#insights?tab=recurring`, so the Back button returns to it:

| Tab               | Contents                                                                     |
| ----------------- | ---------------------------------------------------------------------------- |
| Month in review   | A month picker, the headline and points, each point opening its transactions |
| Recurring charges | The app's list of series, with the LLM's names, groups and notes beside it   |
| Categories        | How many are uncategorized, then the suggestions to accept or reject         |
| Questions         | A box for the question, the answer, the query in words, and recent questions |

Each tab puts what to act on first, under its own heading, and what is only worth knowing after it:

| Tab               | To act on                                                            | Worth knowing                                 |
| ----------------- | -------------------------------------------------------------------- | --------------------------------------------- |
| Month in review   | **Worth a look:** the points the LLM marked for attention            | **Also this month:** the other points         |
| Recurring charges | **Worth a look:** flagged charges, possible overlaps, and fees       | **Other charges:** the rest of the series     |
| Categories        | **To decide:** rules and suggestions not yet accepted or turned down | **Decided:** a closed list of what was chosen |
| Questions         | Nothing. An answer only informs                                      | The answer                                    |

A tab whose analysis is running says so. Switching tabs keeps what was chosen or typed on the others. Each tab shows when its result was made, the date its data runs to, which command made it, and **Run again**. While Insights is off, or on without your agreement to where the data goes, the screen says so and links to Settings.

**Settings** gets an Insights section. The fields change with the kind of command, as described in [Choosing the command](#choosing-the-command). With Claude Code chosen, it looks like this:

```text
Insights

[x] Turn on Insights

Command          (•) Claude Code      Found, version 2.1.318
                 ( ) GitHub Copilot   Found, version 1.0.124
                 ( ) Ollama           Not found on this computer
                 ( ) Custom command

Model                                    [        ]  Empty uses Claude Code's default, such as sonnet or haiku
Spending limit for each run, in dollars  [        ]  Only applies when Claude Code bills an API key. Empty means no limit.
Program                                  [        ]  Empty finds claude on your PATH.
Time limit, in seconds                   [ 180    ]

Your data goes to Anthropic, under the terms of your Claude account.

[ Save ]  [ Test the command ]   Worked in 14 seconds. Cost $0.02. The test uses made-up figures.
```

Saving a command that sends data somewhere new shows the consent screen first.

## API

| Route                      | Method | Purpose                                                                               |
| -------------------------- | ------ | ------------------------------------------------------------------------------------- |
| `/api/insights`            | GET    | The settings, the results, the app's recurring charges and how many are uncategorized |
| `/api/insights/run`        | POST   | Starts a run. Returns its id                                                          |
| `/api/insights/:id`        | GET    | A run's status and result                                                             |
| `/api/insights/:id/cancel` | POST   | Ends a run                                                                            |
| `/api/insights/:id/decide` | POST   | Records suggestions you accepted or rejected, or forgets them after undo              |
| `/api/insights/settings`   | GET    | The saved command and what you agreed to                                              |
| `/api/insights/settings`   | POST   | Turns Insights on or off and saves the command                                        |
| `/api/insights/programs`   | POST   | Looks for Claude Code, GitHub Copilot and Ollama, and lists Ollama's models           |
| `/api/insights/test`       | POST   | Runs the command with a made-up prompt                                                |

Two routes elsewhere support the screen. `POST /api/transactions/categories` sets the categories of several transactions as one change that can be undone, and `GET /api/transactions` takes `ids`, a comma-separated list, so that a point or a recurring charge can open exactly its transactions.

Looking for programs is a POST because it starts them. The UI checks a running result every two seconds.

## Code layout

| File                          | Responsibility                                                                            |
| ----------------------------- | ----------------------------------------------------------------------------------------- |
| `src/core/insights/*.ts`      | Input builders, output schemas, recurring series, figure checks, queries                  |
| `src/server/llm.ts`           | The only module that runs an LLM command, and the only one that knows each tool's options |
| `src/server/insights.ts`      | Gathers data, runs an analysis, saves the result                                          |
| `src/server/insightRoutes.ts` | The API above                                                                             |
| `src/ui/Insights.tsx`         | The screen                                                                                |
| `src/ui/InsightsSettings.tsx` | The Insights section in Settings, with the agreement screen                               |
| `test/fakeLlm.ts`             | A stand-in command that returns prepared answers. Tests never run a real LLM              |

`fakeLlm.ts` is a Node script that the tests configure as a custom command. It reads the input, picks an answer by the analysis named in it, and can also time out, print invalid JSON, or make up a figure, so that each failure is tested.

## Build plan

| Step                    | Result                                                               | Done when                                                                                        |
| ----------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 1. Foundation           | `llm.ts`, settings, consent, the table, the screen, the fake command | A test run goes from button to saved result, and nothing is logged or left in a temporary folder |
| 2. Month in review      | Its input, schema, prompt and section                                | The demo's months get a summary from `claude`, and every figure on screen matches Cash flow      |
| 3. Recurring charges    | Series detection and its section                                     | The demo's subscriptions are all found, including one that went up and one that stopped          |
| 4. Category suggestions | Suggestions, accept and reject, suggested rules                      | Accepting one changes Cash flow, and undo puts it back                                           |
| 5. Questions            | The two steps and the query runner                                   | Ten sample questions on the demo data give the same totals as the Transactions screen            |

All five steps are built and tested with `test/fakeLlm.ts`, and `claude` and `copilot` were run on made-up data. Still to try: the ten sample questions with a real model, and Ollama, which wasn't installed.

Step 1 also added to `CLAUDE.md`: tests use `test/fakeLlm.ts`, and an LLM is only ever run on demo or Sandbox data during development. The demo got more made-up subscriptions, a price increase and some uncategorized payments, so that every section has something to show.

## Risks

| Risk                                                                       | Response                                                                                                                        |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Your `~/.claude/CLAUDE.md` or memory is added to the prompt                | Check what `claude -p` loads with these options. `--bare` skips them, but then needs an API key rather than your Claude sign-in |
| `claude` is an npm `.cmd` file on Windows, which can't run without a shell | The app won't run a `.cmd` or `.bat` file, and Settings asks for the path to the program itself                                 |
| The LLM names a transaction or category the app didn't send                | Rejected by the same check as a made-up figure                                                                                  |
| A long history makes the input too large                                   | Each builder sends totals and capped lists, never every transaction                                                             |
| Copilot keeps a copy of each run in its session history                    | A temporary `COPILOT_HOME` and `--sync-session=off`. Confirmed with Copilot 1.0.124                                             |
| A custom command uses tools, or keeps what it's sent                       | Settings warns before it's saved. The app can't prevent it                                                                      |
| The CLI's options change                                                   | Settings shows each CLI's version, and **Test the command** shows whether a run works                                           |
| Results feel like advice                                                   | The prompts ask for observations, not recommendations about investments or debt                                                 |

## Later ideas

- **Year in review:** the month in review over 12 months.
- **Cash forecast:** balances over the next 60 days from the recurring series, with a warning before an account runs low.
- **Emergency fund:** how many months of usual spending your cash covers.
- **Debt overview:** interest paid this year, and each debt's rate where Plaid reports it.
- **Tax list:** donations, medical costs and childcare for the year, for whoever does your taxes.
- **Payee names everywhere:** use the recurring series' plain names in the Transactions screen.
- **Questions about net worth and holdings:** more query kinds for step 5.
