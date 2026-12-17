<img src="docs/hero.png" alt="Moolah: track your money with help from AI">

Moolah shows your cash flow and net worth across all your accounts. It runs on your own computer.

![Monthly income and spending for a year, with this month's totals below](docs/cash-flow.png)

- **Cash flow:** monthly income and spending, without transfers between your own accounts or card payments.
- **Net worth:** cash, investments, loans and property over time.
- **Insights:** an AI tool you choose, such as Claude Code or a model on your computer, explains each month and finds recurring charges. It's off until you turn it on, and the app works out every figure it shows.
- **Local:** your data is stored only on your computer, with no hosted service or tracking. Plaid sees the bank accounts you connect through it, and an AI tool's provider sees what Insights sends it.

It connects to banks through your own [Plaid](https://plaid.com) account, and can import CSV, OFX and QFX files. It supports US dollars only. It's a personal project in early development, so check its numbers against your statements.

## Try the demo

You need [Git](https://git-scm.com) and [Node.js](https://nodejs.org) 26 or later.

```sh
git clone https://github.com/matt-thalman/moolah.git
cd moolah
npm install
npm run demo
```

The app opens in your browser with two years of made-up finances. It needs no sign-up, and can't connect to a bank. To stop it, press Ctrl+C in the terminal, which also deletes the demo's data.

![Net worth over a year, with assets and debts listed below](docs/net-worth.png)

![Transactions from every account, with filters for account, category and dates](docs/transactions.png)

![Investment holdings in each account, split into funds and stocks](docs/investments.png)

The demo turns on Insights with the first AI tool it finds: Claude Code, GitHub Copilot or Ollama. The [Insights doc](docs/insights.md) explains what it sends and where.

![Insights explaining November: spending above usual, uncategorized payments and a rise in net worth](docs/insights.png)

## Use it with your own data

Run `npm start`. The first time, the app shows a recovery key. Save it in a password manager, because your backups can't be opened on another computer without it.

Before connecting your banks, try Plaid's test banks.

## Try it with test banks

1. Create a [Plaid](https://dashboard.plaid.com/signup) account. Its Sandbox is free.
2. Run `npm run dev`. This uses its own data folder, `.finance-tracker-dev`.
3. In **Settings**, enter your Plaid client ID and Sandbox secret. Plaid's dashboard lists them under **Developers**, then **Keys**.
4. In **Accounts**, select **Add account** and choose **First Platypus Bank**.
5. Sign in as `user_transactions_dynamic` with any password.

Transactions appear within a few minutes.

## Connect your real accounts

Plaid's free Trial plan allows 10 connections, and **each one is used for good**, even if you remove it later. One connection covers every account behind the same bank sign-in.

1. [Apply for the Trial plan](https://dashboard.plaid.com/trial-plan). It's for teams in the US and Canada created since April 15, 2026.
2. In Plaid's dashboard, fill in your [company profile](https://dashboard.plaid.com/settings/company/compliance?tab=companyProfile). Some banks refuse apps with an empty one.
3. Finish the Link steps in the [Launch Center](https://dashboard.plaid.com/developers/launch-center). If it asks for a data use case, choose the closest to personal finance.
4. Run `npm start`. In **Settings**, enter your client ID and **Production** secret.
5. In **Accounts**, connect one bank you know well, and select every account you want from it.
6. When its transactions have arrived, open an account and use **Check against a statement**. Connect the rest once a month matches.

Test data and real data can't be mixed. The app refuses to open a folder that was used for the other kind.

## Add older transactions from a file

Banks often share only a few months through Plaid. To add more:

1. On your bank's site, download the account's transactions as CSV, OFX or QFX. Keep the file outside this repo.
2. In **Accounts**, select **Import a file**, then choose the account and the file.
3. Check the preview. Transactions you already have are left out.
4. Select **Add**. You can undo it later on the same page.

## Where your data lives

| What                 | Where                                    |
| -------------------- | ---------------------------------------- |
| Database and backups | `.finance-tracker` in your home folder   |
| Encryption key       | Your operating system's credential store |

The app encrypts backups and bank connection secrets. Transactions and balances in the live database rely on your disk encryption, such as BitLocker, so keep that turned on.

To use a different folder, run `npm start -- --data-folder <path>`. The app refuses any folder inside a Git repository.

## Back up and restore

Stop the app before running these commands.

| Command                            | What it does                                                     |
| ---------------------------------- | ---------------------------------------------------------------- |
| `npm run backup`                   | Saves an encrypted backup                                        |
| `npm run restore -- <backup file>` | Replaces your data with a backup, keeping the old data beside it |
| `npm run unlock`                   | Re-enters your recovery key if this computer has lost it         |

The app also makes a backup each day you use it. It keeps only the 30 newest backups, including ones from `npm run backup`, and deletes older ones. Backups are stored on the same disk as your data, so copy them to another drive.

## Develop

| Command                     | What it does                                           |
| --------------------------- | ------------------------------------------------------ |
| `npm run dev`               | Runs with separate development data and live reload    |
| `npm run check`             | Runs type checking, linting, the secret scan and tests |
| `npm run format`            | Fixes formatting                                       |
| `npm run scan -- --history` | Scans every version of every file for secrets          |

`npm install` also sets up a Git hook that blocks commits containing secrets or financial data files.

The [architecture doc](docs/architecture.md) explains how it works and why.

## License

[MIT](LICENSE). The Geist font has its own [SIL Open Font License](src/ui/fonts/geist-license.txt).
