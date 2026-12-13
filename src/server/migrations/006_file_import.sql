CREATE TABLE imports (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  imported_at TEXT NOT NULL
) STRICT;

CREATE INDEX imports_by_account ON imports (account_id);

-- The file it came from. Undoing that import deletes it.
ALTER TABLE transactions ADD COLUMN import_id INTEGER REFERENCES imports (id) ON DELETE CASCADE;
-- 0 if it came from a file or an earlier connection. The account's connection takes it over when it
-- reports the same transaction, so that nothing is counted twice.
ALTER TABLE transactions ADD COLUMN reported INTEGER NOT NULL DEFAULT 1 CHECK (reported IN (0, 1));

CREATE INDEX transactions_by_import ON transactions (import_id);
