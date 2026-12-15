import type { DatabaseSync } from 'node:sqlite';
import type { RuleReach } from '../core/api.ts';
import {
  type Category,
  type ClassifyInput,
  classify,
  type Rule,
  type TransactionToClassify,
} from '../core/classify.ts';
import { categoryGuesser, type Labeled, type Unlabeled } from '../core/guessCategory.ts';
import { categoryFromPlaid } from './plaidCategories.ts';

export function getCategories(db: DatabaseSync): Category[] {
  return db
    .prepare('SELECT id, name, kind FROM categories ORDER BY name')
    .all() as unknown as Category[];
}

export function getRules(db: DatabaseSync): Rule[] {
  return db
    .prepare('SELECT id, text, category_id AS categoryId FROM rules ORDER BY text')
    .all() as unknown as Rule[];
}

function readInput(db: DatabaseSync): ClassifyInput {
  const rows = db
    .prepare(
      `SELECT transactions.id, account_id AS accountId, accounts.type AS accountType, date,
         amount_cents AS amountCents, transactions.currency, description, merchant,
         transaction_edits.category_id AS editCategoryId, category, category_detail, import_id
       FROM transactions
       JOIN accounts ON accounts.id = account_id
       LEFT JOIN transaction_edits ON transaction_id = transactions.id`,
    )
    .all()
    .map(({ category, category_detail, import_id, ...row }) => {
      const isFromFile = import_id !== null;
      const sourceCategoryId = isFromFile
        ? null
        : categoryFromPlaid(category as string | null, category_detail as string | null);
      const transaction = { ...row, sourceCategoryId } as unknown as TransactionToClassify;
      return { transaction, isFromFile, fileCategory: category as string | null };
    });
  const guess = categoryGuesser(
    rows.flatMap(({ transaction: { sourceCategoryId, ...row } }): Labeled[] =>
      sourceCategoryId === null ? [] : [{ ...row, categoryId: sourceCategoryId }],
    ),
  );
  const transactions = rows.map(({ transaction, isFromFile, fileCategory }) => {
    if (!isFromFile) return transaction;
    const unlabeled: Unlabeled = { ...transaction, fileCategory };
    return { ...transaction, sourceCategoryId: guess(unlabeled) };
  });
  const decisions = db
    .prepare(
      `SELECT out_id AS outId, in_id AS inId, status FROM transfer_links
       WHERE status IN ('confirmed', 'rejected')`,
    )
    .all() as unknown as ClassifyInput['decisions'];
  return { transactions, categories: getCategories(db), rules: getRules(db), decisions };
}

/** What a rule would change if it were added, or if it replaced the one with the same text. */
export function previewRule(db: DatabaseSync, text: string, categoryId: string): RuleReach {
  const input = readInput(db);
  const isSame = (rule: Rule) => rule.text.toLowerCase() === text.toLowerCase();
  const id = input.rules.find(isSame)?.id ?? Math.max(0, ...input.rules.map((rule) => rule.id)) + 1;
  const rules = [...input.rules.filter((rule) => !isSame(rule)), { id, text, categoryId }];
  const before = new Map(
    classify(input).classifications.map((found) => [found.id, found.categoryId]),
  );
  const changed = new Set(
    classify({ ...input, rules })
      .classifications.filter((found) => found.categoryId !== before.get(found.id))
      .map((found) => found.id),
  );
  const dates = input.transactions.filter((found) => changed.has(found.id)).map(({ date }) => date);
  return { count: changed.size, earliest: dates.sort()[0] ?? null };
}

/** Call inside the database transaction that changed anything a classification depends on. */
export function reclassify(db: DatabaseSync): void {
  const { classifications, links } = classify(readInput(db));

  db.exec(`DELETE FROM classifications;
    DELETE FROM transfer_links WHERE status IN ('automatic', 'suggested');`);
  const addClassification = db.prepare(
    `INSERT INTO classifications (transaction_id, category_id, decided_by, flow)
     VALUES (?, ?, ?, ?)`,
  );
  for (const { id, categoryId, decidedBy, flow } of classifications) {
    addClassification.run(id, categoryId, decidedBy, flow);
  }
  const addLink = db.prepare('INSERT INTO transfer_links (out_id, in_id, status) VALUES (?, ?, ?)');
  for (const { outId, inId, status } of links) addLink.run(outId, inId, status);
}
