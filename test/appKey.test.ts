import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AppKey } from '../src/server/appKey.ts';

test('a recovery key recreates the same app key', () => {
  for (let i = 0; i < 100; i++) {
    const key = AppKey.generate();
    const text = key.toRecoveryKey();
    assert.match(text, /^FTKEY(-[A-Z2-7]{4}){14}$/);
    assert.ok(AppKey.fromRecoveryKey(text).equals(key));
  }
});

test('a recovery key survives lowercase, spaces and missing dashes', () => {
  const key = AppKey.generate();
  const sloppy = `  ${key.toRecoveryKey().toLowerCase().replaceAll('-', ' ')}\n`;
  assert.ok(AppKey.fromRecoveryKey(sloppy).equals(key));
});

test('a mistyped recovery key is rejected', () => {
  const text = AppKey.generate().toRecoveryKey();
  const wrongLetter = text.slice(0, -1) + (text.endsWith('A') ? 'B' : 'A');
  for (const bad of ['', 'FTKEY', text.slice(0, -1), `${text}A`, wrongLetter]) {
    assert.throws(() => AppKey.fromRecoveryKey(bad), /not valid/);
  }
});

test('encrypted data opens only with the same key, purpose and context', () => {
  const key = AppKey.generate();
  const sealed = key.encrypt('secrets', 'plaid', Buffer.from('hello'));
  assert.equal(key.decrypt('secrets', 'plaid', sealed).toString(), 'hello');
  assert.throws(() => AppKey.generate().decrypt('secrets', 'plaid', sealed));
  assert.throws(() => key.decrypt('backup', 'plaid', sealed));
  assert.throws(() => key.decrypt('secrets', 'other', sealed));
  for (const position of [0, 12, sealed.length - 1]) {
    const changed = Buffer.from(sealed);
    changed[position] = (changed[position] ?? 0) ^ 1;
    assert.throws(() => key.decrypt('secrets', 'plaid', changed));
  }
});
