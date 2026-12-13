export interface StatementResult {
  /** How much the balance changed, according to the statement. */
  statementCents: number;
  /** How much the transactions add up to. */
  transactionsCents: number;
  /** Zero when they agree. Positive means the statement has more money coming in. */
  differenceCents: number;
}

/** Compares transactions with a statement's balances, both signed so that debts are negative. */
export function checkStatement(
  startCents: number,
  endCents: number,
  transactions: { amountCents: number }[],
): StatementResult {
  const statementCents = endCents - startCents;
  const transactionsCents = transactions.reduce((sum, { amountCents }) => sum + amountCents, 0);
  return {
    statementCents,
    transactionsCents,
    differenceCents: statementCents - transactionsCents,
  };
}
