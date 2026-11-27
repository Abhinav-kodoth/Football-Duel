import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCards } from '../src/data/loadCards.js';

const good = (id) => ({
  id,
  name: `P${id}`,
  stats: { pace: 80, shooting: 70, passing: 60, dribbling: 75, defending: 40, physical: 65 },
});

test('accepts valid cards', () => {
  assert.equal(validateCards([good(1), good(2)]).length, 2);
});

test('rejects empty list', () => {
  assert.throws(() => validateCards([]));
});

test('rejects duplicate ids', () => {
  assert.throws(() => validateCards([good(1), good(1)]), /Duplicate/);
});

test('rejects out-of-range stats', () => {
  const bad = good(1);
  bad.stats.pace = 150;
  assert.throws(() => validateCards([bad]), /pace/);
});

test('rejects missing stats', () => {
  const bad = good(1);
  delete bad.stats.defending;
  assert.throws(() => validateCards([bad]), /defending/);
});