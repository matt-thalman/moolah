import { randomUUID } from 'node:crypto';
import { addDays } from '../core/day.ts';
import type { SourceAccount, SourceHolding, SourceTransaction } from '../core/model.ts';
import { toCents } from '../core/money.ts';
import { saveRule } from './cashFlow.ts';
import { addConnection, applyChanges } from './connections.ts';
import { inTransaction } from './database.ts';
import { addAsset, enterBalance } from './netWorth.ts';
import { confirmRecoveryKey } from './recoveryKey.ts';
import type { Store } from './store.ts';

/** How much made-up history there is. */
const DAYS = 730;

const CHECKING = 'demo-checking';
const SAVINGS = 'demo-savings';
const CARD = 'demo-card';
const RETIREMENT = 'demo-retirement';
const BROKERAGE = 'demo-brokerage';
const MORTGAGE = 'demo-mortgage';

const HOLDINGS: [
  account: string,
  id: string,
  name: string,
  quantity: string,
  price: string,
  value: number,
  cost: number,
][] = [
  [RETIREMENT, 'TMIF', 'Total Market Index Fund', '184.25', '212.4', 39_134.7, 27_300],
  [RETIREMENT, 'BOND', 'Broad Bond Fund', '96', '97.5', 9_360, 9_600],
  [BROKERAGE, 'INTL', 'International Index Fund', '142.5', '61.2', 8_721, 7_650],
  [BROKERAGE, 'EXMP', 'Example Corporation', '40', '128.75', 5_150, 5_480],
];

interface Entry {
  account: string;
  date: string;
  /** Positive means money in. */
  dollars: number;
  description: string;
  merchant?: string;
  /** Plaid's category, as `PRIMARY` or `PRIMARY DETAIL`. */
  category?: string;
  pending?: boolean;
}

/** Fills an empty data folder with two years of made-up finances that end today. */
export function fillWithDemoData({ db, key }: Store, today: string): void {
  const entries = makeEntries(today);
  const balances = runningBalances(entries, today);
  const balanceToday = (account: string) => balances.get(account)?.get(today) ?? 0;
  const account = (
    sourceId: string,
    name: string,
    mask: string,
    type: SourceAccount['type'],
    subtype: string,
  ): SourceAccount => {
    const balanceCents = balanceToday(sourceId);
    return { sourceId, name, mask, type, subtype, currency: 'USD', balanceCents };
  };
  const institutions = [
    {
      name: 'Example Bank',
      accounts: [
        account(CHECKING, 'Everyday Checking', '1234', 'cash', 'checking'),
        account(SAVINGS, 'Rainy Day Savings', '5678', 'cash', 'savings'),
      ],
    },
    {
      name: 'Sample Card Company',
      accounts: [account(CARD, 'Rewards Card', '9876', 'credit', 'credit card')],
    },
    {
      name: 'Pretend Investments',
      accounts: [
        account(RETIREMENT, 'Retirement IRA', '4321', 'investment', 'ira'),
        account(BROKERAGE, 'Brokerage', '8765', 'investment', 'brokerage'),
      ],
    },
    {
      name: 'Imaginary Home Loans',
      accounts: [account(MORTGAGE, 'Home Mortgage', '1111', 'loan', 'mortgage')],
    },
  ];

  for (const { name, accounts } of institutions) {
    const sourceId = `demo-${name}`;
    const id = addConnection(db, key, {
      sourceId,
      // Never used, because the demo has no Plaid keys.
      accessToken: randomUUID(),
      institution: { id: sourceId, name },
    });
    const ids = new Set(accounts.map((added) => added.sourceId));
    const holdings = makeHoldings().filter(({ accountSourceId }) => ids.has(accountSourceId));
    applyChanges(db, id, {
      accounts,
      holdings: holdings.length > 0 ? holdings : null,
      transactions: entries.flatMap((entry, index) =>
        ids.has(entry.account) ? [toTransaction(entry, index)] : [],
      ),
      removedSourceIds: [],
      cursor: null,
      consentExpiresAt: null,
      historyComplete: true,
    });
  }

  inTransaction(db, () => {
    const save = db.prepare(
      `INSERT OR IGNORE INTO balance_snapshots (account_id, date, balance_cents, entered)
       SELECT id, ?, ?, 0 FROM accounts WHERE source_id = ?`,
    );
    for (const [sourceId, days] of balances) {
      for (const [date, cents] of days) save.run(date, cents, sourceId);
    }
  });
  const home = addAsset(
    db,
    { name: 'Home', kind: 'property', date: addDays(today, -DAYS), cents: 41_000_000 },
    today,
  );
  enterBalance(db, home, { date: addDays(today, -365), cents: 42_500_000 }, today);
  enterBalance(db, home, { date: addDays(today, -30), cents: 43_800_000 }, today);
  addAsset(
    db,
    { name: 'Car', kind: 'vehicle', date: addDays(today, -DAYS), cents: 1_650_000 },
    today,
  );
  // Without this, each month's transfer would be asked about.
  saveRule(db, 'Pretend Investments', 'investing');
  confirmRecoveryKey(db);
}

