# Moolah design

Status: phases 0 to 3, 5 and 7 built. Phase 6 is built, and the repo isn't public yet. Phase 4 is built, and waits for a real account to match its statement (2026-12-13)

Moolah is a web app that you build and run on your own computer. It downloads transactions and balances from your financial institutions, stores them in a local database, and shows your monthly cash flow and net worth.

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

| Topic           | Decision                                                                                             | Status  |
| --------------- | ---------------------------------------------------------------------------------------------------- | ------- |
| Bank connection | Plaid, on its free Trial plan                                                                        | Agreed  |
| Language        | TypeScript throughout                                                                                | Agreed  |
| Other sources   | CSV/OFX/QFX import; SimpleFIN later if Plaid's 10 connections run out                                | Default |
| Server          | Node 26 with Fastify                                                                                 | Default |
| UI              | React, built with Vite                                                                               | Default |
| Database        | SQLite, using Node's built-in `node:sqlite`                                                          | Default |
| Encryption      | Secrets and backups by the app; the live database by disk encryption                                 | Default |
| Net worth scope | Cash, cards, investments with holdings, loans, manual assets                                         | Default |
| Loan payments   | The full payment counts as spending                                                                  | Default |
| License         | MIT                                                                                                  | Agreed  |
| Platform        | Windows first. Only the disk encryption check is Windows-only                                        | Default |
| Analysis        | An LLM command you choose, off until you turn it on, and on in the demo. See [Insights](insights.md) | Agreed  |

"Default" means chosen for simplicity and open to change.

**Why TypeScript.** One language covers the server, UI and tests, so types are shared and a mistake in one part shows up as a compile error in the other. Node runs the server's TypeScript directly, with no build step.

## Architecture

```mermaid
flowchart LR
  subgraph PC[Your computer]
    UI[Browser UI] <--> API[Local app on 127.0.0.1]
    API --> DB[(SQLite database)]
    API --> KEY[OS credential store]
    FILES[CSV / OFX / QFX files] --> API
    API -- Insights, if turned on --> LLM[AI command-line tool]
  end
  LLM -. unless it runs a local model .-> AI[The tool's provider]
  UI -- Plaid Link sign-in --> PLAID[Plaid]
  API -- fetch data --> PLAID
  PLAID --> BANKS[Your institutions]
```

One Node process serves the UI, the API and the background sync. The repo is a single npm package:

| Folder       | Responsibility                                                                     |
| ------------ | ---------------------------------------------------------------------------------- |
| `src/core`   | Domain model, cash flow, net worth, transfer matching. Pure functions with no I/O. |
| `src/server` | Database, encryption, Plaid, file import, sync, backups, Insights, API             |
| `src/ui`     | React app                                                                          |
| `test`       | Unit and API tests, synthetic data only                                            |

Every source converts its data into the same internal model. Only `src/server/plaid.ts` calls Plaid, and only it and `plaidCategories.ts`, which maps Plaid's categories to the app's, know Plaid's types. So another source can be added without changing cash flow, net worth or the UI.

The app uses plain SQL with numbered migration files rather than an ORM.

**Why not Plaid's Node library.** Version 52 took about 20 seconds to load on the development PC, because it consists of over 3,000 files. The app needs seven endpoints, so `src/server/plaid.ts` calls them directly.

## Working with an AI agent

- **One command checks everything:** `npm run check` runs type checking, linting, the secret scan and all tests.
- **Development never touches real data.** `npm run dev` uses a separate folder and Plaid's Sandbox. `npm start` and the backup, restore and unlock commands open the real one unless given `--dev` or `--data-folder`. This also keeps your finances out of the agent's context.
- **The demo has two years of made-up data,** so an agent can look at the screens it changes without seeing real finances.
- **`CLAUDE.md` records the rules:** the commands, the money and sign conventions, and the ban on reading `~/.finance-tracker`.

## Keeping data out of the repo

Personal data lives in a separate folder, `~/.finance-tracker` by default:

```text
~/.finance-tracker/
  finance.db      database, with secrets encrypted inside it
  backups/        encrypted copies
```

Several safeguards back this up:

1. **The app refuses to start if its data folder is inside a Git working tree.**
2. There is no `.env` file or config setting for secrets. Plaid keys are entered in the app's Settings page.
3. `.gitignore` blocks databases, statement files, logs and `.env` files.
4. A secret scanner runs before each commit and again in CI, which also scans every earlier version of every file.
5. Tests and screenshots use generated data or Plaid's Sandbox. Real statements are never used as test fixtures.
6. A demo mode, `npm run demo`, runs on generated data. It uses a temporary folder that's deleted when it stops, never reads the credential store, and refuses to contact Plaid.
7. `.npmrc` sets `omit-lockfile-registry-resolved`, so the lockfile doesn't record the address of a private package registry.

## Security

**At rest.** Each data folder has one app key, held in the OS credential store: Windows Credential Manager. The library that stores it also supports the macOS Keychain and the Linux Secret Service. The app uses that key to encrypt, with AES-256-GCM:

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

