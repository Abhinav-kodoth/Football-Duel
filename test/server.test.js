import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { io as connect } from 'socket.io-client';
import { createServer } from '../src/server/app.js';

const card = (id, pace) => ({
  id,
  name: `Secret-${id}`,
  stats: { pace, shooting: 50, passing: 50, dribbling: 50, defending: 50, physical: 50 },
});
const deck = Array.from({ length: 20 }, (_, i) => card(i + 1, 10 + i * 4));

// Real server on a random free port. graceMs is short so expiry tests are fast.
async function setup({ graceMs = 150, ...extra } = {}) {
  const server = createServer({ cards: deck, perPlayer: 3, maxRounds: 10, graceMs, ...extra });
  await new Promise((resolve) => server.httpServer.listen(0, resolve));
  const url = `http://localhost:${server.httpServer.address().port}`;
  const clients = [];

  // Connects, waits for the server's 'session' and 'resume' messages,
  // and stores them on the socket: socket.token, socket.resume
  const client = async (token) => {
    const socket = connect(url, { forceNew: true, auth: token ? { token } : {} });
    const session = once(socket, 'session');
    const resume = once(socket, 'resume');
    await once(socket, 'connect');
    socket.token = (await session)[0].token;
    socket.resume = (await resume)[0];
    clients.push(socket);
    return socket;
  };
  const ask = (socket, event, payload) =>
    new Promise((resolve) => socket.emit(event, payload, resolve));

  // Two players in a started game
  const startedGame = async () => {
    const a = await client();
    const b = await client();
    const { code } = await ask(a, 'create_room');
    const startedA = once(a, 'game_started');
    await ask(b, 'join_room', { code });
    const [viewA] = await startedA;
    return { a, b, code, viewA };
  };

  const cleanup = async () => {
    clients.forEach((c) => c.disconnect());
    await server.close();
  };
  return { ...server, url, client, ask, startedGame, cleanup };
}

test('two players can create, join and both get a personal view', async () => {
  const s = await setup();
  try {
    const a = await s.client();
    const b = await s.client();

    const created = await s.ask(a, 'create_room');
    assert.equal(created.ok, true);
    assert.equal(created.seat, 'A');
    assert.match(created.code, /^[A-Z2-9]{4}$/);

    const startedA = once(a, 'game_started');
    const startedB = once(b, 'game_started');
    const joined = await s.ask(b, 'join_room', { code: created.code });
    assert.equal(joined.seat, 'B');

    const [[viewA], [viewB]] = await Promise.all([startedA, startedB]);
    assert.equal(viewA.you, 'A');
    assert.equal(viewB.you, 'B');
    assert.deepEqual(viewA.counts, { you: 3, opponent: 3 });

    // No opponent card data on the wire
    const room = s.rooms.rooms.get(created.code);
    for (const c of room.state.hands.B) assert.ok(!JSON.stringify(viewA).includes(`"${c.name}"`), 'A saw a B card');
    for (const c of room.state.hands.A) assert.ok(!JSON.stringify(viewB).includes(`"${c.name}"`), 'B saw an A card');
  } finally {
    await s.cleanup();
  }
});

test('a round reveals both cards to both players, and turn order is enforced', async () => {
  const s = await setup();
  try {
    const { a, b } = await s.startedGame();

    const early = await s.ask(b, 'play_stat', { stat: 'pace' });
    assert.deepEqual(early, { ok: false, error: 'Not your turn' });

    const gotA = once(a, 'round_result');
    const gotB = once(b, 'round_result');
    assert.equal((await s.ask(a, 'play_stat', { stat: 'pace' })).ok, true);

    const [[ra], [rb]] = await Promise.all([gotA, gotB]);
    assert.equal(ra.result.round, 1);
    assert.ok(ra.result.cards.A && ra.result.cards.B, 'both cards revealed');
    assert.deepEqual(ra.result, rb.result);
    assert.equal(ra.view.you, 'A');
    assert.equal(rb.view.you, 'B');
  } finally {
    await s.cleanup();
  }
});

test('bad input is rejected with an error, not a crash', async () => {
  const s = await setup();
  try {
    const a = await s.client();
    assert.equal((await s.ask(a, 'join_room', { code: 'ZZZZ' })).error, 'Room not found');
    assert.equal((await s.ask(a, 'join_room', undefined)).ok, false);
    assert.equal((await s.ask(a, 'play_stat', { stat: 'pace' })).error, 'You are not in a room');
  } finally {
    await s.cleanup();
  }
});

// ---- identity & reconnection ----

