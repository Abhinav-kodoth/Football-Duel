import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, playRound, getWinner } from '../src/game/logic.js';
import { sampleCards } from '../src/game/sampleCards.js';

const card = (id, pace) => ({
  id,
  name: `P${id}`,
  stats: { pace, shooting: 50, passing: 50, dribbling: 50, defending: 50, physical: 50 },
});

const fixedState = (a, b, extra = {}) => ({
  hands: { A: a, B: b },
  turn: 'A',
  round: 0,
  maxRounds: 10,
  ...extra,
});

test('deals equal hands with no duplicates', () => {
  const g = createGame(sampleCards, 4);
  assert.equal(g.hands.A.length, 4);
  assert.equal(g.hands.B.length, 4);
  const ids = [...g.hands.A, ...g.hands.B].map((c) => c.id);
  assert.equal(new Set(ids).size, 8);
});

test('new game starts at round 0 with maxRounds 10', () => {
  const g = createGame(sampleCards, 4);
  assert.equal(g.round, 0);
  assert.equal(g.maxRounds, 10);
  assert.equal(g.turn, 'A');
});

test('throws if not enough cards', () => {
  assert.throws(() => createGame(sampleCards, 5));
});

test('attacker wins: takes the card and keeps the turn', () => {
  const s = fixedState([card(1, 90), card(2, 10)], [card(3, 50), card(4, 10)]);
  const { state, result } = playRound(s, 'pace');
  assert.equal(result.winner, 'A');
  assert.equal(state.hands.A.length, 3);
  assert.equal(state.hands.B.length, 1);
  assert.equal(state.turn, 'A');
  assert.equal(state.round, 1);
});

test('defender wins: takes the card and gets the turn', () => {
  const s = fixedState([card(1, 20), card(2, 10)], [card(3, 80), card(4, 10)]);
  const { state, result } = playRound(s, 'pace');
  assert.equal(result.winner, 'B');
  assert.equal(state.hands.B.length, 3);
  assert.equal(state.hands.A.length, 1);
  assert.equal(state.turn, 'B');
});

test('tie: nobody gains cards, turn passes', () => {
  const s = fixedState([card(1, 70), card(2, 10)], [card(3, 70), card(4, 10)]);
  const { state, result } = playRound(s, 'pace');
  assert.equal(result.winner, null);
  assert.equal(state.hands.A.length, 2);
  assert.equal(state.hands.B.length, 2);
  assert.equal(state.turn, 'B');
});

test('does not mutate the original state', () => {
  const s = fixedState([card(1, 90)], [card(2, 10)]);
  playRound(s, 'pace');
  assert.equal(s.hands.A.length, 1);
  assert.equal(s.hands.B.length, 1);
  assert.equal(s.round, 0);
});

test('playRound keeps maxRounds in the new state', () => {
  const s = fixedState([card(1, 90), card(2, 10)], [card(3, 50), card(4, 10)]);
  const { state } = playRound(s, 'pace');
  assert.equal(state.maxRounds, 10);
});

test('game ends when a player runs out of cards', () => {
  const s = fixedState([card(1, 90)], [card(2, 10)]);
  const { state } = playRound(s, 'pace');
  assert.equal(getWinner(state), 'A');
  assert.throws(() => playRound(state, 'pace'));
});

test('rejects invalid stat', () => {
  assert.throws(() => playRound(fixedState([card(1, 1)], [card(2, 2)]), 'swagger'));
});

test('game is still running before maxRounds', () => {
  const s = fixedState([card(1, 1), card(2, 2)], [card(3, 3), card(4, 4)], { round: 9 });
  assert.equal(getWinner(s), null);
});

test('after maxRounds, more cards wins; equal is a draw', () => {
  const s = { hands: { A: [card(1, 1), card(2, 2)], B: [card(3, 3)] }, turn: 'A', round: 10, maxRounds: 10 };
  assert.equal(getWinner(s), 'A');

  const t = { ...s, hands: { A: [card(1, 1)], B: [card(3, 3)] } };
  assert.equal(getWinner(t), 'draw');

  const u = { ...s, hands: { A: [card(1, 1)], B: [card(3, 3), card(4, 4)] } };
  assert.equal(getWinner(u), 'B');
});

test('cannot play a round after maxRounds is reached', () => {
  const s = fixedState([card(1, 90), card(2, 5)], [card(3, 10), card(4, 5)], { round: 10 });
  assert.throws(() => playRound(s, 'pace'));
});

test('a full game always terminates within maxRounds', () => {
  let state = createGame(sampleCards, 4);
  let guard = 0;
  while (!getWinner(state) && guard++ < 100) {
    state = playRound(state, 'pace').state;
  }
  assert.ok(state.round <= 10);
  assert.notEqual(getWinner(state), null);
});