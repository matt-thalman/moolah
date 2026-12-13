import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lastDayOf, totalMonths } from '../src/core/cashFlow.ts';
import {
  type Category,
  type ClassifyInput,
  classify,
  type TransactionToClassify,
} from '../src/core/classify.ts';

const CATEGORIES: Category[] = [
  { id: 'pay', name: 'Pay', kind: 'income' },
  { id: 'other-income', name: 'Other income', kind: 'income' },
  { id: 'groceries', name: 'Groceries', kind: 'spending' },
  { id: 'restaurants', name: 'Restaurants', kind: 'spending' },
  { id: 'housing', name: 'Housing', kind: 'spending' },
  { id: 'transfer', name: 'Transfer', kind: 'transfer' },
  { id: 'card-payment', name: 'Card payment', kind: 'transfer' },
  { id: 'investing', name: 'Investing', kind: 'transfer' },
];

const ACCOUNTS = {
  checking: [1, 'cash'],
  savings: [2, 'cash'],
  card: [3, 'credit'],
  broker: [4, 'investment'],
  mortgage: [5, 'loan'],
} as const;

function make(
  id: number,
  account: keyof typeof ACCOUNTS,
  day: number,
  dollars: number,
  sourceCategoryId: string | null = null,
  changes: Partial<TransactionToClassify> = {},
): TransactionToClassify {
  const [accountId, accountType] = ACCOUNTS[account];
  return {
    id,
    accountId,
    accountType,
    date: `2026-03-${String(day).padStart(2, '0')}`,
    amountCents: Math.round(dollars * 100),
    currency: 'USD',
    description: `Transaction ${id}`,
    merchant: null,
    editCategoryId: null,
    sourceCategoryId,
    ...changes,
  };
}

function run(transactions: TransactionToClassify[], changes: Partial<ClassifyInput> = {}) {
  const input = { transactions, categories: CATEGORIES, rules: [], decisions: [], ...changes };
  const { classifications, links } = classify(input);
  return {
    flows: classifications.map(({ flow }) => flow),
    categories: classifications.map(({ categoryId }) => categoryId),
    decidedBy: classifications.map(({ decidedBy }) => decidedBy),
    links: links.map(({ outId, inId, status }) => `${outId}>${inId} ${status}`),
  };
}

test('a card payment is a transfer, and the purchase is the spending', () => {
  const { flows, links } = run([
    make(1, 'card', 2, -80, 'groceries'),
    make(2, 'checking', 10, -80, 'card-payment'),
    make(3, 'card', 11, 80, 'card-payment'),
  ]);
  assert.deepEqual(flows, ['spending', 'transfer', 'transfer']);
  assert.deepEqual(links, ['2>3 automatic']);
});

test('one labeled side is enough when the other says nothing useful', () => {
  const { flows, categories, decidedBy } = run([
    make(1, 'checking', 10, -500, 'transfer'),
    make(2, 'savings', 12, 500, null),
    make(3, 'checking', 20, -90, null),
    make(4, 'card', 21, 90, 'card-payment'),
    make(5, 'savings', 25, -30, 'transfer'),
    make(6, 'checking', 25, 30, 'other-income'),
  ]);
  assert.deepEqual(new Set(flows), new Set(['transfer']));
  assert.equal(categories[1], 'transfer');
  assert.equal(decidedBy[1], 'link');
});

test('a labeled side never silently overrules a specific label on the other', () => {
  const { flows, links } = run([
    make(1, 'checking', 10, -40, 'transfer'),
    make(2, 'card', 11, 40, 'restaurants'),
  ]);
  assert.deepEqual(flows, ['transfer', 'spending']);
  assert.deepEqual(links, ['1>2 suggested']);
});

test('ordinary income and spending of the same amount are not paired', () => {
  const { flows, links } = run([
    make(1, 'checking', 1, 1500, 'pay'),
    make(2, 'card', 2, -1500, 'housing'),
  ]);
  assert.deepEqual(flows, ['income', 'spending']);
  assert.deepEqual(links, []);
});

test('two unlabeled opposites are counted until the user decides', () => {
  const transactions = [make(1, 'checking', 1, -75), make(2, 'savings', 1, 75)];
  const before = run(transactions);
  assert.deepEqual(before.flows, ['spending', 'income']);
  assert.deepEqual(before.links, ['1>2 suggested']);

  const confirmed = run(transactions, { decisions: [{ outId: 1, inId: 2, status: 'confirmed' }] });
  assert.deepEqual(confirmed.flows, ['transfer', 'transfer']);
  assert.deepEqual(confirmed.links, []);
  const rejected = run(transactions, { decisions: [{ outId: 1, inId: 2, status: 'rejected' }] });
  assert.deepEqual(rejected.flows, ['spending', 'income']);
  assert.deepEqual(rejected.links, []);
});

test('the dates, currency, amount and account must all fit', () => {
  const out = make(1, 'checking', 10, -500, 'transfer');
  const tries = [
    make(2, 'savings', 15, 500),
    make(2, 'savings', 5, 500),
    make(2, 'savings', 10, 500.01),
    make(2, 'savings', 10, 500, null, { currency: 'CAD' }),
    make(2, 'checking', 10, 500),
  ];
  for (const into of tries) assert.deepEqual(run([out, into]).links, []);
  assert.deepEqual(run([out, make(2, 'savings', 14, 500)]).links, ['1>2 automatic']);
  assert.deepEqual(run([out, make(2, 'savings', 6, 500)]).links, ['1>2 automatic']);
});

