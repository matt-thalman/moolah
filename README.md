# Finance Tracker

A local app for seeing your cash flow and net worth across all your accounts. It runs on your own computer, and your financial data never goes in this repo.

**Status:** early development. The data folder, encryption and backups work. Connecting accounts comes next. See the [design](docs/design.md) for the plan.

## Run it

You need [Node.js](https://nodejs.org) 26 or later.

```sh
npm install
npm start
```

The app opens in your browser. The first time, it shows a recovery key. Save it in a password manager, because your backups can't be opened on another computer without it.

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

The app also makes a backup each day you use it. Backups are stored on the same disk as your data, so copy them to another drive.

## Develop

| Command          | What it does                                           |
| ---------------- | ------------------------------------------------------ |
| `npm run dev`    | Runs with separate development data and live reload    |
| `npm run check`  | Runs type checking, linting, the secret scan and tests |
| `npm run format` | Fixes formatting                                       |

`npm install` also sets up a Git hook that blocks commits containing secrets or financial data files.