function makeEntries(today: string): Entry[] {
  const entries: Entry[] = [];
  const random = randomNumbers();
  const between = (low: number, high: number) =>
    Math.round((low + random() * (high - low)) * 100) / 100;
  const add = (
    account: string,
    date: string,
    dollars: number,
    merchant: string,
    category?: string,
  ) => {
    if (date > today) return;
    const description = merchant.toUpperCase();
    entries.push({ account, date, dollars, description, merchant, ...(category && { category }) });
  };
  const buy = (date: string, dollars: number, merchant: string, category: string) =>
    add(CARD, date, -dollars, merchant, category);

  let owed = 0;
  for (let back = DAYS - 1; back >= 0; back--) {
    const date = addDays(today, -back);
    const month = Number(date.slice(5, 7));
    const day = Number(date.slice(8));
    const before = entries.length;

    if (back % 7 === 1) buy(date, between(72, 148), 'Green Grocer', 'FOOD_AND_DRINK GROCERIES');
    if (back % 4 === 2) buy(date, between(4, 9), 'Corner Coffee', 'FOOD_AND_DRINK COFFEE');
    if (back % 6 === 3)
      buy(date, between(22, 78), 'Blue Heron Kitchen', 'FOOD_AND_DRINK RESTAURANT');
    if (back % 13 === 5) buy(date, between(34, 56), 'Roadside Fuel', 'TRANSPORTATION GAS');
    if (back % 11 === 4)
      buy(date, between(18, 160), 'Everything Store', 'GENERAL_MERCHANDISE OTHER');
    if (back % 38 === 9) buy(date, between(12, 60), 'Main Street Pharmacy', 'MEDICAL PHARMACIES');
    if (day === 8) buy(date, 15.99, 'Streamline Video', 'ENTERTAINMENT TV_AND_MOVIES');
    if (day === 14 && month % 6 === 2) {
      buy(date, 642.5, 'Steady Auto Insurance', 'GENERAL_SERVICES INSURANCE');
    }
    if (day === 18 && (month === 3 || month === 9)) {
      buy(date, between(380, 620), 'Sky High Airlines', 'TRAVEL FLIGHTS');
      buy(addDays(date, -2), between(420, 700), 'Harbor View Hotel', 'TRAVEL LODGING');
    }
    if (day === 21 && month % 4 === 1) {
      add(CARD, date, between(25, 60), 'Everything Store', 'GENERAL_MERCHANDISE OTHER');
    }
    // Subscriptions for Insights to find: one went up, two overlap, one is yearly, one stopped.
    if (day === 3)
      buy(date, back < 120 ? 11.99 : 10.99, 'Melody Stream', 'ENTERTAINMENT MUSIC_AND_AUDIO');
    if (day === 19 && back < 300)
      buy(date, 9.99, 'Tunewave Music', 'ENTERTAINMENT MUSIC_AND_AUDIO');
    if (date.slice(5) === '05-10') {
      buy(date, 99, 'CloudVault Storage', 'GENERAL_SERVICES OTHER_GENERAL_SERVICES');
    }
    if (day === 2 && back > 100)
      buy(date, 39, 'FitLife Gym', 'PERSONAL_CARE GYMS_AND_FITNESS_CENTERS');
    if (back === 160 || back === 430) {
      buy(date, 4.85, 'Foreign Transaction Fee', 'BANK_FEES FOREIGN_TRANSACTION_FEES');
    }
    if (back === 200) buy(date, 35, 'Late Payment Fee', 'BANK_FEES LATE_FEES');
    for (const { account, dollars } of entries.slice(before)) if (account === CARD) owed -= dollars;

    if (day === 1) {
      add(CHECKING, date, -1_685, 'Imaginary Home Loans', 'LOAN_PAYMENTS MORTGAGE_PAYMENT');
    }
    if (day === 4) {
      const heating = month <= 3 || month >= 11 ? 70 : 0;
      const bill = -between(68 + heating, 96 + heating);
      add(CHECKING, date, bill, 'City Power', 'RENT_AND_UTILITIES GAS_AND_ELECTRICITY');
    }
    if (day === 6) add(CHECKING, date, -65, 'Example Fiber', 'RENT_AND_UTILITIES INTERNET');
    // Without a category, as payments by bank transfer often are.
    if (day === 10 && back < 180) add(CHECKING, date, -850, 'Sunrise Daycare');
    if (day === 7) {
      add(CHECKING, date, -400, 'Transfer to Savings', 'TRANSFER_OUT ACCOUNT_TRANSFER');
      add(SAVINGS, date, 400, 'Transfer from Checking', 'TRANSFER_IN ACCOUNT_TRANSFER');
    }
    if (day === 12) {
      const invest = 'TRANSFER_OUT INVESTMENT_AND_RETIREMENT_FUNDS';
      add(CHECKING, date, -300, 'Pretend Investments', invest);
    }
    if (day === 15 || day === 28) {
      const raise = back < 300 ? 135 : 0;
      add(CHECKING, date, 2_610 + raise, 'Example Company Payroll', 'INCOME SALARY');
    }
    if (day === 22 && owed > 0) {
      const payment = Math.round(owed * 100) / 100;
      owed = 0;
      const category = 'LOAN_PAYMENTS CREDIT_CARD_PAYMENT';
      add(CHECKING, date, -payment, 'Sample Card Payment', category);
      // Posts on the card a day later, unless that hasn't happened yet.
      add(CARD, addDays(date, 1), payment, 'Payment Thank You', category);
    }
    if (day === 28) {
      add(SAVINGS, date, between(21, 29), 'Interest Paid', 'INCOME INTEREST_EARNED');
    }
  }

  // Things that need a decision from the user.
  const unclear = addDays(today, -9);
  add(CHECKING, unclear, -120, 'Mobile Payment');
  add(SAVINGS, unclear, 120, 'Mobile Deposit');
  add(CHECKING, addDays(today, -16), -250, 'External Transfer', 'TRANSFER_OUT ACCOUNT_TRANSFER');
  add(CHECKING, addDays(today, -5), -48, 'Riverbend Studio');
  add(CHECKING, addDays(today, -33), -48, 'Riverbend Studio');
  add(CHECKING, addDays(today, -45), -180, 'Paws and Claws Vet');
  add(CHECKING, addDays(today, -70), -200, 'Check 1042');
  entries.push({
    account: CARD,
    date: today,
    dollars: -31.4,
    description: 'BLUE HERON KITCHEN',
    merchant: 'Blue Heron Kitchen',
    category: 'FOOD_AND_DRINK RESTAURANT',
    pending: true,
  });
  return entries;
}