test('repeated transfers of one amount pair with their own halves', () => {
  const { links } = run([
    make(1, 'checking', 1, -200, 'transfer'),
    make(2, 'savings', 3, 200, 'transfer'),
    make(3, 'checking', 4, -200, 'transfer'),
    make(4, 'savings', 6, 200, 'transfer'),
  ]);
  assert.deepEqual(links, ['1>2 automatic', '3>4 automatic']);
});

test('an unlabeled match that could be either of two is left to the user', () => {
  const { flows, links } = run([
    make(1, 'checking', 1, -200, 'transfer'),
    make(2, 'savings', 2, 200),
    make(3, 'card', 2, 200),
  ]);
  assert.deepEqual(flows, ['transfer', 'income', 'spending']);
  assert.deepEqual(links, ['1>2 suggested', '1>3 suggested']);

  const closer = run([
    make(1, 'checking', 1, -200, 'transfer'),
    make(2, 'savings', 1, 200),
    make(3, 'card', 2, 200),
  ]);
  assert.deepEqual(closer.links, ['1>2 automatic']);
});

test('loan payments are spending, even when the loan is connected', () => {
  const { flows, links } = run([
    make(1, 'checking', 1, -1450, 'housing'),
    make(2, 'mortgage', 1, 1450, 'transfer'),
  ]);
  assert.deepEqual(flows, ['spending', 'ignored']);
  assert.deepEqual(links, []);
});

test('money moved to investments is neither income nor spending', () => {
  const { flows } = run([
    make(1, 'checking', 1, -300, 'transfer'),
    make(2, 'broker', 2, 300),
    make(3, 'checking', 5, -100, 'investing'),
    make(4, 'broker', 9, 12, 'other-income'),
    make(5, 'broker', 9, -50),
  ]);
  assert.deepEqual(flows, ['investing', 'ignored', 'investing', 'ignored', 'ignored']);
});

test('without a category, the direction decides, except that cards do not earn income', () => {
  const { flows } = run([
    make(1, 'checking', 1, 10),
    make(2, 'checking', 8, -20),
    make(3, 'card', 15, 30),
    make(4, 'checking', 22, 0),
  ]);
  assert.deepEqual(flows, ['income', 'spending', 'spending', 'spending']);
});

test('an edit beats a rule, and a rule beats the bank', () => {
  const rules = [
    { id: 1, text: 'SHOP', categoryId: 'groceries' },
    { id: 2, text: 'coffee shop', categoryId: 'restaurants' },
  ];
  const { categories, decidedBy } = run(
    [
      make(1, 'card', 1, -1, 'housing', { description: 'Corner shop 12' }),
      make(2, 'card', 1, -2, 'housing', { merchant: 'The Coffee Shop' }),
      make(3, 'card', 1, -3, 'housing', { description: 'shop', editCategoryId: 'housing' }),
      make(4, 'card', 1, -4, 'housing'),
      make(5, 'card', 1, -5),
    ],
    { rules },
  );
  assert.deepEqual(categories, ['groceries', 'restaurants', 'housing', 'housing', null]);
  assert.deepEqual(decidedBy, ['rule', 'rule', 'edit', 'source', 'nothing']);
});

test('a category chosen by the user stops a transaction from being paired', () => {
  const payment = make(1, 'checking', 1, -60, 'transfer', { editCategoryId: 'groceries' });
  const { flows, links } = run([payment, make(2, 'savings', 1, 60, 'transfer')]);
  assert.deepEqual(flows, ['spending', 'transfer']);
  assert.deepEqual(links, []);
});

test('months are added up, including empty ones and refunds', () => {
  const months = totalMonths(
    [
      { month: '2025-12', flow: 'income', categoryId: 'pay', amountCents: 300000 },
      { month: '2025-12', flow: 'spending', categoryId: 'groceries', amountCents: -12050 },
      { month: '2025-12', flow: 'spending', categoryId: 'housing', amountCents: -150000 },
      { month: '2025-12', flow: 'spending', categoryId: null, amountCents: 2000 },
      { month: '2025-12', flow: 'investing', categoryId: 'investing', amountCents: -50000 },
      { month: '2026-02', flow: 'income', categoryId: 'pay', amountCents: 100 },
    ],
    '2026-03',
  );
  assert.deepEqual(
    months.map(({ month }) => month),
    ['2025-12', '2026-01', '2026-02', '2026-03'],
  );
  assert.equal(months[0]?.incomeCents, 300000);
  assert.equal(months[0]?.spendingCents, 160050);
  assert.equal(months[0]?.investedCents, 50000);
  assert.deepEqual(
    months[0]?.spending.map(({ cents }) => cents),
    [150000, 12050, -2000],
  );
  assert.equal(months[1]?.incomeCents, 0);
  assert.deepEqual(totalMonths([], '2026-03'), []);
});

test('months end on the right day', () => {
  assert.deepEqual(['2026-02', '2028-02', '2026-04', '2026-12'].map(lastDayOf), [
    '2026-02-28',
    '2028-02-29',
    '2026-04-30',
    '2026-12-31',
  ]);
});
