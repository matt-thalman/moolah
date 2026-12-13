import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type FileContents, readFileContents } from '../src/core/importFile.ts';
import { matchKnown } from '../src/core/match.ts';

function read(text: string): FileContents {
  const contents = readFileContents(text);
  if (typeof contents === 'string') throw new Error(contents);
  return contents;
}

/** One line of text for each transaction. */
const summarize = (text: string) =>
  read(text).transactions.map(
    ({ postedDate, description, amountCents }) => `${postedDate} ${description} ${amountCents}`,
  );

test('reads CSV files however a bank lays them out', () => {
  const expected = ['2026-03-02 Corner Cafe -450', '2026-03-15 Example Payroll 200000'];
  const layouts = {
    'separate columns with dollar signs and zeros': `Transaction Date,Transaction Description,Transaction Type,Debit,Credit,Balance
03/02/2026,Corner Cafe,Debit,$4.50,$0.00,$95.50
03/15/2026,Example Payroll,Credit,0,"$2,000.00","$2,095.50"`,
    'separate columns with blanks': `Date,Description,Withdrawals,Deposits
3/2/26,Corner Cafe,4.50,
3/15/26,Example Payroll,,"2,000.00"`,
    'one signed column': `"Date","Description","Amount"
"2026-03-02","Corner Cafe","-4.50"
"2026-03-15","Example Payroll","2000.00"`,
    'accounting style': `Date;Payee;Amount
03/02/2026;Corner Cafe;($4.50)
03/15/2026;Example Payroll;+2000.00`,
    'unsigned with a type column': `Account Number,Transaction Description,Transaction Date,Transaction Type,Transaction Amount,Balance
1234,Corner Cafe,03/02/26,Debit,4.5,95.5
1234,Example Payroll,03/15/26,Credit,2000,2095.5`,
    'details above the names, a total below and Windows line endings':
      '﻿Account,Checking\r\nBalance as of 03/31/2026,"$2,095.50"\r\n\r\nDate,Description,Amount\r\n03/02/2026,Corner Cafe,-4.50\r\n03/15/2026,Example Payroll,2000.00\r\nTotal,,1995.50\r\n',
    'days first': `Date,Description,Amount
02/03/2026,Corner Cafe,-4.50
15/03/2026,Example Payroll,2000.00`,
  };
  for (const [name, text] of Object.entries(layouts)) {
    assert.deepEqual(summarize(text), expected, name);
  }
});

test('keeps both dates, quoted text and the lines it cannot read', () => {
  const contents = read(`Trans. Date,Post Date,Description,Amount,Category
02/27/2026,03/01/2026,"Cafe, ""The
Corner""",4.50,Restaurants
03/02/2026,03/03/2026,Bakery,unknown,Restaurants
02/30/2026,02/30/2026,Impossible day,1.00,Other
03/04/2026,03/05/2026,Bookshop,12.00,Shopping`);
  assert.deepEqual(contents.transactions, [
    {
      line: 2,
      postedDate: '2026-03-01',
      authorizedDate: '2026-02-27',
      description: 'Cafe, "The Corner"',
      category: 'Restaurants',
      amountCents: 450,
    },
    {
      line: 6,
      postedDate: '2026-03-05',
      authorizedDate: '2026-03-04',
      description: 'Bookshop',
      category: 'Shopping',
      amountCents: 1200,
    },
  ]);
  assert.deepEqual(contents.unreadable, [4, 5]);
  assert.equal(contents.signed, true);
});

test('asks about columns it does not recognize', () => {
  const text = 'Fecha,Concepto,Importe\n2026-03-02,Corner Cafe,-4.50';
  const contents = read(text);
  assert.deepEqual(contents.csv?.names, ['Fecha', 'Concepto', 'Importe']);
  assert.deepEqual(contents.transactions, []);
  const columns = {
    date: 0,
    authorizedDate: null,
    description: 1,
    amount: 2,
    moneyOut: null,
    moneyIn: null,
    direction: null,
    category: null,
  };
  const chosen = readFileContents(text, columns);
  assert.ok(typeof chosen === 'object');
  assert.equal(chosen.transactions[0]?.amountCents, -450);

  const nameless = readFileContents('2026-03-02,Corner Cafe,-4.50', columns);
  assert.ok(typeof nameless === 'object');
  assert.deepEqual(nameless.csv?.names, ['Column 1', 'Column 2', 'Column 3']);
  assert.equal(nameless.transactions.length, 1);
});

const OFX = `OFXHEADER:100
DATA:OFXSGML

<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD
<BANKACCTFROM><ACCTID>000099991234<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20260301
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260302235959[-5:EST]<TRNAMT>-4.50<FITID>1<NAME>Corner &amp; Cafe<MEMO>Card 1234
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260315<TRNAMT>2000.00<FITID>2<NAME>Example<MEMO>Example Payroll
</BANKTRANLIST><LEDGERBAL><BALAMT>1995.50<DTASOF>20260331</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

test('reads OFX and QFX files, old and new', () => {
  const expected = ['2026-03-02 Corner & Cafe Card 1234 -450', '2026-03-15 Example Payroll 200000'];
  assert.deepEqual(summarize(OFX), expected);
  assert.equal(read(OFX).accountEnding, '1234');
  assert.equal(read(OFX).currency, 'USD');

  const closed = OFX.replace(/<(\w+)>([^<\n]+)/g, '<$1>$2</$1>')
    .replaceAll('\n', '')
    .replace(/(Card 1234<\/MEMO>|Payroll<\/MEMO>)/g, '$1</STMTTRN>');
  assert.deepEqual(summarize(closed), expected);
});

test('explains files it cannot use', () => {
  const problem = (text: string) => {
    const result = readFileContents(text);
    assert.equal(typeof result, 'string', text);
    return String(result);
  };
  assert.match(problem('%PDF-1.7'), /isn't a CSV, OFX or QFX/);
  assert.match(problem('PK\u0003\u0004\0\0'), /isn't a CSV, OFX or QFX/);
  assert.match(problem('Date,Description,Amount\n'), /No transactions/);
  assert.match(problem('hello'), /No transactions/);
  assert.match(problem(OFX.replace('<STMTRS>', '<STMTRS><STMTRS>')), /more than one account/);
  assert.match(problem('<OFX><INVSTMTRS></OFX>'), /investment/);
});

test('matches each transaction once, with the closest date first', () => {
  const on = (postedDate: string, amountCents = -500, withinDays = 3) => ({
    postedDate,
    authorizedDate: null,
    amountCents,
    withinDays,
  });
  const match = (arriving: ReturnType<typeof on>[], known: ReturnType<typeof on>[]) =>
    [...matchKnown(arriving, known)].map(([a, b]) => `${a.postedDate} ${b.postedDate}`).sort();

  // Two equal purchases stay two.
  assert.deepEqual(match([on('2026-03-01'), on('2026-03-01')], [on('2026-03-01')]), [
    '2026-03-01 2026-03-01',
  ]);
  assert.deepEqual(match([on('2026-03-01'), on('2026-03-02')], [on('2026-03-02')]), [
    '2026-03-02 2026-03-02',
  ]);
  assert.deepEqual(match([on('2026-03-01')], [on('2026-03-04')]).length, 1);
  assert.deepEqual(match([on('2026-03-01')], [on('2026-03-05')]), []);
  assert.deepEqual(match([on('2026-03-01')], [on('2026-03-02', -500, 0)]), []);
  assert.deepEqual(match([on('2026-03-01')], [on('2026-03-01', 500)]), []);
});
