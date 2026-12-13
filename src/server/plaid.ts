import type {
  AccountType,
  SecurityType,
  SourceAccount,
  SourceChanges,
  SourceHolding,
  SourceTransaction,
} from '../core/model.ts';
import { toCents, toDecimalText } from '../core/money.ts';
import { SourceError } from './sourceError.ts';

const HISTORY_DAYS = 730;
const PAGE_SIZE = 500;
const TIMEOUT_MS = 30_000;
const API_VERSION = '2020-09-14';
const MAX_RESTARTS = 5;
const ALREADY_REMOVED = ['ITEM_NOT_FOUND', 'ITEM_CONCURRENTLY_DELETED', 'INVALID_ACCESS_TOKEN'];
const CHANGED_WHILE_READING = 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION';

export interface PlaidKeys {
  clientId: string;
  secret: string;
}

// The parts of Plaid's responses that this app uses. See https://plaid.com/docs/api/.

interface PlaidCurrency {
  iso_currency_code: string | null;
  unofficial_currency_code: string | null;
}

export interface PlaidAccount {
  account_id: string;
  name: string;
  mask: string | null;
  type: string;
  subtype: string | null;
  balances: PlaidCurrency & { current: number | null };
}

export interface PlaidTransaction extends PlaidCurrency {
  transaction_id: string;
  account_id: string;
  pending_transaction_id: string | null;
  amount: number;
  date: string;
  authorized_date: string | null;
  name: string;
  merchant_name?: string | null;
  personal_finance_category?: { primary: string; detailed: string } | null;
  pending: boolean;
}

export interface PlaidSecurity {
  security_id: string;
  name: string | null;
  ticker_symbol: string | null;
  type: string | null;
  is_cash_equivalent: boolean | null;
}

export interface PlaidHolding extends PlaidCurrency {
  account_id: string;
  security_id: string;
  quantity: number | null;
  institution_price: number | null;
  institution_value: number | null;
  cost_basis: number | null;
}

interface PlaidSyncPage {
  transactions_update_status: string;
  added: PlaidTransaction[];
  modified: PlaidTransaction[];
  removed: { transaction_id: string }[];
  next_cursor: string;
  has_more: boolean;
}

/**
 * The only module that knows about Plaid. It calls the web API directly because Plaid's own
 * library takes about 20 seconds to load, and only a few endpoints are needed.
 */
export class PlaidSource {
  readonly #keys: PlaidKeys;
  readonly #url: string;

  constructor(keys: PlaidKeys, url: string) {
    this.#keys = keys;
    this.#url = url;
  }

