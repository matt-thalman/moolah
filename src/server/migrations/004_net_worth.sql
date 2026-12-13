ALTER TABLE accounts ADD COLUMN counts_in_net_worth INTEGER NOT NULL DEFAULT 1
  CHECK (counts_in_net_worth IN (0, 1));
-- The day of the rows in holdings that are current, or NULL if they were never read.
ALTER TABLE accounts ADD COLUMN holdings_date TEXT;
-- The error code from the latest attempt to read holdings, or NULL if it succeeded.
ALTER TABLE connections ADD COLUMN holdings_problem TEXT;

-- One balance per account per day. Debts are negative.
CREATE TABLE balance_snapshots (
  account_id INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  balance_cents INTEGER NOT NULL,
  -- Typed in by the user, rather than reported by the institution.
  entered INTEGER NOT NULL CHECK (entered IN (0, 1)),
  PRIMARY KEY (account_id, date)
) STRICT, WITHOUT ROWID;

INSERT INTO balance_snapshots (account_id, date, balance_cents, entered)
SELECT accounts.id, date(last_synced_at, 'localtime'), balance_cents, 0
FROM accounts JOIN connections ON connections.id = connection_id
WHERE balance_cents IS NOT NULL AND last_synced_at IS NOT NULL;

-- Property, vehicles and anything else without a connection.
CREATE TABLE assets (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('property', 'vehicle', 'other', 'debt'))
) STRICT;

CREATE TABLE asset_values (
  asset_id INTEGER NOT NULL REFERENCES assets (id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  -- Debts are negative.
  value_cents INTEGER NOT NULL,
  PRIMARY KEY (asset_id, date)
) STRICT, WITHOUT ROWID;

CREATE TABLE securities (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  ticker TEXT,
  type TEXT NOT NULL CHECK (type IN ('cash', 'stock', 'fund', 'bond', 'crypto', 'option', 'other'))
) STRICT;

-- What each investment account held on each day. The same security can appear more than once.
CREATE TABLE holdings (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  security_id INTEGER NOT NULL REFERENCES securities (id),
  -- Exact decimal text, because shares can be fractions.
  quantity TEXT,
  price TEXT,
  value_cents INTEGER,
  cost_cents INTEGER,
  currency TEXT NOT NULL
) STRICT;

CREATE INDEX holdings_by_account ON holdings (account_id, date);
