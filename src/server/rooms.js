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

// Errors whose message is safe to show to players
export class GameError extends Error {}

const normalize = (code) => String(code ?? '').trim().toUpperCase();
const otherSeat = (seat) => (seat === 'A' ? 'B' : 'A');

// "playerId" is the player's session token, not a socket id.
// A socket is just the player's current connection.
export class RoomManager {
  constructor({ cards, perPlayer = 5, maxRounds = 10, rng = Math.random }) {
    this.cards = cards;
    this.perPlayer = perPlayer;
    this.maxRounds = maxRounds;
    this.rng = rng;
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
      status: 'waiting',
      last: null, // the most recent round result, kept so a returning player can see it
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
    return { room, result, winner };
  }

  viewFor(room, seat) {
    return viewFor(room.state, seat);
  }

  // ---- connection lifecycle ----

  // The player's connection dropped. Keep the room, just mark the seat as away.
  // (A finished game has nothing to wait for, so it is removed right away.)
  disconnect(playerId) {
    const room = this.roomOf(playerId);
    if (!room) return null;
    if (room.status === 'finished') {
      this.leave(playerId);
      return { removed: true, opponentId: null };
    }
    room.connected[this.seatOf(room, playerId)] = false;
    return { removed: false, opponentId: this.opponentOf(room, playerId) };
  }

  // The player came back (same token, new socket). Returns their room, or null.
  reconnect(playerId) {
    const room = this.roomOf(playerId);
    if (!room) return null;
    room.connected[this.seatOf(room, playerId)] = true;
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
}