  /** Fails unless Plaid accepts the keys. */
  async checkKeys(): Promise<void> {
    await this.#call('/institutions/search', {
      query: 'Platypus',
      products: null,
      country_codes: ['US'],
    });
  }

  /** Starts Plaid Link for a new connection, or to repair the one that owns `accessToken`. */
  async createLinkToken(
    userId: string,
    accessToken?: string,
    chooseAccounts = false,
  ): Promise<string> {
    const response = await this.#call<{ link_token: string }>('/link/token/create', {
      client_name: 'Finance Tracker',
      language: 'en',
      country_codes: ['US'],
      user: { client_user_id: userId },
      // Asks permission to read holdings, without hiding institutions that don't have any.
      additional_consented_products: ['investments'],
      ...(accessToken
        ? {
            access_token: accessToken,
            ...(chooseAccounts ? { update: { account_selection_enabled: true } } : {}),
          }
        : {
            products: ['transactions'],
            // Plaid's default is 90 days, and this cannot be changed once connected.
            transactions: { days_requested: HISTORY_DAYS },
          }),
    });
    return response.link_token;
  }

  async exchangePublicToken(
    publicToken: string,
  ): Promise<{ accessToken: string; sourceId: string }> {
    const response = await this.#call<{ access_token: string; item_id: string }>(
      '/item/public_token/exchange',
      { public_token: publicToken },
    );
    return { accessToken: response.access_token, sourceId: response.item_id };
  }

  /** Ends Plaid's access for good. Succeeds if it had already ended. */
  async removeConnection(accessToken: string): Promise<void> {
    try {
      await this.#call('/item/remove', { access_token: accessToken });
    } catch (error) {
      if (!(error instanceof SourceError && ALREADY_REMOVED.includes(error.code))) throw error;
    }
  }

  /** Reads every page of changes. Nothing is returned unless all of them were read. */
  async fetchChanges(accessToken: string, cursor: string | null): Promise<SourceChanges> {
    for (let restarts = 0; ; restarts++) {
      try {
        return await this.#readPages(accessToken, cursor);
      } catch (error) {
        // Plaid requires starting again from the first page when data changes between pages.
        const canRestart = error instanceof SourceError && error.code === CHANGED_WHILE_READING;
        if (!canRestart || restarts === MAX_RESTARTS) throw error;
      }
    }
  }

  async #readPages(accessToken: string, start: string | null): Promise<SourceChanges> {
    const transactions: SourceTransaction[] = [];
    const removedSourceIds: string[] = [];
    let cursor = start;
    for (;;) {
      const page = await this.#call<PlaidSyncPage>('/transactions/sync', {
        access_token: accessToken,
        count: PAGE_SIZE,
        options: { personal_finance_category_version: 'v2' },
        ...(cursor ? { cursor } : {}),
      });
      transactions.push(...[...page.added, ...page.modified].map(toTransaction));
      removedSourceIds.push(...page.removed.map((removed) => removed.transaction_id));
      // Empty until Plaid has transactions ready.
      cursor = page.next_cursor || cursor;
      if (page.has_more) continue;

      // The sync response can leave out accounts that have no transactions.
      const { accounts, item } = await this.#call<{
        accounts: PlaidAccount[];
        item: { consent_expiration_time?: string | null };
      }>('/accounts/get', { access_token: accessToken });
      const converted = accounts.map(toAccount);
      return {
        accounts: converted,
        holdings: converted.some(({ type }) => type === 'investment')
          ? await this.#readHoldings(accessToken)
          : null,
        transactions,
        removedSourceIds,
        cursor,
        consentExpiresAt: item.consent_expiration_time ?? null,
        historyComplete: page.transactions_update_status === 'HISTORICAL_UPDATE_COMPLETE',
      };
    }
  }

  /** A failure is returned, not thrown, so that it never holds up balances and transactions. */
  async #readHoldings(accessToken: string): Promise<SourceChanges['holdings']> {
    try {
      const { holdings, securities } = await this.#call<{
        holdings: PlaidHolding[];
        securities: PlaidSecurity[];
      }>('/investments/holdings/get', { access_token: accessToken });
      const byId = new Map(securities.map((security) => [security.security_id, security]));
      return holdings.map((holding) => toHolding(holding, byId.get(holding.security_id)));
    } catch (error) {
      if (error instanceof SourceError) return { problem: error.code };
      throw error;
    }
  }

  /**
   * Keeps only the code of an error, because the rest can contain account details.
   * Redirects are refused so that the keys are never sent anywhere else.
   */
  async #call<T>(path: string, body: object): Promise<T> {
    let response: Response;
    let result: unknown;
    try {
      response = await fetch(`${this.#url}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Plaid-Version': API_VERSION,
          'PLAID-CLIENT-ID': this.#keys.clientId,
          'PLAID-SECRET': this.#keys.secret,
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      result = await response.json();
    } catch {
      throw new SourceError('UNREACHABLE');
    }
    if (response.ok) return result as T;
    const code = (result as { error_code?: unknown } | null)?.error_code;
    throw new SourceError(typeof code === 'string' ? code : `HTTP_${response.status}`);
  }
}

const ACCOUNT_TYPES: Record<string, AccountType> = {
  depository: 'cash',
  credit: 'credit',
  loan: 'loan',
  investment: 'investment',
  brokerage: 'investment',
};

function toAccount(account: PlaidAccount): SourceAccount {
  const type = ACCOUNT_TYPES[account.type] ?? 'other';
  const { current } = account.balances;
  const balance = current === null ? null : toCents(current);
  return {
    sourceId: account.account_id,
    name: account.name,
    mask: account.mask,
    type,
    subtype: account.subtype,
    currency: currencyOf(account.balances),
    // Plaid reports what is owed as a positive number.
    balanceCents:
      balance !== null && (type === 'credit' || type === 'loan') ? 0 - balance : balance,
  };
}

function toTransaction(transaction: PlaidTransaction): SourceTransaction {
  return {
    sourceId: transaction.transaction_id,
    accountSourceId: transaction.account_id,
    replacesSourceId: transaction.pending_transaction_id,
    // Plaid uses positive numbers for money leaving the account.
    amountCents: 0 - toCents(transaction.amount),
    currency: currencyOf(transaction),
    postedDate: transaction.date,
    authorizedDate: transaction.authorized_date,
    description: transaction.name,
    merchant: transaction.merchant_name ?? null,
    category: transaction.personal_finance_category?.primary ?? null,
    categoryDetail: transaction.personal_finance_category?.detailed ?? null,
    pending: transaction.pending,
  };
}

const SECURITY_TYPES: Record<string, SecurityType> = {
  cash: 'cash',
  cryptocurrency: 'crypto',
  derivative: 'option',
  equity: 'stock',
  etf: 'fund',
  'fixed income': 'bond',
  'mutual fund': 'fund',
};

function toHolding(holding: PlaidHolding, security: PlaidSecurity | undefined): SourceHolding {
  const { quantity, institution_price: price, cost_basis: cost } = holding;
  const calculated = quantity !== null && price !== null ? quantity * price : null;
  const value = holding.institution_value ?? calculated;
  const ticker = security?.ticker_symbol ?? null;
  return {
    accountSourceId: holding.account_id,
    security: {
      sourceId: holding.security_id,
      name: security?.name ?? ticker ?? 'Unnamed holding',
      ticker,
      type: security?.is_cash_equivalent
        ? 'cash'
        : (SECURITY_TYPES[security?.type ?? ''] ?? 'other'),
    },
    quantity: quantity === null ? null : toDecimalText(quantity),
    price: price === null ? null : toDecimalText(price),
    valueCents: value === null ? null : toCents(value),
    costCents: cost === null ? null : toCents(cost),
    currency: currencyOf(holding),
  };
}

function currencyOf(value: PlaidCurrency): string {
  return value.iso_currency_code ?? value.unofficial_currency_code ?? 'USD';
}
