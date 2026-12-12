# Finance Tracker design

Status: phase 0 built (2026-12-12)

Finance Tracker is a web app that you build and run on your own computer. It downloads transactions and balances from your financial institutions, stores them in a local database, and shows your monthly cash flow and net worth.

## Goals

- See transactions from every account in one place.
- See monthly cash flow that isn't distorted by transfers or credit card payments.
- See net worth over time: cash, investments, loans and manually valued assets.
- Keep all code in a repo that can be made public, and all personal data out of it.
- Stay simple: one language, one process, few dependencies, and easy for an AI agent to build and check.

## Not in the first version

- Moving money or anything else that writes to a bank
- Budgets, bill reminders, tax reports and investment performance figures
- Multiple users, remote access or hosting
- Currencies other than USD

## Decisions

| Topic           | Decision                                                                | Status  |
| --------------- | ----------------------------------------------------------------------- | ------- |
| Bank connection | Plaid, on its free Trial plan                                           | Agreed  |
| Language        | TypeScript throughout                                                   | Agreed  |
| Other sources   | CSV/OFX/QFX import; SimpleFIN later if Plaid's 10 connections run out   | Default |
| Server          | Node 26 with Fastify                                                    | Default |
| UI              | React, built with Vite                                                  | Default |
| Database        | SQLite, using Node's built-in `node:sqlite`                             | Default |
| Encryption      | Secrets and backups by the app; the live database by disk encryption    | Default |
| Net worth scope | Cash, cards, investments with holdings, loans, manual assets            | Default |
| Loan payments   | The full payment counts as spending                                     | Default |
| Platform        | Windows first, with nothing Windows-only outside the key storage module | Default |

"Default" means chosen for simplicity and open to change.

