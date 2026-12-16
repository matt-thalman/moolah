# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One person: the owner, who runs the app on their own computer and looks at their own finances.

The job is a **monthly review**. They sit down about once a month to see where the money went, and they're done when they can say what changed from earlier months.

The repo is meant to be public, and others may run the demo or use the app. Their needs don't shape design decisions.

## Product Purpose

Moolah shows monthly cash flow and net worth across every account in one place. It downloads transactions and balances from financial institutions, or reads them from files, and stores them in a local database.

Success means, in this order:

1. **Privacy.** The data stays on the owner's computer, even when that costs convenience.
2. **An explained month.** After a review, the owner knows what changed and why.

## Positioning

The data is stored on the owner's computer, and the only server runs there too. There is no hosted service, app account or tracking. Banks connect through the owner's own Plaid account, so Plaid sees those accounts, but the maker of the app never does.

Never claim that the data goes nowhere at all, because Plaid sees what is connected through it.

## Operating Context

- One Node process serves the app to a browser on the same computer, at `127.0.0.1`. Phones and other computers can't reach it.
- The owner starts and stops it from a terminal. It syncs when it starts if the last sync is over 12 hours old, then every 12 hours while it's open.
- It's used in a **full desktop window**. Narrower windows need to work, but aren't the case to design for.
- With about a month between visits, the owner may have forgotten how a screen works, and several weeks of transactions arrive at once.
- A review can also involve sorting uncategorized transactions, deciding possible transfers, and checking an account against a statement. These support the review. Finishing them all isn't what makes it complete.

## Capabilities and Constraints

**What it does:**

- Cash flow by month, with each total opening the transactions behind it
- Net worth over time, with estimated periods marked
- Transactions with search, filters, categories and rules, plus a review list for possible transfers
- Investment holdings
- Accounts: connections, file import with preview and undo, and checking against a statement
- Settings: Plaid keys, rules and the recovery key

**What it doesn't do:** move money or write to a bank, budgets, bill reminders, tax reports, investment performance, multiple users, remote access, or currencies other than US dollars.

**Not decided or built:** an Overview screen is described in `docs/architecture.md` but doesn't exist. The app opens on Cash flow.

**Constraints that affect design:**

- The security policy allows no third-party scripts except Plaid Link. Fonts, images and scripts must be served by the app itself.
- Each real Plaid connection permanently uses one of 10. Any step that uses one must say so first.
- Light and dark themes are both supported, and follow the system setting.
- Prefer built-in browser and Node features to new dependencies.

**Terms to keep consistent:**

| Term          | Meaning                                                               |
| ------------- | --------------------------------------------------------------------- |
| Cash flow     | Income minus spending, without movements between the owner's accounts |
| Transfer      | A movement between the owner's accounts, left out of cash flow        |
| Invested      | Money moved from cash to a brokerage, shown apart from spending       |
| Net worth     | Assets minus debts                                                    |
| Connection    | One sign-in at one institution, which can cover several accounts      |
| Uncategorized | Has no category yet, but still counts as income or spending           |
| Recovery key  | The key that opens backups on another computer                        |

Positive amounts mean money in, and debts are negative balances.

## Brand Commitments

- **Name:** Moolah
- **Logo:** a square cow with a yellow muzzle on a deep blue tile. `brand/README.md` says which file to use where. The app's header shows the reversed logo, a white cow with its yellow muzzle, `src/ui/public/logo.svg`, and the browser tab shows the tile, `src/ui/public/icon.svg`.
- **Voice, as used in the app today:** plain, short and direct. Messages say what happened and what to do next, such as "Check that it's still running in the terminal, then reload this page."

No other brand commitments have been made. The data folder, the keychain entry and other internal names still say `finance-tracker`, because changing them would strand existing data.

## Evidence on Hand

- `npm run demo -- --no-open` runs the app with two years of made-up finances from `src/server/demo.ts`.
- `docs/cash-flow.png`, `docs/net-worth.png`, `docs/transactions.png`, `docs/investments.png` and `docs/insights.png` are screenshots of that demo.

There are no users to quote, testimonials, usage figures or reviews. Don't invent any. Use only made-up or Plaid Sandbox data in mockups, screenshots and docs, and never open `~/.finance-tracker`.

## Product Principles

1. **Privacy comes before convenience.** When a feature would send data off the computer, leave it out or find a local way.
2. **Explain the change, not only the total.** The review ends when the owner knows why a month differs, so comparison between months matters more than any single figure.
3. **Every number can be opened.** A total leads to the transactions behind it.
4. **Be open about doubt.** Estimates, pending transactions, missing data and possible transfers are marked where they affect a number.
5. **Design for one owner who returns monthly.** Don't add options for other people's setups, and don't rely on the owner remembering last month's visit.

## Accessibility & Inclusion

Future design work must meet **WCAG 2.2 AA**. Charts in particular need full keyboard use, readable contrast in both themes, and meaning that doesn't depend on color alone.

The app was audited against this standard in December 2026, and the problems found were fixed. It hasn't been tested with a real screen reader, a touch screen or high-contrast mode.