test('the server issues a token, and a returning token is recognised', async () => {
  const s = await setup();
  try {
    const a = await s.client();
    assert.match(a.token, /^[0-9a-f-]{36}$/);
    assert.equal(a.resume, null); // fresh player: no room to resume

    const again = await s.client(a.token);
    assert.equal(again.token, a.token); // same identity on a second connection
  } finally {
    await s.cleanup();
  }
});

test('an invalid token is replaced, never trusted', async () => {
  const s = await setup();
  try {
    const a = await s.client('not-a-real-token');
    assert.notEqual(a.token, 'not-a-real-token');
    assert.match(a.token, /^[0-9a-f-]{36}$/);
  } finally {
    await s.cleanup();
  }
});

test('a player who drops and returns in time resumes the same game', async () => {
  const s = await setup();
  try {
    const { a, b, viewA } = await s.startedGame();
    const aToken = a.token;

    const away = once(b, 'opponent_status');
    a.disconnect();
    assert.deepEqual((await away)[0], { connected: false, graceMs: 150 });

    const back = once(b, 'opponent_status');
    const a2 = await s.client(aToken); // new socket, same token
    assert.deepEqual((await back)[0], { connected: true });

    assert.equal(a2.resume.status, 'playing');
    assert.equal(a2.resume.seat, 'A');
    assert.equal(a2.resume.opponentConnected, true);
    assert.equal(a2.resume.view.myCard.id, viewA.myCard.id); // same card as before

    // and the game carries on
    const got = once(b, 'round_result');
    assert.equal((await s.ask(a2, 'play_stat', { stat: 'pace' })).ok, true);
    await got;
  } finally {
    await s.cleanup();
  }
});

test('the resume message never contains the opponent\'s token or cards', async () => {
  const s = await setup();
  try {
    const { a, b, code } = await s.startedGame();
    a.disconnect();
    const a2 = await s.client(a.token);
    const json = JSON.stringify(a2.resume);
    assert.ok(!json.includes(b.token), "opponent's token leaked");
    const room = s.rooms.rooms.get(code);
    for (const c of room.state.hands.B) assert.ok(!json.includes(`"${c.name}"`), 'opponent card leaked');
  } finally {
    await s.cleanup();
  }
});

test('nobody can play while the opponent is away', async () => {
  const s = await setup({ graceMs: 2000 });
  try {
    const { a, b } = await s.startedGame();
    const away = once(a, 'opponent_status');
    b.disconnect();
    await away;
    assert.deepEqual(await s.ask(a, 'play_stat', { stat: 'pace' }), { ok: false, error: 'Opponent is disconnected' });
  } finally {
    await s.cleanup();
  }
});

test('if the grace period runs out, the opponent is told and the room is deleted', async () => {
  const s = await setup({ graceMs: 100 });
  try {
    const { a, b } = await s.startedGame();
    const left = once(b, 'opponent_left');
    a.disconnect();
    await left;
    assert.equal(s.rooms.rooms.size, 0);

    // The returning player finds nothing to resume
    const a2 = await s.client(a.token);
    assert.equal(a2.resume, null);
  } finally {
    await s.cleanup();
  }
});

test('a second tab with the same token does not count as leaving', async () => {
  const s = await setup({ graceMs: 100 });
  try {
    const { a, b } = await s.startedGame();
    const a2 = await s.client(a.token); // same player, second connection
    let notified = false;
    b.on('opponent_status', () => { notified = true; });
    a.disconnect();
    await sleep(300); // longer than the grace period
    assert.equal(notified, false);
    assert.equal(s.rooms.rooms.size, 1);
    assert.ok(a2.connected);
  } finally {
    await s.cleanup();
  }
});

test('a creator who refreshes while waiting keeps their room', async () => {
  const s = await setup({ graceMs: 2000 });
  try {
    const a = await s.client();
    const { code } = await s.ask(a, 'create_room');
    a.disconnect();
    await sleep(50);
    const a2 = await s.client(a.token);
    assert.equal(a2.resume.code, code);
    assert.equal(a2.resume.status, 'waiting');
  } finally {
    await s.cleanup();
  }
});

test('leaving a room is immediate and frees the player to start a new one', async () => {
  const s = await setup({ graceMs: 5000 });
  try {
    const { a, b } = await s.startedGame();
    const left = once(b, 'opponent_left');
    assert.equal((await s.ask(a, 'leave_room')).ok, true);
    await left;
    assert.equal(s.rooms.rooms.size, 0);
    assert.equal((await s.ask(a, 'create_room')).ok, true);
  } finally {
    await s.cleanup();
  }
});

