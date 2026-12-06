import { loadCards } from '../data/loadCards.js';
import { createServer } from './app.js';

const port = process.env.PORT || 3000;
// How long (ms) a dropped player has to come back before the game is abandoned
const graceMs = process.env.GRACE_MS ? Number(process.env.GRACE_MS) : undefined;

// Idle-room cleanup: delete rooms untouched for ROOM_TTL_MS, checked every SWEEP_MS
const roomTtlMs = process.env.ROOM_TTL_MS ? Number(process.env.ROOM_TTL_MS) : undefined;
const sweepMs = process.env.SWEEP_MS ? Number(process.env.SWEEP_MS) : undefined;

// The address players reach the game at, used inside share links/QR codes when deployed.
// Leave unset locally: the server then uses whatever address the browser used.
const publicUrl = process.env.PUBLIC_URL || undefined;

const { httpServer } = createServer({ cards: loadCards(), perPlayer: 5, maxRounds: 10, graceMs, roomTtlMs, sweepMs, publicUrl });

httpServer.listen(port, '0.0.0.0',() => console.log(`Football Duel running at http://localhost:${port}`));
