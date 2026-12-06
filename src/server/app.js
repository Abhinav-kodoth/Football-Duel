import http from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server } from 'socket.io';
import { RoomManager, GameError, isValidCode } from './rooms.js';
import { newToken, isValidToken } from './session.js';
import { joinUrl, qrSvg } from './qr.js';

export function createServer(options) {
  const graceMs = options.graceMs ?? 30_000;   // how long a dropped player has to come back
  const sweepMs = options.sweepMs ?? 60_000;   // how often to look for abandoned rooms
  const [thinkMin, thinkMax] = options.botThinkMs ?? [900, 1900];  // the bot "thinks" this long (ms) before moving
  const rooms = new RoomManager({ ...options, ttlMs: options.roomTtlMs });

  const app = express();

  // QR image for a room's join link. The code comes from the URL, so it is validated first.
  // The link's address is the one the browser used to reach us (or PUBLIC_URL when deployed),
  // so a phone scanning the code is sent to the same place the creator is using.
  app.get('/qr/:code.svg', async (req, res) => {
    const code = req.params.code.toUpperCase();
    if (!isValidCode(code)) return res.status(400).type('text').send('Invalid room code');
    const base = options.publicUrl ?? `${req.protocol}://${req.get('host')}`;
    res.type('image/svg+xml').send(await qrSvg(joinUrl(base, code)));
  });

  app.use(express.static(fileURLToPath(new URL('../../public', import.meta.url))));

  const httpServer = http.createServer(app);
  const io = new Server(httpServer);

  const connections = new Map(); // playerId -> Set of that player's live socket ids
  const timers = new Map();      // playerId -> pending "give up waiting" timer
  const botTimers = new Map();   // roomCode -> the bot's pending move (one per room, at most)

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

  // The grace period ran out: the player is not coming back.
  const giveUp = (playerId) => {
    timers.delete(playerId);
    const left = rooms.leave(playerId);
    if (left) stopBot(left.code);
    if (left?.opponentId) io.to(left.opponentId).emit('opponent_left');
  };

  // ---- the bot's side of the server ----

  // Seats that have a real person behind them (a bot seat has no connection to send to)
  const humanSeats = (room) => ['A', 'B'].filter((seat) => room.players[seat] && room.players[seat] !== room.bot?.id);

  // Tell everyone the result of a round. The result holds both cards: that is the reveal.
  // The view is personal to each player.
  const broadcastRound = (room, result, winner) => {
    for (const seat of humanSeats(room)) {
      io.to(room.players[seat]).emit('round_result', { result, winner, view: rooms.viewFor(room, seat) });
    }
  };

  const stopBot = (code) => {
    clearTimeout(botTimers.get(code));
    botTimers.delete(code);
  };

  // If it is the bot's move and nothing is in the way, schedule it after a short "thinking" pause.
  // Safe to call as often as we like: it does nothing unless a move is due and none is scheduled yet.
  const kickBot = (room) => {
    if (!rooms.botShouldMove(room) || botTimers.has(room.code)) return;
    const delay = thinkMin + Math.random() * (thinkMax - thinkMin);
    const handle = setTimeout(() => {
      botTimers.delete(room.code);
      try {
        const move = rooms.botMove(room.code);      // re-checks everything: the world may have changed
        if (move) broadcastRound(move.room, move.result, move.winner);
      } catch (err) {
        if (!(err instanceof GameError)) console.error(err);
      }
    }, delay);
    handle.unref();
    botTimers.set(room.code, handle);
  };

  // Housekeeping: every so often, delete rooms nobody has touched for a long time
  // (an idle tab left open can keep a socket alive forever, so "disconnected" is not enough).
  const sweepTimer = setInterval(() => {
    for (const { code, players } of rooms.sweep()) {
      stopBot(code);
      for (const id of players) {
        clearTimeout(timers.get(id));          // no point waiting for someone whose room is gone
        timers.delete(id);
        io.to(id).emit('room_expired');
      }
    }
  }, sweepMs);
  sweepTimer.unref();                          // never keep the process alive just for this timer

  // Runs once per connection attempt, before the 'connection' event.
  // Decides WHO this is, using the token the browser presented.
  io.use((socket, next) => {
    const offered = socket.handshake.auth?.token;
    socket.data.playerId = isValidToken(offered) ? offered : newToken();
    next();
  });

  io.on('connection', (socket) => {
    const playerId = socket.data.playerId;

    // Each player gets a private channel named after their token (not their socket).
    // A new socket for the same player simply joins the same channel again.
    socket.join(playerId);
    socket.emit('session', { token: playerId });

    if (!connections.has(playerId)) connections.set(playerId, new Set());
    connections.get(playerId).add(socket.id);

    // Back before the grace period ended? Cancel the countdown.
    clearTimeout(timers.get(playerId));
    timers.delete(playerId);

    // Tell the browser where it stands: its room, or null. The client always syncs to this.
    const room = rooms.reconnect(playerId);
    socket.emit('resume', room ? { ...rooms.resumeFor(room, playerId), graceMs } : null);
    if (room) {
      const opponent = rooms.opponentOf(room, playerId);
      if (opponent) io.to(opponent).emit('opponent_status', { connected: true });
      kickBot(room);                 // a paused bot game can carry on now that the human is back
    }

    socket.on('create_room', (_payload, ack) =>
      reply(ack, () => {
        const created = rooms.createRoom(playerId);
        return { code: created.code, seat: 'A' };
      }));

    socket.on('join_room', (payload, ack) =>
      reply(ack, () => {
        const joined = rooms.joinRoom(payload?.code, playerId);
        for (const seat of humanSeats(joined)) {
          io.to(joined.players[seat]).emit('game_started', rooms.viewFor(joined, seat));
        }
        return { code: joined.code, seat: 'B' };
      }));

    // Solo game against the server-controlled bot
    socket.on('create_bot_room', (payload, ack) =>
      reply(ack, () => {
        const created = rooms.createBotRoom(playerId, payload?.level);
        io.to(playerId).emit('game_started', rooms.viewFor(created, 'A'));
        return { code: created.code, seat: 'A', level: created.bot.level };
      }));

    // The human pressed Continue: they have read the last result, so the bot may move on
    socket.on('ready', (_payload, ack) =>
      reply(ack, () => {
        const current = rooms.ready(playerId);
        if (current) kickBot(current);
        return {};
      }));

    socket.on('play_stat', (payload, ack) =>
      reply(ack, () => {
        const { room: played, result, winner } = rooms.play(playerId, payload?.stat);
        broadcastRound(played, result, winner);
        return {};
      }));

    // "Play again": the new game starts once BOTH players have asked.
    socket.on('request_rematch', (_payload, ack) =>
      reply(ack, () => {
        const { room: current, started } = rooms.requestRematch(playerId);
        for (const seat of humanSeats(current)) {
          const to = current.players[seat];
          if (started) io.to(to).emit('game_started', rooms.viewFor(current, seat));
          else io.to(to).emit('rematch_status', rooms.rematchFor(current, seat));
        }
        if (started) kickBot(current);   // the starter alternates, so the bot may open game 2
        return {};
      }));

    // Deliberately leaving is different from a dropped connection: no grace period.
    socket.on('leave_room', (_payload, ack) =>
      reply(ack, () => {
        const left = rooms.leave(playerId);
        if (left) stopBot(left.code);
        if (left?.opponentId) io.to(left.opponentId).emit('opponent_left');
        return {};
      }));

    socket.on('disconnect', () => {
      // The player may have other tabs/sockets open. Only react when the last one closes.
      const live = connections.get(playerId);
      live.delete(socket.id);
      if (live.size > 0) return;
      connections.delete(playerId);

      const info = rooms.disconnect(playerId);
      if (!info) return;
      if (info.opponentId) io.to(info.opponentId).emit('opponent_status', { connected: false, graceMs });
      timers.set(playerId, setTimeout(() => giveUp(playerId), graceMs));
    });
  });

  const close = () =>
    new Promise((resolve) => {
      timers.forEach(clearTimeout);
      timers.clear();
      botTimers.forEach(clearTimeout);
      botTimers.clear();
      clearInterval(sweepTimer);
      io.close(resolve);
    });

  return { httpServer, io, rooms, close };
}