// ---- share link / QR ----

test('GET /qr/<code>.svg returns an SVG for a valid room code, in any letter case', async () => {
  const s = await setup();
  try {
    const res = await fetch(`${s.url}/qr/K7QF.svg`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /image\/svg\+xml/);
    const svg = await res.text();
    assert.match(svg, /^<svg /);

    const lower = await fetch(`${s.url}/qr/k7qf.svg`);
    assert.equal(await lower.text(), svg);
  } finally {
    await s.cleanup();
  }
});

test('GET /qr rejects anything that is not a room code', async () => {
  const s = await setup();
  try {
    for (const bad of ['ABC', 'ABCDE', 'AB0D', 'hello']) {
      const res = await fetch(`${s.url}/qr/${bad}.svg`);
      assert.equal(res.status, 400, `${bad} should be rejected`);
    }
  } finally {
    await s.cleanup();
  }
});

test('the QR address follows PUBLIC_URL when it is configured', async () => {
  const plain = await setup();
  const configured = await setup({ publicUrl: 'https://duel.example.com' });
  try {
    const a = await (await fetch(`${plain.url}/qr/K7QF.svg`)).text();
    const b = await (await fetch(`${configured.url}/qr/K7QF.svg`)).text();
    assert.notEqual(a, b); // different address inside the code, so a different picture
  } finally {
    await plain.cleanup();
    await configured.cleanup();
  }
});

// ---- rematch ----

// A started game that ends after ONE round (maxRounds: 1), then returns both players
async function finishedGame(s) {
  const { a, b, code } = await s.startedGame();
  const gotA = once(a, 'round_result');
  const gotB = once(b, 'round_result');
  assert.equal((await s.ask(a, 'play_stat', { stat: 'pace' })).ok, true);
  const [[ra]] = await Promise.all([gotA, gotB]);
  assert.notEqual(ra.winner, null, 'game should be over after one round');
  return { a, b, code };
}

test('a rematch cannot be requested while the game is still running', async () => {
  const s = await setup();
  try {
    const { a } = await s.startedGame();
    assert.deepEqual(await s.ask(a, 'request_rematch'), { ok: false, error: 'The game is not over yet' });
  } finally {
    await s.cleanup();
  }
});

test('both players must ask: each sees the other\'s request, then a fresh game starts', async () => {
  const s = await setup({ maxRounds: 1 });
  try {
    const { a, b } = await finishedGame(s);

    const statusA = once(a, 'rematch_status');
    const statusB = once(b, 'rematch_status');
    assert.equal((await s.ask(a, 'request_rematch')).ok, true);
    assert.deepEqual((await statusA)[0], { you: true, opponent: false });
    assert.deepEqual((await statusB)[0], { you: false, opponent: true });

    const startA = once(a, 'game_started');
    const startB = once(b, 'game_started');
    assert.equal((await s.ask(b, 'request_rematch')).ok, true);
    const [[viewA], [viewB]] = await Promise.all([startA, startB]);

    assert.equal(viewA.round, 0);
    assert.deepEqual(viewA.counts, { you: 3, opponent: 3 });
    assert.equal(viewA.turn, 'B');            // the starter alternates: B goes first in game 2
    assert.equal(viewB.turn, 'B');
    assert.equal(viewA.you, 'A');
    assert.equal(viewB.you, 'B');
  } finally {
    await s.cleanup();
  }
});

test('the rematch is a real, playable game', async () => {
  const s = await setup({ maxRounds: 1 });
  try {
    const { a, b } = await finishedGame(s);
    const startB = once(b, 'game_started');
    await s.ask(a, 'request_rematch');
    await s.ask(b, 'request_rematch');
    await startB;

    // B starts game 2, so A is refused and B is accepted
    assert.deepEqual(await s.ask(a, 'play_stat', { stat: 'pace' }), { ok: false, error: 'Not your turn' });
    const got = once(a, 'round_result');
    assert.equal((await s.ask(b, 'play_stat', { stat: 'pace' })).ok, true);
    assert.equal((await got)[0].result.round, 1);
  } finally {
    await s.cleanup();
  }
});

test('no rematch with an opponent who has left', async () => {
  const s = await setup({ maxRounds: 1 });
  try {
    const { a, b } = await finishedGame(s);
    const left = once(b, 'opponent_left');
    await s.ask(a, 'leave_room');
    await left;
    assert.deepEqual(await s.ask(b, 'request_rematch'), { ok: false, error: 'You are not in a room' });
  } finally {
    await s.cleanup();
  }
});

