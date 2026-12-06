import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager, GameError, generateCode } from '../src/server/rooms.js';
import { isValidToken } from '../src/server/session.js';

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

// ---- the bot ----


// a deck with real variety, so the bot's choices mean something
const variedDeck = Array.from({ length: 40 }, (_, i) => ({
  id: i + 1, name: `V${i + 1}`,
  stats: { pace: 20 + ((i * 7) % 70), shooting: 20 + ((i * 11) % 70), passing: 20 + ((i * 13) % 70),
           dribbling: 20 + ((i * 17) % 70), defending: 20 + ((i * 19) % 70), physical: 20 + ((i * 23) % 70) },
}));
const botManager = (extra = {}) => new RoomManager({ cards: variedDeck, perPlayer: 3, maxRounds: 10, ...extra });

test('a bot room starts immediately: human is seat A, the bot is seat B', () => {
  const m = botManager();
  const room = m.createBotRoom('human', 'pro');
  assert.equal(room.status, 'playing');
  assert.equal(room.players.A, 'human');
  assert.equal(room.bot.seat, 'B');
  assert.equal(room.bot.level, 'pro');
  assert.deepEqual(room.connected, { A: true, B: true });
  assert.equal(room.state.hands.A.length, 3);
  assert.equal(room.state.hands.B.length, 3);
});

test('the bot has no player entry and its id can never pass as a session token', () => {
  const m = botManager();
  const room = m.createBotRoom('human');
  assert.equal(m.playerRoom.has(room.bot.id), false);
  assert.equal(isValidToken(room.bot.id), false);
  assert.equal(room.bot.level, 'pro'); // default difficulty
});

test('bot room errors: unknown difficulty, and no room-hopping', () => {
  const m = botManager();
  assert.throws(() => m.createBotRoom('human', 'god'), /Unknown difficulty/);
  assert.equal(m.rooms.size, 0);                     // nothing half-created
  m.createBotRoom('human');
  assert.throws(() => m.createBotRoom('human'), /already in a room/);
});

test('a stranger cannot join a bot room, even with the code', () => {
  const m = botManager();
  const room = m.createBotRoom('human');
  assert.throws(() => m.joinRoom(room.code, 'stranger'), /full/);
});

test('the page is told it is a bot game, and the bot\'s cards never appear in the human\'s view', () => {
  const m = botManager();
  const room = m.createBotRoom('human', 'legend');
  const view = m.viewFor(room, 'A');
  assert.equal(view.vsBot, 'legend');
  const json = JSON.stringify([view, m.resumeFor(room, 'human')]);
  for (const c of room.state.hands.B) assert.ok(!json.includes(`"${c.name}"`), `bot card ${c.name} leaked`);
  assert.equal(m.viewFor(setup([card(1, 1)], [card(2, 2)]).room, 'A').vsBot, null); // a person-vs-person room says null
});

test('botShouldMove: only on the bot\'s turn, after the human is ready, while the human is present', () => {
  const m = botManager();
  const room = m.createBotRoom('human');
  assert.equal(m.botShouldMove(room), false);              // human's turn (A starts game 1)
  room.state.turn = 'B';
  assert.equal(m.botShouldMove(room), true);
  room.awaitingReady = true;
  assert.equal(m.botShouldMove(room), false);              // human has not read the last result
  room.awaitingReady = false;
  m.disconnect('human');
  assert.equal(m.botShouldMove(room), false);              // human is away: game is paused
  m.reconnect('human');
  assert.equal(m.botShouldMove(room), true);
  room.status = 'finished';
  assert.equal(m.botShouldMove(room), false);
});

test('botMove plays a legal round as seat B, records it, and then waits for the human', () => {
  const m = botManager();
  const room = m.createBotRoom('human', 'pro');
  room.state.turn = 'B';
  const move = m.botMove(room.code);
  assert.equal(move.result.attacker, 'B');
  assert.equal(room.state.round, 1);
  assert.equal(room.history.length, 1);
  assert.equal(room.awaitingReady, true);
  assert.equal(m.botMove(room.code), null);                // nothing more until the human presses Continue
});

