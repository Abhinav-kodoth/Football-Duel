import http from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server } from 'socket.io';
import { RoomManager, GameError } from './rooms.js';

export function createServer(options) {
  const rooms = new RoomManager(options);

  const app = express();
  app.use(express.static(fileURLToPath(new URL('../../public', import.meta.url))));

  const httpServer = http.createServer(app);
  const io = new Server(httpServer);

  // Runs a handler and sends the outcome back through the client's callback.
  // GameErrors are shown to the player; anything else is logged and hidden.
  const reply = (ack, fn) => {
    const send = typeof ack === 'function' ? ack : () => {};
    try {
      send({ ok: true, ...fn() });
    } catch (err) {
      if (err instanceof GameError) return send({ ok: false, error: err.message });
      console.error(err);
      send({ ok: false, error: 'Server error' });
    }
  };

  io.on('connection', (socket) => {
    socket.on('create_room', (_payload, ack) =>
      reply(ack, () => {
        const room = rooms.createRoom(socket.id);
        return { code: room.code, seat: 'A' };
      }));

    socket.on('join_room', (payload, ack) =>
      reply(ack, () => {
        const room = rooms.joinRoom(payload?.code, socket.id);
        // Each socket id is its own private channel, so this reaches exactly one player
        for (const seat of ['A', 'B']) {
          io.to(room.players[seat]).emit('game_started', rooms.viewFor(room, seat));
        }
        return { code: room.code, seat: 'B' };
      }));

    socket.on('play_stat', (payload, ack) =>
      reply(ack, () => {
        const { room, result, winner } = rooms.play(socket.id, payload?.stat);
        // result holds both cards: that's the reveal. The view is personalised per player.
        for (const seat of ['A', 'B']) {
          io.to(room.players[seat]).emit('round_result', {
            result,
            winner,
            view: rooms.viewFor(room, seat),
          });
        }
        return {};
      }));

    socket.on('disconnect', () => {
      const left = rooms.leave(socket.id);
      if (left?.opponentId) io.to(left.opponentId).emit('opponent_left');
    });
  });

  return { httpServer, io, rooms };
}