test('refreshing on the final screen keeps the result and the rematch request', async () => {
  const s = await setup({ maxRounds: 1, graceMs: 2000 });
  try {
    const { a, b } = await finishedGame(s);
    await s.ask(b, 'request_rematch');

    a.disconnect();
    await sleep(50);
    const a2 = await s.client(a.token);
    assert.equal(a2.resume.status, 'finished');
    assert.notEqual(a2.resume.last.winner, null);
    assert.deepEqual(a2.resume.rematch, { you: false, opponent: true });
  } finally {
    await s.cleanup();
  }
});

// ---- idle room cleanup ----

test('an abandoned room is deleted and its players are told', async () => {
  const s = await setup({ roomTtlMs: 80, sweepMs: 25 });
  try {
    const a = await s.client();
    await s.ask(a, 'create_room');
    const expired = once(a, 'room_expired');
    await expired;
    assert.equal(s.rooms.rooms.size, 0);
    assert.equal((await s.ask(a, 'create_room')).ok, true); // free to start again
  } finally {
    await s.cleanup();
  }
});

test('an active game is not swept while players keep playing', async () => {
  const s = await setup({ roomTtlMs: 300, sweepMs: 25, maxRounds: 100 });
  try {
    const { a, b } = await s.startedGame();
    let expired = false;
    a.on('room_expired', () => { expired = true; });
    for (let i = 0; i < 5; i++) {
      await sleep(120);                       // total 600ms, longer than the 300ms limit...
      const turn = s.rooms.rooms.values().next().value.state.turn;
      await s.ask(turn === 'A' ? a : b, 'play_stat', { stat: 'pace' }); // ...but every move resets the clock
    }
    assert.equal(expired, false);
    assert.equal(s.rooms.rooms.size, 1);
  } finally {
    await s.cleanup();
  }
});

// ---- playing against the bot ----

// Human starts a solo game. botThinkMs is short so tests stay fast.
async function botGame(s, level = 'pro') {
  const a = await s.client();
  const started = once(a, 'game_started');
  const res = await s.ask(a, 'create_bot_room', { level });
  const [view] = await started;
  return { a, res, view, room: s.rooms.rooms.get(res.code) };
}

// make the human's top card certain to beat the bot's (so the human keeps the turn)
const rigHumanWin = (room) => {
  room.state.hands.A[0] = { id: 9000 + room.state.round, name: 'Rigged-high', stats: { pace: 99, shooting: 99, passing: 99, dribbling: 99, defending: 99, physical: 99 } };
  room.state.hands.B[0] = { id: 9500 + room.state.round, name: 'Rigged-low', stats: { pace: 1, shooting: 1, passing: 1, dribbling: 1, defending: 1, physical: 1 } };
};

test('a solo game starts at once, tells the page it is a bot game, and hides the bot\'s cards', async () => {
  const s = await setup({ botThinkMs: [30, 30] });
  try {
    const { res, view, room } = await botGame(s, 'legend');
    assert.equal(res.ok, true);
    assert.equal(res.seat, 'A');
    assert.equal(res.level, 'legend');
    assert.match(res.code, /^[A-Z2-9]{4}$/);
    assert.equal(view.vsBot, 'legend');
    assert.equal(view.turn, 'A');
    assert.deepEqual(view.counts, { you: 3, opponent: 3 });
    for (const c of room.state.hands.B) assert.ok(!JSON.stringify(view).includes(`"${c.name}"`), 'bot card leaked');
  } finally {
    await s.cleanup();
  }
});

test('bad difficulty is refused, and a stranger cannot join a solo room', async () => {
  const s = await setup();
  try {
    const a = await s.client();
    assert.deepEqual(await s.ask(a, 'create_bot_room', { level: 'god' }), { ok: false, error: 'Unknown difficulty' });
    assert.equal(s.rooms.rooms.size, 0);

    const { res } = await botGame(s);
    const stranger = await s.client();
    assert.deepEqual(await s.ask(stranger, 'join_room', { code: res.code }), { ok: false, error: 'Room is full' });
  } finally {
    await s.cleanup();
  }
});

