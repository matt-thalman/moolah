import type { AccountType } from './model.ts';

/** Finds categories for transactions from files, which rarely come with any. */

interface Described {
  description: string;
  merchant: string | null;
  amountCents: number;
}

export interface Labeled extends Described {
  categoryId: string;
}

export interface Unlabeled extends Described {
  accountType: AccountType;
  /** The file's own category, if it has one. */
  fileCategory: string | null;
}

/** Words that banks add to any description, and so say nothing about who was paid. */
const COMMON_WORDS = new Set(
  `ach atm bill card check checkcard co credit crd date dbt debit deposit des electronic for from id
   inc indn llc memo mobile of online payment pending pmt pos ppd purchase recurring ref the to
   transaction transfer trn web withdrawal withdrwl`.split(/\s+/),
);

/** Merchant names are rarely longer. */
const MOST_WORDS = 6;

/** Money sent to people and shops alike, so the wording says nothing about what it was for. */
const COULD_BE_ANYTHING = /\b(zelle|venmo|paypal|cash ?app|wire|check)\b/;

/** Matched in order against lowercase words without numbers or punctuation. */
const EITHER_WAY: [RegExp, string][] = [
  [
    /\b(credit card|credit crd|(?<!debit )card) (bill |online |account )?(auto ?pay|e ?pay(ment)?|pmt|payment)\b|\bcardmember serv|\b(discover|amex) e ?payment\b|\bapplecard gsbank\b|\bciti card online\b|\bcapital one (mobile|online|crcard) (pmt|pymt)\b/,
    'card-payment',
  ],
  [
    /\btransfer (to|from)\b.*\b(savings?|sav|checking|chk|money market)\b|\b(online|internet|internal|account|acct|funds|automatic|scheduled) (banking )?transfer\b/,
    'transfer',
  ],
  [
    /\b(vanguard|schwab|robinhood|e ?trade|coinbase|betterment|wealthfront|merrill|fidelity inv\w*|brokerage)\b/,
    'investing',
  ],
];
const MONEY_IN: [RegExp, string][] = [
  [/\b(payroll|salary|wages|paycheck|dir(ect)? dep(osit)?)\b/, 'pay'],
  [/\binterest\b|\bdividends?\b/, 'interest'],
  [/\btax ref(und)?\b|\birs treas\b/, 'other-income'],
];
const MONEY_OUT: [RegExp, string][] = [
  [/\b(fee|fees|overdraft|service charge|interest charged?)\b/, 'fees'],
  [/\batm\b|\bcash withdrawal\b/, 'cash'],
  [/\b(insurance|geico|state farm|allstate|liberty mutual|progressive)\b/, 'insurance'],
  [
    /\b(student loan|auto loan|car loan|auto finance|loan (payment|pymt|pmt)|navient|nelnet|mohela|aidvantage|sallie mae)\b|\b(toyota|honda|ford|nissan|hyundai) (motor )?(financial|finance|credit)\b/,
    'loan-payments',
  ],
  [/\b(mortgage|mtge?|rent(?! a car)|hoa|apartments?|homeowners|property management)\b/, 'housing'],
  [/\b(usataxpymt|irs|tax|taxes|franchise tax bo|dmv|government)\b/, 'taxes'],
  [
    /\b(electric|electricity|energy|power|water|sewer|natural gas|gas co|utility|utilities|comcast|xfinity|verizon|t mobile|at&t|spectrum|centurylink|cox comm\w*|waste management|internet service|phone bill)\b/,
    'utilities',
  ],
  [/\b(petco|petsmart|chewy|pets?|veterinar\w*|animal hospital)\b/, 'pets'],
  [
    /\b(grocer(y|ies|s)?|supermarkets?|safeway|kroger|trader joe ?s?|whole foods|wholefds|aldi|wegmans|publix|costco|food lion|albertsons|instacart|sprouts|fred meyer)\b/,
    'groceries',
  ],
  [
    /\b(restaurants?|dining|cafe|coffee|starbucks|mcdonald ?s?|chipotle|pizza|pizzeria|doordash|grubhub|uber eats|taco|burger|bakery|diner|dunkin|panera|chick fil a)\b/,
    'restaurants',
  ],
  [
    /\b(gas station|gasoline|fuel|shell oil|chevron|exxon\w*|arco|uber|lyft|rent a car|parking|tolls?|transit|metro|automotive)\b/,
    'transport',
  ],
  [
    /\b(travel|airlines?|airways|hotels?|airbnb|marriott|hilton|hyatt|expedia|vrbo|delta air)\b/,
    'travel',
  ],
  [
    /\b(pharmacy|cvs|walgreens|dental|dentist|medical|health|healthcare|clinic|hospital|optical|optometr\w*)\b/,
    'health',
  ],
  [
    /\b(entertainment|netflix|hulu|spotify|disney plus|cinemas?|theat(er|re)s?|ticketmaster|hbo|youtube|audible)\b/,
    'entertainment',
  ],
  [/\b(home depot|lowe ?s|ikea|hardware|home improvement)\b/, 'home'],
  [/\b(tuition|university|college|day ?care|child ?care|preschool|education)\b/, 'education'],
  [/\b(salon|barber|spa|gym|fitness)\b/, 'personal-care'],
  [/\b(donation|donations|church|charity|red cross|goodwill)\b/, 'donations'],
  [
    /\b(amazon|amzn|target|wal ?mart|best buy|etsy|ebay|macy ?s|kohl ?s|merchandise|department stores?)\b/,
    'shopping',
  ],
  [/\bservices\b/, 'services'],
];

