CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  -- Transfers move money between your own accounts, so they count as neither income nor spending.
  kind TEXT NOT NULL CHECK (kind IN ('income', 'spending', 'transfer'))
) STRICT;

INSERT INTO categories (id, name, kind) VALUES
  ('pay', 'Pay', 'income'),
  ('interest', 'Interest and dividends', 'income'),
  ('loan-received', 'Borrowed money', 'income'),
  ('other-income', 'Other income', 'income'),
  ('housing', 'Rent and mortgage', 'spending'),
  ('utilities', 'Utilities', 'spending'),
  ('groceries', 'Groceries', 'spending'),
  ('restaurants', 'Restaurants and cafes', 'spending'),
  ('shopping', 'Shopping', 'spending'),
  ('home', 'Home', 'spending'),
  ('transport', 'Transport', 'spending'),
  ('travel', 'Travel', 'spending'),
  ('health', 'Health', 'spending'),
  ('personal-care', 'Personal care', 'spending'),
  ('entertainment', 'Entertainment', 'spending'),
  ('education', 'Childcare and education', 'spending'),
  ('pets', 'Pets', 'spending'),
  ('insurance', 'Insurance', 'spending'),
  ('services', 'Services', 'spending'),
  ('donations', 'Donations', 'spending'),
  ('taxes', 'Taxes and government', 'spending'),
  ('loan-payments', 'Loan payments', 'spending'),
  ('fees', 'Fees and interest charges', 'spending'),
  ('cash', 'Cash withdrawals', 'spending'),
  ('transfer', 'Transfer', 'transfer'),
  ('card-payment', 'Credit card payment', 'transfer'),
  ('investing', 'Investing', 'transfer');

-- Transactions whose description or merchant contains the text get the category.
CREATE TABLE rules (
  id INTEGER PRIMARY KEY,
  text TEXT NOT NULL UNIQUE COLLATE NOCASE,
  category_id TEXT NOT NULL REFERENCES categories (id)
) STRICT;

-- What the user chose for one transaction. Kept apart so that a sync can never overwrite it.
CREATE TABLE transaction_edits (
  transaction_id INTEGER PRIMARY KEY REFERENCES transactions (id) ON DELETE CASCADE,
  category_id TEXT NOT NULL REFERENCES categories (id)
) STRICT;

-- Two transactions that are one movement between the user's own accounts.
CREATE TABLE transfer_links (
  out_id INTEGER NOT NULL REFERENCES transactions (id) ON DELETE CASCADE,
  in_id INTEGER NOT NULL REFERENCES transactions (id) ON DELETE CASCADE,
  -- The app replaces its own 'automatic' and 'suggested' links. The user decides the others.
  status TEXT NOT NULL CHECK (status IN ('automatic', 'suggested', 'confirmed', 'rejected')),
  PRIMARY KEY (out_id, in_id)
) STRICT;

CREATE UNIQUE INDEX one_link_per_out ON transfer_links (out_id)
  WHERE status IN ('automatic', 'confirmed');
CREATE UNIQUE INDEX one_link_per_in ON transfer_links (in_id)
  WHERE status IN ('automatic', 'confirmed');
CREATE INDEX transfer_links_by_in ON transfer_links (in_id);

-- Worked out from everything above, and rebuilt whenever any of it changes.
CREATE TABLE classifications (
  transaction_id INTEGER PRIMARY KEY REFERENCES transactions (id) ON DELETE CASCADE,
  category_id TEXT REFERENCES categories (id),
  decided_by TEXT NOT NULL CHECK (decided_by IN ('edit', 'rule', 'link', 'source', 'nothing')),
  flow TEXT NOT NULL CHECK (flow IN ('income', 'spending', 'transfer', 'investing', 'ignored'))
) STRICT;
