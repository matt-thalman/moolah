# Finance Tracker

A local-only personal finance app. One Node process serves a React UI on 127.0.0.1. Read `docs/architecture.md` before starting a new phase.

## Protect the user's data

- Never read, list or open `~/.finance-tracker`. It holds someone's real finances.
- Never run `npm start`, `npm run backup`, `npm run restore` or `npm run unlock` without `--dev` or a temporary `--data-folder`.
- Use `npm run dev -- --no-open` to see changes. It uses `~/.finance-tracker-dev`.
- `npm run demo -- --no-open` shows two years of made-up data, needs no keys, and deletes its data when stopped.
- Never connect a real bank or enter a Production secret. Each real connection permanently uses one of 10.
- Use only made-up or Plaid Sandbox data in tests, screenshots and docs.
- Never log amounts, descriptions, account names, tokens or keys.
- Run a real LLM only on the demo's or Plaid Sandbox's data, and never keep or log what it prints.
- This repo is meant to be public. Keep names, email addresses and private URLs out of it.

## Commands

- `npm run check` must pass before work is finished. It runs types, lint, the secret scan and tests.
- `npm run format` fixes formatting.
- `npm run scan -- --history` scans every commit for secrets.
- `node --test test/backup.test.ts` runs one test file.

## Layout

- `src/core`: pure logic and shared types. No I/O and no imports from `server` or `ui`.
- `src/server`: database, encryption, backups and API.
- `src/server/plaid.ts`: the only module that knows about Plaid. It calls the web API directly because Plaid's npm package takes about 20 seconds to load.
- `src/server/plaidSetup.ts`: Plaid's keys, and whether a data folder belongs to test banks or real ones.
- `test/fakePlaid.ts`: a simulated Plaid server. Tests never contact the real one.
- `src/server/llm.ts`: the only module that runs an LLM command for Insights. Its options keep the command from using tools or saving a copy.
- `src/server/insights.ts`: gathers each analysis's data, runs it and saves the result. See `docs/insights.md`.
- `src/core/insights`: what each analysis sends and expects back. The app works out every figure, and the LLM refers to them as `{f1}`.
- `test/fakeLlm.ts`: a stand-in LLM command. Tests never run a real one.
- `src/server/classification.ts`: works out each transaction's category and whether it counts as income, spending or a transfer.
- `src/server/demo.ts`: the demo's made-up finances. README's screenshots come from it.
- `src/core/netWorth.ts`: works out what each account or asset was worth on any day.
- `src/core/importFile.ts`: reads CSV, OFX and QFX files.
- `src/core/guessCategory.ts`: works out categories for transactions from files.
- `src/core/match.ts`: decides whether two sources mean the same transaction.
- `test/app.ts`: starts the app against the simulated Plaid for API tests.
- `src/ui`: React app. It may import from `core` but not from `server`.
- `src/server/migrations`: numbered SQL files, applied in order. Never edit one that has been released.

## Conventions

- Node runs the TypeScript directly, so use only erasable syntax (no enums or parameter properties) and include `.ts` in imports.
- Store money as whole cents in INTEGER columns. Never use floating-point numbers for money.
- Positive amounts mean money in. Debts are negative balances.
- Calendar days are `YYYY-MM-DD` text. Use `src/core/day.ts`, which keeps time zones from shifting them.
- Throw `SourceError` for failures at a bank or Plaid. Keep only the error code, because the rest can contain account details.
- Refer to a transaction by its `id`. Its `source_id` changes when a pending transaction posts.
- A transaction with `reported = 0` came from a file or an earlier connection. Let the connection take it over instead of adding another.
- Call `reclassify` in the same database transaction as any change to transactions, accounts, edits, rules or transfer links.
- Never delete a row from `connections`. They count how many of Plaid's connections are used.
- Throw `UserError` for problems the user can fix, with a message that says how.
- Any API route that changes data or returns a secret must be a POST, so the origin check applies.
- Prefer Node's built-in modules to new dependencies.