1. You choose **Add account**.
2. The app requests **730 days** of transactions. The default is 90, and it can't be changed later without using another connection.
3. Plaid Link opens, and you sign in. The app also asks for consent to read holdings, in a way that [hides no institutions](https://plaid.com/docs/link/initializing-products/). On desktop, this [needs no redirect address](https://plaid.com/docs/link/oauth/).
4. The app checks for a duplicate institution and accounts **before** exchanging the public token.
5. The app exchanges the token, saves the access token immediately, and makes a backup.

Expired sign-ins are repaired with Link's [update mode](https://plaid.com/docs/link/update-mode/), which keeps the same connection. The app never removes a connection without a warning that its slot is gone for good.

**Choosing accounts again.** Update mode can also add an account from a connected bank or stop sharing one, without using another connection.

**Disconnecting** tells Plaid to end its access, then deletes the access token. You choose whether to keep the history. A backup is made first, and nothing is forgotten here unless Plaid confirms. The connection's row stays, so that the count of used connections is right.

**When a bank needs you.** Plaid normally announces this with webhooks, which a local app can't receive. The app uses the error from each sync and the consent expiry date that comes with the accounts. It shows a notice on every screen, starting two weeks before consent expires.

**Holdings can be allowed later.** A connection made without that consent shows an **Allow holdings** button, which uses update mode and not another connection. Card and loan balances need no extra consent, because they come with the list of accounts.

### Syncing

- Runs when the app starts if the last sync is over 12 hours old, every 12 hours while it is open, and on demand. After a failure, it retries in an hour.
- Checks every 15 seconds for the first hour of a new connection, until Plaid has gathered the older transactions.
- Polls Plaid, because a local app can't receive webhooks.
- Reads all pages of changes, then saves them and the new cursor in one database transaction. An interrupted sync changes nothing.
- Can download everything again on request, to find transactions that are missing here. Existing ones keep their rows and your choices.
- Uses the free cached balances, not the per-request balance check.
- Reads holdings if a connection has investment accounts. A failure there is shown, but doesn't hold up balances or transactions.
- Handles each connection separately, so one failure doesn't block the others. The UI shows when each account last updated.

### Sandbox and real accounts

`npm run dev` uses Plaid's Sandbox with its own data folder, and `npm start` uses real banks. The first keys saved in a data folder mark it as one or the other, and the app refuses to open it as the wrong kind.

### Checking an account against a statement

You enter a statement's dates and its two balances. The app adds up what posted in that period and says whether the total explains the change. If it doesn't, the app lists those transactions to compare. It goes by the posting date and leaves out pending transactions, as statements do.

### Importing files

Banks often share less history with Plaid than they offer for download, so CSV, OFX and QFX files can fill in older days. The preview shows what would be added, and nothing is saved until you confirm.

- **CSV columns are guessed from their names,** because every bank lays them out differently. You can correct the guess, or swap money in and money out.
- **A transaction counts as already here** if the account has one with the same amount within three days. Descriptions aren't compared, because Plaid and the bank word them differently. Each one is matched once, so two equal purchases stay two.
- **Between files, the day has to match exactly,** because a bank gives the same dates every time.
- **Days that the connection covers are left out** unless you select them, because the connection is the better source for those.
- **Files rarely have categories,** so the app works them out on this computer. It uses what Plaid called the same payee, then the file's own category, then common wording such as "payroll". Payment apps and checks stay uncategorized, because the wording doesn't say what they were for.
- **Undoing an import** removes what it added, and the categories you chose for those transactions.

### Continuing history in a new connection

Connections end, for example when one bank takes over another. Old history and imported transactions stay in the account until the new connection reports the same ones. It then takes over those rows, matched by the same rule as files, so nothing is counted twice and your categories stay.

- **The same account at the same institution** continues automatically, matched by name and last digits.
- **An account with a new name or number** is listed separately until you combine it with the old one in Accounts.

**Not built yet:** importing into an account that was never connected, and importing investment files.

### Plaid details to handle

| Plaid behavior                                                                                                        | What the app does                                                           |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [Positive amounts mean money out](https://plaid.com/docs/api/products/transactions/)                                  | Flips the sign on import. Internally, positive always means money in.       |
| Credit and loan balances are positive when owed                                                                       | Stores them as negative values                                              |
| A posted transaction [replaces its pending one](https://plaid.com/docs/transactions/transactions-data/) with a new ID | Updates the same row using `pending_transaction_id`, so edits stay attached |
| Some posted transactions have no link to the pending one                                                              | Matches on account, amount and a date within 10 days, if only one fits      |

## Data model

All of these exist except `investment_transactions` and `sync_runs`, which arrive when something needs them.

| Table                     | Purpose                                                             |
| ------------------------- | ------------------------------------------------------------------- |
| `connections`             | One login at one institution: sync cursor, problems, consent expiry |
| `accounts`                | Name, type, owner connection, whether it counts toward net worth    |
| `transactions`            | Source fields: date, amount, description, merchant, pending         |
| `transaction_edits`       | The category you chose                                              |
| `transfer_links`          | Two transactions that are one movement between your accounts        |
| `balance_snapshots`       | One balance per account per day, either reported or entered by you  |
| `assets`, `asset_values`  | Property, vehicles and debts you add, with a value for each date    |
| `securities`, `holdings`  | Investment positions over time                                      |
| `investment_transactions` | Buys, sells, dividends and fees                                     |
| `categories`, `rules`     | Categories, and rules such as "merchant contains X"                 |
| `classifications`         | Each transaction's resulting category, and what it counts as        |
| `imports`                 | Each imported file, so that it can be undone                        |
| `sync_runs`               | A history of syncs                                                  |
| `secrets`                 | Plaid keys and access tokens, encrypted with the app key            |
| `settings`                | App settings, such as whether Insights is on                        |
| `insights`                | Insights results, described in [insights.md](insights.md)           |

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
| Refund                                                 | Reduces spending in its category, and is marked Refund |
| Loan or mortgage payment                               | Full payment counts as spending, because the cash left |
| Buys, sells and dividends inside an investment account | Excluded, shown under investments                      |
| Pending transaction                                    | Included and marked as pending                         |

**Finding transfers.** The app pairs opposite amounts in two of your accounts within four days, using Plaid's category as a hint. Clear matches are linked automatically. Ambiguous ones go to a review list, and your choice always wins.

A transfer whose other half isn't in a connected account, such as a payment to a card you haven't added, is also left out of the totals. After five days it joins the review list, where you can give it a category if it was really spending.

**Choosing a category.** The order is your edit, then your rules, then Plaid's category (or the best guess for a transaction from a file), then uncategorized. If several rules match, the one with the longest text wins. An uncategorized transaction counts as income or spending depending on its sign, so it is never missing from the totals.

**Plaid's vague categories aren't trusted.** Payment apps, wires and deposits are called transfers by Plaid but are often real spending or income. They start out uncategorized.

**The latest change can be undone.** The app remembers what you had decided before a change to a category, a transfer or a rule, until you make another change or stop the app. Undoing puts those decisions back.

**Classifications are rebuilt, not edited.** The app works them out again from the source data, edits, rules and your transfer decisions after every change. This takes about a second for 30,000 transactions.

**Not built yet:** notes on transactions, linking two transactions that the app didn't suggest (give both the Transfer category instead), and renaming or deleting categories.

## Net worth

> Net worth = assets − debts, using each account's latest balance on or before each date

- **From the first sync onward,** the app records each account's balance daily. Days when the app isn't run use the last known value.
- **Before the first sync,** cash and card balances are estimated by working backward through posted transactions. Estimates aren't stored, and the chart draws them as a dotted line.
- **Investments and loans aren't estimated backward,** because market changes and interest make that unreliable. Their history starts at the first sync unless you enter older balances.
- **An account with no data on a date is left out and listed.** The chart's line breaks where an account starts to count, and the change over a period skips accounts without a starting balance. So adding an account doesn't look like a sudden gain.
- **An account that held nothing before its first transaction** counts as zero before then, because it was most likely opened that day.
- **Property, vehicles and other debts** use values you enter with a date.
- **An account that closes** stops being reported, so its last balance would count forever. Entering 0 for the day it closed fixes that.
- **Any account can be left out,** for example one that belongs to someone else.

**Not built yet:** renaming something you added, investment transactions, and unvested shares. If an institution's balance includes unvested shares, so does net worth.

## Screens

| Screen       | Contents                                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------------------------ |
| Overview     | Net worth, this month's cash flow, accounts needing attention (not built)                                    |
| Cash flow    | Income and spending by month, each total opening its transactions, and the review list of possible transfers |
| Net worth    | Trend, breakdown by asset and debt type, estimated periods marked, manual assets                             |
| Transactions | Search, filter, sort, recategorize, unlink transfers                                                         |
| Investments  | Holdings and allocation across accounts                                                                      |
| Insights     | Month in review, recurring charges, category suggestions, questions                                          |
| Accounts     | Connections, last updated, imports, statement checks                                                         |
| Settings     | Plaid keys, rules, Insights, data folder and disk encryption, backups, recovery key                          |

Totals open what is behind them: their transactions on Cash flow, and the account or asset on Net worth. Light and dark follow the system setting.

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
| 7. Insights       | LLM analysis, designed in [insights.md](insights.md)                                      | Its own build plan is finished                                                |

Phase 4 starts with one account, because each connection is used for good.

## Risks

| Risk                                                    | Response                                                             |
| ------------------------------------------------------- | -------------------------------------------------------------------- |
| Plaid changes or ends the Trial plan                    | All data stays local; file import still works for existing accounts  |
| 10 connections run out                                  | Sandbox for development, duplicate check, then SimpleFIN             |
| An institution isn't supported or needs extra approval  | Check each one in Plaid before relying on it                         |
| Plaid Link misbehaves on a live `http://localhost` page | Plaid's docs don't address this; test it with the first real account |
| Disk encryption is off or the live file is copied       | Warn in the app; add whole-database encryption if needed             |
