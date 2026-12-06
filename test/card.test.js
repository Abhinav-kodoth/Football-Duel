import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STAT_META, tierOf, initials, outcomeFor, opposite, describeRound, canPick, statLabel, botName,
} from '../public/js/card.js';
import { STATS } from '../src/game/logic.js';

test('the UI knows exactly the stats the game rules know, in a fixed order', () => {
  assert.deepEqual(STAT_META.map((s) => s.key), STATS);
});

test('rarity tiers', () => {
  assert.equal(tierOf(91), 'legend');
  assert.equal(tierOf(89), 'legend');
  assert.equal(tierOf(88), 'elite');
  assert.equal(tierOf(86), 'elite');
  assert.equal(tierOf(85), 'rare');
  assert.equal(tierOf(83), 'rare');
  assert.equal(tierOf(82), 'common');
  assert.equal(tierOf(79), 'common');
});

test('initials', () => {
  assert.equal(initials('Erling Haaland'), 'EH');
  assert.equal(initials('Rodri'), 'RO');
  assert.equal(initials('André-Franck Zambo Anguissa'), 'AA');
  assert.equal(initials('Trent Alexander-Arnold'), 'TA');
  assert.equal(initials(''), '?');
  assert.equal(initials(undefined), '?');
});

const result = { round: 3, stat: 'pace', winner: 'A', values: { A: 89, B: 72 } };

test('outcome is seen from each player\'s side', () => {
  assert.deepEqual(outcomeFor(result, 'A'), { kind: 'win', stat: 'pace', mine: 89, theirs: 72 });
  assert.deepEqual(outcomeFor(result, 'B'), { kind: 'lose', stat: 'pace', mine: 72, theirs: 89 });
  assert.equal(outcomeFor({ ...result, winner: null }, 'A').kind, 'tie');
});

test('opposite verdicts', () => {
  assert.equal(opposite('win'), 'lose');
  assert.equal(opposite('lose'), 'win');
  assert.equal(opposite('tie'), 'tie');
});

test('round description reads naturally for both players', () => {
  assert.equal(describeRound(result, 'A'), 'R3 · Pace 89 vs 72 → You win the card!');
  assert.equal(describeRound(result, 'B'), 'R3 · Pace 72 vs 89 → You lose the card');
  assert.equal(statLabel('nonsense'), 'nonsense');
});

const ready = { mode: 'turn', view: { turn: 'A', you: 'A' }, online: true, oppAway: false, busy: false };

test('stats are tappable only when it is my turn and everything is healthy', () => {
  assert.equal(canPick(ready), true);
  assert.equal(canPick({ ...ready, view: { turn: 'B', you: 'A' } }), false); // opponent's turn
  assert.equal(canPick({ ...ready, online: false }), false);                 // my connection is down
  assert.equal(canPick({ ...ready, oppAway: true }), false);                 // opponent is away
  assert.equal(canPick({ ...ready, busy: true }), false);                    // already tapped, waiting for result
  assert.equal(canPick({ ...ready, mode: 'reveal' }), false);                // looking at a result
  assert.equal(canPick({ ...ready, mode: 'over' }), false);
  assert.equal(canPick({ ...ready, view: null }), false);
});

test('bot names for the screen', () => {
  assert.equal(botName('rookie'), 'Rookie Bot');
  assert.equal(botName('pro'), 'Pro Bot');
  assert.equal(botName('legend'), 'Legend Bot');
  assert.equal(botName('mystery'), 'Bot');
});
