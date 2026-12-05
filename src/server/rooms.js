import { randomInt } from 'node:crypto';
import { createGame, playRound, getWinner, STATS } from '../game/logic.js';
import { viewFor } from '../game/view.js';

// No 0/O or 1/I so codes are easy to read out loud
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateCode(length = 4) {
  let code = '';
  for (let i = 0; i < length; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

// True only for strings that could be a room code (right length, right characters)
const CODE_FORMAT = new RegExp(`^[${ALPHABET}]{4}$`);
export const isValidCode = (code) => typeof code === 'string' && CODE_FORMAT.test(code);

// Errors whose message is safe to show to players
export class GameError extends Error {}

const normalize = (code) => String(code ?? '').trim().toUpperCase();
const otherSeat = (seat) => (seat === 'A' ? 'B' : 'A');
const noRematch = () => ({ A: false, B: false });

// "playerId" is the player's session token, not a socket id.
// A socket is just the player's current connection.
export class RoomManager {
  constructor({
    cards,
    perPlayer = 5,
    maxRounds = 10,
    rng = Math.random,
    ttlMs = 30 * 60_000,   // a room with no activity for this long is deleted by sweep()
    clock = Date.now,      // injectable, so tests can move time without waiting
  }) {
    this.cards = cards;
    this.perPlayer = perPlayer;
    this.maxRounds = maxRounds;
    this.rng = rng;
    this.ttlMs = ttlMs;
    this.clock = clock;
    this.rooms = new Map();      // code -> room
    this.playerRoom = new Map(); // playerId -> code
  }

  // ---- lookups ----
  roomOf(playerId) {
    return this.rooms.get(this.playerRoom.get(playerId)) ?? null;
  }
  seatOf(room, playerId) {
    return room.players.A === playerId ? 'A' : 'B';
  }
  opponentOf(room, playerId) {
    return room.players[otherSeat(this.seatOf(room, playerId))];
  }
  // Record that something real happened in this room (used by the idle cleanup)
  touch(room) {
    room.lastActive = this.clock();
  }

  // ---- lobby ----
  createRoom(playerId) {
    if (this.playerRoom.has(playerId)) throw new GameError('You are already in a room');
    let code;
    do { code = generateCode(); } while (this.rooms.has(code));

    const room = {
      code,
      players: { A: playerId, B: null },
      connected: { A: true, B: false }, // is each seat's player currently online?
      state: null,
      status: 'waiting',                // waiting -> playing -> finished -> (rematch) playing ...
      last: null,                       // the most recent round result, kept so a returning player can see it
      games: 1,                         // how many games this room has played (decides who starts)
      rematch: noRematch(),             // who has asked to play again
      lastActive: this.clock(),
    };
    this.rooms.set(code, room);
    this.playerRoom.set(playerId, code);
    return room;
  }

  joinRoom(code, playerId) {
    if (this.playerRoom.has(playerId)) throw new GameError('You are already in a room');
    const room = this.rooms.get(normalize(code));
    if (!room) throw new GameError('Room not found');
    if (room.players.B) throw new GameError('Room is full');

    room.players.B = playerId;
    room.connected.B = true;
    room.state = createGame(this.cards, this.perPlayer, this.rng, this.maxRounds);
    room.status = 'playing';
    this.playerRoom.set(playerId, room.code);
    this.touch(room);
    return room;
  }

  // ---- gameplay ----
  play(playerId, stat) {
    const room = this.roomOf(playerId);
    if (!room) throw new GameError('You are not in a room');
    if (room.status !== 'playing') throw new GameError('Game is not in progress');
    if (!room.connected.A || !room.connected.B) throw new GameError('Opponent is disconnected');

    const seat = this.seatOf(room, playerId);
    if (room.state.turn !== seat) throw new GameError('Not your turn');
    if (typeof stat !== 'string' || !STATS.includes(stat)) throw new GameError('Unknown stat');

    const { state, result } = playRound(room.state, stat);
    room.state = state;
    const winner = getWinner(state); // 'A' | 'B' | 'draw' | null
    room.last = { result, winner };
    if (winner) room.status = 'finished';
    this.touch(room);
    return { room, result, winner };
  }

  // A player asks to play again. The new game starts only when BOTH have asked.
  requestRematch(playerId) {
    const room = this.roomOf(playerId);
    if (!room) throw new GameError('You are not in a room');
    if (room.status !== 'finished') throw new GameError('The game is not over yet');

    room.rematch[this.seatOf(room, playerId)] = true;
    this.touch(room);
    if (!(room.rematch.A && room.rematch.B)) return { room, started: false };

    room.games += 1;
    const starter = room.games % 2 === 1 ? 'A' : 'B'; // the starter alternates each game
    room.state = { ...createGame(this.cards, this.perPlayer, this.rng, this.maxRounds), turn: starter };
    room.status = 'playing';
    room.last = null;
    room.rematch = noRematch();
    return { room, started: true };
  }

  viewFor(room, seat) {
    return viewFor(room.state, seat);
  }

  rematchFor(room, seat) {
    return { you: room.rematch[seat], opponent: room.rematch[otherSeat(seat)] };
  }

  // ---- connection lifecycle ----

  // The player's connection dropped. Keep the room (in ANY status), just mark the seat as away.
  disconnect(playerId) {
    const room = this.roomOf(playerId);
    if (!room) return null;
    room.connected[this.seatOf(room, playerId)] = false;
    return { opponentId: this.opponentOf(room, playerId) };
  }

  // The player came back (same token, new socket). Returns their room, or null.
  reconnect(playerId) {
    const room = this.roomOf(playerId);
    if (!room) return null;
    room.connected[this.seatOf(room, playerId)] = true;
    this.touch(room);
    return room;
  }

  // Everything a returning player needs to redraw their screen.
  // Built per player, like viewFor: no opponent cards, no tokens.
  resumeFor(room, playerId) {
    const seat = this.seatOf(room, playerId);
    return {
      code: room.code,
      seat,
      status: room.status,
      opponentConnected: room.connected[otherSeat(seat)],
      view: room.state ? viewFor(room.state, seat) : null,
      last: room.last,
      rematch: this.rematchFor(room, seat),
    };
  }

  // Remove the player's room for good. Returns who to notify, or null.
  leave(playerId) {
    const code = this.playerRoom.get(playerId);
    if (!code) return null;
    const room = this.rooms.get(code);
    this.rooms.delete(code);
    for (const id of Object.values(room.players)) if (id) this.playerRoom.delete(id);
    const opponentId = room.players.A === playerId ? room.players.B : room.players.A;
    return { code, opponentId };
  }

  // Delete every room that has been idle for longer than ttlMs.
  // Returns [{ code, players: [ids] }] so the caller can tell those players.
  sweep() {
    const now = this.clock();
    const stale = [...this.rooms.values()].filter((room) => now - room.lastActive > this.ttlMs);
    return stale.map((room) => {
      const players = Object.values(room.players).filter(Boolean);
      this.rooms.delete(room.code);
      for (const id of players) this.playerRoom.delete(id);
      return { code: room.code, players };
    });
  }
}
