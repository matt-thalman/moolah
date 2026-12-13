/** What every source of financial data is converted into before it is stored. */

export type AccountType = 'cash' | 'credit' | 'loan' | 'investment' | 'other';

export interface SourceAccount {
  sourceId: string;
  name: string;
  /** The last few digits of the account number. */
  mask: string | null;
  type: AccountType;
  subtype: string | null;
  currency: string;
  /** Debts are negative. */
  balanceCents: number | null;
}

export interface SourceTransaction {
  sourceId: string;
  accountSourceId: string;
  /** The pending transaction that this posted one takes over from. */
  replacesSourceId: string | null;
  /** Positive means money in. */
  amountCents: number;
  currency: string;
  postedDate: string;
  authorizedDate: string | null;
  description: string;
  merchant: string | null;
  category: string | null;
  categoryDetail: string | null;
  pending: boolean;
}

export type SecurityType = 'cash' | 'stock' | 'fund' | 'bond' | 'crypto' | 'option' | 'other';

/** A position in an investment account. */
export interface SourceHolding {
  accountSourceId: string;
  security: {
    sourceId: string;
    name: string;
    ticker: string | null;
    type: SecurityType;
  };
  /** Exact decimal text. */
  quantity: string | null;
  price: string | null;
  valueCents: number | null;
  /** What was paid for the whole position. */
  costCents: number | null;
  currency: string;
}

/** Everything that changed since `cursor` was last saved. */
export interface SourceChanges {
  accounts: SourceAccount[];
  /** All current holdings, why they couldn't be read, or null if there are no such accounts. */
  holdings: SourceHolding[] | { problem: string } | null;
  transactions: SourceTransaction[];
  removedSourceIds: string[];
  cursor: string | null;
  /** When the institution will stop sharing unless the user signs in again, if it has said so. */
  consentExpiresAt: string | null;
  /** False while the source is still gathering older transactions. */
  historyComplete: boolean;
}
