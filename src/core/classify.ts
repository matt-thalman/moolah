import type { AccountType } from './model.ts';

export type CategoryKind = 'income' | 'spending' | 'transfer';

export interface Category {
  id: string;
  name: string;
  kind: CategoryKind;
}

export interface Rule {
  id: number;
  text: string;
  categoryId: string;
}

/**
 * How a transaction counts toward cash flow. `transfer` and `investing` are movements between the
 * user's own accounts. `ignored` is activity inside an investment or loan account.
 */
export type Flow = 'income' | 'spending' | 'transfer' | 'investing' | 'ignored';

export type DecidedBy = 'edit' | 'rule' | 'link' | 'source' | 'nothing';

export interface TransactionToClassify {
  id: number;
  accountId: number;
  accountType: AccountType;
  /** YYYY-MM-DD */
  date: string;
  amountCents: number;
  currency: string;
  description: string;
  merchant: string | null;
  /** What the user chose for this transaction. */
  editCategoryId: string | null;
  /** What Plaid's category corresponds to, or the best guess for one that came from a file. */
  sourceCategoryId: string | null;
}

export interface Classification {
  id: number;
  categoryId: string | null;
  decidedBy: DecidedBy;
  flow: Flow;
}

export interface TransferLink<Status> {
  outId: number;
  inId: number;
  status: Status;
}

export interface ClassifyInput {
  transactions: TransactionToClassify[];
  categories: Category[];
  rules: Rule[];
  /** Pairs the user has already decided about. */
  decisions: TransferLink<'confirmed' | 'rejected'>[];
}

export interface ClassifyResult {
  classifications: Classification[];
  links: TransferLink<'automatic' | 'suggested'>[];
}

const TRANSFER = 'transfer';
const INVESTING = 'investing';
const OTHER_INCOME = 'other-income';
const MAX_DAYS_APART = 4;
/** Money arriving first is possible but less likely, so it ranks after every later arrival. */
const MAX_DISTANCE = 2 * MAX_DAYS_APART;
const DAY_MS = 24 * 60 * 60 * 1000;

interface Candidate extends TransactionToClassify {
  day: number;
  categoryId: string | null;
  decidedBy: DecidedBy;
  /** Whether the category says it is a transfer, says nothing useful, or says something else. */
  evidence: 'transfer' | 'unsure' | 'other';
}

interface Pair {
  out: Candidate;
  in: Candidate;
  /** Lower is a better match. */
  distance: number;
}

/** Gives every transaction a category and a flow, and pairs up transfers between accounts. */
export function classify(input: ClassifyInput): ClassifyResult {
  const kinds = new Map(input.categories.map(({ id, kind }) => [id, kind]));
  // The most specific rule wins, and then the newest.
  const rules = input.rules
    .map((rule) => ({ ...rule, text: rule.text.toLowerCase() }))
    .sort((a, b) => b.text.length - a.text.length || b.id - a.id);

  const candidates = input.transactions.map((transaction): Candidate => {
    const { categoryId, decidedBy } = chooseCategory(transaction, rules);
    const kind = categoryId === null ? undefined : kinds.get(categoryId);
    const unsure =
      decidedBy === 'nothing' || (decidedBy === 'source' && categoryId === OTHER_INCOME);
    return {
      ...transaction,
      day: Date.parse(transaction.date) / DAY_MS,
      categoryId,
      decidedBy,
      evidence: kind === 'transfer' ? 'transfer' : unsure ? 'unsure' : 'other',
    };
  });

  const links = matchTransfers(candidates, input.decisions);
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const partners = new Map<number, Candidate | undefined>();
  for (const { outId, inId, status } of [...input.decisions, ...links]) {
    if (status !== 'confirmed' && status !== 'automatic') continue;
    partners.set(outId, byId.get(inId));
    partners.set(inId, byId.get(outId));
  }

  const classifications = candidates.map((candidate): Classification => {
    const { id, categoryId, decidedBy } = candidate;
    const partner = partners.get(id);
    const kind = categoryId === null ? undefined : kinds.get(categoryId);
    if (partner && kind !== 'transfer') {
      const flow = flowOf(candidate, TRANSFER, 'transfer', partner);
      return { id, categoryId: TRANSFER, decidedBy: 'link', flow };
    }
    return { id, categoryId, decidedBy, flow: flowOf(candidate, categoryId, kind, partner) };
  });
  return { classifications, links };
}

function chooseCategory(
  transaction: TransactionToClassify,
  rules: Rule[],
): Pick<Classification, 'categoryId' | 'decidedBy'> {
  if (transaction.editCategoryId) {
    return { categoryId: transaction.editCategoryId, decidedBy: 'edit' };
  }
  const text = `${transaction.merchant ?? ''}\n${transaction.description}`.toLowerCase();
  const rule = rules.find((candidate) => text.includes(candidate.text));
  if (rule) return { categoryId: rule.categoryId, decidedBy: 'rule' };
  if (transaction.sourceCategoryId) {
    return { categoryId: transaction.sourceCategoryId, decidedBy: 'source' };
  }
  return { categoryId: null, decidedBy: 'nothing' };
}

