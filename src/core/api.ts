/** Types shared by the server and the UI. */

import type { MonthTotals } from './cashFlow.ts';
import type { DecidedBy, Flow } from './classify.ts';
import type { Columns, FileTransaction } from './importFile.ts';
import type { AccountType, SecurityType } from './model.ts';
import type { KnownBalance, NetWorthChange, NetWorthPoint } from './netWorth.ts';

export interface BackupInfo {
  name: string;
  size: number;
  createdAt: string;
}

export interface AppStatus {
  /** `development` uses Plaid's test banks, and `demo` uses made-up data without Plaid. */
  mode: 'real' | 'development' | 'demo';
  dataFolder: string;
  backupFolder: string;
  recoveryKeySaved: boolean;
  /** `unknown` when the operating system would not say. */
  diskEncryption: 'on' | 'off' | 'unknown';
  backups: BackupInfo[];
  plaid: 'needs-keys' | 'ready';
  /** Every connection ever made, because removing one doesn't give it back. */
  connectionsUsed: number;
}

/** How many real connections Plaid's free Trial plan allows, ever. */
export const TRIAL_CONNECTIONS = 10;

export interface AccountInfo {
  id: number;
  name: string;
  mask: string | null;
  type: AccountType;
  subtype: string | null;
  currency: string;
  balanceCents: number | null;
}

export interface ConnectionInfo {
  id: number;
  institution: string;
  accounts: AccountInfo[];
  syncing: boolean;
  historyComplete: boolean;
  lastSyncedAt: string | null;
  problem: string | null;
  /** Why the holdings of its investment accounts couldn't be read, as an error code. */
  holdingsProblem: string | null;
  /** When the institution will stop sharing data unless the user signs in again, if known. */
  consentExpiresAt: string | null;
  /** Set once it's disconnected. Only its history is left. */
  disconnectedAt: string | null;
}

/** The result of downloading everything again. */
export interface DownloadResult {
  /** How many transactions Plaid has for this connection. */
  received: number;
  /** How many of them were missing here. */
  added: number;
}

/** What the user chose about how to read a file. Anything left out is guessed. */
export interface ReadingOptions {
  columns?: Columns;
  /** Whether the file has money in and money out the other way around. */
  reversed?: boolean;
}

export interface ImportRow extends FileTransaction {
  /**
   * `here` is already in the app. `covered` isn't, although the account's connection reported
   * other transactions from that time.
   */
  status: 'new' | 'here' | 'covered';
  /** The one that is already here. */
  match: { description: string; date: string } | null;
}

export interface ImportPreview {
  /** Null unless it is a CSV file. */
  csv: { names: string[]; columns: Columns } | null;
  reversed: boolean;
  rows: ImportRow[];
  /** Lines without a date and amount that can be read. */
  unreadable: number[];
  /** The last digits of the account number, if the file says. */
  accountEnding: string | null;
  /** The first day the account's connection reported, or null if nothing is connected. */
  connectedSince: string | null;
}

export interface ImportInfo {
  id: number;
  accountId: number;
  fileName: string;
  importedAt: string;
  /** How many transactions undoing it would remove. */
  count: number;
  from: string;
  to: string;
}

/** What posted to one account during a statement's period. */
export interface StatementPeriod {
  /** The first day with any transactions, or null if there are none. */
  earliest: string | null;
  transactions: { id: number; postedDate: string; description: string; amountCents: number }[];
}

export interface TransactionInfo {
  id: number;
  accountId: number;
  date: string;
  description: string;
  merchant: string | null;
  categoryId: string | null;
  decidedBy: DecidedBy;
  flow: Flow;
  amountCents: number;
  currency: string;
  pending: boolean;
  /** The other half, if this is a transfer between two connected accounts. */
  transfer: { transactionId: number; accountId: number } | null;
}

/** The columns that a list of transactions can be sorted by. */
export const TRANSACTION_SORTS = ['date', 'description', 'category', 'account', 'amount'] as const;
export type TransactionSort = (typeof TRANSACTION_SORTS)[number];
export type SortOrder = 'asc' | 'desc';

export interface TransactionPage {
  transactions: TransactionInfo[];
  /** How many match in total, across all pages. */
  total: number;
  /** What they add up to, or null if they are in different currencies. */
  sumCents: number | null;
  currency: string | null;
}

export interface CashFlow {
  months: MonthTotals[];
  /** The day of the earliest transaction that counts, or null if there are none. */
  since: string | null;
  /** Whether some transactions were left out because they are not in US dollars. */
  hasOtherCurrencies: boolean;
}

/** Names a change that can be undone until the next one. */
export interface Undoable {
  undoId: number;
}

/** What a rule changes among the transactions that are already here. */
export interface RuleReach {
  count: number;
  /** The day of the earliest one, or null if there are none. */
  earliest: string | null;
}

/** Transactions that might be counted wrongly until the user decides. */
export interface Review {
  /** Pairs that might be one transfer. */
  pairs: { out: TransactionInfo; in: TransactionInfo }[];
  /** Labeled as transfers by the bank, but with no other half in a connected account. */
  unmatched: TransactionInfo[];
  /** Everything that needs a decision, including any left out of the lists above. */
  total: number;
  /** The months whose totals they could change, as YYYY-MM, earliest first. */
  months: string[];
}

export type AssetKind = 'property' | 'vehicle' | 'other' | 'debt';

/** An account or something the user added, as it counts toward net worth. */
export interface NetWorthItemInfo {
  /** Such as `account-3` or `asset-1`. */
  id: string;
  name: string;
  mask: string | null;
  /** Null for something the user added. */
  institution: string | null;
  kind: AccountType | AssetKind;
  /** Null if no balance is known. */
  cents: number | null;
  /** The day the latest balance is from. */
  asOf: string | null;
  /** The first day with any data. */
  since: string | null;
  included: boolean;
}

export interface NetWorth {
  today: string;
  points: NetWorthPoint[];
  change: NetWorthChange;
  items: NetWorthItemInfo[];
  /** Whether some accounts were left out because they are not in US dollars. */
  hasOtherCurrencies: boolean;
}

export interface NetWorthItemDetails {
  item: NetWorthItemInfo;
  /** Newest first, leaving out reported days on which nothing changed. */
  balances: KnownBalance[];
}

export interface HoldingInfo {
  id: number;
  accountId: number;
  name: string;
  ticker: string | null;
  type: SecurityType;
  quantity: string | null;
  price: string | null;
  valueCents: number | null;
  costCents: number | null;
  currency: string;
}

export interface InvestmentAccount {
  id: number;
  name: string;
  mask: string | null;
  institution: string;
  currency: string;
  balanceCents: number | null;
  /** The day the holdings are from, or null if they were never read. */
  holdingsDate: string | null;
  holdingsProblem: string | null;
}

export interface Investments {
  accounts: InvestmentAccount[];
  /** Largest first. */
  holdings: HoldingInfo[];
}
