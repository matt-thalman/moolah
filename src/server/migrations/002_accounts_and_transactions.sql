-- One sign-in at one institution. Its access token is kept in the secrets table.
CREATE TABLE connections (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL UNIQUE,
  institution_id TEXT,
  institution_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  sync_cursor TEXT,
  history_complete INTEGER NOT NULL DEFAULT 0 CHECK (history_complete IN (0, 1)),
  last_attempt_at TEXT,
  last_synced_at TEXT,
  -- The error code from the latest attempt, or NULL if it succeeded.
  problem TEXT
) STRICT;

CREATE TABLE accounts (
  id INTEGER PRIMARY KEY,
  connection_id INTEGER NOT NULL REFERENCES connections (id) ON DELETE CASCADE,
  source_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  mask TEXT,
  type TEXT NOT NULL CHECK (type IN ('cash', 'credit', 'loan', 'investment', 'other')),
  subtype TEXT,
  currency TEXT NOT NULL,
  -- Debts are negative.
  balance_cents INTEGER
) STRICT;

CREATE INDEX accounts_by_connection ON accounts (connection_id);

CREATE TABLE transactions (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  -- Changes when a pending transaction posts. Refer to transactions by id instead.
  source_id TEXT NOT NULL UNIQUE,
  -- Positive means money in.
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  posted_date TEXT NOT NULL,
  authorized_date TEXT,
  -- The day it happened, which is what people recognize.
  date TEXT NOT NULL GENERATED ALWAYS AS (coalesce(authorized_date, posted_date)) STORED,
  description TEXT NOT NULL,
  merchant TEXT,
  category TEXT,
  category_detail TEXT,
  pending INTEGER NOT NULL CHECK (pending IN (0, 1))
) STRICT;

CREATE INDEX transactions_by_date ON transactions (date DESC, id DESC);
CREATE INDEX transactions_by_account ON transactions (account_id, date DESC, id DESC);