/**
 * Learns from transactions that a connection already labeled, and falls back on common wording.
 * Returns null when it would only be a guess in the dark.
 */
export function categoryGuesser(labeled: Labeled[]): (transaction: Unlabeled) => string | null {
  // Keys start with the direction, because the same company can be an employer and a shop.
  const byPayee = new Map<string, string | null>();
  const byMerchant = new Map<string, string | null>();
  const learn = (known: Map<string, string | null>, name: string, from: Labeled) => {
    const payee = payeeOf(name);
    if (!payee) return;
    const key = `${from.amountCents < 0} ${payee}`;
    const other = known.get(key);
    // A payee with several categories, such as a warehouse store, can't be decided by name.
    const agrees = other === undefined || other === from.categoryId;
    known.set(key, agrees ? from.categoryId : null);
  };
  for (const transaction of labeled) {
    learn(byPayee, transaction.description, transaction);
    if (transaction.merchant) learn(byMerchant, transaction.merchant, transaction);
  }

  return (transaction) => {
    const isOut = transaction.amountCents < 0;
    const payee = payeeOf(transaction.description);
    const merchant = phrasesOf(payee).find((phrase) => byMerchant.has(`${isOut} ${phrase}`));
    const learned = byPayee.get(`${isOut} ${payee}`) ?? byMerchant.get(`${isOut} ${merchant}`);
    return (
      learned ??
      fromWording(transaction.fileCategory ?? '', transaction) ??
      fromWording(transaction.description, transaction)
    );
  };
}

function fromWording(text: string, { amountCents, accountType }: Unlabeled): string | null {
  const words = wordsOf(text).join(' ');
  if (!words || COULD_BE_ANYTHING.test(words)) return null;
  // Money arriving on a card is a payment or a refund, so a shop's name still says what it is for.
  const isCard = accountType === 'credit';
  if (isCard && amountCents > 0 && /\b(payments?|autopay|directpay)\b/.test(words)) {
    return 'card-payment';
  }
  const patterns = [
    ...EITHER_WAY,
    ...(amountCents > 0 && !isCard ? MONEY_IN : []),
    ...(amountCents < 0 || isCard ? MONEY_OUT : []),
  ];
  return patterns.find(([pattern]) => pattern.test(words))?.[1] ?? null;
}

/**
 * The part of a description that stays the same each time, such as "CITY POWER" in
 * "ACH Withdrawal CITY POWER 0000123 01/05". A rule needs that to match the others.
 */
export function steadyPart(description: string): string {
  const runs = description
    .split(/\S*\d\S*/)
    .map((run) => run.split(/\s+/).filter(Boolean))
    .map((words) => {
      const isTelling = (word: string) => wordsOf(word).some((part) => !COMMON_WORDS.has(part));
      const first = words.findIndex(isTelling);
      return first === -1 ? '' : words.slice(first, words.findLastIndex(isTelling) + 1).join(' ');
    });
  // The payee comes before its city. Anything shorter would match too many others.
  return runs.find((run) => run.length >= 4) ?? description;
}

/** Who a description is about, in a form that can be compared. */
function payeeOf(text: string): string {
  return wordsOf(text)
    .filter((word) => !COMMON_WORDS.has(word))
    .join(' ');
}

/** Every run of words in the text, longest first, because longer names say more. */
function phrasesOf(text: string): string[] {
  const words = text.split(' ');
  const phrases: string[] = [];
  for (let length = Math.min(words.length, MOST_WORDS); length > 0; length--) {
    for (let start = 0; start + length <= words.length; start++) {
      phrases.push(words.slice(start, start + length).join(' '));
    }
  }
  // Shorter names, such as initials, turn up by chance.
  return phrases.filter((phrase) => phrase.length >= 4);
}

function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9&]+/)
    .filter((word) => word && !/\d/.test(word));
}
