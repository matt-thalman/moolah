import { isDay } from './day.ts';
import { parseMoney } from './money.ts';

/** Reads the files that banks let people download. Nothing here touches the disk or database. */

export interface FileTransaction {
  /** Its line in a CSV file, or its position among the transactions of another one. From 1. */
  line: number;
  postedDate: string;
  authorizedDate: string | null;
  description: string;
  /** The bank's own category, if the file has one. */
  category: string | null;
  /** Positive means money in, unless the file has it the other way around. */
  amountCents: number;
}

/** Which column of a CSV file holds what, counting from 0. Null if none does. */
export interface Columns {
  date: number | null;
  /** The day it was made, if the file also lists the day it posted. */
  authorizedDate: number | null;
  description: number | null;
  amount: number | null;
  moneyOut: number | null;
  moneyIn: number | null;
  /** Says whether an amount without a sign is a debit or a credit. */
  direction: number | null;
  category: number | null;
}

export interface FileContents {
  /** Null unless it is a CSV file. */
  csv: { names: string[]; columns: Columns } | null;
  transactions: FileTransaction[];
  /** The `line` of each one without a date and amount that can be read. */
  unreadable: number[];
  /** Whether a minus sign is the only thing that tells money out from money in. */
  signed: boolean;
  /** The last digits of the account number, if the file says. */
  accountEnding: string | null;
  currency: string | null;
}

interface Row {
  line: number;
  cells: string[];
}

const NAMES = {
  posted: ['postdate', 'posteddate', 'postingdate', 'dateposted', 'posted', 'cleareddate'],
  made: ['transactiondate', 'transdate', 'date', 'dateoftransaction'],
  description: [
    'description',
    'transactiondescription',
    'originaldescription',
    'payee',
    'merchant',
    'name',
    'details',
    'memo',
  ],
  amount: ['amount', 'transactionamount', 'amountusd', 'amt'],
  moneyOut: ['debit', 'debits', 'debitamount', 'withdrawal', 'withdrawals', 'moneyout'],
  moneyIn: ['credit', 'credits', 'creditamount', 'deposit', 'deposits', 'moneyin'],
  category: ['category', 'transactioncategory'],
  direction: ['transactiontype', 'type', 'debitcredit', 'creditdebit', 'creditdebitindicator'],
};
const OUT = /^(debit|dr|withdrawal)$/i;
const IN = /^(credit|cr|deposit)$/i;
/** How far down a file its column names can be. */
const MOST_HEADER_ROWS = 30;

/** `columns` replaces the guess about a CSV file. Returns a message if the file is unusable. */
export function readFileContents(text: string, columns?: Columns): FileContents | string {
  if (/^\s*(%PDF|!Type)/i.test(text) || text.includes('\0')) {
    return "That isn't a CSV, OFX or QFX file. Download one of those from your bank instead.";
  }
  return /<OFX>/i.test(text) ? readOfx(text) : readCsv(text, columns);
}

export function canRead({ date, amount, moneyOut, moneyIn }: Columns): boolean {
  return date !== null && (amount !== null || moneyOut !== null || moneyIn !== null);
}

function readCsv(text: string, chosen?: Columns): FileContents | string {
  const rows = splitCsv(text);
  const { names, columns: guess, first } = findColumns(rows);
  const body = rows.slice(first);
  if (body.length === 0) return 'No transactions were found in that file.';

  const columns = chosen ?? guess;
  const contents: FileContents = {
    csv: { names, columns },
    transactions: [],
    unreadable: [],
    signed: false,
    accountEnding: null,
    currency: null,
  };
  if (!canRead(columns)) return contents;

  const cell = ({ cells }: Row, column: number | null) =>
    column === null ? '' : (cells[column] ?? '').trim();
  const dayFirst = [columns.date, columns.authorizedDate].some((column) =>
    body.some((row) => Number(/^(\d{1,2})[/.-]\d{1,2}[/.-]\d/.exec(cell(row, column))?.[1]) > 12),
  );
  const readAmount = amountReader(body, columns, cell);
  for (const row of body) {
    const date = readDay(cell(row, columns.date), dayFirst);
    const authorizedDate = readDay(cell(row, columns.authorizedDate), dayFirst) ?? null;
    const amountCents = readAmount.read(row);
    if (date === undefined || amountCents === undefined) {
      contents.unreadable.push(row.line);
      continue;
    }
    contents.transactions.push({
      line: row.line,
      postedDate: date,
      authorizedDate,
      description: describe(cell(row, columns.description)),
      category: cell(row, columns.category).slice(0, 200) || null,
      amountCents,
    });
  }
  contents.signed = readAmount.signed;
  return contents;
}

