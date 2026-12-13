import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TransactionInfo } from '../src/core/api.ts';
import { categoryGuesser, type Labeled, steadyPart } from '../src/core/guessCategory.ts';
import { connectBank } from './app.ts';
import { fakeAccount, fakeTransaction } from './fakePlaid.ts';

const label = (
  description: string,
  categoryId: string,
  amountCents = -100,
  merchant: string | null = null,
): Labeled => ({ description, categoryId, amountCents, merchant });

function guess(
  description: string,
  { amountCents = -100, labeled = [] as Labeled[], isCard = false, fileCategory = '' } = {},
) {
  return categoryGuesser(labeled)({
    description,
    amountCents,
    merchant: null,
    accountType: isCard ? 'credit' : 'cash',
    fileCategory: fileCategory || null,
  });
}

test('a payee gets the category that the connection gave it before', () => {
  const labeled = [
    label('ACH Withdrawal ORCHARD LANE LLC 0001 11/15', 'housing'),
    label('POS 4432 BLUE HERON #12 PORTLAND OR', 'restaurants', -100, 'Blue Heron'),
    label('BLUE HERON EVENTS', 'entertainment', -100, 'Blue Heron Events'),
    label('WIDE STORE', 'groceries'),
    label('WIDE STORE', 'home'),
    label('NORTHWIND TRADERS', 'pay', 100),
  ];
  const tries: [string, number, string | null][] = [
    ['ACH Withdrawal ORCHARD LANE 0002 10/15', -100, 'housing'],
    ['Debit Card Purchase BLUE HERON #77 SEATTLE WA', -100, 'restaurants'],
    ['BLUE HERON EVENTS 991 SEATTLE', -100, 'entertainment'],
    // It had two categories, and here it goes the other way.
    ['WIDE STORE', -100, null],
    ['NORTHWIND TRADERS', 100, 'pay'],
    ['NORTHWIND TRADERS', -100, null],
    // Only part of a word.
    ['BLUE HERONS', -100, null],
  ];
  for (const [description, amountCents, expected] of tries) {
    assert.equal(guess(description, { labeled, amountCents }), expected, description);
  }
});

test('common wording gives a category, in the direction it makes sense', () => {
  const out: Record<string, string | null> = {
    'ACH Withdrawal CHASE CREDIT CRD AUTOPAY 1234': 'card-payment',
    'DISCOVER E-PAYMENT 8834': 'card-payment',
    'Debit Card Payment SOMEWHERE': null,
    'Online Transfer to Savings 5678': 'transfer',
    'ATM Withdrawal 100 MAIN ST': 'cash',
    'ATM Fee': 'fees',
    'CITY ELECTRIC BILL PAYMENT': 'utilities',
    'HOMETOWN MORTGAGE PMT': 'housing',
    'ENTERPRISE RENT-A-CAR': 'transport',
    "TRADER JOE'S #123": 'groceries',
    'STARBUCKS STORE 00123': 'restaurants',
    'PET INSURANCE CO': 'insurance',
    'VANGUARD BUY INVESTMENT': 'investing',
    'Zelle to Coffee Friend': null,
    'CHECK 1042': null,
    'EXAMPLE PAYROLL': null,
    'SOMETHING ELSE': null,
    '12345': null,
  };
  for (const [description, expected] of Object.entries(out)) {
    assert.equal(guess(description), expected, description);
  }
  const into: Record<string, string | null> = {
    'ACH Deposit EXAMPLE CO PAYROLL 0011': 'pay',
    'Interest Paid': 'interest',
    'IRS TREAS 310 TAX REF': 'other-income',
    'Transfer from Checking': 'transfer',
    // Could be a refund, or pay from that company.
    'STARBUCKS STORE 00123': null,
    Deposit: null,
  };
  for (const [description, expected] of Object.entries(into)) {
    assert.equal(guess(description, { amountCents: 100 }), expected, description);
  }
});

test("a card's payments, refunds and own categories are understood", () => {
  const card = (description: string, amountCents: number, fileCategory = '') =>
    guess(description, { isCard: true, amountCents, fileCategory });
  assert.equal(card('INTERNET PAYMENT - THANK YOU', 100), 'card-payment');
  assert.equal(card('TRADER JOES', 100), 'groceries');
  assert.equal(card('SQ *UNKNOWN PLACE', -100, 'Restaurants'), 'restaurants');
  assert.equal(card('SQ *UNKNOWN PLACE', -100, 'Travel/ Entertainment'), 'travel');
  assert.equal(card('COSTCO GAS STATION', -100, 'Gasoline'), 'transport');
  assert.equal(card('SQ *UNKNOWN PLACE', -100, 'Other'), null);
});

test('a rule gets the part of a description that repeats', () => {
  const expected = {
    'ACH Withdrawal CITY POWER 0000123 01/05': 'CITY POWER',
    'POS 4432 BLUE HERON #12 PORTLAND OR': 'BLUE HERON',
    'Corner Cafe': 'Corner Cafe',
    'CHECK 1042': 'CHECK 1042',
    'ABC 123': 'ABC 123',
  };
  for (const [description, text] of Object.entries(expected)) {
    assert.equal(steadyPart(description), text);
    assert.ok(description.includes(text));
  }
});

test('imported transactions get categories that rules and choices still override', async (t) => {
  const app = await connectBank(t, [fakeAccount('checking')]);
  app.item.add(
    fakeTransaction('rent', {
      date: '2026-03-01',
      name: 'ACH Withdrawal ORCHARD LANE 0003',
      amount: 1200,
      personal_finance_category: {
        primary: 'RENT_AND_UTILITIES',
        detailed: 'RENT_AND_UTILITIES_RENT',
      },
    }),
  );
  await app.syncer.sync(1);
  const text = `Date,Description,Category,Amount
01/01/2026,ACH Withdrawal ORCHARD LANE 0001,,-1100
01/15/2026,EXAMPLE PAYROLL,,3000
01/20/2026,Unknown place,Groceries,-20
01/21/2026,Mystery 1,,-5`;
  await app.post('/api/accounts/1/import', { name: 'bank.csv', text, lines: [2, 3, 4, 5] });
  const categories = async () => {
    const { transactions } = await app.get('/api/transactions?to=2026-02-01');
    return transactions.map(({ categoryId }: TransactionInfo) => categoryId).reverse();
  };
  assert.deepEqual(await categories(), ['housing', 'pay', 'groceries', null]);

  await app.post('/api/rules', { text: 'orchard lane', categoryId: 'services' });
  const [mystery] = (await app.get('/api/transactions?search=mystery')).transactions;
  await app.post(`/api/transactions/${mystery.id}/category`, { categoryId: 'pets' });
  assert.deepEqual(await categories(), ['services', 'pay', 'groceries', 'pets']);
});
