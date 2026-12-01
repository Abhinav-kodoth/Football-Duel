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

// Start a game, then replace the random deal with a known one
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
  assert.equal(m.leave('p2'), null);
  m.createRoom('p2'); // free to start a new one
});

// ---- reconnection ----

test('a disconnect keeps the room and marks only that seat as away', () => {
  const { m, room } = setup([card(1, 90), card(2, 1)], [card(3, 10), card(4, 1)]);
  const info = m.disconnect('p2');
  assert.deepEqual(info, { removed: false, opponentId: 'p1' });
  assert.equal(m.rooms.size, 1);
  assert.deepEqual(room.connected, { A: true, B: false });
});

test('nobody can play while the opponent is away', () => {
  const { m } = setup([card(1, 90), card(2, 1)], [card(3, 10), card(4, 1)]);
  m.disconnect('p2');
  assert.throws(() => m.play('p1', 'pace'), /Opponent is disconnected/);
  m.reconnect('p2');
  assert.equal(m.play('p1', 'pace').result.winner, 'A'); // works again
});

test('reconnect returns the same room with the game state intact', () => {
  const { m, room } = setup([card(1, 90), card(2, 1)], [card(3, 10), card(4, 1)]);
  m.play('p1', 'pace');
  m.disconnect('p1');
  const back = m.reconnect('p1');
  assert.equal(back, room);
  assert.equal(back.state.round, 1);
  assert.equal(back.connected.A, true);
});

test('a stranger has nothing to reconnect to', () => {
  const m = newManager();
  assert.equal(m.reconnect('nobody'), null);
  assert.equal(m.disconnect('nobody'), null);
});

test('a finished game is removed immediately on disconnect', () => {
  const { m } = setup([card(1, 90)], [card(2, 10)]);
  m.play('p1', 'pace');
  assert.deepEqual(m.disconnect('p2'), { removed: true, opponentId: null });
  assert.equal(m.rooms.size, 0);
});

test('a waiting room survives its owner disconnecting (refresh while waiting)', () => {
  const m = newManager();
  const room = m.createRoom('p1');
  assert.deepEqual(m.disconnect('p1'), { removed: false, opponentId: null });
  assert.equal(m.reconnect('p1'), room);
});

test('resume info is personal and leaks no opponent cards or tokens', () => {
  const { m, room } = setup([card(1, 90), card(2, 1)], [card(3, 10), card(4, 1)]);
  const json = JSON.stringify(m.resumeFor(room, 'p1'));
  for (const secret of ['P3', 'P4', 'p2']) assert.ok(!json.includes(`"${secret}"`) && !json.includes(`:"${secret}`), `${secret} leaked`);
  assert.equal(m.resumeFor(room, 'p1').seat, 'A');
  assert.equal(m.resumeFor(room, 'p2').seat, 'B');
});

test('resume carries the last round result for the reveal screen', () => {
  const { m, room } = setup([card(1, 90), card(2, 1)], [card(3, 10), card(4, 1)]);
  assert.equal(m.resumeFor(room, 'p1').last, null);
  m.play('p1', 'pace');
  assert.equal(m.resumeFor(room, 'p2').last.result.round, 1);
});

test('resume for a waiting room has no view yet', () => {
  const m = newManager();
  const room = m.createRoom('p1');
  const r = m.resumeFor(room, 'p1');
  assert.equal(r.status, 'waiting');
  assert.equal(r.view, null);
});
