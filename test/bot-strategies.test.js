import test from 'node:test';
import assert from 'node:assert/strict';
import { STATS } from '../src/game/logic.js';
import { chooseStat, expectedScore, isValidLevel, LEVELS } from '../src/bot/strategies.js';

const mk = (id, over = {}) => ({
  id, name: `P${id}`,
  stats: { pace: 50, shooting: 50, passing: 50, dribbling: 50, defending: 50, physical: 50, ...over },
});
const viewOf = (card, you = 'A', counts = { you: 5, opponent: 5 }) => ({ you, turn: you, round: 0, maxRounds: 10, myCard: card, counts });

test('level names', () => {
  assert.deepEqual(LEVELS, ['rookie', 'pro', 'legend']);
  assert.ok(isValidLevel('pro'));
  assert.ok(!isValidLevel('god') && !isValidLevel(undefined));
});

test('expectedScore: wins count 1, ties 0.5, losses 0', () => {
  const others = [mk(1, { pace: 10 }), mk(2, { pace: 50 }), mk(3, { pace: 90 }), mk(4, { pace: 50 })];
  assert.equal(expectedScore('pace', 50, others), (1 + 0.5 + 0 + 0.5) / 4);
  assert.equal(expectedScore('pace', 99, others), 1);
  assert.equal(expectedScore('pace', 1, others), 0);
  assert.equal(expectedScore('pace', 50, []), 0.5);
});

test('rookie is random but always returns a real stat, using every stat over time', () => {
  const seen = new Set();
  let n = 0;
  const rng = () => ((n++ * 0.37) % 1);                // deterministic sweep through 0..1
  for (let i = 0; i < 60; i++) seen.add(chooseStat({ level: 'rookie', view: viewOf(mk(1)), pool: [], rng }));
  assert.deepEqual([...seen].sort(), [...STATS].sort());
});

test('pro judges a stat against the whole pool, not by the raw number', () => {
  // Defending 70 looks lower than pace 75, but nearly everyone has weak defending in this pool
  const pool = [mk(1)];
  for (let i = 2; i < 52; i++) pool.push(mk(i, { pace: 80, defending: 30 }));
  const me = mk(1, { pace: 75, defending: 70 });
  assert.equal(chooseStat({ level: 'pro', view: viewOf(me), pool }), 'defending');
});

test('the bot only needs a view, history and pool: no hands anywhere', () => {
  // If a strategy secretly needed the opponent's hand it would crash on this frozen, minimal input
  const view = Object.freeze({ you: 'B', turn: 'B', round: 0, maxRounds: 10, myCard: mk(1, { shooting: 95 }), counts: Object.freeze({ you: 3, opponent: 3 }) });
  const pool = Object.freeze([mk(1), mk(2), mk(3), mk(4)]);
  for (const level of LEVELS) {
    const stat = chooseStat({ level, view, history: Object.freeze([]), pool, rng: () => 0.5 });
    assert.ok(STATS.includes(stat), `${level} returned ${stat}`);
  }
});

test('legend remembers: it beats a card it has seen, where pro would lose to it', () => {
  // A tie in round 1 returns both cards to the bottoms of their hands. With one card each, the
  // opponent's next top card is now exactly the card the legend already saw.
  const seenCard = mk(2, { pace: 95, defending: 40 });
  const myFirst = mk(1, { pace: 95, defending: 40 });           // tied in round 1
  const history = [{ round: 1, cards: { A: myFirst, B: seenCard }, winner: null }];

  const mine = mk(1, { pace: 90, defending: 60 });              // same card id as myFirst: it came back to my top
  const pool = [mine, seenCard];
  for (let i = 10; i < 70; i++) pool.push(mk(i, { pace: 70, defending: 80 }));  // pace looks better than defending in general
  const view = viewOf({ ...mine, id: 1 }, 'A', { you: 1, opponent: 1 });

  assert.equal(chooseStat({ level: 'pro', view, pool }), 'pace');            // pro plays the odds... and loses to 95
  assert.equal(chooseStat({ level: 'legend', view, history, pool }), 'defending'); // legend knows 60 beats 40
});

test('legend with no memory to use falls back to playing the odds, minus cards already seen', () => {
  const me = mk(1, { pace: 80, shooting: 80 });
  const pool = [me];
  for (let i = 2; i < 40; i++) pool.push(mk(i, { pace: 60, shooting: 60 }));
  // Everyone with pace above 80 has already been revealed, so a pace of 80 is safer than it looks
  const revealed = [mk(100, { pace: 95 }), mk(101, { pace: 95 })];
  pool.push(...revealed);
  const history = [{ round: 1, cards: { A: revealed[0], B: revealed[1] }, winner: 'A' }];
  const view = viewOf(me, 'A', { you: 6, opponent: 4 });
  const pro = chooseStat({ level: 'pro', view, pool });
  const legend = chooseStat({ level: 'legend', view, history, pool });
  assert.ok(STATS.includes(pro) && STATS.includes(legend));
  assert.equal(legend, 'pace'); // ties between pace and shooting broken by STATS order once the 95s are ruled out
});

test('bad input is rejected loudly', () => {
  assert.throws(() => chooseStat({ level: 'wizard', view: viewOf(mk(1)), pool: [] }), /Unknown bot level/);
  assert.throws(() => chooseStat({ level: 'pro', view: viewOf(null), pool: [] }), /no card/);
});
