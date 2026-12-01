import test from 'node:test';
import assert from 'node:assert/strict';
import { newToken, isValidToken } from '../src/server/session.js';

test('new tokens are valid and unique', () => {
  const a = newToken();
  assert.ok(isValidToken(a));
  assert.notEqual(a, newToken());
});

test('garbage is not a valid token', () => {
  for (const bad of [undefined, null, 42, '', 'hello', 'x'.repeat(36), {}, ['a']]) {
    assert.equal(isValidToken(bad), false);
  }
});
