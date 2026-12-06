import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, playRound, STATS } from '../src/game/logic.js';
import { trackHands } from '../src/bot/memory.js';

// A small seeded random generator so "random" games are repeatable
function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pool = Array.from({ length: 60 }, (_, i) => ({
  id: i + 1, name: `P${i + 1}`,
  stats: Object.fromEntries(STATS.map((s, k) => [s, 20 + ((i * 7 + k * 13) % 70)])),   // plenty of ties and spread
}));

test('nothing is known before any round has been played', () => {
  const t = trackHands([], 3);
  assert.deepEqual(t.A, [null, null, null]);
  assert.deepEqual(t.B, [null, null, null]);
  assert.equal(t.seen.size, 0);
});

test('a tie sends each revealed card back to the bottom of its own owner\'s hand', () => {
  const a = { id: 1, stats: {} }, b = { id: 2, stats: {} };
  const t = trackHands([{ cards: { A: a, B: b }, winner: null }], 2);
  assert.deepEqual(t.A, [null, 1]);
  assert.deepEqual(t.B, [null, 2]);
});

test('the winner takes both cards, own card first', () => {
  const a = { id: 1, stats: {} }, b = { id: 2, stats: {} };
  const t = trackHands([{ cards: { A: a, B: b }, winner: 'B' }], 2);
  assert.deepEqual(t.A, [null]);
  assert.deepEqual(t.B, [null, 2, 1]);
});

test('PROPERTY: over hundreds of random games the tracker never contradicts the real hands', () => {
  let checks = 0, knownHeads = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const rng = mulberry32(seed);
    let state = createGame(pool, 5, rng, 10);
    const history = [];
    while (state.round < 10 && state.hands.A.length && state.hands.B.length) {
      const stat = STATS[Math.floor(rng() * STATS.length)];
      const { state: next, result } = playRound(state, stat);
      history.push(result);
      state = next;

      const belief = trackHands(history, 5);
      for (const seat of ['A', 'B']) {
        const real = state.hands[seat].map((c) => c.id);
        assert.equal(belief[seat].length, real.length, `seed ${seed}: hand size`);
        belief[seat].forEach((claimed, i) => {
          if (claimed === null) assert.ok(!belief.seen.has(real[i]), `seed ${seed}: an "unknown" card was actually already revealed`);
          else assert.equal(claimed, real[i], `seed ${seed}: tracker put the wrong card in position ${i}`);
          checks++;
        });
        if (belief[seat][0] != null) knownHeads++;
      }
    }
  }
  assert.ok(checks > 5000, 'the property test should have checked a lot of positions');
  assert.ok(knownHeads > 100, 'in later rounds the next top card is often known exactly');
});
