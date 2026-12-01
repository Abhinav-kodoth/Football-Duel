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
async function setup({ graceMs = 150 } = {}) {
  const server = createServer({ cards: deck, perPlayer: 3, maxRounds: 10, graceMs });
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
  return { ...server, client, ask, startedGame, cleanup };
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