test('the bot waits until the human presses Continue, then attacks after its thinking pause', async () => {
  const s = await setup({ botThinkMs: [30, 30], maxRounds: 100 });
  try {
    const { a, room } = await botGame(s);
    rigHumanWin(room);
    const first = once(a, 'round_result');
    assert.equal((await s.ask(a, 'play_stat', { stat: 'pace' })).ok, true);
    await first;                                            // human has a result on screen

    room.state.turn = 'B';                                  // pretend the bot now holds the turn
    let moved = false;
    a.on('round_result', () => { moved = true; });
    await sleep(200);
    assert.equal(moved, false, 'the bot must not play before the human has read the result');

    const botRound = once(a, 'round_result');
    assert.equal((await s.ask(a, 'ready')).ok, true);       // human pressed Continue
    const [payload] = await botRound;
    assert.equal(payload.result.attacker, 'B');
    assert.equal(payload.result.round, 2);
    assert.equal(payload.view.you, 'A');
    assert.equal(room.awaitingReady, true);                 // and it waits again for the next Continue
  } finally {
    await s.cleanup();
  }
});

test('the bot never plays out of turn', async () => {
  const s = await setup({ botThinkMs: [20, 20], maxRounds: 100 });
  try {
    const { a, room } = await botGame(s);
    rigHumanWin(room);                                      // human wins and keeps the turn
    await s.ask(a, 'play_stat', { stat: 'pace' });
    let extra = 0;
    a.on('round_result', () => { extra++; });
    await s.ask(a, 'ready');
    await sleep(200);
    assert.equal(extra, 0);
    assert.equal(room.state.round, 1);
  } finally {
    await s.cleanup();
  }
});

test('the game pauses while the human is away, and the bot carries on when they return', async () => {
  const s = await setup({ botThinkMs: [150, 150], maxRounds: 100, graceMs: 3000 });
  try {
    const { a, room } = await botGame(s);
    const token = a.token;
    rigHumanWin(room);
    await s.ask(a, 'play_stat', { stat: 'pace' });
    room.state.turn = 'B';
    await s.ask(a, 'ready');                                // the bot starts "thinking"...
    a.disconnect();                                         // ...and the human drops before it finishes
    await sleep(350);
    assert.equal(room.state.round, 1, 'the bot must not move while the human is away');

    const a2 = await s.client(token);                       // same token: the human is back
    assert.equal(a2.resume.status, 'playing');
    const botRound = once(a2, 'round_result');
    const [payload] = await botRound;
    assert.equal(payload.result.attacker, 'B');
  } finally {
    await s.cleanup();
  }
});

test('leaving cancels a bot move that was about to happen', async () => {
  const s = await setup({ botThinkMs: [150, 150], maxRounds: 100 });
  try {
    const { a, room } = await botGame(s);
    rigHumanWin(room);
    await s.ask(a, 'play_stat', { stat: 'pace' });
    room.state.turn = 'B';
    await s.ask(a, 'ready');                                // bot is thinking
    assert.equal((await s.ask(a, 'leave_room')).ok, true);
    let moved = false;
    a.on('round_result', () => { moved = true; });
    await sleep(350);
    assert.equal(moved, false);
    assert.equal(s.rooms.rooms.size, 0);
  } finally {
    await s.cleanup();
  }
});

test('Play again against the bot starts at once, and the bot opens the second game', async () => {
  const s = await setup({ botThinkMs: [30, 30], maxRounds: 1 });
  try {
    const { a } = await botGame(s);
    const over = once(a, 'round_result');
    await s.ask(a, 'play_stat', { stat: 'pace' });
    assert.notEqual((await over)[0].winner, null);

    const second = once(a, 'game_started');
    assert.equal((await s.ask(a, 'request_rematch')).ok, true);    // ONE request: the bot always agrees
    const [view] = await second;
    assert.equal(view.round, 0);
    assert.equal(view.turn, 'B');                                   // starter alternates
    assert.equal(view.vsBot, 'pro');

    const botOpens = once(a, 'round_result');
    const [payload] = await botOpens;                               // no click needed: the bot moves by itself
    assert.equal(payload.result.attacker, 'B');
  } finally {
    await s.cleanup();
  }
});

test('refreshing a solo game keeps the whole round log and the bot label', async () => {
  const s = await setup({ botThinkMs: [30, 30], maxRounds: 100, graceMs: 3000 });
  try {
    const { a, room } = await botGame(s);
    const token = a.token;
    for (let i = 0; i < 3; i++) {
      rigHumanWin(room);
      await s.ask(a, 'play_stat', { stat: 'pace' });
      await s.ask(a, 'ready');
    }
    a.disconnect();
    await sleep(50);
    const a2 = await s.client(token);
    assert.equal(a2.resume.history.length, 3);
    assert.deepEqual(a2.resume.history.map((r) => r.round), [1, 2, 3]);
    assert.equal(a2.resume.view.vsBot, 'pro');
    assert.equal(a2.resume.opponentConnected, true);
  } finally {
    await s.cleanup();
  }
});
