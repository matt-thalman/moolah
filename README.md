<img src="docs/hero.png" alt="Moolah: track your money with help from AI">

Moolah is a personal finance app that runs on your own computer. It collects the transactions and balances from all your accounts, and shows your monthly cash flow and your net worth over time.

- [What it does](#what-it-does)
- [Privacy](#privacy)
- [Try the demo](#try-the-demo)
- [Use it with your own data](#use-it-with-your-own-data)
- [Your data](#your-data)
- [Develop](#develop)

## What it does

### Cash flow

![Monthly income and spending for a year, with this month's totals below](docs/cash-flow.png)

Shows income and spending for each month, across every account. Money moved between your own accounts isn't counted, so a credit card payment or a transfer to savings isn't spending. Money moved into a brokerage account is shown separately, as invested. Each total opens the transactions behind it.

A loan or mortgage payment counts as spending in full. A refund reduces spending in its category. Pending transactions are included and marked.

### Net worth

![Net worth over a year, with assets and debts listed below](docs/net-worth.png)

Shows what you own minus what you owe, over time. It includes bank accounts, credit cards, investments and loans, and you can add property, vehicles and other debts by entering their values. For the time before your first sync, the app estimates cash and card balances from past transactions, and draws them as a dotted line.

### Transactions

![Transactions from every account, with filters for account, category and dates](docs/transactions.png)

Lists the transactions from every account, with search and filters. You can change a transaction's category, or add a rule that sets the category of every transaction containing some text. When the app can't tell whether two transactions are one transfer, it asks you.

### Investments

![Investment holdings in each account, split into funds and stocks](docs/investments.png)

Shows the holdings in each investment account, and how your investments are split by type, such as funds, stocks and cash. It doesn't work out returns.

### Insights

![Insights explaining November: spending above usual, uncategorized payments and a rise in net worth](docs/insights.png)

Uses an AI command-line tool that you choose to:

- Explain what changed in a month.
- Find recurring charges, fees and price increases.
- Suggest categories, and rules, for uncategorized transactions.
- Answer questions such as "How much did we spend on travel in 2025?"

It works with Claude Code, GitHub Copilot, Ollama or a command of your own. It's off until you turn it on.

### Getting your transactions in

The app connects to banks through your own [Plaid](https://plaid.com) account. It syncs when it starts, then every 12 hours while it's open.

Banks often share only a few months of history through Plaid. You can add older transactions from CSV, OFX and QFX files you download from your bank. The app shows what it would add before adding it, and an import can be undone.

## Privacy

The app and its database run on your computer. There's no hosted service, no account to sign up for and no tracking. Two outside services can see some of your data:

- Plaid sees the accounts you connect through it.
- If you turn on Insights, the AI tool's provider sees what the app sends it. A tool that runs a model on your computer, such as Ollama, sends nothing.

The app encrypts backups and bank connection secrets. Transactions and balances in the live database rely on your disk encryption, such as BitLocker, so keep that turned on.

## Try the demo

You need [Git](https://git-scm.com) and [Node.js](https://nodejs.org) 26 or later.

```sh
git clone https://github.com/matt-thalman/moolah.git
cd moolah
npm install
npm run demo
```

The app opens in your browser with two years of made-up finances. It needs no sign-up, and can't connect to a bank. To stop it, press Ctrl+C in the terminal, which also deletes the demo's data.

The demo turns on Insights with the first AI tool it finds: Claude Code, GitHub Copilot or Ollama.

## Use it with your own data

Start with Plaid's test banks, using `npm run dev`. Then connect your real banks, using `npm start`. The two keep their data in separate folders, and the app refuses to open a folder that was used for the other kind.

### Try it with test banks

1. Create a [Plaid](https://dashboard.plaid.com/signup) account. Its Sandbox is free.
2. Run `npm run dev`.
3. In **Settings**, enter your Plaid client ID and Sandbox secret. Plaid's dashboard lists them under **Developers**, then **Keys**.
4. In **Accounts**, select **Add account** and choose **First Platypus Bank**.
5. Sign in as `user_transactions_dynamic` with any password.

Transactions appear within a few minutes.

### Connect your real accounts

Plaid's free Trial plan allows 10 connections, and **each one is used for good**, even if you remove it later. One connection covers every account behind the same bank sign-in.

1. [Apply for the Trial plan](https://dashboard.plaid.com/trial-plan). It's for teams in the US and Canada created since April 15, 2026.
2. In Plaid's dashboard, fill in your [company profile](https://dashboard.plaid.com/settings/company/compliance?tab=companyProfile). Some banks refuse apps with an empty one.
3. Finish the Link steps in the [Launch Center](https://dashboard.plaid.com/developers/launch-center). If it asks for a data use case, choose the closest to personal finance.
4. Run `npm start`. The first time, the app shows a recovery key. Save it in a password manager, because your backups can't be opened on another computer without it.
5. In **Settings**, enter your client ID and **Production** secret.
6. In **Accounts**, connect one bank you know well, and select every account you want from it.
7. When its transactions have arrived, open an account and use **Check against a statement**. Connect the rest once a month matches.

### Add older transactions from a file

1. On your bank's site, download the account's transactions as CSV, OFX or QFX. Keep the file outside this repo.
2. In **Accounts**, select **Import a file**, then choose the account and the file.
3. Check the preview. Transactions you already have are left out.
4. Select **Add**. You can undo it later on the same page.

### Turn on Insights

In **Settings**, select **Turn on Insights** and choose a command. If it sends your data somewhere new, the app asks you to agree first.

## Your data

| What                 | Where                                      |
| -------------------- | ------------------------------------------ |
| Database and backups | `.finance-tracker` in your home folder     |
| Test bank data       | `.finance-tracker-dev` in your home folder |
| Encryption key       | Your operating system's credential store   |

To use a different folder, run `npm start -- --data-folder <path>`. The app refuses any folder inside a Git repository.

### Back up and restore

The app makes a backup each day you use it. It keeps only the 30 newest backups, including ones from `npm run backup`, and deletes older ones. Backups are stored on the same disk as your data, so copy them to another drive.

Stop the app before running these commands.

| Command                            | What it does                                                     |
| ---------------------------------- | ---------------------------------------------------------------- |
| `npm run backup`                   | Saves an encrypted backup                                        |
| `npm run restore -- <backup file>` | Replaces your data with a backup, keeping the old data beside it |
| `npm run unlock`                   | Re-enters your recovery key if this computer has lost it         |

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
