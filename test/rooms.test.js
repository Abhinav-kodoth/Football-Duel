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
  assert.deepEqual(info, { opponentId: 'p1' });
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

test('a finished room also waits for a returning player (they may want a rematch)', () => {
  const { m, room } = setup([card(1, 90)], [card(2, 10)]);
  m.play('p1', 'pace');
  assert.equal(room.status, 'finished');
  assert.deepEqual(m.disconnect('p2'), { opponentId: 'p1' });
  assert.equal(m.rooms.size, 1);
  assert.equal(m.reconnect('p2'), room);
});

test('a waiting room survives its owner disconnecting (refresh while waiting)', () => {
  const m = newManager();
  const room = m.createRoom('p1');
  assert.deepEqual(m.disconnect('p1'), { opponentId: null });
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

// ---- rematch ----

// A finished game: A holds the only card and wins the first round
function finishedGame() {
  const { m, room } = setup([card(1, 90)], [card(2, 10)]);
  m.play('p1', 'pace');
  return { m, room };
}

test('a rematch cannot be requested before the game is over', () => {
  const { m } = setup([card(1, 90), card(2, 1)], [card(3, 10), card(4, 1)]);
  assert.throws(() => m.requestRematch('p1'), /not over yet/);
  assert.throws(() => m.requestRematch('nobody'), /not in a room/);
});

test('one request is recorded, and the game starts only when both players ask', () => {
  const { m, room } = finishedGame();
  const first = m.requestRematch('p1');
  assert.equal(first.started, false);
  assert.equal(room.status, 'finished');
  assert.deepEqual(m.rematchFor(room, 'A'), { you: true, opponent: false });
  assert.deepEqual(m.rematchFor(room, 'B'), { you: false, opponent: true });

  const second = m.requestRematch('p2');
  assert.equal(second.started, true);
  assert.equal(room.status, 'playing');
});

test('asking twice does not start the game by itself', () => {
  const { m, room } = finishedGame();
  m.requestRematch('p1');
  assert.equal(m.requestRematch('p1').started, false);
  assert.equal(room.status, 'finished');
});

test('a rematch deals a fresh game and clears the old result', () => {
  const { m, room } = finishedGame();
  m.requestRematch('p1');
  m.requestRematch('p2');
  assert.equal(room.state.round, 0);
  assert.equal(room.state.hands.A.length, 3);
  assert.equal(room.state.hands.B.length, 3);
  assert.equal(room.last, null);
  assert.deepEqual(room.rematch, { A: false, B: false });
});

test('the player who starts alternates every game', () => {
  const { m, room } = finishedGame();
  assert.equal(room.games, 1); // game 1 was started by A
  m.requestRematch('p1'); m.requestRematch('p2');
  assert.equal(room.state.turn, 'B'); // game 2
  room.status = 'finished';
  m.requestRematch('p2'); m.requestRematch('p1');
  assert.equal(room.state.turn, 'A'); // game 3
});

test('the rematch can be played like any game', () => {
  const { m, room } = finishedGame();
  m.requestRematch('p1'); m.requestRematch('p2');
  room.state.hands = { A: [card(1, 10), card(5, 1)], B: [card(2, 90), card(6, 1)] };
  const { result } = m.play('p2', 'pace'); // B starts game 2
  assert.equal(result.winner, 'B');
});

test('resume tells a returning player who has asked for a rematch', () => {
  const { m, room } = finishedGame();
  m.requestRematch('p2');
  assert.deepEqual(m.resumeFor(room, 'p1').rematch, { you: false, opponent: true });
  assert.equal(m.resumeFor(room, 'p1').status, 'finished');
});

// ---- cleaning up idle rooms ----

function withClock(ttlMs = 1000) {
  const time = { now: 0 };
  const m = new RoomManager({ cards: deck, perPlayer: 3, maxRounds: 10, ttlMs, clock: () => time.now });
  return { m, time };
}

test('sweep removes only rooms idle for longer than the limit', () => {
  const { m, time } = withClock(1000);
  m.createRoom('old1');
  time.now = 900;
  m.createRoom('new1');
  time.now = 1500; // old room idle 1500 (stale), new room idle 600 (fine)
  const removed = m.sweep();
  assert.equal(removed.length, 1);
  assert.deepEqual(removed[0].players, ['old1']);
  assert.equal(m.rooms.size, 1);
  assert.equal(m.roomOf('old1'), null);
  assert.ok(m.roomOf('new1'));
});

test('swept players are free to start a new room', () => {
  const { m, time } = withClock(1000);
  m.createRoom('p1');
  time.now = 5000;
  m.sweep();
  m.createRoom('p1'); // would throw "already in a room" if the lookup table kept the old entry
  assert.equal(m.rooms.size, 1);
});

test('sweep returns both players of a stale game', () => {
  const { m, time } = withClock(1000);
  const created = m.createRoom('p1');
  m.joinRoom(created.code, 'p2');
  time.now = 5000;
  assert.deepEqual(m.sweep()[0].players.sort(), ['p1', 'p2']);
});

test('playing a round, rematching or reconnecting counts as activity', () => {
  const { m, time } = withClock(1000);
  const created = m.createRoom('p1');
  const room = m.joinRoom(created.code, 'p2');
  room.state = { hands: { A: [card(1, 90), card(2, 1)], B: [card(3, 10), card(4, 1)] }, turn: 'A', round: 0, maxRounds: 10 };

  time.now = 800;
  m.play('p1', 'pace');
  time.now = 1500; // 700 since the move: not stale
  assert.equal(m.sweep().length, 0);

  m.disconnect('p2');
  time.now = 2200;
  m.reconnect('p2'); // coming back refreshes the clock
  time.now = 3000;
  assert.equal(m.sweep().length, 0);

  time.now = 3300; // 1100 idle now
  assert.equal(m.sweep().length, 1);
});
