-- Results of the analyses on the Insights screen. See docs/insights.md.
CREATE TABLE insights (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('month', 'recurring', 'categories', 'question')),
  -- The month for 'month', the question's text for 'question', otherwise NULL.
  subject TEXT,
  -- The newest day of data the run used, as YYYY-MM-DD.
  data_through TEXT NOT NULL,
  -- Changes when transactions, categories or balances change, so that a result can say it's out of date.
  fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL,
  -- Which command and model, as shown on screen.
  made_by TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'done', 'failed', 'cancelled')),
  -- The checked answer as JSON, and the app's own figures that fill in its placeholders.
  result TEXT,
  facts TEXT,
  -- What the run cost in whole cents, if the command reported it.
  cost_cents INTEGER,
  -- What went wrong, in words that say what to do. Never the command's own output.
  problem TEXT
) STRICT;

CREATE INDEX insights_by_kind ON insights (kind, subject, id);