**Why TypeScript.** One language covers the server, UI and tests, so types are shared and a mistake in one part shows up as a compile error in the other. Plaid maintains its own [Node library](https://github.com/plaid/plaid-node), while its .NET library is a community project. Node runs the server's TypeScript directly, with no build step.

## Architecture

```mermaid
flowchart LR
  subgraph PC[Your computer]
    UI[Browser UI] <--> API[Local app on 127.0.0.1]
    API --> DB[(SQLite database)]
    API --> KEY[OS credential store]
    FILES[CSV / OFX / QFX files] --> API
  end
  UI -- Plaid Link sign-in --> PLAID[Plaid]
  API -- fetch data --> PLAID
  PLAID --> BANKS[Your institutions]
```

One Node process serves the UI, the API and the background sync. The repo is a single npm package:

| Folder       | Responsibility                                                                     |
| ------------ | ---------------------------------------------------------------------------------- |
| `src/core`   | Domain model, cash flow, net worth, transfer matching. Pure functions with no I/O. |
| `src/server` | Database, Plaid, file import, sync, backups, API                                   |
| `src/ui`     | React app                                                                          |
| `test`       | Unit, API and browser tests, synthetic data only                                   |

Every source converts its data into the same internal model. Only the Plaid module knows about Plaid's types, so another source can be added without changing cash flow, net worth or the UI.

The app uses plain SQL with numbered migration files rather than an ORM.

## Working with an AI agent

- **One command checks everything:** `npm run check` runs type checking, linting, the secret scan and all tests.
- **Development never touches real data.** `npm run dev` uses a separate folder with generated or Sandbox data. Only `npm start` opens the real one. This also keeps your finances out of the agent's context.
- **Browser tests run against the demo data,** so an agent can check the screens it changes.
- **`CLAUDE.md` records the rules:** the commands, the money and sign conventions, and the ban on reading `~/.finance-tracker`.

## Keeping data out of the repo

Personal data lives in a separate folder, `~/.finance-tracker` by default:

```text
~/.finance-tracker/
  finance.db      database, with secrets encrypted inside it
  backups/        encrypted copies
  logs/           no amounts, descriptions, names or tokens
```

Several safeguards back this up:

1. **The app refuses to start if its data folder is inside a Git working tree.**
2. There is no `.env` file or config setting for secrets. Plaid keys are entered in the app's Settings page.
3. `.gitignore` blocks databases, statement files, logs and `.env` files.
4. A secret scanner runs before each commit and again in CI.
5. Tests and screenshots use generated data or Plaid's Sandbox. Real statements are never used as test fixtures.
6. A demo mode runs on generated data in a separate database.
7. `.npmrc` sets `omit-lockfile-registry-resolved`, so the lockfile doesn't record the address of a private package registry.

## Security

**At rest.** One app key is held in the OS credential store: Windows Credential Manager first, with macOS and Linux behind the same interface later. The app uses that key to encrypt, with AES-256-GCM:

- Plaid keys and access tokens, before they are written to the database
- every backup file

**The live database file isn't encrypted by the app.** Transactions and balances in it are protected by disk encryption, such as BitLocker. The app warns you if it can tell that disk encryption is off. The tradeoff is that anyone who copies the live file from an unlocked computer can read it, although not the Plaid secrets. Encrypting the whole file would need a third-party native module in place of Node's built-in SQLite. It can be added later without changing the data model.

**Plaid secrets live in the database, not in the credential store.** Plaid documents no way to recover a lost access token, and reconnecting would use another of the 10 connections. Keeping tokens in the database means a backup restores them too.

**One copy at a time.** The app holds an exclusive lock on the database, so a second copy of the app or a restore can't use it at the same moment.

**Backups.** One is made each day the app is used and before every database upgrade, and the newest 30 are kept. They are written directly in encrypted form, so no unencrypted copy is left behind. They start out on the same disk as the data, so the user is told to copy them elsewhere.

**Recovery.** First-time setup shows a recovery key (a copy of the app key) to store somewhere safe, such as a password manager. Restoring on another computer needs a backup and that key.

**The local web server.** Any website open in your browser can try to reach a local server, so the app:

- listens on `127.0.0.1` only
- rejects requests with an unexpected `Host` or `Origin` header
- requires a session cookie issued at launch
- allows no third-party scripts except Plaid Link, which must load from Plaid

**Not protected against:** malware running under your own user account, which could read what you can read.

## Plaid integration

### Connecting an account

1. You choose **Add account**. The app shows how many of the 10 connections are used.
2. The app requests **730 days** of transactions. The default is 90, and it can't be changed later without using another connection.
3. Plaid Link opens, and you sign in. On desktop, this [needs no redirect address](https://plaid.com/docs/link/oauth/).
4. The app checks for a duplicate institution and accounts **before** exchanging the public token.
5. The app exchanges the token, saves the access token immediately, and makes a backup.

Expired sign-ins are repaired with Link's [update mode](https://plaid.com/docs/link/update-mode/), which keeps the same connection. The app never removes a connection without a warning that its slot is gone for good.

### Syncing

- Runs when the app starts if the last sync is over 12 hours old, every 12 hours while it is open, and on demand.
- Polls Plaid, because a local app can't receive webhooks.
- Reads all pages of changes, then saves them and the new cursor in one database transaction. An interrupted sync changes nothing.
- Uses the free cached balances, not the per-request balance check.
- Handles each connection separately, so one failure doesn't block the others. The UI shows when each account last updated.

### Plaid details to handle

| Plaid behavior                                                                                                        | What the app does                                                     |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| [Positive amounts mean money out](https://plaid.com/docs/api/products/transactions/)                                  | Flips the sign on import. Internally, positive always means money in. |
| Credit and loan balances are positive when owed                                                                       | Stores them as negative values                                        |
| A posted transaction [replaces its pending one](https://plaid.com/docs/transactions/transactions-data/) with a new ID | Moves your edits across using `pending_transaction_id`                |
| Some posted transactions have no link to the pending one                                                              | Matches on account, amount and date, and flags uncertain cases        |

## Data model

| Table                             | Purpose                                                               |
| --------------------------------- | --------------------------------------------------------------------- |
| `connections`                     | One login at one institution: source, status, token, sync cursor      |
| `accounts`                        | Name, type, owner connection, whether it counts toward net worth      |
| `transactions`                    | Source fields: date, amount, description, merchant, pending           |
| `transaction_edits`               | Your category, notes and overrides                                    |
| `transfer_links`                  | Two transactions that are one movement between your accounts          |
| `balance_snapshots`               | One balance per account per day, marked reported, estimated or manual |
| `securities`, `holding_snapshots` | Investment positions over time                                        |
| `investment_transactions`         | Buys, sells, dividends and fees                                       |
| `categories`, `rules`             | Categories, and rules such as "merchant contains X"                   |
| `sync_runs`, `import_batches`     | History, and the ability to undo an import                            |

- **Your edits are stored apart from source data,** so a sync can never overwrite them.
- **Money is stored as whole cents.** Share quantities and prices are stored as exact decimal text. Floating-point numbers are never used for money.
- **Each account has one live source.** File imports can fill in dates before that source's history starts.

## Monthly cash flow

> Cash flow = income − spending, excluding movements between your own accounts

| Situation                                              | Treatment                                              |
| ------------------------------------------------------ | ------------------------------------------------------ |
| Credit card purchase                                   | Spending on the purchase date                          |
| Credit card payment                                    | Transfer, excluded                                     |
| Checking to savings                                    | Transfer, excluded                                     |
| Contribution from checking to a brokerage              | Transfer, excluded, and shown separately as "invested" |
| Refund                                                 | Reduces spending in its category                       |
| Loan or mortgage payment                               | Full payment counts as spending, because the cash left |
| Buys, sells and dividends inside an investment account | Excluded, shown under investments                      |
| Pending transaction                                    | Included and marked as pending                         |

**Finding transfers.** The app pairs opposite amounts in two of your accounts within four days, using Plaid's category as a hint. Clear matches are linked automatically. Ambiguous ones go to a review list, and your choice always wins.

**Choosing a category.** The order is your edit, then your rules, then Plaid's category, then uncategorized.

## Net worth

> Net worth = assets − debts, using each account's latest balance on or before each date

- **From the first sync onward,** the app records each account's balance daily. Days when the app isn't run use the last known value.
- **Before the first sync,** cash and card balances are estimated by working backward through transactions. Estimates are drawn differently on the chart.
- **Investments and loans aren't estimated backward,** because market changes and interest make that unreliable. Their history starts at the first sync unless you enter older balances.
- **An account with no data on a date is shown as a gap in coverage,** so adding an account doesn't look like a sudden gain.
- **Property and vehicles** use values you enter with a date.

## Screens

| Screen       | Contents                                                                    |
| ------------ | --------------------------------------------------------------------------- |
| Overview     | Net worth and its trend, this month's cash flow, accounts needing attention |
| Cash flow    | Income and spending by month, with each bar opening its transactions        |
| Net worth    | Trend, breakdown by asset and debt type, estimated periods marked           |
| Transactions | Search, filter, recategorize, link or unlink transfers, review list         |
| Investments  | Holdings and allocation across accounts                                     |
| Accounts     | Connections, last updated, connections used, imports, manual assets         |
| Settings     | Plaid keys, rules, backups, recovery key, light and dark theme              |

Every total on a chart can be opened to show the transactions behind it.

## Build plan

| Phase             | Result                                                                                    | Done when                                                                     |
| ----------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 0. Foundation     | Repo safeguards, `npm run check`, app skeleton, database, key storage, backup and restore | A database restores on a clean setup using only a backup and the recovery key |
| 1. Plaid Sandbox  | Connect, sync, transactions screen                                                        | Repeated and interrupted syncs create no duplicates or gaps                   |
| 2. Cash flow      | Categories, rules, transfer matching, cash flow screen                                    | Card payments and transfers don't change the monthly totals                   |
| 3. Net worth      | Snapshots, holdings, loans, manual assets, net worth screen                               | Totals match hand-calculated test cases                                       |
| 4. Real accounts  | One low-stakes account, then the rest                                                     | A month of one real account matches its statement                             |
| 5. File import    | CSV, OFX and QFX with preview and undo                                                    | Importing the same file twice adds nothing                                    |
| 6. Public release | Demo mode, README, license, full history scan for secrets                                 | A new user can run the demo from the README alone                             |

No real account is connected until phase 4, because each one permanently uses a connection.

## Risks

| Risk                                                    | Response                                                             |
| ------------------------------------------------------- | -------------------------------------------------------------------- |
| Plaid changes or ends the Trial plan                    | All data stays local; file import works without Plaid                |
| 10 connections run out                                  | Sandbox for development, duplicate check, then SimpleFIN             |
| An institution isn't supported or needs extra approval  | Check each one in Plaid before relying on it                         |
| Plaid Link misbehaves on a live `http://localhost` page | Plaid's docs don't address this; test it with the first real account |
| Disk encryption is off or the live file is copied       | Warn in the app; add whole-database encryption if needed             |

## Open question

Which license should the public repo use? This only needs an answer before phase 6.
