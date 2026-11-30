import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager, GameError, generateCode } from '../src/server/rooms.js';

const card = (id, pace) => ({
  id,
  name: `P${id}`,
  stats: { pace, shooting: 50, passing: 50, dribbling: 50, defending: 50, physical: 50 },
});
const deck = Array.from({ length: 20 }, (_, i) => card(i + 1, 50));

const newManager = () => new RoomManager({ cards: deck, perPlayer: 3, maxRounds: 10 });

// Start a game and replace the random deal with a known one
function setup(aHand, bHand) {
  const m = newManager();
  const created = m.createRoom('p1');
  const room = m.joinRoom(created.code.toLowerCase(), 'p2'); // codes are case-insensitive
  room.state = { hands: { A: aHand, B: bHand }, turn: 'A', round: 0, maxRounds: 10 };
  return { m, room };
}

test('room codes use 4 unambiguous characters', () => {
  for (let i = 0; i < 200; i++) assert.match(generateCode(), /^[A-HJ-NP-Z2-9]{4}$/);
});

test('create then join starts the game with equal hands', () => {
  const m = newManager();
  const created = m.createRoom('p1');
  assert.equal(created.status, 'waiting');
  const room = m.joinRoom(created.code, 'p2');
  assert.equal(room.status, 'playing');
  assert.equal(room.state.hands.A.length, 3);
  assert.equal(room.state.hands.B.length, 3);
});

test('join errors: unknown room, full room, already in a room', () => {
  const m = newManager();
  const { code } = m.createRoom('p1');
  assert.throws(() => m.joinRoom('ZZZZ', 'p2'), GameError);
  assert.throws(() => m.joinRoom(code, 'p1'), /already in a room/);
  m.joinRoom(code, 'p2');
  assert.throws(() => m.joinRoom(code, 'p3'), /full/);
});

test('only the player whose turn it is can play', () => {
  const { m } = setup([card(1, 90), card(2, 1)], [card(3, 10), card(4, 1)]);
  assert.throws(() => m.play('p2', 'pace'), /Not your turn/);
  const { result } = m.play('p1', 'pace');
  assert.equal(result.winner, 'A');
});

test('rejects unknown stats and strangers', () => {
  const { m } = setup([card(1, 90)], [card(2, 10)]);
  assert.throws(() => m.play('p1', 'swagger'), /Unknown stat/);
  assert.throws(() => m.play('nobody', 'pace'), /not in a room/);
});

test('finished game cannot be played further', () => {
  const { m, room } = setup([card(1, 90)], [card(2, 10)]);
  const { winner } = m.play('p1', 'pace');
  assert.equal(winner, 'A');
  assert.equal(room.status, 'finished');
  assert.throws(() => m.play('p1', 'pace'), /not in progress/);
});

test('leave removes the room and names the opponent to notify', () => {
  const { m } = setup([card(1, 1)], [card(2, 2)]);
  const left = m.leave('p1');
  assert.equal(left.opponentId, 'p2');
  assert.equal(m.rooms.size, 0);
  assert.equal(m.leave('p2'), null); // p2 is no longer in any room
  m.createRoom('p2'); // and is free to start a new one
});
