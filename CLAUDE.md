# Finance Tracker

A local-only personal finance app. One Node process serves a React UI on 127.0.0.1. Read `docs/design.md` before starting a new phase.

## Protect the user's data

- Never read, list or open `~/.finance-tracker`. It holds someone's real finances.
- Never run `npm start`, `npm run backup`, `npm run restore` or `npm run unlock` without `--dev` or a temporary `--data-folder`.
- Use `npm run dev -- --no-open` to see changes. It uses `~/.finance-tracker-dev`.
- Use only made-up or Plaid Sandbox data in tests, screenshots and docs.
- Never log amounts, descriptions, account names, tokens or keys.
- This repo is meant to be public. Keep names, email addresses and private URLs out of it.

## Commands

- `npm run check` must pass before work is finished. It runs types, lint, the secret scan and tests.
- `npm run format` fixes formatting.
- `node --test test/backup.test.ts` runs one test file.

## Layout

- `src/core`: pure logic and shared types. No I/O and no imports from `server` or `ui`.
- `src/server`: database, encryption, backups and API.
- `src/ui`: React app. It may import from `core` but not from `server`.
- `src/server/migrations`: numbered SQL files, applied in order. Never edit one that has been released.

## Conventions

- Node runs the TypeScript directly, so use only erasable syntax (no enums or parameter properties) and include `.ts` in imports.
- Store money as whole cents in INTEGER columns. Never use floating-point numbers for money.
- Positive amounts mean money in. Debts are negative balances.
- Throw `UserError` for problems the user can fix, with a message that says how.
- Any API route that changes data or returns a secret must be a POST, so the origin check applies.
- Prefer Node's built-in modules to new dependencies.
