import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { io as connect } from 'socket.io-client';
import { createServer } from '../src/server/app.js';

const card = (id, pace) => ({
  id,
  name: `Secret-${id}`,
  stats: { pace, shooting: 50, passing: 50, dribbling: 50, defending: 50, physical: 50 },
});
const deck = Array.from({ length: 20 }, (_, i) => card(i + 1, 10 + i * 4));

// Starts a real server on a random free port and returns helpers + cleanup
async function setup() {
  const server = createServer({ cards: deck, perPlayer: 3, maxRounds: 10 });
  await new Promise((resolve) => server.httpServer.listen(0, resolve));
  const url = `http://localhost:${server.httpServer.address().port}`;
  const clients = [];

  const client = async () => {
    const socket = connect(url, { forceNew: true });
    await once(socket, 'connect');
    clients.push(socket);
    return socket;
  };
  const ask = (socket, event, payload) =>
    new Promise((resolve) => socket.emit(event, payload, resolve));

  const cleanup = async () => {
    clients.forEach((c) => c.disconnect());
    await new Promise((resolve) => server.io.close(resolve));
  };
  return { ...server, client, ask, cleanup };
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

    // The important security check: no opponent card data on the wire
    const room = s.rooms.rooms.get(created.code);
    const bCardsA = room.state.hands.B.map((c) => c.name);
    const aCardsB = room.state.hands.A.map((c) => c.name);
    for (const name of bCardsA) assert.ok(!JSON.stringify(viewA).includes(name), 'A saw a B card');
    for (const name of aCardsB) assert.ok(!JSON.stringify(viewB).includes(name), 'B saw an A card');
  } finally {
    await s.cleanup();
  }
});

test('a round reveals both cards to both players, and turn order is enforced', async () => {
  const s = await setup();
  try {
    const a = await s.client();
    const b = await s.client();
    const { code } = await s.ask(a, 'create_room');
    await s.ask(b, 'join_room', { code });

    // B tries to play on A's turn
    const early = await s.ask(b, 'play_stat', { stat: 'pace' });
    assert.deepEqual(early, { ok: false, error: 'Not your turn' });

    const gotA = once(a, 'round_result');
    const gotB = once(b, 'round_result');
    const played = await s.ask(a, 'play_stat', { stat: 'pace' });
    assert.equal(played.ok, true);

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

test('opponent is told when the other player disconnects', async () => {
  const s = await setup();
  try {
    const a = await s.client();
    const b = await s.client();
    const { code } = await s.ask(a, 'create_room');
    await s.ask(b, 'join_room', { code });

    const left = once(a, 'opponent_left');
    b.disconnect();
    await left;
    assert.equal(s.rooms.rooms.size, 0);
  } finally {
    await s.cleanup();
  }
});