function amountReader(
  body: Row[],
  columns: Columns,
  cell: (row: Row, column: number | null) => string,
): { signed: boolean; read: (row: Row) => number | undefined } {
  const { amount, moneyOut, moneyIn, direction } = columns;
  if (amount === null) {
    const read = (row: Row) => {
      const [out, into] = [cell(row, moneyOut), cell(row, moneyIn)];
      const [outCents, inCents] = [out, into].map((text) => (text ? readMoney(text) : 0));
      if ((!out && !into) || outCents === undefined || inCents === undefined) return undefined;
      return Math.abs(inCents) - Math.abs(outCents);
    };
    return { signed: false, read };
  }

  const read = (row: Row) => readMoney(cell(row, amount));
  const readable = body.filter((row) => read(row) !== undefined);
  const hasDirections =
    direction !== null &&
    readable.every((row) => OUT.test(cell(row, direction)) || IN.test(cell(row, direction))) &&
    readable.every((row) => (read(row) ?? 0) >= 0);
  if (!hasDirections) return { signed: true, read };
  return {
    signed: false,
    read: (row) => {
      const cents = read(row);
      return cents && OUT.test(cell(row, direction)) ? -cents : cents;
    },
  };
}

/** Some banks put their own details above the column names, and others leave the names out. */
function findColumns(rows: Row[]): { names: string[]; columns: Columns; first: number } {
  for (const [index, { cells }] of rows.slice(0, MOST_HEADER_ROWS).entries()) {
    const columns = guessColumns(cells);
    if (canRead(columns)) return { names: cells.map(nameColumn), columns, first: index + 1 };
  }
  const firstData = rows.findIndex(
    ({ cells }) =>
      cells.some((cell) => readDay(cell, false) ?? readDay(cell, true)) &&
      cells.some((cell) => readMoney(cell) !== undefined),
  );
  const first = firstData === -1 ? rows.length : firstData;
  const width = rows[first]?.cells.length ?? 0;
  const above = rows[first - 1]?.cells ?? [];
  const names = above.length === width ? above : Array.from({ length: width }, () => '');
  return { names: names.map(nameColumn), columns: guessColumns(names), first };
}

function nameColumn(name: string, index: number): string {
  return name.trim() || `Column ${index + 1}`;
}

function guessColumns(names: string[]): Columns {
  const plain = names.map((name) => name.toLowerCase().replace(/[^a-z]/g, ''));
  const find = (known: string[]): number | null => {
    const name = known.find((candidate) => plain.includes(candidate));
    return name === undefined ? null : plain.indexOf(name);
  };
  const posted = find(NAMES.posted);
  const made = find(NAMES.made);
  return {
    date: posted ?? made,
    authorizedDate: posted === null ? null : made,
    description: find(NAMES.description),
    amount: find(NAMES.amount),
    moneyOut: find(NAMES.moneyOut),
    moneyIn: find(NAMES.moneyIn),
    direction: find(NAMES.direction),
    category: find(NAMES.category),
  };
}

/** Follows RFC 4180, where quotes allow separators and line breaks inside a cell. */
function splitCsv(text: string): Row[] {
  const start = text.slice(0, 5000);
  const uses = (separator: string) => start.split(separator).length;
  const separator = [',', ';', '\t'].reduce((best, next) =>
    uses(next) > uses(best) ? next : best,
  );

  const rows: Row[] = [];
  let row: Row = { line: 1, cells: [] };
  let cell = '';
  let line = 1;
  let quoted = false;
  const endRow = () => {
    row.cells.push(cell);
    cell = '';
    if (row.cells.some((value) => value.trim())) rows.push(row);
    row = { line: line + 1, cells: [] };
  };
  const content = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  for (let index = 0; index < content.length; index++) {
    const character = content[index] ?? '';
    if (quoted) {
      if (character !== '"') cell += character;
      else if (content[index + 1] === '"') cell += content[++index];
      else quoted = false;
    } else if (character === '"' && !cell.trim()) {
      quoted = true;
      cell = '';
    } else if (character === separator) {
      row.cells.push(cell);
      cell = '';
    } else if (character === '\n') {
      endRow();
    } else {
      cell += character;
    }
    if (character === '\n') line++;
  }
  endRow();
  return rows;
}

