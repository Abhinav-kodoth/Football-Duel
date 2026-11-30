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

export class RoomManager {
  constructor({ cards, perPlayer = 5, maxRounds = 10, rng = Math.random }) {
    this.cards = cards;
    this.perPlayer = perPlayer;
    this.maxRounds = maxRounds;
    this.rng = rng;
    this.rooms = new Map();      // code -> room
    this.playerRoom = new Map(); // playerId -> code
  }

  createRoom(playerId) {
    if (this.playerRoom.has(playerId)) throw new GameError('You are already in a room');
    let code;
    do { code = generateCode(); } while (this.rooms.has(code));

    const room = { code, players: { A: playerId, B: null }, state: null, status: 'waiting' };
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
    room.state = createGame(this.cards, this.perPlayer, this.rng, this.maxRounds);
    room.status = 'playing';
    this.playerRoom.set(playerId, room.code);
    return room;
  }

  play(playerId, stat) {
    const room = this.rooms.get(this.playerRoom.get(playerId));
    if (!room) throw new GameError('You are not in a room');
    if (room.status !== 'playing') throw new GameError('Game is not in progress');

    const seat = room.players.A === playerId ? 'A' : 'B';
    if (room.state.turn !== seat) throw new GameError('Not your turn');
    if (typeof stat !== 'string' || !STATS.includes(stat)) throw new GameError('Unknown stat');

    const { state, result } = playRound(room.state, stat);
    room.state = state;
    const winner = getWinner(state); // 'A' | 'B' | 'draw' | null
    if (winner) room.status = 'finished';
    return { room, result, winner };
  }

  viewFor(room, seat) {
    return viewFor(room.state, seat);
  }

  // Remove the player's room. Returns who to notify, or null.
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