/** Every account's balance at the end of each day, in cents. */
function runningBalances(entries: Entry[], today: string): Map<string, Map<string, number>> {
  const days = Array.from({ length: DAYS + 1 }, (_, index) => addDays(today, index - DAYS));
  const follow = (account: string, startCents: number) => {
    const changes = new Map<string, number>();
    for (const entry of entries) {
      if (entry.account !== account || entry.pending) continue;
      changes.set(entry.date, (changes.get(entry.date) ?? 0) + toCents(entry.dollars));
    }
    let cents = startCents;
    return new Map(
      days.map((day) => {
        cents += changes.get(day) ?? 0;
        return [day, cents];
      }),
    );
  };
  const grow = (account: string, yearlyGrowth: number) => {
    const end = HOLDINGS.reduce(
      (sum, [owner, , , , , value]) => (owner === account ? sum + toCents(value) : sum),
      0,
    );
    return new Map(
      days.map((day, index) => {
        const back = DAYS - index;
        const swing = 0.025 * Math.sin(back / 23) + 0.012 * Math.sin(back / 7);
        return [day, Math.round(end * (1 - (yearlyGrowth * back) / 365 + swing))];
      }),
    );
  };
  return new Map([
    [CHECKING, follow(CHECKING, 420_000)],
    [SAVINGS, follow(SAVINGS, 860_000)],
    [CARD, follow(CARD, 0)],
    [RETIREMENT, grow(RETIREMENT, 0.16)],
    [BROKERAGE, grow(BROKERAGE, 0.22)],
    [
      MORTGAGE,
      new Map(
        days.map((day, index) => [day, -28_640_000 - Math.floor((DAYS - index) / 30) * 54_000]),
      ),
    ],
  ]);
}

function makeHoldings(): SourceHolding[] {
  return HOLDINGS.map(([accountSourceId, ticker, name, quantity, price, value, cost]) => ({
    accountSourceId,
    security: {
      sourceId: `demo-${ticker}`,
      name,
      ticker,
      type: ticker === 'EXMP' ? 'stock' : 'fund',
    },
    quantity,
    price,
    valueCents: toCents(value),
    costCents: toCents(cost),
    currency: 'USD',
  }));
}

function toTransaction(entry: Entry, index: number): SourceTransaction {
  const [primary, detail] = entry.category?.split(' ') ?? [];
  return {
    sourceId: `demo-${index}`,
    accountSourceId: entry.account,
    replacesSourceId: null,
    amountCents: toCents(entry.dollars),
    currency: 'USD',
    postedDate: entry.date,
    authorizedDate: null,
    description: entry.description,
    merchant: entry.merchant ?? null,
    category: primary ?? null,
    categoryDetail: detail ? `${primary}_${detail}` : null,
    pending: entry.pending ?? false,
  };
}

/** The same numbers every time, so that the demo always looks alike. */
function randomNumbers(): () => number {
  let seed = 7;
  return () => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
}
