import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findSecrets, isForbiddenFile } from '../scripts/rules.ts';
import { AppKey } from '../src/server/appKey.ts';

// Assembled here so that this file does not trip the scanner itself.
const uuid = ['8ab976e6', '64bc', '4b38', '98f7', '731e7a349970'].join('-');

test('secrets this app handles are found without repeating them', () => {
  const samples = [
    `const token = "access-production-${uuid}"`,
    `public-sandbox-${uuid}`,
    `PLAID_SECRET=${'0123456789'.repeat(3)}`,
    AppKey.generate().toRecoveryKey(),
    ['https://user', 'pass@bridge.simplefin.org/simplefin'].join(':'),
  ];
  for (const sample of samples) {
    const found = findSecrets(`first line\n${sample}`);
    assert.equal(found.length, 1, sample);
    assert.match(found[0] ?? '', /^line 2: /);
    assert.equal(found[0]?.includes(uuid), false);
  }
});

test('ordinary code is not reported', () => {
  assert.deepEqual(
    findSecrets("import { plaid } from './plaid.ts';\nconst secret = getSecret();"),
    [],
  );
});

test('files that can hold financial data are blocked', () => {
  for (const path of ['finance.db', 'a/b.CSV', 'x.qfx', 'statement.pdf', '.env', 'ui/.env.local']) {
    assert.equal(isForbiddenFile(path), true, path);
  }
  for (const path of ['src/server/database.ts', 'README.md', 'src/environment.ts']) {
    assert.equal(isForbiddenFile(path), false, path);
  }
});