test('botMove does nothing when it is not the bot\'s move', () => {
  const m = botManager();
  const room = m.createBotRoom('human');
  assert.equal(m.botMove(room.code), null);                // human's turn
  assert.equal(m.botMove('NOPE'), null);                   // no such room
  const pvp = setup([card(1, 5)], [card(2, 6)]);
  assert.equal(pvp.m.botMove(pvp.room.code), null);        // person-vs-person rooms have no bot
});

test('the bot really plays its best stat (pro: judged against the whole pool)', () => {
  const m = botManager();
  const room = m.createBotRoom('human', 'pro');
  room.state.turn = 'B';
  // a card that is extreme in exactly one stat
  room.state.hands.B[0] = { id: 999, name: 'Specialist', stats: { pace: 10, shooting: 10, passing: 10, dribbling: 99, defending: 10, physical: 10 } };
  assert.equal(m.botMove(room.code).result.stat, 'dribbling');
});

test('a human move in a bot room means "you have a result to read"; ready() clears it', () => {
  const m = botManager();
  const room = m.createBotRoom('human');
  assert.equal(room.awaitingReady, false);
  m.play('human', 'pace');
  assert.equal(room.awaitingReady, true);
  assert.equal(m.ready('human'), room);
  assert.equal(room.awaitingReady, false);
  assert.equal(m.ready('nobody'), null);
  const pvp = setup([card(1, 5)], [card(2, 6)]);
  assert.equal(pvp.m.ready('p1'), null);                   // no-op for person-vs-person rooms
  assert.equal(pvp.room.awaitingReady, false);
});

test('nobody is notified about a bot: it has no connection', () => {
  const m = botManager();
  const room = m.createBotRoom('human');
  assert.equal(m.opponentOf(room, 'human'), null);
  assert.deepEqual(m.disconnect('human'), { opponentId: null });
  m.reconnect('human');
  assert.deepEqual(m.leave('human'), { code: room.code, opponentId: null });
  assert.equal(m.rooms.size, 0);
});

test('a rematch against the bot starts at once, and the bot opens game 2', () => {
  const m = botManager({ maxRounds: 1 });
  const room = m.createBotRoom('human');
  m.play('human', 'pace');
  assert.equal(room.status, 'finished');
  const { started } = m.requestRematch('human');          // one request is enough: the bot always agrees
  assert.equal(started, true);
  assert.equal(room.state.turn, 'B');                      // the starter alternates
  assert.equal(room.history.length, 0);
  assert.equal(room.awaitingReady, false);
  assert.equal(m.botShouldMove(room), true);               // so the bot is due to move
});

test('idle cleanup of a bot room only reports the human', () => {
  const time = { now: 0 };
  const m = botManager({ ttlMs: 1000, clock: () => time.now });
  m.createBotRoom('human');
  time.now = 5000;
  assert.deepEqual(m.sweep().map((r) => r.players), [['human']]);
  assert.equal(m.rooms.size, 0);
});

// ---- round history (also what lets a refresh keep your log) ----

test('history collects every round, is included when resuming, and resets for a new game', () => {
  const { m, room } = setup([card(1, 90), card(2, 80), card(3, 70)], [card(4, 10), card(5, 20), card(6, 30)]);
  m.play('p1', 'pace');
  m.play('p1', 'pace');
  assert.equal(room.history.length, 2);
  assert.deepEqual(room.history.map((r) => r.round), [1, 2]);
  assert.equal(m.resumeFor(room, 'p2').history.length, 2);
  m.play('p1', 'pace');
  assert.equal(room.status, 'finished');
  m.requestRematch('p1'); m.requestRematch('p2');
  assert.deepEqual(room.history, []);
});
