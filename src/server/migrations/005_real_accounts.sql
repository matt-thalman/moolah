-- Rows are kept after disconnecting, because Plaid counts every connection ever made.
ALTER TABLE connections ADD COLUMN disconnected_at TEXT;
-- When the institution will stop sharing data unless the user signs in again, if it has said so.
ALTER TABLE connections ADD COLUMN consent_expires_at TEXT;

-- Only Plaid's test banks could be used before this version. See src/server/plaidSetup.ts.
INSERT INTO settings (name, value)
SELECT 'plaid-environment', 'sandbox' WHERE EXISTS (SELECT 1 FROM secrets WHERE name = 'plaid-keys');