/** Reads OFX and QFX, whose older versions leave out closing tags. */
function readOfx(text: string): FileContents | string {
  if (/<INVSTMTRS>/i.test(text)) {
    return 'That file is from an investment account. Only bank and card files can be imported.';
  }
  if ((text.match(/<(CC)?STMTRS>/gi)?.length ?? 0) > 1) {
    return 'That file has more than one account. Download a separate file for each account.';
  }
  const starts = [...text.matchAll(/<STMTTRN>/gi)].map(({ index }) => index);
  if (starts.length === 0) return 'No transactions were found in that file.';

  const accountNumber = readTag(text, 'ACCTID');
  const contents: FileContents = {
    csv: null,
    transactions: [],
    unreadable: [],
    signed: true,
    accountEnding: accountNumber ? accountNumber.slice(-4) : null,
    currency: readTag(text, 'CURDEF') || null,
  };
  for (const [index, start] of starts.entries()) {
    const line = index + 1;
    const block = text.slice(start, starts[index + 1]);
    const entry = block.slice(0, /<\/(STMTTRN|BANKTRANLIST)>/i.exec(block)?.index);
    const postedDate = readOfxDay(readTag(entry, 'DTPOSTED'));
    const amountCents = readMoney(readTag(entry, 'TRNAMT'));
    if (postedDate === undefined || amountCents === undefined) {
      contents.unreadable.push(line);
      continue;
    }
    const name = readTag(entry, 'NAME');
    const memo = readTag(entry, 'MEMO');
    contents.transactions.push({
      line,
      postedDate,
      authorizedDate: readOfxDay(readTag(entry, 'DTUSER')) ?? null,
      description: describe(memo.startsWith(name) ? memo : `${name} ${memo}`),
      category: null,
      amountCents,
    });
  }
  return contents;
}

function readTag(text: string, name: string): string {
  const value = new RegExp(`<${name}>([^<\\r\\n]*)`, 'i').exec(text)?.[1] ?? '';
  return value
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&apos;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
    .trim();
}

/** Keeps the day as the bank wrote it, whatever the time and time zone after it. */
function readOfxDay(text: string): string | undefined {
  const [, year, month, date] = /^(\d{4})(\d{2})(\d{2})/.exec(text) ?? [];
  const day = `${year}-${month}-${date}`;
  return isDay(day) ? day : undefined;
}

function readDay(text: string, dayFirst: boolean): string | undefined {
  const iso = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})(?!\d)/.exec(text.trim());
  const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d)/.exec(text.trim());
  let parts: (string | undefined)[];
  if (iso) parts = iso.slice(1);
  else if (local) {
    const [, first, second, year = ''] = local;
    const fullYear = year.length === 2 ? `20${year}` : year;
    parts = dayFirst ? [fullYear, second, first] : [fullYear, first, second];
  } else return undefined;
  const day = parts.map((part = '') => part.padStart(2, '0')).join('-');
  return isDay(day) ? day : undefined;
}

/** Reads an amount as banks write it, such as "($1,234.50)", "+5.00" or "12.3400". */
function readMoney(text: string): number | undefined {
  const plain = text.replace(/[\s$]|USD/g, '').replace(/[−–]/g, '-');
  const negative = /^\(.*\)$/.test(plain) || plain.startsWith('-') || plain.endsWith('-');
  const digits = plain
    .replace(/^\((.*)\)$/, '$1')
    .replace(/^[+-]|-$/g, '')
    .replace(/^\./, '0.')
    .replace(/(\.\d\d)0+$/, '$1');
  if (!/^\d/.test(digits)) return undefined;
  const cents = parseMoney(digits);
  return cents && negative ? -cents : cents;
}

function describe(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 500) || 'No description';
}
