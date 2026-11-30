import test from 'node:test';
import assert from 'node:assert/strict';
import { viewFor } from '../src/game/view.js';

const card = (id) => ({
  id,
  name: `Secret-${id}`,
  stats: { pace: 50, shooting: 50, passing: 50, dribbling: 50, defending: 50, physical: 50 },
});
const state = { hands: { A: [card(1), card(2)], B: [card(3), card(4), card(5)] }, turn: 'A', round: 2, maxRounds: 10 };

test('a player sees only their own top card', () => {
  const v = viewFor(state, 'A');
  assert.equal(v.myCard.id, 1);
  assert.equal(v.you, 'A');
});

test('opponent info is only a count', () => {
  const v = viewFor(state, 'A');
  assert.deepEqual(v.counts, { you: 2, opponent: 3 });
});

test('the view never contains the opponent\'s cards or the rest of my deck', () => {
  const json = JSON.stringify(viewFor(state, 'A'));
  for (const hidden of ['Secret-2', 'Secret-3', 'Secret-4', 'Secret-5']) {
    assert.ok(!json.includes(hidden), `${hidden} leaked`);
  }
});

test('empty hand gives a null card, not a crash', () => {
  const v = viewFor({ ...state, hands: { A: [], B: [card(3)] } }, 'A');
  assert.equal(v.myCard, null);
});
