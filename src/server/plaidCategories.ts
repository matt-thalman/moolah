// From https://plaid.com/documents/pfc-taxonomy-all.csv

/** Exceptions to the broader table below. A null means the category is too vague to rely on. */
const BY_DETAIL: Record<string, string | null> = {
  INCOME_CONTRACTOR: 'pay',
  INCOME_DIVIDENDS: 'interest',
  INCOME_GIG_ECONOMY: 'pay',
  INCOME_INTEREST_EARNED: 'interest',
  INCOME_SALARY: 'pay',
  INCOME_WAGES: 'pay',
  LOAN_PAYMENTS_CREDIT_CARD_PAYMENT: 'card-payment',
  LOAN_PAYMENTS_MORTGAGE_PAYMENT: 'housing',
  TRANSFER_IN_ACCOUNT_TRANSFER: 'transfer',
  TRANSFER_IN_CASH_ADVANCES_AND_LOANS: 'loan-received',
  TRANSFER_IN_INVESTMENT_AND_RETIREMENT_FUNDS: 'investing',
  TRANSFER_IN_SAVINGS: 'transfer',
  TRANSFER_OUT_ACCOUNT_TRANSFER: 'transfer',
  TRANSFER_OUT_CRYPTO: 'investing',
  TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS: 'investing',
  TRANSFER_OUT_SAVINGS: 'transfer',
  TRANSFER_OUT_WITHDRAWAL: 'cash',
  FOOD_AND_DRINK_GROCERIES: 'groceries',
  GENERAL_MERCHANDISE_PET_SUPPLIES: 'pets',
  MEDICAL_VETERINARY_SERVICES: 'pets',
  GENERAL_SERVICES_AUTOMOTIVE: 'transport',
  GENERAL_SERVICES_CHILDCARE: 'education',
  GENERAL_SERVICES_EDUCATION: 'education',
  GENERAL_SERVICES_INSURANCE: 'insurance',
  GOVERNMENT_AND_NON_PROFIT_DONATIONS: 'donations',
  RENT_AND_UTILITIES_RENT: 'housing',
};

const BY_PRIMARY: Record<string, string | null> = {
  INCOME: 'other-income',
  LOAN_DISBURSEMENTS: 'loan-received',
  LOAN_PAYMENTS: 'loan-payments',
  BANK_FEES: 'fees',
  ENTERTAINMENT: 'entertainment',
  FOOD_AND_DRINK: 'restaurants',
  GENERAL_MERCHANDISE: 'shopping',
  HOME_IMPROVEMENT: 'home',
  MEDICAL: 'health',
  PERSONAL_CARE: 'personal-care',
  GENERAL_SERVICES: 'services',
  GOVERNMENT_AND_NON_PROFIT: 'taxes',
  TRANSPORTATION: 'transport',
  TRAVEL: 'travel',
  RENT_AND_UTILITIES: 'utilities',
  // What is left is payment apps, wires, deposits and unknowns, which are often not transfers.
  TRANSFER_IN: null,
  TRANSFER_OUT: null,
  OTHER: null,
};

/** The app's category for one of Plaid's, or null if Plaid's says too little. */
export function categoryFromPlaid(primary: string | null, detail: string | null): string | null {
  const exception = detail === null ? undefined : BY_DETAIL[detail];
  if (exception !== undefined) return exception;
  return primary === null ? null : (BY_PRIMARY[primary] ?? null);
}
