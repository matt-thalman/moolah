import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type {
  PlaidAccount,
  PlaidHolding,
  PlaidSecurity,
  PlaidTransaction,
} from '../src/server/plaid.ts';

export const FAKE_KEYS = { clientId: 'a'.repeat(24), secret: 'b'.repeat(30) };

type Change =
  | { kind: 'added' | 'modified'; transaction: PlaidTransaction }
  | { kind: 'removed'; transaction: { transaction_id: string; account_id: string } };

interface Failure {
  path: string;
  /** How many requests to let through first. */
  after: number;
  code: string;
}

export function fakeAccount(id: string, changes: Partial<PlaidAccount> = {}): PlaidAccount {
  return {
    account_id: id,
    name: `Account ${id}`,
    mask: '0000',
    type: 'depository',
    subtype: 'checking',
    balances: {
      current: 100,
      iso_currency_code: 'USD',
      unofficial_currency_code: null,
    },
    ...changes,
  };
}

export function fakeTransaction(
  id: string,
  changes: Partial<PlaidTransaction> = {},
): PlaidTransaction {
  return {
    transaction_id: id,
    account_id: 'checking',
    pending_transaction_id: null,
    amount: 10,
    iso_currency_code: 'USD',
    unofficial_currency_code: null,
    date: '2026-01-15',
    authorized_date: null,
    name: `Transaction ${id}`,
    merchant_name: null,
    personal_finance_category: null,
    pending: false,
    ...changes,
  };
}

export function fakeSecurity(id: string, changes: Partial<PlaidSecurity> = {}): PlaidSecurity {
  return {
    security_id: id,
    name: `Security ${id}`,
    ticker_symbol: null,
    type: 'equity',
    is_cash_equivalent: false,
    ...changes,
  };
}

export function fakeHolding(
  accountId: string,
  securityId: string,
  changes: Partial<PlaidHolding> = {},
): PlaidHolding {
  return {
    account_id: accountId,
    security_id: securityId,
    quantity: 1,
    institution_price: 10,
    institution_value: null,
    cost_basis: null,
    iso_currency_code: 'USD',
    unofficial_currency_code: null,
    ...changes,
  };
}

/** One connected institution. Cursors are positions in its list of changes. */
export class FakeItem {
  readonly accounts: PlaidAccount[];
  readonly changes: Change[] = [];
  readonly current = new Map<string, PlaidTransaction>();
  status = 'HISTORICAL_UPDATE_COMPLETE';
  holdings: PlaidHolding[] = [];
  securities: PlaidSecurity[] = [];
  consentExpiresAt: string | null = null;

  constructor(accounts: PlaidAccount[]) {
    this.accounts = accounts;
  }

  add(...transactions: PlaidTransaction[]): void {
    for (const transaction of transactions) {
      this.changes.push({ kind: 'added', transaction });
      this.current.set(transaction.transaction_id, transaction);
    }
  }

  modify(transaction: PlaidTransaction): void {
    this.changes.push({ kind: 'modified', transaction });
    this.current.set(transaction.transaction_id, transaction);
  }

  remove(id: string): void {
    const transaction = this.current.get(id);
    if (!transaction) throw new Error(`There is no transaction ${id}`);
    const { transaction_id, account_id } = transaction;
    this.changes.push({ kind: 'removed', transaction: { transaction_id, account_id } });
    this.current.delete(id);
  }
}

/** Answers the Plaid endpoints this app uses, over real HTTP. */
export class FakePlaid {
  readonly items = new Map<string, FakeItem>();
  readonly requests: { path: string; body: Record<string, unknown> }[] = [];
  readonly failures: Failure[] = [];
  pageSize = 500;
  readonly #holds = new Map<string, () => Promise<void>>();
  readonly #server = createServer(async (request, response) => {
    const path = request.url ?? '';
    const { status, body } = this.#answer(path, request, await readJson(request));
    await this.#holds.get(path)?.();
    response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  });

  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise((resolve) => this.#server.close(resolve));
  }

  /** Makes the next answer from `path` wait until `now` is called. */
  hold(path: string): { reached: Promise<void>; now: () => void } {
    const reached = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    this.#holds.set(path, () => {
      this.#holds.delete(path);
      reached.resolve();
      return released.promise;
    });
    return { reached: reached.promise, now: released.resolve };
  }

  /** `name` becomes part of the tokens: use `public-<name>` to connect it. */
  addItem(name: string, accounts: PlaidAccount[]): FakeItem {
    const item = new FakeItem(accounts);
    this.items.set(name, item);
    return item;
  }

  #answer(path: string, request: IncomingMessage, body: Record<string, unknown>) {
    this.requests.push({ path, body });
    const fail = (code: string) => ({
      status: 400,
      body: {
        error_code: code,
        error_type: 'TEST',
        error_message: 'private details',
        request_id: 'r',
      },
    });

    if (
      request.headers['plaid-client-id'] !== FAKE_KEYS.clientId ||
      request.headers['plaid-secret'] !== FAKE_KEYS.secret
    ) {
      return fail('INVALID_API_KEYS');
    }
    const index = this.failures.findIndex((failure) => failure.path === path);
    const failure = this.failures[index];
    if (failure && failure.after-- <= 0) {
      this.failures.splice(index, 1);
      return fail(failure.code);
    }

    const succeed = (result: object) => ({ status: 200, body: { request_id: 'r', ...result } });
    const item = this.items.get(String(body.access_token).replace('access-', ''));
    switch (path) {
      case '/institutions/search':
        return succeed({ institutions: [] });
      case '/link/token/create':
        return succeed({ link_token: 'link-token', expiration: '2030-01-01T00:00:00Z' });
      case '/item/public_token/exchange': {
        const name = String(body.public_token).replace('public-', '');
        if (!this.items.has(name)) return fail('INVALID_PUBLIC_TOKEN');
        return succeed({ access_token: `access-${name}`, item_id: `item-${name}` });
      }
      case '/accounts/get':
        return item
          ? succeed({
              accounts: item.accounts,
              item: { consent_expiration_time: item.consentExpiresAt },
            })
          : fail('INVALID_ACCESS_TOKEN');
      case '/item/remove':
        if (!item) return fail('ITEM_NOT_FOUND');
        this.items.delete(String(body.access_token).replace('access-', ''));
        return succeed({});
      case '/investments/holdings/get':
        return item
          ? succeed({
              accounts: item.accounts,
              holdings: item.holdings,
              securities: item.securities,
            })
          : fail('INVALID_ACCESS_TOKEN');
      case '/transactions/sync':
        return item ? succeed(this.#syncPage(item, body)) : fail('INVALID_ACCESS_TOKEN');
      default:
        return { status: 404, body: {} };
    }
  }

  #syncPage(item: FakeItem, { cursor, count }: Record<string, unknown>) {
    const ready = item.status !== 'NOT_READY';
    const from = cursor ? Number(String(cursor).replace('cursor-', '')) : 0;
    const to = from + Math.min(Number(count), this.pageSize);
    const page = ready ? item.changes.slice(from, to) : [];
    const ofKind = (kind: Change['kind']) =>
      page.filter((change) => change.kind === kind).map((change) => change.transaction);
    return {
      transactions_update_status: item.status,
      accounts: [],
      added: ofKind('added'),
      modified: ofKind('modified'),
      removed: ofKind('removed'),
      next_cursor: ready ? `cursor-${from + page.length}` : '',
      has_more: ready && to < item.changes.length,
    };
  }
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString() || '{}');
}