function flowOf(
  transaction: TransactionToClassify,
  categoryId: string | null,
  kind: CategoryKind | undefined,
  partner: TransactionToClassify | undefined,
): Flow {
  if (!isSpendable(transaction.accountType)) return 'ignored';
  if (partner) return partner.accountType === 'investment' ? 'investing' : 'transfer';
  if (kind === 'transfer') return categoryId === INVESTING ? 'investing' : 'transfer';
  if (kind) return kind;
  // Money arriving on a card is far more likely to be a refund than income.
  return transaction.amountCents > 0 && transaction.accountType !== 'credit'
    ? 'income'
    : 'spending';
}

/** Whether money leaving the account counts as having left the user's pocket. */
function isSpendable(type: AccountType): boolean {
  return type !== 'investment' && type !== 'loan';
}

/**
 * Links pairs that are clearly one transfer. Suggests the rest only where the answer would change
 * the totals, because two transactions that are both known to be transfers are excluded anyway.
 */
function matchTransfers(
  candidates: Candidate[],
  decisions: ClassifyInput['decisions'],
): ClassifyResult['links'] {
  const decided = new Set(decisions.map(({ outId, inId }) => `${outId}-${inId}`));
  const used = new Set(
    decisions
      .filter(({ status }) => status === 'confirmed')
      .flatMap(({ outId, inId }) => [outId, inId]),
  );
  const isFree = (pair: Pair) => !used.has(pair.out.id) && !used.has(pair.in.id);
  const pairs = findPairs(candidates)
    .filter((pair) => isFree(pair) && !decided.has(`${pair.out.id}-${pair.in.id}`))
    .sort((a, b) => a.distance - b.distance || a.out.id - b.out.id || a.in.id - b.in.id);

  const links: ClassifyResult['links'] = [];
  const link = ({ out, in: into }: Pair, status: 'automatic' | 'suggested') => {
    links.push({ outId: out.id, inId: into.id, status });
    if (status === 'automatic') used.add(out.id).add(into.id);
  };

  for (const pair of pairs.filter((pair) => evidenceOf(pair) === 'transfer+transfer')) {
    if (isFree(pair)) link(pair, 'automatic');
  }

  // One side is unlabeled, so a pair only counts if nothing else fits equally well or better.
  const likely = pairs.filter((pair) => evidenceOf(pair) === 'transfer+unsure');
  const unclear = new Set<number>();
  for (let distance = 0; distance <= MAX_DISTANCE; distance++) {
    const group = likely.filter((pair) => pair.distance === distance && isFree(pair));
    const uses = new Map<number, number>();
    for (const id of group.flatMap((pair) => [pair.out.id, pair.in.id])) {
      uses.set(id, (uses.get(id) ?? 0) + 1);
    }
    for (const pair of group) {
      const ids = [pair.out.id, pair.in.id];
      if (ids.every((id) => uses.get(id) === 1 && !unclear.has(id))) link(pair, 'automatic');
      else for (const id of ids) unclear.add(id);
    }
  }

  const askAbout = new Set(['transfer+unsure', 'other+transfer', 'unsure+unsure']);
  for (const pair of pairs) {
    if (isFree(pair) && askAbout.has(evidenceOf(pair))) link(pair, 'suggested');
  }
  return links;
}

function evidenceOf(pair: Pair): string {
  return [pair.out.evidence, pair.in.evidence].sort().join('+');
}

/** Finds equal and opposite amounts in two accounts within a few days of each other. */
function findPairs(candidates: Candidate[]): Pair[] {
  const incoming = new Map<string, Candidate[]>();
  const eligible = candidates.filter(
    ({ accountType, amountCents, decidedBy, evidence }) =>
      // A loan payment counts as spending, so it must not be paired with the loan's own record.
      accountType !== 'loan' &&
      amountCents !== 0 &&
      // Someone who chose another category has already said that this is not a transfer.
      !(evidence === 'other' && (decidedBy === 'edit' || decidedBy === 'rule')),
  );
  for (const candidate of eligible) {
    if (candidate.amountCents < 0) continue;
    const key = `${candidate.currency} ${candidate.amountCents}`;
    const sameAmount = incoming.get(key);
    if (sameAmount) sameAmount.push(candidate);
    else incoming.set(key, [candidate]);
  }

  const pairs: Pair[] = [];
  for (const out of eligible) {
    if (out.amountCents > 0) continue;
    for (const into of incoming.get(`${out.currency} ${-out.amountCents}`) ?? []) {
      const days = into.day - out.day;
      if (into.accountId === out.accountId || Math.abs(days) > MAX_DAYS_APART) continue;
      pairs.push({ out, in: into, distance: days >= 0 ? days : MAX_DAYS_APART - days });
    }
  }
  return pairs;
}
